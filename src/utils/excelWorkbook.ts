import * as XLSX from 'xlsx';
import type { CategoryTheme, ModuleDefinition, ModuleId } from '../data/modulesConfig';
import type { TiRecord, TiRecordInput } from '../services/tiRecordsService';

export interface ParsedSheetCandidate {
  sheetName: string;
  selected: boolean;
  /** 'create_new' or an existing ModuleId */
  targetMode: 'create_new' | 'existing';
  matchedModuleId: ModuleId | null;
  newModuleId: string;
  newModuleTitle: string;
  theme: CategoryTheme;
  headers: string[];
  notesHeader: string;
  rows: Omit<TiRecordInput, 'moduleId'>[];
  skippedAsMenu: boolean;
}

function normalizeText(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slugifyModuleId(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return `custom_${base || 'topico'}`;
}

function findMatchingModule(
  sheetName: string,
  allModules: ModuleDefinition[]
): ModuleDefinition | null {
  const norm = normalizeText(sheetName);
  if (!norm) return null;

  // 1. Exact or very close normalized title match across all built-in + custom modules
  const exact = allModules.find((m) => normalizeText(m.title) === norm);
  if (exact) return exact;

  // 2. Known spreadsheet tab aliases for built-in modules
  const aliasPairs: [RegExp, string][] = [
    [/^(logins?( e senhas?)?|credenciais|senhas|acessos)$/, 'logins'],
    [/^(pontos?( control ?id| de acesso)?)$/, 'pontos'],
    [/^(cameras?|cftv|dvrs? e? cameras?)$/, 'cameras'],
    [/^(lista de macs?|macs?|enderecos? mac)$/, 'macs'],
    [/^(impressoras?( e toners?)?)$/, 'impressoras'],
    [/^(estoque( de)? toners?|toners?)$/, 'estoque_toners'],
    [/^(equipamentos?|mikrotik|roteadores)$/, 'equipamentos'],
    [/^(e ?mails? celulares?( mp)?|celulares mp)$/, 'emails_celulares'],
    [/^(drives?|e ?mails? institucionais)$/, 'drives'],
    [/^(office|microsoft 365|o365)$/, 'office'],
    [/^(radios?( frequencias?)?)$/, 'radios_comunicadores'],
    [/^(ramais.*|telefonia|central telefonica|centrais.*)$/, 'ramais'],
    [/^(notebooks?( reservas?| e perifericos?)?|perifericos?)$/, 'notebooks'],
    [/^(radios? comunicadores?)$/, 'radios_comunicadores'],
    [/^(n.? serie tab(letes?)? ind|tablets?( ind(ustria)?)?)$/, 'tablets'],
  ];

  for (const [pattern, targetId] of aliasPairs) {
    if (pattern.test(norm)) {
      const found = allModules.find((m) => m.id === targetId);
      if (found) return found;
    }
  }

  return null;
}

function isMenuNavigationSheet(sheetName: string, rows: string[][]): boolean {
  const normName = normalizeText(sheetName);
  if (/^(menu( principal)?|indice|capa|inicio|resumo)$/.test(normName)) {
    return true;
  }
  const flat = rows
    .slice(0, 15)
    .flat()
    .join(' ')
    .toLowerCase();
  if (
    flat.includes('menu de navegacao') ||
    flat.includes('clique no topico desejado')
  ) {
    return true;
  }
  return false;
}

function isFooterOrTotalRow(cells: string[]): boolean {
  const first = normalizeText(cells[0] || '');
  const joined = normalizeText(cells.join(' '));
  if (
    first === 'total geral' ||
    first === 'total' ||
    joined.includes('voltar ao menu') ||
    joined.startsWith('dica dentro de qualquer aba')
  ) {
    return true;
  }
  return false;
}

const THEMES: CategoryTheme[] = ['blue', 'green', 'amber'];

export async function parseExcelWorkbookFile(
  file: File,
  allModules: ModuleDefinition[],
  existingRecordCounts: Record<string, number>
): Promise<ParsedSheetCandidate[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });

  const usedNewIds = new Set(allModules.map((m) => m.id));
  const candidates: ParsedSheetCandidate[] = [];

  workbook.SheetNames.forEach((sheetName, sheetIdx) => {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) return;

    const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });

    // Clean rows and trim cells
    const cleanedMatrix: string[][] = rawMatrix
      .map((row) =>
        Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
      )
      .filter((row) => row.some((c) => c.length > 0));

    if (cleanedMatrix.length === 0) return;

    const looksLikeMenu = isMenuNavigationSheet(sheetName, cleanedMatrix);

    // Find best header row in first 6 non-empty rows (row with most filled columns >= 2)
    let headerIdx = 0;
    let bestScore = -1;
    const probeLimit = Math.min(6, cleanedMatrix.length);
    for (let i = 0; i < probeLimit; i++) {
      const filledCols = cleanedMatrix[i].filter((c) => c.length > 0).length;
      if (filledCols >= 2 && filledCols > bestScore) {
        bestScore = filledCols;
        headerIdx = i;
      }
    }

    const rawHeaderRow = cleanedMatrix[headerIdx];
    const dataRowsRaw = cleanedMatrix
      .slice(headerIdx + 1)
      .filter((r) => !isFooterOrTotalRow(r));

    if (dataRowsRaw.length === 0) return;

    // Determine active column indexes (ignore columns that are empty across header AND all rows)
    const maxCols = Math.max(
      rawHeaderRow.length,
      ...dataRowsRaw.map((r) => r.length)
    );

    const activeColIndexes: number[] = [];
    for (let c = 0; c < maxCols; c++) {
      const hdrVal = rawHeaderRow[c] || '';
      const hasData = dataRowsRaw.some((r) => (r[c] || '').length > 0);
      if (hdrVal || hasData) {
        activeColIndexes.push(c);
      }
    }

    if (activeColIndexes.length === 0) return;

    // Separate notes / status columns from data columns c1..c8
    let notesColIdx: number | null = null;
    let statusColIdx: number | null = null;
    const dataColIndexes: number[] = [];

    for (const cIdx of activeColIndexes) {
      const hNorm = normalizeText(rawHeaderRow[cIdx] || '');
      if (
        notesColIdx === null &&
        /^(obs|observacoes|observacao|notas|detalhes|descricao|comentarios)$/.test(
          hNorm
        )
      ) {
        notesColIdx = cIdx;
      } else if (statusColIdx === null && /^(status|situacao)$/.test(hNorm) && activeColIndexes.length > 2) {
        statusColIdx = cIdx;
      } else {
        dataColIndexes.push(cIdx);
      }
    }

    // Fallback if every column got classified as notes/status
    if (dataColIndexes.length === 0) {
      dataColIndexes.push(activeColIndexes[0]);
    }

    const primaryColIndexes = dataColIndexes.slice(0, 8);
    const overflowColIndexes = dataColIndexes.slice(8);

    const headers = primaryColIndexes.map(
      (idx, pos) => rawHeaderRow[idx] || `Coluna ${pos + 1}`
    );
    const notesHeader =
      notesColIdx !== null ? rawHeaderRow[notesColIdx] || 'Observações' : 'Observações';

    const matchedModule = findMatchingModule(sheetName, allModules);
    const baseSortOrder = matchedModule
      ? (existingRecordCounts[matchedModule.id] || 0) + 1
      : 1;

    const parsedRows: Omit<TiRecordInput, 'moduleId'>[] = dataRowsRaw
      .map((row, idx) => {
        const mappedFields: Record<'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8', string> = {
          c1: '',
          c2: '',
          c3: '',
          c4: '',
          c5: '',
          c6: '',
          c7: '',
          c8: '',
        };
        const fallbackKeys: ('c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8')[] = [
          'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8',
        ];

        primaryColIndexes.forEach((colIdx, pos) => {
          const val = (row[colIdx] || '').slice(0, 300);
          const targetKey = matchedModule?.columns[pos]?.key || fallbackKeys[pos];
          if (targetKey) {
            mappedFields[targetKey] = val;
          }
        });

        const hasPrimary = Object.values(mappedFields).some((v) => v.length > 0);
        if (!hasPrimary) return null;

        const notesParts: string[] = [];
        if (notesColIdx !== null && row[notesColIdx]) {
          notesParts.push(row[notesColIdx]);
        }
        const statusCell = statusColIdx !== null ? row[statusColIdx] || '' : '';
        if (statusCell) {
          notesParts.push(statusCell);
        }
        for (const extraIdx of overflowColIndexes) {
          if (row[extraIdx]) {
            const label = rawHeaderRow[extraIdx]
              ? `${rawHeaderRow[extraIdx]}: ${row[extraIdx]}`
              : row[extraIdx];
            notesParts.push(label);
          }
        }

        const combinedNotes = notesParts.join(' · ').slice(0, 1000);
        const statusNorm = normalizeText(`${statusCell} ${combinedNotes}`);
        let status: TiRecordInput['status'] = 'normal';
        if (/\b(desativad|inativ|removido)\b/.test(statusNorm)) {
          status = 'desativado';
        } else if (/\b(alerta|sem acesso|offline|defeito|erro)\b/.test(statusNorm)) {
          status = 'alerta';
        }

        if (!mappedFields.c1) {
          mappedFields.c1 = Object.values(mappedFields).find((v) => v.length > 0) || '-';
        }

        return {
          ...mappedFields,
          status,
          notes: combinedNotes,
          sortOrder: baseSortOrder + idx,
        };
      })
      .filter((r): r is Omit<TiRecordInput, 'moduleId'> => r !== null);

    if (parsedRows.length === 0) return;

    let candidateId = slugifyModuleId(sheetName);
    let suffix = 2;
    while (usedNewIds.has(candidateId)) {
      candidateId = `${slugifyModuleId(sheetName).slice(0, 35)}_${suffix}`;
      suffix++;
    }
    if (!matchedModule) {
      usedNewIds.add(candidateId);
    }

    candidates.push({
      sheetName,
      selected: !looksLikeMenu,
      targetMode: matchedModule ? 'existing' : 'create_new',
      matchedModuleId: matchedModule ? matchedModule.id : null,
      newModuleId: candidateId,
      newModuleTitle: sheetName.trim().slice(0, 100),
      theme: THEMES[sheetIdx % THEMES.length],
      headers,
      notesHeader,
      rows: parsedRows,
      skippedAsMenu: looksLikeMenu,
    });
  });

  return candidates;
}

function sanitizeExcelSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Planilha';
  let candidate = cleaned;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${cleaned.slice(0, 31 - suffix.length)}${suffix}`;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function exportFullWorkbookToXlsx(
  modules: ModuleDefinition[],
  records: TiRecord[]
): number {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();
  let totalExported = 0;

  for (const mod of modules) {
    const modRecords = records.filter((r) => r.moduleId === mod.id);
    if (modRecords.length === 0 && !mod.isCustom) {
      // Keep non-empty built-in modules or custom modules; skip completely empty unused tabs
      continue;
    }

    const headers = [
      ...mod.columns.map((c) => c.label),
      ...(mod.hasStatusSelector ? ['Status'] : []),
      mod.notesLabel || 'Observações',
    ];

    const aoa: string[][] = [
      headers,
      ...modRecords.map((rec) => {
        const vals = mod.columns.map((c) => rec[c.key] || '');
        if (mod.hasStatusSelector) {
          vals.push(rec.status || 'normal');
        }
        vals.push(rec.notes || '');
        return vals;
      }),
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const sheetTitle = sanitizeExcelSheetName(mod.title, usedNames);
    XLSX.utils.book_append_sheet(wb, ws, sheetTitle);
    totalExported += modRecords.length;
  }

  if (wb.SheetNames.length === 0) {
    const ws = XLSX.utils.aoa_to_sheet([['Nenhum registro cadastrado']]);
    XLSX.utils.book_append_sheet(wb, ws, 'Resumo');
  }

  XLSX.writeFile(wb, 'Meri-Pobo-TI-Planilha-Completa.xlsx');
  return totalExported;
}
