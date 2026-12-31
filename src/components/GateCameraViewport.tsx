import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, VideoOff } from 'lucide-react';
import { Go2RtcPlayer } from '../mvideo/components/Go2RtcPlayer';
import {
  createGateStreamSession,
  ensureGateLiveStream,
  fetchGateCameraSnapshot,
  stopGateStreamSession,
  type GateConfig,
} from '../utils/gateService';

export interface GateCameraStatus {
  cameraTitle: string;
  loading: boolean;
  hasLiveFrame: boolean;
  error: string;
  engine: 'idle' | 'go2rtc_webrtc' | 'go2rtc' | 'go2rtc_mp4' | 'snapshot_raw' | 'snapshot_legacy';
  modeLabel: string;
  fallbackReason?: string;
  videoAspect?: number;
}

interface GateCameraViewportProps {
  config: GateConfig;
  isDesktop: boolean;
  paused: boolean;
  retryTick: number;
  onRetry: () => void;
  onStatusChange?: (status: GateCameraStatus) => void;
  compact?: boolean;
  fitMode?: 'contain' | 'fill' | 'cover';
}

/**
 * Player HD para a câmera do Portão Bela Vista:
 * 1) Prioriza go2rtc (RTSP H.264 Stream Principal direto, sem transcoding e sem blocos cinza/verde).
 * 2) Caso o go2rtc ainda não esteja disponível ou falhe, cai automaticamente para snapshot.cgi binário
 *    (JPEG nativo em cores reais, evitando o mjpg/video.cgi com artefatos YUV420 dos DVRs Intelbras).
 */
export function GateCameraViewport({
  config,
  isDesktop,
  paused,
  retryTick,
  onRetry,
  onStatusChange,
  compact = false,
  fitMode = 'contain',
}: GateCameraViewportProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const currentBlobUrlRef = useRef<string | null>(null);
  const pendingDecodeRef = useRef<boolean>(false);
  const hasFrameRef = useRef<boolean>(false);
  const sessionRef = useRef<{ token: string; host: string; snapshotUrl: string } | null>(null);
  const go2rtcErrorCountRef = useRef<number>(0);

  const webrtcVideoRef = useRef<HTMLVideoElement | null>(null);
  const webrtcPcRef = useRef<RTCPeerConnection | null>(null);

  const [engine, setEngine] = useState<
    'idle' | 'go2rtc_webrtc' | 'go2rtc' | 'go2rtc_mp4' | 'snapshot_raw' | 'snapshot_legacy'
  >('idle');
  const [go2rtcStream, setGo2rtcStream] = useState<{ name: string; port: number } | null>(null);
  const [cameraTitle, setCameraTitle] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [hasLiveFrame, setHasLiveFrame] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [fallbackReason, setFallbackReason] = useState<string>('');
  const [videoAspect, setVideoAspect] = useState<number | undefined>(undefined);

  const fitClass =
    fitMode === 'fill' ? 'object-fill' : fitMode === 'cover' ? 'object-cover' : 'object-contain';

  const modeLabel =
    engine === 'go2rtc_webrtc'
      ? config.cameraUseExtraStream
        ? 'WebRTC (Extra)'
        : 'WebRTC Principal (HD)'
      : engine === 'go2rtc' || engine === 'go2rtc_mp4'
        ? config.cameraUseExtraStream
          ? engine === 'go2rtc_mp4'
            ? 'RTSP MP4 (Extra)'
            : 'RTSP H.264 (Extra)'
          : engine === 'go2rtc_mp4'
            ? 'RTSP MP4 Principal (HD)'
            : 'RTSP H.264 Principal (HD)'
        : engine === 'snapshot_raw'
          ? config.cameraUseExtraStream
            ? 'Imagem HD (Extra)'
            : 'Imagem Principal (HD)'
          : engine === 'snapshot_legacy'
            ? 'Snapshot HD (compat.)'
            : config.cameraUseExtraStream
              ? 'Stream Extra'
              : 'Stream Principal (HD)';

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    onStatusChangeRef.current?.({
      cameraTitle,
      loading,
      hasLiveFrame,
      error,
      engine,
      modeLabel,
      fallbackReason: fallbackReason || undefined,
      videoAspect,
    });
  }, [cameraTitle, loading, hasLiveFrame, error, engine, modeLabel, fallbackReason, videoAspect]);

  const recordAspect = useCallback((w: number, h: number) => {
    if (w > 16 && h > 16) {
      const ratio = w / h;
      if (Number.isFinite(ratio) && ratio > 0.8 && ratio < 2.6) {
        setVideoAspect((prev) => (prev && Math.abs(prev - ratio) < 0.03 ? prev : ratio));
      }
    }
  }, []);

  const paintBlob = useCallback((blob: Blob) => {
    const img = imgRef.current;
    if (!img || blob.size < 400 || pendingDecodeRef.current) return;
    pendingDecodeRef.current = true;
    const nextUrl = URL.createObjectURL(blob);

    const loader = new Image();
    loader.decoding = 'async';
    loader.onload = () => {
      pendingDecodeRef.current = false;
      if (loader.naturalWidth < 16 || loader.naturalHeight < 16) {
        URL.revokeObjectURL(nextUrl);
        return;
      }
      if (imgRef.current) {
        imgRef.current.src = nextUrl;
      }
      recordAspect(loader.naturalWidth, loader.naturalHeight);
      const prev = currentBlobUrlRef.current;
      currentBlobUrlRef.current = nextUrl;
      if (prev) URL.revokeObjectURL(prev);
      if (!hasFrameRef.current) {
        hasFrameRef.current = true;
        setHasLiveFrame(true);
        setLoading(false);
        setError('');
      }
    };
    loader.onerror = () => {
      pendingDecodeRef.current = false;
      URL.revokeObjectURL(nextUrl);
    };
    loader.src = nextUrl;
  }, []);

  const paintDataUrl = useCallback((dataUrl: string) => {
    const img = imgRef.current;
    if (!img || !dataUrl || pendingDecodeRef.current) return;
    pendingDecodeRef.current = true;
    const loader = new Image();
    loader.decoding = 'async';
    loader.onload = () => {
      pendingDecodeRef.current = false;
      if (loader.naturalWidth < 16 || loader.naturalHeight < 16) return;
      if (imgRef.current) {
        imgRef.current.src = dataUrl;
      }
      if (!hasFrameRef.current) {
        hasFrameRef.current = true;
        setHasLiveFrame(true);
        setLoading(false);
        setError('');
      }
    };
    loader.onerror = () => {
      pendingDecodeRef.current = false;
    };
    loader.src = dataUrl;
  }, []);

  const [fallbackTrigger, setFallbackTrigger] = useState(0);

  // Initialize stream session (go2rtc H.264 first, then clean HD snapshot.cgi fallback)
  useEffect(() => {
    if (!config.cameraEnabled || !config.cameraHost.trim() || !isDesktop) {
      setEngine('idle');
      setGo2rtcStream(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const ctrl = new AbortController();
    go2rtcErrorCountRef.current = 0;

    const init = async () => {
      if (!hasFrameRef.current) setLoading(true);
      setError('');

      const live = await ensureGateLiveStream(config, ctrl.signal);
      if (cancelled) return;

      if (live.ok) {
        if (live.cameraTitle) setCameraTitle(live.cameraTitle);
        if (live.token && live.snapshotUrl) {
          sessionRef.current = {
            token: live.token,
            host: config.cameraHost,
            snapshotUrl: live.snapshotUrl,
          };
        }
        if (live.engine === 'go2rtc' && live.streamName) {
          setFallbackReason('');
          setGo2rtcStream({ name: live.streamName, port: live.go2rtcPort || 1984 });
          setEngine(typeof RTCPeerConnection !== 'undefined' ? 'go2rtc_webrtc' : 'go2rtc');
          return;
        }
        if (live.snapshotUrl) {
          setFallbackReason(live.go2rtcMessage || 'go2rtc indisponível');
          setGo2rtcStream(null);
          setEngine('snapshot_raw');
          return;
        }
      }

      // Compatibility path if user is still running an older MeriPoboTI.exe without /api/gate/live-stream
      if (live.error === 'legacy_exe') {
        const sess = await createGateStreamSession(config, ctrl.signal);
        if (cancelled) return;
        if (sess.ok && sess.token && sess.snapshotUrl) {
          if (sess.cameraTitle) setCameraTitle(sess.cameraTitle);
          sessionRef.current = {
            token: sess.token,
            host: config.cameraHost,
            snapshotUrl: sess.snapshotUrl,
          };
          setGo2rtcStream(null);
          setEngine('snapshot_raw');
          return;
        }
        if (sess.error === 'legacy_exe') {
          setGo2rtcStream(null);
          setEngine('snapshot_legacy');
          return;
        }
      }

      setGo2rtcStream(null);
      setLoading(false);
      setError(live.error || 'Sem resposta do DVR Intelbras.');
    };

    void init();

    return () => {
      cancelled = true;
      ctrl.abort();
      const active = sessionRef.current;
      sessionRef.current = null;
      if (active) void stopGateStreamSession(active.host, active.token);
    };
  }, [
    config.cameraEnabled,
    config.cameraHost,
    config.cameraPort,
    config.cameraUsername,
    config.cameraPassword,
    config.cameraChannel,
    config.cameraUseExtraStream,
    isDesktop,
    retryTick,
  ]);

  // Native WebRTC via go2rtc (POST /api/webrtc?src=...) — sub-second, zero-buffer, zero 2-3s GOP jumps
  useEffect(() => {
    if (engine !== 'go2rtc_webrtc' || !go2rtcStream || paused || !isDesktop) return;

    let cancelled = false;
    const ctrl = new AbortController();
    let timeoutId: number | null = null;
    let pc: RTCPeerConnection | null = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      ctrl.abort();
      if (pc) {
        try {
          pc.ontrack = null;
          pc.onconnectionstatechange = null;
          pc.close();
        } catch {
          // ignore
        }
        pc = null;
      }
      webrtcPcRef.current = null;
      const v = webrtcVideoRef.current;
      if (v) {
        try {
          v.pause();
          v.srcObject = null;
        } catch {
          // ignore
        }
      }
    };

    const fallbackToMse = (reason: string) => {
      if (cancelled) return;
      cancelled = true;
      cleanup();
      if (!hasFrameRef.current) {
        setFallbackReason(reason);
        setEngine('go2rtc');
      }
    };

    const startWebRtc = async () => {
      try {
        pc = new RTCPeerConnection({ iceServers: [] });
        webrtcPcRef.current = pc;

        pc.addTransceiver('video', { direction: 'recvonly' });

        pc.ontrack = (event) => {
          if (cancelled) return;
          const v = webrtcVideoRef.current;
          if (!v) return;
          const stream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream([event.track]);
          if (v.srcObject !== stream) {
            v.srcObject = stream;
          }
          v.play().catch(() => {});
        };

        pc.onconnectionstatechange = () => {
          if (cancelled || !pc) return;
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            if (!hasFrameRef.current) {
              fallbackToMse('WebRTC indisponível, usando MSE');
            } else {
              // Live WebRTC dropped after playing — fall back cleanly to smooth MSE
              cleanup();
              hasFrameRef.current = false;
              setHasLiveFrame(false);
              setEngine('go2rtc');
            }
          }
        };

        timeoutId = window.setTimeout(() => {
          if (!hasFrameRef.current) {
            fallbackToMse('WebRTC sem resposta em 4s');
          }
        }, 4000);

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        // Wait briefly for local host ICE candidates so WHEP POST includes them inline
        await new Promise<void>((resolve) => {
          if (!pc || pc.iceGatheringState === 'complete') {
            resolve();
            return;
          }
          const done = () => {
            pc?.removeEventListener('icegatheringstatechange', onState);
            window.clearTimeout(waitId);
            resolve();
          };
          const onState = () => {
            if (!pc || pc.iceGatheringState === 'complete') done();
          };
          const waitId = window.setTimeout(done, 450);
          pc.addEventListener('icegatheringstatechange', onState);
        });

        if (cancelled || !pc || !pc.localDescription?.sdp) return;

        const url = `http://127.0.0.1:${go2rtcStream.port}/api/webrtc?src=${encodeURIComponent(go2rtcStream.name)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: pc.localDescription.sdp,
          signal: ctrl.signal,
        });
        if (cancelled || !pc) return;
        if (!res.ok) {
          fallbackToMse(`WebRTC HTTP ${res.status}`);
          return;
        }
        const answerSdp = await res.text();
        if (cancelled || !pc || !answerSdp.trim()) return;
        await pc.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: answerSdp }));
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'WebRTC falhou';
        fallbackToMse(msg);
      }
    };

    void startWebRtc();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [engine, go2rtcStream, paused, isDesktop, retryTick]);

  // If go2rtc WebSocket fails to produce a playing frame within 6s, try continuous HTTP fMP4 before snapshots
  useEffect(() => {
    if (engine !== 'go2rtc' || paused || !isDesktop) return;
    let fired = false;
    const timer = window.setTimeout(() => {
      if (!fired && !hasFrameRef.current) {
        fired = true;
        setFallbackReason((prev) => prev || 'Sem resposta WS em 6s');
        if (go2rtcStream) {
          setEngine('go2rtc_mp4');
        } else {
          setEngine(sessionRef.current?.snapshotUrl ? 'snapshot_raw' : 'snapshot_legacy');
        }
      }
    }, 6000);
    return () => {
      fired = true;
      window.clearTimeout(timer);
    };
  }, [engine, paused, isDesktop, retryTick, go2rtcStream]);

  // If HTTP fMP4 also fails to start within 8s, fall back cleanly to fast HD snapshot.cgi
  useEffect(() => {
    if (engine !== 'go2rtc_mp4' || paused || !isDesktop) return;
    let fired = false;
    const timer = window.setTimeout(() => {
      if (!fired && !hasFrameRef.current) {
        fired = true;
        setFallbackReason((prev) => prev || 'Sem resposta MP4 em 8s');
        setGo2rtcStream(null);
        setEngine(sessionRef.current?.snapshotUrl ? 'snapshot_raw' : 'snapshot_legacy');
      }
    }, 8000);
    return () => {
      fired = true;
      window.clearTimeout(timer);
    };
  }, [engine, paused, isDesktop, retryTick]);

  // Clean true-color HD snapshot.cgi fallback loop (never uses mjpg/video.cgi)
  useEffect(() => {
    if ((engine !== 'snapshot_raw' && engine !== 'snapshot_legacy') || paused || !isDesktop) {
      return;
    }

    let cancelled = false;
    let timer: number | null = null;
    let activeAbort: AbortController | null = null;
    let failStreak = 0;

    const runLoop = async () => {
      if (cancelled) return;
      if (document.visibilityState !== 'visible') {
        timer = window.setTimeout(() => void runLoop(), 1200);
        return;
      }

      if (engine === 'snapshot_raw' && sessionRef.current?.snapshotUrl) {
        const ctrl = new AbortController();
        activeAbort = ctrl;
        const tId = window.setTimeout(() => ctrl.abort(), 5000);
        try {
          const res = await fetch(`${sessionRef.current.snapshotUrl}&t=${Date.now()}`, {
            cache: 'no-store',
            signal: ctrl.signal,
          });
          window.clearTimeout(tId);
          if (cancelled) return;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          if (cancelled) return;
          if (blob.size < 400) throw new Error('Frame vazio');
          failStreak = 0;
          paintBlob(blob);
          timer = window.setTimeout(() => void runLoop(), 75);
        } catch {
          window.clearTimeout(tId);
          if (cancelled) return;
          failStreak += 1;
          setLoading(false);
          if (!hasFrameRef.current) setError('Aguardando imagem do DVR Intelbras…');
          timer = window.setTimeout(() => void runLoop(), Math.min(4000, 650 * failStreak));
        }
      } else {
        const ctrl = new AbortController();
        activeAbort = ctrl;
        const res = await fetchGateCameraSnapshot(config, ctrl.signal);
        if (cancelled) return;
        if (res.ok && res.dataUrl) {
          failStreak = 0;
          paintDataUrl(res.dataUrl);
          timer = window.setTimeout(() => void runLoop(), 340);
        } else {
          failStreak += 1;
          setLoading(false);
          if (res.error && !hasFrameRef.current) setError(res.error);
          timer = window.setTimeout(() => void runLoop(), Math.min(4500, 900 * failStreak));
        }
      }
    };

    void runLoop();

    return () => {
      cancelled = true;
      activeAbort?.abort();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [engine, paused, isDesktop, fallbackTrigger, config, paintBlob, paintDataUrl]);

  // Reset hasFrame flag on explicit retry
  useEffect(() => {
    if (retryTick === 0) return;
    hasFrameRef.current = false;
    setHasLiveFrame(false);
    setError('');
    setLoading(true);
    setFallbackTrigger((v) => v + 1);
  }, [retryTick]);

  // Release Blob URL on unmount
  useEffect(() => {
    return () => {
      if (currentBlobUrlRef.current) {
        URL.revokeObjectURL(currentBlobUrlRef.current);
        currentBlobUrlRef.current = null;
      }
    };
  }, []);

  const handleGo2RtcPlaying = useCallback(() => {
    go2rtcErrorCountRef.current = 0;
    hasFrameRef.current = true;
    setHasLiveFrame(true);
    setLoading(false);
    setError('');
    setFallbackReason('');
    const wv = webrtcVideoRef.current;
    if (wv && wv.videoWidth > 0 && wv.videoHeight > 0) {
      recordAspect(wv.videoWidth, wv.videoHeight);
    }
  }, [recordAspect]);

  const handleGo2RtcError = useCallback((reason: string) => {
    go2rtcErrorCountRef.current += 1;
    if (reason) setFallbackReason(reason);
    if (!hasFrameRef.current && go2rtcErrorCountRef.current >= 2) {
      setEngine((prev) => {
        if (prev === 'go2rtc' && go2rtcStream) {
          return 'go2rtc_mp4';
        }
        return sessionRef.current?.snapshotUrl ? 'snapshot_raw' : 'snapshot_legacy';
      });
    }
  }, [go2rtcStream]);

  const handleMp4Error = useCallback(() => {
    if (!hasFrameRef.current) {
      setFallbackReason((prev) => prev || 'MP4 indisponível no go2rtc');
      setGo2rtcStream(null);
      setEngine(sessionRef.current?.snapshotUrl ? 'snapshot_raw' : 'snapshot_legacy');
    }
  }, []);

  const mp4Url =
    engine === 'go2rtc_mp4' && go2rtcStream
      ? `http://127.0.0.1:${go2rtcStream.port}/api/stream.mp4?src=${encodeURIComponent(go2rtcStream.name)}&r=${retryTick}`
      : '';

  return (
    <>
      {engine === 'go2rtc_webrtc' && go2rtcStream ? (
        <video
          ref={webrtcVideoRef}
          autoPlay={!paused}
          muted
          playsInline
          controls={false}
          disablePictureInPicture
          onPlaying={handleGo2RtcPlaying}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            recordAspect(el.videoWidth, el.videoHeight);
            if (!paused) el.play().catch(() => {});
          }}
          className={`w-full h-full block ${fitClass} select-none bg-[#050A10] transition-opacity duration-200 ${
            hasLiveFrame ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : engine === 'go2rtc' && go2rtcStream ? (
        <Go2RtcPlayer
          streamName={go2rtcStream.name}
          port={go2rtcStream.port}
          fitMode={fitMode}
          muted={true}
          paused={paused}
          onVideoRef={(el) => {
            if (el && el.videoWidth > 0 && el.videoHeight > 0) {
              recordAspect(el.videoWidth, el.videoHeight);
            }
          }}
          onPlaying={handleGo2RtcPlaying}
          onError={handleGo2RtcError}
          className={`bg-[#050A10] transition-opacity duration-200 ${
            hasLiveFrame ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : engine === 'go2rtc_mp4' && mp4Url ? (
        <video
          key={mp4Url}
          src={mp4Url}
          autoPlay={!paused}
          muted
          playsInline
          controls={false}
          disablePictureInPicture
          onPlaying={handleGo2RtcPlaying}
          onLoadedMetadata={(e) => {
            recordAspect(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
          }}
          onError={handleMp4Error}
          className={`w-full h-full block ${fitClass} select-none bg-[#050A10] transition-opacity duration-200 ${
            hasLiveFrame ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : (
        <img
          ref={imgRef}
          alt={`Câmera ao vivo — ${cameraTitle || config.gateName}`}
          className={`w-full h-full ${fitClass} select-none bg-[#050A10] transition-opacity duration-200 ${
            hasLiveFrame ? 'opacity-100' : 'opacity-0'
          }`}
          draggable={false}
        />
      )}

      {!hasLiveFrame && loading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-slate-400 pointer-events-none">
          <RefreshCw className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} animate-spin text-emerald-400`} />
          <span className="text-xs font-medium">
            {config.cameraUseExtraStream
              ? 'Conectando ao stream extra…'
              : 'Conectando ao stream principal HD…'}
          </span>
        </div>
      )}

      {!hasLiveFrame && !loading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center gap-2 p-4 text-slate-400">
          <VideoOff className={`${compact ? 'w-7 h-7' : 'w-9 h-9'} text-rose-400`} />
          {!compact && <div className="text-sm font-semibold text-slate-200">Sem imagem da câmera</div>}
          <span className="text-xs max-w-xs text-slate-400">
            {error || 'Verifique se este computador está na rede local do DVR.'}
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}
    </>
  );
}
