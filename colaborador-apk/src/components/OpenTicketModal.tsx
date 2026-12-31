import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import {
  Camera,
  CheckCircle2,
  Film,
  ImagePlus,
  Send,
  Square,
  Video,
  X,
} from 'lucide-react';
import {
  createCollaboratorTicket,
  getTicketDisplayCode,
  TI_WHATSAPP_CONTACTS,
  type CollaboratorProfile,
  type TicketUrgency,
  type TiTicket,
} from '../services/ticketsClientService';

interface OpenTicketModalProps {
  isOpen: boolean;
  uid: string;
  profile: CollaboratorProfile;
  onClose: () => void;
}

interface PendingAttachment {
  id: string;
  file: File;
  previewUrl: string;
  kind: 'image' | 'video';
  durationSec?: number;
}

const MAX_PHOTOS = 4;
const MAX_VIDEOS = 1;
const MAX_VIDEO_SECONDS = 10;

const URGENCY_OPTIONS: Array<{
  id: TicketUrgency;
  label: string;
  dotClass: string;
  activeClass: string;
}> = [
  {
    id: 'baixa',
    label: 'Baixa',
    dotClass: 'bg-emerald-400',
    activeClass: 'border-emerald-400/80 bg-emerald-500/15 text-emerald-200',
  },
  {
    id: 'media',
    label: 'Média',
    dotClass: 'bg-amber-400',
    activeClass: 'border-amber-400/80 bg-amber-500/15 text-amber-200',
  },
  {
    id: 'alta',
    label: 'Alta',
    dotClass: 'bg-orange-500',
    activeClass: 'border-orange-500/80 bg-orange-500/15 text-orange-200',
  },
  {
    id: 'critica',
    label: 'Crítica',
    dotClass: 'bg-rose-500',
    activeClass: 'border-rose-500/80 bg-rose-500/15 text-rose-200',
  },
];

function readVideoDurationSeconds(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    const cleanup = () => {
      URL.revokeObjectURL(url);
    };
    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      cleanup();
      resolve(dur);
    };
    video.onerror = () => {
      cleanup();
      resolve(0);
    };
    video.src = url;
  });
}

export function OpenTicketModal({
  isOpen,
  uid,
  profile,
  onClose,
}: OpenTicketModalProps) {
  const [requesterName, setRequesterName] = useState(profile.fullName);
  const [unit, setUnit] = useState<'JAG' | 'LIM'>(profile.defaultUnit);
  const [sector, setSector] = useState(profile.defaultSector);
  const [urgency, setUrgency] = useState<TicketUrgency>('media');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [createdTicket, setCreatedTicket] = useState<TiTicket | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  // In-app camera video recorder (auto-stops at 10 seconds)
  const [cameraOpen, setCameraOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(MAX_VIDEO_SECONDS);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const countdownIntervalRef = useRef<number | null>(null);

  const stopCameraResources = () => {
    if (countdownIntervalRef.current !== null) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors on teardown
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
    setCameraOpen(false);
    setSecondsLeft(MAX_VIDEO_SECONDS);
  };

  const pendingUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    pendingUrlsRef.current = pendingFiles.map((f) => f.previewUrl);
  }, [pendingFiles]);

  useEffect(() => {
    if (isOpen) {
      setRequesterName(profile.fullName);
      setUnit(profile.defaultUnit);
      setSector(profile.defaultSector);
      setUrgency('media');
      setTitle('');
      setDescription('');
      setPendingFiles((prev) => {
        for (const item of prev) {
          URL.revokeObjectURL(item.previewUrl);
        }
        return [];
      });
      setError('');
      setCreatedTicket(null);
      setWarnings([]);
    } else {
      stopCameraResources();
    }
  }, [isOpen, profile]);

  useEffect(() => {
    return () => {
      stopCameraResources();
      for (const url of pendingUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    if (cameraOpen && liveVideoRef.current && mediaStreamRef.current) {
      liveVideoRef.current.srcObject = mediaStreamRef.current;
      void liveVideoRef.current.play().catch(() => {
        // Ignore autoplay restrictions
      });
    }
  }, [cameraOpen]);

  if (!isOpen) return null;

  const photoCount = pendingFiles.filter((f) => f.kind === 'image').length;
  const videoCount = pendingFiles.filter((f) => f.kind === 'video').length;

  const isLikelyImageFile = (file: File) =>
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);

  const isLikelyVideoFile = (file: File) =>
    file.type.startsWith('video/') ||
    /\.(mp4|webm|mov|3gp|mkv)$/i.test(file.name);

  const appendImageFiles = (list: FileList | File[]) => {
    const incoming = Array.from(list).filter(isLikelyImageFile);
    if (incoming.length === 0) {
      setError('Selecione apenas imagens (fotos ou prints).');
      return;
    }

    const remaining = MAX_PHOTOS - photoCount;
    if (remaining <= 0) {
      setError(`Limite máximo de ${MAX_PHOTOS} fotos por chamado.`);
      return;
    }

    const selected = incoming.slice(0, remaining);
    const nextItems: PendingAttachment[] = selected.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      kind: 'image',
    }));

    if (incoming.length > remaining) {
      setError(`Limite máximo de ${MAX_PHOTOS} fotos: apenas ${remaining} adicionada(s).`);
    } else {
      setError('');
    }
    setPendingFiles((prev) => [...prev, ...nextItems]);
  };

  const appendVideoFile = async (file: File, knownDurationSec?: number) => {
    if (videoCount >= MAX_VIDEOS) {
      setError('É permitido apenas 1 vídeo (de até 10 segundos) por chamado.');
      return;
    }
    if (!isLikelyVideoFile(file)) {
      setError('Formato de vídeo não suportado.');
      return;
    }
    if (file.size > 35 * 1024 * 1024) {
      setError('O vídeo ultrapassa 35 MB.');
      return;
    }

    const durationSec =
      knownDurationSec ?? Math.round(await readVideoDurationSeconds(file));
    if (durationSec > MAX_VIDEO_SECONDS + 0.5) {
      setError(
        `O vídeo tem ${Math.round(durationSec)}s. O limite máximo é de ${MAX_VIDEO_SECONDS} segundos.`
      );
      return;
    }

    setError('');
    setPendingFiles((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        kind: 'video',
        durationSec: durationSec > 0 ? Math.min(MAX_VIDEO_SECONDS, Math.round(durationSec)) : MAX_VIDEO_SECONDS,
      },
    ]);
  };

  const handleOpenVideoCamera = async () => {
    if (videoCount >= MAX_VIDEOS) {
      setError('Você já anexou 1 vídeo. Remova o atual para gravar outro.');
      return;
    }

    // Try opening live device camera with automatic 10-second timer
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 640 },
            height: { ideal: 360 },
            frameRate: { ideal: 24 },
          },
          audio: true,
        });
        mediaStreamRef.current = stream;
        setError('');
        setSecondsLeft(MAX_VIDEO_SECONDS);
        setCameraOpen(true);
        return;
      } catch {
        // Fallback to native Android/iOS camera capture input
      }
    }

    videoInputRef.current?.click();
  };

  const handleStartRecording = () => {
    const stream = mediaStreamRef.current;
    if (!stream || isRecording) return;

    recordedChunksRef.current = [];
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : '';

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 320000,
        audioBitsPerSecond: 48000,
      });
    } catch {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    }

    const startedAt = Date.now();
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const elapsedSec = Math.max(
        1,
        Math.min(MAX_VIDEO_SECONDS, Math.round((Date.now() - startedAt) / 1000))
      );
      const blobType = recorder.mimeType || 'video/webm';
      const blob = new Blob(recordedChunksRef.current, { type: blobType });
      stopCameraResources();
      if (blob.size > 0) {
        const ext = blobType.includes('mp4') ? 'mp4' : 'webm';
        const videoFile = new File([blob], `camera-ti-${Date.now()}.${ext}`, {
          type: blobType.split(';')[0],
        });
        void appendVideoFile(videoFile, elapsedSec);
      }
    };

    recorder.start(250);
    setIsRecording(true);
    setSecondsLeft(MAX_VIDEO_SECONDS);

    countdownIntervalRef.current = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          if (countdownIntervalRef.current !== null) {
            window.clearInterval(countdownIntervalRef.current);
            countdownIntervalRef.current = null;
          }
          if (
            mediaRecorderRef.current &&
            mediaRecorderRef.current.state !== 'inactive'
          ) {
            mediaRecorderRef.current.stop();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handleStopRecordingEarly = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    } else {
      stopCameraResources();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      appendImageFiles(files);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!requesterName.trim()) {
      setError('Informe o nome do colaborador.');
      return;
    }
    if (!sector.trim()) {
      setError('Informe o setor ou local.');
      return;
    }
    if (!title.trim()) {
      setError('Informe o assunto ou problema.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await createCollaboratorTicket(
        uid,
        {
          requesterName,
          requesterContact:
            profile.contactPhone.trim() ||
            TI_WHATSAPP_CONTACTS.map((c) => c.phone).join(' / '),
          unit,
          sector,
          urgency,
          title,
          description,
        },
        pendingFiles.map((p) => p.file)
      );

      for (const item of pendingFiles) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setPendingFiles([]);
      setCreatedTicket(res.ticket);
      setWarnings(res.attachmentWarnings);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível enviar o chamado.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onPaste={handlePaste}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs sm:p-4"
    >
      <div className="w-full sm:max-w-xl bg-[#111827] border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-700 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <h2 className="text-lg font-bold text-white">
            {createdTicket
              ? `Chamado ${getTicketDisplayCode(createdTicket)} Enviado`
              : 'Abrir Ticket para Suporte TI'}
          </h2>
          <button
            type="button"
            onClick={() => {
              stopCameraResources();
              onClose();
            }}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {createdTicket ? (
          <div className="p-5 overflow-y-auto space-y-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-sm font-semibold text-white">
                Sua solicitação foi enviada com sucesso para a equipe!
              </p>
            </div>

            {warnings.length > 0 && (
              <div className="text-xs text-amber-200 bg-amber-950/60 border border-amber-700/50 rounded-xl p-3">
                {warnings.join(' ')}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl cursor-pointer"
            >
              Concluir
            </button>
          </div>
        ) : cameraOpen ? (
          <div className="p-5 overflow-y-auto space-y-4">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                <Camera className="w-4 h-4" />
                <span>Câmera — Vídeo de até {MAX_VIDEO_SECONDS} segundos</span>
              </span>
              <span
                className={`font-bold tabular-nums px-2.5 py-1 rounded-lg ${
                  isRecording
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'bg-slate-800 text-slate-200'
                }`}
              >
                {secondsLeft}s
              </span>
            </div>

            <div className="relative rounded-2xl overflow-hidden border border-slate-700 bg-black aspect-video">
              <video
                ref={liveVideoRef}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            </div>

            <p className="text-xs text-slate-400 text-center">
              O vídeo encerra automaticamente ao completar 10 segundos.
            </p>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={stopCameraResources}
                className="min-h-[48px] px-4 py-3 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              {isRecording ? (
                <button
                  type="button"
                  onClick={handleStopRecordingEarly}
                  className="flex-1 min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>Parar e Anexar ({secondsLeft}s)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  className="flex-1 min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Video className="w-4 h-4" />
                  <span>Iniciar Gravação (10s)</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="p-5 overflow-y-auto space-y-4 flex-1"
          >
            {error && (
              <div className="text-xs font-medium text-red-200 bg-red-950/60 border border-red-800 px-3 py-2.5 rounded-xl">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-300">
                Nome do Colaborador *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={requesterName}
                onChange={(e) => setRequesterName(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Unidade *
                </label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as 'JAG' | 'LIM')}
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="JAG">Fazenda de Jaguaruana</option>
                  <option value="LIM">Fazenda de Limoeiro</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Setor / Local *
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={sector}
                  onChange={(e) => setSector(e.target.value)}
                  placeholder="Ex: Indústria, Escritório, Balança"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Classificação por Cor *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {URGENCY_OPTIONS.map((u) => {
                    const selected = urgency === u.id;
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setUrgency(u.id)}
                        className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-xl border inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                          selected
                            ? u.activeClass
                            : 'bg-[#090E1A] border-slate-700 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${u.dotClass}`} />
                        <span>{u.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Assunto *
                </label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex: Notebook não liga ou impressora offline"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-300">
                Descrição
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Descreva o que está acontecendo..."
                className="w-full px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400 resize-y"
              />
            </div>

            {/* Photos (max 4) & Camera Video (max 10s) */}
            <div className="space-y-2.5">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    appendImageFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    void appendVideoFile(f);
                    e.target.value = '';
                  }
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 py-2.5 text-xs font-semibold text-amber-300 bg-[#162032] hover:bg-[#1E293B] border border-amber-500/35 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                  <span>Enviar Foto ({photoCount}/{MAX_PHOTOS})</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleOpenVideoCamera()}
                  className="min-h-[44px] px-3.5 py-2.5 text-xs font-semibold text-sky-300 bg-[#162032] hover:bg-[#1E293B] border border-sky-500/35 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Video className="w-4 h-4 shrink-0" />
                  <span>
                    Gravar Vídeo ({videoCount}/{MAX_VIDEOS} · máx {MAX_VIDEO_SECONDS}s)
                  </span>
                </button>
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Fotos: limite de apenas <strong className="text-slate-200">4 fotos</strong>. Vídeo: abre a <strong className="text-slate-200">câmera do celular</strong> para gravar apenas <strong className="text-slate-200">10 segundos</strong>.
              </p>

              {pendingFiles.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {pendingFiles.map((item) => (
                    <div
                      key={item.id}
                      className="relative rounded-xl border border-slate-700 bg-[#090E1A] overflow-hidden"
                    >
                      {item.kind === 'image' ? (
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="w-full h-20 object-cover"
                        />
                      ) : (
                        <div className="w-full h-20 flex flex-col items-center justify-center gap-1 px-2 text-center">
                          <Film className="w-5 h-5 text-sky-400" />
                          <span className="text-[11px] font-semibold text-sky-300">
                            Vídeo · {item.durationSec ?? MAX_VIDEO_SECONDS}s / máx {MAX_VIDEO_SECONDS}s
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setPendingFiles((prev) => {
                            URL.revokeObjectURL(item.previewUrl);
                            return prev.filter((p) => p.id !== item.id);
                          })
                        }
                        className="absolute top-1 right-1 p-1 rounded-md bg-black/75 text-white cursor-pointer"
                        aria-label="Remover anexo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Destino da solicitação */}
            <div className="pt-2 border-t border-slate-800 space-y-1 text-xs text-slate-300">
              <p className="font-semibold text-amber-300">
                Sua solicitação será enviada para SUPORTE T.I
              </p>
              <p className="text-slate-400">
                O pedido vai direto para o programa e para os 3 WhatsApps da TI cadastrados ({TI_WHATSAPP_CONTACTS.map((c) => c.name).join(', ')}).
              </p>
            </div>

            <div className="pt-2 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  stopCameraResources();
                  onClose();
                }}
                className="min-h-[48px] px-4 py-3 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{saving ? 'Enviando...' : 'Enviar para SUPORTE T.I'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
