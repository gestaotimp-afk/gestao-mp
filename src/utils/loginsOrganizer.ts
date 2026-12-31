import type { TiRecord } from '../services/tiRecordsService';

export interface LoginCategoryInfo {
  rank: number;
  groupTitle: string;
  defaultCategoryLabel: string;
}

function normText(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function alnumKey(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normAccess(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .replace(/\s+/g, '');
}

export function classifyLoginRecord(rec: {
  c1?: string;
  c2?: string;
  c5?: string;
}): LoginCategoryInfo {
  const cat = normText(rec.c5 || '');
  const title = normText(rec.c1 || '');
  const access = normText(rec.c2 || '');
  const titleAndCat = `${cat} ${title} ${access}`;

  // Respect explicit E-mail / Telefonia categories first
  if (cat === 'e mail' || cat === 'email' || cat === 'webmail') {
    return {
      rank: 40,
      groupTitle: 'E-mail',
      defaultCategoryLabel: 'E-mail',
    };
  }
  if (cat === 'telefonia' || cat === 'voip' || cat === 'ramais') {
    return {
      rank: 50,
      groupTitle: 'Telefonia',
      defaultCategoryLabel: 'Telefonia',
    };
  }
  if (
    cat.includes('ip reservado') ||
    cat.includes('pasca') ||
    cat.includes('scan') ||
    cat === 'outros'
  ) {
    return {
      rank: 70,
      groupTitle: 'IP Reservados / Pasca Scan',
      defaultCategoryLabel: 'IP Reservados / Pasca Scan',
    };
  }

  // 1. Roteadores, MikroTik, Switches e Enlaces
  if (
    /\b(roteador|roteadores|router|mikrotik|ccr|rb\d+|hap|sxt|lhg|omnitik|fortinet|fortigate|rf301k|intelysys|gateway|firewall)\b/.test(
      titleAndCat
    ) ||
    cat === 'rede' ||
    title.includes('login ccr') ||
    title.includes('senha ccr')
  ) {
    return {
      rank: 10,
      groupTitle: 'Roteadores, MikroTik, Switches e Enlaces',
      defaultCategoryLabel: 'Roteador / MikroTik',
    };
  }
  if (/\b(switch|switches|css326|crs\d+)\b/.test(titleAndCat)) {
    return {
      rank: 12,
      groupTitle: 'Roteadores, MikroTik, Switches e Enlaces',
      defaultCategoryLabel: 'Switch',
    };
  }
  if (/\b(enlace|mimosa|ptp|antena|radioenlace)\b/.test(titleAndCat)) {
    return {
      rank: 14,
      groupTitle: 'Roteadores, MikroTik, Switches e Enlaces',
      defaultCategoryLabel: 'Enlace',
    };
  }

  // 2. Redes Wi-Fi, Controladoras e Pontos de Acesso (Grandstream / UniFi / EAP)
  if (
    cat === 'wi fi' ||
    cat === 'wifi' ||
    title.startsWith('mp ') ||
    title.startsWith('wifi') ||
    /\bssid\b/.test(titleAndCat)
  ) {
    return {
      rank: 20,
      groupTitle: 'Redes Wi-Fi e Pontos de Acesso',
      defaultCategoryLabel: 'Wi-Fi',
    };
  }
  if (
    /\b(controladora|design wifi)\b/.test(title) ||
    (cat === 'unifi' && /\b(design|controller|controladora)\b/.test(titleAndCat))
  ) {
    return {
      rank: 22,
      groupTitle: 'Redes Wi-Fi e Pontos de Acesso',
      defaultCategoryLabel: 'Controladora Wi-Fi',
    };
  }
  if (
    /\b(grandstream|gwm|gwn|unifi|access point|eap|tp link|ap)\b/.test(titleAndCat)
  ) {
    return {
      rank: 24,
      groupTitle: 'Redes Wi-Fi e Pontos de Acesso',
      defaultCategoryLabel: 'Access Point',
    };
  }

  // 3. Servidores, Cloud, Monitoramento, Acesso Remoto e Sistemas
  if (
    /\b(servidor|server|proxmox|vm|rdp|ts server|cpanel|nas|cloud ex2)\b/.test(
      titleAndCat
    )
  ) {
    return {
      rank: 30,
      groupTitle: 'Servidores, Cloud e Sistemas',
      defaultCategoryLabel: 'Servidor',
    };
  }
  if (/\b(cloud|zabbix|grafana|monitoramento)\b/.test(titleAndCat)) {
    return {
      rank: 32,
      groupTitle: 'Servidores, Cloud e Sistemas',
      defaultCategoryLabel: 'Cloud / Monitoramento',
    };
  }
  if (
    /\b(acesso remoto|rustdesk|anydesk|teamviewer|sistema|gerador de voz|speechgen)\b/.test(
      titleAndCat
    )
  ) {
    return {
      rank: 34,
      groupTitle: 'Servidores, Cloud e Sistemas',
      defaultCategoryLabel: 'Sistema',
    };
  }

  // 4. E-mail
  if (/\b(e mail|email|webmail|tabindexmail|mail)\b/.test(titleAndCat)) {
    return {
      rank: 40,
      groupTitle: 'E-mail',
      defaultCategoryLabel: 'E-mail',
    };
  }

  // 5. Telefonia
  if (
    /\b(telefonia|voip|central telefonica|gw 280|ramal|ramais|base telefone|base voip|base 01|cip850|sip)\b/.test(
      titleAndCat
    )
  ) {
    return {
      rank: 50,
      groupTitle: 'Telefonia',
      defaultCategoryLabel: 'Telefonia',
    };
  }

  return {
    rank: 70,
    groupTitle: 'IP Reservados / Pasca Scan',
    defaultCategoryLabel: 'IP Reservados / Pasca Scan',
  };
}

export interface LoginTabInfo {
  key: string;
  label: string;
  groupTitle: string;
  addLabel: string;
  defaultCategoryLabel: string;
  count: number;
}

const LOGIN_TAB_DEFS: Omit<LoginTabInfo, 'count'>[] = [
  {
    key: '1',
    label: 'Roteadores e Switches',
    groupTitle: 'Roteadores, MikroTik, Switches e Enlaces',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'MikroTik / Rede',
  },
  {
    key: '2',
    label: 'Wi-Fi e APs',
    groupTitle: 'Redes Wi-Fi e Pontos de Acesso',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'Wi-Fi',
  },
  {
    key: '3',
    label: 'Servidores e Sistemas',
    groupTitle: 'Servidores, Cloud e Sistemas',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'Servidor',
  },
  {
    key: '4',
    label: 'E-mail',
    groupTitle: 'E-mail',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'E-mail',
  },
  {
    key: '5',
    label: 'Telefonia',
    groupTitle: 'Telefonia',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'Telefonia',
  },
  {
    key: '7',
    label: 'IP Reservados/Pasca Scan',
    groupTitle: 'IP Reservados / Pasca Scan',
    addLabel: 'Adicionar Equipamento',
    defaultCategoryLabel: 'IP Reservados / Pasca Scan',
  },
];

export function getLoginTabKey(rec: { c1?: string; c2?: string; c5?: string }): string {
  return String(Math.floor(classifyLoginRecord(rec).rank / 10));
}

export function extractLoginTabs(records: TiRecord[]): LoginTabInfo[] {
  const counts = new Map<string, number>();
  for (const r of records) {
    const key = getLoginTabKey(r);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return LOGIN_TAB_DEFS.map((def) => ({
    ...def,
    count: counts.get(def.key) || 0,
  })).filter((t) => t.count > 0 || t.key === '7');
}

export function compareLoginRecords(
  a: { c1?: string; c2?: string; c5?: string; sortOrder?: number },
  b: { c1?: string; c2?: string; c5?: string; sortOrder?: number }
): number {
  const ca = classifyLoginRecord(a);
  const cb = classifyLoginRecord(b);
  const groupRankA = Math.floor(ca.rank / 10);
  const groupRankB = Math.floor(cb.rank / 10);
  if (groupRankA !== groupRankB) return groupRankA - groupRankB;

  const sa = a.sortOrder || 0;
  const sb = b.sortOrder || 0;
  if (sa > 0 && sb > 0 && sa !== sb) return sa - sb;

  if (ca.rank !== cb.rank) return ca.rank - cb.rank;

  const titleCmp = (a.c1 || '').localeCompare(b.c1 || '', 'pt-BR', {
    sensitivity: 'base',
    numeric: true,
  });
  if (titleCmp !== 0) return titleCmp;

  return sa - sb;
}

function areLoginsDuplicates(a: TiRecord, b: TiRecord): boolean {
  const c1a = alnumKey(a.c1);
  const c1b = alnumKey(b.c1);
  const c2a = normAccess(a.c2);
  const c2b = normAccess(b.c2);
  const c3a = alnumKey(a.c3);
  const c3b = alnumKey(b.c3);
  const c4a = a.c4.trim();
  const c4b = b.c4.trim();

  // Exact or near-identical title with compatible IP/URL and user
  if (c1a && c1a === c1b) {
    const accessCompatible = !c2a || !c2b || c2a === c2b;
    const userCompatible = !c3a || !c3b || c3a === c3b;
    const passCompatible = !c4a || !c4b || c4a === c4b;
    if (accessCompatible && userCompatible && passCompatible) {
      return true;
    }
    if (accessCompatible && userCompatible) {
      return true;
    }
  }

  // Same access endpoint + same login + same password
  if (c2a.length >= 5 && c2a === c2b && c3a && c3a === c3b && c4a && c4a === c4b) {
    return true;
  }

  return false;
}

function richnessScore(rec: TiRecord): number {
  let score = 0;
  if (rec.status !== 'normal') score += 3;
  if (rec.c1.trim() && rec.c1.trim() !== '-') score += 2;
  if (rec.c2.trim()) score += 2;
  if (rec.c3.trim()) score += 2;
  if (rec.c4.trim()) score += 2;
  if (rec.c5.trim()) score += 2;
  if (rec.c6.trim()) score += 2;
  if (rec.notes.trim()) score += 2;
  return score;
}

export interface DeduplicateLoginsPlan {
  toDeleteIds: string[];
  toUpdate: {
    id: string;
    patch: {
      c2: string;
      c3: string;
      c4: string;
      c5: string;
      c6: string;
      c7: string;
      c8: string;
      notes: string;
      sortOrder: number;
    };
  }[];
  removedCount: number;
  reorderedCount: number;
}

export function planLoginsCleanup(
  loginRecords: TiRecord[],
  _isAdmin: boolean
): DeduplicateLoginsPlan {
  // Sort candidate records best-first within identical groups so richer rows survive
  const sortedByQuality = [...loginRecords].sort((a, b) => {
    const scoreDiff = richnessScore(b) - richnessScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    return a.sortOrder - b.sortOrder;
  });

  const kept: TiRecord[] = [];
  const mergedDataByKeptId = new Map<string, TiRecord>();
  const toDeleteIds: string[] = [];

  for (const rec of sortedByQuality) {
    const match = kept.find((k) => areLoginsDuplicates(k, rec));
    if (!match) {
      kept.push(rec);
      mergedDataByKeptId.set(rec.id, { ...rec });
    } else {
      // Merge any non-empty fields from duplicate into surviving record
      const target = mergedDataByKeptId.get(match.id)!;
      if (!target.c2.trim() && rec.c2.trim()) target.c2 = rec.c2;
      if (!target.c3.trim() && rec.c3.trim()) target.c3 = rec.c3;
      if (!target.c4.trim() && rec.c4.trim()) target.c4 = rec.c4;
      if (!target.c5.trim() && rec.c5.trim()) target.c5 = rec.c5;
      if (!target.c6.trim() && rec.c6.trim()) target.c6 = rec.c6;
      if (!target.c7.trim() && rec.c7.trim()) target.c7 = rec.c7;
      if (!target.c8.trim() && rec.c8.trim()) target.c8 = rec.c8;
      if (!target.notes.trim() && rec.notes.trim()) target.notes = rec.notes;
      toDeleteIds.push(rec.id);
    }
  }

  // Sort surviving records cleanly by category rank -> alphabetical c1
  const orderedKept = Array.from(mergedDataByKeptId.values()).sort(compareLoginRecords);

  const toUpdate: DeduplicateLoginsPlan['toUpdate'] = [];
  orderedKept.forEach((rec, index) => {
    const original = loginRecords.find((r) => r.id === rec.id)!;
    const nextSortOrder = index + 1;
    const categoryInfo = classifyLoginRecord(rec);
    const nextC5 = rec.c5.trim() || categoryInfo.defaultCategoryLabel;

    const changed =
      original.sortOrder !== nextSortOrder ||
      original.c2 !== rec.c2 ||
      original.c3 !== rec.c3 ||
      original.c4 !== rec.c4 ||
      original.c5 !== nextC5 ||
      original.c6 !== rec.c6 ||
      original.c7 !== rec.c7 ||
      original.c8 !== rec.c8 ||
      original.notes !== rec.notes;

    if (changed) {
      toUpdate.push({
        id: rec.id,
        patch: {
          c2: rec.c2,
          c3: rec.c3,
          c4: rec.c4,
          c5: nextC5,
          c6: rec.c6,
          c7: rec.c7,
          c8: rec.c8,
          notes: rec.notes,
          sortOrder: nextSortOrder,
        },
      });
    }
  });

  return {
    toDeleteIds,
    toUpdate,
    removedCount: toDeleteIds.length,
    reorderedCount: toUpdate.length,
  };
}
