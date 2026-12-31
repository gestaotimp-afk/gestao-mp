import { auth } from '../../firebase';
import { isDesktopExeRuntime } from '../../utils/runtimeEnv';
import type { Device } from '../types/vms';
import type {
  DesktopDownloadProgress,
  DesktopGatewayStatus,
  MVideoDesktopBridge,
} from './desktopBridge';

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

async function apiJson<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const authHeaders = await getBearerHeader();
  const headers: Record<string, string> = { ...authHeaders };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const res = await fetch(path, {
    method,
    headers,
    body,
    cache: 'no-store',
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Resposta inválida do servidor local (${res.status}).`);
  }
}

let cachedEmbeddedBridge: MVideoDesktopBridge | null = null;
const downloadProgressListeners = new Set<(data: DesktopDownloadProgress) => void>();

export function getEmbeddedMVideoBridge(): MVideoDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  if (!isDesktopExeRuntime()) return null;
  if (cachedEmbeddedBridge) return cachedEmbeddedBridge;

  const fallbackFolders = {
    root: 'C:\\MVideoSecurity',
    dados: 'C:\\MVideoSecurity\\dados',
    atualizacoes: 'C:\\MVideoSecurity\\atualizacoes',
    gravacoes: 'C:\\MVideoSecurity\\gravacoes',
    snapshots: 'C:\\MVideoSecurity\\snapshots',
    backups: 'C:\\MVideoSecurity\\backups',
    executavel: 'C:\\MVideoSecurity\\executavel',
    go2rtc: 'C:\\MVideoSecurity\\go2rtc',
    ffmpeg: 'C:\\MVideoSecurity\\ffmpeg',
    activeDist: 'C:\\MVideoSecurity\\atualizacoes\\dist',
  };

  cachedEmbeddedBridge = {
    isDesktop: true,

    openFolder: async (folderKey: string) => {
      try {
        return await apiJson<{ ok: boolean; error?: string }>('/api/mvideo/open-folder', {
          method: 'POST',
          body: { folderKey },
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Erro ao abrir pasta.' };
      }
    },

    selectUpdateFile: async () => null,
    applyHtmlUpdate: async () => ({ ok: false }),
    applyZipUpdateDialog: async () => ({
      ok: false,
      error: 'A atualização do MVideo integrado é feita pelo atualizador do Meri Pobo TI.',
    }),
    applyZipBase64: async () => ({
      ok: false,
      error: 'A atualização do MVideo integrado é feita pelo atualizador do Meri Pobo TI.',
    }),
    reloadApp: async () => {
      window.location.reload();
      return { ok: true };
    },
    rollbackUpdate: async () => ({ ok: false }),

    getAppInfo: async () => {
      try {
        return await apiJson('/api/mvideo/app-info');
      } catch {
        return {
          isDesktop: true,
          version: '1.5.4',
          isAsar: false,
          engineSupportsHotSwap: true,
          go2rtcPort: 1984,
          go2rtcExeFound: false,
          ffmpegExeFound: false,
          usingOverride: false,
        };
      }
    },

    testDevice: async (payload) => {
      try {
        return await apiJson('/api/mvideo/test-device', {
          method: 'POST',
          body: payload,
        });
      } catch (err) {
        return {
          ok: false,
          host: payload.ip || '',
          serviceOpen: false,
          rtspOpen: false,
          httpOpen: false,
          ports: {},
          message: err instanceof Error ? err.message : 'Falha ao testar dispositivo.',
        };
      }
    },

    getNetworkInterfaces: async () => {
      try {
        return await apiJson('/api/mvideo/network-interfaces');
      } catch {
        return { ok: true, interfaces: [] };
      }
    },

    openExternal: async (url: string) => {
      try {
        return await apiJson<{ ok: boolean; error?: string }>('/api/mvideo/open-external', {
          method: 'POST',
          body: { url },
        });
      } catch {
        return { ok: false, error: 'Não foi possível abrir o link.' };
      }
    },

    getGatewayStatus: async (): Promise<DesktopGatewayStatus> => {
      try {
        return await apiJson<DesktopGatewayStatus>('/api/mvideo/gateway-status');
      } catch {
        return {
          running: false,
          exeFound: false,
          go2rtcFolder: fallbackFolders.go2rtc,
          port: 1984,
          streamCount: 0,
        };
      }
    },

    startGateway: async (devices: Device[]) => {
      try {
        return await apiJson<DesktopGatewayStatus & { ok?: boolean }>(
          '/api/mvideo/start-gateway',
          { method: 'POST', body: { devices } }
        );
      } catch (err) {
        return {
          ok: false,
          running: false,
          exeFound: false,
          go2rtcFolder: fallbackFolders.go2rtc,
          port: 1984,
          streamCount: 0,
          message: err instanceof Error ? err.message : 'Falha ao iniciar go2rtc.',
        };
      }
    },

    syncGatewayStreams: async (devices: Device[]) => {
      try {
        return await apiJson<DesktopGatewayStatus & { ok?: boolean; registered?: number }>(
          '/api/mvideo/sync-gateway-streams',
          { method: 'POST', body: { devices } }
        );
      } catch {
        return {
          ok: false,
          running: false,
          exeFound: false,
          go2rtcFolder: fallbackFolders.go2rtc,
          port: 1984,
          streamCount: 0,
          registered: 0,
        };
      }
    },

    fetchSnapshot: async (payload) => {
      try {
        return await apiJson<{ ok: boolean; dataUrl?: string; port?: number; error?: string }>(
          '/api/mvideo/fetch-snapshot',
          { method: 'POST', body: payload }
        );
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao capturar imagem.',
        };
      }
    },

    listRecordings: async (payload) => {
      try {
        return await apiJson<{
          ok: boolean;
          segments: Array<{
            startSec: number;
            endSec: number;
            type: 'regular' | 'motion' | 'alarm' | 'smart' | 'pos';
          }>;
          port?: number;
          error?: string;
        }>('/api/mvideo/list-recordings', {
          method: 'POST',
          body: payload,
        });
      } catch (err) {
        return {
          ok: false,
          segments: [],
          error: err instanceof Error ? err.message : 'Falha ao consultar gravações do DVR.',
        };
      }
    },

    listRecordedDays: async (payload) => {
      try {
        return await apiJson<{
          ok: boolean;
          days: string[];
          port?: number;
          error?: string;
        }>('/api/mvideo/list-recorded-days', {
          method: 'POST',
          body: payload,
        });
      } catch (err) {
        return {
          ok: false,
          days: [],
          error: err instanceof Error ? err.message : 'Falha ao consultar dias gravados no HD.',
        };
      }
    },

    getFfmpegStatus: async () => {
      try {
        return await apiJson('/api/mvideo/ffmpeg-status');
      } catch {
        return {
          ok: false,
          exeFound: false,
          exePath: '',
          ffmpegFolder: fallbackFolders.ffmpeg,
        };
      }
    },

    preparePlaybackMp4: async (payload) => {
      try {
        return await apiJson<{
          ok: boolean;
          url?: string;
          filename?: string;
          startSec?: number;
          endSec?: number;
          bytes?: number;
          cached?: boolean;
          mode?: string;
          needsFfmpeg?: boolean;
          error?: string;
        }>('/api/mvideo/prepare-playback-mp4', {
          method: 'POST',
          body: payload,
        });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao preparar bloco MP4 do DVR.',
        };
      }
    },

    saveFile: async (payload) => {
      try {
        return await apiJson<{
          ok: boolean;
          canceled?: boolean;
          filePath?: string;
          bytes?: number;
          error?: string;
        }>('/api/mvideo/save-file', {
          method: 'POST',
          body: {
            title: payload.title,
            defaultFilename: payload.defaultFilename,
            dataUrl: payload.dataUrl,
            base64: payload.base64,
            filters: payload.filters,
          },
        });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao salvar arquivo no PC.',
        };
      }
    },

    onDownloadProgress: (cb) => {
      downloadProgressListeners.add(cb);
      return () => {
        downloadProgressListeners.delete(cb);
      };
    },

    downloadDvrClip: async (payload) => {
      let stopped = false;
      const emitProgress = (evt: DesktopDownloadProgress) => {
        downloadProgressListeners.forEach((fn) => {
          try {
            fn(evt);
          } catch {
            // ignore listener error
          }
        });
      };

      const poll = async () => {
        if (stopped) return;
        try {
          const p = await apiJson<{
            ok?: boolean;
            phase?: string;
            percent?: number;
            bytes?: number;
            totalBytes?: number;
            estimated?: boolean;
          }>('/api/mvideo/download-dvr-clip/progress', { method: 'GET' });
          if (stopped || !p?.ok) return;
          if (
            p.phase === 'waiting_dialog' ||
            p.phase === 'connecting' ||
            p.phase === 'downloading' ||
            p.phase === 'converting' ||
            p.phase === 'done'
          ) {
            emitProgress({
              phase: p.phase,
              percent: Math.max(0, Math.min(100, Number(p.percent) || 0)),
              bytes: Math.max(0, Number(p.bytes) || 0),
              totalBytes: Math.max(0, Number(p.totalBytes) || 0),
              estimated: Boolean(p.estimated),
            });
          }
        } catch {
          // ignore transient poll errors on older .exe
        }
      };

      const timer = window.setInterval(() => {
        void poll();
      }, 250);

      try {
        const res = await apiJson<{
          ok: boolean;
          canceled?: boolean;
          filePath?: string;
          bytes?: number;
          format?: string;
          error?: string;
        }>('/api/mvideo/download-dvr-clip', {
          method: 'POST',
          body: payload,
        });
        if (res.ok) {
          emitProgress({
            phase: 'done',
            percent: 100,
            bytes: Number(res.bytes) || 0,
            totalBytes: Number(res.bytes) || 0,
            estimated: false,
          });
        }
        return res;
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao baixar vídeo do DVR.',
        };
      } finally {
        stopped = true;
        window.clearInterval(timer);
      }
    },

    prepareDvrClip: async (payload) => {
      let stopped = false;
      const emitProgress = (evt: DesktopDownloadProgress) => {
        downloadProgressListeners.forEach((fn) => {
          try {
            fn(evt);
          } catch {
            // ignore listener error
          }
        });
      };

      const poll = async () => {
        if (stopped) return;
        try {
          const p = await apiJson<{
            ok?: boolean;
            phase?: string;
            percent?: number;
            bytes?: number;
            totalBytes?: number;
            estimated?: boolean;
          }>('/api/mvideo/download-dvr-clip/progress', { method: 'GET' });
          if (stopped || !p?.ok) return;
          if (
            p.phase === 'connecting' ||
            p.phase === 'downloading' ||
            p.phase === 'converting' ||
            p.phase === 'done'
          ) {
            emitProgress({
              phase: p.phase,
              percent: Math.max(0, Math.min(100, Number(p.percent) || 0)),
              bytes: Math.max(0, Number(p.bytes) || 0),
              totalBytes: Math.max(0, Number(p.totalBytes) || 0),
              estimated: Boolean(p.estimated),
            });
          }
        } catch {
          // ignore transient poll errors
        }
      };

      const timer = window.setInterval(() => {
        void poll();
      }, 250);

      try {
        const authHeaders = await getBearerHeader();
        const res = await fetch('/api/mvideo/prepare-dvr-clip', {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          cache: 'no-store',
        });
        if (res.status === 404) {
          return { ok: false, notSupported: true };
        }
        const text = await res.text();
        try {
          return JSON.parse(text) as {
            ok: boolean;
            url?: string;
            filename?: string;
            bytes?: number;
            format?: string;
            error?: string;
          };
        } catch {
          return {
            ok: false,
            error: `Resposta inválida do servidor local (${res.status}).`,
          };
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao preparar vídeo do DVR.',
        };
      } finally {
        stopped = true;
        window.clearInterval(timer);
      }
    },

    loadState: async () => {
      try {
        const res = await apiJson<{ ok?: boolean; exists?: boolean; raw?: string }>(
          '/api/mvideo/config'
        );
        if (res.ok && res.raw) {
          const parsed = JSON.parse(res.raw) as Record<string, unknown>;
          return parsed && typeof parsed === 'object' ? parsed : {};
        }
        return {};
      } catch {
        return {};
      }
    },

    saveState: async (patch: Record<string, unknown>) => {
      try {
        return await apiJson<{ ok: boolean; error?: string }>('/api/mvideo/save-state', {
          method: 'POST',
          body: patch,
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar.' };
      }
    },
  };

  return cachedEmbeddedBridge;
}

export async function stopEmbeddedGo2Rtc(): Promise<void> {
  if (!isDesktopExeRuntime()) return;
  try {
    const authHeaders = await getBearerHeader();
    await fetch('/api/mvideo/go2rtc/stop', {
      method: 'POST',
      headers: authHeaders,
      cache: 'no-store',
    });
  } catch {
    // Ignora erro ao encerrar go2rtc
  }
}

export interface DvrEncodePayload {
  codec?: string;
  resolution?: string;
  fps?: number;
  bitrateControl?: string;
  bitrateKbps?: number;
  audioEnabled?: boolean;
  audioCodec?: string;
  watermarkEnabled?: boolean;
  watermarkText?: string;
  extraEnabled?: boolean;
  extraCodec?: string;
  extraResolution?: string;
  extraFps?: number;
  extraBitrateControl?: string;
  extraBitrateKbps?: number;
  extraAudioEnabled?: boolean;
  extraAudioCodec?: string;
  snapshotResolution?: string;
  snapshotQuality?: number;
  snapshotInterval?: number;
  osdName?: string;
  osdShowTitle?: boolean;
  osdShowTime?: boolean;
}

export async function fetchDvrEncodeConfig(
  device: Device,
  channelNumber: number
): Promise<{ ok: boolean; data?: DvrEncodePayload; error?: string }> {
  if (!isDesktopExeRuntime()) {
    return { ok: false, error: 'Leitura direta do DVR disponível apenas no MeriPoboTI.exe.' };
  }
  try {
    return await apiJson<{ ok: boolean; data?: DvrEncodePayload; error?: string }>(
      '/api/mvideo/dvr-config/get-encode',
      {
        method: 'POST',
        body: {
          ip: device.ip,
          webPort: device.webPort || 80,
          username: device.username || 'admin',
          password: device.password || '',
          channel: channelNumber,
        },
      }
    );
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao consultar DVR.' };
  }
}

export async function saveDvrEncodeConfig(
  device: Device,
  channelNumber: number,
  config: DvrEncodePayload
): Promise<{ ok: boolean; error?: string }> {
  if (!isDesktopExeRuntime()) {
    return { ok: false, error: 'Gravação direta no DVR disponível apenas no MeriPoboTI.exe.' };
  }
  try {
    return await apiJson<{ ok: boolean; error?: string }>(
      '/api/mvideo/dvr-config/set-encode',
      {
        method: 'POST',
        body: {
          ip: device.ip,
          webPort: device.webPort || 80,
          username: device.username || 'admin',
          password: device.password || '',
          channel: channelNumber,
          config,
        },
      }
    );
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao gravar no DVR.' };
  }
}

