import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Download,
  Film,
  Loader2,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  deletePlanAttachment,
  MAX_PLAN_ATTACHMENTS,
  subscribePlanAttachments,
  uploadPlanAttachment,
  type TiPlan,
  type TiPlanAttachment,
} from '../services/tiPlansService';

interface PlanMediaModalProps {
  plan: TiPlan;
  isAdmin: boolean;
  onClose: () => void;
  onAttachmentsChanged?: (planId: string, items: TiPlanAttachment[]) => void;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PlanMediaModal({
  plan,
  isAdmin,
  onClose,
  onAttachmentsChanged,
}: PlanMediaModalProps) {
  const [items, setItems] = useState<TiPlanAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [lightboxItem, setLightboxItem] = useState<TiPlanAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onChangedRef = useRef(onAttachmentsChanged);
  onChangedRef.current = onAttachmentsChanged;

  useEffect(() => {
    setLoading(true);
    setErrorMsg('');
    const unsub = subscribePlanAttachments(
      plan.id,
      (nextItems) => {
        setItems(nextItems);
        setLoading(false);
        onChangedRef.current?.(plan.id, nextItems);
      },
      (err) => {
        setLoading(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar as fotos e vídeos desta manutenção.'
        );
      }
    );
    return () => unsub();
  }, [plan.id]);

  const handleFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setErrorMsg('Sessão expirada. Faça login novamente para enviar arquivos.');
      return;
    }

    const remaining = MAX_PLAN_ATTACHMENTS - items.length;
    if (remaining <= 0) {
      setErrorMsg(`Limite máximo de ${MAX_PLAN_ATTACHMENTS} fotos/vídeos atingido.`);
      return;
    }

    setUploading(true);
    setErrorMsg('');
    setSuccessMsg('');
    const warnings: string[] = [];
    let uploadedCount = 0;

    for (const file of files.slice(0, remaining)) {
      try {
        await uploadPlanAttachment(currentUser.uid, plan.id, file);
        uploadedCount += 1;
      } catch (err) {
        warnings.push(
          err instanceof Error ? err.message : `Falha ao enviar "${file.name}".`
        );
      }
    }

    if (files.length > remaining) {
      warnings.push(
        `Apenas ${remaining} arquivo(s) foram enviados devido ao limite de ${MAX_PLAN_ATTACHMENTS} por manutenção.`
      );
    }

    setUploading(false);
    if (uploadedCount > 0) {
      setSuccessMsg(`${uploadedCount} arquivo(s) salvo(s) na manutenção.`);
    }
    if (warnings.length > 0) {
      setErrorMsg(warnings.join(' '));
    }
  };

  const handleDelete = async (item: TiPlanAttachment) => {
    setDeletingId(item.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await deletePlanAttachment(plan.id, item.id);
      if (lightboxItem?.id === item.id) {
        setLightboxItem(null);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível excluir o arquivo.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const photoCount = items.filter((i) => i.kind === 'image').length;
  const videoCount = items.filter((i) => i.kind === 'video').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-3xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="truncate">Fotos e Vídeos — {plan.title}</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 tabular-nums">
              {photoCount} foto(s) · {videoCount} vídeo(s) · limite de {MAX_PLAN_ATTACHMENTS} arquivos por tarefa
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {isAdmin && (
            <div className="rounded-xl border border-dashed border-sky-400/70 bg-sky-50/60 dark:border-sky-700/70 dark:bg-sky-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Adicionar fotos ou vídeos da tarefa executada
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Fotos entram automaticamente no PDF de relatório. Vídeos curtos vão anexados no e-mail e vídeos maiores entram com link.
                </p>
              </div>
              <div className="shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  multiple
                  onChange={(e) => void handleFilesSelected(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading || items.length >= MAX_PLAN_ATTACHMENTS}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Selecionar Fotos / Vídeos</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
              {successMsg}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Carregando arquivos...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center border border-slate-200 dark:border-slate-800 rounded-xl space-y-1.5">
              <Camera className="w-7 h-7 mx-auto text-slate-400 dark:text-slate-600" />
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nenhuma foto ou vídeo anexado nesta tarefa ainda.
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Clique em &ldquo;Selecionar Fotos / Vídeos&rdquo; acima para anexar evidências e enviar por PDF/e-mail.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0B1120] overflow-hidden flex flex-col"
                >
                  <div className="relative bg-slate-950 aspect-video flex items-center justify-center overflow-hidden">
                    {item.kind === 'image' ? (
                      <button
                        type="button"
                        onClick={() => setLightboxItem(item)}
                        className="group relative w-full h-full cursor-pointer"
                        title="Clique para ampliar"
                      >
                        <img
                          src={item.url}
                          alt={item.fileName}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center">
                          <ZoomIn className="w-6 h-6 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                        </span>
                      </button>
                    ) : (
                      <video
                        src={item.url}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      />
                    )}
                  </div>

                  <div className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex items-center gap-1.5">
                      {item.kind === 'image' ? (
                        <Camera className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                      ) : (
                        <Film className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {item.fileName}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.kind === 'image' ? 'Foto' : 'Vídeo'}
                          {item.sizeBytes ? ` · ${formatSize(item.sizeBytes)}` : ''}
                          {item.kind === 'video' && item.storageType === 'storage' ? ' · Link na nuvem' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={item.url}
                        download={item.fileName}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Baixar arquivo"
                        className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-sky-400 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item)}
                          title="Excluir arquivo"
                          className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-red-950/50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {deletingId === item.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-[#F1F5F9] border-t border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-3 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 dark:text-slate-200 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>

      {/* Fullscreen Lightbox for Photo Zoom */}
      {lightboxItem && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxItem(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxItem(null)}
            aria-label="Fechar visualização"
            className="absolute top-4 right-4 p-2 rounded-full bg-slate-900/80 text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxItem.url}
            alt={lightboxItem.fileName}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
