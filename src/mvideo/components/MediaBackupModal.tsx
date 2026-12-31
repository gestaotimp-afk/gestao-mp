import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Crop, Film, RotateCcw, X } from 'lucide-react';
import { formatBytes, formatDuration, formatTimeSec } from '../utils/formatters';
import {
  DesktopDownloadProgress,
  SaveFilePickerHandle,
  getDesktopBridge,
  openSaveFilePickerHandle,
} from '../utils/desktopBridge';

interface CropRectNorm {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
}

export interface MediaBackupModalProps {
  slotIndex: number;
  cameraLabel: string;
  dateLabel: string;
  frameDataUrl: string;
  initialStartSec: number;
  initialEndSec: number;
  suggestedVideoFilename?: string;
  onClose: () => void;
  onSaveImage: (payload: {
    dataUrl: string;
    filename: string;
    cropped: boolean;
    width: number;
    height: number;
    fileHandle?: SaveFilePickerHandle | null;
  }) => Promise<{ ok?: boolean; error?: string } | void> | void;
  onSaveClip: (payload: { startSec: number; endSec: number; thumbnailUrl: string; cropped: boolean }) => Promise<void> | void;
  onSaveVideoPc?: (payload: {
    startSec: number;
    endSec: number;
    thumbnailUrl: string;
    cropped: boolean;
    fileHandle?: SaveFilePickerHandle | null;
    chosenFilename?: string;
  }) => Promise<{ ok?: boolean; error?: string } | void> | void;
}

function parseTimeToSec(val: string, fallback: number): number {
  const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(val.trim());
  if (!m) return fallback;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  const sec = m[3] ? Math.min(59, Math.max(0, Number(m[3]))) : 0;
  return h * 3600 + min * 60 + sec;
}

function cropDataUrl(sourceUrl: string, rect: CropRectNorm | null): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 960;
      const natH = img.naturalHeight || 540;
      const sx = rect ? Math.round(rect.x * natW) : 0;
      const sy = rect ? Math.round(rect.y * natH) : 0;
      const sw = rect ? Math.max(8, Math.round(rect.w * natW)) : natW;
      const sh = rect ? Math.max(8, Math.round(rect.h * natH)) : natH;

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: sourceUrl, width: natW, height: natH });
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve({ dataUrl: canvas.toDataURL('image/png'), width: sw, height: sh });
    };
    img.onerror = () => resolve({ dataUrl: sourceUrl, width: 960, height: 540 });
    img.src = sourceUrl;
  });
}

export const MediaBackupModal: React.FC<MediaBackupModalProps> = ({
  slotIndex,
  cameraLabel,
  dateLabel,
  frameDataUrl,
  initialStartSec,
  initialEndSec,
  suggestedVideoFilename,
  onClose,
  onSaveImage,
  onSaveClip,
  onSaveVideoPc,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [imgNatural, setImgNatural] = useState<{ w: number; h: number }>({ w: 960, h: 540 });
  const [crop, setCrop] = useState<CropRectNorm | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  const [startText, setStartText] = useState(() => formatTimeSec(initialStartSec));
  const [endText, setEndText] = useState(() => formatTimeSec(initialEndSec));
  const [saving, setSaving] = useState(false);
  const [savingMode, setSavingMode] = useState<'none' | 'image' | 'clip' | 'video_pc'>('none');
  const [dlProgress, setDlProgress] = useState<DesktopDownloadProgress | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const startSec = useMemo(() => parseTimeToSec(startText, initialStartSec), [startText, initialStartSec]);
  const endSec = useMemo(() => parseTimeToSec(endText, initialEndSec), [endText, initialEndSec]);
  const clipValid = endSec > startSec;
  const clipDuration = clipValid ? endSec - startSec : 0;

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onDownloadProgress) return;
    return bridge.onDownloadProgress((info) => {
      setDlProgress(info);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toNormalized = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNormalized(e.clientX, e.clientY);
    dragOriginRef.current = pt;
    setDragging(true);
    setCrop({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragOriginRef.current) return;
    const pt = toNormalized(e.clientX, e.clientY);
    const o = dragOriginRef.current;
    setCrop({
      x: Math.min(o.x, pt.x),
      y: Math.min(o.y, pt.y),
      w: Math.abs(pt.x - o.x),
      h: Math.abs(pt.y - o.y),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragging(false);
    dragOriginRef.current = null;
    setCrop((prev) => (prev && prev.w >= 0.025 && prev.h >= 0.025 ? prev : null));
  };

  const activeCrop = crop && crop.w >= 0.025 && crop.h >= 0.025 ? crop : null;
  const cropPxW = activeCrop ? Math.round(activeCrop.w * imgNatural.w) : imgNatural.w;
  const cropPxH = activeCrop ? Math.round(activeCrop.h * imgNatural.h) : imgNatural.h;

  const handleConfirmImage = async () => {
    if (saving) return;
    setActionError(null);
    const safeName = cameraLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const filename = `backup_${safeName}_${activeCrop ? 'area_' : ''}${Date.now()}.png`;

    // Open Windows Save dialog synchronously inside the click gesture so it ALWAYS opens right in front of the app window
    const picked = await openSaveFilePickerHandle(filename, [
      {
        description: 'Imagem PNG',
        accept: { 'image/png': ['.png'] },
      },
    ]);
    if (picked.status === 'canceled') return;

    setSaving(true);
    setSavingMode('image');
    try {
      const res = await cropDataUrl(frameDataUrl, activeCrop);
      const result = await onSaveImage({
        dataUrl: res.dataUrl,
        filename: picked.status === 'picked' ? picked.handle.name || filename : filename,
        cropped: Boolean(activeCrop),
        width: res.width,
        height: res.height,
        fileHandle: picked.status === 'picked' ? picked.handle : null,
      });
      if (result && result.ok === false && result.error) {
        setActionError(result.error);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao salvar imagem PNG.');
    } finally {
      setSaving(false);
      setSavingMode('none');
    }
  };

  const handleConfirmClip = async () => {
    if (!clipValid || saving) return;
    setActionError(null);
    setSaving(true);
    setSavingMode('clip');
    try {
      const res = activeCrop ? await cropDataUrl(frameDataUrl, activeCrop) : { dataUrl: frameDataUrl };
      await onSaveClip({
        startSec,
        endSec,
        thumbnailUrl: res.dataUrl,
        cropped: Boolean(activeCrop),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao salvar na aba Mídia.');
    } finally {
      setSaving(false);
      setSavingMode('none');
    }
  };

  const handleConfirmVideoPc = async () => {
    if (!clipValid || saving || !onSaveVideoPc) return;
    setActionError(null);
    const safeCam = cameraLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const safeRange = `${formatTimeSec(startSec).replace(/:/g, '-')}_a_${formatTimeSec(endSec).replace(/:/g, '-')}`;
    const defaultName =
      suggestedVideoFilename ||
      `backup_${safeCam}_${dateLabel.replace(/\//g, '-')}_${safeRange}.mp4`;

    // Open Windows Save dialog synchronously inside the click gesture before any DVR network request
    const picked = await openSaveFilePickerHandle(defaultName, [
      {
        description: 'Vídeo MP4',
        accept: { 'video/mp4': ['.mp4'] },
      },
      {
        description: 'Vídeo Original DVR (.dav)',
        accept: { 'application/octet-stream': ['.dav'] },
      },
    ]);
    if (picked.status === 'canceled') return;

    setSaving(true);
    setSavingMode('video_pc');
    setDlProgress({
      phase: picked.status === 'picked' ? 'connecting' : 'waiting_dialog',
      percent: picked.status === 'picked' ? 1 : 0,
      bytes: 0,
      totalBytes: 0,
    });
    try {
      const res = activeCrop ? await cropDataUrl(frameDataUrl, activeCrop) : { dataUrl: frameDataUrl };
      const result = await onSaveVideoPc({
        startSec,
        endSec,
        thumbnailUrl: res.dataUrl,
        cropped: Boolean(activeCrop),
        fileHandle: picked.status === 'picked' ? picked.handle : null,
        chosenFilename: picked.status === 'picked' ? picked.handle.name || defaultName : defaultName,
      });
      if (result && result.ok === false && result.error) {
        setActionError(result.error);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao salvar vídeo no PC.');
    } finally {
      setSaving(false);
      setSavingMode('none');
      setDlProgress(null);
    }
  };

  return (
    <div className="absolute inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="w-full max-w-[780px] bg-[#d4d6d8] border border-[#6e7780] rounded-[4px] shadow-2xl overflow-hidden text-[#1f2428] flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="h-[32px] shrink-0 bg-[#3f444a] border-b-[2px] border-[#009944] px-3 flex items-center justify-between text-white">
          <div className="flex items-center gap-2 text-[12px] font-semibold">
            <Crop className="w-3.5 h-3.5 text-[#4ade80]" />
            <span>Backup de Mídia — Quadro #{slotIndex + 1} · {cameraLabel}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/75 hover:text-white cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Crop Stage */}
        <div className="p-3 bg-[#c8ccd0] flex flex-col gap-2 overflow-y-auto">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#2b3036]">
            <span>
              Arraste o mouse sobre a imagem para selecionar apenas uma área do quadro, ou deixe sem seleção para salvar o quadro inteiro.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[10.5px] bg-[#3f444a] text-white px-2 py-0.5 rounded-[2px] tabular-nums">
                {activeCrop ? `Área: ${cropPxW}×${cropPxH}px` : `Inteiro: ${imgNatural.w}×${imgNatural.h}px`}
              </span>
              {activeCrop && (
                <button
                  type="button"
                  onClick={() => setCrop(null)}
                  className="h-[22px] px-2 bg-[#f3f4f5] hover:bg-white border border-[#9aa2aa] rounded-[2px] text-[10.5px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Quadro inteiro
                </button>
              )}
            </div>
          </div>

          <div className="w-full flex items-center justify-center bg-[#181c20] border border-[#525a62] rounded-[2px] overflow-hidden">
            <div
              ref={stageRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative select-none cursor-crosshair touch-none inline-block max-w-full"
            >
              <img
                src={frameDataUrl}
                alt={`Quadro ${cameraLabel}`}
                draggable={false}
                onLoad={(e) => {
                  const im = e.currentTarget;
                  if (im.naturalWidth && im.naturalHeight) {
                    setImgNatural({ w: im.naturalWidth, h: im.naturalHeight });
                  }
                }}
                className="block max-h-[46vh] w-auto max-w-full pointer-events-none"
              />

              {/* Dimmed overlay outside the selection box */}
              {crop && (crop.w > 0.005 || crop.h > 0.005) && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    backgroundColor: 'rgba(0,0,0,0.45)',
                    clipPath: `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${(crop.y * 100).toFixed(2)}%, ${(crop.x * 100).toFixed(2)}% ${(crop.y * 100).toFixed(2)}%, ${(crop.x * 100).toFixed(2)}% ${((crop.y + crop.h) * 100).toFixed(2)}%, ${((crop.x + crop.w) * 100).toFixed(2)}% ${((crop.y + crop.h) * 100).toFixed(2)}%, ${((crop.x + crop.w) * 100).toFixed(2)}% ${(crop.y * 100).toFixed(2)}%, 0% ${(crop.y * 100).toFixed(2)}%)`,
                  }}
                />
              )}

              {/* Selection frame */}
              {crop && (crop.w > 0.005 || crop.h > 0.005) && (
                <div
                  className="absolute border-2 border-[#22c55e] pointer-events-none shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                  }}
                >
                  <span className="absolute -top-5 left-0 bg-[#009944] text-white font-mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded-[2px] whitespace-nowrap">
                    {cropPxW}×{cropPxH}px
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Time interval selector for clip backup */}
          <div className="bg-[#e5e7e9] border border-[#b0b6bc] rounded-[2px] px-3 py-2 flex flex-col gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#1f2428]">Intervalo do clipe ({dateLabel}):</span>
              <label className="flex items-center gap-1">
                <span>Início</span>
                <input
                  type="text"
                  value={startText}
                  onChange={(e) => setStartText(e.target.value)}
                  onBlur={() => setStartText(formatTimeSec(startSec))}
                  className="w-[74px] h-[24px] px-1.5 bg-white border border-[#9aa2aa] rounded-[2px] font-mono text-[11px] tabular-nums"
                />
              </label>
              <label className="flex items-center gap-1">
                <span>Fim</span>
                <input
                  type="text"
                  value={endText}
                  onChange={(e) => setEndText(e.target.value)}
                  onBlur={() => setEndText(formatTimeSec(endSec))}
                  className="w-[74px] h-[24px] px-1.5 bg-white border border-[#9aa2aa] rounded-[2px] font-mono text-[11px] tabular-nums"
                />
              </label>
              <span className={`font-mono text-[10.5px] ${clipValid ? 'text-[#166534]' : 'text-[#b91c1c]'}`}>
                {clipValid ? `Duração: ${formatDuration(clipDuration)}` : 'Fim deve ser maior que Início'}
              </span>
            </div>

            {/* Inline error banner */}
            {actionError && (
              <div className="px-2.5 py-1.5 rounded-[2px] bg-[#fee2e2] border border-[#dc2626] text-[#991b1b] text-[11px] font-medium">
                {actionError}
              </div>
            )}

            {/* Real Download Progress Bar */}
            {savingMode === 'video_pc' && (
              <div className="space-y-1 pt-1 border-t border-[#cfd4d9]">
                <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#1f2428]">
                  <span>
                    {dlProgress?.phase === 'waiting_dialog'
                      ? 'Escolha a pasta para salvar no PC...'
                      : dlProgress?.phase === 'converting'
                      ? 'Convertendo vídeo para MP4...'
                      : dlProgress?.phase === 'done'
                      ? 'Salvamento concluído!'
                      : dlProgress && dlProgress.bytes > 0
                      ? 'Baixando gravação do DVR...'
                      : dlProgress?.phase === 'connecting'
                      ? 'Conectando ao DVR para iniciar download...'
                      : 'Aguardando resposta do DVR...'}
                  </span>
                  <span className="font-mono tabular-nums text-[#007a37]">
                    {dlProgress
                      ? `${dlProgress.estimated && dlProgress.percent < 100 ? '~' : ''}${Math.max(0, Math.min(100, dlProgress.percent))}%`
                      : '0%'}
                    {dlProgress && dlProgress.bytes > 0
                      ? dlProgress.totalBytes > 0
                        ? ` · ${formatBytes(dlProgress.bytes)} / ${formatBytes(dlProgress.totalBytes)}`
                        : ` · ${formatBytes(dlProgress.bytes)}`
                      : ''}
                  </span>
                </div>
                <div className="w-full h-[8px] bg-[#cbd2d9] rounded-[2px] overflow-hidden border border-[#9aa2aa]">
                  <div
                    className="h-full bg-[#009944] transition-all duration-150 ease-out"
                    style={{ width: `${dlProgress ? Math.max(2, Math.min(100, dlProgress.percent)) : 2}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-3 py-2.5 bg-[#dfe2e5] border-t border-[#adb3b8] flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-[30px] px-3 bg-[#f3f4f5] hover:bg-white border border-[#9aa2aa] rounded-[2px] text-[11.5px] font-medium cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleConfirmImage}
            className="h-[30px] px-3.5 bg-[#1d64a6] hover:bg-[#174f85] disabled:opacity-60 text-white rounded-[2px] text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{activeCrop ? 'Salvar área (PNG)' : 'Salvar PNG no PC'}</span>
          </button>
          {onSaveVideoPc && (
            <button
              type="button"
              disabled={saving || !clipValid}
              onClick={handleConfirmVideoPc}
              className="h-[30px] px-3.5 bg-[#009944] hover:bg-[#007a37] disabled:opacity-60 text-white rounded-[2px] text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
              title="Abre janela para escolher onde salvar o vídeo gravado do DVR no computador"
            >
              <Film className="w-3.5 h-3.5" />
              <span>
                {savingMode === 'video_pc'
                  ? dlProgress?.phase === 'waiting_dialog'
                    ? 'Escolhendo pasta...'
                    : dlProgress?.phase === 'converting'
                    ? `Convertendo ${dlProgress.percent}%...`
                    : dlProgress?.phase === 'connecting' && (!dlProgress.bytes || dlProgress.bytes === 0)
                    ? 'Conectando...'
                    : `Baixando ${dlProgress?.percent ?? 0}%...`
                  : 'Salvar vídeo no PC'}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={saving || !clipValid}
            onClick={handleConfirmClip}
            className="h-[30px] px-3 bg-[#4b5563] hover:bg-[#374151] disabled:opacity-60 text-white rounded-[2px] text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <Film className="w-3.5 h-3.5" />
            <span>Salvar na aba Mídia</span>
          </button>
        </div>
      </div>
    </div>
  );
};
