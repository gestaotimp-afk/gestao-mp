import { auth } from '../firebase';
import { isDesktopExeRuntime } from './runtimeEnv';
import type { TiRecord } from '../services/tiRecordsService';
import type { TiPlan } from '../services/tiPlansService';
import type { TiOvertimeEntry } from '../services/tiOvertimeService';
import type { ModuleDefinition } from '../data/modulesConfig';

export const BACKUP_FOLDER_PATH = 'C:\\Backup Gestao Ti';
export const BACKUP_CONFIG_KEY = 'mp_backup_config_v1';
export const BACKUP_LOCAL_HISTORY_KEY = 'mp_backup_local_history_v1';

export type BackupFrequency = '6h' | 'daily' | 'weekly';

export interface BackupScheduleConfig {
  enabled: boolean;
  frequency: BackupFrequency;
  keepLast: number;
  lastBackupAt: string | null;
  lastBackupName: string | null;
}

export interface BackupFileEntry {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  source: 'desktop' | 'browser';
  summary?: {
    records: number;
    loans: number;
    plans: number;
    overtime: number;
  };
}

export interface FullBackupPayload {
  app: 'Meri Pobo TI';
  schemaVersion: 1;
  createdAt: string;
  counts: {
    records: number;
    loans: number;
    customModules: number;
    plans: number;
    overtime: number;
  };
  records: Array<{
    moduleId: string;
    c1: string;
    c2: string;
    c3: string;
    c4: string;
    c5: string;
    c6: string;
    c7: string;
    c8: string;
    status: 'normal' | 'alerta' | 'desativado';
    notes: string;
    sortOrder: number;
  }>;
  customModules: Array<{
    id: string;
    title: string;
    headerSubtitle: string;
    theme: string;
    columns: Array<{ key: string; label: string }>;
  }>;
  plans: Array<{
    id: string;
    title: string;
    description: string;
    category: string;
    status: string;
    unit: string;
    sector: string;
    scheduledDate: string;
    notes: string;
  }>;
  overtimeEntries: Array<{
    id: string;
    employeeId: string;
    monthRef: string;
    year: number;
    day: number;
    minutes?: number;
    notes?: string;
  }>;
}

interface LocalStoredBackup {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  summary: BackupFileEntry['summary'];
  json: string;
}

export const DEFAULT_BACKUP_CONFIG: BackupScheduleConfig = {
  enabled: true,
  frequency: 'daily',
  keepLast: 20,
  lastBackupAt: null,
  lastBackupName: null,
};

export function readBackupConfig(): BackupScheduleConfig {
  try {
    const raw = window.localStorage.getItem(BACKUP_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_BACKUP_CONFIG };
    const parsed = JSON.parse(raw) as Partial<BackupScheduleConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_BACKUP_CONFIG.enabled,
      frequency:
        parsed.frequency === '6h' || parsed.frequency === 'daily' || parsed.frequency === 'weekly'
          ? parsed.frequency
          : DEFAULT_BACKUP_CONFIG.frequency,
      keepLast:
        typeof parsed.keepLast === 'number' && parsed.keepLast >= 5 && parsed.keepLast <= 100
          ? parsed.keepLast
          : DEFAULT_BACKUP_CONFIG.keepLast,
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
      lastBackupName: typeof parsed.lastBackupName === 'string' ? parsed.lastBackupName : null,
    };
  } catch {
    return { ...DEFAULT_BACKUP_CONFIG };
  }
}

export function saveBackupConfig(config: BackupScheduleConfig): void {
  try {
    window.localStorage.setItem(BACKUP_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota issues
  }
}

export function getFrequencyIntervalMs(frequency: BackupFrequency): number {
  if (frequency === '6h') return 6 * 60 * 60 * 1000;
  if (frequency === 'weekly') return 7 * 24 * 60 * 60 * 1000;
  return 24 * 60 * 60 * 1000;
}

export function isBackupDue(config: BackupScheduleConfig): boolean {
  if (!config.enabled) return false;
  if (!config.lastBackupAt) return true;
  const lastMs = Date.parse(config.lastBackupAt);
  if (Number.isNaN(lastMs)) return true;
  return Date.now() - lastMs >= getFrequencyIntervalMs(config.frequency);
}

export function formatBackupFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(
    date.getHours()
  )}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `backup_gestao_ti_${stamp}.json`;
}

export function buildBackupPayload(params: {
  records: TiRecord[];
  customModules: ModuleDefinition[];
  plans: TiPlan[];
  overtimeEntries: TiOvertimeEntry[];
}): FullBackupPayload {
  const loansCount = params.records.filter((r) => r.moduleId === 'emprestimos_ti').length;
  const planilhaCount = params.records.length - loansCount;

  return {
    app: 'Meri Pobo TI',
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    counts: {
      records: planilhaCount,
      loans: loansCount,
      customModules: params.customModules.length,
      plans: params.plans.length,
      overtime: params.overtimeEntries.length,
    },
    records: params.records.map((r) => ({
      moduleId: r.moduleId,
      c1: r.c1,
      c2: r.c2,
      c3: r.c3,
      c4: r.c4,
      c5: r.c5,
      c6: r.c6,
      c7: r.c7,
      c8: r.c8,
      status: r.status,
      notes: r.notes,
      sortOrder: r.sortOrder,
    })),
    customModules: params.customModules.map((m) => ({
      id: m.id,
      title: m.title,
      headerSubtitle: m.headerSubtitle,
      theme: m.theme,
      columns: m.columns.map((c) => ({ key: c.key, label: c.label })),
    })),
    plans: params.plans.map((p) => {
      const rec = p as unknown as Record<string, unknown>;
      return {
        id: String(rec.id || ''),
        title: String(rec.title || ''),
        description: String(rec.description || ''),
        category: String(rec.category || ''),
        status: String(rec.status || ''),
        unit: String(rec.unit || ''),
        sector: String(rec.sector || ''),
        scheduledDate: String(rec.scheduledDate || ''),
        notes: String(rec.notes || ''),
      };
    }),
    overtimeEntries: params.overtimeEntries.map((o) => {
      const rec = o as unknown as Record<string, unknown>;
      return {
        id: String(rec.id || ''),
        employeeId: String(rec.employeeId || ''),
        monthRef: String(rec.monthRef || ''),
        year: Number(rec.year || 0),
        day: Number(rec.day || 0),
        minutes: typeof rec.minutes === 'number' ? rec.minutes : undefined,
        notes: typeof rec.notes === 'string' ? rec.notes : undefined,
      };
    }),
  };
}

export function parseAndValidateBackupJson(rawText: string): FullBackupPayload {
  const parsed = JSON.parse(rawText) as Partial<FullBackupPayload>;
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.records)) {
    throw new Error('Arquivo inválido: não contém a lista de registros do Meri Pobo TI.');
  }
  const records = parsed.records
    .filter((r) => r && typeof r === 'object' && typeof r.moduleId === 'string' && typeof r.c1 === 'string')
    .map((r, idx) => ({
      moduleId: String(r.moduleId).trim(),
      c1: String(r.c1 || '-').trim().slice(0, 300) || '-',
      c2: String(r.c2 || '').trim().slice(0, 300),
      c3: String(r.c3 || '').trim().slice(0, 300),
      c4: String(r.c4 || '').trim().slice(0, 300),
      c5: String(r.c5 || '').trim().slice(0, 300),
      c6: String(r.c6 || '').trim().slice(0, 300),
      c7: String(r.c7 || '').trim().slice(0, 300),
      c8: String(r.c8 || '').trim().slice(0, 300),
      status:
        r.status === 'alerta' || r.status === 'desativado' || r.status === 'normal'
          ? r.status
          : ('normal' as const),
      notes: String(r.notes || '').trim().slice(0, 1000),
      sortOrder:
        typeof r.sortOrder === 'number' && Number.isFinite(r.sortOrder) && r.sortOrder >= 0
          ? Math.min(100000, Math.round(r.sortOrder))
          : idx,
    }));

  if (records.length === 0) {
    throw new Error('O arquivo de backup não possui registros válidos para restaurar.');
  }

  const loansCount = records.filter((r) => r.moduleId === 'emprestimos_ti').length;
  return {
    app: 'Meri Pobo TI',
    schemaVersion: 1,
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
    counts: {
      records: records.length - loansCount,
      loans: loansCount,
      customModules: Array.isArray(parsed.customModules) ? parsed.customModules.length : 0,
      plans: Array.isArray(parsed.plans) ? parsed.plans.length : 0,
      overtime: Array.isArray(parsed.overtimeEntries) ? parsed.overtimeEntries.length : 0,
    },
    records,
    customModules: Array.isArray(parsed.customModules) ? parsed.customModules : [],
    plans: Array.isArray(parsed.plans) ? parsed.plans : [],
    overtimeEntries: Array.isArray(parsed.overtimeEntries) ? parsed.overtimeEntries : [],
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

export function triggerJsonDownload(filename: string, jsonText: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function readLocalBackups(): LocalStoredBackup[] {
  try {
    const raw = window.localStorage.getItem(BACKUP_LOCAL_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalStoredBackup[]) : [];
  } catch {
    return [];
  }
}

function writeLocalBackups(items: LocalStoredBackup[]): void {
  // Keep trying with fewer items if localStorage quota is tight
  let slice = items;
  while (slice.length > 0) {
    try {
      window.localStorage.setItem(BACKUP_LOCAL_HISTORY_KEY, JSON.stringify(slice));
      return;
    } catch {
      slice = slice.slice(0, slice.length - 1);
    }
  }
  try {
    window.localStorage.removeItem(BACKUP_LOCAL_HISTORY_KEY);
  } catch {
    // ignore
  }
}

export async function listStoredBackups(): Promise<{
  mode: 'desktop' | 'browser';
  folder: string;
  files: BackupFileEntry[];
}> {
  if (isDesktopExeRuntime()) {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/backup/status', { headers, cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          folder?: string;
          files?: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
        };
        if (data?.ok) {
          return {
            mode: 'desktop',
            folder: data.folder || BACKUP_FOLDER_PATH,
            files: Array.isArray(data.files)
              ? data.files.map((f) => ({
                  filename: f.filename,
                  sizeBytes: f.sizeBytes,
                  createdAt: f.createdAt,
                  source: 'desktop' as const,
                }))
              : [],
          };
        }
      }
    } catch {
      // Fallback below if running an older exe build without /api/backup/*
    }
  }

  const localItems = readLocalBackups();
  return {
    mode: 'browser',
    folder: BACKUP_FOLDER_PATH,
    files: localItems.map((item) => ({
      filename: item.filename,
      sizeBytes: item.sizeBytes,
      createdAt: item.createdAt,
      source: 'browser' as const,
      summary: item.summary,
    })),
  };
}

export async function saveBackupNow(
  payload: FullBackupPayload,
  keepLast: number,
  options?: { alsoDownloadInBrowser?: boolean }
): Promise<{
  mode: 'desktop' | 'browser';
  filename: string;
  sizeBytes: number;
  savedToDisk: boolean;
}> {
  const filename = formatBackupFilename(new Date(payload.createdAt));
  const jsonText = JSON.stringify(payload, null, 2);
  const sizeBytes = new Blob([jsonText]).size;

  if (isDesktopExeRuntime()) {
    try {
      const headers = {
        ...(await getAuthHeaders()),
        'Content-Type': 'application/json',
      };
      const res = await fetch('/api/backup/save', {
        method: 'POST',
        headers,
        body: JSON.stringify({ filename, content: jsonText, keepLast }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; filename?: string };
        if (data?.ok) {
          return {
            mode: 'desktop',
            filename: data.filename || filename,
            sizeBytes,
            savedToDisk: true,
          };
        }
      }
    } catch {
      // Fall through to browser snapshot + download
    }
  }

  // Browser mode: save compressed snapshot in localStorage (up to 5 recent) + optional download
  const nextLocal: LocalStoredBackup[] = [
    {
      filename,
      createdAt: payload.createdAt,
      sizeBytes,
      summary: {
        records: payload.counts.records,
        loans: payload.counts.loans,
        plans: payload.counts.plans,
        overtime: payload.counts.overtime,
      },
      json: JSON.stringify(payload),
    },
    ...readLocalBackups(),
  ].slice(0, Math.min(5, Math.max(1, keepLast)));
  writeLocalBackups(nextLocal);

  if (options?.alsoDownloadInBrowser) {
    triggerJsonDownload(filename, jsonText);
  }

  return {
    mode: 'browser',
    filename,
    sizeBytes,
    savedToDisk: false,
  };
}

export async function readStoredBackup(entry: BackupFileEntry): Promise<FullBackupPayload> {
  if (entry.source === 'desktop' && isDesktopExeRuntime()) {
    const headers = {
      ...(await getAuthHeaders()),
      'Content-Type': 'application/json',
    };
    const res = await fetch('/api/backup/read', {
      method: 'POST',
      headers,
      body: JSON.stringify({ filename: entry.filename }),
    });
    if (!res.ok) {
      throw new Error('Não foi possível ler o backup em C:\\Backup Gestao Ti.');
    }
    const data = (await res.json()) as { ok?: boolean; content?: string; error?: string };
    if (!data?.ok || typeof data.content !== 'string') {
      throw new Error(data?.error || 'Backup inválido ou corrompido.');
    }
    return parseAndValidateBackupJson(data.content);
  }

  const found = readLocalBackups().find((item) => item.filename === entry.filename);
  if (!found) {
    throw new Error('Snapshot não encontrado no navegador.');
  }
  return parseAndValidateBackupJson(found.json);
}

export async function deleteStoredBackup(entry: BackupFileEntry): Promise<void> {
  if (entry.source === 'desktop' && isDesktopExeRuntime()) {
    const headers = {
      ...(await getAuthHeaders()),
      'Content-Type': 'application/json',
    };
    const res = await fetch('/api/backup/delete', {
      method: 'POST',
      headers,
      body: JSON.stringify({ filename: entry.filename }),
    });
    if (!res.ok) {
      throw new Error('Não foi possível excluir o backup do disco.');
    }
    return;
  }

  const filtered = readLocalBackups().filter((item) => item.filename !== entry.filename);
  writeLocalBackups(filtered);
}

export async function openBackupFolder(): Promise<{ ok: boolean; error?: string }> {
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      error:
        'A abertura direta de C:\\Backup Gestao Ti funciona dentro do programa Windows (MeriPoboTI.exe). No navegador, use "Baixar backup (.json)" ou "Salvar em pasta local".',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/backup/open-folder', {
      method: 'POST',
      headers,
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || 'Atualize o MeriPoboTI.exe para abrir C:\\Backup Gestao Ti automaticamente.',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Falha ao comunicar com o MeriPoboTI.exe para abrir a pasta.',
    };
  }
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
