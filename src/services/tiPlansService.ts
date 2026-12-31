import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';

export type PlanCategory =
  | 'planejamento'
  | 'planejamento_mensal'
  | 'solucao'
  | 'melhoria'
  | 'manutencao';
export type PlanUnit = 'JAG' | 'LIM' | 'AMBAS';
export type PlanPriority = 'alta' | 'media' | 'baixa';
export type PlanStatus = 'pendente' | 'em_andamento' | 'concluido' | 'arquivado';

export interface TiPlanAttachment {
  id: string;
  ownerId: string;
  planId: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'video';
  storageType: 'storage' | 'inline';
  url: string;
  sizeBytes: number;
  createdAt?: Timestamp | null;
}

export const MAX_PLAN_ATTACHMENTS = 15;

export interface TiPlan {
  id: string;
  ownerId: string;
  title: string;
  category: PlanCategory;
  unit: PlanUnit;
  priority: PlanPriority;
  status: PlanStatus;
  responsible: string;
  targetDate: string;
  monthRef: string;
  problemDescription: string;
  solutionDetails: string;
  attachmentsCount?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiPlanInput {
  title: string;
  category: PlanCategory;
  unit: PlanUnit;
  priority: PlanPriority;
  status: PlanStatus;
  responsible: string;
  targetDate: string;
  monthRef?: string;
  problemDescription: string;
  solutionDetails: string;
}

function clamp(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function sanitizePlan(input: TiPlanInput) {
  return {
    title: clamp(input.title, 200) || 'Sem título',
    category: input.category,
    unit: input.unit,
    priority: input.priority,
    status: input.status,
    responsible: clamp(input.responsible, 120),
    targetDate: clamp(input.targetDate, 40),
    monthRef: clamp(input.monthRef, 10),
    problemDescription: clamp(input.problemDescription, 1500),
    solutionDetails: clamp(input.solutionDetails, 2000),
  };
}

export function subscribeTiPlans(
  uid: string,
  isAdmin: boolean,
  onData: (plans: TiPlan[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_plans';
  const q = isAdmin
    ? query(collection(db, path), limit(500))
    : query(collection(db, path), where('ownerId', '==', uid), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const items: TiPlan[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          title: String(data.title || ''),
          category: (data.category as PlanCategory) || 'planejamento',
          unit: (data.unit as PlanUnit) || 'AMBAS',
          priority: (data.priority as PlanPriority) || 'media',
          status: (data.status as PlanStatus) || 'pendente',
          responsible: String(data.responsible || ''),
          targetDate: String(data.targetDate || ''),
          monthRef: String(data.monthRef || ''),
          problemDescription: String(data.problemDescription || ''),
          solutionDetails: String(data.solutionDetails || ''),
          attachmentsCount:
            typeof data.attachmentsCount === 'number' && Number.isFinite(data.attachmentsCount)
              ? Math.max(0, Math.min(MAX_PLAN_ATTACHMENTS, Math.floor(data.attachmentsCount)))
              : 0,
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });
      items.sort((a, b) => {
        const ta = a.updatedAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? 0;
        return tb - ta;
      });
      onData(items);
    },
    (error) => {
      onError(error);
    }
  );
}

export async function createPlan(uid: string, input: TiPlanInput): Promise<string> {
  const path = 'ti_plans';
  try {
    const ref = doc(collection(db, path));
    const clean = sanitizePlan(input);
    await setDoc(ref, {
      ...clean,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePlan(planId: string, input: TiPlanInput): Promise<void> {
  const path = `ti_plans/${planId}`;
  try {
    const clean = sanitizePlan(input);
    await updateDoc(doc(db, 'ti_plans', planId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePlan(planId: string): Promise<void> {
  const path = `ti_plans/${planId}`;
  try {
    // Clean up attachment sub-documents first so no orphaned records remain
    try {
      const attSnap = await getDocs(
        query(collection(db, 'ti_plans', planId, 'attachments'), limit(MAX_PLAN_ATTACHMENTS))
      );
      await Promise.all(
        attSnap.docs.map((d) =>
          deleteDoc(doc(db, 'ti_plans', planId, 'attachments', d.id)).catch(() => undefined)
        )
      );
    } catch {
      // Proceed with deleting parent plan document
    }
    await deleteDoc(doc(db, 'ti_plans', planId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

async function compressPlanImageToDataUrl(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Não foi possível ler a imagem "${file.name}".`));
      el.src = objectUrl;
    });

    const attempts = [
      { maxDim: 1280, quality: 0.78 },
      { maxDim: 960, quality: 0.65 },
      { maxDim: 720, quality: 0.52 },
    ];

    for (const attempt of attempts) {
      const ratio = Math.min(1, attempt.maxDim / Math.max(img.width, img.height, 1));
      const width = Math.max(1, Math.round(img.width * ratio));
      const height = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Contexto gráfico indisponível para processar a foto.');
      }
      ctx.drawImage(img, 0, 0, width, height);

      const jpegUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      if (jpegUrl.length <= 750000) {
        return { dataUrl: jpegUrl, mimeType: 'image/jpeg' };
      }
      const webpUrl = canvas.toDataURL('image/webp', attempt.quality);
      if (webpUrl.startsWith('data:image/webp') && webpUrl.length <= 750000) {
        return { dataUrl: webpUrl, mimeType: 'image/webp' };
      }
    }

    throw new Error(`A foto "${file.name}" ficou muito grande mesmo após compressão.`);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readPlanFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler arquivo.'));
      }
    };
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

function sanitizePlanFileName(name: string): string {
  const cleaned = name.trim().replace(/[^\w.\-() ]+/g, '_').slice(0, 120);
  return cleaned || 'evidencia';
}

function mapPlanAttachmentDoc(
  id: string,
  planId: string,
  data: Record<string, unknown>
): TiPlanAttachment {
  return {
    id,
    ownerId: String(data.ownerId || ''),
    planId: String(data.planId || planId),
    fileName: String(data.fileName || 'evidencia'),
    mimeType: String(data.mimeType || ''),
    kind: data.kind === 'video' ? 'video' : 'image',
    storageType: data.storageType === 'storage' ? 'storage' : 'inline',
    url: String(data.url || ''),
    sizeBytes: Number(data.sizeBytes || 0),
    createdAt: (data.createdAt as Timestamp | null) || null,
  };
}

async function syncPlanAttachmentsCount(planId: string): Promise<number> {
  try {
    const snap = await getDocs(
      query(collection(db, 'ti_plans', planId, 'attachments'), limit(MAX_PLAN_ATTACHMENTS))
    );
    const nextCount = Math.min(MAX_PLAN_ATTACHMENTS, snap.size);
    await updateDoc(doc(db, 'ti_plans', planId), {
      attachmentsCount: nextCount,
      updatedAt: serverTimestamp(),
    });
    return nextCount;
  } catch {
    return 0;
  }
}

export async function fetchPlanAttachments(planId: string): Promise<TiPlanAttachment[]> {
  const path = `ti_plans/${planId}/attachments`;
  try {
    const snap = await getDocs(
      query(collection(db, 'ti_plans', planId, 'attachments'), limit(MAX_PLAN_ATTACHMENTS))
    );
    const items = snap.docs.map((d) => mapPlanAttachmentDoc(d.id, planId, d.data()));
    items.sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribePlanAttachments(
  planId: string,
  onData: (items: TiPlanAttachment[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'ti_plans', planId, 'attachments'), limit(MAX_PLAN_ATTACHMENTS));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => mapPlanAttachmentDoc(d.id, planId, d.data()));
      items.sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => {
      onError(error);
    }
  );
}

export async function uploadPlanAttachment(
  uid: string,
  planId: string,
  file: File
): Promise<TiPlanAttachment> {
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  if (!isImage && !isVideo) {
    throw new Error(`Formato não suportado para "${file.name}". Envie foto (imagem) ou vídeo.`);
  }

  const currentSnap = await getDocs(
    query(collection(db, 'ti_plans', planId, 'attachments'), limit(MAX_PLAN_ATTACHMENTS))
  );
  if (currentSnap.size >= MAX_PLAN_ATTACHMENTS) {
    throw new Error(`Limite de ${MAX_PLAN_ATTACHMENTS} fotos/vídeos por manutenção atingido.`);
  }

  const attRef = doc(collection(db, 'ti_plans', planId, 'attachments'));
  const path = `ti_plans/${planId}/attachments/${attRef.id}`;
  const safeName = sanitizePlanFileName(file.name);

  let url = '';
  let storageType: 'storage' | 'inline' = 'inline';
  let mimeType = (file.type || (isImage ? 'image/jpeg' : 'video/mp4')).split(';')[0].trim();
  let sizeBytes = Math.max(1, Math.min(Math.round(file.size || 1), 52428800));

  if (isImage) {
    const compressed = await compressPlanImageToDataUrl(file);
    url = compressed.dataUrl;
    mimeType = compressed.mimeType;
    sizeBytes = Math.max(1, Math.round((url.length * 3) / 4));
    storageType = 'inline';
  } else {
    if (sizeBytes > 35 * 1024 * 1024) {
      throw new Error(`O vídeo "${safeName}" passa de 35 MB. Envie um vídeo menor.`);
    }
    try {
      const fileRef = storageRef(storage, `ti_plans/${uid}/${planId}/${attRef.id}_${safeName}`);
      await uploadBytes(fileRef, file, { contentType: mimeType });
      url = await getDownloadURL(fileRef);
      storageType = 'storage';
    } catch {
      if (sizeBytes <= 600 * 1024) {
        url = await readPlanFileAsDataUrl(file);
        if (url.length > 880000) {
          throw new Error(`O vídeo "${safeName}" excede o limite inline.`);
        }
        storageType = 'inline';
      } else {
        throw new Error(
          `Não foi possível enviar o vídeo grande "${safeName}" (vídeos acima de 600 KB exigem o Firebase Storage ativado). Envie um vídeo mais curto ou fotos da manutenção.`
        );
      }
    }
  }

  try {
    await setDoc(attRef, {
      ownerId: uid,
      planId,
      fileName: safeName,
      mimeType,
      kind: isImage ? 'image' : 'video',
      storageType,
      url,
      sizeBytes,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await syncPlanAttachmentsCount(planId);

  return {
    id: attRef.id,
    ownerId: uid,
    planId,
    fileName: safeName,
    mimeType,
    kind: isImage ? 'image' : 'video',
    storageType,
    url,
    sizeBytes,
    createdAt: null,
  };
}

export async function deletePlanAttachment(
  planId: string,
  attachmentId: string
): Promise<void> {
  const path = `ti_plans/${planId}/attachments/${attachmentId}`;
  try {
    await deleteDoc(doc(db, 'ti_plans', planId, 'attachments', attachmentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  await syncPlanAttachmentsCount(planId);
}

