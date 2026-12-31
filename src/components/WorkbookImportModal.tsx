import { useState, type ChangeEvent } from 'react';
import {
  CheckSquare,
  FileSpreadsheet,
  FolderPlus,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { ModuleDefinition } from '../data/modulesConfig';
import type { TiCustomModuleInput } from '../services/tiCustomModulesService';
import type { TiRecordInput } from '../services/tiRecordsService';
import {
  parseExcelWorkbookFile,
  type ParsedSheetCandidate,
} from '../utils/excelWorkbook';

interface WorkbookImportModalProps {
  isOpen: boolean;
  allModules: ModuleDefinition[];
  existingRecordCounts: Record<string, number>;
  onClose: () => void;
  onImportWorkbook: (params: {
    newModules: TiCustomModuleInput[];
    records: TiRecordInput[];
  }) => Promise<void>;
}

export function WorkbookImportModal({
  isOpen,
  allModules,
  existingRecordCounts,
  onClose,
  onImportWorkbook,
}: WorkbookImportModalProps) {
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<ParsedSheetCandidate[]>([]);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParsing(true);
    setErrorMsg('');
    setFileName(file.name);
    try {
      const parsed = await parseExcelWorkbookFile(
        file,
        allModules,
        existingRecordCounts
      );
      if (parsed.length === 0) {
        setErrorMsg(
          'Nenhuma aba com linhas válidas foi encontrada neste arquivo. Verifique se a planilha possui cabeçalhos e registros.'
        );
        setSheets([]);
      } else {
        setSheets(parsed);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Não foi possível ler o arquivo: ${err.message}`
          : 'Erro ao ler o arquivo Excel.'
      );
      setSheets([]);
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  };

  const updateSheet = (
    idx: number,
    patch: Partial<ParsedSheetCandidate>
  ) => {
    setSheets((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  };

  const selectedSheets = sheets.filter((s) => s.selected);
  const totalSelectedRows = selectedSheets.reduce(
    (sum, s) => sum + s.rows.length,
    0
  );
  const newTopicsCount = selectedSheets.filter(
    (s) => s.targetMode === 'create_new'
  ).length;

  const handleConfirmImport = async () => {
    if (selectedSheets.length === 0 || totalSelectedRows === 0) {
      setErrorMsg('Selecione pelo menos uma aba com registros para importar.');
      return;
    }

    setImporting(true);
    setErrorMsg('');
    try {
      const newModules: TiCustomModuleInput[] = [];
      const createdModuleIds = new Set<string>();
      const allRecords: TiRecordInput[] = [];

      const baseOrder = allModules.length + 1;
      let newIdx = 0;

      for (const sheet of selectedSheets) {
        let targetModuleId = sheet.matchedModuleId;

        if (sheet.targetMode === 'create_new' || !targetModuleId) {
          targetModuleId = sheet.newModuleId;
          if (!createdModuleIds.has(targetModuleId)) {
            createdModuleIds.add(targetModuleId);
            newModules.push({
              moduleId: targetModuleId,
              title: sheet.newModuleTitle.trim() || sheet.sheetName,
              description: `Importado da aba "${sheet.sheetName}" (${fileName})`,
              theme: sheet.theme,
              columnLabels: sheet.headers,
              notesLabel: sheet.notesHeader,
              sortOrder: baseOrder + newIdx,
            });
            newIdx++;
          }
        }

        const startOrder = (existingRecordCounts[targetModuleId] || 0) + 1;
        sheet.rows.forEach((row, rIdx) => {
          allRecords.push({
            ...row,
            moduleId: targetModuleId!,
            sortOrder: startOrder + rIdx,
          });
        });
      }

      await onImportWorkbook({ newModules, records: allRecords });
      setSheets([]);
      setFileName('');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao gravar dados importados.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleClose = () => {
    if (importing) return;
    setSheets([]);
    setFileName('');
    setErrorMsg('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-4xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                Importar Planilha Completa (.xlsx / .xls)
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                Lê todas as abas do Excel, replica os dados e abre novos tópicos automaticamente
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer shrink-0"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-700 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
              {errorMsg}
            </div>
          )}

          {/* File picker */}
          <div className="bg-white border border-dashed border-slate-300 hover:border-emerald-500 dark:bg-[#090E1A] dark:border-slate-700 dark:hover:border-emerald-500/60 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {fileName ? `Arquivo selecionado: ${fileName}` : 'Selecione sua planilha do Excel'}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Suporta arquivos <span className="font-mono text-slate-800 dark:text-slate-300">.xlsx</span>,{' '}
                <span className="font-mono text-slate-800 dark:text-slate-300">.xls</span>,{' '}
                <span className="font-mono text-slate-800 dark:text-slate-300">.ods</span> e{' '}
                <span className="font-mono text-slate-800 dark:text-slate-300">.csv</span> com múltiplas abas (ex: Logins, Office, DVR, Câmeras...).
              </p>
            </div>

            <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg cursor-pointer shrink-0 transition-colors">
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Lendo abas...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>{fileName ? 'Trocar Arquivo' : 'Buscar Planilha'}</span>
                </>
              )}
              <input
                type="file"
                accept=".xlsx,.xls,.xlsm,.ods,.csv"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>
          </div>

          {/* Detected Sheets Preview */}
          {sheets.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-semibold">
                  <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {sheets.length} {sheets.length === 1 ? 'aba encontrada' : 'abas encontradas'} ·{' '}
                    {totalSelectedRows} registros selecionados
                    {newTopicsCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300">
                        {' '}
                        · {newTopicsCount} {newTopicsCount === 1 ? 'novo tópico' : 'novos tópicos'}
                      </span>
                    )}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const allSelected = sheets.every((s) => s.selected);
                    setSheets((prev) =>
                      prev.map((s) => ({ ...s, selected: !allSelected }))
                    );
                  }}
                  className="text-sky-700 hover:text-sky-600 dark:text-sky-400 dark:hover:text-sky-300 font-semibold cursor-pointer"
                >
                  {sheets.every((s) => s.selected)
                    ? 'Desmarcar todas'
                    : 'Selecionar todas'}
                </button>
              </div>

              <div className="space-y-2.5">
                {sheets.map((sheet, idx) => (
                  <div
                    key={`${sheet.sheetName}-${idx}`}
                    className={`border rounded-xl p-3.5 transition-colors ${
                      sheet.selected
                        ? 'bg-white border-slate-300 dark:bg-[#090E1A] dark:border-slate-700'
                        : 'bg-slate-100/70 border-slate-200 dark:bg-[#090E1A]/50 dark:border-slate-800/70 opacity-60'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={sheet.selected}
                          onChange={(e) =>
                            updateSheet(idx, { selected: e.target.checked })
                          }
                          className="mt-0.5 rounded border-slate-400 bg-white dark:border-slate-600 dark:bg-[#111827] cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {sheet.sheetName}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {sheet.rows.length}{' '}
                              {sheet.rows.length === 1 ? 'registro' : 'registros'}
                            </span>
                            {sheet.skippedAsMenu && (
                              <span className="text-[11px] text-amber-700 dark:text-amber-300">
                                (Identificada como capa/menu)
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            Colunas: {sheet.headers.join(' · ')}
                          </div>
                        </div>
                      </label>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <select
                          value={
                            sheet.targetMode === 'create_new'
                              ? '__CREATE_NEW__'
                              : sheet.matchedModuleId || '__CREATE_NEW__'
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '__CREATE_NEW__') {
                              updateSheet(idx, {
                                targetMode: 'create_new',
                                matchedModuleId: null,
                              });
                            } else {
                              updateSheet(idx, {
                                targetMode: 'existing',
                                matchedModuleId: val,
                              });
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-900 bg-[#F1F5F9] border border-slate-300 dark:text-slate-100 dark:bg-[#111827] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                        >
                          <option value="__CREATE_NEW__">
                            + Abrir novo tópico: &ldquo;{sheet.newModuleTitle}&rdquo;
                          </option>
                          {allModules.map((mod) => (
                            <option key={mod.id} value={mod.id}>
                              Tópico existente: {mod.title}
                            </option>
                          ))}
                        </select>

                        {sheet.targetMode === 'create_new' && (
                          <div className="relative flex items-center">
                            <FolderPlus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 absolute left-2.5 pointer-events-none" />
                            <input
                              type="text"
                              maxLength={100}
                              value={sheet.newModuleTitle}
                              onChange={(e) =>
                                updateSheet(idx, { newModuleTitle: e.target.value })
                              }
                              className="pl-8 pr-2.5 py-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-300 dark:text-amber-200 dark:bg-[#111827] dark:border-amber-500/40 rounded-lg focus:outline-none focus:border-amber-400 w-44"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-[#F1F5F9] dark:border-slate-800 dark:bg-[#0B1120] flex items-center justify-between gap-3">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>
              Novos tópicos aparecem imediatamente para toda a equipe conectada
            </span>
          </div>

          <div className="flex items-center gap-3 ml-auto">
            <button
              type="button"
              disabled={importing}
              onClick={handleClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={importing || selectedSheets.length === 0 || totalSelectedRows === 0}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {importing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Replicando dados...</span>
                </>
              ) : (
                <span>
                  Importar {totalSelectedRows}{' '}
                  {totalSelectedRows === 1 ? 'Registro' : 'Registros'}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
