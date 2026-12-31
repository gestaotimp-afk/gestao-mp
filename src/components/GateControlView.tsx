import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Delete,
  DoorClosed,
  DoorOpen,
  Eye,
  EyeOff,
  Lock,
  Maximize2,
  Minimize2,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  buildMaskedCameraUrl,
  buildMaskedGateCommandUrl,
  checkGateStatus,
  DEFAULT_GATE_CONFIG,
  readGateConfig,
  readLastKnownGateOpen,
  resolveGateConfigWithRecords,
  sanitizeHost,
  sanitizePin,
  saveGateConfig,
  saveLastKnownGateOpen,
  triggerGatePulse,
  type GateCommandAction,
  type GateConfig,
  type GateMotionState,
  type GateSystemStatus,
} from '../utils/gateService';
import { GateCameraViewport, type GateCameraStatus } from './GateCameraViewport';
import type { TiRecord } from '../services/tiRecordsService';
import { isDesktopExeRuntime } from '../utils/runtimeEnv';

interface GateControlViewProps {
  records?: TiRecord[];
}

interface FeedbackState {
  kind: 'idle' | 'sending' | 'success' | 'error';
  tone?: GateCommandAction;
  message: string;
}

const MOTION_LABEL: Record<GateMotionState, string> = {
  closed: 'Fechado e travado',
  opening: 'Abrindo…',
  open: 'Aberto',
  closing: 'Fechando…',
  stopped: 'Parado',
};

export function GateControlView({ records = [] }: GateControlViewProps) {
  const isDesktop = isDesktopExeRuntime();
  const [config, setConfig] = useState<GateConfig>(readGateConfig);
  const effectiveConfig = useMemo(
    () => resolveGateConfigWithRecords(config, records),
    [config, records]
  );
  const [motionState, setMotionState] = useState<GateMotionState>(() =>
    readLastKnownGateOpen() ? 'open' : 'closed'
  );
  const [openProgress, setOpenProgress] = useState<number>(() =>
    readLastKnownGateOpen() ? 1 : 0
  );
  const [systemStatus, setSystemStatus] = useState<GateSystemStatus>(() =>
    isDesktop ? 'checking' : 'browser_mode'
  );
  const [sendingAction, setSendingAction] = useState<GateCommandAction | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState>({ kind: 'idle', message: '' });

  // Camera state (go2rtc RTSP H.264 Main Stream with clean HD snapshot fallback)
  const [cameraPaused, setCameraPaused] = useState<boolean>(false);
  const [cameraFullscreen, setCameraFullscreen] = useState<boolean>(false);
  const [cameraRetryTick, setCameraRetryTick] = useState<number>(0);
  const [cameraStatus, setCameraStatus] = useState<GateCameraStatus>({
    cameraTitle: '',
    loading: false,
    hasLiveFrame: false,
    error: '',
    engine: 'idle',
    modeLabel: 'Stream Principal (HD)',
  });

  // PIN & Settings modals
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<GateConfig>(config);
  const [showGatePass, setShowGatePass] = useState(false);
  const [showCamPass, setShowCamPass] = useState(false);
  const [testConnMsg, setTestConnMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingConn, setTestingConn] = useState(false);

  const travelTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const clearFeedbackSoon = useCallback((ms: number) => {
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback({ kind: 'idle', message: '' });
    }, ms);
  }, []);

  useEffect(() => {
    return () => {
      if (travelTimerRef.current !== null) window.clearTimeout(travelTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // Periodic TCP reachability check every 15s (only in MeriPoboTI.exe)
  const refreshStatus = useCallback(
    async (showChecking = false) => {
      if (!isDesktop) {
        setSystemStatus('browser_mode');
        return;
      }
      if (!config.host.trim()) {
        setSystemStatus('offline');
        return;
      }
      if (showChecking) setSystemStatus('checking');
      const res = await checkGateStatus(config);
      setSystemStatus(res.online ? 'online' : 'offline');
    },
    [config, isDesktop]
  );

  useEffect(() => {
    void refreshStatus(false);
    if (!isDesktop) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshStatus(false);
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [refreshStatus, isDesktop]);

  const applyConfirmedMotion = useCallback(
    (action: GateCommandAction, travelSeconds: number) => {
      if (travelTimerRef.current !== null) {
        window.clearTimeout(travelTimerRef.current);
        travelTimerRef.current = null;
      }

      const safeMs = Math.max(3, travelSeconds) * 1000;
      if (action === 'open') {
        setMotionState('opening');
        setOpenProgress(0.5);
        travelTimerRef.current = window.setTimeout(() => {
          setMotionState('open');
          setOpenProgress(1);
          saveLastKnownGateOpen(true);
        }, safeMs);
      } else if (action === 'close') {
        setMotionState('closing');
        setOpenProgress(0.5);
        travelTimerRef.current = window.setTimeout(() => {
          setMotionState('closed');
          setOpenProgress(0);
          saveLastKnownGateOpen(false);
        }, safeMs);
      } else {
        setMotionState('stopped');
        setOpenProgress((prev) => (prev <= 0.05 ? 0 : prev >= 0.95 ? 1 : 0.5));
      }
    },
    []
  );

  // Bug fix vs original APK: only update gate visual state & lastKnownOpen AFTER controller confirms OK
  const handleTrigger = async (action: GateCommandAction) => {
    if (sendingAction) return;
    setSendingAction(action);
    setFeedback({ kind: 'sending', message: 'Enviando comando ao controlador…' });

    const res = await triggerGatePulse(effectiveConfig);
    setSendingAction(null);

    if (res.ok) {
      setSystemStatus('online');
      applyConfirmedMotion(action, config.travelDurationSeconds);
      setFeedback({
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
      if (!res.browserMode) {
        setSystemStatus('offline');
      }
      setFeedback({
        kind: 'error',
        message: res.error || 'Controlador sem resposta. Verifique o Wi-Fi/LAN.',
      });
      clearFeedbackSoon(5500);
    }
  };

  const handleOpenPin = () => {
    setPinInput('');
    setPinError(false);
    setPinModalOpen(true);
  };

  const handlePinDigit = (digit: string) => {
    if (pinError) setPinError(false);
    if (pinInput.length >= 4) return;
    const next = pinInput + digit;
    setPinInput(next);
    if (next.length === 4) {
      if (next === config.settingsPin) {
        setPinModalOpen(false);
        setPinInput('');
        setDraft(effectiveConfig);
        setTestConnMsg(null);
        setSettingsOpen(true);
      } else {
        setPinError(true);
        window.setTimeout(() => setPinInput(''), 250);
      }
    }
  };

  const handleSaveSettings = (e: FormEvent) => {
    e.preventDefault();
    const cleaned: GateConfig = {
      ...draft,
      gateName: draft.gateName.trim() || DEFAULT_GATE_CONFIG.gateName,
      host: sanitizeHost(draft.host),
      port: Math.max(1, Math.min(65535, Math.round(Number(draft.port) || 80))),
      username: draft.username.trim(),
      doorNum: Math.max(1, Math.min(16, Math.round(Number(draft.doorNum) || 1))),
      travelDurationSeconds: Math.max(
        3,
        Math.min(180, Math.round(Number(draft.travelDurationSeconds) || 20))
      ),
      settingsPin: sanitizePin(draft.settingsPin),
      cameraHost: sanitizeHost(draft.cameraHost),
      cameraPort: Math.max(1, Math.min(65535, Math.round(Number(draft.cameraPort) || 80))),
      cameraUsername: draft.cameraUsername.trim(),
      cameraChannel: Math.max(1, Math.min(64, Math.round(Number(draft.cameraChannel) || 1))),
    };
    setConfig(cleaned);
    saveGateConfig(cleaned);
    setCameraRetryTick((v) => v + 1);
    setSettingsOpen(false);
    setFeedback({ kind: 'success', message: 'Configurações do portão salvas.' });
    clearFeedbackSoon(2600);
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestConnMsg(null);
    const res = await checkGateStatus({
      ...draft,
      host: sanitizeHost(draft.host),
      port: Math.max(1, Math.min(65535, Math.round(Number(draft.port) || 80))),
    });
    setTestingConn(false);
    if (res.online) {
      setTestConnMsg({ ok: true, text: 'Controlador acessível na rede local.' });
    } else {
      setTestConnMsg({ ok: false, text: res.error || 'Sem resposta do controlador.' });
    }
  };

  const handleSyncManual = (isOpen: boolean) => {
    if (travelTimerRef.current !== null) {
      window.clearTimeout(travelTimerRef.current);
      travelTimerRef.current = null;
    }
    setMotionState(isOpen ? 'open' : 'closed');
    setOpenProgress(isOpen ? 1 : 0);
    saveLastKnownGateOpen(isOpen);
  };

  // Regra visual solicitada: Abrindo/Aberto = VERMELHO, Fechando/Fechado = VERDE, Parado = AZUL
  const badgeTone =
    motionState === 'opening' || motionState === 'open'
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35'
      : motionState === 'stopped'
        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35';

  const statusPill =
    systemStatus === 'online'
      ? {
          icon: <Wifi className="w-3.5 h-3.5" />,
          label: 'Controlador online',
          cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
        }
      : systemStatus === 'checking'
        ? {
            icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" />,
            label: 'Verificando…',
            cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
          }
        : systemStatus === 'browser_mode'
          ? {
              icon: <WifiOff className="w-3.5 h-3.5" />,
              label: 'Modo navegador',
              cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
            }
          : {
              icon: <WifiOff className="w-3.5 h-3.5" />,
              label: config.host.trim() ? 'Offline' : 'Não configurado',
              cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
            };

  const renderCameraBody = () => {
    if (!config.cameraEnabled) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-2 p-6 text-slate-500 dark:text-slate-400">
          <VideoOff className="w-9 h-9 opacity-60" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Câmera desativada
          </div>
          <p className="text-xs max-w-xs">
            Ative a câmera nas configurações protegidas por PIN para visualizar a entrada ao vivo.
          </p>
        </div>
      );
    }

    if (!config.cameraHost.trim()) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-2.5 p-6 text-slate-500 dark:text-slate-400">
          <Video className="w-9 h-9 text-emerald-500" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Configure a câmera Intelbras
          </div>
          <p className="text-xs max-w-sm">
            Informe o IP do DVR, canal, usuário e senha nas configurações para exibir o vídeo da entrada do portão.
          </p>
          <button
            type="button"
            onClick={handleOpenPin}
            className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Abrir Configurações</span>
          </button>
        </div>
      );
    }

    if (!isDesktop) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-2 p-6 text-slate-500 dark:text-slate-400">
          <Video className="w-9 h-9 text-amber-500" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Pré-visualização no navegador
          </div>
          <p className="text-xs max-w-md leading-relaxed">
            A imagem ao vivo da câmera Intelbras (canal {config.cameraChannel}) e o acionamento físico do portão funcionam dentro do <strong>MeriPoboTI.exe</strong> na rede local da fazenda.
          </p>
        </div>
      );
    }

    return (
      <GateCameraViewport
        config={effectiveConfig}
        isDesktop={isDesktop}
        paused={cameraPaused}
        retryTick={cameraRetryTick}
        onRetry={() => {
          setCameraPaused(false);
          setCameraRetryTick((v) => v + 1);
        }}
        onStatusChange={setCameraStatus}
      />
    );
  };

  return (
    <div className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            {motionState === 'open' || motionState === 'opening' ? (
              <DoorOpen className="w-5 h-5" />
            ) : (
              <DoorClosed className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight truncate">
              {config.gateName}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Controle de acesso com câmera Intelbras e pulso HTTP local
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshStatus(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${statusPill.cls}`}
            title="Clique para verificar status do controlador"
          >
            {statusPill.icon}
            <span>{statusPill.label}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenPin}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-[#162032] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Configurações</span>
          </button>
        </div>
      </div>

      {/* Main Camera Card (promotes seamlessly to fullscreen without remounting the stream) */}
      <div
        className={
          cameraFullscreen
            ? 'fixed inset-0 z-50 bg-black flex flex-col overflow-hidden'
            : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs dark:shadow-none'
        }
      >
        {/* Camera Metadata Strip */}
        <div
          className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b ${
            cameraFullscreen
              ? 'bg-black/85 border-white/10 text-white'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${
                cameraStatus.hasLiveFrame && !cameraPaused
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                  : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  cameraStatus.hasLiveFrame && !cameraPaused ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              <span>
                {cameraStatus.hasLiveFrame && !cameraPaused
                  ? 'AO VIVO'
                  : cameraPaused
                    ? 'PAUSADO'
                    : `CANAL ${config.cameraChannel}`}
              </span>
            </span>
            {cameraStatus.cameraTitle && (
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {cameraStatus.cameraTitle}
              </span>
            )}
            <span className={`text-[11px] ${cameraFullscreen ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`}>
              {cameraStatus.modeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${badgeTone}`}>
              <span className="w-2 h-2 rounded-full bg-current" />
              <span>{MOTION_LABEL[motionState]}</span>
            </span>
            {cameraFullscreen && (
              <button
                type="button"
                onClick={() => setCameraFullscreen(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Sair</span>
              </button>
            )}
          </div>
        </div>

        {/* Video Viewport (object-contain preserves full DVR date, time & camera name OSD) */}
        <div
          className={`relative bg-[#050A10] w-full flex items-center justify-center overflow-hidden ${
            cameraFullscreen ? 'flex-1 min-h-0' : 'aspect-video max-h-[540px]'
          }`}
        >
          {renderCameraBody()}

          {config.cameraEnabled && config.cameraHost.trim() && isDesktop && (
            <div className="absolute bottom-3 right-3 flex items-center gap-1.5 bg-black/65 backdrop-blur-xs rounded-lg p-1 border border-white/10">
              <button
                type="button"
                onClick={() => setCameraPaused((v) => !v)}
                className="p-2 rounded-md text-white hover:bg-white/15 cursor-pointer"
                title={cameraPaused ? 'Retomar vídeo' : 'Pausar vídeo'}
              >
                {cameraPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCameraPaused(false);
                  setCameraRetryTick((v) => v + 1);
                }}
                className="p-2 rounded-md text-white hover:bg-white/15 cursor-pointer"
                title="Reconectar stream"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setCameraFullscreen((v) => !v)}
                className="p-2 rounded-md text-white hover:bg-white/15 cursor-pointer"
                title={cameraFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              >
                {cameraFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          )}
        </div>

        {/* Fullscreen quick controls bar */}
        {cameraFullscreen && (
          <div className="p-3 bg-black/90 border-t border-white/10 grid grid-cols-3 gap-3 max-w-xl w-full mx-auto">
            <button
              type="button"
              disabled={sendingAction !== null}
              onClick={() => void handleTrigger('open')}
              className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold tracking-wider cursor-pointer"
            >
              ABRIR
            </button>
            <button
              type="button"
              disabled={sendingAction !== null}
              onClick={() => void handleTrigger('stop')}
              className="py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold tracking-wider cursor-pointer"
            >
              PARAR
            </button>
            <button
              type="button"
              disabled={sendingAction !== null}
              onClick={() => void handleTrigger('close')}
              className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold tracking-wider cursor-pointer"
            >
              FECHAR
            </button>
          </div>
        )}

        {/* Estimated Position Bar */}
        <div className="h-1.5 bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className={`h-full transition-all duration-700 ${
              motionState === 'opening' || motionState === 'open'
                ? 'bg-rose-500'
                : motionState === 'stopped'
                  ? 'bg-sky-500'
                  : 'bg-emerald-500'
            }`}
            style={{ width: `${Math.round(openProgress * 100)}%` }}
          />
        </div>
      </div>

      {/* 3 Primary Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          disabled={sendingAction !== null}
          onClick={() => void handleTrigger('open')}
          className="group min-h-[104px] rounded-2xl bg-gradient-to-b from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 disabled:opacity-60 border border-emerald-400/50 text-white shadow-sm flex flex-col items-center justify-center gap-2 p-4 transition-all active:scale-[0.98] cursor-pointer"
        >
          {sendingAction === 'open' ? (
            <RefreshCw className="w-7 h-7 animate-spin" />
          ) : (
            <DoorOpen className="w-7 h-7" />
          )}
          <span className="text-lg font-extrabold tracking-wide">ABRIR</span>
        </button>

        <button
          type="button"
          disabled={sendingAction !== null}
          onClick={() => void handleTrigger('stop')}
          className="group min-h-[104px] rounded-2xl bg-gradient-to-b from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 disabled:opacity-60 border border-sky-300/50 text-white shadow-sm flex flex-col items-center justify-center gap-2 p-4 transition-all active:scale-[0.98] cursor-pointer"
        >
          {sendingAction === 'stop' ? (
            <RefreshCw className="w-7 h-7 animate-spin" />
          ) : (
            <OctagonX className="w-7 h-7" />
          )}
          <span className="text-lg font-extrabold tracking-wide">PARAR</span>
        </button>

        <button
          type="button"
          disabled={sendingAction !== null}
          onClick={() => void handleTrigger('close')}
          className="group min-h-[104px] rounded-2xl bg-gradient-to-b from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 disabled:opacity-60 border border-rose-400/50 text-white shadow-sm flex flex-col items-center justify-center gap-2 p-4 transition-all active:scale-[0.98] cursor-pointer"
        >
          {sendingAction === 'close' ? (
            <RefreshCw className="w-7 h-7 animate-spin" />
          ) : (
            <DoorClosed className="w-7 h-7" />
          )}
          <span className="text-lg font-extrabold tracking-wide">FECHAR</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback.kind !== 'idle' && (
        <div
          className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border text-xs sm:text-sm font-semibold ${
            feedback.kind === 'error' || (feedback.kind === 'success' && feedback.tone === 'open')
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-200'
              : feedback.kind === 'success' && feedback.tone === 'close'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
                : feedback.kind === 'sending' || (feedback.kind === 'success' && feedback.tone === 'stop')
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-200'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-200'
          }`}
        >
          {feedback.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : feedback.kind === 'sending' ? (
            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}



      {/* PIN Modal (4 digits keypad) */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex flex-col items-center text-center gap-1.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Lock className="w-5 h-5" />
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Acesso às Configurações
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Digite o PIN de 4 dígitos
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 py-1">
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full border-2 transition-colors ${
                    pinError
                      ? 'bg-rose-500 border-rose-500'
                      : idx < pinInput.length
                        ? 'bg-emerald-500 border-emerald-500'
                        : 'border-slate-300 dark:border-slate-600'
                  }`}
                />
              ))}
            </div>

            {pinError && (
              <div className="text-center text-xs font-semibold text-rose-600 dark:text-rose-400">
                PIN incorreto. Tente novamente.
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handlePinDigit(d)}
                  className="h-12 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#0D1424] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base font-bold text-slate-900 dark:text-white cursor-pointer"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="h-12 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => handlePinDigit('0')}
                className="h-12 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#0D1424] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base font-bold text-slate-900 dark:text-white cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPinInput((p) => p.slice(0, -1))}
                className="h-12 rounded-xl flex items-center justify-center bg-slate-100 hover:bg-slate-200 dark:bg-[#0D1424] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                aria-label="Apagar dígito"
              >
                <Delete className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveSettings}
            className="w-full max-w-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-5 shadow-2xl my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Configurações do Portão e Câmera
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Credenciais salvas apenas localmente neste equipamento.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Controller section */}
            <div className="space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Controlador do Portão
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Nome do portão</span>
                  <input
                    type="text"
                    value={draft.gateName}
                    onChange={(e) => setDraft({ ...draft, gateName: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">PIN das configurações (4 dígitos)</span>
                  <input
                    type="text"
                    maxLength={4}
                    value={draft.settingsPin}
                    onChange={(e) =>
                      setDraft({ ...draft, settingsPin: e.target.value.replace(/\D/g, '').slice(0, 4) })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100 font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">IP / Host do controlador</span>
                  <input
                    type="text"
                    placeholder="ex.: 192.168.3.17"
                    value={draft.host}
                    onChange={(e) => setDraft({ ...draft, host: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100 font-mono"
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Porta</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={draft.port}
                      onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Relé</span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={draft.doorNum}
                      onChange={(e) => setDraft({ ...draft, doorNum: Number(e.target.value) })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Tempo (s)</span>
                    <input
                      type="number"
                      min={3}
                      max={180}
                      value={draft.travelDurationSeconds}
                      onChange={(e) =>
                        setDraft({ ...draft, travelDurationSeconds: Number(e.target.value) })
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Usuário (UserName)</span>
                  <input
                    type="text"
                    value={draft.username}
                    onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Senha (Password)</span>
                  <div className="relative">
                    <input
                      type={showGatePass ? 'text' : 'password'}
                      value={draft.password}
                      onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                      className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGatePass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showGatePass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#0D1424] px-3 py-2 rounded-lg break-all">
                {buildMaskedGateCommandUrl(draft)}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingConn}
                  onClick={() => void handleTestConnection()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
                  <span>Testar conexão</span>
                </button>
                <span className="text-xs text-slate-500 dark:text-slate-400">Sincronizar estado:</span>
                <button
                  type="button"
                  onClick={() => handleSyncManual(false)}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                >
                  Fechado
                </button>
                <button
                  type="button"
                  onClick={() => handleSyncManual(true)}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                >
                  Aberto
                </button>
              </div>
              {testConnMsg && (
                <div
                  className={`text-xs font-semibold ${
                    testConnMsg.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {testConnMsg.text}
                </div>
              )}
            </div>

            {/* Camera section */}
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                  Câmera Intelbras (DVR)
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.cameraEnabled}
                    onChange={(e) => setDraft({ ...draft, cameraEnabled: e.target.checked })}
                    className="accent-emerald-600"
                  />
                  <span>Exibir câmera</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">IP do DVR Intelbras</span>
                  <input
                    type="text"
                    placeholder="ex.: 192.168.10.108"
                    value={draft.cameraHost}
                    onChange={(e) => setDraft({ ...draft, cameraHost: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100 font-mono"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Porta HTTP</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={draft.cameraPort}
                      onChange={(e) => setDraft({ ...draft, cameraPort: Number(e.target.value) })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Canal</span>
                    <input
                      type="number"
                      min={1}
                      max={64}
                      value={draft.cameraChannel}
                      onChange={(e) => setDraft({ ...draft, cameraChannel: Number(e.target.value) })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Usuário do DVR</span>
                  <input
                    type="text"
                    value={draft.cameraUsername}
                    onChange={(e) => setDraft({ ...draft, cameraUsername: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Senha do DVR</span>
                  <div className="relative">
                    <input
                      type={showCamPass ? 'text' : 'password'}
                      value={draft.cameraPassword}
                      onChange={(e) => setDraft({ ...draft, cameraPassword: e.target.value })}
                      className="w-full h-9 pl-3 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCamPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showCamPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.cameraUseExtraStream}
                  onChange={(e) => setDraft({ ...draft, cameraUseExtraStream: e.target.checked })}
                  className="accent-emerald-600"
                />
                <span>Usar Stream Extra (mais leve no Wi-Fi)</span>
              </label>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#0D1424] px-3 py-2 rounded-lg break-all">
                {buildMaskedCameraUrl(draft)}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDraft({ ...DEFAULT_GATE_CONFIG })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar padrão</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Salvar
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
