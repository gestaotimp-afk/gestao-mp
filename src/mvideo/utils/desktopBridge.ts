import { Device, DiscoveredDevice, NetworkInterfaceInfo } from '../types/vms';
import { getEmbeddedMVideoBridge } from './mvideoEmbeddedBridge';
import { getLocalNowSec, getLocalTodayIso, pad2 } from './formatters';

export interface DesktopPortProbeResult {
  port: number;
  open: boolean;
  latencyMs: number | null;
  error: string;
}

export interface DesktopDeviceTestResult {
  ok: boolean;
  host: string;
  serviceOpen?: boolean;
  rtspOpen?: boolean;
  httpOpen?: boolean;
  ports?: Record<number, DesktopPortProbeResult>;
  message: string;
}

export interface DesktopGatewayStatus {
  running: boolean;
  port: number;
  streamCount: number;
  exeFound: boolean;
  go2rtcFolder: string;
  message?: string;
}

export interface DesktopRecordingSegment {
  startSec: number;
  endSec: number;
  type: 'regular' | 'alarm' | 'motion' | 'smart' | 'pos';
}

export interface MVideoDesktopBridge {
  isDesktop: true;
  openFolder: (folderKey: string) => Promise<{ ok: boolean; target?: string }>;
  selectUpdateFile: () => Promise<{ filePath: string; name: string; sizeBytes: number; content: string } | null>;
  applyHtmlUpdate: (htmlContent: string) => Promise<{ ok: boolean; target?: string }>;
  applyZipUpdateDialog: () => Promise<{
    ok: boolean;
    canceled?: boolean;
    version?: string;
    notes?: string;
    filename?: string;
    fullPackage?: boolean;
    requiresRestart?: boolean;
    engineLockedInAsar?: boolean;
    engineVersion?: string;
    stagedFolder?: string;
    error?: string;
  }>;
  applyZipBase64: (
    base64Data: string,
    filename: string
  ) => Promise<{ ok: boolean; version?: string; notes?: string; filename?: string; error?: string }>;
  rollbackUpdate: () => Promise<{ ok: boolean }>;
  reloadApp: () => Promise<{ ok: boolean }>;
  getAppInfo: () => Promise<{
    isDesktop: true;
    version: string;
    isAsar?: boolean;
    engineSupportsHotSwap?: boolean;
    stagedPackageExists?: boolean;
    stagedPackagePath?: string;
    localApiPort?: number;
    go2rtcPort?: number;
    go2rtcExeFound?: boolean;
    ffmpegExeFound?: boolean;
    usingOverride?: boolean;
  }>;
  testDevice: (payload: {
    ip: string;
    port?: number;
    rtspPort?: number;
    webPort?: number;
  }) => Promise<DesktopDeviceTestResult>;
  getNetworkInterfaces?: () => Promise<{ ok: boolean; interfaces: NetworkInterfaceInfo[] }>;
  discoverDevices?: (payload?: {
    timeoutMs?: number;
    includeOnvif?: boolean;
    ranges?: string;
    ports?: number[];
  }) => Promise<{
    ok: boolean;
    devices: DiscoveredDevice[];
    interfaces?: NetworkInterfaceInfo[];
    scannedAt?: string;
    error?: string;
  }>;
  inspectDevice?: (payload: {
    ip: string;
    port?: number;
    webPort?: number;
    username?: string;
    password?: string;
  }) => Promise<{
    ok: boolean;
    authFailed?: boolean;
    error?: string;
    ip?: string;
    port?: number;
    webPort?: number;
    rtspPort?: number;
    mac?: string;
    type?: Device['type'];
    model?: string;
    serialNumber?: string;
    analogChannels?: number;
    ipChannels?: number;
    channelsCount?: number;
    channels?: Array<{ number: number; name: string; osdName: string }>;
  }>;
  openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }>;
  getGatewayStatus: () => Promise<DesktopGatewayStatus>;
  startGateway: (devices: Device[]) => Promise<DesktopGatewayStatus & { ok?: boolean }>;
  installGateway?: (devices: Device[]) => Promise<DesktopGatewayStatus & { ok?: boolean }>;
  syncGatewayStreams: (devices: Device[]) => Promise<DesktopGatewayStatus & { ok?: boolean; registered?: number }>;
  startPlaybackStream?: (payload: {
    device: Device;
    channelNumber: number;
    date: string;
    startTimeSec: number;
    endTimeSec: number;
    scale?: number;
    playStrategy?: string;
  }) => Promise<{ ok: boolean; streamName?: string; port?: number; proxied?: boolean; proxyToken?: string; appliedScale?: number; error?: string }>;
  getPlaybackStats?: (token: string) => Promise<{
    ok: boolean;
    requestedScale?: number;
    echoedScale?: number;
    echoedRateControl?: string;
    acceptedRateControl?: boolean;
    attempt?: string;
    statusCode?: number;
    bytesReceived?: number;
    kbps?: number;
    elapsedSec?: number;
  }>;
  listRecordings?: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
    date: string;
  }) => Promise<{ ok: boolean; segments: DesktopRecordingSegment[]; error?: string }>;
  listRecordedDays?: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
    year: number;
    month: number;
  }) => Promise<{ ok: boolean; days: string[]; error?: string }>;
  fetchSnapshot: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
  }) => Promise<{ ok: boolean; dataUrl?: string; port?: number; error?: string }>;
  saveFile?: (payload: {
    title?: string;
    defaultFilename: string;
    dataUrl?: string;
    base64?: string;
    bytes?: ArrayBuffer;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; bytes?: number; error?: string }>;
  downloadDvrClip?: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
    date: string;
    startSec: number;
    endSec: number;
    subtype?: 0 | 1;
    defaultFilename: string;
  }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; bytes?: number; format?: string; error?: string }>;
  prepareDvrClip?: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
    date: string;
    startSec: number;
    endSec: number;
    subtype?: 0 | 1;
    format?: 'mp4' | 'dav';
  }) => Promise<{
    ok: boolean;
    url?: string;
    filename?: string;
    bytes?: number;
    format?: string;
    notSupported?: boolean;
    error?: string;
  }>;
  getFfmpegStatus?: () => Promise<{ ok: boolean; exeFound: boolean; exePath: string; ffmpegFolder: string }>;
  installFfmpeg?: () => Promise<{ ok: boolean; exeFound: boolean; exePath?: string; message?: string }>;
  preparePlaybackMp4?: (payload: {
    ip: string;
    webPort?: number;
    username?: string;
    password?: string;
    channel: number;
    date: string;
    startSec: number;
    durationSec?: number;
    subtype?: 0 | 1;
  }) => Promise<{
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
  }>;
  loadState?: () => Promise<Record<string, unknown>>;
  saveState?: (patch: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  onDownloadProgress?: (cb: (data: DesktopDownloadProgress) => void) => () => void;
  onWindowMoved?: (cb: (data: { reason?: string; ts?: number }) => void) => () => void;
  windowMinimize?: () => Promise<{ ok: boolean }>;
  windowToggleMaximize?: () => Promise<{ ok: boolean; maximized: boolean }>;
  windowClose?: () => Promise<{ ok: boolean }>;
  windowIsMaximized?: () => Promise<{ maximized: boolean }>;
  onWindowMaximized?: (cb: (isMaximized: boolean) => void) => () => void;
}

export interface DesktopDownloadProgress {
  phase: 'waiting_dialog' | 'connecting' | 'downloading' | 'converting' | 'done';
  percent: number;
  bytes: number;
  totalBytes: number;
  estimated?: boolean;
}

export interface SaveFilePickerHandle {
  name: string;
  createWritable: () => Promise<{
    write: (data: Blob | Uint8Array | BufferSource) => Promise<void>;
    close: () => Promise<void>;
    abort?: () => Promise<void>;
  }>;
}

export interface SaveDialogFilterOption {
  description: string;
  accept: Record<string, string[]>;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = /^data:([^;]+)/.exec(header || '');
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(b64 || '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Call SYNCHRONOUSLY as the first await inside a button click handler so
 * Chrome/Edge --app mode guarantees the native Windows Explorer Save dialog
 * opens immediately right in front of the app window.
 */
export async function openSaveFilePickerHandle(
  suggestedName: string,
  types: SaveDialogFilterOption[]
): Promise<
  | { status: 'picked'; handle: SaveFilePickerHandle }
  | { status: 'canceled' }
  | { status: 'unsupported' }
> {
  if (typeof window === 'undefined') return { status: 'unsupported' };
  const pickerFn = (
    window as Window & {
      showSaveFilePicker?: (opts: {
        suggestedName?: string;
        types?: SaveDialogFilterOption[];
        excludeAcceptAllOption?: boolean;
      }) => Promise<SaveFilePickerHandle>;
    }
  ).showSaveFilePicker;

  if (typeof pickerFn !== 'function') return { status: 'unsupported' };
  try {
    const handle = await pickerFn({ suggestedName, types });
    return { status: 'picked', handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'canceled' };
    }
    return { status: 'unsupported' };
  }
}

export async function writeDataUrlToFileHandle(
  handle: SaveFilePickerHandle,
  dataUrl: string
): Promise<{ ok: boolean; filePath?: string; bytes?: number; error?: string }> {
  try {
    const blob = dataUrl.startsWith('data:')
      ? dataUrlToBlob(dataUrl)
      : await (await fetch(dataUrl)).blob();
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { ok: true, filePath: handle.name, bytes: blob.size };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao gravar arquivo no disco.',
    };
  }
}

export async function streamUrlToFileHandle(
  handle: SaveFilePickerHandle,
  url: string,
  onProgress?: (writtenBytes: number, totalBytes: number) => void
): Promise<{ ok: boolean; filePath?: string; bytes?: number; error?: string }> {
  let writable: Awaited<ReturnType<SaveFilePickerHandle['createWritable']>> | null = null;
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) {
      throw new Error(`Falha ao ler arquivo preparado (${resp.status}).`);
    }
    const total = Number(resp.headers.get('content-length') || 0);
    writable = await handle.createWritable();
    const reader = resp.body?.getReader();
    if (!reader) {
      const blob = await resp.blob();
      await writable.write(blob);
      await writable.close();
      onProgress?.(blob.size, blob.size);
      return { ok: true, filePath: handle.name, bytes: blob.size };
    }
    let written = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        await writable.write(value);
        written += value.byteLength;
        onProgress?.(written, total || written);
      }
    }
    await writable.close();
    return { ok: true, filePath: handle.name, bytes: written };
  } catch (err) {
    if (writable?.abort) {
      try {
        await writable.abort();
      } catch {
        // ignore abort cleanup failure
      }
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao gravar vídeo no computador.',
    };
  }
}

/**
 * Always asks the user WHERE to save the file on their PC:
 * 1) Pre-picked FileSystemFileHandle (instant user-gesture dialog)
 * 2) Web File System Access API window.showSaveFilePicker (opens reliably in front on Chrome/Edge --app)
 * 3) Desktop native WinForms dialog fallback (MeriPoboTI.exe)
 * 4) Standard browser download fallback
 */
export async function saveDataUrlWithDialog(
  dataUrl: string,
  defaultFilename: string,
  options?: {
    title?: string;
    mimeType?: string;
    filterName?: string;
    extensions?: string[];
    existingHandle?: SaveFilePickerHandle | null;
  }
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }> {
  if (options?.existingHandle) {
    return writeDataUrlToFileHandle(options.existingHandle, dataUrl);
  }

  const ext = (defaultFilename.split('.').pop() || 'png').toLowerCase();
  const extensions = options?.extensions || [ext];
  const filterName = options?.filterName || (ext === 'png' ? 'Imagem PNG' : ext === 'dav' ? 'Vídeo DVR' : 'Vídeo MP4');
  const mimeType = options?.mimeType || (ext === 'png' ? 'image/png' : ext === 'webm' ? 'video/webm' : 'video/mp4');

  // Prefer Chromium/Edge native Save picker first so the folder dialog always opens immediately in front of the app window
  const picked = await openSaveFilePickerHandle(defaultFilename, [
    {
      description: filterName,
      accept: { [mimeType]: extensions.map((e) => `.${e}`) },
    },
  ]);
  if (picked.status === 'canceled') {
    return { ok: false, canceled: true };
  }
  if (picked.status === 'picked') {
    return writeDataUrlToFileHandle(picked.handle, dataUrl);
  }

  const bridge = getDesktopBridge();
  if (bridge?.saveFile) {
    return bridge.saveFile({
      title: options?.title || 'Salvar arquivo',
      defaultFilename,
      dataUrl,
      filters: [{ name: filterName, extensions }],
    });
  }

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = defaultFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return { ok: true, filePath: defaultFilename };
}

export function getDesktopBridge(): MVideoDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as Window & { mvideoDesktop?: MVideoDesktopBridge }).mvideoDesktop;
  if (b && b.isDesktop) return b;
  return getEmbeddedMVideoBridge();
}

/**
 * Generates the exact go2rtc stream name used by electron/main.cjs
 * (Intelbras/Dahua RTSP: /cam/realmonitor?channel=N&subtype=1|0)
 */
export function getGo2RtcStreamName(deviceId: string, channelNumber: number, quality: 'sub' | 'main'): string {
  return `${deviceId}_ch${channelNumber}_${quality}`;
}

export function buildGo2RtcPlayerUrl(
  deviceId: string,
  channelNumber: number,
  quality: 'sub' | 'main',
  port = 1984
): string {
  const src = getGo2RtcStreamName(deviceId, channelNumber, quality);
  // Multi-camera grids (sub) MUST use MSE to avoid Chromium WebRTC peer-connection caps/lag.
  // Single maximized camera (main) uses WebRTC with MSE fallback for lowest latency.
  const mode = quality === 'main' ? 'webrtc,mse' : 'mse';
  return `http://127.0.0.1:${port}/stream.html?src=${encodeURIComponent(src)}&mode=${mode}&background=false`;
}

export function formatDahuaRtspTimestamp(dateStr: string, timeSec: number): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr.replace(/-/g, '_') : getLocalTodayIso().replace(/-/g, '_');
  const total = Math.max(0, Math.min(86399, Math.floor(timeSec || 0)));
  const hh = pad2(Math.floor(total / 3600));
  const mm = pad2(Math.floor((total % 3600) / 60));
  const ss = pad2(total % 60);
  return `${safeDate}_${hh}_${mm}_${ss}`;
}

/**
 * Registers an Intelbras/Dahua RTSP playback stream directly against the local go2rtc API
 * (http://127.0.0.1:1984/api/streams with origin: "*"), so playback works immediately even
 * when Atualização (.zip) is applied on top of an older .EXE build.
 */
export async function registerGo2RtcPlaybackDirect(options: {
  device: Device;
  channelNumber: number;
  date: string;
  startTimeSec: number;
  endTimeSec?: number;
  subtype?: 0 | 1;
  port?: number;
}): Promise<{ ok: boolean; streamName?: string; port?: number; error?: string }> {
  const { device, channelNumber, date, startTimeSec, subtype, port = 1984 } = options;
  if (!device || !device.ip) {
    return { ok: false, error: 'Dispositivo inválido para reprodução.' };
  }
  if (device.connectionMode === 'cloud') {
    return { ok: false, error: 'Reprodução RTSP requer conexão IP/Domínio local.' };
  }
  const host = (device.connectionMode === 'alt_ip' && device.altIp ? device.altIp : device.ip).trim();
  const rtspPort = Number(device.rtspPort) || 554;
  const user = encodeURIComponent(device.username || 'admin');
  const pass = encodeURIComponent(device.password || '');
  const ch = Math.max(1, Number(channelNumber) || 1);

  const today = getLocalTodayIso();
  const nowSec = getLocalNowSec();
  let safeStart = Math.max(0, Math.min(86399, Math.floor(startTimeSec || 0)));
  let safeEnd = Math.max(safeStart + 60, Math.min(86399, Math.floor(options.endTimeSec ?? 86399)));
  if (date === today && safeEnd > nowSec) {
    safeEnd = Math.max(60, nowSec);
    if (safeStart >= safeEnd) {
      safeStart = Math.max(0, safeEnd - 300);
    }
  }

  const startTs = formatDahuaRtspTimestamp(date, safeStart);
  const endTs = formatDahuaRtspTimestamp(date, safeEnd);
  const streamName = `${device.id}_pb_ch${ch}_${Date.now()}`;
  const subtypeParam = typeof subtype === 'number' ? `&subtype=${subtype}` : '';
  const rtspUrl =
    `rtsp://${user}:${pass}@${host}:${rtspPort}/cam/playback?channel=${ch}` +
    `${subtypeParam}&starttime=${startTs}&endtime=${endTs}#backchannel=0`;

  const apiUrl = `http://127.0.0.1:${port}/api/streams?name=${encodeURIComponent(streamName)}&src=${encodeURIComponent(rtspUrl)}`;
  try {
    const res = await fetch(apiUrl, { method: 'PUT', cache: 'no-store' });
    if (!res.ok) {
      return { ok: false, error: `go2rtc retornou HTTP ${res.status} ao registrar a gravação.` };
    }
    return { ok: true, streamName, port };
  } catch {
    return { ok: false, error: 'Motor go2rtc (porta 1984) não respondeu. Verifique se está ativo na Visualização.' };
  }
}

export async function removeGo2RtcStreamDirect(streamName: string, port = 1984): Promise<void> {
  if (!streamName) return;
  try {
    await fetch(`http://127.0.0.1:${port}/api/streams?name=${encodeURIComponent(streamName)}`, {
      method: 'DELETE',
      cache: 'no-store',
    });
  } catch {
    // ignore cleanup errors
  }
}

export async function fetchRecordingsSmart(payload: {
  ip: string;
  webPort?: number;
  username?: string;
  password?: string;
  channel: number;
  date: string;
}): Promise<{ ok: boolean; segments: DesktopRecordingSegment[]; needsExeUpdate?: boolean; error?: string }> {
  const bridge = getDesktopBridge();
  if (!bridge) return { ok: false, segments: [], needsExeUpdate: false };
  if (typeof bridge.listRecordings === 'function') {
    try {
      return await bridge.listRecordings(payload);
    } catch {
      return { ok: false, segments: [], error: 'Erro ao consultar gravações.' };
    }
  }
  try {
    const res = await fetch('/api/playback/recordings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('json')) {
      return { ok: false, segments: [], needsExeUpdate: true };
    }
    return await res.json();
  } catch {
    return { ok: false, segments: [], needsExeUpdate: true };
  }
}

export async function fetchRecordedDaysSmart(payload: {
  ip: string;
  webPort?: number;
  username?: string;
  password?: string;
  channel: number;
  year: number;
  month: number;
}): Promise<{ ok: boolean; days: string[]; needsExeUpdate?: boolean; error?: string }> {
  const bridge = getDesktopBridge();
  if (!bridge) return { ok: false, days: [], needsExeUpdate: false };
  if (typeof bridge.listRecordedDays === 'function') {
    try {
      return await bridge.listRecordedDays(payload);
    } catch {
      return { ok: false, days: [], error: 'Erro ao consultar dias gravados no HD.' };
    }
  }
  try {
    const res = await fetch('/api/playback/calendar-days', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('json')) {
      return { ok: false, days: [], needsExeUpdate: true };
    }
    return await res.json();
  } catch {
    return { ok: false, days: [], needsExeUpdate: true };
  }
}

export async function discoverDevicesSmart(payload?: {
  timeoutMs?: number;
  includeOnvif?: boolean;
  ranges?: string;
  ports?: number[];
}): Promise<{
  ok: boolean;
  devices: DiscoveredDevice[];
  interfaces: NetworkInterfaceInfo[];
  scannedAt?: string;
  needsDesktop?: boolean;
  needsExeUpdate?: boolean;
  error?: string;
}> {
  const bridge = getDesktopBridge();
  if (!bridge) {
    return {
      ok: false,
      devices: [],
      interfaces: [],
      needsDesktop: true,
      error: 'A varredura automática UDP (37810/3702) funciona apenas no aplicativo desktop (.exe).',
    };
  }
  if (typeof bridge.discoverDevices === 'function') {
    try {
      const res = await bridge.discoverDevices(payload || {});
      return {
        ok: Boolean(res?.ok),
        devices: Array.isArray(res?.devices) ? res.devices : [],
        interfaces: Array.isArray(res?.interfaces) ? res.interfaces : [],
        scannedAt: res?.scannedAt,
        error: res?.error,
      };
    } catch (err) {
      return {
        ok: false,
        devices: [],
        interfaces: [],
        error: err instanceof Error ? err.message : 'Falha na varredura de rede.',
      };
    }
  }
  try {
    const res = await fetch('/api/discovery/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('json')) {
      return { ok: false, devices: [], interfaces: [], needsExeUpdate: true };
    }
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      devices: Array.isArray(data?.devices) ? data.devices : [],
      interfaces: Array.isArray(data?.interfaces) ? data.interfaces : [],
      scannedAt: data?.scannedAt,
    };
  } catch {
    return { ok: false, devices: [], interfaces: [], needsExeUpdate: true };
  }
}

export async function inspectDeviceSmart(payload: {
  ip: string;
  port?: number;
  webPort?: number;
  username?: string;
  password?: string;
}): Promise<{
  ok: boolean;
  authFailed?: boolean;
  error?: string;
  webPort?: number;
  rtspPort?: number;
  mac?: string;
  type?: Device['type'];
  model?: string;
  serialNumber?: string;
  analogChannels?: number;
  ipChannels?: number;
  channelsCount?: number;
  channels?: Array<{ number: number; name: string; osdName: string }>;
}> {
  const bridge = getDesktopBridge();
  if (!bridge) return { ok: false, error: 'Disponível apenas no aplicativo desktop.' };
  if (typeof bridge.inspectDevice === 'function') {
    try {
      return await bridge.inspectDevice(payload);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao consultar dispositivo.' };
    }
  }
  try {
    const res = await fetch('/api/discovery/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('json')) {
      return { ok: false, error: 'Atualize o aplicativo desktop para inspeção automática.' };
    }
    return await res.json();
  } catch {
    return { ok: false, error: 'Falha ao consultar informações do DVR/câmera.' };
  }
}

export async function openExternalUrlSmart(url: string): Promise<boolean> {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) return false;
  const bridge = getDesktopBridge();
  if (bridge?.openExternal) {
    const res = await bridge.openExternal(target);
    return Boolean(res?.ok);
  }
  try {
    const a = document.createElement('a');
    a.href = target;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}
