import JSZip from 'jszip';
import rawCsSource from '../../windows-exe/MeriPoboTI.cs?raw';
import rawNativeInstallerCs from '../../windows-exe/InstaladorNativo.cs?raw';
import rawNativeUpdaterCs from '../../windows-exe/AtualizadorNativo.cs?raw';
import rawBatScript from '../../windows-exe/compilar_instalador.bat?raw';
import rawUpdateBatScript from '../../windows-exe/atualizar_agora.bat?raw';
import rawIssScript from '../../windows-exe/instalador.iss?raw';
import rawReadmeText from '../../windows-exe/LEIA-ME.txt?raw';

export const DEFAULT_SHARED_APP_URL =
  'https://ais-pre-ypebq6et65e4ujhenkjydu-672879615094.us-east1.run.app';

export const DEFAULT_PREVIEW_APP_URL =
  'https://ais-dev-ypebq6et65e4ujhenkjydu-672879615094.us-east1.run.app';

export function getSuggestedBrowserAppUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.trim();
    if (/^https:\/\//i.test(origin) && !/localhost|127\.0\.0\.1/i.test(origin)) {
      return origin;
    }
  }
  return DEFAULT_SHARED_APP_URL;
}

export const OFFICIAL_EMBLEM_SRC = '/app-icon.png';

export const EMBEDDED_MODE_TOKEN = 'EMBUTIDO';

export type ExeExecutionMode = 'embedded' | 'online';

export type ExeLaunchMode =
  | 'panel-and-startup-alert'
  | 'alert-only-tray'
  | 'panel-manual-alert';

export type IconPresetId =
  | 'oficial-transparente'
  | 'oficial-dark'
  | 'oficial-amber'
  | 'custom';

export interface IconStudioSettings {
  preset: IconPresetId;
  borderRadiusPct: number;
  paddingPct: number;
  zoomPct: number;
  customImageUrl: string | null;
  customFileName: string | null;
}

export interface ExePackageOptions {
  executionMode: ExeExecutionMode;
  appUrl: string;
  launchMode: ExeLaunchMode;
  createDesktopShortcut: boolean;
  iconSettings: IconStudioSettings;
}

const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256] as const;

function toWindowsCrlf(text: string): string {
  return text.replace(/\r?\n/g, '\r\n');
}

export function normalizeAppUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_SHARED_APP_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function encodeMpk1Archive(
  entries: Array<{ path: string; data: Uint8Array }>
): Uint8Array {
  const encoder = new TextEncoder();
  const normalizedEntries = entries.map((entry) => {
    const cleanPath = entry.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const pathBytes = encoder.encode(cleanPath);
    if (pathBytes.byteLength > 0xffff) {
      throw new Error(`Caminho muito longo no pacote MPK1: ${cleanPath}`);
    }
    return {
      pathBytes,
      data: entry.data,
    };
  });

  // 4 bytes magic ("MPK1") + 4 bytes int32 count
  let totalBytes = 8;
  for (const item of normalizedEntries) {
    totalBytes += 2 + item.pathBytes.byteLength + 4 + item.data.byteLength;
  }

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  out[0] = 0x4d; // 'M'
  out[1] = 0x50; // 'P'
  out[2] = 0x4b; // 'K'
  out[3] = 0x31; // '1'
  view.setInt32(4, normalizedEntries.length, true);

  let offset = 8;
  for (const item of normalizedEntries) {
    view.setUint16(offset, item.pathBytes.byteLength, true);
    offset += 2;
    out.set(item.pathBytes, offset);
    offset += item.pathBytes.byteLength;
    view.setInt32(offset, item.data.byteLength, true);
    offset += 4;
    out.set(item.data, offset);
    offset += item.data.byteLength;
  }

  return out;
}

interface DesktopManifestResponse {
  version?: string;
  usePrefix?: boolean;
  files?: string[];
}

function validateMpk1Archive(data: Uint8Array): { valid: boolean; count: number; hasIndex: boolean } {
  if (data.byteLength < 8) return { valid: false, count: 0, hasIndex: false };
  if (data[0] !== 0x4d || data[1] !== 0x50 || data[2] !== 0x4b || data[3] !== 0x31) {
    return { valid: false, count: 0, hasIndex: false };
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getInt32(4, true);
  if (count <= 0 || count > 2000) return { valid: false, count: 0, hasIndex: false };
  const decoder = new TextDecoder('utf-8');
  let offset = 8;
  let hasIndex = false;
  for (let i = 0; i < count; i++) {
    if (offset + 2 > data.byteLength) return { valid: false, count: 0, hasIndex: false };
    const pathLen = view.getUint16(offset, true);
    offset += 2;
    if (offset + pathLen + 4 > data.byteLength) return { valid: false, count: 0, hasIndex: false };
    const name = decoder.decode(data.subarray(offset, offset + pathLen));
    if (name === 'index.html') hasIndex = true;
    offset += pathLen;
    const dataLen = view.getInt32(offset, true);
    offset += 4;
    if (dataLen < 0 || offset + dataLen > data.byteLength) {
      return { valid: false, count: 0, hasIndex: false };
    }
    offset += dataLen;
  }
  return { valid: offset === data.byteLength, count, hasIndex };
}

async function fetchWithRateRetry(url: string, maxRetries = 2): Promise<Response> {
  let attempt = 0;
  while (true) {
    const resp = await fetch(url, { cache: 'no-store' });
    if (resp.status !== 429 || attempt >= maxRetries) {
      return resp;
    }
    attempt += 1;
    await new Promise((resolve) => window.setTimeout(resolve, 900 * attempt));
  }
}

export async function fetchDesktopWebFiles(): Promise<
  Array<{ path: string; data: Uint8Array }>
> {
  const manifestResp = await fetchWithRateRetry(`/desktop-manifest.json?t=${Date.now()}`);
  if (!manifestResp.ok) {
    throw new Error(
      'Pacote web compilado (/desktop-manifest.json) indisponível. Recarregue a página ou execute o build antes de gerar o .EXE embutido.'
    );
  }

  const manifest = (await manifestResp.json()) as DesktopManifestResponse;
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  if (files.length === 0 || !files.includes('index.html')) {
    throw new Error(
      'O manifesto web do sistema (/desktop-manifest.json) está vazio ou sem index.html.'
    );
  }

  const basePrefix = manifest.usePrefix ? '/desktop-bundle/' : '/';
  const loaded: Array<{ path: string; data: Uint8Array }> = [];
  const batchSize = 2;

  for (let i = 0; i < files.length; i += batchSize) {
    const slice = files.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      slice.map(async (relPath) => {
        const cleanRel = relPath.replace(/^\/+/, '');
        const url = `${basePrefix}${encodeURI(cleanRel)}?t=${Date.now()}`;
        const resp = await fetchWithRateRetry(url);
        if (!resp.ok) {
          throw new Error(
            resp.status === 429
              ? 'Limite temporário de requisições da pré-visualização atingido (429). Aguarde alguns segundos e tente novamente.'
              : `Falha ao baixar arquivo embutido (${cleanRel}) — HTTP ${resp.status}.`
          );
        }
        if (cleanRel.endsWith('.js') || cleanRel.endsWith('.css')) {
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) {
            throw new Error(
              `Resposta inválida ao empacotar ${cleanRel}. Baixe o atualizador pela pré-visualização atual do sistema.`
            );
          }
        }
        const ab = await resp.arrayBuffer();
        return {
          path: cleanRel,
          data: new Uint8Array(ab),
        };
      })
    );
    loaded.push(...batchResults);
    if (i + batchSize < files.length) {
      await new Promise((resolve) => window.setTimeout(resolve, 120));
    }
  }

  return loaded;
}

export async function fetchDesktopWebArchive(): Promise<{
  pakBytes: Uint8Array;
  fileCount: number;
}> {
  try {
    const resp = await fetchWithRateRetry(`/desktop-bundle.pak?t=${Date.now()}`, 2);
    if (resp.ok) {
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const check = validateMpk1Archive(bytes);
      if (check.valid && check.hasIndex) {
        return { pakBytes: bytes, fileCount: check.count };
      }
    } else if (resp.status === 429) {
      throw new Error(
        'Limite temporário de requisições da pré-visualização atingido (429). Aguarde alguns segundos e tente novamente.'
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('429')) {
      throw err;
    }
    // Fallback to throttled manifest download if single .pak endpoint is unavailable
  }

  const webFiles = await fetchDesktopWebFiles();
  return {
    pakBytes: encodeMpk1Archive(webFiles),
    fileCount: webFiles.length,
  };
}

function formatPackageStamp(): { fileTag: string; displayLabel: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = now.getFullYear();
  const mm = pad(now.getMonth() + 1);
  const dd = pad(now.getDate());
  const hh = pad(now.getHours());
  const min = pad(now.getMinutes());
  const ss = pad(now.getSeconds());
  return {
    fileTag: `${yyyy}${mm}${dd}_${hh}${min}${ss}`,
    displayLabel: `${dd}/${mm}/${yyyy} ${hh}:${min}`,
  };
}

export function buildConfiguredIss(
  baseIss: string,
  options: Pick<ExePackageOptions, 'launchMode' | 'createDesktopShortcut'>
): string {
  let out = baseIss;

  if (!options.createDesktopShortcut) {
    out = out.replace(
      'Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"',
      'Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked'
    );
  }

  return toWindowsCrlf(out);
}

export function buildConfiguredCs(
  baseCs: string,
  targetOrUrl: string,
  executionMode: ExeExecutionMode = 'embedded'
): string {
  const resolvedValue =
    executionMode === 'embedded'
      ? EMBEDDED_MODE_TOKEN
      : normalizeAppUrl(targetOrUrl).replace(/"/g, '');
  return toWindowsCrlf(
    baseCs.replace(
      /private const string DefaultAppUrl = "[^"]*";/,
      `private const string DefaultAppUrl = "${resolvedValue}";`
    )
  );
}

export function buildConfiguredNativeInstallerCs(
  baseCs: string,
  options: Pick<ExePackageOptions, 'launchMode' | 'createDesktopShortcut'>
): string {
  const defaultDesktop = options.createDesktopShortcut ? 'true' : 'false';
  const defaultStartup = options.launchMode === 'panel-manual-alert' ? 'false' : 'true';
  const desktopAlertOnly = options.launchMode === 'alert-only-tray' ? 'true' : 'false';

  const out = baseCs
    .replace(
      /private const bool DefaultDesktopShortcut = (?:true|false);/,
      `private const bool DefaultDesktopShortcut = ${defaultDesktop};`
    )
    .replace(
      /private const bool DefaultStartupAlert = (?:true|false);/,
      `private const bool DefaultStartupAlert = ${defaultStartup};`
    )
    .replace(
      /private const bool DesktopShortcutAlertOnly = (?:true|false);/,
      `private const bool DesktopShortcutAlertOnly = ${desktopAlertOnly};`
    );

  return toWindowsCrlf(out);
}

/**
 * Encodes one or more PNG buffers into a standard multi-layer Windows .ICO file.
 * Supports 16x16 up to 256x256 (Vista/7/10/11, .NET csc.exe /win32icon, Inno Setup).
 */
export function encodePngImagesToIco(
  images: Array<{ size: number; pngBytes: Uint8Array }>
): Uint8Array {
  const count = images.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const totalDirSize = headerSize + dirEntrySize * count;

  let totalBytes = totalDirSize;
  for (const img of images) {
    totalBytes += img.pngBytes.byteLength;
  }

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);

  // ICONDIR header
  view.setUint16(0, 0, true); // Reserved (0)
  view.setUint16(2, 1, true); // Type (1 = ICO)
  view.setUint16(4, count, true); // Image count

  let dataOffset = totalDirSize;
  for (let i = 0; i < count; i += 1) {
    const img = images[i];
    const entryOffset = headerSize + i * dirEntrySize;
    const dimByte = img.size >= 256 ? 0 : img.size;

    view.setUint8(entryOffset + 0, dimByte); // Width
    view.setUint8(entryOffset + 1, dimByte); // Height
    view.setUint8(entryOffset + 2, 0); // Color count (0 = truecolor)
    view.setUint8(entryOffset + 3, 0); // Reserved
    view.setUint16(entryOffset + 4, 1, true); // Color planes
    view.setUint16(entryOffset + 6, 32, true); // Bits per pixel
    view.setUint32(entryOffset + 8, img.pngBytes.byteLength, true); // Size in bytes
    view.setUint32(entryOffset + 12, dataOffset, true); // Offset from start

    out.set(img.pngBytes, dataOffset);
    dataOffset += img.pngBytes.byteLength;
  }

  return out;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Não foi possível carregar a imagem do ícone.'));
    img.src = src;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderIconMaster1024(
  img: HTMLImageElement | null,
  settings: IconStudioSettings
): HTMLCanvasElement {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto gráfico indisponível para gerar o ícone.');
  }

  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const radiusPx = (settings.borderRadiusPct / 100) * (size / 2);

  ctx.save();
  if (radiusPx > 0) {
    drawRoundedRectPath(ctx, 0, 0, size, size, radiusPx);
    ctx.clip();
  }

  if (settings.preset === 'oficial-dark') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#132B52');
    grad.addColorStop(1, '#09152B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (settings.preset === 'oficial-amber') {
    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#17253B');
    grad.addColorStop(1, '#0B1324');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = Math.round(size * 0.036);
    if (radiusPx > 0) {
      drawRoundedRectPath(
        ctx,
        ctx.lineWidth / 2,
        ctx.lineWidth / 2,
        size - ctx.lineWidth,
        size - ctx.lineWidth,
        Math.max(0, radiusPx - ctx.lineWidth / 2)
      );
      ctx.stroke();
    } else {
      ctx.strokeRect(
        ctx.lineWidth / 2,
        ctx.lineWidth / 2,
        size - ctx.lineWidth,
        size - ctx.lineWidth
      );
    }
  }

  if (img) {
    const padPx = (settings.paddingPct / 100) * size;
    const avail = Math.max(16, size - padPx * 2);
    const zoomScale = 1 + settings.zoomPct / 100;
    const ratio = Math.min(avail / img.width, avail / img.height) * zoomScale;
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;
    const drawX = (size - drawW) / 2;
    const drawY = (size - drawH) / 2;

    ctx.drawImage(img, drawX, drawY, drawW, drawH);
  } else {
    ctx.fillStyle = '#102A4C';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#FBBF24';
    ctx.font = `bold ${Math.round(size * 0.42)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TI', size / 2, size / 2 + size * 0.03);
  }

  ctx.restore();
  return canvas;
}

function downscaleMipmapCanvas(
  master: HTMLCanvasElement,
  targetSize: number
): HTMLCanvasElement {
  let current: HTMLCanvasElement = master;
  while (current.width / 2 >= targetSize) {
    const nextW = Math.max(targetSize, Math.floor(current.width / 2));
    const step = document.createElement('canvas');
    step.width = nextW;
    step.height = nextW;
    const sCtx = step.getContext('2d');
    if (!sCtx) break;
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    sCtx.drawImage(current, 0, 0, nextW, nextW);
    current = step;
    if (nextW === targetSize) return current;
  }

  if (current.width === targetSize) return current;
  const out = document.createElement('canvas');
  out.width = targetSize;
  out.height = targetSize;
  const oCtx = out.getContext('2d');
  if (oCtx) {
    oCtx.imageSmoothingEnabled = true;
    oCtx.imageSmoothingQuality = 'high';
    oCtx.drawImage(current, 0, 0, targetSize, targetSize);
  }
  return out;
}

function drawIconToCanvas(
  img: HTMLImageElement | null,
  size: number,
  settings: IconStudioSettings,
  masterCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const master = masterCanvas ?? renderIconMaster1024(img, settings);
  return downscaleMipmapCanvas(master, size);
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error('Falha ao converter o ícone para PNG.'));
        return;
      }
      const ab = await blob.arrayBuffer();
      resolve(new Uint8Array(ab));
    }, 'image/png');
  });
}

export async function generateIconBundle(settings: IconStudioSettings): Promise<{
  previewDataUrl: string;
  logoPngBytes: Uint8Array;
  icoBytes: Uint8Array;
}> {
  const src =
    settings.preset === 'custom' && settings.customImageUrl
      ? settings.customImageUrl
      : OFFICIAL_EMBLEM_SRC;

  let loadedImg: HTMLImageElement | null = null;
  try {
    loadedImg = await loadHtmlImage(src);
  } catch {
    loadedImg = null;
  }

  const masterCanvas = renderIconMaster1024(loadedImg, settings);
  const layers: Array<{ size: number; pngBytes: Uint8Array }> = [];
  let previewDataUrl = '';
  let logoPngBytes: Uint8Array = new Uint8Array(0);

  for (const dim of ICO_SIZES) {
    const canvas = drawIconToCanvas(loadedImg, dim, settings, masterCanvas);
    const pngBytes = await canvasToPngBytes(canvas);
    layers.push({ size: dim, pngBytes });
    if (dim === 256) {
      previewDataUrl = canvas.toDataURL('image/png');
      logoPngBytes = pngBytes;
    }
  }

  const icoBytes = encodePngImagesToIco(layers);
  return { previewDataUrl, logoPngBytes, icoBytes };
}

export async function buildWindowsExeZipPackage(
  options: ExePackageOptions
): Promise<{
  blob: Blob;
  filename: string;
  embeddedFileCount: number;
  iconBundle: {
    previewDataUrl: string;
    logoPngBytes: Uint8Array;
    icoBytes: Uint8Array;
  };
}> {
  const cleanUrl = normalizeAppUrl(options.appUrl);
  const [iconBundle, webArchive] = await Promise.all([
    generateIconBundle(options.iconSettings),
    fetchDesktopWebArchive(),
  ]);
  const pakBytes = webArchive.pakBytes;
  const configuredCs = buildConfiguredCs(
    rawCsSource,
    cleanUrl,
    options.executionMode
  );
  const configuredNativeInstallerCs = buildConfiguredNativeInstallerCs(
    rawNativeInstallerCs,
    options
  );
  const configuredIss = buildConfiguredIss(rawIssScript, options);
  const configuredBat = toWindowsCrlf(rawBatScript);
  const configuredReadme = toWindowsCrlf(rawReadmeText);
  const urlTxtValue =
    options.executionMode === 'embedded'
      ? `${EMBEDDED_MODE_TOKEN}\r\n`
      : `${cleanUrl}\r\n`;

  const installerStamp = formatPackageStamp();
  const folderName = `MeriPoboTI_Instalador_${installerStamp.fileTag}`;
  const zip = new JSZip();
  const folder = zip.folder(folderName);
  if (!folder) {
    throw new Error('Não foi possível montar o diretório do pacote ZIP.');
  }

  folder.file('MeriPoboTI.cs', configuredCs);
  folder.file('InstaladorNativo.cs', configuredNativeInstallerCs);
  folder.file(
    'AtualizadorNativo.cs',
    toWindowsCrlf(
      rawNativeUpdaterCs.replace('__BUILD_LABEL__', installerStamp.displayLabel)
    )
  );
  folder.file('compilar_instalador.bat', configuredBat);
  folder.file('atualizar_agora.bat', toWindowsCrlf(rawUpdateBatScript));
  folder.file('instalador.iss', configuredIss);
  folder.file('url_sistema.txt', urlTxtValue);
  folder.file('LEIA-ME.txt', configuredReadme);
  folder.file('icone.ico', iconBundle.icoBytes);
  folder.file('logo.png', iconBundle.logoPngBytes);
  folder.file('app_payload.pak', pakBytes);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${folderName}.zip`,
    embeddedFileCount: webArchive.fileCount,
    iconBundle,
  };
}

export async function buildWindowsUpdaterZipPackage(
  options: Pick<ExePackageOptions, 'executionMode' | 'appUrl' | 'iconSettings'>
): Promise<{
  blob: Blob;
  filename: string;
  embeddedFileCount: number;
  iconBundle: {
    previewDataUrl: string;
    logoPngBytes: Uint8Array;
    icoBytes: Uint8Array;
  };
}> {
  const cleanUrl = normalizeAppUrl(options.appUrl);
  const [iconBundle, webArchive] = await Promise.all([
    generateIconBundle(options.iconSettings),
    fetchDesktopWebArchive(),
  ]);
  const pakBytes = webArchive.pakBytes;
  const configuredCs = buildConfiguredCs(
    rawCsSource,
    cleanUrl,
    options.executionMode
  );
  const urlTxtValue =
    options.executionMode === 'embedded'
      ? `${EMBEDDED_MODE_TOKEN}\r\n`
      : `${cleanUrl}\r\n`;

  const stamp = formatPackageStamp();
  const folderName = `MeriPoboTI_Atualizador_${stamp.fileTag}`;
  const zip = new JSZip();
  const folder = zip.folder(folderName);
  if (!folder) {
    throw new Error('Não foi possível montar o diretório do atualizador ZIP.');
  }

  const stampedUpdaterCs = toWindowsCrlf(
    rawNativeUpdaterCs.replace('__BUILD_LABEL__', stamp.displayLabel)
  );

  folder.file('MeriPoboTI.cs', configuredCs);
  folder.file('AtualizadorNativo.cs', stampedUpdaterCs);
  folder.file('atualizar_agora.bat', toWindowsCrlf(rawUpdateBatScript));
  folder.file('url_sistema.txt', urlTxtValue);
  folder.file('icone.ico', iconBundle.icoBytes);
  folder.file('logo.png', iconBundle.logoPngBytes);
  folder.file('app_payload.pak', pakBytes);

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${folderName}.zip`,
    embeddedFileCount: webArchive.fileCount,
    iconBundle,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
