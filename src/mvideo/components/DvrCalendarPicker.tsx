import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, HardDrive, Loader2 } from 'lucide-react';
import { pad2 } from '../utils/formatters';

const MONTH_NAMES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

interface DvrCalendarPickerProps {
  /** Format: YYYY-MM-DDTHH:mm or YYYY-MM-DDTHH:mm:ss */
  value: string;
  onChange: (nextValue: string) => void;
  /** Recorded day strings YYYY-MM-DD returned from the DVR HDD */
  recordedDays: Set<string>;
  /** Whether the HDD month query is currently loading */
  loadingDays?: boolean;
  /** Honest status notice (e.g. needsExeUpdate or DVR error) */
  statusNotice?: string | null;
  /** Called when the visible month changes or popover opens so parent can query real DVR HDD days */
  onMonthChange?: (year: number, month: number) => void;
}

function parseDateTimeValue(val: string) {
  const [dPart = '', tPart = '00:00:00'] = String(val || '').split('T');
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dPart);
  const now = new Date();
  const year = dm ? Number(dm[1]) : now.getFullYear();
  const month = dm ? Number(dm[2]) : now.getMonth() + 1;
  const day = dm ? Number(dm[3]) : now.getDate();

  const tm = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(tPart);
  const hour = tm ? Math.min(23, Math.max(0, Number(tm[1]))) : 0;
  const minute = tm ? Math.min(59, Math.max(0, Number(tm[2]))) : 0;
  const second = tm && tm[3] ? Math.min(59, Math.max(0, Number(tm[3]))) : 0;

  return { year, month, day, hour, minute, second };
}

function buildValue(year: number, month: number, day: number, hour: number, minute: number, second: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
}

/**
 * Faithful SIM Next Buscar Gravação calendar dropdown:
 * - Trigger shows DD-MM-YYYY HH:MM:SS in dark slate
 * - Popover highlights every day that actually has recordings on the DVR HDD in solid green
 */
export const DvrCalendarPicker: React.FC<DvrCalendarPickerProps> = ({
  value,
  onChange,
  recordedDays,
  loadingDays = false,
  statusNotice = null,
  onMonthChange,
}) => {
  const parsed = useMemo(() => parseDateTimeValue(value), [value]);
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsed.year);
  const [viewMonth, setViewMonth] = useState(parsed.month);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setViewYear(parsed.year);
    setViewMonth(parsed.month);
  }, [parsed.year, parsed.month]);

  useEffect(() => {
    if (!open) return;
    onMonthChange?.(viewYear, viewMonth);
  }, [open, viewYear, viewMonth, onMonthChange]);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const popW = 242;
      const estH = 330;
      const margin = 8;
      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openUpward = spaceBelow < estH && spaceAbove > Math.min(spaceBelow, 180);
      const left = Math.max(margin, Math.min(window.innerWidth - popW - margin, rect.left));
      if (openUpward) {
        const bottom = Math.max(margin, window.innerHeight - rect.top + 4);
        const maxHeight = Math.max(180, window.innerHeight - bottom - margin);
        setPopoverStyle({ position: 'fixed', left, bottom, width: popW, maxHeight, overflowY: 'auto', zIndex: 9999 });
      } else {
        const top = Math.max(margin, Math.min(window.innerHeight - Math.min(estH, window.innerHeight - margin * 2) - margin, rect.bottom + 4));
        const maxHeight = Math.max(180, window.innerHeight - top - margin);
        setPopoverStyle({ position: 'fixed', left, top, width: popW, maxHeight, overflowY: 'auto', zIndex: 9999 });
      }
    };
    updatePosition();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth - 1, 0).getDate();

    const cells: Array<{
      year: number;
      month: number;
      day: number;
      inCurrentMonth: boolean;
      iso: string;
    }> = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const pm = viewMonth === 1 ? 12 : viewMonth - 1;
      const py = viewMonth === 1 ? viewYear - 1 : viewYear;
      cells.push({ year: py, month: pm, day: d, inCurrentMonth: false, iso: `${py}-${pad2(pm)}-${pad2(d)}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        year: viewYear,
        month: viewMonth,
        day: d,
        inCurrentMonth: true,
        iso: `${viewYear}-${pad2(viewMonth)}-${pad2(d)}`,
      });
    }
    const rem = 42 - cells.length;
    for (let d = 1; d <= rem; d++) {
      const nm = viewMonth === 12 ? 1 : viewMonth + 1;
      const ny = viewMonth === 12 ? viewYear + 1 : viewYear;
      cells.push({ year: ny, month: nm, day: d, inCurrentMonth: false, iso: `${ny}-${pad2(nm)}-${pad2(d)}` });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const selectedIso = `${parsed.year}-${pad2(parsed.month)}-${pad2(parsed.day)}`;
  const displayLabel = `${pad2(parsed.day)}-${pad2(parsed.month)}-${parsed.year} ${pad2(parsed.hour)}:${pad2(parsed.minute)}:${pad2(parsed.second)}`;

  const shiftMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setViewYear(y);
    setViewMonth(m);
  };

  return (
    <div ref={rootRef} className="relative w-full">
      {/* Dark slate trigger matching SIM Next */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full h-[26px] flex items-center bg-[#53606c] hover:bg-[#495661] border border-[#3d464f] rounded-[2px] text-white font-mono text-[10.5px] overflow-hidden cursor-pointer"
      >
        <span className="flex-1 text-left px-2 tabular-nums flex items-center gap-1.5 min-w-0">
          <span className="truncate">{displayLabel}</span>
          {loadingDays && (
            <Loader2
              className="w-3 h-3 shrink-0 animate-spin text-[#4ade80]"
              aria-label="Buscando dias gravados no HD"
            />
          )}
        </span>
        <span className="h-full w-[22px] bg-[#e5e7eb] text-[#1f2937] flex items-center justify-center border-l border-[#3d464f] shrink-0">
          <ChevronDown className="w-3.5 h-3.5" />
        </span>
      </button>

      {open && (
        <div
          ref={popoverRef}
          style={popoverStyle}
          className="bg-[#7c8894] border border-[#eef0f2] shadow-2xl p-1.5 text-[#111827] rounded-[2px]"
        >
          {/* Inner calendar frame matching SIM Next image_58b5d887.png */}
          <div className="border border-white/75 bg-[#87939f] p-1.5">
            <div className="flex items-center justify-between mb-2 px-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="p-0.5 text-[#1f2937] hover:bg-white/20 rounded cursor-pointer"
                title="Mês anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-[11.5px] font-bold text-[#111827]">
                {MONTH_NAMES[viewMonth - 1]} de {viewYear}
              </span>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="p-0.5 text-[#1f2937] hover:bg-white/20 rounded cursor-pointer"
                title="Próximo mês"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Weekday header */}
            <div className="grid grid-cols-7 gap-0 mb-1 text-center text-[10.5px] font-bold text-[#111827]">
              {WEEKDAYS.map((wd, i) => (
                <div key={i} className="py-0.5">
                  {wd}
                </div>
              ))}
            </div>

            {/* Days grid — real HDD recorded days glow solid green */}
            <div className="relative">
              <div className={`grid grid-cols-7 gap-[1px] transition-opacity duration-200 ${loadingDays ? 'opacity-60' : 'opacity-100'}`}>
                {calendarCells.map((cell) => {
                  const hasRec = recordedDays.has(cell.iso);
                  const isSelected = cell.iso === selectedIso;
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => {
                        onChange(buildValue(cell.year, cell.month, cell.day, parsed.hour, parsed.minute, parsed.second));
                        setOpen(false);
                      }}
                      title={hasRec ? `${cell.iso} · Gravação encontrada no HD` : `${cell.iso} · Sem gravação confirmada`}
                      className={`h-[22px] text-[10.5px] font-semibold flex items-center justify-center cursor-pointer transition-colors ${
                        hasRec
                          ? 'bg-[#00b848] hover:bg-[#00a03f] text-[#052e16]'
                          : cell.inCurrentMonth
                          ? 'bg-transparent hover:bg-white/20 text-[#111827]'
                          : 'bg-transparent hover:bg-white/10 text-[#4b5563]/80'
                      } ${!cell.inCurrentMonth && hasRec ? 'opacity-70' : ''} ${
                        isSelected ? 'ring-2 ring-inset ring-[#22d3ee] font-bold' : ''
                      }`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
              {loadingDays && (
                <div className="mt-1 h-[3px] w-full bg-[#1f2937]/30 overflow-hidden rounded-full" aria-hidden="true">
                  <div className="h-full w-1/3 bg-[#4ade80] rounded-full mvideo-scan-bar" />
                </div>
              )}
            </div>
          </div>

          {/* Separate easy-adjust Hora / Minuto / Segundo controls */}
          <div className="mt-2 bg-[#4a5560] border border-[#323a42] rounded-[2px] p-1.5 text-white">
            <div className="grid grid-cols-3 gap-1.5 text-center">
              {(
                [
                  { label: 'Hora', val: parsed.hour, max: 23, key: 'h' as const },
                  { label: 'Min', val: parsed.minute, max: 59, key: 'm' as const },
                  { label: 'Seg', val: parsed.second, max: 59, key: 's' as const },
                ]
              ).map(({ label, val, max, key }) => {
                const applyPart = (nextRaw: number) => {
                  const wrapped = ((nextRaw % (max + 1)) + (max + 1)) % (max + 1);
                  const h = key === 'h' ? wrapped : parsed.hour;
                  const m = key === 'm' ? wrapped : parsed.minute;
                  const s = key === 's' ? wrapped : parsed.second;
                  onChange(buildValue(parsed.year, parsed.month, parsed.day, h, m, s));
                };
                return (
                  <div key={key} className="flex flex-col items-center gap-0.5">
                    <span className="text-[9px] uppercase tracking-wider text-white/75 font-semibold">{label}</span>
                    <button
                      type="button"
                      onClick={() => applyPart(val + 1)}
                      className="w-full h-[16px] bg-[#e5e7eb] hover:bg-white text-[#1f2937] rounded-t-[2px] flex items-center justify-center cursor-pointer"
                      title={`+1 ${label.toLowerCase()}`}
                    >
                      <ChevronUp className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={max}
                      value={pad2(val)}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        const raw = parseInt(e.target.value, 10);
                        if (Number.isNaN(raw)) return;
                        const clamped = Math.max(0, Math.min(max, raw));
                        const h = key === 'h' ? clamped : parsed.hour;
                        const m = key === 'm' ? clamped : parsed.minute;
                        const s = key === 's' ? clamped : parsed.second;
                        onChange(buildValue(parsed.year, parsed.month, parsed.day, h, m, s));
                      }}
                      onWheel={(e) => {
                        e.preventDefault();
                        applyPart(val + (e.deltaY < 0 ? 1 : -1));
                      }}
                      aria-label={label}
                      className="w-full h-[24px] bg-[#2f3740] text-white font-mono text-[12px] font-bold text-center border-x border-[#22282e] focus:outline-none focus:bg-[#1f262d] tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <button
                      type="button"
                      onClick={() => applyPart(val - 1)}
                      className="w-full h-[16px] bg-[#e5e7eb] hover:bg-white text-[#1f2937] rounded-b-[2px] flex items-center justify-center cursor-pointer"
                      title={`-1 ${label.toLowerCase()}`}
                    >
                      <ChevronDown className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1.5">
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => onChange(buildValue(parsed.year, parsed.month, parsed.day, 0, 0, 0))}
                  className="h-[20px] px-1.5 bg-[#37414b] hover:bg-[#495663] rounded-[2px] text-[9.5px] font-mono cursor-pointer"
                  title="Definir 00:00:00"
                >
                  00:00
                </button>
                <button
                  type="button"
                  onClick={() => onChange(buildValue(parsed.year, parsed.month, parsed.day, 23, 59, 59))}
                  className="h-[20px] px-1.5 bg-[#37414b] hover:bg-[#495663] rounded-[2px] text-[9.5px] font-mono cursor-pointer"
                  title="Definir 23:59:59"
                >
                  23:59
                </button>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-[20px] px-3 bg-[#009944] hover:bg-[#00b04e] text-white rounded-[2px] text-[10px] font-bold cursor-pointer"
              >
                OK
              </button>
            </div>
          </div>

          {/* Honest HDD status line */}
          {(loadingDays || statusNotice) && (
            <div
              className={`mt-1.5 rounded-[2px] overflow-hidden ${
                loadingDays
                  ? 'bg-[#0d351d] border border-[#22c55e]/75 text-[#ecfdf5] shadow-inner'
                  : 'text-white/95 bg-black/40 border border-white/10'
              }`}
              role="status"
              aria-live="polite"
            >
              {loadingDays ? (
                <>
                  <div className="px-2 py-1.5 flex items-center gap-2">
                    <div className="relative flex items-center justify-center w-6 h-6 rounded-full bg-[#166534]/80 border border-[#4ade80]/50 shrink-0">
                      <Loader2 className="w-4 h-4 animate-spin text-[#4ade80]" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[10.5px] font-bold text-white leading-tight flex items-center gap-1">
                        <span>Carregando gravações...</span>
                        <span className="inline-flex gap-[2px] items-center ml-0.5" aria-hidden="true">
                          <span className="w-1 h-1 rounded-full bg-[#4ade80] animate-bounce [animation-delay:0ms]" />
                          <span className="w-1 h-1 rounded-full bg-[#4ade80] animate-bounce [animation-delay:150ms]" />
                          <span className="w-1 h-1 rounded-full bg-[#4ade80] animate-bounce [animation-delay:300ms]" />
                        </span>
                      </div>
                      <div className="text-[9px] text-[#bbf7d0] leading-tight flex items-center gap-1 mt-0.5">
                        <HardDrive className="w-2.5 h-2.5 shrink-0 text-[#86efac]" />
                        <span>Procurando dias gravados no HD do DVR</span>
                      </div>
                    </div>
                  </div>
                  <div className="h-[2.5px] w-full bg-[#052e16] overflow-hidden">
                    <div className="h-full w-1/3 bg-[#4ade80] mvideo-scan-bar" />
                  </div>
                </>
              ) : (
                <div className="text-[9.5px] leading-tight px-2 py-1.5">{statusNotice}</div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
