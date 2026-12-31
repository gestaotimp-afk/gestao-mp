import type { ModuleDefinition, ModuleId } from '../data/modulesConfig';
import type { TiRecord } from '../services/tiRecordsService';

export type ConflictSeverity = 'critical' | 'warning';
export type ConflictKind = 'ip_duplicate';

export interface DuplicateIssueHit {
  record: TiRecord;
  moduleTitle: string;
  fieldLabel: string;
  deviceType: string;
}

export interface DuplicateIssue {
  id: string;
  severity: ConflictSeverity;
  kind: ConflictKind;
  title: string;
  value: string;
  description: string;
  records: DuplicateIssueHit[];
}

const IPV4_REGEX = /\b((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b/g;

// Modules excluded from IP conflict scanning per user request (no MACs, no Radios, no Loans, no Toners)
const EXCLUDED_MODULES = new Set([
  'emprestimos_ti',
  'macs',
  'radios_comunicadores',
  'radios_freq',
  'estoque_toners',
]);

// Modules where c2 commonly holds an IPv4 even if column label doesn't literally say "IP"
const IP_PRIMARY_MODULES = new Set([
  'cameras',
  'pontos',
  'impressoras',
  'equipamentos',
  'ramais',
  'logins',
]);

function isRoutableOrLanIp(ip: string): boolean {
  if (ip === '0.0.0.0' || ip === '255.255.255.255') return false;
  if (ip.startsWith('0.') || ip.startsWith('127.') || ip.startsWith('255.')) return false;
  return true;
}

function extractIpv4List(value: string): string[] {
  const matches = value.match(IPV4_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches.filter(isRoutableOrLanIp)));
}

function looksLikeIpField(fieldLabel: string): boolean {
  return /\bip\b|endere[çc]o|host|url|link|acesso/i.test(fieldLabel);
}

function getColumnLabel(
  mod: ModuleDefinition | undefined,
  key: 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8'
): string {
  if (!mod) return key.toUpperCase();
  const col = mod.columns.find((c) => c.key === key);
  return col?.label || key.toUpperCase();
}

export function classifyIpDeviceType(record: TiRecord, moduleTitle: string): string {
  const mod = record.moduleId;
  const hay = `${record.c1} ${record.c2} ${record.c3} ${record.c4} ${record.notes}`.toLowerCase();

  if (mod === 'cameras' || /\b(dvr|nvr|c[aâ]mera|cam|cftv|intelbras)\b/.test(hay)) {
    return /\b(dvr|nvr|gravador)\b/.test(hay) ? 'DVR / NVR' : 'Câmera';
  }
  if (/\b(switch|sw\b)\b/.test(hay)) {
    return 'Switch';
  }
  if (
    /\b(mikrotik|roteador|router|ccr|hap|sxt|lhg|omnitik|gateway|rb\d|unifi|ap\b|antena|access point)\b/.test(
      hay
    )
  ) {
    return 'Roteador / Rede';
  }
  if (mod === 'impressoras' || /\b(impressora|printer|hp\b|epson|brother|kyocera|ricoh|laserjet)\b/.test(hay)) {
    return 'Impressora';
  }
  if (mod === 'pontos' || /\b(control\s*id|ponto|rel[oó]gio)\b/.test(hay)) {
    return 'Ponto Control iD';
  }
  if (mod === 'ramais' || /\b(ramal|grandstream|ata\b|central|voip|telef)\b/.test(hay)) {
    return 'Ramal / VoIP';
  }
  if (mod === 'equipamentos') {
    return 'Equipamento de Rede';
  }
  if (mod === 'logins') {
    return 'Servidor / Acesso';
  }
  return moduleTitle;
}

export function scanSpreadsheetDuplicates(
  records: TiRecord[],
  allModules: ModuleDefinition[]
): DuplicateIssue[] {
  const moduleMap = new Map<string, ModuleDefinition>();
  for (const mod of allModules) {
    moduleMap.set(mod.id, mod);
  }

  const candidateRecords = records.filter(
    (r) => !EXCLUDED_MODULES.has(r.moduleId) && r.status !== 'desativado'
  );

  const ipIndex = new Map<string, DuplicateIssueHit[]>();
  const keys = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const;

  for (const rec of candidateRecords) {
    const mod = moduleMap.get(rec.moduleId);
    const moduleTitle = mod?.title || rec.moduleId;
    const deviceType = classifyIpDeviceType(rec, moduleTitle);
    const seenIpsInRecord = new Set<string>();

    for (const k of keys) {
      const raw = (rec[k] || '').trim();
      if (!raw || raw === '-') continue;
      const label = getColumnLabel(mod, k);

      // Skip fields that are clearly passwords/notes/MACs when extracting IPs unless explicitly an IP field
      if (/senha|password|mac|serial|s[eé]rie|cpf/i.test(label)) continue;

      const shouldScan =
        looksLikeIpField(label) ||
        IP_PRIMARY_MODULES.has(rec.moduleId) ||
        IPV4_REGEX.test(raw);
      IPV4_REGEX.lastIndex = 0;
      if (!shouldScan) continue;

      const ips = extractIpv4List(raw);
      for (const ip of ips) {
        if (seenIpsInRecord.has(ip)) continue;
        seenIpsInRecord.add(ip);
        const bucket = ipIndex.get(ip) || [];
        bucket.push({ record: rec, moduleTitle, fieldLabel: label, deviceType });
        ipIndex.set(ip, bucket);
      }
    }
  }

  const issues: DuplicateIssue[] = [];

  for (const [ip, hits] of ipIndex.entries()) {
    if (hits.length < 2) continue;
    const uniqueTypes = Array.from(new Set(hits.map((h) => h.deviceType)));
    issues.push({
      id: `ip-dup-${ip}`,
      severity: 'critical',
      kind: 'ip_duplicate',
      title: `IP duplicado em ${hits.length} registros`,
      value: ip,
      description: `Conflito detectado entre: ${uniqueTypes.join(', ')}.`,
      records: hits,
    });
  }

  return issues.sort((a, b) => {
    if (b.records.length !== a.records.length) return b.records.length - a.records.length;
    return a.value.localeCompare(b.value, undefined, { numeric: true });
  });
}

export function getModuleIdFromIssue(issue: DuplicateIssue): ModuleId {
  return issue.records[0]?.record.moduleId || 'cameras';
}
