import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  Download,
  FileSpreadsheet,
  Loader2,
  Printer,
  Trash2,
  User,
} from 'lucide-react';
import type { TiRecord } from '../services/tiRecordsService';
import {
  buildOvertimeEntryId,
  buildPeriodSummary,
  computeEmployeeMonthTotals,
  computeRowOvertime,
  formatMinutesHHMM,
  getDayMeta,
  normalizeTimeInput,
  OVERTIME_EMPLOYEES,
  OVERTIME_MONTHS,
  parseDurationToMinutes,
  saveTiOvertimeEntry,
  type OvertimeEmployeeId,
  type OvertimeHourType,
  type OvertimeMonthDef,
  type TiOvertimeEntry,
  type TiOvertimeEntryInput,
} from '../services/tiOvertimeService';
import {
  generateEmployeeMonthOvertimePdf,
  generateOvertimeSummaryPdf,
} from '../utils/overtimePdfGenerator';
import { downloadPdfBlob, type GeneratedPdfResult } from '../utils/plansPdfGenerator';

interface OvertimeBankViewProps {
  entries: TiOvertimeEntry[];
  records: TiRecord[];
  userUid: string;
  userEmail: string;
}

type OvertimeSubTab = 'resumo' | OvertimeEmployeeId;

interface DayRowDraft {
  entrada1: string;
  saida1: string;
  entrada2: string;
  saida2: string;
  hourType: OvertimeHourType;
  manualDurationText: string;
  compensations: string;
}

function entryToDraft(entry?: TiOvertimeEntry): DayRowDraft {
  const manualMin = entry?.manualMinutes || 0;
  return {
    entrada1: entry?.entrada1 || '',
    saida1: entry?.saida1 || '',
    entrada2: entry?.entrada2 || '',
    saida2: entry?.saida2 || '',
    hourType: entry?.hourType || 'auto',
    manualDurationText: manualMin > 0 ? formatMinutesHHMM(manualMin) : '',
    compensations: entry?.compensations || '',
  };
}

export function OvertimeBankView({
  entries,
  userUid,
}: OvertimeBankViewProps) {
  const [activeTab, setActiveTab] = useState<OvertimeSubTab>('resumo');
  const [selectedMonthRef, setSelectedMonthRef] = useState<string>('2027-01');

  // Local drafts per entryId so typing is instantaneous and calculations update live
  const [draftsByKey, setDraftsByKey] = useState<Record<string, DayRowDraft>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const saveTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const timers = saveTimersRef.current;
    return () => {
      Object.values(timers).forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Build effective entries map (persisted entries merged with live unsaved drafts for instant Resumo Geral updates)
  const persistedByKey = useMemo(() => {
    const map: Record<string, TiOvertimeEntry> = {};
    for (const e of entries) {
      map[e.id] = e;
    }
    return map;
  }, [entries]);

  const effectiveByKey = useMemo(() => {
    const merged: Record<string, TiOvertimeEntry> = { ...persistedByKey };
    for (const [key, draft] of Object.entries(draftsByKey)) {
      const base = persistedByKey[key];
      const parts = /^(\d{4}-\d{2})_(jose_james|antonio_lucas|hugo_silva)_(\d{2})$/.exec(key);
      if (!parts) continue;
      const monthRef = parts[1];
      const employeeId = parts[2] as OvertimeEmployeeId;
      const day = Number(parts[3]);
      const year = Number(monthRef.slice(0, 4));
      merged[key] = {
        id: key,
        ownerId: base?.ownerId || userUid,
        monthRef,
        year,
        day,
        employeeId,
        entrada1: normalizeTimeInput(draft.entrada1),
        saida1: normalizeTimeInput(draft.saida1),
        entrada2: normalizeTimeInput(draft.entrada2),
        saida2: normalizeTimeInput(draft.saida2),
        hourType: draft.hourType,
        manualMinutes: parseDurationToMinutes(draft.manualDurationText),
        compensations: draft.compensations,
      };
    }
    return merged;
  }, [persistedByKey, draftsByKey, userUid]);

  // Complete 2027 months only
  const summaryMonths = OVERTIME_MONTHS;
  const summaryPeriodTitle = 'ANO 2027 COMPLETO (JANEIRO A DEZEMBRO)';

  const summaryData = useMemo(
    () => buildPeriodSummary(summaryMonths, effectiveByKey),
    [summaryMonths, effectiveByKey]
  );

  const allMonthsSummary = useMemo(
    () => buildPeriodSummary(OVERTIME_MONTHS, effectiveByKey),
    [effectiveByKey]
  );

  const allMonthsTotalMin = allMonthsSummary.grandTotals.totalMin;

  const activeMonthDef = useMemo(
    () =>
      OVERTIME_MONTHS.find((m) => m.monthRef === selectedMonthRef) ||
      OVERTIME_MONTHS[0],
    [selectedMonthRef]
  );

  const activeEmployeeDef = useMemo(
    () =>
      OVERTIME_EMPLOYEES.find((e) => e.id === activeTab) ||
      OVERTIME_EMPLOYEES[0],
    [activeTab]
  );

  const activeMonthEmployeeTotals = useMemo(
    () =>
      computeEmployeeMonthTotals(
        activeMonthDef,
        activeEmployeeDef.id,
        effectiveByKey
      ),
    [activeMonthDef, activeEmployeeDef.id, effectiveByKey]
  );

  // Per-month hours indicator for the active employee's month navigation strip
  const activeEmployeeMonthMinutesMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of OVERTIME_MONTHS) {
      out[m.monthRef] = computeEmployeeMonthTotals(
        m,
        activeEmployeeDef.id,
        effectiveByKey
      ).totalMin;
    }
    return out;
  }, [activeEmployeeDef.id, effectiveByKey]);

  const persistRowDraft = async (
    monthDef: OvertimeMonthDef,
    employeeId: OvertimeEmployeeId,
    day: number,
    draft: DayRowDraft
  ) => {
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    if (saveTimersRef.current[entryId]) {
      window.clearTimeout(saveTimersRef.current[entryId]);
      delete saveTimersRef.current[entryId];
    }

    const input: TiOvertimeEntryInput = {
      monthRef: monthDef.monthRef,
      year: monthDef.year,
      day,
      employeeId,
      entrada1: normalizeTimeInput(draft.entrada1),
      saida1: normalizeTimeInput(draft.saida1),
      entrada2: normalizeTimeInput(draft.entrada2),
      saida2: normalizeTimeInput(draft.saida2),
      hourType: draft.hourType,
      manualMinutes: parseDurationToMinutes(draft.manualDurationText),
      compensations: draft.compensations.trim(),
    };

    // Skip no-op write if matching persisted document state
    const existing = persistedByKey[entryId];
    if (
      (!existing &&
        !input.entrada1 &&
        !input.saida1 &&
        !input.entrada2 &&
        !input.saida2 &&
        input.manualMinutes === 0 &&
        !input.compensations &&
        input.hourType === 'auto') ||
      (existing &&
        existing.entrada1 === input.entrada1 &&
        existing.saida1 === input.saida1 &&
        existing.entrada2 === input.entrada2 &&
        existing.saida2 === input.saida2 &&
        existing.hourType === input.hourType &&
        existing.manualMinutes === input.manualMinutes &&
        existing.compensations === input.compensations)
    ) {
      return;
    }

    setSavingKey(entryId);
    setSaveError('');
    try {
      await saveTiOvertimeEntry(userUid, input);
      setSavedKey(entryId);
      window.setTimeout(() => {
        setSavedKey((curr) => (curr === entryId ? null : curr));
      }, 1500);
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar o lançamento no banco de dados.'
      );
    } finally {
      setSavingKey((curr) => (curr === entryId ? null : curr));
    }
  };

  const getRowDraft = (
    monthRef: string,
    employeeId: OvertimeEmployeeId,
    day: number
  ): DayRowDraft => {
    const entryId = buildOvertimeEntryId(monthRef, employeeId, day);
    if (draftsByKey[entryId]) return draftsByKey[entryId];
    return entryToDraft(persistedByKey[entryId]);
  };

  const updateRowField = (
    monthDef: OvertimeMonthDef,
    employeeId: OvertimeEmployeeId,
    day: number,
    patch: Partial<DayRowDraft>,
    saveImmediately = false
  ) => {
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    const current = getRowDraft(monthDef.monthRef, employeeId, day);
    const next: DayRowDraft = { ...current, ...patch };

    setDraftsByKey((prev) => ({ ...prev, [entryId]: next }));

    if (saveTimersRef.current[entryId]) {
      window.clearTimeout(saveTimersRef.current[entryId]);
      delete saveTimersRef.current[entryId];
    }

    if (saveImmediately) {
      void persistRowDraft(monthDef, employeeId, day, next);
    } else {
      saveTimersRef.current[entryId] = window.setTimeout(() => {
        void persistRowDraft(monthDef, employeeId, day, next);
      }, 850);
    }
  };

  const handleTimeBlur = (
    monthDef: OvertimeMonthDef,
    employeeId: OvertimeEmployeeId,
    day: number,
    field: 'entrada1' | 'saida1' | 'entrada2' | 'saida2'
  ) => {
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    const current = getRowDraft(monthDef.monthRef, employeeId, day);
    const normalized = normalizeTimeInput(current[field]);
    const next: DayRowDraft = { ...current, [field]: normalized };
    setDraftsByKey((prev) => ({ ...prev, [entryId]: next }));
    void persistRowDraft(monthDef, employeeId, day, next);
  };

  const handleManualBlur = (
    monthDef: OvertimeMonthDef,
    employeeId: OvertimeEmployeeId,
    day: number
  ) => {
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    const current = getRowDraft(monthDef.monthRef, employeeId, day);
    const mins = parseDurationToMinutes(current.manualDurationText);
    const next: DayRowDraft = {
      ...current,
      manualDurationText: mins > 0 ? formatMinutesHHMM(mins) : '',
    };
    setDraftsByKey((prev) => ({ ...prev, [entryId]: next }));
    void persistRowDraft(monthDef, employeeId, day, next);
  };

  const handleClearDay = (
    monthDef: OvertimeMonthDef,
    employeeId: OvertimeEmployeeId,
    day: number
  ) => {
    const cleared: DayRowDraft = {
      entrada1: '',
      saida1: '',
      entrada2: '',
      saida2: '',
      hourType: 'auto',
      manualDurationText: '',
      compensations: '',
    };
    const entryId = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    setDraftsByKey((prev) => ({ ...prev, [entryId]: cleared }));
    void persistRowDraft(monthDef, employeeId, day, cleared);
  };

  const openEmployeeMonthSheet = (
    monthRef: string,
    employeeId: OvertimeEmployeeId = 'jose_james'
  ) => {
    setSelectedMonthRef(monthRef);
    setActiveTab(employeeId);
  };

  const printPdfBlobInline = (pdf: GeneratedPdfResult) => {
    try {
      const url = URL.createObjectURL(pdf.blob);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = url;
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          downloadPdfBlob(pdf.blob, pdf.filename);
        }
        window.setTimeout(() => {
          iframe.remove();
          URL.revokeObjectURL(url);
        }, 60_000);
      };
      document.body.appendChild(iframe);
    } catch {
      downloadPdfBlob(pdf.blob, pdf.filename);
    }
  };

  const handleQuickDownloadEmployeeMonth = (
    monthDef: OvertimeMonthDef,
    empId: OvertimeEmployeeId
  ) => {
    const emp =
      OVERTIME_EMPLOYEES.find((e) => e.id === empId) || OVERTIME_EMPLOYEES[0];
    const pdf = generateEmployeeMonthOvertimePdf({
      monthDef,
      employee: emp,
      entriesByKey: effectiveByKey,
    });
    downloadPdfBlob(pdf.blob, pdf.filename);
  };

  const handlePrintEmployeeMonth = (
    monthDef: OvertimeMonthDef,
    empId: OvertimeEmployeeId
  ) => {
    const emp =
      OVERTIME_EMPLOYEES.find((e) => e.id === empId) || OVERTIME_EMPLOYEES[0];
    const pdf = generateEmployeeMonthOvertimePdf({
      monthDef,
      employee: emp,
      entriesByKey: effectiveByKey,
    });
    printPdfBlobInline(pdf);
  };

  const handleQuickDownloadCompleteSummary = () => {
    const pdf = generateOvertimeSummaryPdf({
      periodTitle: summaryPeriodTitle,
      months: summaryMonths,
      entriesByKey: effectiveByKey,
      includeMonthSheetsWithHours: true,
    });
    downloadPdfBlob(pdf.blob, pdf.filename);
  };

  return (
    <div className="max-w-[1680px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header */}
      <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Departamento de T.I</span>
            <span aria-hidden="true">·</span>
            <span>3 colaboradores</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Total acumulado (Jan/2027 – Dez/2027):{' '}
              <strong className="text-slate-900 dark:text-white">
                {formatMinutesHHMM(allMonthsTotalMin)}
              </strong>
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Banco de horas/extras
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Resumo geral da equipe e abas individuais para lançamento e edição de horas (Ano 2027 completo).
          </p>
        </div>
      </section>

      {/* Main Sub-Tabs: ONLY Resumo Geral + 1 tab per collaborator */}
      <nav
        aria-label="Navegação do Banco de horas/extras"
        className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#E4E9F0] dark:bg-[#111827] border border-slate-300/80 dark:border-slate-800"
      >
        <button
          type="button"
          onClick={() => setActiveTab('resumo')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'resumo'
              ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1E293B] dark:text-white'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>Resumo Geral</span>
        </button>

        {OVERTIME_EMPLOYEES.map((emp) => {
          const isSelected = activeTab === emp.id;
          const empTotalMin = allMonthsSummary.byEmployee[emp.id].totalMin;
          return (
            <button
              key={emp.id}
              type="button"
              onClick={() => setActiveTab(emp.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                isSelected
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1E293B] dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>{emp.fullName}</span>
              <span
                className={`text-[11px] font-bold ${
                  empTotalMin > 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                ({formatMinutesHHMM(empTotalMin)})
              </span>
            </button>
          );
        })}
      </nav>

      {saveError && (
        <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-4 py-3 text-xs font-medium rounded-lg">
          {saveError}
        </div>
      )}

      {/* TAB 1: RESUMO GERAL */}
      {activeTab === 'resumo' && (
        <div className="space-y-6">
          {/* Period Label & Complete Summary Download */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Ano 2027 Completo (Jan–Dez)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleQuickDownloadCompleteSummary}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Resumo Completo</span>
              </button>
            </div>
          </div>

          {/* Navy Banner + Table 1: Consolidado por Funcionário */}
          <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
            <div className="bg-[#0F243E] text-white px-5 py-3.5 text-center font-bold tracking-wide text-sm sm:text-base">
              RESUMO GERAL — HORAS EXTRAS FORA DO CARTÃO | {summaryPeriodTitle}
            </div>

            <div className="bg-[#DBEAFE] dark:bg-[#172A46] px-4 py-2 text-xs font-bold text-[#0F243E] dark:text-sky-200 border-b border-slate-200 dark:border-slate-800">
              CONSOLIDADO POR FUNCIONÁRIO ({summaryPeriodTitle})
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#1E3A5F] text-white">
                    <th className="py-2.5 px-4 font-semibold">Funcionário</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Cargo</th>
                    <th className="py-2.5 px-3 font-semibold text-center">HE 50%</th>
                    <th className="py-2.5 px-3 font-semibold text-center">HE 100%</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Adic. Noturno Red.</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Total HE</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Folhas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {OVERTIME_EMPLOYEES.map((emp) => {
                    const t = summaryData.byEmployee[emp.id];
                    return (
                      <tr
                        key={emp.id}
                        className="hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-white uppercase">
                          {emp.fullName}
                        </td>
                        <td className="py-2.5 px-3 text-center text-slate-700 dark:text-slate-300">
                          {emp.role}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(t.he50Min)}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(t.he100Min)}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(t.adicNoturnoMin)}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums font-bold text-slate-900 dark:text-white">
                          {formatMinutesHHMM(t.totalMin)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              openEmployeeMonthSheet(
                                summaryMonths[0]?.monthRef || '2027-01',
                                emp.id
                              )
                            }
                            className="text-xs font-semibold text-indigo-700 hover:text-indigo-600 dark:text-indigo-300 dark:hover:text-indigo-200 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Lançar / Editar Horas
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#0F243E] text-white font-bold">
                    <td colSpan={2} className="py-2.5 px-4 text-center">
                      TOTAL GERAL ({summaryPeriodTitle})
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.he50Min)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.he100Min)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.adicNoturnoMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.totalMin)}
                    </td>
                    <td className="py-2.5 px-4" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Table 2: Resumo Mensal por Competência */}
          <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
            <div className="bg-[#DBEAFE] dark:bg-[#172A46] px-4 py-2 text-xs font-bold text-[#0F243E] dark:text-sky-200 border-b border-slate-200 dark:border-slate-800">
              RESUMO MENSAL POR COMPETÊNCIA (SOMA AUTOMÁTICA DAS FOLHAS MENSAIS)
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#1E3A5F] text-white">
                    <th className="py-2.5 px-3 font-semibold">Competência</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Período</th>
                    <th className="py-2.5 px-3 font-semibold text-center">James (Total HE)</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Hugo (Total HE)</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Lucas (Total HE)</th>
                    <th className="py-2.5 px-3 font-semibold text-center">HE 50% (Equipe)</th>
                    <th className="py-2.5 px-3 font-semibold text-center">HE 100% (Equipe)</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Adic. Noturno</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Total HE Mês</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Folha p/ Assinar (Imprimir)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {summaryData.byMonth.map((row) => {
                    const jamesMin = row.byEmployee.jose_james.totalMin;
                    const hugoMin = row.byEmployee.hugo_silva.totalMin;
                    const lucasMin = row.byEmployee.antonio_lucas.totalMin;
                    const hasAny = row.teamTotals.totalMin > 0;

                    return (
                      <tr
                        key={row.monthDef.monthRef}
                        className="hover:bg-slate-100/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEmployeeMonthSheet(row.monthDef.monthRef, 'jose_james')}
                            className="hover:text-indigo-600 dark:hover:text-indigo-300 hover:underline cursor-pointer text-left"
                          >
                            {row.monthDef.label}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {row.monthDef.periodLabel}
                        </td>
                        <td
                          className={`py-2 px-3 text-center tabular-nums ${
                            jamesMin > 0
                              ? 'bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 font-bold'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openEmployeeMonthSheet(row.monthDef.monthRef, 'jose_james')
                            }
                            className="w-full cursor-pointer hover:underline"
                          >
                            {formatMinutesHHMM(jamesMin)}
                          </button>
                        </td>
                        <td
                          className={`py-2 px-3 text-center tabular-nums ${
                            hugoMin > 0
                              ? 'bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 font-bold'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openEmployeeMonthSheet(row.monthDef.monthRef, 'hugo_silva')
                            }
                            className="w-full cursor-pointer hover:underline"
                          >
                            {formatMinutesHHMM(hugoMin)}
                          </button>
                        </td>
                        <td
                          className={`py-2 px-3 text-center tabular-nums ${
                            lucasMin > 0
                              ? 'bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 font-bold'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openEmployeeMonthSheet(row.monthDef.monthRef, 'antonio_lucas')
                            }
                            className="w-full cursor-pointer hover:underline"
                          >
                            {formatMinutesHHMM(lucasMin)}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(row.teamTotals.he50Min)}
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(row.teamTotals.he100Min)}
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMinutesHHMM(row.teamTotals.adicNoturnoMin)}
                        </td>
                        <td className="py-2 px-3 text-center tabular-nums font-bold text-slate-900 dark:text-white">
                          {formatMinutesHHMM(row.teamTotals.totalMin)}
                        </td>
                        <td className="py-2 px-3 text-center">
                          {!hasAny ? (
                            <span className="text-slate-400 dark:text-slate-500">—</span>
                          ) : (
                            <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                              {OVERTIME_EMPLOYEES.filter(
                                (emp) => row.byEmployee[emp.id].totalMin > 0
                              ).map((emp) => (
                                <button
                                  key={emp.id}
                                  type="button"
                                  onClick={() =>
                                    handleQuickDownloadEmployeeMonth(
                                      row.monthDef,
                                      emp.id
                                    )
                                  }
                                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300 underline-offset-2 hover:underline cursor-pointer whitespace-nowrap"
                                >
                                  {emp.shortName} (PDF)
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#0F243E] text-white font-bold">
                    <td colSpan={2} className="py-2.5 px-3 text-center">
                      TOTAL ACUMULADO ({summaryPeriodTitle})
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.byEmployee.jose_james.totalMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.byEmployee.hugo_silva.totalMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.byEmployee.antonio_lucas.totalMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.he50Min)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.he100Min)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.adicNoturnoMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {formatMinutesHHMM(summaryData.grandTotals.totalMin)}
                    </td>
                    <td className="py-2.5 px-3 text-center tabular-nums">
                      {summaryData.monthsWithHoursCount} mês(es) c/ HE
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1">
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Observações:
              </p>
              <p>
                · Cada colaborador possui sua própria aba acima para lançamento e edição de horas (Janeiro a Dezembro/2027), somando automaticamente neste Resumo Geral.
              </p>
              <p>
                · Use <strong>Baixar Resumo Completo</strong> para gerar o PDF consolidado dos três colaboradores (James, Hugo e Lucas) junto com as folhas mensais com horas. Para imprimir ou baixar a folha individual com assinaturas de Encarregado e Gerente, acesse a aba de cada técnico acima.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* INDIVIDUAL EMPLOYEE TABS: EDITING, ADDING HOURS & PRINTING */}
      {activeTab !== 'resumo' && (
        <div className="space-y-4">
          {/* Months Strip for this Employee: Ano 2027 Completo */}
          <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>
                  Competências de <strong className="text-slate-900 dark:text-white">{activeEmployeeDef.fullName}</strong> (Ano 2027 completo):
                </span>
              </div>
              <span className="tabular-nums font-medium text-slate-800 dark:text-slate-200">
                {activeMonthDef.label} · {activeMonthDef.periodLabel} ({activeMonthDef.daysInMonth} dias)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {OVERTIME_MONTHS.map((m) => {
                const isSelected = m.monthRef === activeMonthDef.monthRef;
                const mTotal = activeEmployeeMonthMinutesMap[m.monthRef] || 0;
                return (
                  <button
                    key={m.monthRef}
                    type="button"
                    onClick={() => setSelectedMonthRef(m.monthRef)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : mTotal > 0
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-700/70'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 dark:bg-[#090E1A] dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    {m.shortLabel}
                    {mTotal > 0 ? ` (${formatMinutesHHMM(mTotal)})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Employee Month Quick Totals Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4 tabular-nums">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Resumo de {activeEmployeeDef.shortName} em {activeMonthDef.shortLabel}:
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                HE 50%:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {formatMinutesHHMM(activeMonthEmployeeTotals.he50Min)}
                </strong>
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                HE 100%:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {formatMinutesHHMM(activeMonthEmployeeTotals.he100Min)}
                </strong>
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                Ad. Not.:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {formatMinutesHHMM(activeMonthEmployeeTotals.adicNoturnoMin)}
                </strong>
              </span>
              <span className="text-slate-600 dark:text-slate-400">
                Total:{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {formatMinutesHHMM(activeMonthEmployeeTotals.totalMin)}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handlePrintEmployeeMonth(activeMonthDef, activeEmployeeDef.id)
                }
                title={`Imprimir folha de ${activeEmployeeDef.shortName} (${activeMonthDef.label}) com assinaturas Encarregado e Gerente`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir Folha</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  handleQuickDownloadEmployeeMonth(
                    activeMonthDef,
                    activeEmployeeDef.id
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar PDF</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('resumo')}
                className="text-xs font-semibold text-indigo-700 hover:text-indigo-600 dark:text-indigo-300 dark:hover:text-indigo-200 hover:underline cursor-pointer whitespace-nowrap pl-1"
              >
                Ver no Resumo Geral →
              </button>
            </div>
          </div>

          {/* Excel-Style Employee Sheet Card (Print 1 Layout) */}
          <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
            <div className="bg-[#0F243E] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
              <span>CONTROLE DE HORAS EXTRAS / BANCO DE HORAS — {activeMonthDef.label.toUpperCase()}</span>
              <span className="tabular-nums text-sky-200">
                {savingKey ? 'Salvando no banco...' : savedKey ? 'Salvo no banco de dados' : 'Edite e pressione Tab/Enter para salvar'}
              </span>
            </div>

            <div className="bg-[#DBEAFE] dark:bg-[#172A46] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-bold text-[#0F243E] dark:text-sky-100">
              <span>FUNCIONÁRIO: {activeEmployeeDef.fullName.toUpperCase()}</span>
              <span>CARGO: {activeEmployeeDef.role}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#1E3A5F] text-white">
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-12">
                      Dia
                    </th>
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-24">
                      Data
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-20">
                      Entrada 1
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-20">
                      Saída 1
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-20">
                      Entrada 2
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-20">
                      Saída 2
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-24">
                      Tipo HE
                    </th>
                    <th className="py-2 px-1.5 font-semibold text-center border-r border-slate-700/60 w-20">
                      Direta (H:MM)
                    </th>
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-16">
                      HE 50%
                    </th>
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-16">
                      HE 100%
                    </th>
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-16">
                      Ad. Not.
                    </th>
                    <th className="py-2 px-2 font-semibold text-center border-r border-slate-700/60 w-16">
                      Total
                    </th>
                    <th className="py-2 px-2.5 font-semibold text-left min-w-[230px]">
                      Descrição Compensações
                    </th>
                    <th className="py-2 px-2 font-semibold text-center w-10" aria-label="Ações" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {Array.from({ length: activeMonthDef.daysInMonth }, (_, idx) => {
                    const day = idx + 1;
                    const entryId = buildOvertimeEntryId(
                      activeMonthDef.monthRef,
                      activeEmployeeDef.id,
                      day
                    );
                    const draft = getRowDraft(
                      activeMonthDef.monthRef,
                      activeEmployeeDef.id,
                      day
                    );
                    const meta = getDayMeta(activeMonthDef.year, activeMonthDef.month, day);
                    const computed = computeRowOvertime(
                      activeMonthDef.year,
                      activeMonthDef.month,
                      day,
                      {
                        entrada1: normalizeTimeInput(draft.entrada1),
                        saida1: normalizeTimeInput(draft.saida1),
                        entrada2: normalizeTimeInput(draft.entrada2),
                        saida2: normalizeTimeInput(draft.saida2),
                        hourType: draft.hourType,
                        manualMinutes: parseDurationToMinutes(draft.manualDurationText),
                        compensations: draft.compensations,
                      }
                    );

                    const hasData =
                      Boolean(draft.entrada1) ||
                      Boolean(draft.saida1) ||
                      Boolean(draft.entrada2) ||
                      Boolean(draft.saida2) ||
                      Boolean(draft.manualDurationText) ||
                      Boolean(draft.compensations) ||
                      draft.hourType !== 'auto';

                    const isRowSaving = savingKey === entryId;
                    const isRowSaved = savedKey === entryId;

                    return (
                      <tr
                        key={day}
                        className={`transition-colors ${
                          meta.isSunday
                            ? 'bg-rose-50/70 dark:bg-rose-950/20'
                            : hasData
                            ? 'bg-emerald-50/35 dark:bg-emerald-950/10'
                            : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/35'
                        }`}
                      >
                        <td
                          className={`py-1 px-2 text-center font-semibold border-r border-slate-200 dark:border-slate-800 ${
                            meta.isSunday
                              ? 'bg-rose-200/80 text-rose-900 dark:bg-rose-950/80 dark:text-rose-200'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {meta.weekdayLabel}
                        </td>

                        <td className="py-1 px-2 text-center tabular-nums text-slate-800 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800">
                          {meta.dateFormatted}
                        </td>

                        {(['entrada1', 'saida1', 'entrada2', 'saida2'] as const).map(
                          (field) => (
                            <td
                              key={field}
                              className="p-0.5 border-r border-slate-200 dark:border-slate-800"
                            >
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={5}
                                placeholder="--:--"
                                value={draft[field]}
                                onChange={(e) =>
                                  updateRowField(
                                    activeMonthDef,
                                    activeEmployeeDef.id,
                                    day,
                                    { [field]: e.target.value }
                                  )
                                }
                                onBlur={() =>
                                  handleTimeBlur(
                                    activeMonthDef,
                                    activeEmployeeDef.id,
                                    day,
                                    field
                                  )
                                }
                                className="w-full px-1.5 py-1 text-center text-xs tabular-nums bg-transparent focus:bg-white dark:focus:bg-[#090E1A] text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
                              />
                            </td>
                          )
                        )}

                        <td className="p-0.5 border-r border-slate-200 dark:border-slate-800">
                          <select
                            value={draft.hourType}
                            onChange={(e) =>
                              updateRowField(
                                activeMonthDef,
                                activeEmployeeDef.id,
                                day,
                                { hourType: e.target.value as OvertimeHourType },
                                true
                              )
                            }
                            className="w-full px-1 py-1 text-[11px] bg-transparent focus:bg-white dark:focus:bg-[#090E1A] text-slate-700 dark:text-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                          >
                            <option value="auto">
                              {meta.isSunday ? 'Auto (100%)' : 'Auto (50%)'}
                            </option>
                            <option value="he50">Forçar 50%</option>
                            <option value="he100">Feriado 100%</option>
                          </select>
                        </td>

                        <td className="p-0.5 border-r border-slate-200 dark:border-slate-800">
                          <input
                            type="text"
                            maxLength={5}
                            placeholder="0:00"
                            title="Opcional: digite horas diretas caso não tenha horário de entrada/saída"
                            value={draft.manualDurationText}
                            onChange={(e) =>
                              updateRowField(
                                activeMonthDef,
                                activeEmployeeDef.id,
                                day,
                                { manualDurationText: e.target.value }
                              )
                            }
                            onBlur={() =>
                              handleManualBlur(
                                activeMonthDef,
                                activeEmployeeDef.id,
                                day
                              )
                            }
                            className="w-full px-1.5 py-1 text-center text-xs tabular-nums bg-transparent focus:bg-white dark:focus:bg-[#090E1A] text-slate-900 dark:text-white placeholder:text-slate-300 dark:placeholder:text-slate-600 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>

                        <td className="py-1 px-2 text-center tabular-nums text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {computed.he50Min > 0 ? formatMinutesHHMM(computed.he50Min) : '—'}
                        </td>
                        <td className="py-1 px-2 text-center tabular-nums text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {computed.he100Min > 0 ? formatMinutesHHMM(computed.he100Min) : '—'}
                        </td>
                        <td className="py-1 px-2 text-center tabular-nums text-slate-700 dark:text-slate-300 border-r border-slate-200 dark:border-slate-800">
                          {computed.adicNoturnoMin > 0
                            ? formatMinutesHHMM(computed.adicNoturnoMin)
                            : '—'}
                        </td>
                        <td
                          className={`py-1 px-2 text-center tabular-nums border-r border-slate-200 dark:border-slate-800 ${
                            computed.totalMin > 0
                              ? 'font-bold text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-600'
                          }`}
                        >
                          {computed.totalMin > 0 ? formatMinutesHHMM(computed.totalMin) : '0:00'}
                        </td>

                        <td className="p-0.5">
                          <input
                            type="text"
                            maxLength={500}
                            placeholder="Descreva a atividade / compensação..."
                            value={draft.compensations}
                            onChange={(e) =>
                              updateRowField(
                                activeMonthDef,
                                activeEmployeeDef.id,
                                day,
                                { compensations: e.target.value }
                              )
                            }
                            onBlur={() =>
                              void persistRowDraft(
                                activeMonthDef,
                                activeEmployeeDef.id,
                                day,
                                draft
                              )
                            }
                            className="w-full px-2 py-1 text-xs bg-transparent focus:bg-white dark:focus:bg-[#090E1A] text-slate-900 dark:text-white placeholder:text-slate-400/70 dark:placeholder:text-slate-600 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>

                        <td className="py-1 px-1.5 text-center">
                          {isRowSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500 mx-auto" />
                          ) : isRowSaved ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500 mx-auto" />
                          ) : hasData ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleClearDay(
                                  activeMonthDef,
                                  activeEmployeeDef.id,
                                  day
                                )
                              }
                              title="Limpar linha"
                              className="p-1 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#0F243E] text-white font-bold">
                    <td colSpan={8} className="py-2.5 px-4 text-right">
                      TOTAL DO MÊS ({activeMonthDef.label.toUpperCase()} — {activeEmployeeDef.shortName.toUpperCase()}):
                    </td>
                    <td className="py-2.5 px-2 text-center tabular-nums">
                      {formatMinutesHHMM(activeMonthEmployeeTotals.he50Min)}
                    </td>
                    <td className="py-2.5 px-2 text-center tabular-nums">
                      {formatMinutesHHMM(activeMonthEmployeeTotals.he100Min)}
                    </td>
                    <td className="py-2.5 px-2 text-center tabular-nums">
                      {formatMinutesHHMM(activeMonthEmployeeTotals.adicNoturnoMin)}
                    </td>
                    <td className="py-2.5 px-2 text-center tabular-nums text-emerald-300">
                      {formatMinutesHHMM(activeMonthEmployeeTotals.totalMin)}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3 text-xs font-normal text-sky-200 tabular-nums">
                      {activeMonthEmployeeTotals.daysWithHours} dia(s) com lançamento · Somado no Resumo Geral
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
