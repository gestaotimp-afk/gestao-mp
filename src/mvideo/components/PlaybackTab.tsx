import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  FastForward,
  FolderOpen,
  Link2,
  Pause,
  Play,
  Plus,
  Rewind,
  Save,
  Search,
  Server,
  SkipBack,
  SkipForward,
  Unlink,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Device, LocalVideoAsset, RecordingType, SystemSettings } from '../types/vms';
import { buildRecordingSegments, findChannelById, INITIAL_DATE } from '../data/seedData';
import {
  captureChannelSnapshot,
  formatDateBR,
  formatDuration,
  formatTimeSec,
  getLocalNowSec,
  getLocalTodayIso,
} from '../utils/formatters';
import { RecordingSegment } from '../types/vms';
import {
  fetchRecordedDaysSmart,
  fetchRecordingsSmart,
  getDesktopBridge,
  registerGo2RtcPlaybackDirect,
  removeGo2RtcStreamDirect,
  saveDataUrlWithDialog,
  streamUrlToFileHandle,
} from '../utils/desktopBridge';
import { CameraFeedTile } from './CameraFeedTile';
import { DvrCalendarPicker } from './DvrCalendarPicker';
import { MediaBackupModal } from './MediaBackupModal';
import { Timeline24h } from './Timeline24h';

interface PlaybackTabProps {
  devices: Device[];
  settings: SystemSettings;
  sidebarVisible: boolean;
  initialChannelId?: string;
  initialTimeSec?: number;
  initialDate?: string;
  localVideos: LocalVideoAsset[];
  onAddLocalVideo: (asset: LocalVideoAsset) => void;
  onAddMediaClip: (clip: {
    title: string;
    channelName: string;
    kind: 'snapshot' | 'clip';
    durationSec?: number;
    sizeLabel: string;
    thumbnailUrl?: string;
    videoUrl?: string;
  }) => void;
  onOpenUpdates?: () => void;
  onNotify: (msg: string) => void;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];
const ZOOM_OPTIONS: Array<{ label: string; hours: number }> = [
  { label: '24h', hours: 24 },
  { label: '6h', hours: 6 },
  { label: '1h', hours: 1 },
  { label: '15m', hours: 0.25 },
  { label: '5m', hours: 0.0833 },
  { label: '1m', hours: 0.0167 },
];

export const PlaybackTab: React.FC<PlaybackTabProps> = ({
  devices,
  settings,
  initialChannelId,
  initialTimeSec,
  initialDate,
  onAddLocalVideo,
  onAddMediaClip,
  onOpenUpdates,
  onNotify,
}) => {
  const desktopBridge = useMemo(() => getDesktopBridge(), []);
  const isDesktop = Boolean(desktopBridge);
  const todayIso = useMemo(() => getLocalTodayIso(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [go2rtcPort, setGo2rtcPort] = useState(1984);
  const [selectedDate, setSelectedDate] = useState(initialDate || todayIso || INITIAL_DATE);
  const [split, setSplit] = useState<1 | 4 | 9 | 16>(4);
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [maximizedSlot, setMaximizedSlot] = useState<number | null>(null);
  const [slots, setSlots] = useState<(string | null)[]>(() => {
    const arr: (string | null)[] = Array(16).fill(null);
    if (initialChannelId) arr[0] = initialChannelId;
    return arr;
  });
  const [slotVideoOverrides, setSlotVideoOverrides] = useState<Record<number, string>>({});
  const [slotPlaybackStreams, setSlotPlaybackStreams] = useState<Record<number, { streamName: string; port: number }>>({});
  const [slotPlaybackReady, setSlotPlaybackReady] = useState<Record<number, boolean>>({});
  const [slotPlaybackStatus, setSlotPlaybackStatus] = useState<Record<number, string>>({});
  const [holdFrameMap, setHoldFrameMap] = useState<Record<number, string | null>>({});
  const activeStreamsRef = useRef<Record<number, { streamName: string; port: number; proxied?: boolean; scale?: number }>>({});
  const streamStartSecRef = useRef<Record<number, number>>({});
  const streamScaleRef = useRef<Record<number, number>>({});
  const videoElsRef = useRef<Record<number, HTMLVideoElement | null>>({});
  const attemptedPlaybackRef = useRef<Record<number, string>>({});
  const lastSpeedAppliedRef = useRef<number>(1);
  const slotProxyTokenRef = useRef<Record<number, string>>({});
  const slotBufferAheadRef = useRef<Record<number, number>>({});
  const slotIngestRateRef = useRef<Record<number, number>>({});
  const [slotIngestRateMap, setSlotIngestRateMap] = useState<Record<number, number>>({});
  const [slotPlayDiag, setSlotPlayDiag] = useState<
    Record<number, { attempt: string; statusCode: number; echoedScale: number; echoedRateControl: string; kbps: number }>
  >({});
  const [showSpeedDiag, setShowSpeedDiag] = useState(false);
  const [playStrategy, setPlayStrategy] = useState<string>(() => {
    try { return window.localStorage.getItem('mvideo_rtsp_strategy_v1') || ''; } catch { return ''; }
  });
  const [jumpMode, setJumpMode] = useState(false);
  const [slotProxiedMap, setSlotProxiedMap] = useState<Record<number, boolean>>({});
  const [slotEchoScaleMap, setSlotEchoScaleMap] = useState<Record<number, number>>({});
  const [slotSpeedMode, setSlotSpeedMode] = useState<Record<number, 'dvr' | 'buf' | 'lim' | 'old' | 'mp4' | ''>>({});
  const [mp4Mode, setMp4Mode] = useState(false);
  const [mp4LoadingMap, setMp4LoadingMap] = useState<Record<number, boolean>>({});
  const mp4LoadingMapRef = useRef<Record<number, boolean>>({});
  mp4LoadingMapRef.current = mp4LoadingMap;
  const mp4SkipGuardRef = useRef<Record<number, number>>({});
  const isScrubbingRef = useRef(false);
  const [showJumpPopover, setShowJumpPopover] = useState(false);
  const [jumpH, setJumpH] = useState(0);
  const [jumpM, setJumpM] = useState(0);
  const [jumpS, setJumpS] = useState(0);
  const [slotMp4MetaMap, setSlotMp4MetaMap] = useState<
    Record<number, { startSec: number; endSec: number; channelId: string; date: string; url: string; bytes?: number }>
  >({});
  const slotMp4MetaRef = useRef(slotMp4MetaMap);
  slotMp4MetaRef.current = slotMp4MetaMap;
  const mp4ReqIdRef = useRef<Record<number, number>>({});
  const [needsExeForSpeed, setNeedsExeForSpeed] = useState(false);
  const [realSegmentsMap, setRealSegmentsMap] = useState<Record<string, RecordingSegment[]>>({});
  const [needsExeForIndex, setNeedsExeForIndex] = useState(false);
  const [exeVersion, setExeVersion] = useState<string>('');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [loadingRecordings, setLoadingRecordings] = useState(false);
  const segmentsCacheRef = useRef<Record<string, RecordingSegment[]>>({});
  const [recordedDays, setRecordedDays] = useState<Set<string>>(() => new Set());
  const [loadingCalendarDays, setLoadingCalendarDays] = useState(false);
  const [calendarNotice, setCalendarNotice] = useState<string | null>(null);
  const calendarCacheRef = useRef<Record<string, string[]>>({});
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(() =>
    typeof initialTimeSec === 'number' ? initialTimeSec : Math.max(0, getLocalNowSec() - 600)
  );
  const currentTimeRef = useRef(currentTimeSec);
  currentTimeRef.current = currentTimeSec;
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [muted, setMuted] = useState(settings.muteOnStart);
  const [zoomHours, setZoomHours] = useState(24);
  const [markInSec, setMarkInSec] = useState<number | null>(null);
  const [markOutSec, setMarkOutSec] = useState<number | null>(null);
  const [selectingBackupSlot, setSelectingBackupSlot] = useState(false);
  const [backupTarget, setBackupTarget] = useState<{
    slotIdx: number;
    cameraLabel: string;
    channelOsd: string;
    frameDataUrl: string;
  } | null>(null);

  useEffect(() => {
    if (!selectingBackupSlot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectingBackupSlot(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectingBackupSlot]);

  // Filter toggles matching Screenshot 1 bottom bar
  const [enabledTypes, setEnabledTypes] = useState<Record<RecordingType, boolean>>({
    regular: true,
    alarm: true,
    motion: true,
    smart: true,
    pos: true,
  });

  // 3-step Buscar Gravação Wizard modal state matching Screenshot 1
  const [showWizard, setShowWizard] = useState(!initialChannelId);
  const [wizardSearch, setWizardSearch] = useState('');
  const [wizardSelectedIds, setWizardSelectedIds] = useState<string[]>([]);
  const [wizardStartDate, setWizardStartDate] = useState(`${initialDate || todayIso}T00:00`);
  const [wizardEndDate, setWizardEndDate] = useState(`${initialDate || todayIso}T23:59`);
  const [wizardStream, setWizardStream] = useState<'both' | 'main' | 'extra'>('both');
  const [wizardExpandedDevs, setWizardExpandedDevs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!desktopBridge) return;
    desktopBridge
      .getAppInfo()
      .then((info) => {
        if (info?.go2rtcPort) setGo2rtcPort(info.go2rtcPort);
        if (info?.version) setExeVersion(String(info.version));
      })
      .catch(() => {});
  }, [desktopBridge]);

  useEffect(() => {
    activeStreamsRef.current = slotPlaybackStreams;
  }, [slotPlaybackStreams]);

  // Clean up any temporary DVR playback streams registered in go2rtc when leaving PlaybackTab
  useEffect(() => {
    return () => {
      Object.values(activeStreamsRef.current).forEach((entry) => {
        if (entry?.streamName) {
          removeGo2RtcStreamDirect(entry.streamName, entry.port || 1984);
        }
      });
    };
  }, []);

  useEffect(() => {
    if (initialChannelId) {
      setSlots((prev) => {
        const copy = [...prev];
        copy[0] = initialChannelId;
        return copy;
      });
      setSelectedSlot(0);
      setSplit(1);
      setShowWizard(false);
      setSlotPlaybackStreams({});
      setSlotPlaybackReady({});
      setSlotPlaybackStatus({});
      attemptedPlaybackRef.current = {};
      if (isDesktop) setIsPlaying(true);
    }
    if (typeof initialTimeSec === 'number') setCurrentTimeSec(initialTimeSec);
    if (initialDate) setSelectedDate(initialDate);
  }, [initialChannelId, initialTimeSec, initialDate, isDesktop]);

  // Local-video / web-preview clock loop (Desktop DVR RTSP & MP4 blocks lock directly to video.currentTime!)
  const hasDesktopRtspSlot = isDesktop && !slotVideoOverrides[selectedSlot] && Boolean(slots[selectedSlot]);
  const hasMp4BlockOnSelected = Boolean(slotMp4MetaMap[selectedSlot] && slotVideoOverrides[selectedSlot] === slotMp4MetaMap[selectedSlot]?.url);

  useEffect(() => {
    if (!isPlaying || hasDesktopRtspSlot || hasMp4BlockOnSelected) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      setCurrentTimeSec((prev) => {
        const next = prev + dt * speed;
        if (next >= 86399) {
          setIsPlaying(false);
          return 86399;
        }
        if (next <= 0) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, speed, hasDesktopRtspSlot, hasMp4BlockOnSelected]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showWizard) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentTimeSec((t) => Math.max(0, t - (e.shiftKey ? 30 : 5)));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentTimeSec((t) => Math.min(86399, t + (e.shiftKey ? 30 : 5)));
      } else if (e.key === ',') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentTimeSec((t) => Math.max(0, t - 1 / 25));
      } else if (e.key === '.') {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentTimeSec((t) => Math.min(86399, t + 1 / 25));
      } else if (e.key === '[') {
        setSpeed((s) => {
          const idx = SPEEDS.indexOf(Math.abs(s));
          const mag = SPEEDS[Math.max(0, idx - 1)] || 1;
          return s < 0 ? -mag : mag;
        });
      } else if (e.key === ']') {
        setSpeed((s) => {
          const idx = SPEEDS.indexOf(Math.abs(s));
          const mag = SPEEDS[Math.min(SPEEDS.length - 1, idx + 1)] || 1;
          return s < 0 ? -mag : mag;
        });
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showWizard]);

  const activeChannelIds = useMemo(
    () => slots.slice(0, split).filter(Boolean) as string[],
    [slots, split]
  );

  const allTypesEnabled = Object.values(enabledTypes).every(Boolean);

  const activeChannelKey = activeChannelIds.slice(0, 4).join(',');

  // Fetch real recording segments from DVR via HTTP Digest mediaFileFind.cgi (parallel + cached + loading feedback)
  useEffect(() => {
    if (!desktopBridge || !activeChannelKey) return;
    let cancelled = false;
    const chIds = activeChannelKey.split(',').filter(Boolean);
    const pending: Promise<void>[] = [];
    const hydrated: Record<string, RecordingSegment[]> = {};

    chIds.forEach((chId) => {
      const entry = findChannelById(devices, chId);
      if (!entry || entry.device.connectionMode === 'cloud') return;
      const host = entry.device.connectionMode === 'alt_ip' && entry.device.altIp ? entry.device.altIp : entry.device.ip;
      const cacheKey = `${chId}_${selectedDate}`;
      const memKey = `${host}:${entry.channel.number}:${selectedDate}`;

      if (segmentsCacheRef.current[memKey]) {
        hydrated[cacheKey] = segmentsCacheRef.current[memKey];
        return;
      }

      const task = fetchRecordingsSmart({
        ip: host,
        webPort: entry.device.webPort || 80,
        username: entry.device.username || 'admin',
        password: entry.device.password || '',
        channel: entry.channel.number,
        date: selectedDate,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.needsExeUpdate) {
            setNeedsExeForIndex(true);
            return;
          }
          if (!res.ok) return;
          setNeedsExeForIndex(false);
          const mapped = res.segments.map((s, idx) => ({
            id: `${cacheKey}_${idx}`,
            channelId: chId,
            date: selectedDate,
            startSec: s.startSec,
            endSec: s.endSec,
            type: s.type,
          }));
          segmentsCacheRef.current[memKey] = mapped;
          setRealSegmentsMap((prev) => ({
            ...prev,
            [cacheKey]: mapped,
          }));
        })
        .catch(() => {});
      pending.push(task);
    });

    if (Object.keys(hydrated).length > 0) {
      setRealSegmentsMap((prev) => ({ ...prev, ...hydrated }));
    }
    if (pending.length > 0) {
      setLoadingRecordings(true);
      Promise.all(pending).finally(() => {
        if (!cancelled) setLoadingRecordings(false);
      });
    } else {
      setLoadingRecordings(false);
    }

    return () => {
      cancelled = true;
    };
  }, [desktopBridge, activeChannelKey, devices, selectedDate]);

  // Fetch real recorded calendar days for SIM Next green HDD calendar
  const loadCalendarMonthDays = useCallback(
    async (year: number, month: number) => {
      if (!isDesktop) {
        setCalendarNotice('No navegador web não é possível consultar o HD do DVR. Use o .EXE v1.4.6.');
        return;
      }
      const targetChId = wizardSelectedIds[0] || activeChannelIds[0] || devices[0]?.channels[0]?.id;
      const entry = findChannelById(devices, targetChId ?? null);
      if (!entry || entry.device.connectionMode === 'cloud') {
        setCalendarNotice('Selecione ao menos um canal IP no Passo 01.');
        return;
      }
      const cacheKey = `${entry.channel.id}_${year}-${String(month).padStart(2, '0')}`;
      if (calendarCacheRef.current[cacheKey]) {
        setRecordedDays(new Set(calendarCacheRef.current[cacheKey]));
        setCalendarNotice(null);
        return;
      }
      setLoadingCalendarDays(true);
      setCalendarNotice(null);
      try {
        const res = await fetchRecordedDaysSmart({
          ip: entry.device.connectionMode === 'alt_ip' && entry.device.altIp ? entry.device.altIp : entry.device.ip,
          webPort: entry.device.webPort || 80,
          username: entry.device.username || 'admin',
          password: entry.device.password || '',
          channel: entry.channel.number,
          year,
          month,
        });
        if (res.needsExeUpdate) {
          setNeedsExeForIndex(true);
          setCalendarNotice('Atualize o .EXE (v1.4.6) para ler os dias verdes reais do HD do DVR.');
          return;
        }
        if (res.ok) {
          calendarCacheRef.current[cacheKey] = res.days;
          setRecordedDays(new Set(res.days));
          if (res.days.length === 0) {
            setCalendarNotice('Nenhuma gravação encontrada neste mês no HD.');
          }
        } else {
          setCalendarNotice(res.error || 'Falha ao consultar o HD do DVR.');
        }
      } finally {
        setLoadingCalendarDays(false);
      }
    },
    [isDesktop, wizardSelectedIds, activeChannelIds, devices]
  );

  // Resolve active/next segment matching enabledTypes (strictly skips gaps when e.g. only DM is enabled!)
  const resolveFilteredWindow = useCallback(
    (chId: string, desiredSec: number, direction: 1 | -1 = 1) => {
      const cacheKey = `${chId}_${selectedDate}`;
      const real = realSegmentsMap[cacheKey] || [];
      if (allTypesEnabled || real.length === 0) {
        return { startSec: desiredSec, endSec: 86399, matchedSeg: null as RecordingSegment | null, noMatches: false };
      }
      const allowed = real.filter((s) => enabledTypes[s.type]).sort((a, b) => a.startSec - b.startSec);
      if (allowed.length === 0) {
        return { startSec: desiredSec, endSec: desiredSec + 60, matchedSeg: null as RecordingSegment | null, noMatches: true };
      }
      const inside = allowed.find((s) => desiredSec >= s.startSec && desiredSec < s.endSec - 1);
      if (inside) {
        return { startSec: desiredSec, endSec: inside.endSec, matchedSeg: inside, noMatches: false };
      }
      if (direction === 1) {
        const nextSeg = allowed.find((s) => s.startSec >= desiredSec);
        if (nextSeg) {
          return { startSec: nextSeg.startSec, endSec: nextSeg.endSec, matchedSeg: nextSeg, noMatches: false };
        }
        return { startSec: desiredSec, endSec: desiredSec + 60, matchedSeg: null as RecordingSegment | null, noMatches: true };
      } else {
        const prevSeg = [...allowed].reverse().find((s) => s.endSec <= desiredSec);
        if (prevSeg) {
          return { startSec: Math.max(prevSeg.startSec, prevSeg.endSec - 15), endSec: prevSeg.endSec, matchedSeg: prevSeg, noMatches: false };
        }
        return { startSec: desiredSec, endSec: desiredSec + 60, matchedSeg: null as RecordingSegment | null, noMatches: true };
      }
    },
    [realSegmentsMap, selectedDate, allTypesEnabled, enabledTypes]
  );

  const captureHoldFrame = useCallback((slotIdx: number) => {
    const v = videoElsRef.current[slotIdx];
    if (!v || v.readyState < 2 || v.videoWidth === 0) return;
    try {
      const c = document.createElement('canvas');
      c.width = Math.min(640, v.videoWidth);
      c.height = Math.round((c.width / v.videoWidth) * v.videoHeight);
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      setHoldFrameMap((prev) => ({ ...prev, [slotIdx]: c.toDataURL('image/jpeg', 0.65) }));
    } catch {
      // ignore tainted frame
    }
  }, []);

  const clearMp4BlockForSlot = useCallback((slotIdx: number) => {
    mp4ReqIdRef.current[slotIdx] = (mp4ReqIdRef.current[slotIdx] || 0) + 1;
    const prevMeta = slotMp4MetaRef.current[slotIdx];
    if (prevMeta) {
      setSlotVideoOverrides((prev) => {
        if (prev[slotIdx] !== prevMeta.url) return prev;
        const c = { ...prev };
        delete c[slotIdx];
        return c;
      });
      setSlotMp4MetaMap((prev) => {
        const c = { ...prev };
        delete c[slotIdx];
        return c;
      });
    }
    setMp4LoadingMap((prev) => ({ ...prev, [slotIdx]: false }));
  }, []);

  const loadMp4BlockForSlot = useCallback(
    async (slotIdx: number, chId: string, timeSec: number, direction: 1 | -1 = 1) => {
      if (!desktopBridge?.preparePlaybackMp4) {
        setNeedsExeForSpeed(true);
        onNotify('Atualize o .EXE para v1.4.6 (via GERAR-EXE.bat) para ativar o modo MP4 1x–16x.');
        return false;
      }
      const entry = findChannelById(devices, chId);
      if (!entry || entry.device.connectionMode === 'cloud') return false;

      const blockLen = 120; // 2-minute blocks for ~2.5x faster seek + smooth 1x-16x scrub
      let effectiveTarget = Math.max(0, Math.min(86340, Math.floor(timeSec)));
      if (!allTypesEnabled) {
        const win = resolveFilteredWindow(chId, effectiveTarget, direction);
        if (win.noMatches) {
          setIsPlaying(false);
          setSlotPlaybackStatus((prev) => ({
            ...prev,
            [slotIdx]: 'Nenhum evento do filtro selecionado encontrado após este horário.',
          }));
          onNotify('Sem mais gravações para o filtro selecionado.');
          return false;
        }
        effectiveTarget = Math.max(0, Math.min(86340, Math.floor(win.startSec)));
      }
      const safeTarget = effectiveTarget;
      const blockStart = direction < 0 ? Math.max(0, safeTarget - blockLen) : safeTarget;
      const reqId = (mp4ReqIdRef.current[slotIdx] || 0) + 1;
      mp4ReqIdRef.current[slotIdx] = reqId;

      setMp4LoadingMap((prev) => ({ ...prev, [slotIdx]: true }));
      setSlotPlaybackStatus((prev) => ({
        ...prev,
        [slotIdx]: 'Processando, aguarde alguns segundos...',
      }));

      // Release open RTSP playback session so DVR doesn't hit concurrent stream limit
      const previousRtsp = activeStreamsRef.current[slotIdx];
      if (previousRtsp?.streamName) {
        removeGo2RtcStreamDirect(previousRtsp.streamName, previousRtsp.port || go2rtcPort);
        setSlotPlaybackStreams((p) => {
          const c = { ...p };
          delete c[slotIdx];
          return c;
        });
      }

      const host = entry.device.connectionMode === 'alt_ip' && entry.device.altIp ? entry.device.altIp : entry.device.ip;
      try {
        const res = await desktopBridge.preparePlaybackMp4({
          ip: host,
          webPort: entry.device.webPort || 80,
          username: entry.device.username || 'admin',
          password: entry.device.password || '',
          channel: entry.channel.number,
          date: selectedDate,
          startSec: blockStart,
          durationSec: blockLen,
          subtype: wizardStream === 'main' ? 0 : 1,
        });
        if (mp4ReqIdRef.current[slotIdx] !== reqId) return false;
        if (!res.ok || !res.url) {
          setSlotPlaybackStatus((prev) => ({
            ...prev,
            [slotIdx]: res.error || 'Falha ao baixar bloco MP4 do DVR.',
          }));
          onNotify(res.error || 'Não foi possível carregar este horário.');
          return false;
        }
        const startSec = res.startSec ?? blockStart;
        const endSec = res.endSec ?? Math.min(86399, startSec + blockLen);
        setSlotMp4MetaMap((prev) => ({
          ...prev,
          [slotIdx]: { startSec, endSec, channelId: chId, date: selectedDate, url: res.url!, bytes: res.bytes },
        }));
        setSlotVideoOverrides((prev) => ({ ...prev, [slotIdx]: res.url! }));
        setSlotSpeedMode((prev) => ({ ...prev, [slotIdx]: 'mp4' }));
        setSlotPlaybackReady((prev) => ({ ...prev, [slotIdx]: true }));
        setSlotPlaybackStatus((prev) => ({ ...prev, [slotIdx]: '' }));
        setNeedsExeForSpeed(false);
        setIsPlaying(true);

        // Seek smoothly inside newly loaded block
        window.setTimeout(() => {
          const v = videoElsRef.current[slotIdx];
          if (!v) return;
          const desiredOffset = direction < 0 ? Math.max(0, safeTarget - startSec) : Math.max(0, safeTarget - startSec);
          try {
            if (Number.isFinite(v.duration) && v.duration > 0) {
              v.currentTime = Math.min(v.duration - 0.1, desiredOffset);
            }
          } catch { /* ignore */ }
        }, 180);
        return true;
      } catch (err) {
        if (mp4ReqIdRef.current[slotIdx] !== reqId) return false;
        const msg = err instanceof Error ? err.message : 'Erro ao preparar bloco MP4.';
        setSlotPlaybackStatus((prev) => ({ ...prev, [slotIdx]: msg }));
        onNotify(msg);
        return false;
      } finally {
        if (mp4ReqIdRef.current[slotIdx] === reqId) {
          setMp4LoadingMap((prev) => ({ ...prev, [slotIdx]: false }));
        }
      }
    },
    [desktopBridge, devices, selectedDate, wizardStream, go2rtcPort, onNotify, allTypesEnabled, resolveFilteredWindow]
  );

  // Skip dead-air gaps between matching event segments (DM/Alarm/IVS/Regular/POS) in MP4 ON mode.
  // Performs a 0ms seek inside the current 2-min MP4 block whenever possible; only fetches a new block if outside.
  const maybeSkipMp4Gap = useCallback(
    (slotIdx: number, meta: { startSec: number; endSec: number; channelId: string; date: string }, actualSec: number, direction: 1 | -1) => {
      if (allTypesEnabled) return false;
      const segs = realSegmentsMap[`${meta.channelId}_${meta.date || selectedDate}`] || [];
      if (segs.length === 0) return false;
      const allowed = segs.filter((s) => enabledTypes[s.type]).sort((a, b) => a.startSec - b.startSec);
      if (allowed.length === 0) {
        setIsPlaying(false);
        return true;
      }
      // Small 1s tolerance prevents micro-stuttering across adjacent yellow blocks
      const inside = allowed.find((s) => actualSec >= s.startSec - 1 && actualSec < s.endSec - 0.15);
      if (inside) return false;

      const now = performance.now();
      if (now - (mp4SkipGuardRef.current[slotIdx] || 0) < 220) return true;

      const nextSeg =
        direction < 0
          ? [...allowed].reverse().find((s) => s.endSec <= actualSec + 0.5)
          : allowed.find((s) => s.startSec > actualSec - 0.25);

      if (!nextSeg) {
        mp4SkipGuardRef.current[slotIdx] = now;
        setIsPlaying(false);
        onNotify('Fim das gravações para o filtro selecionado.');
        return true;
      }

      const targetSec = direction < 0 ? Math.max(nextSeg.startSec, nextSeg.endSec - 1) : nextSeg.startSec;
      mp4SkipGuardRef.current[slotIdx] = now;

      // Instant 0ms intra-block jump if target event is already inside this loaded MP4 block
      if (targetSec >= meta.startSec && targetSec < meta.endSec - 0.5) {
        const v = videoElsRef.current[slotIdx];
        if (v && Number.isFinite(v.duration) && v.duration > 0) {
          try {
            v.currentTime = Math.max(0, Math.min(v.duration - 0.15, targetSec - meta.startSec));
            setCurrentTimeSec(targetSec);
            return true;
          } catch {
            // fallback to loading block below
          }
        }
      }

      void loadMp4BlockForSlot(slotIdx, meta.channelId, targetSec, direction);
      return true;
    },
    [allTypesEnabled, realSegmentsMap, selectedDate, enabledTypes, loadMp4BlockForSlot, onNotify]
  );

  const startRealPlaybackForSlot = useCallback(
    async (slotIdx: number, chId: string, timeSec: number, preserveFrame = false, requestedScale?: number, strategyOverride?: string) => {
      if (!desktopBridge) return;
      const entry = findChannelById(devices, chId);
      if (!entry || entry.device.connectionMode === 'cloud') return;

      const targetScale = typeof requestedScale === 'number' ? requestedScale : speed;
      const activeStrategy = typeof strategyOverride === 'string' ? strategyOverride : playStrategy;
      const direction: 1 | -1 = targetScale < 0 ? -1 : 1;
      const win = resolveFilteredWindow(chId, timeSec, direction);
      if (win.noMatches) {
        setSlotPlaybackReady((prev) => ({ ...prev, [slotIdx]: false }));
        setHoldFrameMap((prev) => ({ ...prev, [slotIdx]: null }));
        setSlotPlaybackStatus((prev) => ({
          ...prev,
          [slotIdx]: 'Nenhuma gravação deste filtro encontrada a partir deste horário.',
        }));
        setIsPlaying(false);
        return;
      }

      if (preserveFrame) {
        captureHoldFrame(slotIdx);
      } else {
        setHoldFrameMap((prev) => ({ ...prev, [slotIdx]: null }));
      }

      // Release previous DVR playback stream on this slot so sessions never leak
      const previous = activeStreamsRef.current[slotIdx];
      if (previous?.streamName) {
        removeGo2RtcStreamDirect(previous.streamName, previous.port || go2rtcPort);
      }

      const startSec = win.startSec;
      const endSec = win.matchedSeg ? Math.max(startSec + 10, win.endSec) : 86399;
      streamStartSecRef.current[slotIdx] = startSec;
      streamScaleRef.current[slotIdx] = 1;
      if (slotIdx === selectedSlot && Math.abs(startSec - timeSec) > 2) {
        setCurrentTimeSec(startSec);
      }

      setSlotPlaybackReady((prev) => ({ ...prev, [slotIdx]: false }));
      setSlotPlaybackStatus((prev) => ({
        ...prev,
        [slotIdx]:
          targetScale >= 2 || targetScale < 0
            ? `Abrindo gravação contínua (${targetScale}x)...`
            : 'Abrindo gravação no DVR...',
      }));
      try {
        // Use IPC bridge (v1.3.8 includes native RTSP Scale proxy!), fallback directly to go2rtc on older .EXEs
        const res =
          typeof desktopBridge.startPlaybackStream === 'function'
            ? await desktopBridge.startPlaybackStream({
                device: entry.device,
                channelNumber: entry.channel.number,
                date: selectedDate,
                startTimeSec: startSec,
                endTimeSec: endSec,
                scale: targetScale,
                playStrategy: activeStrategy,
              })
            : await registerGo2RtcPlaybackDirect({
                device: entry.device,
                channelNumber: entry.channel.number,
                date: selectedDate,
                startTimeSec: startSec,
                endTimeSec: endSec,
                subtype: wizardStream === 'extra' ? 1 : wizardStream === 'main' ? 0 : undefined,
                port: go2rtcPort,
              });

        if (res.ok && res.streamName) {
          const typedRes = res as { proxied?: boolean; proxyToken?: string; appliedScale?: number };
          const isProxied = Boolean(typedRes.proxied);
          const proxyToken = typedRes.proxyToken || '';
          const wantsAccel = targetScale >= 2 || targetScale < 0;

          slotProxyTokenRef.current[slotIdx] = proxyToken;
          slotBufferAheadRef.current[slotIdx] = 0;
          slotIngestRateRef.current[slotIdx] = 0;
          streamScaleRef.current[slotIdx] = 1;
          setSlotProxiedMap((prev) => ({ ...prev, [slotIdx]: isProxied }));
          setSlotEchoScaleMap((prev) => ({ ...prev, [slotIdx]: 1 }));
          setSlotIngestRateMap((prev) => ({ ...prev, [slotIdx]: 0 }));

          if (wantsAccel && !isProxied) {
            setNeedsExeForSpeed(true);
            setSlotSpeedMode((prev) => ({ ...prev, [slotIdx]: 'old' }));
          } else {
            if (isProxied) setNeedsExeForSpeed(false);
            // Never assume BUF before measuring real ingest rate / echoed DVR Scale!
            setSlotSpeedMode((prev) => ({ ...prev, [slotIdx]: isProxied ? 'lim' : '' }));
          }

          setSlotPlaybackStreams((prev) => ({
            ...prev,
            [slotIdx]: { streamName: res.streamName!, port: res.port || go2rtcPort },
          }));
          setSlotPlaybackStatus((prev) => ({ ...prev, [slotIdx]: 'Carregando vídeo contínuo...' }));
        } else {
          setHoldFrameMap((prev) => ({ ...prev, [slotIdx]: null }));
          setSlotPlaybackStatus((prev) => ({
            ...prev,
            [slotIdx]: res.error || 'DVR não retornou gravação neste horário.',
          }));
        }
      } catch {
        setHoldFrameMap((prev) => ({ ...prev, [slotIdx]: null }));
        setSlotPlaybackStatus((prev) => ({
          ...prev,
          [slotIdx]: 'Falha ao iniciar reprodução RTSP no DVR.',
        }));
      }
    },
    [desktopBridge, devices, selectedDate, go2rtcPort, wizardStream, resolveFilteredWindow, speed, selectedSlot, captureHoldFrame, playStrategy]
  );

  const jumpToTimeSec = useCallback(
    (rawSec: number, forcePlay = true) => {
      const sec = Math.max(0, Math.min(86399, Math.floor(rawSec)));
      setCurrentTimeSec(sec);
      if (!isDesktop) return;
      const activeCh = slots[selectedSlot];
      if (!activeCh) return;
      const meta = slotMp4MetaRef.current[selectedSlot];
      if (meta && slotVideoOverrides[selectedSlot] === meta.url) {
        if (sec >= meta.startSec && sec < meta.endSec - 0.5) {
          const v = videoElsRef.current[selectedSlot];
          if (v) {
            try { v.currentTime = Math.max(0, sec - meta.startSec); } catch { /* ignore */ }
          }
          if (forcePlay) setIsPlaying(true);
          return;
        }
        void loadMp4BlockForSlot(selectedSlot, activeCh, sec, speed < 0 ? -1 : 1);
        return;
      }
      if (!slotVideoOverrides[selectedSlot]) {
        delete attemptedPlaybackRef.current[selectedSlot];
        setSlotPlaybackStreams((p) => {
          const c = { ...p };
          delete c[selectedSlot];
          return c;
        });
        if (mp4Mode && desktopBridge?.preparePlaybackMp4) {
          attemptedPlaybackRef.current[selectedSlot] = `${activeCh}_${selectedDate}_mp4`;
          void loadMp4BlockForSlot(selectedSlot, activeCh, sec, speed < 0 ? -1 : 1);
        } else if (forcePlay || isPlaying) {
          attemptedPlaybackRef.current[selectedSlot] = `${activeCh}_${selectedDate}_rtsp`;
          if (forcePlay) setIsPlaying(true);
          startRealPlaybackForSlot(selectedSlot, activeCh, sec, true, speed);
        }
      }
    },
    [isDesktop, slots, selectedSlot, slotVideoOverrides, mp4Mode, desktopBridge, selectedDate, speed, isPlaying, loadMp4BlockForSlot, startRealPlaybackForSlot]
  );

  // Trigger real DVR playback ONCE per channel/date when user clicks Play on a Desktop DVR channel
  useEffect(() => {
    if (!isDesktop || !isPlaying) return;
    const activeSlots = slots.slice(0, split);
    activeSlots.forEach((chId, idx) => {
      if (!chId || slotVideoOverrides[idx] || slotPlaybackStreams[idx] || mp4LoadingMap[idx]) return;
      const attemptKey = `${chId}_${selectedDate}_${mp4Mode ? 'mp4' : 'rtsp'}`;
      if (attemptedPlaybackRef.current[idx] === attemptKey) return;
      attemptedPlaybackRef.current[idx] = attemptKey;
      lastSpeedAppliedRef.current = speed;
      if (mp4Mode && desktopBridge?.preparePlaybackMp4) {
        void loadMp4BlockForSlot(idx, chId, currentTimeRef.current, speed < 0 ? -1 : 1);
      } else {
        startRealPlaybackForSlot(idx, chId, currentTimeRef.current, false, speed);
      }
    });
  }, [isDesktop, isPlaying, slots, split, selectedDate, slotVideoOverrides, slotPlaybackStreams, mp4Mode, mp4LoadingMap, desktopBridge, loadMp4BlockForSlot, startRealPlaybackForSlot, speed]);

  // Smooth speed change: auto-switch to local cached MP4 block for 2x–16x / reverse when available!
  useEffect(() => {
    if (!isDesktop || !isPlaying) {
      lastSpeedAppliedRef.current = speed;
      return;
    }
    const prevSpeed = lastSpeedAppliedRef.current;
    if (prevSpeed === speed) return;
    lastSpeedAppliedRef.current = speed;

    const chId = slots[selectedSlot];
    if (!chId) return;

    // Already playing a local MP4 block: HTML5 <video>.playbackRate updates instantly with zero reload!
    if (slotMp4MetaRef.current[selectedSlot] && slotVideoOverrides[selectedSlot] === slotMp4MetaRef.current[selectedSlot]?.url) {
      return;
    }
    if (slotVideoOverrides[selectedSlot]) return;

    const needsAccelNow = speed >= 2 || speed < 0;
    if (needsAccelNow && desktopBridge?.preparePlaybackMp4) {
      setMp4Mode(true);
      void loadMp4BlockForSlot(selectedSlot, chId, currentTimeRef.current, speed < 0 ? -1 : 1);
      return;
    }

    if (!slotPlaybackStreams[selectedSlot]) return;
    const wasUsingProxy = Boolean(slotProxiedMap[selectedSlot]);
    if (!needsAccelNow && !wasUsingProxy) return;

    startRealPlaybackForSlot(selectedSlot, chId, currentTimeRef.current, true, speed);
  }, [isDesktop, isPlaying, speed, slots, selectedSlot, slotVideoOverrides, slotPlaybackStreams, slotProxiedMap, desktopBridge, loadMp4BlockForSlot, startRealPlaybackForSlot]);

  // Real jump-step fallback: runs ONLY when NOT in MP4 block mode
  useEffect(() => {
    if (!isDesktop || !isPlaying) return;
    const chId = slots[selectedSlot];
    if (!chId || slotVideoOverrides[selectedSlot]) return;
    if (slotMp4MetaRef.current[selectedSlot]) return;
    const echo = slotEchoScaleMap[selectedSlot] || 1;
    const needReverseJump = speed < 0 && echo >= 0 && !desktopBridge?.preparePlaybackMp4;
    const needForwardJump = jumpMode && speed >= 2 && Math.abs(echo) < 1.5;
    if (!needReverseJump && !needForwardJump) return;

    const intervalMs = 2400;
    const timer = window.setInterval(() => {
      const stepSec = (speed < 0 ? -Math.abs(speed) : Math.abs(speed)) * 2.4;
      const nextSec = Math.max(0, Math.min(86399, currentTimeRef.current + stepSec));
      setCurrentTimeSec(nextSec);
      startRealPlaybackForSlot(selectedSlot, chId, nextSec, true, 1);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isDesktop, isPlaying, speed, jumpMode, slots, selectedSlot, slotVideoOverrides, slotEchoScaleMap, desktopBridge, startRealPlaybackForSlot]);

  const segmentsByChannel = useMemo(() => {
    return activeChannelIds.slice(0, 4).map((chId) => {
      const entry = findChannelById(devices, chId);
      const cacheKey = `${chId}_${selectedDate}`;
      const real = realSegmentsMap[cacheKey];
      return {
        channelId: chId,
        label: entry?.channel.osdName || chId,
        segments: real && real.length > 0 ? real : isDesktop ? [] : buildRecordingSegments(chId, selectedDate),
      };
    });
  }, [activeChannelIds, devices, selectedDate, realSegmentsMap, isDesktop]);

  const toggleAllTypes = () => {
    const next = !allTypesEnabled;
    setEnabledTypes({
      regular: next,
      alarm: next,
      motion: next,
      smart: next,
      pos: next,
    });
  };

  const handleLoadLocalFile = useCallback(
    (file: File, targetSlot = selectedSlot) => {
      const url = URL.createObjectURL(file);
      onAddLocalVideo({
        id: `vid-${Date.now()}`,
        name: file.name,
        url,
        durationSec: 0,
        sizeBytes: file.size,
        loadedAt: new Date().toLocaleTimeString('pt-BR'),
      });
      setSlotVideoOverrides((prev) => ({ ...prev, [targetSlot]: url }));
      setSplit(1);
      setMaximizedSlot(null);
      setSelectedSlot(targetSlot);
      setCurrentTimeSec(0);
      setIsPlaying(true);
      setShowWizard(false);
      onNotify(`Vídeo local carregado: ${file.name}`);
    },
    [selectedSlot, onAddLocalVideo, onNotify]
  );

  const handleSnapshot = useCallback(
    async (slotIdx: number, videoEl: HTMLVideoElement | null) => {
      const entry = findChannelById(devices, slots[slotIdx] ?? null);
      if (!entry && !slotVideoOverrides[slotIdx]) {
        onNotify('Nenhum canal carregado neste quadro.');
        return;
      }
      const label = entry ? `${entry.device.name} · ${entry.channel.osdName}` : 'Vídeo Local';
      const ts = `${formatDateBR(selectedDate)} ${formatTimeSec(currentTimeSec)}`;
      const res = await captureChannelSnapshot({
        cameraName: label,
        timestampText: ts,
        imageUrl: entry?.channel.imageUrl,
        imageFilter: entry?.channel.imageFilter,
        videoEl,
      });
      if (res) {
        const saved = await saveDataUrlWithDialog(res.dataUrl, res.filename, {
          title: 'Salvar foto (PNG)',
          mimeType: 'image/png',
          filterName: 'Imagem PNG',
          extensions: ['png'],
        });
        if (saved.canceled) return;
        if (!saved.ok) {
          onNotify(saved.error || 'Falha ao salvar PNG.');
          return;
        }
        onAddMediaClip({
          title: `Snapshot ${entry?.channel.osdName || 'Playback'}`,
          channelName: label,
          kind: 'snapshot',
          sizeLabel: 'PNG',
          thumbnailUrl: res.dataUrl,
        });
        onNotify(`Snapshot salvo em: ${saved.filePath || res.filename}`);
      }
    },
    [devices, slots, slotVideoOverrides, selectedDate, currentTimeSec, onAddMediaClip, onNotify]
  );

  const openBackupForSlot = useCallback(
    async (slotIdx: number) => {
      const entry = findChannelById(devices, slots[slotIdx] ?? null);
      if (!entry && !slotVideoOverrides[slotIdx]) {
        onNotify('Nenhum canal carregado neste quadro.');
        return;
      }
      setSelectingBackupSlot(false);
      setSelectedSlot(slotIdx);
      const label = entry ? `${entry.device.name} · ${entry.channel.osdName}` : 'Vídeo Local';
      const ts = `${formatDateBR(selectedDate)} ${formatTimeSec(currentTimeSec)}`;
      const res = await captureChannelSnapshot({
        cameraName: label,
        timestampText: ts,
        imageUrl: entry?.channel.imageUrl,
        imageFilter: entry?.channel.imageFilter,
        videoEl: videoElsRef.current[slotIdx] ?? null,
        drawOsd: false,
      });
      if (!res) {
        onNotify('Não foi possível capturar o quadro selecionado.');
        return;
      }
      setBackupTarget({
        slotIdx,
        cameraLabel: label,
        channelOsd: entry?.channel.osdName || 'Vídeo Local',
        frameDataUrl: res.dataUrl,
      });
    },
    [devices, slots, slotVideoOverrides, selectedDate, currentTimeSec, onNotify]
  );

  const handleStartBackupFlow = () => {
    if (maximizedSlot !== null && (slots[maximizedSlot] || slotVideoOverrides[maximizedSlot])) {
      void openBackupForSlot(maximizedSlot);
      return;
    }
    const activeIndices = Array.from({ length: split }, (_, i) => i).filter(
      (i) => Boolean(slots[i] || slotVideoOverrides[i])
    );
    if (activeIndices.length === 0) {
      onNotify('Nenhum canal ou vídeo carregado na tela para backup.');
      return;
    }
    if (activeIndices.length === 1) {
      void openBackupForSlot(activeIndices[0]);
      return;
    }
    setSelectingBackupSlot((prev) => !prev);
  };

  const handleWizardSubmit = () => {
    if (wizardSelectedIds.length === 0) {
      onNotify('Selecione ao menos um canal no Passo 01.');
      return;
    }
    const [datePart, timePart] = wizardStartDate.split('T');
    if (datePart) setSelectedDate(datePart);
    let initialSec = 0;
    if (timePart) {
      const [hh, mm] = timePart.split(':').map((n) => Number(n) || 0);
      initialSec = hh * 3600 + mm * 60;
    }
    if (datePart === todayIso && initialSec === 0) {
      initialSec = Math.max(0, getLocalNowSec() - 600);
    }
    const nextSplit: 1 | 4 | 9 | 16 =
      wizardSelectedIds.length === 1 ? 1 : wizardSelectedIds.length <= 4 ? 4 : wizardSelectedIds.length <= 9 ? 9 : 16;
    Object.values(activeStreamsRef.current).forEach((entry) => {
      if (entry?.streamName) removeGo2RtcStreamDirect(entry.streamName, entry.port || go2rtcPort);
    });
    setSplit(nextSplit);
    setSlots(Array.from({ length: 16 }, (_, i) => wizardSelectedIds[i] ?? null));
    setMaximizedSlot(null);
    setSelectedSlot(0);
    setCurrentTimeSec(initialSec);
    setSlotPlaybackStreams({});
    setSlotPlaybackReady({});
    setSlotPlaybackStatus({});
    setSlotVideoOverrides({});
    setSlotMp4MetaMap({});
    setMp4LoadingMap({});
    attemptedPlaybackRef.current = {};
    setShowWizard(false);
    if (isDesktop) setIsPlaying(true);
    onNotify(`Pesquisa concluída (${wizardSelectedIds.length} canal/canais · Stream: ${wizardStream}).`);
  };

  const toggleWizardChannel = (chId: string) => {
    setWizardSelectedIds((prev) =>
      prev.includes(chId) ? prev.filter((id) => id !== chId) : [...prev, chId]
    );
  };

  const toggleWizardDeviceAll = (dev: Device) => {
    const ids = dev.channels.map((c) => c.id);
    const allChecked = ids.every((id) => wizardSelectedIds.includes(id));
    setWizardSelectedIds((prev) =>
      allChecked ? prev.filter((id) => !ids.includes(id)) : Array.from(new Set([...prev, ...ids]))
    );
  };

  const filteredWizardDevices = useMemo(() => {
    const q = wizardSearch.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.ip.toLowerCase().includes(q) ||
        d.channels.some((c) => c.name.toLowerCase().includes(q))
    );
  }, [devices, wizardSearch]);

  const gridColsClass =
    maximizedSlot !== null || split === 1
      ? 'grid-cols-1 grid-rows-1'
      : split === 4
      ? 'grid-cols-2 grid-rows-2'
      : split === 9
      ? 'grid-cols-3 grid-rows-3'
      : 'grid-cols-4 grid-rows-4';

  const visibleIndices = useMemo(() => Array.from({ length: split }, (_, i) => i), [split]);

  return (
    <div className="relative flex flex-col h-full w-full overflow-hidden bg-[#5c6876]">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleLoadLocalFile(f, selectedSlot);
          e.target.value = '';
        }}
      />

      {/* Main Playback Video Wall (0ms instant maximize without unmounting streams) */}
      <div className={`relative flex-1 min-h-0 grid ${gridColsClass} gap-0 bg-[#4b5563] overflow-hidden`}>
        {selectingBackupSlot && (
          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-40 bg-[#1f2428]/95 border-2 border-[#22c55e] text-white px-4 py-1.5 rounded-[3px] shadow-xl flex items-center gap-3 text-[11.5px] font-medium">
            <span>Clique no <strong>quadro (câmera)</strong> que deseja salvar no backup</span>
            <button
              type="button"
              onClick={() => setSelectingBackupSlot(false)}
              className="px-2 py-0.5 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] text-[10.5px] cursor-pointer"
            >
              Cancelar (Esc)
            </button>
          </div>
        )}
        {visibleIndices.map((slotIdx) => {
          const chId = slots[slotIdx] ?? null;
          const entry = findChannelById(devices, chId);
          const offsetSec = syncEnabled ? 0 : slotIdx * 45;
          const pbStream = slotPlaybackStreams[slotIdx];
          const isMax = maximizedSlot === slotIdx;
          const isHiddenByMax = maximizedSlot !== null && !isMax;
          const isSelectableForBackup = selectingBackupSlot && Boolean(chId || slotVideoOverrides[slotIdx]);
          return (
            <div
              key={slotIdx}
              className={`relative ${
                isMax
                  ? 'absolute inset-0 z-20 w-full h-full'
                  : isHiddenByMax
                  ? 'invisible pointer-events-none'
                  : 'w-full h-full min-w-0 min-h-0'
              } overflow-hidden`}
            >
              {isSelectableForBackup && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void openBackupForSlot(slotIdx);
                  }}
                  className="absolute inset-0 z-30 border-[3px] border-[#22c55e]/85 hover:border-[#4ade80] bg-[#009944]/10 hover:bg-[#009944]/25 flex items-center justify-center transition-colors cursor-pointer group"
                >
                  <span className="px-3 py-1.5 bg-[#1f2428]/90 group-hover:bg-[#009944] text-white text-[11.5px] font-semibold rounded-[3px] shadow-lg flex items-center gap-1.5 transition-colors">
                    <Save className="w-3.5 h-3.5" />
                    <span>Selecionar quadro #{slotIdx + 1}{entry ? ` · ${entry.channel.osdName}` : ''}</span>
                  </span>
                </button>
              )}
              <CameraFeedTile
                slotIndex={slotIdx}
                channel={entry?.channel ?? null}
                deviceName={entry?.device.name}
                isSelected={selectedSlot === slotIdx}
                isMaximized={isMax}
                compact={maximizedSlot === null && split >= 16}
                showOsd={settings.showOsd}
                showBitrate={settings.showBitrateOnTile}
                mode="playback"
                playbackTimeSec={Math.max(0, currentTimeSec - offsetSec)}
                isPlaying={isPlaying}
                playbackSpeed={
                  isDesktop && slotProxiedMap[slotIdx] && Math.abs(slotEchoScaleMap[slotIdx] || 1) >= 1.5
                    ? 1
                    : speed
                }
                isMuted={muted}
                videoUrlOverride={slotVideoOverrides[slotIdx]}
                go2rtcStreamName={pbStream?.streamName}
                go2rtcPort={pbStream?.port || go2rtcPort}
                playbackStatusText={slotPlaybackStatus[slotIdx]}
                playbackReady={Boolean(slotPlaybackReady[slotIdx])}
                holdFrameUrl={holdFrameMap[slotIdx] || null}
                isDesktop={isDesktop}
                isCloudDevice={entry?.device.connectionMode === 'cloud'}
                onSelect={setSelectedSlot}
                onDoubleClick={(idx) => setMaximizedSlot((p) => (p === idx ? null : idx))}
                onVideoElement={(idx, el) => {
                  videoElsRef.current[idx] = el;
                }}
                isMp4Block={Boolean(slotMp4MetaMap[slotIdx] && slotVideoOverrides[slotIdx] === slotMp4MetaMap[slotIdx]?.url)}
                onVideoTimeUpdate={(idx, videoTime) => {
                  if (isScrubbingRef.current || mp4LoadingMapRef.current[idx]) return;
                  const meta = slotMp4MetaRef.current[idx];
                  if (!meta || idx !== selectedSlot) return;
                  const actual = Math.max(meta.startSec, Math.min(86399, meta.startSec + videoTime));
                  if (isPlaying && !allTypesEnabled) {
                    const skipped = maybeSkipMp4Gap(idx, meta, actual, speed < 0 ? -1 : 1);
                    if (skipped) return;
                  }
                  setCurrentTimeSec(actual);
                }}
                onVideoEnded={(idx) => {
                  const meta = slotMp4MetaRef.current[idx];
                  if (!meta || !isPlaying) return;
                  const dir: 1 | -1 = speed < 0 ? -1 : 1;
                  const nextSec = dir < 0 ? Math.max(0, meta.startSec - 1) : meta.endSec;
                  if (dir < 0 && meta.startSec <= 0) {
                    setIsPlaying(false);
                    return;
                  }
                  if (dir > 0 && meta.endSec >= 86399) {
                    setIsPlaying(false);
                    return;
                  }
                  if (!allTypesEnabled) {
                    const skipped = maybeSkipMp4Gap(idx, meta, nextSec, dir);
                    if (skipped) return;
                  }
                  void loadMp4BlockForSlot(idx, meta.channelId, nextSec, dir);
                }}
                onStreamPlaying={(idx) => {
                  setSlotPlaybackReady((p) => ({ ...p, [idx]: true }));
                  setHoldFrameMap((p) => ({ ...p, [idx]: null }));
                  setSlotPlaybackStatus((p) => ({ ...p, [idx]: '' }));

                  // Poll real DVR RTSP proxy telemetry so UI uses playbackRate=1 ONLY when DVR truly echoed Scale>=2!
                  const token = slotProxyTokenRef.current[idx];
                  if (isDesktop && token) {
                    const checkStats = async () => {
                      if (slotProxyTokenRef.current[idx] !== token) return;
                      let st: {
                        ok: boolean;
                        echoedScale?: number;
                        echoedRateControl?: string;
                        acceptedRateControl?: boolean;
                        attempt?: string;
                        statusCode?: number;
                        kbps?: number;
                      } | null = null;
                      if (typeof desktopBridge?.getPlaybackStats === 'function') {
                        try { st = await desktopBridge.getPlaybackStats(token); } catch { /* ignore */ }
                      } else {
                        try {
                          const r = await fetch(`/api/playback/proxy-stats?token=${encodeURIComponent(token)}`, { cache: 'no-store' });
                          if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
                            st = await r.json();
                          }
                        } catch { /* ignore */ }
                      }
                      if (!st || !st.ok || slotProxyTokenRef.current[idx] !== token) return;
                      const echo = Number(st.echoedScale) || 1;
                      const measuredRate = slotIngestRateRef.current[idx] || 0;
                      setSlotPlayDiag((p) => ({
                        ...p,
                        [idx]: {
                          attempt: st?.attempt || 'plain',
                          statusCode: st?.statusCode || 0,
                          echoedScale: echo,
                          echoedRateControl: st?.echoedRateControl || '',
                          kbps: st?.kbps || 0,
                        },
                      }));
                      if (Math.abs(echo) >= 1.5) {
                        streamScaleRef.current[idx] = echo;
                        setSlotEchoScaleMap((p) => ({ ...p, [idx]: echo }));
                        setSlotSpeedMode((p) => ({ ...p, [idx]: 'dvr' }));
                      } else if (measuredRate >= 1.3 || st.acceptedRateControl) {
                        streamScaleRef.current[idx] = 1;
                        setSlotEchoScaleMap((p) => ({ ...p, [idx]: 1 }));
                        setSlotSpeedMode((p) => ({ ...p, [idx]: 'buf' }));
                      } else {
                        streamScaleRef.current[idx] = 1;
                        setSlotEchoScaleMap((p) => ({ ...p, [idx]: 1 }));
                        setSlotSpeedMode((p) => ({ ...p, [idx]: 'lim' }));
                      }
                    };
                    checkStats();
                    window.setTimeout(checkStats, 1500);
                    window.setTimeout(checkStats, 4500);
                  }
                }}
                onStreamBufferAhead={(idx, aheadSec) => {
                  slotBufferAheadRef.current[idx] = aheadSec;
                }}
                onStreamIngestRate={(idx, rateX) => {
                  slotIngestRateRef.current[idx] = rateX;
                  setSlotIngestRateMap((p) => ({ ...p, [idx]: rateX }));
                  // Reclassify badge honestly from real measured ingest rate (after initial burst)
                  if (slotProxiedMap[idx]) {
                    const echo = slotEchoScaleMap[idx] || 1;
                    if (Math.abs(echo) >= 1.5) {
                      setSlotSpeedMode((p) => (p[idx] === 'dvr' ? p : { ...p, [idx]: 'dvr' }));
                    } else if (rateX >= 1.3) {
                      setSlotSpeedMode((p) => (p[idx] === 'buf' ? p : { ...p, [idx]: 'buf' }));
                    } else {
                      setSlotSpeedMode((p) => (p[idx] === 'lim' ? p : { ...p, [idx]: 'lim' }));
                    }
                  }
                }}
                onStreamTimeProgress={(idx, videoTime) => {
                  if (idx !== selectedSlot || !isPlaying || isScrubbingRef.current) return;
                  const baseStart = streamStartSecRef.current[idx] ?? currentTimeRef.current;
                  const echoScale = slotEchoScaleMap[idx] || 1;
                  const scaleFactor = slotProxiedMap[idx] && Math.abs(echoScale) >= 1.5 ? echoScale : 1;
                  const actualSec = Math.max(0, Math.min(86399, baseStart + videoTime * scaleFactor));
                  setCurrentTimeSec(actualSec);

                  // Strictly skip past non-matching gaps when only DM/Alarm/IVS is enabled!
                  const chAtSlot = slots[idx];
                  if (chAtSlot && !allTypesEnabled) {
                    const segs = realSegmentsMap[`${chAtSlot}_${selectedDate}`] || [];
                    const allowed = segs.filter((s) => enabledTypes[s.type]);
                    if (allowed.length > 0) {
                      const inside = allowed.find((s) => actualSec >= s.startSec - 1 && actualSec <= s.endSec + 0.5);
                      if (!inside) {
                        const nextSeg = scaleFactor < 0
                          ? [...allowed].reverse().find((s) => s.endSec < actualSec)
                          : allowed.find((s) => s.startSec > actualSec);
                        if (nextSeg) {
                          startRealPlaybackForSlot(idx, chAtSlot, scaleFactor < 0 ? nextSeg.endSec : nextSeg.startSec, true, speed);
                        } else {
                          setIsPlaying(false);
                        }
                      }
                    }
                  }
                }}
                onStreamError={(idx, reason) => {
                  setSlotPlaybackReady((p) => ({ ...p, [idx]: false }));
                  setHoldFrameMap((p) => ({ ...p, [idx]: null }));
                  setSlotPlaybackStatus((p) => ({
                    ...p,
                    [idx]: /describe|404|not found/i.test(reason)
                      ? 'Sem gravação encontrada neste horário do DVR'
                      : `Erro na gravação: ${reason}`,
                  }));
                }}
                onCloseSlot={(idx) => {
                  clearMp4BlockForSlot(idx);
                  const prevStream = activeStreamsRef.current[idx];
                  if (prevStream?.streamName) {
                    removeGo2RtcStreamDirect(prevStream.streamName, prevStream.port || go2rtcPort);
                  }
                  setSlots((p) => {
                    const c = [...p];
                    c[idx] = null;
                    return c;
                  });
                  setSlotVideoOverrides((p) => {
                    const c = { ...p };
                    delete c[idx];
                    return c;
                  });
                  setSlotPlaybackStreams((p) => {
                    const c = { ...p };
                    delete c[idx];
                    return c;
                  });
                  setSlotPlaybackReady((p) => {
                    const c = { ...p };
                    delete c[idx];
                    return c;
                  });
                  setSlotPlaybackStatus((p) => {
                    const c = { ...p };
                    delete c[idx];
                    return c;
                  });
                }}
                onSnapshot={handleSnapshot}
                onDropFile={(idx, file) => handleLoadLocalFile(file, idx)}
              />
            </div>
          );
        })}
      </div>

      {/* Transport Strip (Play, Reverse, Step, Speed, Sync, Split, Snapshot) */}
      <div className="h-[38px] shrink-0 bg-[#2b3036] border-t border-[#424b56] px-2 flex items-center justify-between gap-2 text-white overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(true);
              setSpeed((s) => (s < 0 ? (s <= -4 ? -1 : s * 2) : -1));
            }}
            className={`h-[26px] px-2 rounded-[2px] flex items-center gap-1 text-[10.5px] cursor-pointer ${
              isPlaying && speed < 0 ? 'bg-[#d97706]' : 'bg-[#3b434d] hover:bg-[#4b5563]'
            }`}
            title="Reproduzir para trás"
          >
            <Rewind className="w-3.5 h-3.5" />
            {speed < 0 && <span className="font-mono">{speed}x</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentTimeSec((t) => Math.max(0, t - 10));
            }}
            className="h-[26px] px-1.5 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] text-[10px] font-mono cursor-pointer"
          >
            -10s
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentTimeSec((t) => Math.max(0, t - 1 / 25));
            }}
            className="h-[26px] w-[26px] bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] flex items-center justify-center cursor-pointer"
            title="Frame anterior (,)"
          >
            <SkipBack className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (speed < 0 && !isPlaying) setSpeed(1);
              setIsPlaying((p) => !p);
            }}
            className="h-[28px] px-3 bg-[#009944] hover:bg-[#00b04e] rounded-[2px] flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
            title="Play / Pausar (Espaço)"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>{isPlaying ? 'Pausar' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentTimeSec((t) => Math.min(86399, t + 1 / 25));
            }}
            className="h-[26px] w-[26px] bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] flex items-center justify-center cursor-pointer"
            title="Próximo frame (.)"
          >
            <SkipForward className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentTimeSec((t) => Math.min(86399, t + 10));
            }}
            className="h-[26px] px-1.5 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] text-[10px] font-mono cursor-pointer"
          >
            +10s
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(true);
              setSpeed((s) => (Math.abs(s) >= 16 ? 1 : Math.abs(s) < 1 ? 1 : Math.abs(s) * 2));
            }}
            className="h-[26px] px-2 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] flex items-center cursor-pointer"
            title="Acelerar (])"
          >
            <FastForward className="w-3.5 h-3.5" />
          </button>
          <select
            value={Math.abs(speed)}
            onChange={(e) => {
              const mag = Number(e.target.value);
              setSpeed(speed < 0 ? -mag : mag);
            }}
            className="h-[26px] px-1 bg-[#1b1f24] border border-[#49525e] rounded-[2px] text-[10.5px] font-mono text-[#facc15] cursor-pointer"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>{speed < 0 ? `-${s}x` : `${s}x`}</option>
            ))}
          </select>
          {isDesktop && (
            <button
              type="button"
              onClick={() => {
                const chId = slots[selectedSlot];
                if (!mp4Mode) {
                  setMp4Mode(true);
                  if (chId) {
                    void loadMp4BlockForSlot(selectedSlot, chId, currentTimeRef.current, speed < 0 ? -1 : 1);
                  }
                } else {
                  setMp4Mode(false);
                  clearMp4BlockForSlot(selectedSlot);
                  setSlotSpeedMode((p) => ({ ...p, [selectedSlot]: '' }));
                  if (chId && isPlaying) {
                    attemptedPlaybackRef.current[selectedSlot] = `${chId}_${selectedDate}_rtsp`;
                    void startRealPlaybackForSlot(selectedSlot, chId, currentTimeRef.current, false, 1);
                  }
                  onNotify('Modo RTSP normal restaurado.');
                }
              }}
              disabled={Boolean(mp4LoadingMap[selectedSlot])}
              className={`h-[24px] px-2 rounded-[2px] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                mp4Mode
                  ? 'bg-[#15803d] hover:bg-[#166534] text-[#dcfce7] border border-[#22c55e]/60'
                  : 'bg-[#333b44] hover:bg-[#434d59] text-[#cbd5e1] border border-[#4f5966]'
              } disabled:opacity-60`}
              title="Baixa blocos de 2 min em MP4 local (loadfile.cgi + FFmpeg) para 1x–16x fluido e reverso real"
            >
              <span>{mp4LoadingMap[selectedSlot] ? 'MP4...' : mp4Mode ? 'MP4 ON' : 'MP4 16x'}</span>
            </button>
          )}
          {/* Easy jump by hours & direct HH:MM:SS picker (works even when paused or zoomed to 1m) */}
          <div className="relative flex items-center gap-0.5 ml-1 pl-1.5 border-l border-[#49525e]">
            <button
              type="button"
              onClick={() => jumpToTimeSec(currentTimeRef.current - 3600, true)}
              className="h-[24px] px-1.5 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] text-[10px] font-mono cursor-pointer"
              title="Voltar 1 hora"
            >
              -1h
            </button>
            <button
              type="button"
              onClick={() => {
                const total = Math.max(0, Math.min(86399, Math.floor(currentTimeRef.current)));
                setJumpH(Math.floor(total / 3600));
                setJumpM(Math.floor((total % 3600) / 60));
                setJumpS(total % 60);
                setShowJumpPopover((v) => !v);
              }}
              className="h-[24px] px-2 bg-[#1b1f24] hover:bg-[#252b33] border border-[#49525e] rounded-[2px] text-[10.5px] font-mono text-[#facc15] tabular-nums cursor-pointer"
              title="Clique para ir direto a qualquer Hora, Minuto e Segundo"
            >
              {formatTimeSec(currentTimeSec, true)}
            </button>
            <button
              type="button"
              onClick={() => jumpToTimeSec(currentTimeRef.current + 3600, true)}
              className="h-[24px] px-1.5 bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] text-[10px] font-mono cursor-pointer"
              title="Avançar 1 hora"
            >
              +1h
            </button>

            {showJumpPopover && (
              <div className="fixed z-50 bottom-[164px] left-1/2 -translate-x-1/2 w-[230px] bg-[#1e2329] border border-[#4f5966] rounded-[4px] shadow-2xl p-2.5 text-white space-y-2">
                <div className="flex items-center justify-between border-b border-white/10 pb-1">
                  <span className="text-[11px] font-bold text-[#4ade80]">Ir para horário</span>
                  <button type="button" onClick={() => setShowJumpPopover(false)} className="text-white/70 hover:text-white cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  {(
                    [
                      { label: 'Hora', val: jumpH, set: setJumpH, max: 23 },
                      { label: 'Min', val: jumpM, set: setJumpM, max: 59 },
                      { label: 'Seg', val: jumpS, set: setJumpS, max: 59 },
                    ] as const
                  ).map(({ label, val, set, max }) => (
                    <div key={label} className="flex flex-col items-center gap-0.5">
                      <span className="text-[9px] uppercase text-[#94a3b8] font-semibold">{label}</span>
                      <button
                        type="button"
                        onClick={() => set((prev) => (prev + 1) % (max + 1))}
                        className="w-full h-[18px] bg-[#333b44] hover:bg-[#434d59] rounded-t-[2px] text-[10px] cursor-pointer"
                      >
                        ▲
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={max}
                        value={String(val).padStart(2, '0')}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => {
                          const n = parseInt(e.target.value, 10);
                          if (!Number.isNaN(n)) set(Math.max(0, Math.min(max, n)));
                        }}
                        className="w-full h-[26px] bg-[#111519] text-white font-mono text-[13px] font-bold text-center border border-[#3a434e] focus:outline-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() => set((prev) => (prev - 1 + max + 1) % (max + 1))}
                        className="w-full h-[18px] bg-[#333b44] hover:bg-[#434d59] rounded-b-[2px] text-[10px] cursor-pointer"
                      >
                        ▼
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setZoomHours(24)}
                    className="h-[24px] px-2 bg-[#333b44] hover:bg-[#434d59] rounded-[2px] text-[10px] font-mono cursor-pointer"
                    title="Voltar linha do tempo para 24h"
                  >
                    Ver 24h
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = jumpH * 3600 + jumpM * 60 + jumpS;
                      setShowJumpPopover(false);
                      jumpToTimeSec(target, true);
                    }}
                    className="flex-1 h-[24px] bg-[#009944] hover:bg-[#00b04e] text-white rounded-[2px] text-[11px] font-bold cursor-pointer"
                  >
                    Ir agora
                  </button>
                </div>
              </div>
            )}
          </div>
          {isDesktop && !mp4Mode && (speed >= 2 || speed < 0) && slotSpeedMode[selectedSlot] && slotSpeedMode[selectedSlot] !== 'mp4' && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSpeedDiag((v) => !v)}
                className={`h-[22px] px-1.5 rounded-[2px] text-[9px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                  slotSpeedMode[selectedSlot] === 'dvr'
                    ? 'bg-[#14532d] text-[#86efac]'
                    : slotSpeedMode[selectedSlot] === 'buf'
                    ? 'bg-[#1e3a8a] text-[#93c5fd]'
                    : 'bg-[#78350f] text-[#fde68a]'
                }`}
                title="Clique para ver o diagnóstico real do DVR e testar variantes RTSP"
              >
                <span>
                  {slotSpeedMode[selectedSlot] === 'dvr'
                    ? 'DVR'
                    : slotSpeedMode[selectedSlot] === 'buf'
                    ? 'BUF'
                    : slotSpeedMode[selectedSlot] === 'old'
                    ? '.EXE'
                    : 'LIM'}
                </span>
                {(slotIngestRateMap[selectedSlot] || 0) > 0 && (
                  <span className="opacity-90">{slotIngestRateMap[selectedSlot].toFixed(1)}x</span>
                )}
              </button>

              {showSpeedDiag && (
                <div className="absolute bottom-[30px] left-0 z-50 w-[300px] bg-[#1e2329] border border-[#4f5966] rounded-[3px] shadow-2xl p-2.5 text-[10.5px] text-white space-y-2">
                  <div className="flex items-center justify-between border-b border-white/10 pb-1">
                    <span className="font-bold text-[#4ade80]">Diagnóstico RTSP ({speed}x)</span>
                    <button type="button" onClick={() => setShowSpeedDiag(false)} className="text-white/70 hover:text-white cursor-pointer">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#cbd5e1]">
                    <span>Taxa real:</span>
                    <strong className="text-white">{(slotIngestRateMap[selectedSlot] || 0).toFixed(2)}x</strong>
                    <span>Echo Scale:</span>
                    <strong className="text-white">{slotPlayDiag[selectedSlot]?.echoedScale ?? 1}</strong>
                    <span>Rate-Control:</span>
                    <strong className="text-white">{slotPlayDiag[selectedSlot]?.echoedRateControl || '—'}</strong>
                    <span>PLAY status:</span>
                    <strong className="text-white">{slotPlayDiag[selectedSlot]?.statusCode || '—'}</strong>
                    <span>Bitrate:</span>
                    <strong className="text-white">{slotPlayDiag[selectedSlot]?.kbps ?? 0} kbps</strong>
                    <span>Tentativa:</span>
                    <strong className="text-[#facc15] truncate">{slotPlayDiag[selectedSlot]?.attempt || playStrategy || 'auto'}</strong>
                  </div>
                  <div className="space-y-1 pt-1 border-t border-white/10">
                    <div className="text-[10px] text-[#94a3b8]">Forçar variante RTSP PLAY (salvo no PC):</div>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { id: '', label: 'Auto' },
                        { id: 'scale_only', label: 'Scale' },
                        { id: 'scale_rc_yes', label: 'Scale+RC:yes' },
                        { id: 'scale_rc_no', label: 'Scale+RC:no' },
                        { id: 'scale_onvif', label: 'ONVIF' },
                        { id: 'scale_speed_rc', label: 'Scale+Spd' },
                        { id: 'speed_rc', label: 'Speed+RC' },
                        { id: 'rc_only', label: 'RC:no' },
                        { id: 'plain', label: 'Puro' },
                      ].map((opt) => (
                        <button
                          key={opt.id || 'auto'}
                          type="button"
                          onClick={() => {
                            setPlayStrategy(opt.id);
                            try { window.localStorage.setItem('mvideo_rtsp_strategy_v1', opt.id); } catch { /* ignore */ }
                            const chId = slots[selectedSlot];
                            if (chId && isPlaying) {
                              startRealPlaybackForSlot(selectedSlot, chId, currentTimeRef.current, true, speed, opt.id);
                            }
                            onNotify(`Testando estratégia RTSP: ${opt.label}`);
                          }}
                          className={`px-1.5 py-0.5 rounded-[2px] font-mono text-[9.5px] cursor-pointer ${
                            playStrategy === opt.id
                              ? 'bg-[#009944] text-white font-bold'
                              : 'bg-[#333b44] hover:bg-[#434d59] text-[#e2e8f0]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="pt-1 border-t border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#cbd5e1]">Modo salto (se DVR travar em 1x):</span>
                    <button
                      type="button"
                      onClick={() => {
                        setJumpMode((prev) => {
                          const next = !prev;
                          onNotify(next ? 'Modo salto ativado para 2x–16x.' : 'Modo salto desativado.');
                          return next;
                        });
                      }}
                      className={`px-2 py-0.5 rounded-[2px] text-[9.5px] font-bold cursor-pointer ${
                        jumpMode ? 'bg-[#009944] text-white' : 'bg-[#333b44] text-[#e2e8f0]'
                      }`}
                    >
                      {jumpMode ? 'ATIVO' : 'OFF'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-[26px] px-2 bg-[#0078d7] hover:bg-[#0066ba] rounded-[2px] text-[10.5px] font-medium flex items-center gap-1 cursor-pointer"
            title="Abrir vídeo local (.mp4 / .webm)"
          >
            <FolderOpen className="w-3 h-3" /> Vídeo Local
          </button>
          <button
            type="button"
            onClick={() => setSyncEnabled((s) => !s)}
            className={`h-[26px] px-2 rounded-[2px] text-[10.5px] flex items-center gap-1 cursor-pointer ${
              syncEnabled ? 'bg-[#1c4d2b] text-[#7ee787]' : 'bg-[#3b434d] text-[#d1d5db]'
            }`}
          >
            {syncEnabled ? <Link2 className="w-3 h-3" /> : <Unlink className="w-3 h-3" />}
            Sync
          </button>
          <button
            type="button"
            onClick={() => setMarkInSec(currentTimeSec)}
            className={`h-[26px] px-1.5 rounded-[2px] text-[10px] font-mono cursor-pointer ${
              markInSec !== null ? 'bg-[#ca8a04]' : 'bg-[#3b434d] hover:bg-[#4b5563]'
            }`}
          >
            Início
          </button>
          <button
            type="button"
            onClick={() => setMarkOutSec(currentTimeSec)}
            className={`h-[26px] px-1.5 rounded-[2px] text-[10px] font-mono cursor-pointer ${
              markOutSec !== null ? 'bg-[#ca8a04]' : 'bg-[#3b434d] hover:bg-[#4b5563]'
            }`}
          >
            Fim
          </button>
          <button
            type="button"
            onClick={() => handleSnapshot(selectedSlot, null)}
            className="h-[26px] w-[26px] bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] flex items-center justify-center cursor-pointer"
            title="Snapshot PNG"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="h-[26px] w-[26px] bg-[#3b434d] hover:bg-[#4b5563] rounded-[2px] flex items-center justify-center cursor-pointer"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-[#f87171]" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <div className="flex bg-[#1b1f24] border border-[#49525e] rounded-[2px] overflow-hidden">
            {([1, 4, 9, 16] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setSplit(s);
                  setMaximizedSlot(null);
                }}
                className={`h-[24px] px-1.5 text-[10px] font-mono cursor-pointer ${
                  split === s ? 'bg-[#009944] text-white' : 'text-[#cbd5e1] hover:bg-white/10'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Exact Classic Light-Gray Bottom Toolbar matching Screenshot 1 */}
      <div className="h-[36px] shrink-0 bg-[#d5d8db] border-t border-[#adb3b8] px-2 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowWizard(true)}
            className="h-[26px] px-3 bg-[#f3f4f5] hover:bg-white border border-[#b0b6bc] rounded-[2px] text-[11px] font-medium text-[#1f2428] flex items-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-[#374151]" />
            <span>Nova pesquisa</span>
          </button>
          <button
            type="button"
            onClick={handleStartBackupFlow}
            className={`h-[26px] px-3 border rounded-[2px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
              selectingBackupSlot
                ? 'bg-[#009944] border-[#007a37] text-white'
                : 'bg-[#f3f4f5] hover:bg-white border-[#b0b6bc] text-[#1f2428]'
            }`}
          >
            <Save className={`w-3.5 h-3.5 ${selectingBackupSlot ? 'text-white' : 'text-[#374151]'}`} />
            <span>{selectingBackupSlot ? 'Selecione um quadro...' : 'Fazer backup de mídia'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowWizard(true)}
            className="h-[26px] px-3 bg-[#f3f4f5] hover:bg-white border border-[#b0b6bc] rounded-[2px] text-[11px] font-medium text-[#1f2428] flex items-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-[#374151]" />
            <span>Busca avançada</span>
          </button>
        </div>

        {/* Toggle Pills matching Screenshot 1: Todos, Regular, Alarme, DM, IVS, POS */}
        <div className="flex items-center gap-3 shrink-0 text-[11px] font-medium text-[#1f2428]">
          <button type="button" onClick={toggleAllTypes} className="flex items-center gap-1.5 cursor-pointer">
            <span>Todos</span>
            <span
              className={`w-[32px] h-[16px] rounded-full p-[2px] flex items-center transition-colors ${
                allTypesEnabled ? 'bg-[#111827] justify-end' : 'bg-[#9ca3af] justify-start'
              }`}
            >
              <span className="w-[12px] h-[12px] rounded-full bg-white flex items-center justify-center">
                {allTypesEnabled && <Check className="w-2.5 h-2.5 text-[#111827]" strokeWidth={3} />}
              </span>
            </span>
          </button>

          {(
            [
              ['regular', 'Regular', '#16a34a'],
              ['alarm', 'Alarme', '#dc2626'],
              ['motion', 'DM', '#eab308'],
              ['smart', 'IVS', '#ea580c'],
              ['pos', 'POS', '#6366f1'],
            ] as const
          ).map(([key, label, color]) => {
            const on = enabledTypes[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setEnabledTypes((p) => ({ ...p, [key]: !p[key] }))}
                className="flex items-center gap-1.5 cursor-pointer"
              >
                <span>{label}</span>
                <span
                  className="w-[32px] h-[16px] rounded-full p-[2px] flex items-center transition-colors"
                  style={{
                    backgroundColor: on ? color : '#9ca3af',
                    justifyContent: on ? 'flex-end' : 'flex-start',
                  }}
                >
                  <span className="w-[12px] h-[12px] rounded-full bg-white flex items-center justify-center">
                    {on && <Check className="w-2.5 h-2.5" style={{ color }} strokeWidth={3} />}
                  </span>
                </span>
              </button>
            );
          })}

          <div className="flex items-center gap-0.5 ml-2 pl-2 border-l border-[#b4b9be]">
            <button
              type="button"
              onClick={() => {
                const idx = ZOOM_OPTIONS.findIndex((z) => z.hours === zoomHours);
                setZoomHours(ZOOM_OPTIONS[Math.max(0, (idx < 0 ? 0 : idx) - 1)].hours);
              }}
              className="p-0.5 hover:bg-black/10 rounded cursor-pointer"
              title="Afastar linha do tempo"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const idx = ZOOM_OPTIONS.findIndex((z) => z.hours === zoomHours);
                setZoomHours(ZOOM_OPTIONS[Math.min(ZOOM_OPTIONS.length - 1, (idx < 0 ? 0 : idx) + 1)].hours);
              }}
              className="p-0.5 hover:bg-black/10 rounded cursor-pointer"
              title="Aproximar linha do tempo"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={() => setCurrentTimeSec((t) => Math.max(0, t - 60))} className="p-0.5 hover:bg-black/10 rounded cursor-pointer"><ChevronLeft className="w-3.5 h-3.5" /></button>
            <button type="button" onClick={() => setCurrentTimeSec((t) => Math.min(86399, t + 60))} className="p-0.5 hover:bg-black/10 rounded cursor-pointer"><ChevronRight className="w-3.5 h-3.5" /></button>
          </div>
        </div>
      </div>

      {/* Honest, dismissible banner showing exact installed EXE engine version vs UI v1.4.6 */}
      {isDesktop && !bannerDismissed && (needsExeForIndex || needsExeForSpeed) && (
        <div className="shrink-0 px-3 py-1 bg-[#78350f] text-[#fef3c7] border-t border-[#92400e] text-[10.5px] font-medium flex items-center justify-between gap-2">
          <span>
            {needsExeForSpeed
              ? <>Motor do <strong>.EXE{exeVersion ? ` (v${exeVersion})` : ''}</strong> está antigo para <strong>MP4 1x–16x</strong>. Gere o novo <strong>.EXE v1.4.6</strong> pelo <strong>GERAR-EXE.bat</strong> e instale <strong>por cima uma única vez</strong> (sem desinstalar).</>
              : <>Motor do <strong>.EXE{exeVersion ? ` (v${exeVersion})` : ''}</strong> precisa ser atualizado para <strong>v1.4.6</strong> (canal correto, progresso real, salvar DVRs e MP4 16x).</>}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenUpdates && (
              <button
                type="button"
                onClick={onOpenUpdates}
                className="px-2 py-0.5 bg-[#009944] hover:bg-[#007a37] text-white text-[10px] font-semibold rounded-[2px] cursor-pointer"
              >
                Abrir Atualizar
              </button>
            )}
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="p-0.5 hover:bg-white/15 rounded cursor-pointer"
              title="Ocultar aviso"
              aria-label="Ocultar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* High-DPI 24h Canvas Timeline */}
      <Timeline24h
        currentTimeSec={currentTimeSec}
        segmentsByChannel={segmentsByChannel}
        enabledTypes={enabledTypes}
        zoomHours={zoomHours}
        loading={loadingRecordings}
        onZoomChange={setZoomHours}
        onSeek={(sec, isScrubbing) => {
          isScrubbingRef.current = isScrubbing;
          setCurrentTimeSec(sec);
          if (isScrubbing) {
            // Instant live scrub preview when dragging inside an already-loaded MP4 block
            const meta = slotMp4MetaRef.current[selectedSlot];
            if (meta && slotVideoOverrides[selectedSlot] === meta.url && sec >= meta.startSec && sec < meta.endSec - 0.2) {
              const v = videoElsRef.current[selectedSlot];
              if (v && v.readyState >= 1) {
                try { v.currentTime = Math.max(0, sec - meta.startSec); } catch { /* ignore */ }
              }
            }
            return;
          }
          jumpToTimeSec(sec, true);
        }}
        markInSec={markInSec}
        markOutSec={markOutSec}
      />

      {/* Exact 3-Step Buscar Gravação Modal matching Screenshot 1 */}
      {showWizard && (
        <div className="absolute inset-0 z-40 bg-black/25 flex items-center justify-center p-4">
          <div className="w-full max-w-[660px] bg-[#d4d6d8] border border-[#7c848d] rounded-[4px] shadow-2xl overflow-visible text-[#20262b]">
            {/* Modal Title Bar */}
            <div className="h-[30px] bg-[#3f444a] border-b-[2px] border-[#009944] rounded-t-[3px] px-3 flex items-center justify-between text-white">
              <div className="w-4" />
              <span className="text-[12px] font-semibold">Buscar Gravação</span>
              <button
                type="button"
                onClick={() => setShowWizard(false)}
                className="text-white/75 hover:text-white cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 3 Steps Columns */}
            <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#b4b8bc] px-4 py-5 bg-[#d4d6d8]">
              {/* Passo 01 */}
              <div className="flex flex-col items-center px-3 pb-4 md:pb-0">
                <div className="w-[74px] h-[74px] rounded-full border-[5px] border-[#eef0f2] flex flex-col items-center justify-center text-white bg-[#cfd2d5] mb-2">
                  <span className="text-[10px] font-semibold leading-none text-[#f4f6f8]">Passo</span>
                  <span className="text-[24px] font-bold leading-none mt-0.5">01</span>
                </div>
                <div className="text-[12.5px] font-semibold text-[#3f464d] mb-3 text-center">
                  Canais Desejados
                </div>
                <div className="w-full flex items-center bg-[#636b72] h-[24px] mb-1">
                  <input
                    type="text"
                    value={wizardSearch}
                    onChange={(e) => setWizardSearch(e.target.value)}
                    placeholder="Buscar"
                    className="flex-1 min-w-0 bg-transparent px-2 text-[11px] text-white placeholder:text-white/75 focus:outline-none"
                  />
                  <Search className="w-3.5 h-3.5 text-white mr-1.5" />
                </div>
                <div className="w-full h-[210px] overflow-y-auto vms-scroll bg-white border border-[#9fa6ad] p-1.5 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold text-[#22272c] mb-1">
                    <span className="w-[13px] h-[13px] border-[1.5px] border-[#6b7280] rounded-[2px] inline-block bg-white shrink-0" />
                    <span>Grupo Padrão</span>
                  </div>
                  {filteredWizardDevices.length === 0 ? (
                    <div className="p-3 text-center text-[10.5px] text-[#6b7280]">
                      Nenhum dispositivo cadastrado ainda. Adicione um DVR/NVR na aba Dispositivos.
                    </div>
                  ) : (
                    filteredWizardDevices.map((dev) => {
                      const isExp = !!wizardExpandedDevs[dev.id];
                      const allChecked =
                        dev.channels.length > 0 &&
                        dev.channels.every((c) => wizardSelectedIds.includes(c.id));
                      return (
                        <div key={dev.id} className="pl-2">
                          <div className="flex items-center gap-1.5 py-[2px]">
                            <button
                              type="button"
                              onClick={() => setWizardExpandedDevs((p) => ({ ...p, [dev.id]: !p[dev.id] }))}
                              title={isExp ? 'Recolher canais' : 'Expandir canais'}
                              aria-label={isExp ? 'Recolher canais' : 'Expandir canais'}
                              className="w-[14px] h-[14px] shrink-0 flex items-center justify-center rounded-[2px] border border-[#9ca3af] bg-white hover:border-[#009944] hover:text-[#009944] hover:bg-[#f0fdf4] text-[#4b5563] text-[11px] font-bold leading-none cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#009944] transition-colors"
                            >
                              {isExp ? '−' : '+'}
                            </button>
                            <input
                              type="checkbox"
                              checked={allChecked}
                              onChange={() => toggleWizardDeviceAll(dev)}
                            />
                            <Server className="w-3 h-3 text-[#6b7280] shrink-0" />
                            <span className="truncate font-medium text-[#1f2937]">{dev.name}</span>
                          </div>
                          {isExp && (
                            <div className="pl-6">
                              {dev.channels.map((ch) => (
                                <label key={ch.id} className="flex items-center gap-1.5 py-[1.5px] cursor-pointer hover:bg-[#f3f4f6] rounded-[2px] px-1 -ml-1">
                                  <input
                                    type="checkbox"
                                    checked={wizardSelectedIds.includes(ch.id)}
                                    onChange={() => toggleWizardChannel(ch.id)}
                                  />
                                  <span className="truncate text-[#374151]">{ch.name}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Passo 02 */}
              <div className="flex flex-col items-center px-3 py-4 md:py-0">
                <div className="w-[74px] h-[74px] rounded-full border-[5px] border-[#eef0f2] flex flex-col items-center justify-center text-white bg-[#cfd2d5] mb-2">
                  <span className="text-[10px] font-semibold leading-none text-[#f4f6f8]">Passo</span>
                  <span className="text-[24px] font-bold leading-none mt-0.5">02</span>
                </div>
                <div className="text-[12.5px] font-semibold text-[#3f464d] mb-3 text-center">
                  Definir origem, data e hora desejada
                </div>
                <div className="w-full space-y-3 text-[11px]">
                  <div className="space-y-1">
                    <div className="font-semibold text-[#3f464d]">Origem da gravação</div>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="rec-origin"
                        checked
                        readOnly
                        className="accent-[#1f2937]"
                      />
                      <span>Dispositivo</span>
                    </label>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="font-semibold text-[#3f464d]">Horário de início</span>
                    <DvrCalendarPicker
                      value={wizardStartDate}
                      onChange={setWizardStartDate}
                      recordedDays={recordedDays}
                      loadingDays={loadingCalendarDays}
                      statusNotice={calendarNotice}
                      onMonthChange={loadCalendarMonthDays}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="font-semibold text-[#3f464d]">Horário final</span>
                    <DvrCalendarPicker
                      value={wizardEndDate}
                      onChange={setWizardEndDate}
                      recordedDays={recordedDays}
                      loadingDays={loadingCalendarDays}
                      statusNotice={calendarNotice}
                      onMonthChange={loadCalendarMonthDays}
                    />
                  </div>
                </div>
              </div>

              {/* Passo 03 */}
              <div className="flex flex-col items-center px-3 pt-4 md:pt-0">
                <div className="w-[74px] h-[74px] rounded-full border-[5px] border-[#eef0f2] flex flex-col items-center justify-center text-white bg-[#cfd2d5] mb-2">
                  <span className="text-[10px] font-semibold leading-none text-[#f4f6f8]">Passo</span>
                  <span className="text-[24px] font-bold leading-none mt-0.5">03</span>
                </div>
                <div className="text-[12.5px] font-semibold text-[#3f464d] mb-3 text-center">
                  Definir tipo de gravação e qualidade de imagem
                </div>

                <div className="w-full space-y-3 text-[11px]">
                  <div className="space-y-1">
                    <div className="font-semibold text-[#3f464d]">Tipo de gravação</div>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={allTypesEnabled} onChange={toggleAllTypes} className="accent-[#009944]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-black inline-block" />
                      <span>Todos</span>
                    </label>
                    {(
                      [
                        ['regular', 'Regular', '#16a34a'],
                        ['alarm', 'Alarme', '#dc2626'],
                        ['motion', 'Detecção de movimento', '#eab308'],
                        ['smart', 'Inteligências de vídeo', '#ea580c'],
                        ['pos', 'POS', '#6366f1'],
                      ] as const
                    ).map(([key, label, color]) => (
                      <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enabledTypes[key]}
                          onChange={() => setEnabledTypes((p) => ({ ...p, [key]: !p[key] }))}
                          className="accent-[#009944]"
                        />
                        <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: color }} />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="space-y-1">
                    <div className="font-semibold text-[#3f464d]">Tipo de Stream</div>
                    {(
                      [
                        ['both', 'Ambos Streams'],
                        ['main', 'Stream Principal'],
                        ['extra', 'Stream Extra'],
                      ] as const
                    ).map(([val, label]) => (
                      <label key={val} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="stream-type"
                          checked={wizardStream === val}
                          onChange={() => setWizardStream(val)}
                          className="accent-[#1f2937]"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer buttons */}
            <div className="px-4 py-2.5 bg-[#cfd2d5] border-t border-[#b4b8bc] flex justify-end gap-2">
              <button
                type="button"
                onClick={handleWizardSubmit}
                className="px-5 py-1.5 bg-[#f4f5f6] hover:bg-white border border-[#9fa6ad] text-[11.5px] font-medium rounded-[2px] cursor-pointer"
              >
                Buscar
              </button>
              <button
                type="button"
                onClick={() => setShowWizard(false)}
                className="px-4 py-1.5 bg-[#e6e8ea] hover:bg-white border border-[#9fa6ad] text-[11.5px] font-medium rounded-[2px] cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
      {backupTarget && (
        <MediaBackupModal
          slotIndex={backupTarget.slotIdx}
          cameraLabel={backupTarget.cameraLabel}
          dateLabel={formatDateBR(selectedDate)}
          frameDataUrl={backupTarget.frameDataUrl}
          initialStartSec={markInSec ?? Math.max(0, currentTimeSec - 30)}
          initialEndSec={markOutSec ?? Math.min(86399, currentTimeSec + 30)}
          suggestedVideoFilename={`backup_${backupTarget.cameraLabel.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${selectedDate}.mp4`}
          onClose={() => setBackupTarget(null)}
          onSaveImage={async ({ dataUrl, filename, cropped, width, height, fileHandle }) => {
            const saved = await saveDataUrlWithDialog(dataUrl, filename, {
              title: 'Onde deseja salvar a imagem PNG?',
              mimeType: 'image/png',
              filterName: 'Imagem PNG',
              extensions: ['png'],
              existingHandle: fileHandle,
            });
            if (saved.canceled) return;
            if (!saved.ok) {
              const errMsg = saved.error || 'Falha ao salvar imagem PNG.';
              onNotify(errMsg);
              return { ok: false, error: errMsg };
            }
            onAddMediaClip({
              title: `${cropped ? 'Área selecionada' : 'Quadro'} ${backupTarget.channelOsd} (${formatTimeSec(currentTimeSec)})`,
              channelName: backupTarget.cameraLabel,
              kind: 'snapshot',
              sizeLabel: `${width}×${height} PNG`,
              thumbnailUrl: dataUrl,
            });
            setBackupTarget(null);
            onNotify(`PNG salvo em: ${saved.filePath || filename}`);
            return { ok: true };
          }}
          onSaveVideoPc={async ({ startSec, endSec, thumbnailUrl, cropped, fileHandle, chosenFilename }) => {
            const entry = findChannelById(devices, slots[backupTarget.slotIdx] ?? null);
            const dur = Math.round(endSec - startSec);
            if (!entry) {
              const errMsg = 'Selecione um canal de DVR conectado para baixar o vídeo.';
              onNotify(errMsg);
              return { ok: false, error: errMsg };
            }
            const safeCam = backupTarget.cameraLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
            const defaultFilename =
              chosenFilename ||
              `backup_${safeCam}_${selectedDate}_${formatTimeSec(startSec).replace(/:/g, '-')}_a_${formatTimeSec(endSec).replace(/:/g, '-')}.mp4`;
            const host = entry.device.connectionMode === 'alt_ip' && entry.device.altIp ? entry.device.altIp : entry.device.ip;
            const wantsDav = defaultFilename.toLowerCase().endsWith('.dav');

            // Preferred path: folder already chosen immediately via Windows Explorer picker -> download fast & stream straight to disk
            if (fileHandle) {
              let prepRes: { ok: boolean; url?: string; bytes?: number; format?: string; notSupported?: boolean; error?: string } | null = null;
              if (desktopBridge?.prepareDvrClip) {
                prepRes = await desktopBridge.prepareDvrClip({
                  ip: host,
                  webPort: entry.device.webPort || 80,
                  username: entry.device.username || 'admin',
                  password: entry.device.password || '',
                  channel: entry.channel.number,
                  date: selectedDate,
                  startSec,
                  endSec,
                  subtype: 0,
                  format: wantsDav ? 'dav' : 'mp4',
                });
              }

              // Seamless fallback for older .EXE builds without /api/mvideo/prepare-dvr-clip
              if ((!prepRes || prepRes.notSupported) && desktopBridge?.preparePlaybackMp4 && !wantsDav && dur <= 600) {
                let fb = await desktopBridge.preparePlaybackMp4({
                  ip: host,
                  webPort: entry.device.webPort || 80,
                  username: entry.device.username || 'admin',
                  password: entry.device.password || '',
                  channel: entry.channel.number,
                  date: selectedDate,
                  startSec,
                  durationSec: dur,
                  subtype: 0,
                });
                if (!fb.ok) {
                  fb = await desktopBridge.preparePlaybackMp4({
                    ip: host,
                    webPort: entry.device.webPort || 80,
                    username: entry.device.username || 'admin',
                    password: entry.device.password || '',
                    channel: entry.channel.number,
                    date: selectedDate,
                    startSec,
                    durationSec: dur,
                    subtype: 1,
                  });
                }
                prepRes = fb;
              }

              if (!prepRes) {
                const errMsg = 'Atualize o .EXE pelo atualizador para baixar vídeos direto do DVR.';
                onNotify(errMsg);
                return { ok: false, error: errMsg };
              }
              if (!prepRes.ok || !prepRes.url) {
                const errMsg = prepRes.error || 'Falha ao baixar vídeo do DVR.';
                onNotify(errMsg);
                return { ok: false, error: errMsg };
              }

              const writeRes = await streamUrlToFileHandle(fileHandle, prepRes.url);
              if (!writeRes.ok) {
                const errMsg = writeRes.error || 'Falha ao gravar vídeo no computador.';
                onNotify(errMsg);
                return { ok: false, error: errMsg };
              }
              const finalBytes = writeRes.bytes || prepRes.bytes || 0;
              const mb = finalBytes ? `${(finalBytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1.2, dur * 0.14).toFixed(1)} MB`;
              onAddMediaClip({
                title: `${cropped ? 'Recorte' : 'Vídeo'} ${backupTarget.channelOsd} (${formatTimeSec(startSec)}–${formatTimeSec(endSec)})`,
                channelName: backupTarget.cameraLabel,
                kind: 'clip',
                durationSec: dur,
                sizeLabel: mb,
                thumbnailUrl,
              });
              setMarkInSec(null);
              setMarkOutSec(null);
              setBackupTarget(null);
              onNotify(`Vídeo salvo em: ${writeRes.filePath || defaultFilename} (${mb})`);
              return { ok: true };
            }

            if (!desktopBridge?.downloadDvrClip) {
              const errMsg = 'Para baixar o vídeo direto do DVR escolhendo a pasta no PC, atualize o .EXE pelo atualizador.';
              onNotify(errMsg);
              return { ok: false, error: errMsg };
            }
            onNotify('Escolha onde salvar o vídeo e aguarde o download do DVR...');
            const res = await desktopBridge.downloadDvrClip({
              ip: host,
              webPort: entry.device.webPort || 80,
              username: entry.device.username || 'admin',
              password: entry.device.password || '',
              channel: entry.channel.number,
              date: selectedDate,
              startSec,
              endSec,
              subtype: 0,
              defaultFilename,
            });
            if (res.canceled) return;
            if (!res.ok) {
              const errMsg = res.error || 'Falha ao baixar vídeo do DVR.';
              onNotify(errMsg);
              return { ok: false, error: errMsg };
            }
            const mb = res.bytes ? `${(res.bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1.2, dur * 0.14).toFixed(1)} MB`;
            onAddMediaClip({
              title: `${cropped ? 'Recorte' : 'Vídeo'} ${backupTarget.channelOsd} (${formatTimeSec(startSec)}–${formatTimeSec(endSec)})`,
              channelName: backupTarget.cameraLabel,
              kind: 'clip',
              durationSec: dur,
              sizeLabel: mb,
              thumbnailUrl,
            });
            setMarkInSec(null);
            setMarkOutSec(null);
            setBackupTarget(null);
            onNotify(`Vídeo salvo em: ${res.filePath || defaultFilename} (${mb})`);
            return { ok: true };
          }}
          onSaveClip={({ startSec, endSec, thumbnailUrl, cropped }) => {
            const dur = Math.round(endSec - startSec);
            onAddMediaClip({
              title: `${cropped ? 'Recorte' : 'Backup'} ${backupTarget.channelOsd} (${formatTimeSec(startSec)}–${formatTimeSec(endSec)})`,
              channelName: backupTarget.cameraLabel,
              kind: 'clip',
              durationSec: dur,
              sizeLabel: `${Math.max(1.2, dur * 0.14).toFixed(1)} MB`,
              thumbnailUrl,
            });
            setMarkInSec(null);
            setMarkOutSec(null);
            setBackupTarget(null);
            onNotify(`Backup de mídia salvo (${formatDuration(dur)}) na aba Mídia.`);
          }}
        />
      )}
    </div>
  );
};
