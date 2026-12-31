import type { TiRecord, TiRecordInput } from '../services/tiRecordsService';
import {
  classifyLoginRecord,
  compareLoginRecords,
  extractLoginTabs,
  getLoginTabKey,
  planLoginsCleanup,
} from './loginsOrganizer';

export {
  classifyLoginRecord,
  compareLoginRecords,
  extractLoginTabs,
  getLoginTabKey,
  planLoginsCleanup,
};

function norm(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function alnum(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function naturalCmp(a: string, b: string): number {
  return a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true });
}

function detectUnitFromStrings(
  primaryUnit: string,
  fallbackText: string
): { rank: number; code: 'JAG' | 'LIM' | ''; label: string } {
  const u = norm(primaryUnit);
  const f = norm(fallbackText);

  // Check explicit LIM / Limoeiro / Russas / MPR before generic sector hints
  if (/\b(lim|limoeiro|russas|mpr)\b/.test(u)) {
    return { rank: 20, code: 'LIM', label: 'LIMOEIRO (LIM)' };
  }
  if (/\b(jag|jaguaruana|mpj)\b/.test(u)) {
    return { rank: 10, code: 'JAG', label: 'JAGUARUANA (JAG)' };
  }

  if (/\b(lim|limoeiro|russas|mpr|biocaldas|cbr)\b/.test(f)) {
    return { rank: 20, code: 'LIM', label: 'LIMOEIRO (LIM)' };
  }
  if (/\b(jag|jaguaruana|mpj|matriz|biofabrica|eta|vila|caldeira)\b/.test(f)) {
    return { rank: 10, code: 'JAG', label: 'JAGUARUANA (JAG)' };
  }

  return { rank: 30, code: '', label: 'OUTRAS CIDADES' };
}

// ============================================================================
// 1. CÂMERAS (DVR / NVR + Câmeras separadas por DVR + Deduplicação)
// ============================================================================
export function buildDvrLocationMap(records: TiRecord[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of records) {
    const codeMatch = r.c1.trim().match(/^([JL]\d{1,2})$/i);
    if (codeMatch && r.c4.trim()) {
      const code = codeMatch[1].toUpperCase();
      if (!map.has(code)) {
        map.set(code, r.c4.trim());
      }
    }
  }
  return map;
}

export function classifyCameraRecord(
  rec: TiRecord,
  dvrMap: Map<string, string>
): { rank: number; groupTitle: string } {
  const c1 = rec.c1.trim();
  const dvrSummaryMatch = c1.match(/^([JL])(\d{1,2})$/i);
  if (dvrSummaryMatch) {
    const isLim = dvrSummaryMatch[1].toUpperCase() === 'L' || norm(rec.c2).includes('lim');
    return {
      rank: isLim ? 20 : 10,
      groupTitle: isLim
        ? 'DVRs / NVRs — LIMOEIRO / RUSSAS (LIM)'
        : 'DVRs / NVRs — JAGUARUANA (JAG)',
    };
  }

  const camPrefixMatch = c1.match(/^([JL]\d{1,2})C\d+/i);
  const dvrMentionMatch = `${rec.c1} ${rec.c4} ${rec.notes}`.match(/\bDVR\s*([JL]\d{1,2})\b/i);
  const dvrCode = (camPrefixMatch?.[1] || dvrMentionMatch?.[1] || '').toUpperCase();

  if (dvrCode) {
    const isLim = dvrCode.startsWith('L');
    const num = parseInt(dvrCode.slice(1), 10) || 0;
    const loc = dvrMap.get(dvrCode);
    return {
      rank: (isLim ? 200 : 100) + num,
      groupTitle: loc
        ? `CÂMERAS — DVR ${dvrCode} (${loc})`
        : `CÂMERAS — DVR ${dvrCode}`,
    };
  }

  return { rank: 900, groupTitle: 'OUTRAS CÂMERAS' };
}

export function sortCameraRecords(records: TiRecord[]): TiRecord[] {
  const dvrMap = buildDvrLocationMap(records);
  return [...records].sort((a, b) => {
    const ca = classifyCameraRecord(a, dvrMap);
    const cb = classifyCameraRecord(b, dvrMap);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const cmp = naturalCmp(a.c1, b.c1);
    if (cmp !== 0) return cmp;
    return a.sortOrder - b.sortOrder;
  });
}

export interface DvrTabInfo {
  id: string;
  dvrCode: string;
  label: string;
  ip: string;
  location: string;
  unit: 'JAG' | 'LIM';
  count: number;
  summaryRecord: TiRecord | null;
}

export function isDvrSummaryRow(rec: TiRecord): boolean {
  return /^[JL]\d{1,2}$/i.test(rec.c1.trim());
}

function formatDvrTabLabel(dvrCode: string, ip: string): string {
  const cleanIp = ip.trim();
  const sameSubnet = cleanIp.match(/^192\.168\.1\.(\d{1,3})$/);
  if (sameSubnet) {
    return `DVR ${sameSubnet[1]} (${dvrCode})`;
  }
  const otherSubnet = cleanIp.match(/^192\.168\.(\d{1,3})\.(\d{1,3})$/);
  if (otherSubnet) {
    return `DVR ${otherSubnet[1]}.${otherSubnet[2]} (${dvrCode})`;
  }
  return `DVR ${dvrCode}`;
}

export function getCameraDvrCode(rec: TiRecord): string | null {
  const c1 = rec.c1.trim();
  const dvrSummaryMatch = c1.match(/^([JL]\d{1,2})$/i);
  if (dvrSummaryMatch) {
    return dvrSummaryMatch[1].toUpperCase();
  }
  const camPrefixMatch = c1.match(/^([JL]\d{1,2})C\d+/i);
  const dvrMentionMatch = `${rec.c1} ${rec.c4} ${rec.notes}`.match(
    /\bDVR\s*([JL]\d{1,2})\b/i
  );
  const dvrCode = (camPrefixMatch?.[1] || dvrMentionMatch?.[1] || '').toUpperCase();
  return dvrCode || null;
}

export function extractDvrTabs(records: TiRecord[]): DvrTabInfo[] {
  const dvrSummaryByCode = new Map<string, TiRecord>();
  const countByCode = new Map<string, number>();

  for (const r of records) {
    const code = getCameraDvrCode(r);
    if (!code) continue;
    if (!countByCode.has(code)) {
      countByCode.set(code, 0);
    }
    if (isDvrSummaryRow(r)) {
      if (!dvrSummaryByCode.has(code)) {
        dvrSummaryByCode.set(code, r);
      }
    } else {
      countByCode.set(code, (countByCode.get(code) || 0) + 1);
    }
  }

  const codes = Array.from(countByCode.keys()).sort((a, b) => {
    const aLim = a.startsWith('L') ? 1 : 0;
    const bLim = b.startsWith('L') ? 1 : 0;
    if (aLim !== bLim) return aLim - bLim;
    return parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10);
  });

  return codes.map((code) => {
    const summary = dvrSummaryByCode.get(code) || null;
    const ip = summary?.c3.trim() || '';
    const location = summary?.c4.trim() || '';
    const unit: 'JAG' | 'LIM' = code.startsWith('L') ? 'LIM' : 'JAG';
    return {
      id: code,
      dvrCode: code,
      label: formatDvrTabLabel(code, ip),
      ip,
      location,
      unit,
      count: countByCode.get(code) || 0,
      summaryRecord: summary,
    };
  });
}

export function getCameraPrefillForGroup(
  groupTitle: string,
  existingCameras: TiRecord[]
): Partial<TiRecordInput> {
  const dvrMatch =
    groupTitle.match(/\bDVR\s+([JL]\d{1,2})\b/i) ||
    groupTitle.match(/^([JL]\d{1,2})$/i);
  if (dvrMatch) {
    const dvrCode = dvrMatch[1].toUpperCase();
    const unit = dvrCode.startsWith('L') ? 'LIM' : 'JAG';
    let maxCamNum = 0;
    const camRegex = new RegExp(`^${dvrCode}C(\\d+)`, 'i');
    for (const r of existingCameras) {
      const m = r.c1.trim().match(camRegex);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxCamNum) maxCamNum = n;
      }
    }
    const nextCamId = `${dvrCode}C${String(maxCamNum + 1).padStart(2, '0')}`;
    return {
      c1: nextCamId,
      c2: unit,
      notes: `DVR ${dvrCode}`,
    };
  }

  if (groupTitle.includes('LIMOEIRO')) {
    return { c2: 'LIM' };
  }
  if (groupTitle.includes('JAGUARUANA')) {
    return { c2: 'JAG' };
  }
  return {};
}

function cameraQualityScore(rec: TiRecord): number {
  let score = 0;
  if (rec.status !== 'normal') score += 10;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(rec.c7.trim())) score += 5;
  if (rec.c2.trim()) score += 2;
  if (rec.c3.trim()) score += 2;
  if (rec.c4.trim()) score += 2;
  if (rec.c5.trim()) score += 2;
  if (rec.c6.trim()) score += 2;
  if (rec.c7.trim()) score += 2;
  if (rec.c8.trim()) score += 2;
  if (rec.notes.trim()) score += 2;
  return score;
}

function areCameraDuplicates(a: TiRecord, b: TiRecord): boolean {
  const c1a = alnum(a.c1);
  const c1b = alnum(b.c1);
  const ipa = a.c3.trim();
  const ipb = b.c3.trim();
  const isIpA = /^\d{1,3}(?:\.\d{1,3}){3}/.test(ipa);
  const isIpB = /^\d{1,3}(?:\.\d{1,3}){3}/.test(ipb);

  // Same DVR or camera code with compatible IP
  if (c1a && c1a === c1b) {
    if (!ipa || !ipb || ipa === ipb) return true;
  }

  // Two DVR summary rows sharing the same IPv4 address
  const isDvrA = /^[jl]\d{1,2}$/i.test(c1a);
  const isDvrB = /^[jl]\d{1,2}$/i.test(c1b);
  if (isDvrA && isDvrB && isIpA && isIpB && ipa === ipb) {
    return true;
  }

  return false;
}

// ============================================================================
// 2. LISTA DE MACs (Cidade: Jaguaruana / Limoeiro | Notebooks primeiro, Celulares depois)
// ============================================================================
function detectMacDeviceType(rec: TiRecord): {
  typeRank: number;
  typeTitle: string;
  normalizedLabel: string;
} {
  const c5Raw = rec.c5.trim();
  const c5Norm = norm(c5Raw);
  const combined = norm(`${rec.c5} ${rec.c1} ${rec.c3} ${rec.notes}`);

  // Explicit numeric codes: 2 = Notebook (displayed FIRST), 1 = Celular (displayed SECOND)
  if (c5Raw === '2' || /^2\s*[-–.)\s]/.test(c5Norm)) {
    return { typeRank: 1, typeTitle: 'NOTEBOOKS', normalizedLabel: 'Notebook' };
  }
  if (c5Raw === '1' || /^1\s*[-–.)\s]/.test(c5Norm)) {
    return { typeRank: 2, typeTitle: 'CELULARES', normalizedLabel: 'Celular' };
  }

  // Standalone 1 / 2 in another spare column when c5 is empty
  if (!c5Raw) {
    if (rec.c4.trim() === '2' || rec.c6.trim() === '2') {
      return { typeRank: 1, typeTitle: 'NOTEBOOKS', normalizedLabel: 'Notebook' };
    }
    if (rec.c4.trim() === '1' || rec.c6.trim() === '1') {
      return { typeRank: 2, typeTitle: 'CELULARES', normalizedLabel: 'Celular' };
    }
  }

  // Keyword matching: Notebooks FIRST, Celulares SECOND
  if (
    /\b(notebook|notebooks|note\b|laptop|macbook|ultrabook|dell|lenovo|acer|asus|hp\s*2\d{2})\b/.test(
      combined
    )
  ) {
    return { typeRank: 1, typeTitle: 'NOTEBOOKS', normalizedLabel: 'Notebook' };
  }
  if (
    /\b(celular|celulares|smartphone|mobile|android|iphone|galaxy|xiaomi|redmi|poco|moto\s*[ge]|telefone)\b/.test(
      combined
    )
  ) {
    return { typeRank: 2, typeTitle: 'CELULARES', normalizedLabel: 'Celular' };
  }

  return { typeRank: 3, typeTitle: 'OUTROS DISPOSITIVOS', normalizedLabel: '' };
}

export function classifyMacRecord(rec: TiRecord): {
  rank: number;
  groupTitle: string;
  unitCode: 'JAG' | 'LIM' | '';
  normalizedTypeLabel: string;
} {
  const unit = detectUnitFromStrings(
    rec.c4,
    `${rec.c3} ${rec.c1} ${rec.c6} ${rec.notes}`
  );
  const dev = detectMacDeviceType(rec);
  return {
    rank: unit.rank * 10 + dev.typeRank,
    groupTitle: `${unit.label} — ${dev.typeTitle}`,
    unitCode: unit.code,
    normalizedTypeLabel: dev.normalizedLabel,
  };
}

export function sortMacRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyMacRecord(a);
    const cb = classifyMacRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const cmp = naturalCmp(a.c1, b.c1);
    if (cmp !== 0) return cmp;
    return a.sortOrder - b.sortOrder;
  });
}

// ============================================================================
// 3. IMPRESSORAS (Detecção de Toner + Correção de colunas deslocadas)
// ============================================================================
export function detectPrinterToner(modelText: string): string {
  const m = norm(modelText);
  if (!m) return '';

  if (/4103|4003|w1510|w1030/.test(m)) {
    return 'HP 151A / 151X (W1510X / W1030X)';
  }
  if (/m428|m404|m304|m430/.test(m)) {
    return 'HP 58A / 58X (CF258A / CF258X)';
  }
  if (/m426|m402|m427/.test(m)) {
    return 'HP 26A / 26X (CF226A / CF226X)';
  }
  if (/l14150|l4150|l4160|l4260|l6171|l6191|l6270/.test(m)) {
    return 'Refil Epson T504 (Preto / Ciano / Magenta / Amarelo)';
  }
  if (/l3110|l3150|l3210|l3250|l5190|l5290/.test(m)) {
    return 'Refil Epson T544 (Preto / Colorido)';
  }
  if (/p1102|m1132|m1212|m1217/.test(m)) {
    return 'HP 85A (CE285A)';
  }
  if (/m125|m127|m201|m225/.test(m)) {
    return 'HP 83A (CF283A)';
  }
  if (/107a|107w|135a|135w|137fnw/.test(m)) {
    return 'HP 105A (W1105A)';
  }
  if (/m102|m130/.test(m)) {
    return 'HP 17A (CF217A) + Cilindro 19A';
  }
  if (/1000w|1000a|1200w|1200a|neverstop/.test(m)) {
    return 'HP 103A / 103AD (W1103A)';
  }
  if (/l5652|l5902|l5102|l6702/.test(m)) {
    return 'Brother TN-3472 / TN-3442 · Cilindro DR-3440';
  }
  if (/1602|1617|1512|1815/.test(m)) {
    return 'Brother TN-1060 · Cilindro DR-1060';
  }
  if (/l2540|l2700|l2740|l2360/.test(m)) {
    return 'Brother TN-2370 / TN-2340 · Cilindro DR-2340';
  }
  if (/t4000|t4500|t520|t720|t820|t920/.test(m)) {
    return 'Refil Brother BTD60BK / BT5001';
  }
  if (/m2020|m2070|ml-?2165/.test(m)) {
    return 'Samsung MLT-D111S';
  }
  if (/m2040|m2540|m2640/.test(m)) {
    return 'Kyocera TK-1175';
  }

  return '';
}

function looksLikePrinterModel(val: string): boolean {
  return /(laserjet|ecotank|epson|brother|canon|kyocera|samsung|ricoh|xerox|mfp|m426|m428|4103|4003|l14150|l3150|l3250|l5652)/i.test(
    val
  );
}

export function classifyPrinterRecord(rec: TiRecord): {
  rank: number;
  groupTitle: string;
  unitCode: 'JAG' | 'LIM' | '';
} {
  const unit = detectUnitFromStrings(
    rec.c4,
    `${rec.c1} ${rec.c3} ${rec.notes}`
  );
  if (unit.code === 'JAG') {
    return { rank: 10, groupTitle: 'IMPRESSORAS — JAGUARUANA (JAG)', unitCode: 'JAG' };
  }
  if (unit.code === 'LIM') {
    return { rank: 20, groupTitle: 'IMPRESSORAS — LIMOEIRO / RUSSAS (LIM)', unitCode: 'LIM' };
  }
  return { rank: 30, groupTitle: 'IMPRESSORAS — OUTRAS UNIDADES', unitCode: '' };
}

export function sortPrinterRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyPrinterRecord(a);
    const cb = classifyPrinterRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const ipCmp = naturalCmp(a.c2 || a.c1, b.c2 || b.c1);
    if (ipCmp !== 0) return ipCmp;
    return a.sortOrder - b.sortOrder;
  });
}

// ============================================================================
// 4. OFFICE (Agrupado por Família / Líder com menu dourado)
// ============================================================================
export function normalizeOfficeRowFields(rec: TiRecord): {
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  c6: string;
} {
  let { c1, c2, c3, c4, c5, c6 } = rec;

  const c1HasEmail = c1.includes('@');
  const c2HasEmail = c2.includes('@');
  const c3HasEmail = c3.includes('@');

  // Case A: Imported layout seen in user's Office tab:
  // c1 = Colaborador, c2 = Família/Líder, c3 = E-mail, c4 = "<senha> Atualizado" or "Atualizado"
  if (c3HasEmail && !c2HasEmail) {
    const user = c1.trim() || '-';
    const leader = c2.trim();
    const email = c3.trim();
    const rawPassStatus = c4.trim();

    let nextPass = '';
    let nextStatus = c6.trim();

    if (rawPassStatus) {
      const statusMatch = rawPassStatus.match(
        /\b(atualizado|em uso|dispon[ií]vel|ativo|ativa|pendente|livre|vaga|inativo)\b/i
      );
      if (statusMatch) {
        const idx = rawPassStatus.toLowerCase().indexOf(statusMatch[0].toLowerCase());
        const before = rawPassStatus.slice(0, idx).trim();
        const statusWord = rawPassStatus.slice(idx).trim();
        nextPass = before;
        if (!nextStatus) nextStatus = statusWord;
      } else {
        nextPass = rawPassStatus;
      }
    }

    c1 = user;
    c2 = email;
    c3 = leader;
    c4 = nextPass;
    c6 = nextStatus;
  } else if (c1HasEmail && !c2HasEmail && !c3HasEmail) {
    // Case B: Legacy seeded format: c1 = email, c2 = senha, c3 = plano/família, c4 = colaborador
    const email = c1.trim();
    const pass = c2.trim();
    const plan = c3.trim();
    const user = c4.trim() || email.split('@')[0];
    c1 = user;
    c2 = email;
    c3 = plan;
    c4 = pass;
  }

  return {
    c1: c1.trim() || '-',
    c2: c2.trim(),
    c3: c3.trim(),
    c4: c4.trim(),
    c5: c5.trim(),
    c6: c6.trim(),
  };
}

export function classifyOfficeRecord(rec: TiRecord): {
  rank: number;
  familyKey: string;
  familyDisplayName: string;
  groupTitle: string;
  roleRank: number;
} {
  const normFields = normalizeOfficeRowFields(rec);
  const leaderRaw = normFields.c3.trim();
  const userRaw = normFields.c1.trim();
  const statusRaw = normFields.c6.trim();

  const isLeader =
    (leaderRaw && norm(userRaw) === norm(leaderRaw)) ||
    /\b(l[ií]der|titular|principal)\b/i.test(`${leaderRaw} ${userRaw} ${statusRaw} ${rec.notes}`);
  const isVacant = /\b(vaga|dispon[ií]vel|livre|sem uso)\b/i.test(
    `${userRaw} ${statusRaw}`
  );
  const roleRank = isLeader ? 0 : isVacant ? 2 : 1;

  if (/\b(business|corporativ|enterprise|standard|basic)\b/i.test(leaderRaw)) {
    return {
      rank: 300,
      familyKey: 'business',
      familyDisplayName: 'Business',
      groupTitle: 'LICENÇAS CORPORATIVAS (BUSINESS)',
      roleRank,
    };
  }

  if (leaderRaw && !leaderRaw.includes('@')) {
    const cleanDisplay =
      leaderRaw.replace(/^fam[ií]lia\s*[:\-–]?\s*/i, '').trim() || leaderRaw;
    const key = norm(cleanDisplay);
    // Prioritize Família Davi (1st) and Família James (2nd) in gold headers
    const rank = key === 'davi' || key.startsWith('davi ')
      ? 50
      : key === 'james' || key.startsWith('james ')
      ? 60
      : 100;
    return {
      rank,
      familyKey: key,
      familyDisplayName: cleanDisplay,
      groupTitle: `FAMÍLIA — ${cleanDisplay.toUpperCase()}`,
      roleRank,
    };
  }

  if (isVacant) {
    return {
      rank: 500,
      familyKey: 'vagas',
      familyDisplayName: 'Vagas',
      groupTitle: 'VAGAS DISPONÍVEIS',
      roleRank,
    };
  }

  return {
    rank: 600,
    familyKey: 'outras',
    familyDisplayName: 'Outras',
    groupTitle: 'OUTRAS CONTAS OFFICE',
    roleRank,
  };
}

export function sortOfficeRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyOfficeRecord(a);
    const cb = classifyOfficeRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    const famCmp = naturalCmp(ca.familyKey, cb.familyKey);
    if (famCmp !== 0) return famCmp;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    if (ca.roleRank !== cb.roleRank) return ca.roleRank - cb.roleRank;
    const nameCmp = naturalCmp(a.c1 || a.c2, b.c1 || b.c2);
    if (nameCmp !== 0) return nameCmp;
    return a.sortOrder - b.sortOrder;
  });
}

export interface OfficeFamilyTab {
  key: string;
  label: string;
  familyValue: string;
  count: number;
}

export function extractOfficeFamilyTabs(records: TiRecord[]): OfficeFamilyTab[] {
  const map = new Map<string, { rank: number; display: string; count: number }>();

  // Always seed Família Davi & Família James as top priority families
  map.set('davi', { rank: 50, display: 'Davi', count: 0 });
  map.set('james', { rank: 60, display: 'James', count: 0 });

  for (const r of records) {
    const info = classifyOfficeRecord(r);
    const existing = map.get(info.familyKey);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(info.familyKey, {
        rank: info.rank,
        display: info.familyDisplayName,
        count: 1,
      });
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => {
      if (a[1].rank !== b[1].rank) return a[1].rank - b[1].rank;
      return naturalCmp(a[1].display, b[1].display);
    })
    .map(([key, info]) => ({
      key,
      label:
        key === 'business'
          ? 'Business'
          : key === 'vagas'
          ? 'Vagas'
          : key === 'outras'
          ? 'Outras'
          : `Família ${info.display}`,
      familyValue: info.display,
      count: info.count,
    }));
}

// ============================================================================
// 5. NOTEBOOKS E PERIFÉRICOS
// ============================================================================
export function classifyNotebookRecord(rec: TiRecord): {
  rank: number;
  groupTitle: string;
} {
  const combined = norm(`${rec.c1} ${rec.c3} ${rec.notes}`);
  if (
    /\b(ssd|hd\b|hdd|nvme|m\.?2|sata|disco|armazenamento|pendrive|pen drive|sd|cartao)\b/.test(
      combined
    ) &&
    !/\b(notebook|laptop|macbook|dell|lenovo|acer|asus)\b/.test(norm(rec.c1))
  ) {
    return { rank: 20, groupTitle: 'SSDs, HDs E ARMAZENAMENTO' };
  }
  if (
    /\b(notebook|note\b|laptop|macbook|ultrabook|dell|latitude|inspiron|vostro|thinkpad|ideapad|aspire|vivobook|vaio)\b/.test(
      combined
    )
  ) {
    return { rank: 10, groupTitle: 'NOTEBOOKS' };
  }
  return { rank: 30, groupTitle: 'PERIFÉRICOS E PEÇAS' };
}

export function sortNotebookRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyNotebookRecord(a);
    const cb = classifyNotebookRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const cmp = naturalCmp(a.c1, b.c1);
    if (cmp !== 0) return cmp;
    return a.sortOrder - b.sortOrder;
  });
}

// ============================================================================
// 6. RÁDIOS COMUNICADORES (Jaguaruana -> Limoeiro, Motorola -> Baofeng + Cores)
// ============================================================================
function replaceRussasWithLimoeiro(val: string, uppercase: boolean): string {
  return val.replace(/\brussas\b/gi, uppercase ? 'LIMOEIRO' : 'Limoeiro');
}

export function getRadioBrand(rec: TiRecord): 'motorola' | 'baofeng' | 'other' {
  const brandText = norm(`${rec.c2} ${rec.c1} ${rec.notes}`);
  if (/\b(motorola|dep\s?\d+|ep\s?\d+|dtr\s?\d+|mototrbo)\b/.test(brandText)) {
    return 'motorola';
  }
  if (/\b(baofeng|uv-?\d+|bf-?\d+|uv9r|uv5r)\b/.test(brandText)) {
    return 'baofeng';
  }
  return 'other';
}

export function classifyRadioComunicadorRecord(rec: TiRecord): {
  rank: number;
  groupTitle: string;
  unitCode: 'JAG' | 'LIM' | '';
} {
  const unit = detectUnitFromStrings(
    rec.c6,
    `${rec.c5} ${rec.c4} ${rec.c1} ${rec.notes}`
  );
  const unitLabel =
    unit.code === 'JAG'
      ? 'JAGUARUANA'
      : unit.code === 'LIM'
      ? 'LIMOEIRO'
      : 'OUTRAS UNIDADES';

  const brand = getRadioBrand(rec);
  const brandRank = brand === 'motorola' ? 1 : brand === 'baofeng' ? 2 : 3;
  const brandLabel =
    brand === 'motorola' ? 'MOTOROLA' : brand === 'baofeng' ? 'BAOFENG' : 'OUTROS';

  return {
    rank: unit.rank * 10 + brandRank,
    groupTitle: `${unitLabel} — ${brandLabel}`,
    unitCode: unit.code,
  };
}

export function sortRadioComunicadorRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyRadioComunicadorRecord(a);
    const cb = classifyRadioComunicadorRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const cmp = naturalCmp(a.c1 || a.c4, b.c1 || b.c4);
    if (cmp !== 0) return cmp;
    return a.sortOrder - b.sortOrder;
  });
}

// ============================================================================
// 7. RAMAIS E CENTRAL TELEFÔNICA (Separar Ramal / Número + IP / Porta)
// ============================================================================
export function classifyRamalRecord(rec: TiRecord): {
  rank: number;
  groupTitle: string;
} {
  const unit = detectUnitFromStrings(
    rec.c5,
    `${rec.c2} ${rec.c3} ${rec.c4} ${rec.c1} ${rec.notes}`
  );
  if (unit.code === 'JAG') {
    return { rank: 10, groupTitle: 'RAMAIS E LINHAS — JAGUARUANA (JAG)' };
  }
  if (unit.code === 'LIM') {
    return { rank: 20, groupTitle: 'RAMAIS E LINHAS — LIMOEIRO (LIM)' };
  }
  return { rank: 30, groupTitle: 'RAMAIS E LINHAS — OUTRAS UNIDADES' };
}

export function sortRamalRecords(records: TiRecord[]): TiRecord[] {
  return [...records].sort((a, b) => {
    const ca = classifyRamalRecord(a);
    const cb = classifyRamalRecord(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    if (a.sortOrder > 0 && b.sortOrder > 0 && a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    const cmp = naturalCmp(a.c1 || a.c7, b.c1 || b.c7);
    if (cmp !== 0) return cmp;
    return a.sortOrder - b.sortOrder;
  });
}

// ============================================================================
// UNIT CODE & SECTION ADD-PREFILL HELPERS FOR ALL MODULES
// ============================================================================
export function getRecordUnitCode(
  moduleId: string,
  rec: TiRecord
): 'JAG' | 'LIM' | '' {
  if (moduleId === 'macs') return classifyMacRecord(rec).unitCode;
  if (moduleId === 'impressoras') return classifyPrinterRecord(rec).unitCode;
  if (moduleId === 'radios_comunicadores') {
    return classifyRadioComunicadorRecord(rec).unitCode;
  }
  if (moduleId === 'cameras') {
    return getCameraDvrCode(rec)?.startsWith('L') ? 'LIM' : detectUnitFromStrings(rec.c2, `${rec.c1} ${rec.c4} ${rec.notes}`).code;
  }
  return detectUnitFromStrings(
    rec.c5 || rec.c4 || rec.c2,
    `${rec.c1} ${rec.c3} ${rec.c4} ${rec.notes}`
  ).code;
}

export function getSectionAddConfig(
  moduleId: string,
  groupTitle: string,
  allRecords: TiRecord[]
): { label: string; prefill: Partial<TiRecordInput> } {
  if (moduleId === 'cameras') {
    if (groupTitle.startsWith('DVRs / NVRs')) {
      return {
        label: 'Adicionar DVR',
        prefill: getCameraPrefillForGroup(groupTitle, allRecords),
      };
    }
    return {
      label: 'Adicionar Câmera',
      prefill: getCameraPrefillForGroup(groupTitle, allRecords),
    };
  }

  if (moduleId === 'office') {
    const famMatch = groupTitle.match(/^FAMÍLIA\s*—\s*(.+)$/i);
    if (famMatch) {
      const famRaw = famMatch[1].trim();
      const famTitle = famRaw
        .toLowerCase()
        .replace(/(?:^|\s)\S/g, (ch) => ch.toUpperCase());
      return {
        label: `Adicionar na Família ${famTitle}`,
        prefill: { c3: famTitle, c6: 'Atualizado' },
      };
    }
    if (groupTitle.includes('BUSINESS')) {
      return { label: 'Adicionar Conta Business', prefill: { c3: 'Business' } };
    }
    if (groupTitle.includes('VAGAS')) {
      return { label: 'Adicionar Vaga', prefill: { c6: 'Disponível' } };
    }
    return { label: 'Adicionar Conta Office', prefill: {} };
  }

  if (moduleId === 'logins') {
    const upper = groupTitle.toUpperCase();
    if (upper.includes('ROTEADORES')) {
      return { label: 'Adicionar Equipamento', prefill: { c5: 'MikroTik / Rede' } };
    }
    if (upper.includes('WI-FI')) {
      return { label: 'Adicionar Equipamento', prefill: { c5: 'Wi-Fi' } };
    }
    if (upper.includes('TELEFONIA')) {
      return { label: 'Adicionar Equipamento', prefill: { c5: 'Telefonia' } };
    }
    if (upper.includes('SERVIDORES')) {
      return { label: 'Adicionar Equipamento', prefill: { c5: 'Servidor' } };
    }
    if (upper.includes('E-MAIL')) {
      return { label: 'Adicionar Equipamento', prefill: { c5: 'E-mail' } };
    }
    if (upper.includes('IP RESERVADOS') || upper.includes('PASCA')) {
      return {
        label: 'Adicionar Equipamento',
        prefill: { c5: 'IP Reservados / Pasca Scan' },
      };
    }
    return { label: 'Adicionar Equipamento', prefill: {} };
  }

  if (moduleId === 'macs') {
    const unit = groupTitle.includes('LIMOEIRO')
      ? 'LIM'
      : groupTitle.includes('JAGUARUANA')
      ? 'JAG'
      : '';
    if (groupTitle.includes('NOTEBOOKS')) {
      return {
        label: 'Adicionar Notebook',
        prefill: { ...(unit ? { c4: unit } : {}), c5: 'Notebook' },
      };
    }
    if (groupTitle.includes('CELULARES')) {
      return {
        label: 'Adicionar Celular',
        prefill: { ...(unit ? { c4: unit } : {}), c5: 'Celular' },
      };
    }
    return {
      label: 'Adicionar Dispositivo',
      prefill: unit ? { c4: unit } : {},
    };
  }

  if (moduleId === 'impressoras') {
    const unit = groupTitle.includes('LIMOEIRO')
      ? 'LIM'
      : groupTitle.includes('JAGUARUANA')
      ? 'JAG'
      : '';
    return {
      label: unit ? `Adicionar Impressora ${unit}` : 'Adicionar Impressora',
      prefill: unit ? { c4: unit } : {},
    };
  }

  if (moduleId === 'radios_comunicadores') {
    const unit = groupTitle.includes('LIMOEIRO')
      ? 'LIM'
      : groupTitle.includes('JAGUARUANA')
      ? 'JAG'
      : '';
    if (groupTitle.includes('MOTOROLA')) {
      return {
        label: 'Adicionar Rádio Motorola',
        prefill: { c2: 'Motorola DEP450', ...(unit ? { c6: unit } : {}) },
      };
    }
    if (groupTitle.includes('BAOFENG')) {
      return {
        label: 'Adicionar Rádio Baofeng',
        prefill: { c2: 'Baofeng UV-9R Plus', ...(unit ? { c6: unit } : {}) },
      };
    }
    return {
      label: 'Adicionar Rádio',
      prefill: unit ? { c6: unit } : {},
    };
  }

  if (moduleId === 'notebooks') {
    if (groupTitle.includes('SSDs')) {
      return {
        label: 'Adicionar SSD / HD',
        prefill: { c1: 'SSD ', c5: 'Disponível' },
      };
    }
    if (groupTitle.includes('NOTEBOOKS')) {
      return {
        label: 'Adicionar Notebook',
        prefill: { c5: 'Disponível' },
      };
    }
    return { label: 'Adicionar Periférico', prefill: { c5: 'Disponível' } };
  }

  if (moduleId === 'ramais') {
    const unit = groupTitle.includes('LIMOEIRO')
      ? 'LIM'
      : groupTitle.includes('JAGUARUANA')
      ? 'JAG'
      : '';
    return {
      label: unit ? `Adicionar Ramal ${unit}` : 'Adicionar Ramal',
      prefill: unit ? { c5: unit } : {},
    };
  }

  return { label: 'Adicionar', prefill: {} };
}

// ============================================================================
// UNIFIED DISPLAY GROUPING & SORTING DISPATCHER FOR ANY MODULE
// ============================================================================
export function getModuleGroupAndSort(
  moduleId: string,
  records: TiRecord[]
): {
  sorted: TiRecord[];
  getGroupTitle: (rec: TiRecord) => string | null;
} {
  if (moduleId === 'logins') {
    return {
      sorted: [...records].sort(compareLoginRecords),
      getGroupTitle: (rec) => classifyLoginRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'cameras') {
    const dvrMap = buildDvrLocationMap(records);
    return {
      sorted: sortCameraRecords(records),
      getGroupTitle: (rec) => classifyCameraRecord(rec, dvrMap).groupTitle,
    };
  }
  if (moduleId === 'macs') {
    return {
      sorted: sortMacRecords(records),
      getGroupTitle: (rec) => classifyMacRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'impressoras') {
    return {
      sorted: sortPrinterRecords(records),
      getGroupTitle: (rec) => classifyPrinterRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'office') {
    return {
      sorted: sortOfficeRecords(records),
      getGroupTitle: (rec) => classifyOfficeRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'notebooks') {
    return {
      sorted: sortNotebookRecords(records),
      getGroupTitle: (rec) => classifyNotebookRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'radios_comunicadores') {
    return {
      sorted: sortRadioComunicadorRecords(records),
      getGroupTitle: (rec) => classifyRadioComunicadorRecord(rec).groupTitle,
    };
  }
  if (moduleId === 'ramais') {
    return {
      sorted: sortRamalRecords(records),
      getGroupTitle: (rec) => classifyRamalRecord(rec).groupTitle,
    };
  }

  return {
    sorted: [...records].sort((a, b) => a.sortOrder - b.sortOrder),
    getGroupTitle: () => null,
  };
}

// ============================================================================
// LIVE FIRESTORE CLEANUP & NORMALIZATION PLANNER (ALL ORGANIZED MODULES)
// ============================================================================
export interface RecordPatchOp {
  id: string;
  patch: Partial<
    Pick<
      TiRecord,
      'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'notes' | 'sortOrder'
    >
  >;
}

export interface GeneralCleanupPlan {
  toDeleteIds: string[];
  toUpdate: RecordPatchOp[];
}

export function planGeneralModulesNormalization(
  allRecords: TiRecord[],
  _isAdmin: boolean
): GeneralCleanupPlan {
  const toDeleteIds: string[] = [];
  const toUpdate: RecordPatchOp[] = [];

  const queueIfChanged = (
    orig: TiRecord,
    next: Partial<
      Pick<
        TiRecord,
        'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'notes' | 'sortOrder'
      >
    >
  ) => {
    const patch: RecordPatchOp['patch'] = {};
    let changed = false;
    (
      ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'notes', 'sortOrder'] as const
    ).forEach((key) => {
      if (next[key] !== undefined && next[key] !== orig[key]) {
        (patch as Record<string, unknown>)[key] = next[key];
        changed = true;
      }
    });
    if (changed) {
      toUpdate.push({ id: orig.id, patch });
    }
  };

  // 1. Impressoras: fix shifted columns + auto-detect toner + infer JAG/LIM + sortOrder
  const printers = allRecords.filter((r) => r.moduleId === 'impressoras');
  const normalizedPrinters = printers.map((rec) => {
    let { c1, c3, c4, c5, c6, c7 } = rec;
    if (looksLikePrinterModel(c5) && !looksLikePrinterModel(c1)) {
      const modelo = c5.trim();
      const setorHost = [c1.trim(), c3.trim()].filter((v) => v && v !== '-').join(' · ');
      const pinCandidate = c7.trim() && !c7.includes('/') ? c7.trim() : '';
      const dateCandidate = c7.includes('/') ? c7.trim() : '';
      c1 = modelo;
      c3 = setorHost;
      c5 = pinCandidate;
      c7 = dateCandidate;
    }
    if (!c4.trim()) {
      const unit = detectUnitFromStrings('', `${c1} ${c3} ${rec.notes}`);
      if (unit.code) c4 = unit.code;
    }
    if (!c6.trim()) {
      const toner = detectPrinterToner(`${c1} ${c5} ${rec.notes}`);
      if (toner) c6 = toner;
    }
    return { orig: rec, next: { ...rec, c1, c3, c4, c5, c6, c7 } };
  });
  normalizedPrinters.sort((a, b) => {
    const ca = classifyPrinterRecord(a.next);
    const cb = classifyPrinterRecord(b.next);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    return naturalCmp(a.next.c2 || a.next.c1, b.next.c2 || b.next.c1);
  });
  normalizedPrinters.forEach((item, idx) => {
    queueIfChanged(item.orig, {
      c1: item.next.c1,
      c3: item.next.c3,
      c4: item.next.c4,
      c5: item.next.c5,
      c6: item.next.c6,
      c7: item.next.c7,
      sortOrder: idx + 1,
    });
  });

  // 2. MACs: normalize 1->Celular, 2->Notebook, infer JAG/LIM & sortOrder
  const macs = allRecords.filter((r) => r.moduleId === 'macs');
  const normalizedMacs = macs.map((rec) => {
    const info = classifyMacRecord(rec);
    let c4 = rec.c4;
    if (!c4.trim() && info.unitCode) {
      c4 = info.unitCode;
    } else if (/^(russas|mpr)$/i.test(c4.trim())) {
      c4 = 'LIM';
    } else if (/^(jaguaruana|mpj)$/i.test(c4.trim())) {
      c4 = 'JAG';
    }

    let c5 = rec.c5;
    if (c5.trim() === '1' || /^1\s*[-–.)\s]/.test(norm(c5))) {
      c5 = 'Celular';
    } else if (c5.trim() === '2' || /^2\s*[-–.)\s]/.test(norm(c5))) {
      c5 = 'Notebook';
    } else if (!c5.trim() && info.normalizedTypeLabel) {
      c5 = info.normalizedTypeLabel;
    }
    return { orig: rec, next: { ...rec, c4, c5 } };
  });
  normalizedMacs.sort((a, b) => {
    const ca = classifyMacRecord(a.next);
    const cb = classifyMacRecord(b.next);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    return naturalCmp(a.next.c1, b.next.c1);
  });
  normalizedMacs.forEach((item, idx) => {
    queueIfChanged(item.orig, {
      c4: item.next.c4,
      c5: item.next.c5,
      sortOrder: idx + 1,
    });
  });

  // 3. Rádios Comunicadores: Russas -> LIMOEIRO + Jaguaruana first (Motorola -> Baofeng)
  const radios = allRecords.filter((r) => r.moduleId === 'radios_comunicadores');
  const normalizedRadios = radios.map((rec) => {
    const c1 = replaceRussasWithLimoeiro(rec.c1, false);
    const c4 = replaceRussasWithLimoeiro(rec.c4, false);
    const c5 = replaceRussasWithLimoeiro(rec.c5, false);
    const c6 = replaceRussasWithLimoeiro(rec.c6, true);
    const notes = replaceRussasWithLimoeiro(rec.notes, false);
    return { orig: rec, next: { ...rec, c1, c4, c5, c6, notes } };
  });
  normalizedRadios.sort((a, b) => {
    const ca = classifyRadioComunicadorRecord(a.next);
    const cb = classifyRadioComunicadorRecord(b.next);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    return naturalCmp(a.next.c1 || a.next.c4, b.next.c1 || b.next.c4);
  });
  normalizedRadios.forEach((item, idx) => {
    queueIfChanged(item.orig, {
      c1: item.next.c1,
      c4: item.next.c4,
      c5: item.next.c5,
      c6: item.next.c6,
      notes: item.next.notes,
      sortOrder: idx + 1,
    });
  });

  // 4. Ramais: split stuck Ramal + Número into c1 & c7, and move IP/Porta from c4 -> c6
  const ramais = allRecords.filter((r) => r.moduleId === 'ramais');
  const normalizedRamais = ramais.map((rec) => {
    let { c1, c4, c6, c7 } = rec;

    if (!c7.trim()) {
      const phoneMatch = c1.match(/((?:\(?\d{2}\)?\s*)?(?:9\d{4}|\d{4})[-.\s]?\d{4})/);
      if (phoneMatch) {
        const phone = phoneMatch[1].trim();
        const leftover = c1
          .replace(phoneMatch[0], '')
          .replace(/^[\s\-/|·:]+|[\s\-/|·:]+$/g, '')
          .trim();
        c7 = phone;
        c1 = leftover || '-';
      }
    }

    if (!c6.trim() && c4.trim()) {
      const ipMatch = c4.match(/(\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?)/);
      const portMatch = c4.match(/\bporta[:\s]*\d+/i);
      if (ipMatch || portMatch) {
        c6 = c4.trim();
        c4 = '';
      }
    }

    return { orig: rec, next: { ...rec, c1, c4, c6, c7 } };
  });
  normalizedRamais.sort((a, b) => {
    const ca = classifyRamalRecord(a.next);
    const cb = classifyRamalRecord(b.next);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    return naturalCmp(a.next.c1 || a.next.c7, b.next.c1 || b.next.c7);
  });
  normalizedRamais.forEach((item, idx) => {
    queueIfChanged(item.orig, {
      c1: item.next.c1,
      c4: item.next.c4,
      c6: item.next.c6,
      c7: item.next.c7,
      sortOrder: idx + 1,
    });
  });

  // 5. Câmeras: deduplicate DVRs / cameras + sort by DVR
  const cameras = allRecords.filter((r) => r.moduleId === 'cameras');
  const sortedCamCandidates = [...cameras].sort((a, b) => {
    const scoreDiff = cameraQualityScore(b) - cameraQualityScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return a.sortOrder - b.sortOrder;
  });
  const keptCameras: TiRecord[] = [];
  const camMergedMap = new Map<string, { orig: TiRecord; next: TiRecord }>();

  for (const cam of sortedCamCandidates) {
    const dup = keptCameras.find((k) => areCameraDuplicates(k, cam));
    if (!dup) {
      keptCameras.push(cam);
      camMergedMap.set(cam.id, { orig: cam, next: { ...cam } });
    } else {
      const target = camMergedMap.get(dup.id)!.next;
      if (!target.c2.trim() && cam.c2.trim()) target.c2 = cam.c2;
      if (!target.c3.trim() && cam.c3.trim()) target.c3 = cam.c3;
      if (!target.c4.trim() && cam.c4.trim()) target.c4 = cam.c4;
      if (!target.c5.trim() && cam.c5.trim()) target.c5 = cam.c5;
      if (!target.c6.trim() && cam.c6.trim()) target.c6 = cam.c6;
      if (!target.c7.trim() && cam.c7.trim()) target.c7 = cam.c7;
      if (!target.c8.trim() && cam.c8.trim()) target.c8 = cam.c8;
      if (!target.notes.trim() && cam.notes.trim()) target.notes = cam.notes;
      toDeleteIds.push(cam.id);
    }
  }
  const finalCameras = sortCameraRecords(
    Array.from(camMergedMap.values()).map((v) => v.next)
  );
  finalCameras.forEach((nextRec, idx) => {
    const entry = camMergedMap.get(nextRec.id)!;
    queueIfChanged(entry.orig, {
      c2: nextRec.c2,
      c3: nextRec.c3,
      c4: nextRec.c4,
      c5: nextRec.c5,
      c6: nextRec.c6,
      c7: nextRec.c7,
      c8: nextRec.c8,
      notes: nextRec.notes,
      sortOrder: idx + 1,
    });
  });

  // 6. Office: fix shifted columns + deduplicate exact duplicate email rows + sort by Family
  const officeRows = allRecords.filter((r) => r.moduleId === 'office');
  const normalizedOfficeCandidates = officeRows.map((rec) => {
    const fixed = normalizeOfficeRowFields(rec);
    return { orig: rec, next: { ...rec, ...fixed } };
  });
  const keptOffice: { orig: TiRecord; next: TiRecord }[] = [];
  for (const item of normalizedOfficeCandidates) {
    const emailKey = norm(item.next.c2);
    const userKey = alnum(item.next.c1);
    const dup = emailKey
      ? keptOffice.find(
          (k) => norm(k.next.c2) === emailKey && alnum(k.next.c1) === userKey
        )
      : undefined;
    if (!dup) {
      keptOffice.push(item);
    } else {
      if (!dup.next.c3.trim() && item.next.c3.trim()) dup.next.c3 = item.next.c3;
      if (!dup.next.c4.trim() && item.next.c4.trim()) dup.next.c4 = item.next.c4;
      if (!dup.next.c5.trim() && item.next.c5.trim()) dup.next.c5 = item.next.c5;
      if (!dup.next.c6.trim() && item.next.c6.trim()) dup.next.c6 = item.next.c6;
      toDeleteIds.push(item.orig.id);
    }
  }
  const sortedOffice = sortOfficeRecords(keptOffice.map((k) => k.next));
  sortedOffice.forEach((nextRec, idx) => {
    const entry = keptOffice.find((k) => k.orig.id === nextRec.id)!;
    queueIfChanged(entry.orig, {
      c1: nextRec.c1,
      c2: nextRec.c2,
      c3: nextRec.c3,
      c4: nextRec.c4,
      c5: nextRec.c5,
      c6: nextRec.c6,
      sortOrder: idx + 1,
    });
  });

  // 7. Notebooks e Periféricos
  const notebooks = allRecords.filter((r) => r.moduleId === 'notebooks');
  const sortedNotebooks = sortNotebookRecords(notebooks);
  sortedNotebooks.forEach((rec, idx) => {
    queueIfChanged(rec, { sortOrder: idx + 1 });
  });

  return { toDeleteIds, toUpdate };
}
