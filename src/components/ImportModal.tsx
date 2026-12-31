import { useMemo, useState, type ChangeEvent } from 'react';
import * as XLSX from 'xlsx';
import { FileSpreadsheet, Layers, Upload, X } from 'lucide-react';
import type { ModuleDefinition } from '../data/modulesConfig';
import type { TiRecordInput } from '../services/tiRecordsService';

interface ImportModalProps {
  isOpen: boolean;
  moduleDef: ModuleDefinition;
  startSortOrder: number;
  onClose: () => void;
  onImportRows: (rows: Omit<TiRecordInput, 'moduleId'>[]) => Promise<void>;
  onOpenFullWorkbookImport?: () => void;
}

function parseDelimitedText(raw: string): string[][] {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return [];

  const sample = lines[0];
  let delimiter = '\t';
  if (!sample.includes('\t')) {
    delimiter = sample.includes(';') ? ';' : ',';
  }

  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

export function ImportModal({
  isOpen,
  moduleDef,
  startSortOrder,
  onClose,
  onImportRows,
  onOpenFullWorkbookImport,
}: ImportModalProps) {
  const [rawText, setRawText] = useState('');
  const [skipFirstRow, setSkipFirstRow] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const parsedRows = useMemo(() => {
    const matrix = parseDelimitedText(rawText);
    const dataRows = skipFirstRow ? matrix.slice(1) : matrix;
    return dataRows
      .filter((cols) => cols.some((c) => c.length > 0))
      .map((cols, idx) => {
        const colCount = moduleDef.columns.length;
        const extraNotes =
          cols.length > colCount ? cols.slice(colCount).filter(Boolean).join(' · ') : '';

        const mapped = {
          c1: '',
          c2: '',
          c3: '',
          c4: '',
          c5: '',
          c6: '',
          c7: '',
          c8: '',
        };
        moduleDef.columns.forEach((col, pos) => {
          mapped[col.key] = (cols[pos] || '').slice(0, 300);
        });
        if (!mapped.c1) {
          mapped.c1 = Object.values(mapped).find((v) => v.length > 0) || '-';
        }

        return {
          ...mapped,
          status: 'normal' as const,
          notes: extraNotes.slice(0, 1000),
          sortOrder: startSortOrder + idx,
        };
      });
  }, [rawText, skipFirstRow, moduleDef.columns, startSortOrder]);

  if (!isOpen) return null;

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.xlsm') || lower.endsWith('.ods')) {
      try {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const targetSheetName =
          wb.SheetNames.find(
            (n) => n.toLowerCase().trim() === moduleDef.title.toLowerCase().trim()
          ) || wb.SheetNames[0];
        const sheet = wb.Sheets[targetSheetName];
        if (sheet) {
          const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            raw: false,
            defval: '',
          });
          const tsv = matrix
            .map((row) =>
              Array.isArray(row) ? row.map((c) => String(c ?? '').replace(/\t/g, ' ').trim()).join('\t') : ''
            )
            .filter((line) => line.replace(/\t/g, '').trim().length > 0)
            .join('\n');
          setRawText(tsv);
        }
      } catch {
        setErrorMsg('Não foi possível ler o arquivo Excel selecionado.');
      }
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setRawText(reader.result);
        }
      };
      reader.readAsText(file, 'UTF-8');
    }
    e.target.value = '';
  };

  const handleConfirm = async () => {
    if (parsedRows.length === 0) {
      setErrorMsg('Cole as linhas da planilha ou envie um arquivo CSV antes de importar.');
      return;
    }
    setImporting(true);
    setErrorMsg('');
    try {
      await onImportRows(parsedRows);
      setRawText('');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao importar registros.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-4xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Importar Planilha (Excel / CSV) — {moduleDef.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-700 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
              {errorMsg}
            </div>
          )}

          <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-lg p-3.5 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
            <p className="font-semibold text-slate-900 dark:text-white">
              Ordem esperada das colunas para {moduleDef.title}:
            </p>
            <p className="font-mono text-sky-700 dark:text-sky-300">
              {moduleDef.columns.map((c) => c.label).join('  |  ')}  |  {moduleDef.notesLabel || 'Observações'}
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              Dica: Selecione as linhas no Excel, pressione <strong>Ctrl+C</strong> e cole na caixa abaixo (<strong>Ctrl+V</strong>), ou selecione um arquivo <code>.csv</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-200 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Selecionar .XLSX / .CSV</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.xlsm,.ods,.csv,.txt,.tsv"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>

              {onOpenFullWorkbookImport && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullWorkbookImport();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-700/60 dark:hover:bg-emerald-950/70 rounded-lg cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Importar Planilha Completa (Todas as Abas)</span>
                </button>
              )}
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={skipFirstRow}
                onChange={(e) => setSkipFirstRow(e.target.checked)}
                className="rounded border-slate-400 bg-white dark:border-slate-600 dark:bg-[#090E1A]"
              />
              Ignorar primeira linha (cabeçalho da planilha)
            </label>
          </div>

          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="w-full px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
          />

          {parsedRows.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Pré-visualização: {parsedRows.length}{' '}
                {parsedRows.length === 1 ? 'linha pronta' : 'linhas prontas'} para importar
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto max-h-48">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-[#F1F5F9] text-slate-700 dark:bg-[#0B1120] dark:text-slate-300 sticky top-0">
                    <tr>
                      {moduleDef.columns.map((c) => (
                        <th key={c.key} className="px-2.5 py-1.5 border-b border-r border-slate-200 dark:border-slate-800 whitespace-nowrap">
                          {c.label}
                        </th>
                      ))}
                      <th className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 whitespace-nowrap">
                        {moduleDef.notesLabel || 'Observações'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {parsedRows.slice(0, 12).map((row, i) => (
                      <tr key={i} className="bg-white dark:bg-[#111827]">
                        {moduleDef.columns.map((c) => (
                          <td key={c.key} className="px-2.5 py-1.5 border-r border-slate-200 dark:border-slate-800 font-mono text-slate-800 dark:text-slate-200 truncate max-w-[160px]">
                            {row[c.key] || '—'}
                          </td>
                        ))}
                        <td className="px-2.5 py-1.5 text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                          {row.notes || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-[#F1F5F9] dark:border-slate-800 dark:bg-[#0B1120] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={importing || parsedRows.length === 0}
            onClick={() => void handleConfirm()}
            className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {importing
              ? 'Importando...'
              : `Importar ${parsedRows.length} ${parsedRows.length === 1 ? 'Registro' : 'Registros'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
