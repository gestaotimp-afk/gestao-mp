import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  createGateStreamSession,
  fetchGateCameraSnapshot,
  stopGateStreamSession,
  type GateConfig,
} from '../utils/gateService';

export type GateStreamMode = 'idle' | 'mjpeg' | 'snapshot_raw' | 'snapshot_legacy';

export interface GateCameraStreamState {
  imgRef: RefObject<HTMLImageElement | null>;
  cameraTitle: string;
  loading: boolean;
  hasLiveFrame: boolean;
  error: string;
  mode: GateStreamMode;
  retry: () => void;
}

function findJpegMarker(buf: Uint8Array, start: number, markerByte: number): number {
  const len = buf.length - 1;
  for (let i = start; i < len; i++) {
    if (buf[i] === 0xff && buf[i + 1] === markerByte) {
      return i;
    }
  }
  return -1;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Motor de vídeo HD ultra-estável e leve para câmeras Intelbras:
 * - Usa fetch() + ReadableStream separando cada frame JPEG (SOI 0xFFD8 .. EOI 0xFFD9),
 *   ignorando divergências de boundary multipart que deixam o WebView2 com tela preta.
 * - Troca o Blob URL direto no <img> via ref (zero re-render do React por frame, zero Base64/JSON).
 * - Nunca apaga o último frame bom (evita tela preta em quedas rápidas de rede).
 * - Detecta travamento (>3.5s sem frame) e reconecta ou cai para snapshot binário HD rápido.
 */
export function useGateCameraStream(
  config: GateConfig,
  enabled: boolean,
  paused: boolean,
  isDesktop: boolean
): GateCameraStreamState {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [cameraTitle, setCameraTitle] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [hasLiveFrame, setHasLiveFrame] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [mode, setMode] = useState<GateStreamMode>('idle');
  const [retryTick, setRetryTick] = useState<number>(0);

  const currentBlobUrlRef = useRef<string | null>(null);
  const pendingDecodeRef = useRef<boolean>(false);
  const sessionRef = useRef<{
    token: string;
    host: string;
    mjpegUrl: string;
    snapshotUrl: string;
  } | null>(null);
  const hasFrameRef = useRef<boolean>(false);

  const paintBlob = useCallback((blob: Blob, onDone?: () => void) => {
    const img = imgRef.current;
    if (!img || blob.size < 400) {
      onDone?.();
      return;
    }
    if (pendingDecodeRef.current) {
      onDone?.();
      return;
    }
    pendingDecodeRef.current = true;
    const nextUrl = URL.createObjectURL(blob);

    const finish = (ok: boolean) => {
      pendingDecodeRef.current = false;
      if (ok) {
        const prev = currentBlobUrlRef.current;
        currentBlobUrlRef.current = nextUrl;
        if (prev) URL.revokeObjectURL(prev);
        if (!hasFrameRef.current) {
          hasFrameRef.current = true;
          setHasLiveFrame(true);
          setLoading(false);
          setError('');
        }
      } else {
        URL.revokeObjectURL(nextUrl);
      }
      onDone?.();
    };

    // Decodifica em offscreen Image antes de trocar no DOM para nunca piscar preto
    const loader = new Image();
    loader.decoding = 'async';
    loader.onload = () => {
      if (loader.naturalWidth < 16 || loader.naturalHeight < 16) {
        finish(false);
        return;
      }
      if (imgRef.current) {
        imgRef.current.src = nextUrl;
      }
      finish(true);
    };
    loader.onerror = () => finish(false);
    loader.src = nextUrl;
  }, []);

  const paintDataUrl = useCallback((dataUrl: string) => {
    const img = imgRef.current;
    if (!img || !dataUrl) return;
    if (pendingDecodeRef.current) return;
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

  const retry = useCallback(() => {
    setError('');
    hasFrameRef.current = false;
    setHasLiveFrame(false);
    setRetryTick((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !config.cameraEnabled || !config.cameraHost.trim() || paused || !isDesktop) {
      const active = sessionRef.current;
      sessionRef.current = null;
      if (active) void stopGateStreamSession(active.host, active.token);
      setMode('idle');
      setLoading(false);
      return;
    }

    let cancelled = false;
    let streamAbort: AbortController | null = null;
    let loopTimer: number | null = null;
    let mjpegFailStreak = 0;
    let rawFailStreak = 0;
    let legacyFailStreak = 0;
    const sessionAbort = new AbortController();

    const clearLoopTimer = () => {
      if (loopTimer !== null) {
        window.clearTimeout(loopTimer);
        loopTimer = null;
      }
    };

    const runLegacySnapshotLoop = async () => {
      if (cancelled) return;
      setMode('snapshot_legacy');
      if (document.visibilityState !== 'visible') {
        loopTimer = window.setTimeout(() => void runLegacySnapshotLoop(), 1200);
        return;
      }
      if (!hasFrameRef.current) setLoading(true);
      streamAbort = new AbortController();
      const res = await fetchGateCameraSnapshot(config, streamAbort.signal);
      if (cancelled) return;
      if (res.ok && res.dataUrl) {
        legacyFailStreak = 0;
        paintDataUrl(res.dataUrl);
        loopTimer = window.setTimeout(() => void runLegacySnapshotLoop(), 320);
      } else {
        legacyFailStreak += 1;
        setLoading(false);
        if (res.error && !hasFrameRef.current) setError(res.error);
        loopTimer = window.setTimeout(
          () => void runLegacySnapshotLoop(),
          Math.min(4500, 900 * legacyFailStreak)
        );
      }
    };

    const runRawSnapshotLoop = async () => {
      if (cancelled) return;
      const sess = sessionRef.current;
      if (!sess) return;
      setMode('snapshot_raw');
      if (document.visibilityState !== 'visible') {
        loopTimer = window.setTimeout(() => void runRawSnapshotLoop(), 1200);
        return;
      }
      if (!hasFrameRef.current) setLoading(true);

      const ctrl = new AbortController();
      streamAbort = ctrl;
      const timeoutId = window.setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(`${sess.snapshotUrl}&t=${Date.now()}`, {
          cache: 'no-store',
          signal: ctrl.signal,
        });
        window.clearTimeout(timeoutId);
        if (cancelled) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        if (blob.size < 400) throw new Error('Frame vazio');
        rawFailStreak = 0;
        paintBlob(blob);
        // Snapshot binário HD com cache Digest: fluido e leve sem pesar no DVR
        loopTimer = window.setTimeout(() => void runRawSnapshotLoop(), 280);
      } catch {
        window.clearTimeout(timeoutId);
        if (cancelled) return;
        rawFailStreak += 1;
        setLoading(false);
        if (!hasFrameRef.current) {
          setError('Aguardando imagem do DVR Intelbras…');
        }
        // A cada 6 falhas seguidas no raw, tenta voltar ao MJPEG automaticamente
        if (rawFailStreak >= 6 && mjpegFailStreak < 2) {
          rawFailStreak = 0;
          loopTimer = window.setTimeout(() => void runMjpegStream(), 800);
        } else {
          loopTimer = window.setTimeout(
            () => void runRawSnapshotLoop(),
            Math.min(4000, 650 * rawFailStreak)
          );
        }
      }
    };

    const runMjpegStream = async () => {
      if (cancelled) return;
      const sess = sessionRef.current;
      if (!sess) return;
      if (document.visibilityState !== 'visible') {
        loopTimer = window.setTimeout(() => void runMjpegStream(), 1200);
        return;
      }

      setMode('mjpeg');
      if (!hasFrameRef.current) setLoading(true);

      const ctrl = new AbortController();
      streamAbort = ctrl;
      let lastFrameAt = Date.now();
      let gotAnyFrame = false;

      const watchdog = window.setInterval(() => {
        if (cancelled) return;
        const idleMs = Date.now() - lastFrameAt;
        // Se ficar mais de 4s sem nenhum frame completo, aborta e reconecta
        if (idleMs > (gotAnyFrame ? 4500 : 3800)) {
          ctrl.abort();
        }
      }, 1000);

      try {
        const res = await fetch(`${sess.mjpegUrl}&r=${Date.now()}`, {
          cache: 'no-store',
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`MJPEG HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        let buffer: Uint8Array = new Uint8Array(0);

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          if (value.length === 0) continue;

          buffer = concatBytes(buffer, value);

          // Limite de segurança contra buffer corrompido (> 4 MB)
          if (buffer.length > 4 * 1024 * 1024) {
            buffer = value;
          }

          // Extrai todos os frames JPEG completos presentes no buffer
          while (true) {
            const soi = findJpegMarker(buffer, 0, 0xd8);
            if (soi < 0) {
              // Mantém apenas o último byte caso seja 0xFF
              buffer =
                buffer.length > 0 && buffer[buffer.length - 1] === 0xff
                  ? buffer.slice(buffer.length - 1)
                  : new Uint8Array(0);
              break;
            }
            const eoi = findJpegMarker(buffer, soi + 2, 0xd9);
            if (eoi < 0) {
              if (soi > 0) buffer = buffer.slice(soi);
              break;
            }

            const frameBytes = buffer.slice(soi, eoi + 2);
            buffer = buffer.slice(eoi + 2);

            if (frameBytes.length >= 600) {
              lastFrameAt = Date.now();
              gotAnyFrame = true;
              mjpegFailStreak = 0;
              paintBlob(new Blob([frameBytes], { type: 'image/jpeg' }));
            }
          }
        }
      } catch {
        // Tratado abaixo com reconexão automática ou fallback para snapshot binário HD
      } finally {
        window.clearInterval(watchdog);
        if (sess) {
          void stopGateStreamSession(sess.host, sess.token);
        }
      }

      if (cancelled) return;

      if (!gotAnyFrame) {
        mjpegFailStreak += 1;
      } else {
        mjpegFailStreak = 0;
      }

      // Se MJPEG falhar 2 vezes seguidas sem entregar frame, usa snapshot binário HD (estável e liso)
      if (mjpegFailStreak >= 2) {
        loopTimer = window.setTimeout(() => void runRawSnapshotLoop(), 250);
      } else {
        // Reconexão rápida mantendo o último frame bom na tela (zero tela preta)
        loopTimer = window.setTimeout(() => void runMjpegStream(), gotAnyFrame ? 350 : 600);
      }
    };

    const init = async () => {
      if (!hasFrameRef.current) setLoading(true);
      setError('');

      const sess = await createGateStreamSession(config, sessionAbort.signal);
      if (cancelled) {
        if (sess.ok && sess.token) {
          void stopGateStreamSession(config.cameraHost, sess.token);
        }
        return;
      }

      if (!sess.ok || !sess.token || !sess.mjpegUrl || !sess.snapshotUrl) {
        if (sess.error === 'legacy_exe') {
          void runLegacySnapshotLoop();
          return;
        }
        setLoading(false);
        setError(sess.error || 'Sem resposta do DVR Intelbras.');
        return;
      }

      if (sess.cameraTitle) {
        setCameraTitle(sess.cameraTitle);
      }

      sessionRef.current = {
        token: sess.token,
        host: config.cameraHost,
        mjpegUrl: sess.mjpegUrl,
        snapshotUrl: sess.snapshotUrl,
      };

      void runMjpegStream();
    };

    const onVisibilityChange = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        clearLoopTimer();
        streamAbort?.abort();
        const active = sessionRef.current;
        if (active) void stopGateStreamSession(active.host, active.token);
      } else if (document.visibilityState === 'visible') {
        clearLoopTimer();
        if (sessionRef.current) {
          if (mjpegFailStreak >= 2) {
            void runRawSnapshotLoop();
          } else {
            void runMjpegStream();
          }
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    void init();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sessionAbort.abort();
      streamAbort?.abort();
      clearLoopTimer();
      const active = sessionRef.current;
      sessionRef.current = null;
      if (active) {
        void stopGateStreamSession(active.host, active.token);
      }
      setMode('idle');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    config.cameraEnabled,
    config.cameraHost,
    config.cameraPort,
    config.cameraUsername,
    config.cameraPassword,
    config.cameraChannel,
    config.cameraUseExtraStream,
    paused,
    isDesktop,
    retryTick,
  ]);

  useEffect(() => {
    return () => {
      if (currentBlobUrlRef.current) {
        URL.revokeObjectURL(currentBlobUrlRef.current);
        currentBlobUrlRef.current = null;
      }
    };
  }, []);

  return {
    imgRef,
    cameraTitle,
    loading,
    hasLiveFrame,
    error,
    mode,
    retry,
  };
}
