import { type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';

export type TicketUnit = 'JAG' | 'LIM' | 'AMBAS';
export type TicketUrgency = 'baixa' | 'media' | 'alta' | 'critica';
export type TicketStatus =
  | 'aberto'
  | 'em_atendimento'
  | 'aguardando_usuario'
  | 'resolvido'
  | 'cancelado';

export interface TiWhatsappContact {
  id: string;
  name: string;
  phone: string;
  label: string;
}

export const TI_WHATSAPP_CONTACTS: TiWhatsappContact[] = [
  { id: 'james', name: 'James', phone: '88993271130', label: '88 99327-1130 - James' },
  { id: 'hugo', name: 'Hugo', phone: '88992711231', label: '88 99271-1231 - Hugo' },
  { id: 'lucas', name: 'Lucas', phone: '88993151656', label: '88 99315-1656 - Lucas' },
];

export interface CollaboratorProfile {
  fullName: string;
  defaultUnit: 'JAG' | 'LIM';
  defaultSector: string;
  contactPhone: string;
}

export interface TiTicket {
  id: string;
  ownerId: string;
  ticketCode: string;
  osCode?: string;
  requesterName: string;
  requesterContact: string;
  unit: TicketUnit;
  sector: string;
  category: string;
  urgency: TicketUrgency;
  title: string;
  description: string;
  status: TicketStatus;
  assignedTo: string;
  resolution: string;
  attachmentsCount: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiTicketAttachment {
  id: string;
  ownerId: string;
  ticketId: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'video';
  storageType: 'storage' | 'inline';
  url: string;
  sizeBytes: number;
}

export interface TiTicketMessage {
  id: string;
  ticketId: string;
  senderRole: 'admin' | 'collaborator';
  senderName: string;
  statusAtSend: TicketStatus;
  body: string;
  createdAt?: Timestamp | null;
}

export interface TiTicketCreateInput {
  requesterName: string;
  requesterContact: string;
  unit: 'JAG' | 'LIM';
  sector: string;
  urgency: TicketUrgency;
  title: string;
  description: string;
}

const PROFILE_STORAGE_PREFIX = 'mp_collab_profile_v1_';

export function loadLocalCollaboratorProfile(
  user: User
): CollaboratorProfile {
  const fallback: CollaboratorProfile = {
    fullName: user.displayName || user.email?.split('@')[0] || 'Colaborador',
    defaultUnit: 'JAG',
    defaultSector: '',
    contactPhone: '',
  };
  try {
    const raw = window.localStorage.getItem(`${PROFILE_STORAGE_PREFIX}${user.uid}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CollaboratorProfile>;
    return {
      fullName: (parsed.fullName || fallback.fullName).trim(),
      defaultUnit: parsed.defaultUnit === 'LIM' ? 'LIM' : 'JAG',
      defaultSector: (parsed.defaultSector || '').trim(),
      contactPhone: (parsed.contactPhone || '').trim(),
    };
  } catch {
    return fallback;
  }
}

async function syncPrivateUserInfo(user: User): Promise<void> {
  const email = (user.email || '').trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return;
  const privRef = doc(db, 'users', user.uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid: user.uid,
        email,
        updatedAt: serverTimestamp(),
      });
    } else if (privSnap.data()?.email !== email) {
      await updateDoc(privRef, {
        email,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-fatal if private sync fails
  }
}

const profileSyncLockByUid = new Map<string, Promise<unknown>>();

function runSerializedForUser<T>(uid: string, task: () => Promise<T>): Promise<T> {
  const prev = profileSyncLockByUid.get(uid) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (profileSyncLockByUid.get(uid) === tracked) {
      profileSyncLockByUid.delete(uid);
    }
  });
  profileSyncLockByUid.set(uid, tracked);
  return next;
}

export async function saveCollaboratorProfile(
  user: User,
  profile: CollaboratorProfile
): Promise<CollaboratorProfile> {
  const clean: CollaboratorProfile = {
    fullName:
      profile.fullName.trim().slice(0, 120) ||
      user.displayName ||
      'Colaborador',
    defaultUnit: profile.defaultUnit === 'LIM' ? 'LIM' : 'JAG',
    defaultSector: profile.defaultSector.trim().slice(0, 100),
    contactPhone: profile.contactPhone.trim().slice(0, 40),
  };

  try {
    window.localStorage.setItem(
      `${PROFILE_STORAGE_PREFIX}${user.uid}`,
      JSON.stringify(clean)
    );
  } catch {
    // Ignore storage constraints
  }

  await runSerializedForUser(user.uid, async () => {
    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          displayName: clean.fullName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          displayName: clean.fullName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      try {
        await updateDoc(userRef, {
          displayName: clean.fullName,
          updatedAt: serverTimestamp(),
        });
      } catch {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
      }
    }

    await syncPrivateUserInfo(user);
  });

  return clean;
}

export async function ensureUserProfile(user: User): Promise<void> {
  await runSerializedForUser(user.uid, async () => {
    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          displayName:
            user.displayName || user.email?.split('@')[0] || 'Colaborador',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal on boot
    }

    await syncPrivateUserInfo(user);
  });
}

function clamp(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function generateTicketCode(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(Math.floor(10 + Math.random() * 90));
  return `CH-${timePart}${randPart}`;
}

export function formatOsNumber(num: number): string {
  const safe = Math.max(1, Math.floor(num));
  return `OS - ${String(safe).padStart(2, '0')}`;
}

export function getTicketDisplayCode(
  ticket: Pick<TiTicket, 'osCode' | 'ticketCode'>
): string {
  return ticket.osCode?.trim() || ticket.ticketCode;
}

export function formatTicketWhatsappAlert(
  ticket: Pick<
    TiTicket,
    'ticketCode' | 'osCode' | 'title' | 'unit' | 'sector' | 'urgency' | 'requesterName' | 'description'
  >
): string {
  const unitLabel =
    ticket.unit === 'LIM'
      ? 'Fazenda de Limoeiro'
      : ticket.unit === 'JAG'
      ? 'Fazenda de Jaguaruana'
      : 'Jaguaruana e Limoeiro';
  const urgencyLabel: Record<TicketUrgency, string> = {
    baixa: 'Baixa',
    media: 'Média',
    alta: 'Alta',
    critica: 'Crítica',
  };

  return [
    `*Novo Chamado TI · ${getTicketDisplayCode(ticket)}*`,
    `*Solicitação:* ${ticket.title}`,
    `*Setor:* ${unitLabel} — ${ticket.sector}`,
    `*Nível do atendimento:* Urgência ${urgencyLabel[ticket.urgency] || ticket.urgency}`,
    `*Colaborador:* ${ticket.requesterName}`,
    `*Mensagem:* ${ticket.description?.trim() || 'Sem descrição adicional'}`,
  ].join('\n');
}

export function getTiAdminsWhatsappLinks(
  ticket: Pick<
    TiTicket,
    'ticketCode' | 'osCode' | 'title' | 'unit' | 'sector' | 'urgency' | 'requesterName' | 'description'
  >
): Array<TiWhatsappContact & { url: string }> {
  const text = formatTicketWhatsappAlert(ticket);
  const encoded = encodeURIComponent(text);
  return TI_WHATSAPP_CONTACTS.map((contact) => ({
    ...contact,
    url: `https://wa.me/55${contact.phone}?text=${encoded}`,
  }));
}

export function subscribeMyTickets(
  uid: string,
  onData: (tickets: TiTicket[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_tickets';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const items: TiTicket[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          ticketCode: String(data.ticketCode || 'CH-0000'),
          osCode: typeof data.osCode === 'string' ? data.osCode : '',
          requesterName: String(data.requesterName || ''),
          requesterContact: String(data.requesterContact || ''),
          unit: (data.unit as TicketUnit) || 'JAG',
          sector: String(data.sector || ''),
          category: String(data.category || 'outros'),
          urgency: (data.urgency as TicketUrgency) || 'media',
          title: String(data.title || ''),
          description: String(data.description || ''),
          status: (data.status as TicketStatus) || 'aberto',
          assignedTo: String(data.assignedTo || ''),
          resolution: String(data.resolution || ''),
          attachmentsCount:
            typeof data.attachmentsCount === 'number' ? data.attachmentsCount : 0,
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });

      const rank: Record<TicketStatus, number> = {
        aberto: 0,
        em_atendimento: 0,
        aguardando_usuario: 1,
        resolvido: 2,
        cancelado: 3,
      };

      items.sort((a, b) => {
        const diff = rank[a.status] - rank[b.status];
        if (diff !== 0) return diff;
        const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? Date.now();
        const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? Date.now();
        return tb - ta;
      });

      onData(items);
    },
    (error) => {
      onError(error);
    }
  );
}

export function subscribeTicketMessages(
  ticketId: string,
  onData: (messages: TiTicketMessage[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'ti_tickets', ticketId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(50)
  );

  return onSnapshot(
    q,
    (snap) => {
      const msgs: TiTicketMessage[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ticketId: String(data.ticketId || ticketId),
          senderRole: data.senderRole === 'collaborator' ? 'collaborator' : 'admin',
          senderName: String(data.senderName || 'Equipe TI'),
          statusAtSend: (data.statusAtSend as TicketStatus) || 'em_atendimento',
          body: String(data.body || ''),
          createdAt: data.createdAt || null,
        };
      });
      onData(msgs);
    },
    (err) => {
      onError(err);
    }
  );
}

export async function sendCollaboratorReply(
  ticketId: string,
  senderName: string,
  currentStatus: TicketStatus,
  body: string
): Promise<void> {
  const cleanBody = clamp(body, 2000);
  if (!cleanBody) {
    throw new Error('Digite uma mensagem antes de enviar.');
  }
  const msgRef = doc(collection(db, 'ti_tickets', ticketId, 'messages'));
  const path = `ti_tickets/${ticketId}/messages/${msgRef.id}`;
  try {
    await setDoc(msgRef, {
      ticketId,
      senderRole: 'collaborator',
      senderName: clamp(senderName, 120) || 'Colaborador',
      statusAtSend: currentStatus,
      body: cleanBody,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function cancelCollaboratorTicket(ticketId: string): Promise<void> {
  const path = `ti_tickets/${ticketId}`;
  try {
    await updateDoc(doc(db, 'ti_tickets', ticketId), {
      status: 'cancelado',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function fetchTicketAttachments(
  ticketId: string
): Promise<TiTicketAttachment[]> {
  const path = `ti_tickets/${ticketId}/attachments`;
  try {
    const snap = await getDocs(
      query(collection(db, 'ti_tickets', ticketId, 'attachments'), limit(10))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        ticketId: String(data.ticketId || ticketId),
        fileName: String(data.fileName || 'anexo'),
        mimeType: String(data.mimeType || ''),
        kind: data.kind === 'video' ? 'video' : 'image',
        storageType: data.storageType === 'storage' ? 'storage' : 'inline',
        url: String(data.url || ''),
        sizeBytes: Number(data.sizeBytes || 0),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function compressImageToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível ler a imagem enviada.'));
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
      if (!ctx) throw new Error('Falha ao processar print.');
      ctx.drawImage(img, 0, 0, width, height);

      const webpUrl = canvas.toDataURL('image/webp', attempt.quality);
      const dataUrl = webpUrl.startsWith('data:image/webp')
        ? webpUrl
        : canvas.toDataURL('image/jpeg', attempt.quality);
      if (dataUrl.length <= 750000) return dataUrl;
    }

    throw new Error(`A imagem "${file.name}" ficou muito grande mesmo após compressão.`);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Falha ao ler o arquivo.'));
    };
    reader.onerror = () => reject(new Error('Erro ao ler o arquivo selecionado.'));
    reader.readAsDataURL(file);
  });
}

function sanitizeFileName(name: string): string {
  return name.trim().replace(/[^\w.\-() ]+/g, '_').slice(0, 120) || 'anexo';
}

function resolveAttachmentMimeType(file: File): string {
  const raw = (file.type || '').split(';')[0].trim().toLowerCase();
  if (/^(image|video)\/[a-z0-9.+\-]+$/i.test(raw)) {
    return raw;
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webm')) return 'video/webm';
  if (lowerName.endsWith('.mov')) return 'video/quicktime';
  if (lowerName.endsWith('.mp4')) return 'video/mp4';
  if (lowerName.endsWith('.3gp')) return 'video/3gpp';
  return '';
}

async function uploadTicketAttachment(
  uid: string,
  ticketId: string,
  file: File
): Promise<void> {
  const resolvedMime = resolveAttachmentMimeType(file);
  const isImage = resolvedMime.startsWith('image/');
  const isVideo = resolvedMime.startsWith('video/');
  if (!isImage && !isVideo) {
    throw new Error(`Arquivo "${file.name}" não suportado. Envie print ou vídeo.`);
  }

  const attRef = doc(collection(db, 'ti_tickets', ticketId, 'attachments'));
  const path = `ti_tickets/${ticketId}/attachments/${attRef.id}`;
  const safeName = sanitizeFileName(file.name);

  let url = '';
  let storageType: 'storage' | 'inline' = 'inline';
  let mimeType = resolvedMime;
  let sizeBytes = Math.max(1, Math.min(Math.round(file.size || 1), 52428800));

  if (isImage) {
    url = await compressImageToDataUrl(file);
    mimeType = url.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
    sizeBytes = Math.max(1, Math.round((url.length * 3) / 4));
    storageType = 'inline';
  } else {
    if (sizeBytes > 35 * 1024 * 1024) {
      throw new Error(`O vídeo "${safeName}" ultrapassa o limite de 35 MB.`);
    }
    try {
      const fileRef = storageRef(
        storage,
        `ti_tickets/${uid}/${ticketId}/${attRef.id}_${safeName}`
      );
      await uploadBytes(fileRef, file, { contentType: resolvedMime });
      url = await getDownloadURL(fileRef);
      storageType = 'storage';
    } catch {
      if (sizeBytes <= 650 * 1024) {
        url = await readFileAsDataUrl(file);
        if (url.length > 880000) {
          throw new Error(`O vídeo "${safeName}" excede o limite inline.`);
        }
        storageType = 'inline';
      } else {
        throw new Error(
          `Não foi possível enviar o vídeo "${safeName}" acima de 650 KB sem Firebase Storage ativo.`
        );
      }
    }
  }

  try {
    await setDoc(attRef, {
      ownerId: uid,
      ticketId,
      fileName: safeName,
      mimeType,
      kind: isImage ? 'image' : 'video',
      storageType,
      url,
      sizeBytes,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createCollaboratorTicket(
  uid: string,
  input: TiTicketCreateInput,
  files: File[]
): Promise<{
  ticket: TiTicket;
  attachmentWarnings: string[];
  webhookDispatched: boolean;
}> {
  const ticketCode = generateTicketCode();
  const ref = doc(collection(db, 'ti_tickets'));
  const ticketId = ref.id;
  const path = 'ti_tickets';

  const cleanFields = {
    requesterName: clamp(input.requesterName, 120) || 'Colaborador',
    requesterContact: clamp(input.requesterContact, 80),
    unit: input.unit,
    sector: clamp(input.sector, 100) || 'Geral',
    category: 'outros' as const,
    urgency: input.urgency,
    title: clamp(input.title, 180) || 'Solicitação de suporte',
    description: clamp(input.description, 2000),
  };

  let osCode = '';
  const counterRef = doc(db, 'ti_counters', 'tickets');

  try {
    await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const prevNumber =
        counterSnap.exists() && typeof counterSnap.data()?.lastNumber === 'number'
          ? Number(counterSnap.data().lastNumber)
          : 0;
      const nextNumber = prevNumber + 1;
      osCode = formatOsNumber(nextNumber);

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          lastNumber: nextNumber,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          lastNumber: nextNumber,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(ref, {
        ownerId: uid,
        ticketCode,
        osCode,
        ...cleanFields,
        status: 'aberto',
        assignedTo: '',
        resolution: '',
        attachmentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  const attachmentWarnings: string[] = [];
  let uploadedCount = 0;

  for (const file of files.slice(0, 6)) {
    try {
      await uploadTicketAttachment(uid, ticketId, file);
      uploadedCount += 1;
    } catch (err) {
      attachmentWarnings.push(
        err instanceof Error ? err.message : `Falha ao enviar anexo "${file.name}".`
      );
    }
  }

  if (uploadedCount > 0) {
    try {
      await updateDoc(doc(db, 'ti_tickets', ticketId), {
        attachmentsCount: uploadedCount,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  const ticket: TiTicket = {
    id: ticketId,
    ownerId: uid,
    ticketCode,
    osCode,
    ...cleanFields,
    status: 'aberto',
    assignedTo: '',
    resolution: '',
    attachmentsCount: uploadedCount,
  };

  // Optional automated webhook broadcast to TI WhatsApp group / 3 TI Admins
  let webhookDispatched = false;
  const webhookUrl = (
    import.meta.env.VITE_WHATSAPP_WEBHOOK_URL as string | undefined
  )?.trim();
  const groupId = (
    import.meta.env.VITE_WHATSAPP_GROUP_ID as string | undefined
  )?.trim();
  if (webhookUrl) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketCode,
          title: cleanFields.title,
          unit: cleanFields.unit,
          sector: cleanFields.sector,
          urgency: cleanFields.urgency,
          requesterName: cleanFields.requesterName,
          description: cleanFields.description,
          formattedMessage: formatTicketWhatsappAlert(ticket),
          ...(groupId ? { groupId } : {}),
          recipients: TI_WHATSAPP_CONTACTS.map((c) => ({
            name: c.name,
            phone: `55${c.phone}`,
          })),
        }),
      });
      webhookDispatched = resp.ok;
    } catch {
      webhookDispatched = false;
    }
  }

  return { ticket, attachmentWarnings, webhookDispatched };
}
