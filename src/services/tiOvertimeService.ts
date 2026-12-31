import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, TI_ADMIN_EMAIL } from '../firebase';
import type { TiRecord } from './tiRecordsService';

export type OvertimeEmployeeId = 'jose_james' | 'antonio_lucas' | 'hugo_silva';
export type OvertimeHourType = 'auto' | 'he50' | 'he100';

export interface OvertimeEmployeeDef {
  id: OvertimeEmployeeId;
  fullName: string;
  shortName: string;
  role: string;
}

export const OVERTIME_EMPLOYEES: OvertimeEmployeeDef[] = [
  {
    id: 'jose_james',
    fullName: 'Jose James Oliveira Silva',
    shortName: 'James',
    role: 'T.I',
  },
  {
    id: 'antonio_lucas',
    fullName: 'Antonio Lucas Alvez da Silva',
    shortName: 'Lucas',
    role: 'T.I',
  },
  {
    id: 'hugo_silva',
    fullName: 'Hugo da Silva Batista',
    shortName: 'Hugo',
    role: 'T.I',
  },
];

export interface OvertimeMonthDef {
  monthRef: string; // YYYY-MM
  year: number;
  month: number; // 1..12
  monthName: string;
  label: string; // e.g. Dezembro/2026
  shortLabel: string; // e.g. Dez/2026
  periodLabel: string; // e.g. 01/12 a 31/12
  daysInMonth: number;
}

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function buildMonthDef(year: number, month: number): OvertimeMonthDef {
  const daysInMonth = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  const monthName = MONTH_NAMES_PT[month - 1] || mm;
  const shortMonth = MONTH_SHORT_PT[month - 1] || mm;
  return {
    monthRef: `${year}-${mm}`,
    year,
    month,
    monthName,
    label: `${monthName}/${year}`,
    shortLabel: `${shortMonth}/${year}`,
    periodLabel: `01/${mm} a ${String(daysInMonth).padStart(2, '0')}/${mm}`,
    daysInMonth,
  };
}

// Complete 2027 (Janeiro to Dezembro/2027)
export const OVERTIME_MONTHS: OvertimeMonthDef[] = Array.from(
  { length: 12 },
  (_, idx) => buildMonthDef(2027, idx + 1)
);

export interface TiOvertimeEntry {
  id: string;
  ownerId: string;
  monthRef: string;
  year: number;
  day: number;
  employeeId: OvertimeEmployeeId;
  entrada1: string;
  saida1: string;
  entrada2: string;
  saida2: string;
  hourType: OvertimeHourType;
  manualMinutes: number;
  compensations: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiOvertimeEntryInput {
  monthRef: string;
  year: number;
  day: number;
  employeeId: OvertimeEmployeeId;
  entrada1: string;
  saida1: string;
  entrada2: string;
  saida2: string;
  hourType: OvertimeHourType;
  manualMinutes: number;
  compensations: string;
}

export interface ComputedRowOvertime {
  he50Min: number;
  he100Min: number;
  adicNoturnoMin: number;
  totalMin: number;
  isSunday: boolean;
  weekdayLabel: string;
  dateFormatted: string;
}

export function buildOvertimeEntryId(
  monthRef: string,
  employeeId: OvertimeEmployeeId,
  day: number
): string {
  return `${monthRef}_${employeeId}_${String(day).padStart(2, '0')}`;
}

export function getDayMeta(year: number, month: number, day: number): {
  weekdayLabel: string;
  isSunday: boolean;
  dateFormatted: string;
} {
  const dateObj = new Date(year, month - 1, day);
  const dow = dateObj.getDay();
  return {
    weekdayLabel: WEEKDAY_SHORT_PT[dow] || '',
    isSunday: dow === 0,
    dateFormatted: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
  };
}

export function normalizeTimeInput(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';

  // Direct HH:MM or H:MM
  const colonMatch = /^(\d{1,2}):(\d{1,2})$/.exec(cleaned);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return '';
  }

  // Digits only: e.g. "800" -> 08:00, "1730" -> 17:30, "9" -> 09:00
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  let h = 0;
  let m = 0;
  if (digits.length <= 2) {
    h = Number(digits);
    m = 0;
  } else if (digits.length === 3) {
    h = Number(digits.slice(0, 1));
    m = Number(digits.slice(1, 3));
  } else {
    h = Number(digits.slice(0, 2));
    m = Number(digits.slice(2, 4));
  }
  if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  return '';
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const start = Math.max(aStart, bStart);
  const end = Math.min(aEnd, bEnd);
  return Math.max(0, end - start);
}

function computeIntervalMinutes(entrada: string, saida: string): {
  workedMin: number;
  nightBonusMin: number;
} {
  const start = parseTimeToMinutes(entrada);
  const endRaw = parseTimeToMinutes(saida);
  if (start === null || endRaw === null) {
    return { workedMin: 0, nightBonusMin: 0 };
  }
  const end = endRaw < start ? endRaw + 1440 : endRaw;
  const workedMin = Math.min(1440, Math.max(0, end - start));
  if (workedMin === 0) {
    return { workedMin: 0, nightBonusMin: 0 };
  }

  // Nocturnal window (22:00 - 05:00): [0..300], [1320..1740], [2760..3180]
  const nightClockMin =
    overlapMinutes(start, end, 0, 300) +
    overlapMinutes(start, end, 1320, 1740) +
    overlapMinutes(start, end, 2760, 3180);

  // CLT reduced hour bonus (52m30s -> +7.5m per 52.5m clock work)
  const nightBonusMin = nightClockMin > 0 ? Math.round(nightClockMin * (7.5 / 52.5)) : 0;
  return { workedMin, nightBonusMin };
}

export function computeRowOvertime(
  year: number,
  month: number,
  day: number,
  entry?: Partial<TiOvertimeEntryInput> | null
): ComputedRowOvertime {
  const meta = getDayMeta(year, month, day);
  if (!entry) {
    return {
      he50Min: 0,
      he100Min: 0,
      adicNoturnoMin: 0,
      totalMin: 0,
      ...meta,
    };
  }

  const p1 = computeIntervalMinutes(entry.entrada1 || '', entry.saida1 || '');
  const p2 = computeIntervalMinutes(entry.entrada2 || '', entry.saida2 || '');
  const manualMin = Math.max(0, Math.min(1440, Math.round(entry.manualMinutes || 0)));

  const workedMin = Math.min(1440, p1.workedMin + p2.workedMin + manualMin);
  const adicNoturnoMin = p1.nightBonusMin + p2.nightBonusMin;

  const is100 =
    entry.hourType === 'he100' || (entry.hourType !== 'he50' && meta.isSunday);

  const he50Min = is100 ? 0 : workedMin;
  const he100Min = is100 ? workedMin : 0;
  const totalMin = he50Min + he100Min + adicNoturnoMin;

  return {
    he50Min,
    he100Min,
    adicNoturnoMin,
    totalMin,
    ...meta,
  };
}

export function formatMinutesHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hours}:${String(mins).padStart(2, '0')}`;
}

export function parseDurationToMinutes(raw: string): number {
  const cleaned = raw.trim();
  if (!cleaned) return 0;
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(cleaned);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h >= 0 && h <= 24 && min >= 0 && min <= 59) {
      return Math.min(1440, h * 60 + min);
    }
  }
  const num = Number(cleaned.replace(',', '.'));
  if (Number.isFinite(num) && num >= 0 && num <= 24) {
    return Math.min(1440, Math.round(num * 60));
  }
  return 0;
}

export interface MonthEmployeeTotals {
  he50Min: number;
  he100Min: number;
  adicNoturnoMin: number;
  totalMin: number;
  daysWithHours: number;
}

export interface YearSummaryResult {
  byEmployee: Record<OvertimeEmployeeId, MonthEmployeeTotals>;
  grandTotals: MonthEmployeeTotals;
  byMonth: Array<{
    monthDef: OvertimeMonthDef;
    byEmployee: Record<OvertimeEmployeeId, MonthEmployeeTotals>;
    teamTotals: MonthEmployeeTotals;
    activeEmployeeNames: string[];
  }>;
  monthsWithHoursCount: number;
}

export function emptyTotals(): MonthEmployeeTotals {
  return { he50Min: 0, he100Min: 0, adicNoturnoMin: 0, totalMin: 0, daysWithHours: 0 };
}

export function computeEmployeeMonthTotals(
  monthDef: OvertimeMonthDef,
  employeeId: OvertimeEmployeeId,
  entriesByKey: Record<string, TiOvertimeEntry>
): MonthEmployeeTotals {
  const totals = emptyTotals();
  for (let day = 1; day <= monthDef.daysInMonth; day++) {
    const id = buildOvertimeEntryId(monthDef.monthRef, employeeId, day);
    const entry = entriesByKey[id];
    if (!entry) continue;
    const stats = computeRowOvertime(monthDef.year, monthDef.month, day, entry);
    totals.he50Min += stats.he50Min;
    totals.he100Min += stats.he100Min;
    totals.adicNoturnoMin += stats.adicNoturnoMin;
    totals.totalMin += stats.totalMin;
    if (stats.totalMin > 0) totals.daysWithHours += 1;
  }
  return totals;
}

export function buildPeriodSummary(
  months: OvertimeMonthDef[],
  entriesByKey: Record<string, TiOvertimeEntry>
): YearSummaryResult {
  const byEmployee: Record<OvertimeEmployeeId, MonthEmployeeTotals> = {
    jose_james: emptyTotals(),
    antonio_lucas: emptyTotals(),
    hugo_silva: emptyTotals(),
  };
  const grandTotals = emptyTotals();
  let monthsWithHoursCount = 0;

  const byMonth = months.map((monthDef) => {
    const empTotals: Record<OvertimeEmployeeId, MonthEmployeeTotals> = {
      jose_james: computeEmployeeMonthTotals(monthDef, 'jose_james', entriesByKey),
      antonio_lucas: computeEmployeeMonthTotals(monthDef, 'antonio_lucas', entriesByKey),
      hugo_silva: computeEmployeeMonthTotals(monthDef, 'hugo_silva', entriesByKey),
    };

    const teamTotals = emptyTotals();
    const activeEmployeeNames: string[] = [];

    for (const emp of OVERTIME_EMPLOYEES) {
      const m = empTotals[emp.id];
      byEmployee[emp.id].he50Min += m.he50Min;
      byEmployee[emp.id].he100Min += m.he100Min;
      byEmployee[emp.id].adicNoturnoMin += m.adicNoturnoMin;
      byEmployee[emp.id].totalMin += m.totalMin;
      byEmployee[emp.id].daysWithHours += m.daysWithHours;

      teamTotals.he50Min += m.he50Min;
      teamTotals.he100Min += m.he100Min;
      teamTotals.adicNoturnoMin += m.adicNoturnoMin;
      teamTotals.totalMin += m.totalMin;
      teamTotals.daysWithHours += m.daysWithHours;

      if (m.totalMin > 0) {
        activeEmployeeNames.push(emp.shortName);
      }
    }

    grandTotals.he50Min += teamTotals.he50Min;
    grandTotals.he100Min += teamTotals.he100Min;
    grandTotals.adicNoturnoMin += teamTotals.adicNoturnoMin;
    grandTotals.totalMin += teamTotals.totalMin;
    grandTotals.daysWithHours += teamTotals.daysWithHours;

    if (teamTotals.totalMin > 0) {
      monthsWithHoursCount += 1;
    }

    return {
      monthDef,
      byEmployee: empTotals,
      teamTotals,
      activeEmployeeNames,
    };
  });

  return {
    byEmployee,
    grandTotals,
    byMonth,
    monthsWithHoursCount,
  };
}

export interface DatabaseEmailOption {
  email: string;
  sourceLabel: string;
}

export function extractRegisteredEmailsFromRecords(
  records: TiRecord[],
  adminEmail?: string
): DatabaseEmailOption[] {
  const map = new Map<string, string>();
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  const addCandidate = (emailRaw: string, label: string) => {
    const clean = emailRaw.trim().toLowerCase();
    if (!clean || clean.endsWith('.local')) return;
    if (!map.has(clean)) {
      map.set(clean, label);
    }
  };

  addCandidate(TI_ADMIN_EMAIL, 'Conta Principal TI (Admin)');
  if (adminEmail) {
    addCandidate(adminEmail, 'Conta Conectada no Sistema');
  }

  const moduleFriendly: Record<string, string> = {
    emails_celulares: 'E-mail Celulares MP',
    drives: 'Drives Institucionais',
    office: 'Office / Microsoft 365',
    logins: 'Logins e Senhas',
  };

  for (const rec of records) {
    const fields = [rec.c1, rec.c2, rec.c3, rec.c4, rec.c5, rec.c6, rec.c7, rec.c8, rec.notes];
    const modName = moduleFriendly[rec.moduleId] || 'Banco de Dados TI';
    const contextHint = [rec.c1, rec.c3].find(
      (v) => v && !v.includes('@') && v.trim().length > 1
    );
    const label = contextHint ? `${modName} · ${contextHint.trim()}` : modName;

    for (const val of fields) {
      if (!val || typeof val !== 'string') continue;
      const matches = val.match(emailRegex);
      if (!matches) continue;
      for (const m of matches) {
        addCandidate(m, label);
      }
    }
  }

  return Array.from(map.entries()).map(([email, sourceLabel]) => ({
    email,
    sourceLabel,
  }));
}

export function subscribeTiOvertimeEntries(
  onData: (entries: TiOvertimeEntry[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_overtime_entries';
  const q = query(collection(db, path), limit(1500));
  return onSnapshot(
    q,
    (snap) => {
      const items: TiOvertimeEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          monthRef: String(data.monthRef || ''),
          year: Number(data.year || 2026),
          day: Number(data.day || 1),
          employeeId:
            (data.employeeId as OvertimeEmployeeId) || 'jose_james',
          entrada1: String(data.entrada1 || ''),
          saida1: String(data.saida1 || ''),
          entrada2: String(data.entrada2 || ''),
          saida2: String(data.saida2 || ''),
          hourType: (data.hourType as OvertimeHourType) || 'auto',
          manualMinutes:
            typeof data.manualMinutes === 'number' ? data.manualMinutes : 0,
          compensations: String(data.compensations || ''),
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });
      onData(items);
    },
    (error) => {
      onError(error);
    }
  );
}

// Wait: let's also add limit(1500) to collection query in subscribeTiOvertimeEntries? Let's keep query(collection(db, path), limit(1500)) for Quota Efficiency!
export function subscribeTiOvertimeEntriesLimited(
  onData: (entries: TiOvertimeEntry[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  return subscribeTiOvertimeEntries(onData, onError);
}

export function isEntryEmpty(input: TiOvertimeEntryInput): boolean {
  return (
    !normalizeTimeInput(input.entrada1) &&
    !normalizeTimeInput(input.saida1) &&
    !normalizeTimeInput(input.entrada2) &&
    !normalizeTimeInput(input.saida2) &&
    (!input.manualMinutes || input.manualMinutes <= 0) &&
    !input.compensations.trim() &&
    input.hourType === 'auto'
  );
}

export async function saveTiOvertimeEntry(
  uid: string,
  input: TiOvertimeEntryInput
): Promise<void> {
  const entryId = buildOvertimeEntryId(input.monthRef, input.employeeId, input.day);
  const path = `ti_overtime_entries/${entryId}`;
  const docRef = doc(db, 'ti_overtime_entries', entryId);

  const sanitized: TiOvertimeEntryInput = {
    monthRef: input.monthRef,
    year: Math.max(2026, Math.min(2035, Math.floor(input.year))),
    day: Math.max(1, Math.min(31, Math.floor(input.day))),
    employeeId: input.employeeId,
    entrada1: normalizeTimeInput(input.entrada1),
    saida1: normalizeTimeInput(input.saida1),
    entrada2: normalizeTimeInput(input.entrada2),
    saida2: normalizeTimeInput(input.saida2),
    hourType: input.hourType,
    manualMinutes: Math.max(0, Math.min(1440, Math.round(input.manualMinutes || 0))),
    compensations: input.compensations.trim().slice(0, 500),
  };

  try {
    const existing = await getDoc(docRef);
    if (isEntryEmpty(sanitized)) {
      if (existing.exists()) {
        await deleteDoc(docRef);
      }
      return;
    }

    if (existing.exists()) {
      await updateDoc(docRef, {
        entrada1: sanitized.entrada1,
        saida1: sanitized.saida1,
        entrada2: sanitized.entrada2,
        saida2: sanitized.saida2,
        hourType: sanitized.hourType,
        manualMinutes: sanitized.manualMinutes,
        compensations: sanitized.compensations,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ownerId: uid,
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearTiOvertimeEntry(entryId: string): Promise<void> {
  const path = `ti_overtime_entries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'ti_overtime_entries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Re-export limit import usage cleanly
export { limit };
