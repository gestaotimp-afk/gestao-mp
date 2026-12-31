import { auth } from '../firebase';
import { isDesktopExeRuntime } from './runtimeEnv';

export const GATE_CONFIG_STORAGE_KEY = 'mp_gate_config_v7';
export const GATE_LAST_OPEN_STORAGE_KEY = 'mp_gate_last_open_v1';

export type GateMotionState = 'closed' | 'opening' | 'open' | 'closing' | 'stopped';
export type GateCommandAction = 'open' | 'stop' | 'close';
export type GateSystemStatus = 'checking' | 'online' | 'offline' | 'browser_mode';

export interface GateConfig {
  gateName: string;
  host: string;
  port: number;
  username: string;
  password: string;
  doorNum: number;
  travelDurationSeconds: number;
  settingsPin: string;
  cameraEnabled: boolean;
  cameraHost: string;
  cameraPort: number;
  cameraUsername: string;
  cameraPassword: string;
  cameraChannel: number;
  cameraUseExtraStream: boolean;
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  gateName: 'Portão Bela Vista',
  host: '192.168.3.17',
  port: 80,
  username: 'admin',
  password: '',
  doorNum: 1,
  travelDurationSeconds: 20,
  settingsPin: '1022',
  cameraEnabled: true,
  cameraHost: '192.168.1.222',
  cameraPort: 80,
  cameraUsername: 'admin',
  cameraPassword: 'Express@12583',
  cameraChannel: 1,
  cameraUseExtraStream: true,
};

export function resolveGateConfigWithRecords(
  config: GateConfig,
  records: Array<{ moduleId: string; c2: string; c3: string; c4: string }>
): GateConfig {
  let nextGatePass = config.password;
  let nextCamPass = config.cameraPassword;

  if (!nextCamPass) {
    const camHost = sanitizeHost(config.cameraHost).toLowerCase();
    const camUser = config.cameraUsername.trim().toLowerCase();
    const byHost = camHost
      ? records.find(
          (r) =>
            r.moduleId === 'logins' &&
            r.c4.trim() &&
            r.c2.toLowerCase().includes(camHost)
        )
      : undefined;
    const byUser = camUser
      ? records.find(
          (r) =>
            r.moduleId === 'logins' &&
            r.c4.trim() &&
            r.c3.trim().toLowerCase() === camUser
        )
      : undefined;
    nextCamPass = (byHost?.c4 || byUser?.c4 || '').trim();
  }

  if (!nextGatePass) {
    const gateHost = sanitizeHost(config.host).toLowerCase();
    const byGateHost = gateHost
      ? records.find(
          (r) =>
            r.moduleId === 'logins' &&
            r.c4.trim() &&
            r.c2.toLowerCase().includes(gateHost)
        )
      : undefined;
    nextGatePass = (byGateHost?.c4 || (config.username.trim().toLowerCase() === 'admin' ? 'admin' : '')).trim();
  }

  if (nextGatePass === config.password && nextCamPass === config.cameraPassword) {
    return config;
  }
  return {
    ...config,
    password: nextGatePass,
    cameraPassword: nextCamPass,
  };
}

export function sanitizePin(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 4 ? digits : DEFAULT_GATE_CONFIG.settingsPin;
}

export function sanitizeHost(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^rtsps?:\/\//i, '')
    .split('/')[0]
    .split(':')[0]
    .trim();
}

export function readGateConfig(): GateConfig {
  try {
    const rawV7 = window.localStorage.getItem(GATE_CONFIG_STORAGE_KEY);
    const isMigrated = !rawV7;
    const rawV6 = window.localStorage.getItem('mp_gate_config_v6');
    const raw =
      rawV7 ??
      rawV6 ??
      window.localStorage.getItem('mp_gate_config_v5') ??
      window.localStorage.getItem('mp_gate_config_v4');
    if (!raw) return { ...DEFAULT_GATE_CONFIG };
    const keepSavedCamera = Boolean(rawV7 || rawV6);
    const parsed = JSON.parse(raw) as Partial<GateConfig>;
    return {
      gateName:
        typeof parsed.gateName === 'string' && parsed.gateName.trim()
          ? parsed.gateName.trim().slice(0, 60)
          : DEFAULT_GATE_CONFIG.gateName,
      host:
        typeof parsed.host === 'string' && sanitizeHost(parsed.host)
          ? sanitizeHost(parsed.host)
          : DEFAULT_GATE_CONFIG.host,
      port:
        typeof parsed.port === 'number' && parsed.port >= 1 && parsed.port <= 65535
          ? Math.round(parsed.port)
          : DEFAULT_GATE_CONFIG.port,
      username:
        typeof parsed.username === 'string' && parsed.username.trim()
          ? parsed.username.trim().slice(0, 80)
          : DEFAULT_GATE_CONFIG.username,
      password: typeof parsed.password === 'string' ? parsed.password.slice(0, 120) : '',
      doorNum:
        typeof parsed.doorNum === 'number' && parsed.doorNum >= 1 && parsed.doorNum <= 16
          ? Math.round(parsed.doorNum)
          : DEFAULT_GATE_CONFIG.doorNum,
      travelDurationSeconds:
        typeof parsed.travelDurationSeconds === 'number' &&
        parsed.travelDurationSeconds >= 3 &&
        parsed.travelDurationSeconds <= 180
          ? Math.round(parsed.travelDurationSeconds)
          : DEFAULT_GATE_CONFIG.travelDurationSeconds,
      settingsPin: sanitizePin(typeof parsed.settingsPin === 'string' ? parsed.settingsPin : '1022'),
      cameraEnabled: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraEnabled
        : typeof parsed.cameraEnabled === 'boolean'
          ? parsed.cameraEnabled
          : DEFAULT_GATE_CONFIG.cameraEnabled,
      cameraHost: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraHost
        : typeof parsed.cameraHost === 'string' && sanitizeHost(parsed.cameraHost)
          ? sanitizeHost(parsed.cameraHost)
          : DEFAULT_GATE_CONFIG.cameraHost,
      cameraPort: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraPort
        : typeof parsed.cameraPort === 'number' && parsed.cameraPort >= 1 && parsed.cameraPort <= 65535
          ? Math.round(parsed.cameraPort)
          : DEFAULT_GATE_CONFIG.cameraPort,
      cameraUsername: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraUsername
        : typeof parsed.cameraUsername === 'string' && parsed.cameraUsername.trim()
          ? parsed.cameraUsername.trim().slice(0, 80)
          : DEFAULT_GATE_CONFIG.cameraUsername,
      cameraPassword: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraPassword
        : typeof parsed.cameraPassword === 'string' && parsed.cameraPassword.trim()
          ? parsed.cameraPassword.slice(0, 120)
          : DEFAULT_GATE_CONFIG.cameraPassword,
      cameraChannel: !keepSavedCamera
        ? DEFAULT_GATE_CONFIG.cameraChannel
        : typeof parsed.cameraChannel === 'number' &&
            parsed.cameraChannel >= 1 &&
            parsed.cameraChannel <= 64
          ? Math.round(parsed.cameraChannel)
          : DEFAULT_GATE_CONFIG.cameraChannel,
      cameraUseExtraStream: isMigrated
        ? true
        : typeof parsed.cameraUseExtraStream === 'boolean'
          ? parsed.cameraUseExtraStream
          : DEFAULT_GATE_CONFIG.cameraUseExtraStream,
    };
  } catch {
    return { ...DEFAULT_GATE_CONFIG };
  }
}

export function saveGateConfig(config: GateConfig): void {
  try {
    window.localStorage.setItem(GATE_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function readLastKnownGateOpen(): boolean {
  try {
    return window.localStorage.getItem(GATE_LAST_OPEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveLastKnownGateOpen(isOpen: boolean): void {
  try {
    window.localStorage.setItem(GATE_LAST_OPEN_STORAGE_KEY, isOpen ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function buildMaskedGateCommandUrl(config: GateConfig): string {
  const host = sanitizeHost(config.host);
  if (!host) return 'Informe o IP do controlador nas configurações';
  const port = config.port !== 80 ? `:${config.port}` : '';
  const user = config.username.trim() || 'admin';
  const passMask = config.password ? '••••' : '(vazia)';
  return `http://${host}${port}/fcgi/do?action=OpenDoor&UserName=${encodeURIComponent(user)}&Password=${passMask}&DoorNum=${config.doorNum}`;
}

export function buildMaskedCameraUrl(config: GateConfig): string {
  const host = sanitizeHost(config.cameraHost);
  if (!host) return 'Informe o IP do DVR nas configurações';
  const port = config.cameraPort !== 80 ? `:${config.cameraPort}` : '';
  const user = config.cameraUsername.trim();
  const creds = user ? `${user}:••••@` : '';
  const subtype = config.cameraUseExtraStream ? 1 : 0;
  return `http://${creds}${host}${port}/cgi-bin/snapshot.cgi?channel=${config.cameraChannel}&subtype=${subtype}`;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return { 'Content-Type': 'application/json' };
  try {
    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  } catch {
    return { 'Content-Type': 'application/json' };
  }
}

export interface GateStatusResponse {
  ok: boolean;
  online: boolean;
  browserMode?: boolean;
  error?: string;
}

export async function checkGateStatus(config: GateConfig): Promise<GateStatusResponse> {
  const host = sanitizeHost(config.host);
  if (!host) {
    return { ok: false, online: false, error: 'IP do controlador não configurado.' };
  }
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      online: false,
      browserMode: true,
      error: 'Disponível no aplicativo Windows (MeriPoboTI.exe) na rede local.',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/gate/status', {
      method: 'POST',
      headers,
      body: JSON.stringify({ host, port: config.port }),
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; online?: boolean; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        online: false,
        error: data?.error || 'Controlador sem resposta na rede local.',
      };
    }
    return {
      ok: true,
      online: Boolean(data?.online),
      error: data?.error,
    };
  } catch {
    return {
      ok: false,
      online: false,
      error: 'Falha ao comunicar com o serviço local do MeriPoboTI.exe.',
    };
  }
}

export interface GateTriggerResponse {
  ok: boolean;
  httpCode?: number;
  browserMode?: boolean;
  error?: string;
}

export async function triggerGatePulse(config: GateConfig): Promise<GateTriggerResponse> {
  const host = sanitizeHost(config.host);
  if (!host) {
    return { ok: false, error: 'Configure o IP do controlador nas configurações.' };
  }
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      browserMode: true,
      error:
        'O acionamento físico do portão funciona dentro do MeriPoboTI.exe na rede Wi-Fi/LAN da fazenda.',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/gate/trigger', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        host,
        port: config.port,
        username: config.username.trim(),
        password: config.password,
        doorNum: config.doorNum,
      }),
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; httpCode?: number; error?: string };
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        httpCode: data?.httpCode,
        error: data?.error || 'Controlador não aceitou o comando.',
      };
    }
    return { ok: true, httpCode: data.httpCode ?? 200 };
  } catch {
    return {
      ok: false,
      error: 'Controlador sem resposta. Verifique a conexão com a rede local.',
    };
  }
}

export interface GateSnapshotResponse {
  ok: boolean;
  dataUrl?: string;
  browserMode?: boolean;
  error?: string;
}

export async function fetchGateCameraSnapshot(
  config: GateConfig,
  signal?: AbortSignal
): Promise<GateSnapshotResponse> {
  const host = sanitizeHost(config.cameraHost);
  if (!config.cameraEnabled) {
    return { ok: false, error: 'Câmera desativada nas configurações.' };
  }
  if (!host) {
    return { ok: false, error: 'IP do DVR não configurado.' };
  }
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      browserMode: true,
      error:
        'A imagem ao vivo da câmera Intelbras funciona dentro do MeriPoboTI.exe na rede local.',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/gate/snapshot', {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        host,
        port: config.cameraPort,
        username: config.cameraUsername.trim(),
        password: config.cameraPassword,
        channel: config.cameraChannel,
        subtype: config.cameraUseExtraStream ? 1 : 0,
      }),
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; dataUrl?: string; error?: string };
    if (!res.ok || !data?.ok || !data.dataUrl) {
      return {
        ok: false,
        error: data?.error || 'Sem imagem do DVR Intelbras.',
      };
    }
    return { ok: true, dataUrl: data.dataUrl };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false };
    }
    return {
      ok: false,
      error: 'Falha ao buscar imagem da câmera na rede local.',
    };
  }
}

export interface GateStreamSessionResponse {
  ok: boolean;
  token?: string;
  mjpegUrl?: string;
  snapshotUrl?: string;
  cameraTitle?: string;
  port?: number;
  browserMode?: boolean;
  error?: string;
}

export async function createGateStreamSession(
  config: GateConfig,
  signal?: AbortSignal
): Promise<GateStreamSessionResponse> {
  const host = sanitizeHost(config.cameraHost);
  if (!config.cameraEnabled) {
    return { ok: false, error: 'Câmera desativada nas configurações.' };
  }
  if (!host) {
    return { ok: false, error: 'IP do DVR não configurado.' };
  }
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      browserMode: true,
      error:
        'A imagem ao vivo da câmera Intelbras funciona dentro do MeriPoboTI.exe na rede local.',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/gate/stream-session', {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        host,
        port: config.cameraPort,
        username: config.cameraUsername.trim(),
        password: config.cameraPassword,
        channel: config.cameraChannel,
        subtype: config.cameraUseExtraStream ? 1 : 0,
      }),
      cache: 'no-store',
    });
    if (res.status === 404) {
      return { ok: false, error: 'legacy_exe' };
    }
    const data = (await res.json()) as GateStreamSessionResponse;
    if (!res.ok || !data?.ok || !data.token || !data.mjpegUrl) {
      return {
        ok: false,
        error: data?.error || 'Não foi possível iniciar o stream do DVR.',
      };
    }
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false };
    }
    return { ok: false, error: 'legacy_exe' };
  }
}

export async function stopGateStreamSession(host: string, token: string): Promise<void> {
  if (!host || !token || !isDesktopExeRuntime()) return;
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/gate/stream-stop', {
      method: 'POST',
      headers,
      body: JSON.stringify({ host: sanitizeHost(host), token }),
      cache: 'no-store',
    });
  } catch {
    // Ignore errors when stopping an already closed stream
  }
}

export interface GateLiveStreamResponse {
  ok: boolean;
  engine?: 'go2rtc' | 'snapshot';
  streamName?: string;
  go2rtcPort?: number;
  subtype?: number;
  channel?: number;
  port?: number;
  cameraTitle?: string;
  token?: string;
  snapshotUrl?: string;
  go2rtcMessage?: string;
  browserMode?: boolean;
  error?: string;
}

export async function ensureGateLiveStream(
  config: GateConfig,
  signal?: AbortSignal
): Promise<GateLiveStreamResponse> {
  const host = sanitizeHost(config.cameraHost);
  if (!config.cameraEnabled) {
    return { ok: false, error: 'Câmera desativada nas configurações.' };
  }
  if (!host) {
    return { ok: false, error: 'IP do DVR não configurado.' };
  }
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      browserMode: true,
      error:
        'A imagem ao vivo da câmera Intelbras funciona dentro do MeriPoboTI.exe na rede local.',
    };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/gate/live-stream', {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        host,
        port: config.cameraPort,
        rtspPort: 554,
        username: config.cameraUsername.trim(),
        password: config.cameraPassword,
        channel: config.cameraChannel,
        subtype: config.cameraUseExtraStream ? 1 : 0,
      }),
      cache: 'no-store',
    });
    if (res.status === 404) {
      return { ok: false, error: 'legacy_exe' };
    }
    const data = (await res.json()) as GateLiveStreamResponse;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || 'Não foi possível iniciar o vídeo HD do DVR.',
      };
    }
    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false };
    }
    return { ok: false, error: 'legacy_exe' };
  }
}

