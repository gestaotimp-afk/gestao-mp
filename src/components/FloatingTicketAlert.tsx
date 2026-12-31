import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ExternalLink,
  MapPin,
  Minus,
  PictureInPicture2,
  Plus,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TicketUrgency, TiTicket } from '../services/tiTicketsService';
import {
  buildMultiUrgencyConicGradient,
  buildMultiUrgencyLinearGradient,
  getDistinctActiveUrgencies,
  getSortedOpenTickets,
  URGENCY_META,
} from '../utils/floatingAlertLogic';

interface FloatingTicketAlertProps {
  tickets: TiTicket[];
  onOpenTicket: (ticket: TiTicket) => void;
}

type CornerPreset = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

interface FloatPos {
  mode: 'preset' | 'custom';
  preset: CornerPreset;
  x: number;
  y: number;
}

const POS_STORAGE_KEY = 'mp_ti_float_pos_v2';
const ORB_SIZE_STORAGE_KEY = 'mp_ti_float_orb_px_v1';
const SOUND_STORAGE_KEY = 'mp_ti_float_sound_v1';

const MIN_ORB_PX = 20;
const MAX_ORB_PX = 280;
const DEFAULT_ORB_PX = 54;

function formatUnitShort(unit: TiTicket['unit']): string {
  if (unit === 'JAG') return 'Fazenda de Jaguaruana';
  if (unit === 'LIM') return 'Fazenda de Limoeiro';
  return 'Jaguaruana e Limoeiro';
}

function playAlertChime(urgency: TicketUrgency): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freq = urgency === 'critica' ? 880 : urgency === 'alta' ? 740 : 620;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.34);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 450);
  } catch {
    // Ignore audio restrictions before user gesture
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clampOrbPx(px: number): number {
  return Math.max(MIN_ORB_PX, Math.min(MAX_ORB_PX, Math.round(px)));
}

function loadInitialPos(): FloatPos {
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FloatPos>;
      if (
        parsed.mode === 'custom' &&
        typeof parsed.x === 'number' &&
        typeof parsed.y === 'number'
      ) {
        return {
          mode: 'custom',
          preset: 'bottom-right',
          x: parsed.x,
          y: parsed.y,
        };
      }
      if (
        parsed.preset === 'top-left' ||
        parsed.preset === 'top-right' ||
        parsed.preset === 'bottom-left' ||
        parsed.preset === 'bottom-right'
      ) {
        return { mode: 'preset', preset: parsed.preset, x: 18, y: 18 };
      }
    }
  } catch {
    // Ignore storage issues
  }
  return { mode: 'preset', preset: 'bottom-right', x: 18, y: 18 };
}

function loadInitialOrbSize(): number {
  try {
    const raw = Number(window.localStorage.getItem(ORB_SIZE_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_ORB_PX && raw <= MAX_ORB_PX) {
      return clampOrbPx(raw);
    }
  } catch {
    // Ignore
  }
  return DEFAULT_ORB_PX;
}

function loadInitialSound(): boolean {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function FloatingTicketAlert({
  tickets,
  onOpenTicket,
}: FloatingTicketAlertProps) {
  const [pos, setPos] = useState<FloatPos>(loadInitialPos);
  const [orbSize, setOrbSize] = useState<number>(loadInitialOrbSize);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(loadInitialSound);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pipActive, setPipActive] = useState(false);

  const orbWrapperRef = useRef<HTMLDivElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const dragStateRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  }>({
    dragging: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    moved: false,
  });
  const knownOpenIdsRef = useRef<Set<string> | null>(null);

  const openTickets = useMemo(() => getSortedOpenTickets(tickets), [tickets]);
  const activeUrgencies = useMemo(
    () => getDistinctActiveUrgencies(openTickets),
    [openTickets]
  );
  const isMultiColor = activeUrgencies.length > 1;
  const multiConicBg = useMemo(
    () => buildMultiUrgencyConicGradient(activeUrgencies),
    [activeUrgencies]
  );
  const multiLinearBg = useMemo(
    () => buildMultiUrgencyLinearGradient(activeUrgencies),
    [activeUrgencies]
  );

  // Chime when a brand-new open ticket arrives
  useEffect(() => {
    const currentIds = new Set(openTickets.map((t) => t.id));
    if (knownOpenIdsRef.current === null) {
      knownOpenIdsRef.current = currentIds;
      return;
    }
    const newlyArrived = openTickets.find(
      (t) => !knownOpenIdsRef.current!.has(t.id)
    );
    knownOpenIdsRef.current = currentIds;
    if (newlyArrived && soundEnabled) {
      playAlertChime(newlyArrived.urgency);
    }
  }, [openTickets, soundEnabled]);

  useEffect(() => {
    try {
      window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      // Ignore
    }
  }, [pos]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ORB_SIZE_STORAGE_KEY, String(orbSize));
    } catch {
      // Ignore
    }
  }, [orbSize]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? 'on' : 'off');
    } catch {
      // Ignore
    }
  }, [soundEnabled]);

  // Keep custom coordinates inside viewport
  useEffect(() => {
    if (pos.mode !== 'custom') return;
    const onResize = () => {
      setPos((prev) => {
        if (prev.mode !== 'custom') return prev;
        return {
          ...prev,
          x: Math.max(8, Math.min(prev.x, window.innerWidth - orbSize - 8)),
          y: Math.max(8, Math.min(prev.y, window.innerHeight - orbSize - 8)),
        };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [pos.mode, orbSize]);

  const primaryTicket = openTickets[0] || null;
  const primaryUrgencyInfo = primaryTicket
    ? URGENCY_META[primaryTicket.urgency]
    : null;

  const handleOrbPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !orbWrapperRef.current) return;
    e.preventDefault();
    const rect = orbWrapperRef.current.getBoundingClientRect();
    dragStateRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      moved: false,
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (!dragStateRef.current.dragging) return;
      const dist = Math.hypot(
        moveEvent.clientX - dragStateRef.current.startX,
        moveEvent.clientY - dragStateRef.current.startY
      );
      if (dist > 5) {
        dragStateRef.current.moved = true;
      }
      if (!dragStateRef.current.moved) return;

      const nextX = Math.max(
        8,
        Math.min(
          moveEvent.clientX - dragStateRef.current.offsetX,
          window.innerWidth - orbSize - 8
        )
      );
      const nextY = Math.max(
        8,
        Math.min(
          moveEvent.clientY - dragStateRef.current.offsetY,
          window.innerHeight - orbSize - 8
        )
      );
      setPos({
        mode: 'custom',
        preset: 'bottom-right',
        x: Math.round(nextX),
        y: Math.round(nextY),
      });
    };

    const onUp = () => {
      const wasClick = !dragStateRef.current.moved;
      dragStateRef.current.dragging = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (wasClick) {
        setMenuOpen((prev) => !prev);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const applyPresetCorner = (preset: CornerPreset) => {
    setPos({ mode: 'preset', preset, x: 18, y: 18 });
  };

  const stepOrbSize = (delta: number) => {
    setOrbSize((prev) => clampOrbPx(prev + delta));
  };

  const pipSupported =
    typeof window !== 'undefined' && Boolean(window.documentPictureInPicture);

  // Sync live state into OS-level Document Picture-in-Picture window
  const syncPipDocument = useCallback(() => {
    const pipWin = pipWindowRef.current;
    if (!pipWin || pipWin.closed) return;
    const doc = pipWin.document;
    const root = doc.getElementById('mp-pip-root');
    if (!root) return;

    if (openTickets.length === 0 || !primaryUrgencyInfo) {
      root.className = 'pip-card pip-neutral';
      root.innerHTML = `
        <div class="pip-top">
          <span class="pip-status"><span class="pip-dot neutral-dot"></span>Chamados TI · Neutro</span>
        </div>
        <div class="pip-empty">0 chamados abertos no momento</div>
      `;
    } else if (isMultiColor) {
      const dotsHtml = activeUrgencies
        .map(
          (u) =>
            `<span class="pip-dot" style="background:${URGENCY_META[u].pipDot}" title="${escapeHtml(URGENCY_META[u].colorWord)}"></span>`
        )
        .join('');
      const rowsHtml = openTickets
        .slice(0, 4)
        .map(
          (t) => `
            <button type="button" data-ticket-id="${escapeHtml(t.id)}" class="pip-row-btn">
              <span class="pip-dot" style="background:${URGENCY_META[t.urgency].pipDot}"></span>
              <span class="pip-row-text"><strong>${escapeHtml(t.requesterName || 'Colaborador')}</strong> · ${escapeHtml(formatUnitShort(t.unit))} — ${escapeHtml(t.sector)}</span>
            </button>
          `
        )
        .join('');
      root.className = 'pip-card pip-flash-multi';
      root.innerHTML = `
        <div class="pip-bar" style="background:${multiLinearBg}"></div>
        <div class="pip-top">
          <span class="pip-status">
            ${dotsHtml}
            ${openTickets.length} chamados abertos (${activeUrgencies.map((u) => escapeHtml(URGENCY_META[u].colorWord)).join(' + ')})
          </span>
        </div>
        <div class="pip-rows">${rowsHtml}</div>
      `;
    } else {
      const t = openTickets[0];
      const whereText = `${formatUnitShort(t.unit)} — ${t.sector}`;
      root.className = `pip-card pip-flash-${t.urgency}`;
      root.innerHTML = `
        <div class="pip-top">
          <span class="pip-status">
            <span class="pip-dot" style="background:${primaryUrgencyInfo.pipDot}"></span>
            ${escapeHtml(primaryUrgencyInfo.label)} (${escapeHtml(primaryUrgencyInfo.colorWord)}) · ${openTickets.length} aberto${openTickets.length > 1 ? 's' : ''}
          </span>
        </div>
        <div class="pip-title">${escapeHtml(t.ticketCode)} · ${escapeHtml(t.title)}</div>
        <div class="pip-meta"><strong>Quem abriu:</strong> ${escapeHtml(t.requesterName || 'Colaborador')}</div>
        <div class="pip-meta"><strong>Onde:</strong> ${escapeHtml(whereText)}</div>
        <div class="pip-actions">
          <button type="button" data-ticket-id="${escapeHtml(t.id)}" class="pip-open-btn">Abrir chamado no painel</button>
        </div>
      `;
    }

    root.querySelectorAll<HTMLButtonElement>('[data-ticket-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.getAttribute('data-ticket-id');
        const target = openTickets.find((item) => item.id === tid) || openTickets[0];
        if (target) {
          window.focus();
          onOpenTicket(target);
        }
      });
    });
  }, [
    openTickets,
    primaryUrgencyInfo,
    isMultiColor,
    activeUrgencies,
    multiLinearBg,
    onOpenTicket,
  ]);

  useEffect(() => {
    syncPipDocument();
  }, [syncPipDocument]);

  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
    };
  }, []);

  const togglePictureInPicture = async () => {
    if (!window.documentPictureInPicture) return;
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 350,
        height: 225,
      });
      pipWindowRef.current = pipWin;
      setPipActive(true);

      const doc = pipWin.document;
      doc.title = 'Alerta de Chamados · Meri Pobo TI';
      const style = doc.createElement('style');
      style.textContent = `
        * { box-sizing: border-box; margin: 0; padding: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; }
        body { background: #090E1A; color: #f8fafc; height: 100vh; display: flex; padding: 8px; overflow: hidden; }
        .pip-card { position: relative; flex: 1; border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 6px; border: 2px solid #334155; overflow: hidden; }
        .pip-bar { position: absolute; top: 0; left: 0; right: 0; height: 6px; }
        .pip-neutral { background: #0D1424; border-color: #334155; color: #cbd5e1; }
        .pip-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 2px; }
        .pip-status { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: 12px; }
        .pip-dot { width: 9px; height: 9px; border-radius: 999px; display: inline-block; flex-shrink: 0; }
        .neutral-dot { background: #64748b; }
        .pip-title { font-weight: 800; font-size: 14px; color: #ffffff; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pip-meta { font-size: 12px; color: #f1f5f9; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pip-empty { font-size: 13px; color: #94a3b8; margin: auto 0; }
        .pip-rows { display: flex; flex-direction: column; gap: 4px; overflow-y: auto; }
        .pip-row-btn { display: flex; align-items: center; gap: 7px; width: 100%; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(148,163,184,0.25); background: rgba(15,23,42,0.85); color: #f8fafc; font-size: 11px; text-align: left; cursor: pointer; }
        .pip-row-btn:hover { background: rgba(30,41,59,0.95); }
        .pip-row-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pip-actions { padding-top: 2px; }
        .pip-open-btn { width: 100%; padding: 7px 10px; border-radius: 8px; border: none; background: rgba(9,14,26,0.85); color: #fde68a; font-weight: 700; font-size: 12px; cursor: pointer; }
        .pip-open-btn:hover { background: rgba(9,14,26,0.96); }
        @keyframes pipCrit { 0%,100% { background:#6e102c; border-color:#fb7185; } 50% { background:#be123c; border-color:#fecdd3; } }
        @keyframes pipAlta { 0%,100% { background:#69240f; border-color:#fb923c; } 50% { background:#c2410c; border-color:#fed7aa; } }
        @keyframes pipMedia { 0%,100% { background:#63370f; border-color:#fbbf24; } 50% { background:#b45309; border-color:#fef08a; } }
        @keyframes pipBaixa { 0%,100% { background:#064e3b; border-color:#34d399; } 50% { background:#047857; border-color:#a7f3d0; } }
        @keyframes pipMulti { 0%,100% { background:#0d1424; border-color:#fb7185; } 50% { background:#111827; border-color:#34d399; } }
        .pip-flash-critica { animation: pipCrit 0.85s ease-in-out infinite; }
        .pip-flash-alta { animation: pipAlta 1.05s ease-in-out infinite; }
        .pip-flash-media { animation: pipMedia 1.25s ease-in-out infinite; }
        .pip-flash-baixa { animation: pipBaixa 1.45s ease-in-out infinite; }
        .pip-flash-multi { animation: pipMulti 0.95s ease-in-out infinite; }
      `;
      doc.head.appendChild(style);

      const root = doc.createElement('div');
      root.id = 'mp-pip-root';
      doc.body.appendChild(root);

      pipWin.addEventListener('pagehide', () => {
        pipWindowRef.current = null;
        setPipActive(false);
      });

      syncPipDocument();
    } catch {
      setPipActive(false);
    }
  };

  // Compute orb screen position
  const orbStyle =
    pos.mode === 'custom'
      ? { left: `${pos.x}px`, top: `${pos.y}px` }
      : pos.preset === 'top-left'
        ? { left: '18px', top: '68px' }
        : pos.preset === 'top-right'
          ? { right: '18px', top: '68px' }
          : pos.preset === 'bottom-left'
            ? { left: '18px', bottom: '18px' }
            : { right: '18px', bottom: '18px' };

  const isRightSide =
    pos.mode === 'custom'
      ? typeof window !== 'undefined' && pos.x > window.innerWidth / 2
      : pos.preset === 'top-right' || pos.preset === 'bottom-right';

  const isBottomSide =
    pos.mode === 'custom'
      ? typeof window !== 'undefined' && pos.y > window.innerHeight / 2
      : pos.preset === 'bottom-left' || pos.preset === 'bottom-right';

  const countFontPx = Math.max(11, Math.round(orbSize * 0.38));

  const orbVisualClass =
    openTickets.length === 0
      ? 'bg-[#0D1424]/95 border-slate-500/80 hover:border-slate-300 text-slate-300 shadow-2xl'
      : isMultiColor
        ? 'animate-urgency-multi border-white/80 text-white'
        : primaryUrgencyInfo
          ? `${primaryUrgencyInfo.flashClass} text-white`
          : 'bg-[#0D1424]/95 border-slate-500/80 text-slate-300';

  const activeColorsSummary = activeUrgencies
    .map((u) => URGENCY_META[u].colorWord)
    .join(' + ');

  return (
    <aside
      ref={orbWrapperRef}
      style={orbStyle}
      aria-label="Bolinha flutuante de chamados TI"
      className="fixed z-[95] select-none"
    >
      {/* Expanded Menu Card opened when clicking the orb */}
      {menuOpen && (
        <div
          style={{
            ...(isBottomSide
              ? { bottom: `${orbSize + 12}px` }
              : { top: `${orbSize + 12}px` }),
            ...(isRightSide ? { right: '0px' } : { left: '0px' }),
          }}
          className="absolute w-[340px] max-w-[calc(100vw-24px)]"
        >
          <div
            className={`rounded-2xl border-2 backdrop-blur-md shadow-2xl overflow-hidden ${
              openTickets.length === 0
                ? 'bg-[#0D1424]/95 border-slate-700 text-slate-200'
                : isMultiColor
                  ? 'bg-[#0D1424]/95 border-white/40 text-white'
                  : primaryUrgencyInfo
                    ? `${primaryUrgencyInfo.flashClass} text-white`
                    : 'bg-[#0D1424]/95 border-slate-700 text-slate-200'
            }`}
          >
            {isMultiColor && (
              <div
                aria-hidden="true"
                style={{ background: multiLinearBg }}
                className="h-1.5 w-full"
              />
            )}

            {/* Header */}
            <div
              className={`flex items-center justify-between gap-2 px-3.5 py-2.5 border-b ${
                openTickets.length > 0 ? 'border-white/15' : 'border-slate-800'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                  {activeUrgencies.length > 0 ? (
                    activeUrgencies.map((u) => (
                      <span
                        key={u}
                        className={`w-2.5 h-2.5 rounded-full ${URGENCY_META[u].dotClass}`}
                      />
                    ))
                  ) : (
                    <span className="w-2.5 h-2.5 rounded-full bg-slate-500" />
                  )}
                </div>
                <span className="text-xs font-bold tracking-tight truncate">
                  {openTickets.length === 0
                    ? 'Chamados TI · Neutro'
                    : isMultiColor
                      ? `${openTickets.length} em aberto (${activeColorsSummary})`
                      : primaryUrgencyInfo
                        ? `${primaryUrgencyInfo.label} (${primaryUrgencyInfo.colorWord})`
                        : `${openTickets.length} em aberto`}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setSoundEnabled((prev) => !prev)}
                  title={soundEnabled ? 'Silenciar alerta sonoro' : 'Ativar alerta sonoro'}
                  className="p-1 rounded-md hover:bg-white/10 text-slate-200 cursor-pointer"
                  aria-label={soundEnabled ? 'Silenciar som' : 'Ativar som'}
                >
                  {soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 opacity-60" />
                  )}
                </button>

                {pipSupported && (
                  <button
                    type="button"
                    onClick={() => void togglePictureInPicture()}
                    title={
                      pipActive
                        ? 'Fechar janela acima de todos os programas'
                        : 'Destacar por cima de todos os programas (Windows)'
                    }
                    className={`p-1 rounded-md hover:bg-white/10 cursor-pointer ${
                      pipActive ? 'bg-amber-400 text-slate-950' : 'text-amber-300'
                    }`}
                    aria-label="Destacar acima de todas as janelas"
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  title="Recolher para bolinha"
                  className="p-1 rounded-md hover:bg-white/10 text-slate-200 cursor-pointer"
                  aria-label="Recolher menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Ticket Alert Details (lists all open tickets cleanly) */}
            {openTickets.length === 0 ? (
              <div className="px-3.5 py-3 border-b border-slate-800">
                <p className="text-xs text-slate-300">
                  0 chamados abertos no momento. A bolinha permanece neutra até surgir um chamado.
                </p>
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto divide-y divide-white/10 border-b border-white/15">
                {openTickets.map((ticket) => {
                  const meta = URGENCY_META[ticket.urgency];
                  return (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => {
                        onOpenTicket(ticket);
                        setMenuOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 space-y-1 hover:bg-white/10 transition-colors group cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tabular-nums opacity-95">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} />
                          <span>
                            {ticket.ticketCode} · {meta.colorWord}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200 group-hover:text-white">
                          <span>Abrir</span>
                          <ExternalLink className="w-3 h-3" />
                        </span>
                      </div>

                      <p className="text-xs font-bold text-white leading-snug line-clamp-1">
                        {ticket.title}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-white/90">
                        <span className="inline-flex items-center gap-1 truncate">
                          <User className="w-3 h-3 shrink-0 opacity-85" />
                          <span>{ticket.requesterName || 'Colaborador'}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 shrink-0 opacity-85" />
                          <span>
                            {formatUnitShort(ticket.unit)} — {ticket.sector}
                          </span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Orb Size & Screen Position Controls */}
            <div className="px-3.5 py-2.5 bg-[#090E1A]/90 space-y-2.5 text-slate-200">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-300">
                    Tamanho da bolinha
                  </span>
                  <span className="tabular-nums text-amber-300 font-bold">
                    {orbSize}px
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stepOrbSize(-10)}
                    disabled={orbSize <= MIN_ORB_PX}
                    title="Diminuir bolinha"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
                    aria-label="Diminuir bolinha"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>

                  <input
                    type="range"
                    min={MIN_ORB_PX}
                    max={MAX_ORB_PX}
                    step={2}
                    value={orbSize}
                    onChange={(e) => setOrbSize(clampOrbPx(Number(e.target.value)))}
                    aria-label="Ajustar tamanho da bolinha"
                    className="flex-1 accent-amber-400 cursor-pointer"
                  />

                  <button
                    type="button"
                    onClick={() => stepOrbSize(10)}
                    disabled={orbSize >= MAX_ORB_PX}
                    title="Aumentar bolinha"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white cursor-pointer"
                    aria-label="Aumentar bolinha"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-400">
                  Canto da tela (ou arraste a bolinha):
                </p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {(
                    [
                      ['top-left', 'Superior Esquerdo'],
                      ['top-right', 'Superior Direito'],
                      ['bottom-left', 'Inferior Esquerdo'],
                      ['bottom-right', 'Inferior Direito'],
                    ] as Array<[CornerPreset, string]>
                  ).map(([presetKey, label]) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => applyPresetCorner(presetKey)}
                      className={`px-2 py-1 rounded-md border text-left cursor-pointer ${
                        pos.mode === 'preset' && pos.preset === presetKey
                          ? 'bg-amber-400 text-slate-950 border-amber-300 font-semibold'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Orb ("bolinha") + quick hover - / + resize controls */}
      <div className="relative group inline-flex items-center justify-center">
        <button
          type="button"
          onPointerDown={handleOrbPointerDown}
          style={{
            width: `${orbSize}px`,
            height: `${orbSize}px`,
            ...(isMultiColor ? { background: multiConicBg } : {}),
          }}
          title={
            openTickets.length > 0
              ? `${openTickets.length} chamado(s) em aberto (${activeColorsSummary}). Clique para abrir ou arraste para mover.`
              : 'Chamados TI (Neutro). Clique para configurar ou arraste para mover.'
          }
          aria-label={
            openTickets.length > 0
              ? `${openTickets.length} chamados em aberto (${activeColorsSummary})`
              : 'Monitor de chamados TI neutro'
          }
          className={`relative rounded-full border-2 flex items-center justify-center transition-transform active:scale-95 cursor-grab active:cursor-grabbing overflow-hidden ${orbVisualClass}`}
        >
          {isMultiColor && (
            <span
              aria-hidden="true"
              style={{
                background:
                  'radial-gradient(circle, rgba(9,14,26,0.72) 0%, rgba(9,14,26,0.38) 48%, transparent 66%)',
              }}
              className="pointer-events-none absolute inset-0"
            />
          )}

          {openTickets.length > 0 && (
            <span
              style={{ fontSize: `${countFontPx}px` }}
              className="relative z-10 font-extrabold tabular-nums leading-none [text-shadow:0_1px_4px_rgba(0,0,0,0.95)]"
            >
              {openTickets.length}
            </span>
          )}
        </button>

        {/* Quick - / + resize handles revealed on hover */}
        <div
          className={`absolute flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${
            isBottomSide ? '-top-6' : '-bottom-6'
          } ${isRightSide ? 'right-0' : 'left-0'}`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepOrbSize(-10);
            }}
            disabled={orbSize <= MIN_ORB_PX}
            title="Diminuir bolinha"
            aria-label="Diminuir bolinha"
            className="w-5 h-5 rounded-full bg-slate-950/90 hover:bg-slate-800 border border-slate-600 text-white flex items-center justify-center shadow cursor-pointer disabled:opacity-35"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              stepOrbSize(10);
            }}
            disabled={orbSize >= MAX_ORB_PX}
            title="Aumentar bolinha"
            aria-label="Aumentar bolinha"
            className="w-5 h-5 rounded-full bg-slate-950/90 hover:bg-slate-800 border border-slate-600 text-white flex items-center justify-center shadow cursor-pointer disabled:opacity-35"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>
    </aside>
  );
}
