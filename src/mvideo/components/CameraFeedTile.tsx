import React, { memo, useEffect, useRef } from 'react';
import { Camera, Loader2, Maximize2, Minimize2, PlayCircle, X } from 'lucide-react';
import { Channel, PtzTransform } from '../types/vms';
import { getDesktopBridge } from '../utils/desktopBridge';
import { Go2RtcPlayer } from './Go2RtcPlayer';

interface CameraFeedTileProps {
  slotIndex: number;
  channel: Channel | null;
  deviceName?: string;
  isSelected: boolean;
  isMaximized?: boolean;
  compact: boolean;
  showOsd: boolean;
  showBitrate: boolean;
  timestampText?: string;
  ptz?: PtzTransform;
  mode?: 'live' | 'playback';
  playbackTimeSec?: number;
  isPlaying?: boolean;
  playbackSpeed?: number;
  isMuted?: boolean;
  videoUrlOverride?: string;
  streamIframeUrl?: string;
  go2rtcStreamName?: string;
  hdStreamName?: string;
  go2rtcPort?: number;
  playbackStatusText?: string;
  liveSnapshotUrl?: string;
  isDesktop?: boolean;
  isCloudDevice?: boolean;
  onSelect: (slotIndex: number) => void;
  onDoubleClick: (slotIndex: number) => void;
  onCloseSlot?: (slotIndex: number) => void;
  onContextMenu?: (e: React.MouseEvent, slotIndex: number) => void;
  onSnapshot?: (slotIndex: number, videoEl: HTMLVideoElement | null) => void;
  onInstantReplay?: (channel: Channel) => void;
  onDropChannel?: (slotIndex: number, channelId: string) => void;
  onDropFile?: (slotIndex: number, file: File) => void;
  onOpenUpdates?: () => void;
  onStreamPlaying?: (slotIndex: number) => void;
  onStreamError?: (slotIndex: number, reason: string) => void;
  onStreamTimeProgress?: (slotIndex: number, videoCurrentTime: number) => void;
  onStreamBufferAhead?: (slotIndex: number, aheadSec: number) => void;
  onStreamIngestRate?: (slotIndex: number, rateX: number) => void;
  playbackReady?: boolean;
  holdFrameUrl?: string | null;
  onVideoElement?: (slotIndex: number, el: HTMLVideoElement | null) => void;
  isMp4Block?: boolean;
  onVideoTimeUpdate?: (slotIndex: number, currentTime: number, duration: number) => void;
  onVideoEnded?: (slotIndex: number) => void;
  onLiveHealthChange?: (channelId: string, state: 'live' | 'black') => void;
  isTabActive?: boolean;
}

let sharedProbeCanvas: HTMLCanvasElement | null = null;
let sharedProbeCtx: CanvasRenderingContext2D | null = null;

function isSourceBlackFrame(source: HTMLVideoElement | HTMLImageElement, srcW: number, srcH: number): boolean | null {
  if (!srcW || !srcH || srcW < 16 || srcH < 16) return null;
  try {
    if (!sharedProbeCanvas) {
      sharedProbeCanvas = document.createElement('canvas');
      sharedProbeCanvas.width = 16;
      sharedProbeCanvas.height = 9;
      sharedProbeCtx = sharedProbeCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!sharedProbeCtx) return null;
    // Sample only the center 70% to ignore corner OSD text (CANAL LIVRE, Intelbras, timestamps)
    const sx = srcW * 0.15;
    const sy = srcH * 0.15;
    const sw = srcW * 0.7;
    const sh = srcH * 0.7;
    sharedProbeCtx.drawImage(source, sx, sy, sw, sh, 0, 0, 16, 9);
    const data = sharedProbeCtx.getImageData(0, 0, 16, 9).data;
    const count = 16 * 9;
    let sum = 0;
    let sumSq = 0;
    let maxLuma = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += luma;
      sumSq += luma * luma;
      if (luma > maxLuma) maxLuma = luma;
    }
    const avg = sum / count;
    const variance = Math.max(0, sumSq / count - avg * avg);
    // Strict night-safe threshold: pure DVR black/video-loss frame has near-zero center brightness & contrast
    return avg < 6 && maxLuma < 24 && variance < 10;
  } catch {
    return null;
  }
}

export const CameraFeedTile = memo<CameraFeedTileProps>(
  ({
    slotIndex,
    channel,
    deviceName,
    isSelected,
    isMaximized = false,
    compact,
    showOsd,
    showBitrate,
    ptz,
    mode = 'live',
    playbackTimeSec = 0,
    isPlaying = false,
    playbackSpeed = 1,
    isMuted = true,
    videoUrlOverride,
    streamIframeUrl,
    go2rtcStreamName,
    hdStreamName,
    go2rtcPort = 1984,
    playbackStatusText,
    liveSnapshotUrl,
    isDesktop = false,
    isCloudDevice = false,
    onSelect,
    onDoubleClick,
    onCloseSlot,
    onContextMenu,
    onSnapshot,
    onInstantReplay,
    onDropChannel,
    onDropFile,
    onOpenUpdates,
    onStreamPlaying,
    onStreamError,
    onStreamTimeProgress,
    onStreamBufferAhead,
    onStreamIngestRate,
    playbackReady = false,
    holdFrameUrl = null,
    onVideoElement,
    isMp4Block = false,
    onVideoTimeUpdate,
    onVideoEnded,
    onLiveHealthChange,
    isTabActive = true,
  }) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const hdVideoRef = useRef<HTMLVideoElement | null>(null);
    const [hdReady, setHdReady] = React.useState(false);
    const seekRafRef = useRef<number | null>(null);
    const pendingTimeRef = useRef<number | null>(null);
    const blackStreakRef = useRef(0);
    const lastHealthRef = useRef<'live' | 'black' | null>(null);
    const onLiveHealthRef = useRef(onLiveHealthChange);
    onLiveHealthRef.current = onLiveHealthChange;

    const reportHealth = React.useCallback(
      (state: 'live' | 'black') => {
        if (!channel?.id || !onLiveHealthRef.current) return;
        if (lastHealthRef.current === state) return;
        lastHealthRef.current = state;
        onLiveHealthRef.current(channel.id, state);
      },
      [channel?.id]
    );

    useEffect(() => {
      blackStreakRef.current = 0;
      lastHealthRef.current = null;
    }, [channel?.id, go2rtcStreamName]);

    // Periodic ultra-lightweight center-frame check to auto-move black / CANAL LIVRE streams to the end.
    // Pauses automatically when the Live View tab is hidden and backs off to 10s once confirmed live.
    useEffect(() => {
      if (!isTabActive || mode !== 'live' || !go2rtcStreamName || !channel?.id || !onLiveHealthChange) return;
      let timer: number | null = null;
      let disposed = false;
      const scheduleNext = (delayMs: number) => {
        if (disposed) return;
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(runProbe, delayMs);
      };
      const runProbe = () => {
        if (disposed) return;
        const el = (hdReady && hdVideoRef.current) ? hdVideoRef.current : videoRef.current;
        if (!el || el.readyState < 2 || !el.videoWidth || !el.videoHeight) {
          scheduleNext(2200);
          return;
        }
        const isBlack = isSourceBlackFrame(el, el.videoWidth, el.videoHeight);
        if (isBlack === null) {
          scheduleNext(3500);
          return;
        }
        if (isBlack) {
          blackStreakRef.current += 1;
          if (blackStreakRef.current >= 2) {
            reportHealth('black');
            scheduleNext(5000);
            return;
          }
          scheduleNext(1400);
          return;
        }
        blackStreakRef.current = 0;
        reportHealth('live');
        // Confirmed live cameras only need gentle 10s checks (saves canvas/CPU on 16-64 grids)
        scheduleNext(10000);
      };
      timer = window.setTimeout(runProbe, 900);
      return () => {
        disposed = true;
        if (timer !== null) window.clearTimeout(timer);
      };
    }, [isTabActive, mode, go2rtcStreamName, channel?.id, onLiveHealthChange, hdReady, reportHealth]);

    useEffect(() => {
      setHdReady(false);
    }, [hdStreamName]);

    const activeVideoUrl = videoUrlOverride || channel?.streamUrl;

    // Coalesced ultra-smooth seeking: never floods decoder when user drags timeline quickly!
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !activeVideoUrl || mode !== 'playback') return;

      const targetRate = Math.max(0.25, Math.min(16, Math.abs(playbackSpeed)));
      if (video.playbackRate !== targetRate) {
        try {
          video.playbackRate = targetRate;
        } catch {
          // ignore unsupported rate
        }
      }

      if (isPlaying && playbackSpeed > 0) {
        if (video.paused) {
          video.play().catch(() => {});
        }
      } else {
        if (!video.paused) {
          video.pause();
        }
      }
    }, [activeVideoUrl, mode, isPlaying, playbackSpeed]);

    // Recover MP4 playback surface automatically if window is dragged across 2 monitors
    useEffect(() => {
      if (!activeVideoUrl || mode !== 'playback') return;
      const resumeVideo = () => {
        const v = videoRef.current;
        if (!v) return;
        try {
          if (v.readyState >= 1) {
            v.currentTime = v.currentTime;
          }
          if (isPlaying && playbackSpeed > 0 && v.paused) {
            v.play().catch(() => {});
          }
        } catch { /* ignore */ }
      };
      const onVis = () => {
        if (!document.hidden) resumeVideo();
      };
      const bridge = getDesktopBridge();
      const offMove = bridge?.onWindowMoved ? bridge.onWindowMoved(resumeVideo) : undefined;
      window.addEventListener('resize', resumeVideo);
      document.addEventListener('visibilitychange', onVis);
      return () => {
        offMove?.();
        window.removeEventListener('resize', resumeVideo);
        document.removeEventListener('visibilitychange', onVis);
      };
    }, [activeVideoUrl, mode, isPlaying, playbackSpeed]);

    // Smooth reverse playback for local MP4 blocks (Chromium <video> has no negative playbackRate)
    useEffect(() => {
      if (!isMp4Block || !isPlaying || playbackSpeed >= 0 || !activeVideoUrl) return;
      let rafId = 0;
      let last = performance.now();
      const stepBack = (now: number) => {
        const dt = Math.min(0.25, (now - last) / 1000);
        last = now;
        const v = videoRef.current;
        if (v && Number.isFinite(v.duration) && v.duration > 0) {
          const next = v.currentTime - dt * Math.abs(playbackSpeed);
          if (next <= 0.05) {
            try { v.currentTime = 0; } catch { /* ignore */ }
            onVideoEnded?.(slotIndex);
            return;
          }
          try { v.currentTime = next; } catch { /* ignore */ }
        }
        rafId = window.requestAnimationFrame(stepBack);
      };
      rafId = window.requestAnimationFrame(stepBack);
      return () => window.cancelAnimationFrame(rafId);
    }, [isMp4Block, isPlaying, playbackSpeed, activeVideoUrl, slotIndex, onVideoEnded]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video || !activeVideoUrl || mode !== 'playback' || isMp4Block) return;
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;

      const target = ((playbackTimeSec % video.duration) + video.duration) % video.duration;
      const drift = Math.abs(video.currentTime - target);
      if (drift < (isPlaying ? 0.35 : 0.04)) return;

      pendingTimeRef.current = target;
      if (seekRafRef.current === null) {
        seekRafRef.current = window.requestAnimationFrame(() => {
          seekRafRef.current = null;
          const v = videoRef.current;
          const t = pendingTimeRef.current;
          if (!v || t === null) return;
          if (typeof (v as HTMLVideoElement & { fastSeek?: (n: number) => void }).fastSeek === 'function' && Math.abs(playbackSpeed) >= 2) {
            try {
              (v as HTMLVideoElement & { fastSeek: (n: number) => void }).fastSeek(t);
              return;
            } catch {
              // fallback to currentTime
            }
          }
          try {
            v.currentTime = t;
          } catch {
            // ignore seek error before metadata
          }
        });
      }
    }, [playbackTimeSec, activeVideoUrl, mode, isPlaying, playbackSpeed, isMp4Block]);

    useEffect(() => {
      return () => {
        if (seekRafRef.current !== null) {
          window.cancelAnimationFrame(seekRafRef.current);
        }
      };
    }, []);

    const handleDragOver = (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };

    const handleDrop = (e: React.DragEvent) => {
      e.preventDefault();
      const channelId = e.dataTransfer.getData('text/channel-id');
      if (channelId && onDropChannel) {
        onDropChannel(slotIndex, channelId);
        return;
      }
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && onDropFile) {
        const file = e.dataTransfer.files[0];
        if (file.type.startsWith('video/')) {
          onDropFile(slotIndex, file);
        }
      }
    };

    // Subtle simulated playback light/motion pulse tied deterministically to playbackTimeSec
    const playbackPanShift =
      mode === 'playback' && channel?.status === 'online'
        ? Math.sin(playbackTimeSec * 0.12 + slotIndex) * 1.4
        : 0;
    const playbackBrightness =
      mode === 'playback' && channel?.status === 'online'
        ? 0.85 + 0.18 * Math.sin(((playbackTimeSec / 86400) * Math.PI))
        : 1;

    const baseScale = channel?.imageScale ?? 1;
    const zoom = ptz?.zoom ?? 1;
    const panX = (ptz?.panX ?? 0) + playbackPanShift;
    const panY = ptz?.panY ?? 0;
    const flipX = channel?.imageFlip ? -1 : 1;

    const transformStyle: React.CSSProperties = {
      transform: `scale(${baseScale * zoom}) scaleX(${flipX}) translate3d(${panX}%, ${panY}%, 0)`,
      filter: `${channel?.imageFilter || ''} brightness(${playbackBrightness.toFixed(2)})`.trim() || undefined,
    };

    const liveSnapshotStyle: React.CSSProperties =
      zoom !== 1 || panX !== 0 || panY !== 0
        ? { transform: `scale(${zoom}) translate3d(${panX}%, ${panY}%, 0)` }
        : {};

    return (
      <div
        onClick={() => onSelect(slotIndex)}
        onDoubleClick={() => onDoubleClick(slotIndex)}
        onContextMenu={(e) => {
          if (onContextMenu) {
            e.preventDefault();
            onContextMenu(e, slotIndex);
          }
        }}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        className={`group relative w-full h-full overflow-hidden border border-[#4a5562] select-none transition-none ${
          !channel
            ? 'bg-[#62707e]'
            : channel.status === 'searching'
            ? 'bg-[#62707e]'
            : 'bg-black'
        } ${isSelected ? 'tile-selected z-10' : ''}`}
      >
        {/* Empty Slate Cell */}
        {!channel && !activeVideoUrl && !go2rtcStreamName && !streamIframeUrl && !liveSnapshotUrl && (
          <div className="w-full h-full" />
        )}

        {/* Zero-iframe Native go2rtc MSE Live & Playback Stream (full-bleed, no scrollbars, no controls, no badge) */}
        {go2rtcStreamName && (
          <div className="relative w-full h-full bg-black overflow-hidden">
            <Go2RtcPlayer
              streamName={go2rtcStreamName}
              port={go2rtcPort}
              paused={mode === 'playback' ? !isPlaying : false}
              muted={isMuted}
              playbackRate={mode === 'playback' ? playbackSpeed : 1}
              style={liveSnapshotStyle}
              onPlaying={() => {
                onStreamPlaying?.(slotIndex);
                if (mode === 'live' && videoRef.current && videoRef.current.videoWidth > 0) {
                  const isBlack = isSourceBlackFrame(videoRef.current, videoRef.current.videoWidth, videoRef.current.videoHeight);
                  if (isBlack === false) {
                    blackStreakRef.current = 0;
                    reportHealth('live');
                  } else if (isBlack === true) {
                    blackStreakRef.current += 1;
                    if (blackStreakRef.current >= 2) reportHealth('black');
                  }
                }
              }}
              onError={(reason) => {
                onStreamError?.(slotIndex, reason);
                if (mode === 'live') reportHealth('black');
              }}
              onTimeProgress={(vt) => onStreamTimeProgress?.(slotIndex, vt)}
              onBufferAhead={(ahead) => onStreamBufferAhead?.(slotIndex, ahead)}
              onIngestRate={(rate) => onStreamIngestRate?.(slotIndex, rate)}
              onVideoRef={(el) => {
                videoRef.current = el;
                onVideoElement?.(slotIndex, el);
              }}
            />
            {mode === 'playback' && !playbackReady && holdFrameUrl && (
              <img
                src={holdFrameUrl}
                alt=""
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-full h-full object-fill"
              />
            )}
            {mode === 'playback' && !playbackReady && !holdFrameUrl && playbackStatusText && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/70 px-3 text-center gap-1">
                <span className={`text-white font-semibold ${compact ? 'text-[9px]' : 'text-[12px]'}`}>
                  {playbackStatusText}
                </span>
                {!compact && (
                  <span className="text-[10px] text-white/75 leading-tight max-w-[280px]">
                    Escolha outro horário na linha do tempo ou abra Vídeo Local (.mp4)
                  </span>
                )}
              </div>
            )}
            {/* Seamless HD upgrade layer: stays hidden until first HD frame is decoded (0ms, zero black screen!) */}
            {hdStreamName && hdStreamName !== go2rtcStreamName && (
              <div
                className={`absolute inset-0 ${hdReady ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
              >
                <Go2RtcPlayer
                  streamName={hdStreamName}
                  port={go2rtcPort}
                  muted={isMuted}
                  style={liveSnapshotStyle}
                  onPlaying={() => setHdReady(true)}
                  onVideoRef={(el) => {
                    hdVideoRef.current = el;
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Legacy iframe fallback (only if explicitly provided) */}
        {!go2rtcStreamName && streamIframeUrl && mode === 'live' && (
          <iframe
            src={streamIframeUrl}
            title={channel?.name || 'Câmera ao vivo'}
            allow="autoplay; fullscreen"
            scrolling="no"
            className="w-full h-full border-0 bg-black pointer-events-none overflow-hidden"
          />
        )}

        {/* Real HTTP Digest CGI Snapshot Stream (Desktop fallback when go2rtc is stopped) */}
        {!go2rtcStreamName && !streamIframeUrl && liveSnapshotUrl && mode === 'live' && (
          <img
            src={liveSnapshotUrl}
            alt={channel?.name || 'Câmera'}
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              const isBlack = isSourceBlackFrame(img, img.naturalWidth, img.naturalHeight);
              if (isBlack === true) {
                blackStreakRef.current += 1;
                if (blackStreakRef.current >= 2) reportHealth('black');
              } else if (isBlack === false) {
                blackStreakRef.current = 0;
                reportHealth('live');
              }
            }}
            className="w-full h-full bg-black object-fill"
            style={liveSnapshotStyle}
          />
        )}

        {/* Searching / Honest Diagnostic State (never misreports Desktop mode as browser!) */}
        {channel && channel.status === 'searching' && !activeVideoUrl && !go2rtcStreamName && !streamIframeUrl && !liveSnapshotUrl && (
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#5a6774] px-2 text-center gap-1">
            {isCloudDevice ? (
              <>
                <span className={`text-white font-semibold ${compact ? 'text-[8.5px]' : 'text-[11.5px]'}`}>
                  {compact ? 'P2P Cloud' : 'Intelbras Cloud (P2P)'}
                </span>
                {!compact && (
                  <span className="text-[10px] text-white/80 leading-tight max-w-[180px]">
                    Requer túnel proprietário ou IP/RTSP local
                  </span>
                )}
              </>
            ) : mode === 'playback' && isDesktop ? (
              <>
                {playbackStatusText && /processando|preparando|abrindo|carregando|instalando/i.test(playbackStatusText) ? (
                  <div className="flex flex-col items-center gap-1.5">
                    {!compact && <Loader2 className="w-6 h-6 text-[#4ade80] animate-spin" />}
                    <span className={`text-white font-semibold ${compact ? 'text-[9px]' : 'text-[13px]'}`}>
                      Processando, aguarde alguns segundos...
                    </span>
                  </div>
                ) : (
                  <>
                    <span className={`text-white font-semibold ${compact ? 'text-[9px]' : 'text-[12px]'}`}>
                      {playbackStatusText || 'Pronto para reproduzir'}
                    </span>
                    {!compact && (
                      <span className="text-[10px] text-white/75 leading-tight max-w-[260px]">
                        Clique em Play ou escolha um horário na linha do tempo (ou abra Vídeo Local .mp4)
                      </span>
                    )}
                  </>
                )}
              </>
            ) : !isDesktop ? (
              <>
                <span className={`text-white font-semibold ${compact ? 'text-[8.5px]' : 'text-[11.5px]'}`}>
                  {compact ? 'Use o .EXE' : 'Abra no Desktop (.EXE)'}
                </span>
                {!compact && (
                  <>
                    <span className="text-[9.5px] text-white/80 leading-tight max-w-[180px]">
                      Navegador bloqueia porta 37777 / RTSP 554
                    </span>
                    {onOpenUpdates && slotIndex === 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenUpdates();
                        }}
                        className="mt-1 px-2 py-0.5 bg-[#009944] hover:bg-[#007a37] text-white text-[9.5px] font-semibold rounded-[2px] cursor-pointer"
                      >
                        Baixar .EXE (go2rtc)
                      </button>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <span
                  className={`text-white font-medium tracking-wide drop-shadow-sm ${
                    compact ? 'text-[9px]' : 'text-[12px]'
                  }`}
                >
                  Procurando vídeo...
                </span>
                {!compact && (
                  <span className="text-[9.5px] text-white/70 font-mono">
                    {deviceName ? `${deviceName} · CH${channel.number}` : `CH${channel.number}`}
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {/* Free / Black Channel */}
        {channel && channel.status === 'free' && !activeVideoUrl && !go2rtcStreamName && (
          <div className="w-full h-full bg-black relative flex flex-col justify-between p-1">
            <div className="flex items-start justify-between">
              <span className={`text-white/30 font-semibold tracking-tight ${compact ? 'text-[8px]' : 'text-[11px]'}`}>
                {compact ? '' : 'MVideo'}
              </span>
            </div>
            <div className="flex items-end justify-between">
              <span className={`font-mono text-white/60 tracking-wide ${compact ? 'text-[7px]' : 'text-[10px]'}`}>
                CANAL LIVRE
              </span>
            </div>
          </div>
        )}

        {/* Real HTML5 Video (Local MP4/WebM or cached DVR MP4 block) */}
        {activeVideoUrl && (
          <div className="relative w-full h-full bg-black overflow-hidden">
            <video
              ref={(el) => {
                videoRef.current = el;
                onVideoElement?.(slotIndex, el);
              }}
              src={activeVideoUrl}
              muted={isMuted}
              playsInline
              autoPlay={mode === 'live' || (isMp4Block && isPlaying && playbackSpeed > 0)}
              loop={mode === 'playback' && !isMp4Block}
              preload="auto"
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                const targetRate = Math.max(0.25, Math.min(16, Math.abs(playbackSpeed)));
                try { v.playbackRate = targetRate; } catch { /* ignore */ }
                if (isMp4Block && isPlaying && playbackSpeed > 0) {
                  v.play().catch(() => {});
                }
              }}
              onTimeUpdate={(e) => {
                if (!onVideoTimeUpdate) return;
                const v = e.currentTarget;
                onVideoTimeUpdate(slotIndex, v.currentTime || 0, Number.isFinite(v.duration) ? v.duration : 0);
              }}
              onEnded={() => {
                if (isMp4Block) onVideoEnded?.(slotIndex);
              }}
              className="w-full h-full object-fill will-change-transform"
              style={{
                transform: `scale(${zoom}) translate3d(${panX}%, ${panY}%, 0)`,
              }}
            />
          </div>
        )}

        {/* Active Photorealistic CCTV Stream */}
        {channel && channel.status === 'online' && !activeVideoUrl && channel.imageUrl && (
          <>
            <img
              src={channel.imageUrl}
              alt={channel.name}
              draggable={false}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover will-change-transform transition-transform duration-150 ease-out"
              style={transformStyle}
            />
            {/* Simulated moving indicator dot during playback so time-scrubbing feels unmistakably alive */}
            {mode === 'playback' && !compact && (
              <div
                className="pointer-events-none absolute top-[18%] left-0 w-full h-full overflow-hidden"
                aria-hidden="true"
              >
                <div
                  className="absolute w-3 h-3 rounded-full border border-emerald-400/50 bg-emerald-400/15"
                  style={{
                    left: `${((playbackTimeSec * 4 + slotIndex * 23) % 86) + 7}%`,
                    top: `${32 + Math.sin(playbackTimeSec * 0.2 + slotIndex) * 14}%`,
                  }}
                />
              </div>
            )}
          </>
        )}

        {/* OSD Overlay: never duplicate text over live DVR/IP feeds that already burn the camera name into the video */}
        {showOsd &&
          !(mode === 'live' && (go2rtcStreamName || liveSnapshotUrl || streamIframeUrl)) &&
          (channel?.status === 'online' || activeVideoUrl || go2rtcStreamName || streamIframeUrl || liveSnapshotUrl) && (
            <>
              <div className="pointer-events-none absolute bottom-0.5 left-1 right-1 flex items-center justify-between gap-1">
                <span
                  className={`px-1 py-[1px] bg-black/55 text-white/95 font-mono truncate max-w-[78%] leading-none rounded-[1px] ${
                    compact ? 'text-[7px]' : 'text-[10px]'
                  }`}
                >
                  {compact ? channel?.osdName || 'VÍDEO' : channel?.osdName || 'LOCAL'}
                </span>
                {showBitrate && !compact && channel && !go2rtcStreamName && (
                  <span className="px-1 py-[1px] bg-black/55 text-[#7ee787] font-mono tabular-nums text-[9px] leading-none rounded-[1px]">
                    {channel.fps}fps · {channel.bitrateKbps}k
                  </span>
                )}
              </div>
            </>
          )}

        {/* Motion frame highlight (subtle corner mark only when non-compact) */}
        {channel?.hasMotion && !compact && mode === 'live' && (
          <div
            className="pointer-events-none absolute top-1 left-1 w-2 h-2 rounded-full bg-[#f59e0b] shadow"
            title="Movimento detectado"
          />
        )}

        {/* Hover Quick Controls */}
        {(channel || activeVideoUrl) && (
          <div
            className={`absolute top-1 left-1 flex items-center gap-0.5 bg-black/75 rounded-[2px] px-1 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 ${
              compact ? 'scale-90 origin-top-left' : ''
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {mode === 'live' && channel && (channel.status === 'online' || go2rtcStreamName || liveSnapshotUrl) && onInstantReplay && (
              <button
                type="button"
                onClick={() => onInstantReplay(channel)}
                className="p-0.5 text-white/85 hover:text-[#5ad67c] cursor-pointer"
                title="Replay instantâneo (Reprodução)"
              >
                <PlayCircle className="w-3.5 h-3.5" />
              </button>
            )}
            {onSnapshot && (channel?.status === 'online' || activeVideoUrl || go2rtcStreamName || liveSnapshotUrl) && (
              <button
                type="button"
                onClick={() => onSnapshot(slotIndex, (hdReady && hdVideoRef.current) ? hdVideoRef.current : videoRef.current)}
                className="p-0.5 text-white/85 hover:text-white cursor-pointer"
                title="Capturar foto (Snapshot PNG)"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDoubleClick(slotIndex)}
              className="p-0.5 text-white/85 hover:text-white cursor-pointer"
              title={isMaximized ? 'Restaurar grade' : 'Maximizar canal'}
            >
              {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            {onCloseSlot && (
              <button
                type="button"
                onClick={() => (isMaximized ? onDoubleClick(slotIndex) : onCloseSlot(slotIndex))}
                className="p-0.5 text-white/85 hover:text-red-400 cursor-pointer"
                title={isMaximized ? 'Fechar e voltar à grade' : 'Fechar canal'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);

CameraFeedTile.displayName = 'CameraFeedTile';
