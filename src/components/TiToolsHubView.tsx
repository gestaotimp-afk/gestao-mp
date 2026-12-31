import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  HardDriveDownload,
  PackageCheck,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type { ModuleDefinition, ModuleId } from '../data/modulesConfig';
import type { TiRecord, TiRecordInput } from '../services/tiRecordsService';
import type { TiPlan } from '../services/tiPlansService';
import type { TiOvertimeEntry } from '../services/tiOvertimeService';
import {
  BACKUP_FOLDER_PATH,
  buildBackupPayload,
  deleteStoredBackup,
  formatBytesCompact,
  listStoredBackups,
  openBackupFolder,
  parseAndValidateBackupJson,
  readStoredBackup,
  saveBackupNow,
  triggerJsonDownload,
  type BackupFileEntry,
  type BackupFrequency,
  type BackupScheduleConfig,
  type FullBackupPayload,
} from '../utils/backupService';
import { scanSpreadsheetDuplicates } from '../utils/duplicateDetector';

export type TiToolsTab = 'backup' | 'loans' | 'duplicates';

const LOAN_MODULE_ID = 'emprestimos_ti';
const LOAN_CATEGORIES = [
  'Notebook',
  'Rádio',
  'Tablet',
  'Cabo / Adaptador',
  'Carregador / Fonte',
  'Ferramenta',
  'Periférico',
  'Outro',
] as const;

interface TiToolsHubViewProps {
  records: TiRecord[];
  allModules: ModuleDefinition[];
  customModules: ModuleDefinition[];
  plans: TiPlan[];
  overtimeEntries: TiOvertimeEntry[];
  backupConfig: BackupScheduleConfig;
  onUpdateBackupConfig: (next: BackupScheduleConfig) => void;
  onRestoreBackup: (payload: FullBackupPayload, mode: 'merge' | 'replace_planilha') => Promise<void>;
  onCreateLoan: (input: TiRecordInput) => Promise<void>;
  onUpdateLoan: (id: string, input: Partial<TiRecordInput>) => Promise<void>;
  onDeleteRecord: (id: string) => Promise<void>;
  onOpenModule: (moduleId: ModuleId) => void;
  onEditRecord: (record: TiRecord) => void;
  initialTab?: TiToolsTab;
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateBr(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso || '').trim());
  if (!m) return iso || '-';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatDateTimeBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || '-';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function isLoanOverdue(record: TiRecord): boolean {
  if (record.status === 'normal' || record.status === 'desativado') return false;
  if (record.c7.trim()) return false;
  const due = record.c6.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return due < todayIso();
}

interface LoanFormState {
  id: string | null;
  item: string;
  serial: string;
  borrower: string;
  sector: string;
  loanDate: string;
  dueDate: string;
  returnDate: string;
  category: string;
  notes: string;
}

function emptyLoanForm(): LoanFormState {
  const today = todayIso();
  const due = new Date();
  due.setDate(due.getDate() + 3);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dueIso = `${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}`;
  return {
    id: null,
    item: '',
    serial: '',
    borrower: '',
    sector: 'JAG — ',
    loanDate: today,
    dueDate: dueIso,
    returnDate: '',
    category: 'Notebook',
    notes: '',
  };
}

export function TiToolsHubView({
  records,
  allModules,
  customModules,
  plans,
  overtimeEntries,
  backupConfig,
  onUpdateBackupConfig,
  onRestoreBackup,
  onCreateLoan,
  onUpdateLoan,
  onDeleteRecord,
  onOpenModule,
  onEditRecord,
  initialTab = 'backup',
}: TiToolsHubViewProps) {
  const [activeTab, setActiveTab] = useState<TiToolsTab>(initialTab);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((kind: 'ok' | 'error', text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // =========================================================================
  // TAB 1: BACKUP (#10 — C:\Backup Gestao Ti)
  // =========================================================================
  const [backupMode, setBackupMode] = useState<'desktop' | 'browser'>('browser');
  const [backupFolder, setBackupFolder] = useState<string>(BACKUP_FOLDER_PATH);
  const [backupFiles, setBackupFiles] = useState<BackupFileEntry[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [runningBackup, setRunningBackup] = useState(false);
  const [restorePreview, setRestorePreview] = useState<{
    sourceLabel: string;
    payload: FullBackupPayload;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace_planilha'>('merge');
  const [pendingDeleteBackup, setPendingDeleteBackup] = useState<BackupFileEntry | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshBackups = useCallback(async () => {
    setLoadingBackups(true);
    try {
      const res = await listStoredBackups();
      setBackupMode(res.mode);
      setBackupFolder(res.folder);
      setBackupFiles(res.files);
    } finally {
      setLoadingBackups(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'backup') {
      void refreshBackups();
    }
  }, [activeTab, refreshBackups]);

  const handleRunBackupNow = async (alsoDownload: boolean) => {
    setRunningBackup(true);
    try {
      const payload = buildBackupPayload({
        records,
        customModules,
        plans,
        overtimeEntries,
      });
      const result = await saveBackupNow(payload, backupConfig.keepLast, {
        alsoDownloadInBrowser: alsoDownload,
      });
      onUpdateBackupConfig({
        ...backupConfig,
        lastBackupAt: payload.createdAt,
        lastBackupName: result.filename,
      });
      await refreshBackups();
      if (result.savedToDisk) {
        showNotice('ok', `Backup salvo em ${backupFolder}\\${result.filename}.`);
      } else if (alsoDownload) {
        showNotice('ok', `Backup gerado e baixado: ${result.filename}.`);
      } else {
        showNotice(
          'ok',
          `Snapshot salvo no navegador (${result.filename}). Use "Baixar .json" para guardar uma cópia em ${BACKUP_FOLDER_PATH}.`
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Falha ao gerar backup.');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleOpenFolder = async () => {
    const res = await openBackupFolder();
    if (res.ok) {
      showNotice('ok', `Pasta ${backupFolder} aberta no Windows Explorer.`);
    } else {
      showNotice('error', res.error || 'Não foi possível abrir a pasta.');
    }
  };

  const handleDownloadSnapshot = async (entry: BackupFileEntry) => {
    try {
      const payload = await readStoredBackup(entry);
      triggerJsonDownload(entry.filename, JSON.stringify(payload, null, 2));
      showNotice('ok', `Download iniciado: ${entry.filename}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao baixar backup.');
    }
  };

  const handlePreviewRestoreFromEntry = async (entry: BackupFileEntry) => {
    try {
      const payload = await readStoredBackup(entry);
      setRestoreMode('merge');
      setRestorePreview({ sourceLabel: entry.filename, payload });
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao ler backup.');
    }
  };

  const handleImportJsonFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const payload = parseAndValidateBackupJson(text);
      setRestoreMode('merge');
      setRestorePreview({ sourceLabel: file.name, payload });
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Arquivo JSON inválido.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setRestoring(true);
    try {
      await onRestoreBackup(restorePreview.payload, restoreMode);
      showNotice('ok', `Restauração concluída a partir de ${restorePreview.sourceLabel}.`);
      setRestorePreview(null);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Falha ao restaurar backup.');
    } finally {
      setRestoring(false);
    }
  };

  const handleConfirmDeleteBackup = async () => {
    if (!pendingDeleteBackup) return;
    try {
      await deleteStoredBackup(pendingDeleteBackup);
      await refreshBackups();
      showNotice('ok', `Backup removido: ${pendingDeleteBackup.filename}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao excluir backup.');
    } finally {
      setPendingDeleteBackup(null);
    }
  };

  // =========================================================================
  // TAB 2: EMPRÉSTIMOS TEMPORÁRIOS (#14)
  // =========================================================================
  const loans = useMemo(
    () =>
      records
        .filter((r) => r.moduleId === LOAN_MODULE_ID)
        .sort((a, b) => {
          const aRet = a.status === 'normal' || Boolean(a.c7.trim()) ? 1 : 0;
          const bRet = b.status === 'normal' || Boolean(b.c7.trim()) ? 1 : 0;
          if (aRet !== bRet) return aRet - bRet;
          const aOver = isLoanOverdue(a) ? 0 : 1;
          const bOver = isLoanOverdue(b) ? 0 : 1;
          if (aOver !== bOver) return aOver - bOver;
          return (b.c5 || '').localeCompare(a.c5 || '') || a.c1.localeCompare(b.c1);
        }),
    [records]
  );

  const [loanFilter, setLoanFilter] = useState<'active' | 'overdue' | 'returned' | 'all'>('active');
  const [loanSearch, setLoanSearch] = useState('');
  const [loanModal, setLoanModal] = useState<LoanFormState | null>(null);
  const [savingLoan, setSavingLoan] = useState(false);
  const [pendingDeleteLoan, setPendingDeleteLoan] = useState<TiRecord | null>(null);

  const loanStats = useMemo(() => {
    let active = 0;
    let overdue = 0;
    let returned = 0;
    for (const l of loans) {
      if (l.status === 'normal' || l.c7.trim()) {
        returned += 1;
      } else {
        active += 1;
        if (isLoanOverdue(l)) overdue += 1;
      }
    }
    return { active, overdue, returned, total: loans.length };
  }, [loans]);

  const filteredLoans = useMemo(() => {
    const q = loanSearch.trim().toLowerCase();
    return loans.filter((l) => {
      const isReturned = l.status === 'normal' || Boolean(l.c7.trim());
      const overdue = isLoanOverdue(l);
      if (loanFilter === 'active' && isReturned) return false;
      if (loanFilter === 'overdue' && !overdue) return false;
      if (loanFilter === 'returned' && !isReturned) return false;
      if (!q) return true;
      return (
        l.c1.toLowerCase().includes(q) ||
        l.c2.toLowerCase().includes(q) ||
        l.c3.toLowerCase().includes(q) ||
        l.c4.toLowerCase().includes(q) ||
        l.c8.toLowerCase().includes(q) ||
        l.notes.toLowerCase().includes(q)
      );
    });
  }, [loans, loanFilter, loanSearch]);

  const handleSaveLoan = async (e: FormEvent) => {
    e.preventDefault();
    if (!loanModal) return;
    if (!loanModal.item.trim() || !loanModal.borrower.trim()) {
      showNotice('error', 'Informe o item emprestado e o nome do colaborador.');
      return;
    }
    setSavingLoan(true);
    try {
      const returned = Boolean(loanModal.returnDate.trim());
      const input: TiRecordInput = {
        moduleId: LOAN_MODULE_ID,
        c1: loanModal.item.trim(),
        c2: loanModal.serial.trim(),
        c3: loanModal.borrower.trim(),
        c4: loanModal.sector.trim(),
        c5: loanModal.loanDate.trim() || todayIso(),
        c6: loanModal.dueDate.trim(),
        c7: loanModal.returnDate.trim(),
        c8: loanModal.category.trim() || 'Outro',
        status: returned ? 'normal' : 'alerta',
        notes: loanModal.notes.trim(),
        sortOrder: loanModal.id ? 0 : loans.length,
      };
      if (loanModal.id) {
        await onUpdateLoan(loanModal.id, input);
        showNotice('ok', 'Empréstimo atualizado com sucesso.');
      } else {
        await onCreateLoan(input);
        showNotice('ok', 'Empréstimo registrado e sincronizado na nuvem.');
      }
      setLoanModal(null);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao salvar empréstimo.');
    } finally {
      setSavingLoan(false);
    }
  };

  const handleMarkReturned = async (loan: TiRecord) => {
    try {
      await onUpdateLoan(loan.id, {
        c7: todayIso(),
        status: 'normal',
      });
      showNotice('ok', `Devolução registrada: ${loan.c1}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao registrar devolução.');
    }
  };

  const handleReopenLoan = async (loan: TiRecord) => {
    try {
      await onUpdateLoan(loan.id, {
        c7: '',
        status: 'alerta',
      });
      showNotice('ok', `Empréstimo reaberto: ${loan.c1}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Erro ao reabrir empréstimo.');
    }
  };

  // =========================================================================
  // TAB 3: DETECTOR DE DUPLICIDADES (#24)
  // =========================================================================
  const [dupDeviceType, setDupDeviceType] = useState<string>('all');
  const [dupSearch, setDupSearch] = useState('');
  const [pendingDeleteDupRecord, setPendingDeleteDupRecord] = useState<{
    record: TiRecord;
    moduleTitle: string;
  } | null>(null);

  const allIssues = useMemo(
    () => scanSpreadsheetDuplicates(records, allModules),
    [records, allModules]
  );

  const availableDeviceTypes = useMemo(() => {
    const types = new Set<string>();
    for (const issue of allIssues) {
      for (const hit of issue.records) {
        types.add(hit.deviceType);
      }
    }
    return Array.from(types).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [allIssues]);

  const dupStats = useMemo(() => {
    const totalHits = allIssues.reduce((sum, i) => sum + i.records.length, 0);
    const affectedModules = new Set<string>();
    const camRouterIps = new Set<string>();
    for (const issue of allIssues) {
      for (const hit of issue.records) {
        affectedModules.add(hit.moduleTitle);
        if (
          hit.deviceType === 'Câmera' ||
          hit.deviceType === 'DVR / NVR' ||
          hit.deviceType === 'Roteador / Rede' ||
          hit.deviceType === 'Switch'
        ) {
          camRouterIps.add(issue.value);
        }
      }
    }
    return {
      total: allIssues.length,
      critical: allIssues.length,
      totalHits,
      affectedModules: affectedModules.size,
      camRouterCount: camRouterIps.size,
    };
  }, [allIssues]);

  const filteredIssues = useMemo(() => {
    const q = dupSearch.trim().toLowerCase();
    return allIssues.filter((issue) => {
      if (
        dupDeviceType !== 'all' &&
        !issue.records.some((hit) => hit.deviceType === dupDeviceType)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        issue.value.toLowerCase().includes(q) ||
        issue.description.toLowerCase().includes(q) ||
        issue.records.some(
          (hit) =>
            hit.deviceType.toLowerCase().includes(q) ||
            hit.moduleTitle.toLowerCase().includes(q) ||
            hit.record.c1.toLowerCase().includes(q) ||
            hit.record.c2.toLowerCase().includes(q) ||
            hit.record.c3.toLowerCase().includes(q)
        )
      );
    });
  }, [allIssues, dupDeviceType, dupSearch]);

  const handleExportDuplicates = () => {
    const rows = filteredIssues.flatMap((issue) =>
      issue.records.map((hit) => ({
        IP: issue.value,
        Equipamento_Tipo: hit.deviceType,
        Módulo: hit.moduleTitle,
        Campo: hit.fieldLabel,
        Item: hit.record.c1,
        Col2: hit.record.c2,
        Col3: hit.record.c3,
        Status: hit.record.status,
      }))
    );
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'IPs Duplicados');
    XLSX.writeFile(wb, `auditoria_ips_duplicados_ti_${todayIso()}.xlsx`);
    showNotice('ok', 'Relatório de IPs duplicados exportado para Excel.');
  };

  const planilhaRecordsCount = records.length - loans.length;

  return (
    <div className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Central de Controle TI
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Backup agendado (<span className="font-mono">{BACKUP_FOLDER_PATH}</span>), empréstimos temporários e auditoria de duplicidades.
          </p>
        </div>

        {/* Tab Switcher */}
        <div
          role="tablist"
          aria-label="Ferramentas da Central de Controle TI"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/80 dark:bg-[#111827] border border-slate-300/80 dark:border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            onClick={() => setActiveTab('backup')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeTab === 'backup'
                ? 'bg-white dark:bg-sky-600 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>Backup</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'loans'}
            onClick={() => setActiveTab('loans')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeTab === 'loans'
                ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <PackageCheck className="w-3.5 h-3.5" />
            <span>Empréstimos</span>
            {loanStats.overdue > 0 ? (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-500 text-white">
                {loanStats.overdue}
              </span>
            ) : loanStats.active > 0 ? (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-slate-500/20 text-slate-700 dark:text-slate-200">
                {loanStats.active}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'duplicates'}
            onClick={() => setActiveTab('duplicates')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              activeTab === 'duplicates'
                ? 'bg-white dark:bg-rose-600 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ScanSearch className="w-3.5 h-3.5" />
            <span>IPs Duplicados</span>
            {dupStats.total > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-rose-500 text-white">
                {dupStats.total}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Inline Notice */}
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-xs font-medium border ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/50 dark:border-emerald-800/80 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/50 dark:border-rose-800/80 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: BACKUP AUTOMÁTICO (#10 — C:\Backup Gestao Ti)              */}
      {/* ================================================================= */}
      {activeTab === 'backup' && (
        <div className="space-y-4">
          {/* Folder + Actions Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-400">
                    Pasta oficial de backup no Windows
                  </div>
                  <div className="text-lg font-mono font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <FolderOpen className="w-5 h-5 text-sky-500 shrink-0" />
                    <span>{backupFolder}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {backupMode === 'desktop'
                      ? 'Conectado ao MeriPoboTI.exe — os backups são gravados automaticamente direto nessa pasta.'
                      : 'Modo navegador: salva snapshots automáticos aqui e permite baixar/importar arquivos .json para guardar em C:\\Backup Gestao Ti. No MeriPoboTI.exe, grava direto no disco C:.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleOpenFolder()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir pasta</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {planilhaRecordsCount}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Reg. Planilha</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {loans.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Empréstimos</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {plans.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Manutenções</div>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200/80 dark:border-slate-800 p-2.5">
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {overtimeEntries.length}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Banco Horas</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={runningBackup}
                  onClick={() => void handleRunBackupNow(false)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white cursor-pointer"
                >
                  {runningBackup ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <HardDriveDownload className="w-3.5 h-3.5" />
                  )}
                  <span>Fazer backup agora</span>
                </button>
                <button
                  type="button"
                  disabled={runningBackup}
                  onClick={() => void handleRunBackupNow(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar cópia (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Restaurar de arquivo (.json)</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleImportJsonFile(e.target.files?.[0] || null)}
                />
              </div>
            </div>

            {/* Schedule Card */}
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-sky-500" />
                  <span>Agendamento automático</span>
                </h2>
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={backupConfig.enabled}
                    onChange={(e) =>
                      onUpdateBackupConfig({ ...backupConfig, enabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-sky-600 cursor-pointer"
                  />
                  <span>{backupConfig.enabled ? 'Ativo' : 'Pausado'}</span>
                </label>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Frequência
                  </label>
                  <select
                    value={backupConfig.frequency}
                    onChange={(e) =>
                      onUpdateBackupConfig({
                        ...backupConfig,
                        frequency: e.target.value as BackupFrequency,
                      })
                    }
                    className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="6h">A cada 6 horas</option>
                    <option value="daily">Diariamente (1x por dia)</option>
                    <option value="weekly">Semanalmente (1x por semana)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Manter últimos backups (no disco C:)
                  </label>
                  <select
                    value={backupConfig.keepLast}
                    onChange={(e) =>
                      onUpdateBackupConfig({
                        ...backupConfig,
                        keepLast: Number(e.target.value) || 20,
                      })
                    }
                    className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value={10}>Últimos 10 arquivos</option>
                    <option value={20}>Últimos 20 arquivos</option>
                    <option value={50}>Últimos 50 arquivos</option>
                  </select>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200/80 dark:border-slate-800 p-3 space-y-1">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Último backup</div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    {backupConfig.lastBackupAt
                      ? formatDateTimeBr(backupConfig.lastBackupAt)
                      : 'Nenhum realizado ainda'}
                  </div>
                  {backupConfig.lastBackupName && (
                    <div className="font-mono text-[10px] text-slate-500 truncate">
                      {backupConfig.lastBackupName}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Backup History Table */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Histórico de backups ({backupFiles.length})
              </h2>
              <button
                type="button"
                onClick={() => void refreshBackups()}
                disabled={loadingBackups}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingBackups ? 'animate-spin' : ''}`} />
                <span>Atualizar lista</span>
              </button>
            </div>

            {backupFiles.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum backup encontrado ainda. Clique em <strong>Fazer backup agora</strong> para criar o primeiro.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#0D1424] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Arquivo</th>
                      <th className="px-4 py-2.5 font-semibold">Data / Hora</th>
                      <th className="px-4 py-2.5 font-semibold">Tamanho</th>
                      <th className="px-4 py-2.5 font-semibold">Origem</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                    {backupFiles.map((entry) => (
                      <tr key={`${entry.source}-${entry.filename}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                          {entry.filename}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatDateTimeBr(entry.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatBytesCompact(entry.sizeBytes)}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              entry.source === 'desktop'
                                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {entry.source === 'desktop' ? 'Disco C:' : 'Navegador'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handlePreviewRestoreFromEntry(entry)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Restaurar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDownloadSnapshot(entry)}
                              className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                              title="Baixar arquivo .json"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteBackup(entry)}
                              className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 cursor-pointer"
                              title="Excluir backup"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: EMPRÉSTIMOS TEMPORÁRIOS (#14)                              */}
      {/* ================================================================= */}
      {activeTab === 'loans' && (
        <div className="space-y-4">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Emprestados agora</div>
              <div className="text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                {loanStats.active}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Atrasados</div>
              <div className="text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                {loanStats.overdue}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Devolvidos</div>
              <div className="text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                {loanStats.returned}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Total registrados</div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {loanStats.total}
              </div>
            </div>
          </div>

          {/* Toolbar */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'active', label: `Ativos (${loanStats.active})` },
                  { id: 'overdue', label: `Atrasados (${loanStats.overdue})` },
                  { id: 'returned', label: `Devolvidos (${loanStats.returned})` },
                  { id: 'all', label: `Todos (${loanStats.total})` },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setLoanFilter(chip.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    loanFilter === chip.id
                      ? chip.id === 'overdue'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-600 text-white'
                      : 'bg-slate-100 dark:bg-[#0D1424] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={loanSearch}
                  onChange={(e) => setLoanSearch(e.target.value)}
                  placeholder="Buscar item, pessoa, setor..."
                  className="h-9 pl-8 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-xs text-slate-900 dark:text-slate-100 w-56"
                />
              </div>
              <button
                type="button"
                onClick={() => setLoanModal(emptyLoanForm())}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Novo empréstimo</span>
              </button>
            </div>
          </div>

          {/* Loans Table */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {filteredLoans.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum empréstimo encontrado para este filtro. Clique em <strong>Novo empréstimo</strong> para registrar uma retirada.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#0D1424] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Item / Equipamento</th>
                      <th className="px-4 py-2.5 font-semibold">Categoria</th>
                      <th className="px-4 py-2.5 font-semibold">Colaborador</th>
                      <th className="px-4 py-2.5 font-semibold">Unidade / Setor</th>
                      <th className="px-4 py-2.5 font-semibold">Retirada</th>
                      <th className="px-4 py-2.5 font-semibold">Devolução</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                    {filteredLoans.map((loan) => {
                      const returned = loan.status === 'normal' || Boolean(loan.c7.trim());
                      const overdue = isLoanOverdue(loan);
                      return (
                        <tr
                          key={loan.id}
                          className={`${
                            overdue
                              ? 'bg-rose-50/60 dark:bg-rose-950/20'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                          }`}
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {loan.c1}
                            </div>
                            {loan.c2 && (
                              <div className="font-mono text-[10.5px] text-slate-500">
                                {loan.c2}
                              </div>
                            )}
                            {loan.notes && (
                              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                                {loan.notes}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                            {loan.c8 || 'Outro'}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {loan.c3 || '-'}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {loan.c4 || '-'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {formatDateBr(loan.c5)}
                          </td>
                          <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                            {returned ? (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                {formatDateBr(loan.c7)}
                              </span>
                            ) : (
                              <span
                                className={
                                  overdue
                                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                                    : 'text-slate-600 dark:text-slate-400'
                                }
                              >
                                Prev: {formatDateBr(loan.c6)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {returned ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                Devolvido
                              </span>
                            ) : overdue ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                Atrasado
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                Emprestado
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {!returned ? (
                                <button
                                  type="button"
                                  onClick={() => void handleMarkReturned(loan)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Devolver</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleReopenLoan(loan)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reabrir</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setLoanModal({
                                    id: loan.id,
                                    item: loan.c1,
                                    serial: loan.c2,
                                    borrower: loan.c3,
                                    sector: loan.c4,
                                    loanDate: loan.c5 || todayIso(),
                                    dueDate: loan.c6,
                                    returnDate: loan.c7,
                                    category: loan.c8 || 'Outro',
                                    notes: loan.notes,
                                  })
                                }
                                className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                                title="Editar"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteLoan(loan)}
                                className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 cursor-pointer"
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: DETECTOR DE DUPLICIDADES E CONFLITOS (#24)                 */}
      {/* ================================================================= */}
      {activeTab === 'duplicates' && (
        <div className="space-y-4">
          {/* KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">IPs duplicados</div>
              <div className="text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                {dupStats.total}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Câmeras / Roteadores / Rede</div>
              <div className="text-2xl font-bold tabular-nums text-orange-600 dark:text-orange-400 mt-0.5">
                {dupStats.camRouterCount}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Registros envolvidos</div>
              <div className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                {dupStats.totalHits}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Módulos afetados</div>
              <div className="text-2xl font-bold tabular-nums text-sky-600 dark:text-sky-400 mt-0.5">
                {dupStats.affectedModules}
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={dupDeviceType}
                onChange={(e) => setDupDeviceType(e.target.value)}
                className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-xs font-medium text-slate-800 dark:text-slate-100"
              >
                <option value="all">Todos os equipamentos ({dupStats.total})</option>
                {availableDeviceTypes.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Varredura exclusiva de endereços IPv4 (MACs e Rádios ignorados)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dupSearch}
                  onChange={(e) => setDupSearch(e.target.value)}
                  placeholder="Filtrar IP, câmera, roteador..."
                  className="h-9 pl-8 pr-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-xs text-slate-900 dark:text-slate-100 w-56"
                />
              </div>
              <button
                type="button"
                disabled={filteredIssues.length === 0}
                onClick={handleExportDuplicates}
                className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Exportar Excel</span>
              </button>
            </div>
          </div>

          {/* Issues List */}
          {filteredIssues.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                Nenhum IP duplicado encontrado
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Varredura concluída sobre câmeras, roteadores, impressoras, pontos, ramais e servidores ({planilhaRecordsCount} registros).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredIssues.slice(0, 120).map((issue) => (
                <div
                  key={issue.id}
                  className={`bg-white dark:bg-[#111827] border rounded-2xl overflow-hidden ${
                    issue.severity === 'critical'
                      ? 'border-rose-300 dark:border-rose-900/80'
                      : 'border-amber-200 dark:border-amber-900/60'
                  }`}
                >
                  <div
                    className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b ${
                      issue.severity === 'critical'
                        ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200/80 dark:border-rose-900/60'
                        : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-900/50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {issue.severity === 'critical' ? (
                        <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {issue.title}
                          </span>
                          <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-white/80 dark:bg-[#0D1424] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100">
                            {issue.value}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                          {issue.description}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                    {issue.records.map((hit, idx) => (
                      <div
                        key={`${issue.id}-${hit.record.id}-${idx}`}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50/60 dark:hover:bg-slate-800/25"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                              {hit.deviceType}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                              {hit.moduleTitle}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {hit.record.c1 || '(sem nome)'}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              · campo <strong>{hit.fieldLabel}</strong>
                            </span>
                          </div>
                          {(hit.record.c2 || hit.record.c3) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate max-w-xl">
                              {[hit.record.c2, hit.record.c3].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="inline-flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenModule(hit.record.moduleId as ModuleId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Abrir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditRecord(hit.record)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingDeleteDupRecord({
                                record: hit.record,
                                moduleTitle: hit.moduleTitle,
                              })
                            }
                            className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 cursor-pointer"
                            title="Excluir registro"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {filteredIssues.length > 120 && (
                <div className="text-center text-xs text-slate-500 dark:text-slate-400 py-2">
                  Exibindo os primeiros 120 de {filteredIssues.length} itens. Use os filtros ou exporte para Excel para ver todos.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: NOVO / EDITAR EMPRÉSTIMO                                   */}
      {/* ================================================================= */}
      {loanModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveLoan(e)}
            className="w-full max-w-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {loanModal.id ? 'Editar empréstimo' : 'Registrar novo empréstimo'}
              </h3>
              <button
                type="button"
                onClick={() => setLoanModal(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Item / Equipamento *
                </label>
                <input
                  type="text"
                  required
                  value={loanModal.item}
                  onChange={(e) => setLoanModal({ ...loanModal, item: e.target.value })}
                  placeholder="Ex.: Notebook Dell Reserva #02, Rádio Motorola #05"
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Categoria
                </label>
                <select
                  value={loanModal.category}
                  onChange={(e) => setLoanModal({ ...loanModal, category: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                >
                  {LOAN_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nº Série / Patrimônio
                </label>
                <input
                  type="text"
                  value={loanModal.serial}
                  onChange={(e) => setLoanModal({ ...loanModal, serial: e.target.value })}
                  placeholder="Opcional"
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Colaborador (quem retirou) *
                </label>
                <input
                  type="text"
                  required
                  value={loanModal.borrower}
                  onChange={(e) => setLoanModal({ ...loanModal, borrower: e.target.value })}
                  placeholder="Nome completo"
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Unidade / Setor
                </label>
                <input
                  type="text"
                  value={loanModal.sector}
                  onChange={(e) => setLoanModal({ ...loanModal, sector: e.target.value })}
                  placeholder="Ex.: JAG — Escritório"
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Data de retirada
                </label>
                <input
                  type="date"
                  value={loanModal.loanDate}
                  onChange={(e) => setLoanModal({ ...loanModal, loanDate: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Previsão de devolução
                </label>
                <input
                  type="date"
                  value={loanModal.dueDate}
                  onChange={(e) => setLoanModal({ ...loanModal, dueDate: e.target.value })}
                  className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                />
              </div>

              {loanModal.id && (
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Data de devolução real (deixe vazio se ainda estiver emprestado)
                  </label>
                  <input
                    type="date"
                    value={loanModal.returnDate}
                    onChange={(e) => setLoanModal({ ...loanModal, returnDate: e.target.value })}
                    className="w-full h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={loanModal.notes}
                  onChange={(e) => setLoanModal({ ...loanModal, notes: e.target.value })}
                  placeholder="Ex.: entregue com carregador original e mouse sem fio."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] p-2.5 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 dark:bg-[#0D1424] border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLoanModal(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingLoan}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white cursor-pointer"
              >
                {savingLoan ? 'Salvando...' : 'Salvar empréstimo'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL: PREVIEW & RESTAURAÇÃO DE BACKUP                            */}
      {/* ================================================================= */}
      {restorePreview && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Confirmar restauração de backup
              </h3>
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300">
              <div className="rounded-xl bg-slate-50 dark:bg-[#0D1424] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <div className="font-mono font-bold text-slate-900 dark:text-white truncate">
                  {restorePreview.sourceLabel}
                </div>
                <div className="text-[11px] text-slate-500">
                  Criado em {formatDateTimeBr(restorePreview.payload.createdAt)}
                </div>
                <div className="pt-1 flex flex-wrap gap-2 text-[11px] font-medium">
                  <span>Planilha: <strong>{restorePreview.payload.counts.records}</strong></span>
                  <span>·</span>
                  <span>Empréstimos: <strong>{restorePreview.payload.counts.loans}</strong></span>
                  <span>·</span>
                  <span>Manutenções: <strong>{restorePreview.payload.counts.plans}</strong></span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-start gap-2 cursor-pointer p-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                  <input
                    type="radio"
                    name="restoreMode"
                    checked={restoreMode === 'merge'}
                    onChange={() => setRestoreMode('merge')}
                    className="mt-0.5 accent-emerald-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      Mesclar (mais seguro)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Adiciona apenas registros que não existem atualmente, preservando tudo que já está salvo.
                    </div>
                  </div>
                </label>
                <label className="flex items-start gap-2 cursor-pointer p-2.5 rounded-lg border border-rose-200 dark:border-rose-900/70">
                  <input
                    type="radio"
                    name="restoreMode"
                    checked={restoreMode === 'replace_planilha'}
                    onChange={() => setRestoreMode('replace_planilha')}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div>
                    <div className="font-semibold text-rose-700 dark:text-rose-300">
                      Substituir registros de Planilha e Empréstimos
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Apaga os registros atuais da planilha/empréstimos e importa exatamente os do arquivo.
                    </div>
                  </div>
                </label>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 dark:bg-[#0D1424] border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestorePreview(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleConfirmRestore()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white cursor-pointer"
              >
                {restoring ? 'Restaurando...' : 'Confirmar restauração'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* CONFIRMAÇÕES DE EXCLUSÃO (SEM window.confirm)                     */}
      {/* ================================================================= */}
      {pendingDeleteBackup && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Excluir backup?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              O arquivo <span className="font-mono font-semibold">{pendingDeleteBackup.filename}</span> será removido.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteBackup(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteBackup()}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteLoan && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Excluir empréstimo?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Remover o registro de <strong>{pendingDeleteLoan.c1}</strong> ({pendingDeleteLoan.c3})?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteLoan(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingDeleteLoan.id;
                  setPendingDeleteLoan(null);
                  void onDeleteRecord(id).then(() => showNotice('ok', 'Empréstimo excluído.'));
                }}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteDupRecord && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Excluir registro duplicado?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Remover <strong>{pendingDeleteDupRecord.record.c1 || '(sem nome)'}</strong> do módulo{' '}
              <strong>{pendingDeleteDupRecord.moduleTitle}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteDupRecord(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = pendingDeleteDupRecord.record.id;
                  setPendingDeleteDupRecord(null);
                  void onDeleteRecord(id).then(() =>
                    showNotice('ok', 'Registro removido da planilha.')
                  );
                }}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
