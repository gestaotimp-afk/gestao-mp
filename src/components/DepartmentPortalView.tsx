import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Cctv,
  DoorClosed,
  DoorOpen,
  FileSpreadsheet,
  HardDriveDownload,
  Maximize2,
  Moon,
  OctagonX,
  Pause,
  Play,
  Radar,
  RefreshCw,
  Sun,
  Video,
  Wrench,
} from 'lucide-react';
import type { TiRecord } from '../services/tiRecordsService';
import {
  buildPeriodSummary,
  formatMinutesHHMM,
  OVERTIME_MONTHS,
  type TiOvertimeEntry,
} from '../services/tiOvertimeService';
import {
  readGateConfig,
  readLastKnownGateOpen,
  resolveGateConfigWithRecords,
  saveLastKnownGateOpen,
  triggerGatePulse,
  type GateCommandAction,
  type GateMotionState,
} from '../utils/gateService';
import { GateCameraViewport, type GateCameraStatus } from './GateCameraViewport';
import { isDesktopExeRuntime } from '../utils/runtimeEnv';
import type { AppThemeMode } from '../utils/themePreference';
import { MeriPoboLogo } from './MeriPoboLogo';

interface DepartmentPortalViewProps {
  records: TiRecord[];
  overtimeEntries?: TiOvertimeEntry[];
  plansCount?: number;
  activeLoansCount?: number;
  modulesCount: number;
  themeMode: AppThemeMode;
  onChangeTheme: (mode: AppThemeMode) => void;
  onEnterPlanilha: () => void;
  onEnterOvertime: () => void;
  onEnterPlans: () => void;
  onEnterMVideo: () => void;
  onEnterMScanner: () => void;
  onEnterTools: () => void;
  onEnterGate: () => void;
  onEnterExePackager?: () => void;
}

const PORTAL_GATE_LABEL: Record<GateMotionState, string> = {
  closed: 'Fechado e travado',
  opening: 'Abrindo…',
  open: 'Aberto',
  closing: 'Fechando…',
  stopped: 'Parado',
};

export function DepartmentPortalView({
  records,
  overtimeEntries = [],
  plansCount = 0,
  activeLoansCount = 0,
  modulesCount,
  themeMode,
  onChangeTheme,
  onEnterPlanilha,
  onEnterOvertime,
  onEnterPlans,
  onEnterMVideo,
  onEnterMScanner,
  onEnterTools,
  onEnterGate,
  onEnterExePackager,
}: DepartmentPortalViewProps) {
  const isDesktop = isDesktopExeRuntime();
  const [showEffects, setShowEffects] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setShowEffects(false);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  // Gate config & HD stream directly on the portal
  const gateConfig = useMemo(() => readGateConfig(), []);
  const effectiveGateConfig = useMemo(
    () => resolveGateConfigWithRecords(gateConfig, records),
    [gateConfig, records]
  );
  const [cameraPaused, setCameraPaused] = useState(false);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<GateCameraStatus>({
    cameraTitle: '',
    loading: false,
    hasLiveFrame: false,
    error: '',
    engine: 'idle',
    modeLabel: 'Stream Principal (HD)',
  });

  const [motionState, setMotionState] = useState<GateMotionState>(() =>
    readLastKnownGateOpen() ? 'open' : 'closed'
  );
  const [sendingAction, setSendingAction] = useState<GateCommandAction | null>(null);
  const [gateFeedback, setGateFeedback] = useState<{
    kind: 'idle' | 'sending' | 'success' | 'error';
    tone?: GateCommandAction;
    message: string;
  }>({ kind: 'idle', message: '' });

  const travelTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (travelTimerRef.current !== null) window.clearTimeout(travelTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const clearFeedbackSoon = useCallback((ms: number) => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      setGateFeedback({ kind: 'idle', message: '' });
    }, ms);
  }, []);

  const handlePortalGateAction = async (action: GateCommandAction) => {
    if (sendingAction) return;
    setSendingAction(action);
    setGateFeedback({ kind: 'sending', message: 'Enviando comando…' });

    const res = await triggerGatePulse(effectiveGateConfig);
    setSendingAction(null);

    if (res.ok) {
      if (travelTimerRef.current !== null) window.clearTimeout(travelTimerRef.current);
      const safeMs = Math.max(3, gateConfig.travelDurationSeconds) * 1000;
      if (action === 'open') {
        setMotionState('opening');
        travelTimerRef.current = window.setTimeout(() => {
          setMotionState('open');
          saveLastKnownGateOpen(true);
        }, safeMs);
      } else if (action === 'close') {
        setMotionState('closing');
        travelTimerRef.current = window.setTimeout(() => {
          setMotionState('closed');
          saveLastKnownGateOpen(false);
        }, safeMs);
      } else {
        setMotionState('stopped');
      }
      setGateFeedback({
        kind: 'success',
        tone: action,
        message:
          action === 'open'
            ? 'Pulso enviado: Abrindo portão.'
            : action === 'close'
              ? 'Pulso enviado: Fechando portão.'
              : 'Pulso enviado: Parada acionada.',
      });
      clearFeedbackSoon(3600);
    } else {
      setGateFeedback({
        kind: 'error',
        message: res.error || 'Controlador sem resposta na rede local.',
      });
      clearFeedbackSoon(5000);
    }
  };

  // Regra visual solicitada: Abrindo/Aberto = VERMELHO, Fechando/Fechado = VERDE, Parado = AZUL
  const gateBadgeTone =
    motionState === 'opening' || motionState === 'open'
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35'
      : motionState === 'stopped'
        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35';

  const overtimeByKey: Record<string, TiOvertimeEntry> = {};
  for (const e of overtimeEntries) {
    overtimeByKey[e.id] = e;
  }
  const totalOvertimeMin = buildPeriodSummary(
    OVERTIME_MONTHS,
    overtimeByKey
  ).grandTotals.totalMin;

  return (
    <div className="relative flex-1 lg:h-full min-h-0 flex flex-col max-w-[1680px] w-full mx-auto px-4 sm:px-6 lg:px-7 pt-2.5 pb-2.5 gap-2.5 lg:gap-3 lg:overflow-hidden">
      {/* Background atmospheric glow + subtle scanner dot grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden z-0"
      >
        <div className="hidden dark:block absolute top-10 left-1/2 -translate-x-1/2 w-[520px] h-[220px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(14,165,233,0.16)_0%,rgba(16,185,129,0.08)_45%,transparent_75%)] blur-2xl animate-portal-glow" />
        <div className="absolute inset-0 bg-[radial-gradient(rgba(15,23,42,0.08)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(56,189,248,0.18)_1px,transparent_1px)] bg-[length:28px_28px] animate-portal-scanner-grid" />
      </div>

      {/* Full-Screen Top-to-Bottom Scanner Beam */}
      {showEffects && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden z-20"
        >
          <div className="absolute top-0 left-0 right-0 h-28 bg-gradient-to-b from-transparent via-sky-500/15 to-cyan-300/35 border-b-2 border-cyan-400 dark:border-cyan-300 shadow-[0_6px_32px_3px_rgba(56,189,248,0.45)] dark:shadow-[0_6px_32px_3px_rgba(56,189,248,0.65)] animate-portal-scanner-beam" />
        </div>
      )}

      {/* Main Content: Full-height 3x2 Submenu Grid + Bottom Split (Camera Left + Logo/Info Right) */}
      <section className="relative z-10 flex-1 min-h-0 flex flex-col gap-3 w-full">
        {/* Maximized 3x2 Submenu Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 lg:grid-rows-2 gap-3 lg:gap-3.5 lg:flex-1 min-h-0">
          {/* 1: Planilha */}
          <button
            type="button"
            onClick={onEnterPlanilha}
            className="relative animate-portal-card-1 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-sky-500/60 dark:border-slate-800 dark:hover:border-sky-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                  <FileSpreadsheet className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  {modulesCount} módulos · {records.length} reg.
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-sky-700 dark:text-white dark:group-hover:text-sky-300 transition-colors">
                  Planilha
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Acesso aos módulos de Logins, Drives, Pontos Control iD, Câmeras CFTV, MACs, Impressoras, MikroTik, E-mails e Ramais.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-sky-600 group-hover:text-sky-700 dark:text-sky-400 dark:group-hover:text-sky-300 transition-colors">
              <span>Entrar em Planilha</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* 2: Banco de horas/extras */}
          <button
            type="button"
            onClick={onEnterOvertime}
            className="relative animate-portal-card-2 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-indigo-500/60 dark:border-slate-800 dark:hover:border-indigo-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                  <CalendarClock className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  3 colab. · {formatMinutesHHMM(totalOvertimeMin)}
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-indigo-700 dark:text-white dark:group-hover:text-indigo-300 transition-colors">
                  Banco de horas/extras
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Folhas diárias, resumo geral (Ano 2027 completo), PDFs para assinatura e envio por e-mail para James, Lucas e Hugo.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-indigo-600 group-hover:text-indigo-700 dark:text-indigo-400 dark:group-hover:text-indigo-300 transition-colors">
              <span>Abrir Banco de Horas</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* 3: Manutenções e Reparos */}
          <button
            type="button"
            onClick={onEnterPlans}
            className="relative animate-portal-card-3 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-emerald-500/60 dark:border-slate-800 dark:hover:border-emerald-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <Wrench className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  {plansCount} {plansCount === 1 ? 'registro' : 'registros'}
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-emerald-700 dark:text-white dark:group-hover:text-emerald-300 transition-colors">
                  Manutenções e Reparos
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Ordens de serviço, manutenções preventivas, programação mensal e relatórios em PDF enviados por e-mail.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-emerald-600 group-hover:text-emerald-700 dark:text-emerald-400 dark:group-hover:text-emerald-300 transition-colors">
              <span>Abrir Manutenções</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* 4: MVideo Security */}
          <button
            type="button"
            onClick={onEnterMVideo}
            className="relative animate-portal-card-4 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-amber-500/60 dark:border-slate-800 dark:hover:border-amber-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                  <Cctv className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  CFTV · 13 DVRs
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-amber-700 dark:text-white dark:group-hover:text-amber-300 transition-colors">
                  MVideo Security
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Monitoramento de câmeras e DVRs integrado ao gestor, preservando suas configurações e atualizações individuais.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-amber-600 group-hover:text-amber-700 dark:text-amber-400 dark:group-hover:text-amber-300 transition-colors">
              <span>Entrar em MVideo Security</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* 5: MScanner IP */}
          <button
            type="button"
            onClick={onEnterMScanner}
            className="relative animate-portal-card-5 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-cyan-500/60 dark:border-slate-800 dark:hover:border-cyan-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-600 dark:text-cyan-400 shrink-0">
                  <Radar className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  Rede · IP/MAC
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-cyan-700 dark:text-white dark:group-hover:text-cyan-300 transition-colors">
                  MScanner IP
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Scanner de rede IP com identificação de MAC e fabricante, ping integrado, histórico e acesso web rápido.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-cyan-600 group-hover:text-cyan-700 dark:text-cyan-400 dark:group-hover:text-cyan-300 transition-colors">
              <span>Abrir MScanner IP</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* 6: Central de Controle TI */}
          <button
            type="button"
            onClick={onEnterTools}
            className="relative animate-portal-card-6 group text-left bg-[#F9FAFC] hover:bg-white dark:bg-[#111827] dark:hover:bg-[#162032] border border-slate-200 hover:border-teal-500/60 dark:border-slate-800 dark:hover:border-teal-500/60 shadow-xs dark:shadow-none rounded-2xl p-4 lg:p-5 flex flex-col justify-between gap-3 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 cursor-pointer overflow-hidden min-h-[138px] lg:min-h-0"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="w-11 h-11 lg:w-12 lg:h-12 rounded-xl bg-teal-500/10 border border-teal-500/25 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                  <HardDriveDownload className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400 pt-1 text-right">
                  {activeLoansCount > 0
                    ? `${activeLoansCount} ${activeLoansCount === 1 ? 'empréstimo ativo' : 'empréstimos ativos'}`
                    : 'Backup · Auditoria'}
                </span>
              </div>
              <div className="space-y-1">
                <h2 className="text-base lg:text-lg xl:text-xl font-bold text-slate-900 group-hover:text-teal-700 dark:text-white dark:group-hover:text-teal-300 transition-colors">
                  Central de Controle TI
                </h2>
                <p className="text-xs lg:text-[13px] xl:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                  Backup automático em C:\Backup Gestao Ti com restauração em 1 clique, empréstimos temporários e detector de IPs duplicados.
                </p>
              </div>
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs lg:text-sm font-semibold text-teal-600 group-hover:text-teal-700 dark:text-teal-400 dark:group-hover:text-teal-300 transition-colors">
              <span>Abrir Central de Controle</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>
        </div>

        {/* Bottom Row: Strictly Fixed Grid Tracks (Camera Left + Brand/Logo Right never shift while loading) */}
        <div className="shrink-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-stretch gap-2.5 lg:gap-3.5 w-full lg:h-[300px] xl:h-[350px] 2xl:h-[390px]">
          <div className="relative animate-portal-card-7 w-full min-w-0 lg:h-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs dark:shadow-none grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_228px] xl:grid-cols-[minmax(0,1fr)_240px]">
            {/* Left: Fixed Live HD Video Viewport (exact edge-to-edge 16:9 ratio, zero black sidebars, zero resize jump) */}
            <div className="relative bg-[#050A10] flex flex-col h-[260px] sm:h-[300px] lg:h-full min-w-0 min-h-0 overflow-hidden">
            <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-black/60 border-b border-white/10 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold border ${
                    cameraStatus.hasLiveFrame && !cameraPaused
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-slate-500/20 text-slate-300 border-slate-500/30'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      cameraStatus.hasLiveFrame && !cameraPaused ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
                    }`}
                  />
                  <span>
                    {cameraStatus.hasLiveFrame && !cameraPaused
                      ? 'AO VIVO'
                      : cameraPaused
                        ? 'PAUSADO'
                        : `CANAL ${gateConfig.cameraChannel}`}
                  </span>
                </span>
                <span className="text-xs font-semibold text-white truncate">
                  {cameraStatus.cameraTitle || gateConfig.gateName}
                </span>
              </div>

              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold border shrink-0 ${gateBadgeTone}`}>
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                <span>{PORTAL_GATE_LABEL[motionState]}</span>
              </span>
            </div>

            <div className="relative flex-1 min-w-0 min-h-0 flex items-center justify-center overflow-hidden bg-[#050A10]">
              {!isDesktop ? (
                <div className="flex flex-col items-center justify-center text-center gap-1.5 p-5 text-slate-400">
                  <Video className="w-8 h-8 text-emerald-400" />
                  <div className="text-sm font-semibold text-slate-200">
                    {gateConfig.gateName} · Canal {gateConfig.cameraChannel}
                  </div>
                  <p className="text-xs max-w-sm text-slate-400">
                    O vídeo HD ao vivo do DVR e o acionamento físico funcionam dentro do <strong>MeriPoboTI.exe</strong> na rede local da fazenda.
                  </p>
                </div>
              ) : (
                <>
                  <GateCameraViewport
                    config={effectiveGateConfig}
                    isDesktop={isDesktop}
                    paused={cameraPaused}
                    retryTick={cameraRetryTick}
                    onRetry={() => {
                      setCameraPaused(false);
                      setCameraRetryTick((v) => v + 1);
                    }}
                    onStatusChange={setCameraStatus}
                    compact
                    fitMode="fill"
                  />

                  <div className="absolute bottom-2 right-2 flex items-center gap-1 bg-black/65 backdrop-blur-xs rounded-lg p-1 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setCameraPaused((v) => !v)}
                      className="p-1.5 rounded text-white hover:bg-white/15 cursor-pointer"
                      title={cameraPaused ? 'Retomar vídeo' : 'Pausar vídeo'}
                    >
                      {cameraPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCameraPaused(false);
                        setCameraRetryTick((v) => v + 1);
                      }}
                      className="p-1.5 rounded text-white hover:bg-white/15 cursor-pointer"
                      title="Reconectar câmera"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onEnterGate}
                      className="p-1.5 rounded text-white hover:bg-white/15 cursor-pointer"
                      title="Abrir tela cheia e configurações"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Right: Compact Gate Controls Panel with small round buttons */}
          <div className="p-3 lg:p-3.5 w-full min-w-0 flex flex-col justify-between gap-2.5 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-[#F9FAFC] dark:bg-[#0E1624] min-h-0 overflow-hidden">
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                {motionState === 'open' || motionState === 'opening' ? (
                  <DoorOpen className="w-4 h-4" />
                ) : (
                  <DoorClosed className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm lg:text-base font-bold text-slate-900 dark:text-white truncate">
                  {gateConfig.gateName}
                </h2>
                <p
                  className="text-[11px] text-slate-500 dark:text-slate-400 truncate"
                  title={cameraStatus.fallbackReason || undefined}
                >
                  {cameraStatus.engine !== 'idle'
                    ? cameraStatus.modeLabel
                    : `Câmera Intelbras · Canal ${gateConfig.cameraChannel}`}
                  {cameraStatus.engine !== 'go2rtc_webrtc' &&
                  cameraStatus.engine !== 'go2rtc' &&
                  cameraStatus.engine !== 'go2rtc_mp4' &&
                  cameraStatus.fallbackReason
                    ? ` · ${cameraStatus.fallbackReason}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="space-y-2.5 shrink-0">
              <div className="flex items-center justify-around gap-2 py-1">
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    disabled={sendingAction !== null}
                    onClick={() => void handlePortalGateAction('open')}
                    title="Abrir portão"
                    aria-label="Abrir portão"
                    className="w-11 h-11 rounded-full bg-gradient-to-b from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 disabled:opacity-60 text-white shadow-xs flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  >
                    {sendingAction === 'open' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <DoorOpen className="w-5 h-5" />
                    )}
                  </button>
                  <span className="text-[10px] font-bold tracking-wide text-slate-600 dark:text-slate-300">
                    ABRIR
                  </span>
                </div>

                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    disabled={sendingAction !== null}
                    onClick={() => void handlePortalGateAction('stop')}
                    title="Parar portão"
                    aria-label="Parar portão"
                    className="w-11 h-11 rounded-full bg-gradient-to-b from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 disabled:opacity-60 text-white shadow-xs flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  >
                    {sendingAction === 'stop' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <OctagonX className="w-5 h-5" />
                    )}
                  </button>
                  <span className="text-[10px] font-bold tracking-wide text-slate-600 dark:text-slate-300">
                    PARAR
                  </span>
                </div>

                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    disabled={sendingAction !== null}
                    onClick={() => void handlePortalGateAction('close')}
                    title="Fechar portão"
                    aria-label="Fechar portão"
                    className="w-11 h-11 rounded-full bg-gradient-to-b from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 disabled:opacity-60 text-white shadow-xs flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  >
                    {sendingAction === 'close' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <DoorClosed className="w-5 h-5" />
                    )}
                  </button>
                  <span className="text-[10px] font-bold tracking-wide text-slate-600 dark:text-slate-300">
                    FECHAR
                  </span>
                </div>
              </div>

              {gateFeedback.kind !== 'idle' && (
                <div
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold text-center ${
                    gateFeedback.kind === 'error' ||
                    (gateFeedback.kind === 'success' && gateFeedback.tone === 'open')
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-200'
                      : gateFeedback.kind === 'success' && gateFeedback.tone === 'close'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
                        : 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-200'
                  }`}
                >
                  {gateFeedback.message}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onEnterGate}
              className="w-full py-2 px-3 rounded-xl bg-white hover:bg-slate-50 dark:bg-[#111827] dark:hover:bg-[#182235] border border-slate-300 dark:border-slate-700 flex items-center justify-between text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer shrink-0"
            >
              <span>Tela cheia e config.</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>
          </div>

          {/* Right: Clean Brand, Locations, .EXE Generator & Theme Block */}
          <div className="flex-1 min-w-0 bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 lg:p-6 shadow-xs dark:shadow-none flex flex-col items-center justify-center text-center gap-4 overflow-hidden">
            <div className="relative animate-portal-logo-scanner shrink-0">
              <MeriPoboLogo className="w-20 h-20 lg:w-24 lg:h-24 xl:w-28 xl:h-28" />
            </div>

            <div className="space-y-1.5 min-w-0 max-w-md animate-portal-title">
              <h1 className="text-lg lg:text-xl xl:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                Administração de TI
              </h1>
              <p className="text-xs lg:text-sm text-slate-600 dark:text-slate-400">
                Sistema Criado por James Oliveira
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                <span>Jaguaruana (JAG)</span>
                <span aria-hidden="true">·</span>
                <span>Limoeiro do Norte (LIM)</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1 animate-portal-theme-toggle">
              {onEnterExePackager && (
                <button
                  type="button"
                  onClick={onEnterExePackager}
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-200 dark:text-sky-300 dark:bg-sky-950/50 dark:hover:bg-sky-900/60 dark:border-sky-800/80 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Gerador .EXE
                </button>
              )}
              <div
                role="group"
                aria-label="Cor do tema dos menus"
                className="relative inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#E4E9F0] dark:bg-[#0B1220] border border-slate-300/80 dark:border-slate-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => onChangeTheme('dark')}
                  aria-pressed={themeMode === 'dark'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    themeMode === 'dark'
                      ? 'bg-[#1E293B] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>Escuro</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTheme('clean')}
                  aria-pressed={themeMode === 'clean'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    themeMode === 'clean'
                      ? 'bg-[#FAFBFD] text-slate-900 shadow-xs border border-slate-200/80'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>Clean</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
