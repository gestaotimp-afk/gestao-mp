import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';

export type TicketUnit = 'JAG' | 'LIM' | 'AMBAS';

export type TicketCategory =
  | 'computador'
  | 'rede_internet'
  | 'impressora'
  | 'sistema_acesso'
  | 'cameras_cftv'
  | 'telefonia_ramal'
  | 'outros';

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
  createdAt?: Timestamp | null;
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
  category: TicketCategory;
  urgency: TicketUrgency;
  title: string;
  description: string;
  status: TicketStatus;
  assignedTo: string;
  resolution: string;
  internalReport?: string;
  attachmentsCount: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiTicketCreateInput {
  requesterName: string;
  requesterContact: string;
  unit: TicketUnit;
  sector: string;
  category: TicketCategory;
  urgency: TicketUrgency;
  title: string;
  description: string;
}

export interface TiTicketAdminUpdateInput extends TiTicketCreateInput {
  status: TicketStatus;
  assignedTo: string;
  resolution: string;
}

export type TicketMessageSenderRole = 'admin' | 'collaborator';

export interface TiTicketMessage {
  id: string;
  ticketId: string;
  senderRole: TicketMessageSenderRole;
  senderName: string;
  statusAtSend: TicketStatus;
  body: string;
  createdAt?: Timestamp | null;
}

export interface TiTicketAdminMessageInput {
  senderName: string;
  statusAtSend: TicketStatus;
  body: string;
}

function clamp(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function generateTicketCode(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(Math.floor(10 + Math.random() * 90));
  return `CH-${timePart}${randPart}`;
}

function sanitizeTicketFields(input: TiTicketCreateInput) {
  return {
    requesterName: clamp(input.requesterName, 120) || 'Colaborador',
    requesterContact: clamp(input.requesterContact, 80),
    unit: input.unit,
    sector: clamp(input.sector, 100) || 'Geral',
    category: input.category || 'outros',
    urgency: input.urgency,
    title: clamp(input.title, 180) || 'Solicitação de suporte',
    description: clamp(input.description, 2000),
  };
}

export function extractWhatsappPhone(contactLabel: string): string | null {
  const digits = contactLabel.replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 13) {
    return digits.startsWith('55') ? digits : `55${digits}`;
  }
  return null;
}

const UNIT_WHATSAPP_LABELS: Record<TicketUnit, string> = {
  JAG: 'Fazenda de Jaguaruana',
  LIM: 'Fazenda de Limoeiro',
  AMBAS: 'Jaguaruana e Limoeiro',
};

const URGENCY_WHATSAPP_LABELS: Record<TicketUrgency, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
};

export function formatTicketWhatsappAlert(
  ticket: Pick<
    TiTicket,
    'ticketCode' | 'title' | 'unit' | 'sector' | 'urgency' | 'requesterName' | 'description'
  >
): string {
  const lines = [
    `*Chamado TI · ${ticket.ticketCode}*`,
    `*Solicitação:* ${ticket.title}`,
    `*Setor:* ${UNIT_WHATSAPP_LABELS[ticket.unit] || ticket.unit} — ${ticket.sector}`,
    `*Nível do atendimento:* Urgência ${URGENCY_WHATSAPP_LABELS[ticket.urgency] || ticket.urgency}`,
    `*Colaborador:* ${ticket.requesterName}`,
    `*Mensagem:* ${ticket.description?.trim() || 'Sem descrição adicional'}`,
  ];
  return lines.join('\n');
}

export function getTiAdminsWhatsappLinks(
  ticket: Pick<
    TiTicket,
    'ticketCode' | 'title' | 'unit' | 'sector' | 'urgency' | 'requesterName' | 'description'
  >
): Array<TiWhatsappContact & { url: string }> {
  const text = formatTicketWhatsappAlert(ticket);
  const encoded = encodeURIComponent(text);
  return TI_WHATSAPP_CONTACTS.map((contact) => ({
    ...contact,
    url: `https://wa.me/55${contact.phone}?text=${encoded}`,
  }));
}

export function formatOsNumber(num: number): string {
  const safe = Math.max(1, Math.floor(num));
  return `OS - ${String(safe).padStart(2, '0')}`;
}

export function parseOsNumber(osCode?: string): number | null {
  if (!osCode) return null;
  const m = osCode.trim().match(/^OS\s*-\s*(\d{1,6})$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

export function buildTicketOsCodeMap(tickets: TiTicket[]): Record<string, string> {
  const nonCanceled = tickets
    .filter((t) => t.status !== 'cancelado')
    .sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id);
    });

  const map: Record<string, string> = {};
  const usedNumbers = new Set<number>();
  let maxNumber = 0;

  // Preserve already persisted osCode values first (preventing duplicates)
  for (const ticket of nonCanceled) {
    const existingNum = parseOsNumber(ticket.osCode);
    if (existingNum !== null && !usedNumbers.has(existingNum)) {
      usedNumbers.add(existingNum);
      if (existingNum > maxNumber) maxNumber = existingNum;
      map[ticket.id] = formatOsNumber(existingNum);
    }
  }

  // Assign next sequential numbers to tickets that do not yet have a persisted osCode
  for (const ticket of nonCanceled) {
    if (map[ticket.id]) continue;
    maxNumber += 1;
    while (usedNumbers.has(maxNumber)) {
      maxNumber += 1;
    }
    usedNumbers.add(maxNumber);
    map[ticket.id] = formatOsNumber(maxNumber);
  }

  return map;
}

export async function syncTicketOsCodesInFirestore(
  tickets: TiTicket[]
): Promise<void> {
  const nonCanceled = tickets.filter((t) => t.status !== 'cancelado');
  if (nonCanceled.length === 0) return;

  const map = buildTicketOsCodeMap(tickets);
  let maxNumber = 0;
  for (const code of Object.values(map)) {
    const n = parseOsNumber(code);
    if (n !== null && n > maxNumber) maxNumber = n;
  }

  const missingUpdates = nonCanceled.filter(
    (t) => t.osCode !== map[t.id] && Boolean(map[t.id])
  );

  if (missingUpdates.length > 0) {
    const chunkSize = 200;
    for (let i = 0; i < missingUpdates.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const ticket of missingUpdates.slice(i, i + chunkSize)) {
        batch.update(doc(db, 'ti_tickets', ticket.id), {
          osCode: map[ticket.id],
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  }

  const counterRef = doc(db, 'ti_counters', 'tickets');
  const counterSnap = await getDoc(counterRef);
  const currentLast =
    counterSnap.exists() && typeof counterSnap.data()?.lastNumber === 'number'
      ? Number(counterSnap.data().lastNumber)
      : 0;

  if (!counterSnap.exists() || currentLast < maxNumber) {
    await setDoc(counterRef, {
      lastNumber: Math.max(currentLast, maxNumber),
      updatedAt: serverTimestamp(),
    });
  }
}

function mapTicketDoc(d: QueryDocumentSnapshot, fallbackUid: string): TiTicket {
  const data = d.data();
  return {
    id: d.id,
    ownerId: String(data.ownerId || fallbackUid),
    ticketCode: String(data.ticketCode || 'CH-0000'),
    osCode: typeof data.osCode === 'string' ? data.osCode : '',
    requesterName: String(data.requesterName || ''),
    requesterContact: String(data.requesterContact || ''),
    unit: (data.unit as TicketUnit) || 'JAG',
    sector: String(data.sector || ''),
    category: (data.category as TicketCategory) || 'outros',
    urgency: (data.urgency as TicketUrgency) || 'media',
    title: String(data.title || ''),
    description: String(data.description || ''),
    status: (data.status as TicketStatus) || 'aberto',
    assignedTo: String(data.assignedTo || ''),
    resolution: String(data.resolution || ''),
    internalReport:
      typeof data.internalReport === 'string' ? data.internalReport : '',
    attachmentsCount:
      typeof data.attachmentsCount === 'number' ? data.attachmentsCount : 0,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null,
  };
}

function sortTiTickets(items: TiTicket[]): TiTicket[] {
  const statusRank: Record<TicketStatus, number> = {
    aberto: 0,
    em_atendimento: 1,
    aguardando_usuario: 2,
    resolvido: 3,
    cancelado: 4,
  };

  return [...items].sort((a, b) => {
    const rankDiff = statusRank[a.status] - statusRank[b.status];
    if (rankDiff !== 0) return rankDiff;
    const ta = a.updatedAt?.toMillis?.() ?? 0;
    const tb = b.updatedAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

export async function fetchTiTicketsFromServer(
  uid: string,
  isAdmin: boolean
): Promise<TiTicket[]> {
  const path = 'ti_tickets';
  const q = isAdmin
    ? query(collection(db, path), limit(500))
    : query(collection(db, path), where('ownerId', '==', uid), limit(200));

  try {
    const snap = await getDocsFromServer(q);
    return sortTiTickets(snap.docs.map((d) => mapTicketDoc(d, uid)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeTiTickets(
  uid: string,
  isAdmin: boolean,
  onData: (tickets: TiTicket[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_tickets';
  const q = isAdmin
    ? query(collection(db, path), limit(500))
    : query(collection(db, path), where('ownerId', '==', uid), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const items = sortTiTickets(snap.docs.map((d) => mapTicketDoc(d, uid)));
      onData(items);
    },
    (error) => {
      onError(error);
    }
  );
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
      if (!ctx) {
        throw new Error('Contexto gráfico indisponível para processar o print.');
      }
      ctx.drawImage(img, 0, 0, width, height);

      const webpUrl = canvas.toDataURL('image/webp', attempt.quality);
      const dataUrl = webpUrl.startsWith('data:image/webp')
        ? webpUrl
        : canvas.toDataURL('image/jpeg', attempt.quality);

      if (dataUrl.length <= 750000) {
        return dataUrl;
      }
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

function sanitizeFileName(name: string): string {
  const cleaned = name.trim().replace(/[^\w.\-() ]+/g, '_').slice(0, 120);
  return cleaned || 'anexo';
}

export async function uploadTicketAttachment(
  uid: string,
  ticketId: string,
  file: File
): Promise<void> {
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  if (!isImage && !isVideo) {
    throw new Error(`Formato não suportado para "${file.name}". Envie print (imagem) ou vídeo.`);
  }

  const attRef = doc(collection(db, 'ti_tickets', ticketId, 'attachments'));
  const path = `ti_tickets/${ticketId}/attachments/${attRef.id}`;
  const safeName = sanitizeFileName(file.name);

  let url = '';
  let storageType: 'storage' | 'inline' = 'inline';
  let mimeType = file.type.split(';')[0].trim();
  let sizeBytes = Math.max(1, Math.min(Math.round(file.size || 1), 52428800));

  if (isImage) {
    url = await compressImageToDataUrl(file);
    mimeType = url.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
    sizeBytes = Math.max(1, Math.round((url.length * 3) / 4));
    storageType = 'inline';
  } else {
    if (sizeBytes > 35 * 1024 * 1024) {
      throw new Error(`O vídeo "${safeName}" passa de 35 MB. Envie um vídeo menor.`);
    }
    try {
      const fileRef = storageRef(storage, `ti_tickets/${uid}/${ticketId}/${attRef.id}_${safeName}`);
      await uploadBytes(fileRef, file, { contentType: file.type });
      url = await getDownloadURL(fileRef);
      storageType = 'storage';
    } catch {
      if (sizeBytes <= 600 * 1024) {
        url = await readFileAsDataUrl(file);
        if (url.length > 880000) {
          throw new Error(`O vídeo "${safeName}" excede o limite inline.`);
        }
        storageType = 'inline';
      } else {
        throw new Error(
          `Não foi possível enviar o vídeo grande "${safeName}" (armazenamento de vídeos acima de 600 KB requer Firebase Storage ativo). Envie um vídeo mais curto, um print da tela ou encaminhe no WhatsApp do TI.`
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
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchTicketAttachments(
  ticketId: string
): Promise<TiTicketAttachment[]> {
  const path = `ti_tickets/${ticketId}/attachments`;
  try {
    const snap = await getDocs(query(collection(db, 'ti_tickets', ticketId, 'attachments'), limit(10)));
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
        createdAt: data.createdAt || null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteTicketAttachment(
  ticketId: string,
  attachmentId: string
): Promise<void> {
  const path = `ti_tickets/${ticketId}/attachments/${attachmentId}`;
  try {
    await deleteDoc(doc(db, 'ti_tickets', ticketId, 'attachments', attachmentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createTicket(
  uid: string,
  input: TiTicketCreateInput,
  files: File[] = []
): Promise<{ ticketId: string; attachmentWarnings: string[] }> {
  const path = 'ti_tickets';
  let ticketId = '';
  try {
    const ref = doc(collection(db, path));
    ticketId = ref.id;
    const clean = sanitizeTicketFields(input);
    const ticketCode = generateTicketCode();
    const counterRef = doc(db, 'ti_counters', 'tickets');

    await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const prevNumber =
        counterSnap.exists() && typeof counterSnap.data()?.lastNumber === 'number'
          ? Number(counterSnap.data().lastNumber)
          : 0;
      const nextNumber = prevNumber + 1;
      const osCode = formatOsNumber(nextNumber);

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
        ...clean,
        status: 'aberto',
        assignedTo: '',
        resolution: '',
        attachmentsCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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
      // Non-fatal if count update fails; attachments are already saved
    }
  }

  return { ticketId, attachmentWarnings };
}

export async function updateTicketByOwner(
  uid: string,
  ticketId: string,
  currentStatus: TicketStatus,
  existingAttachmentsCount: number,
  input: TiTicketCreateInput,
  newFiles: File[] = []
): Promise<{ attachmentWarnings: string[] }> {
  const path = `ti_tickets/${ticketId}`;
  const attachmentWarnings: string[] = [];
  let uploadedCount = 0;

  for (const file of newFiles.slice(0, Math.max(0, 10 - existingAttachmentsCount))) {
    try {
      await uploadTicketAttachment(uid, ticketId, file);
      uploadedCount += 1;
    } catch (err) {
      attachmentWarnings.push(
        err instanceof Error ? err.message : `Falha ao enviar anexo "${file.name}".`
      );
    }
  }

  try {
    const clean = sanitizeTicketFields(input);
    await updateDoc(doc(db, 'ti_tickets', ticketId), {
      ...clean,
      status: currentStatus,
      attachmentsCount: Math.min(10, existingAttachmentsCount + uploadedCount),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return { attachmentWarnings };
}

export async function cancelTicketByOwner(ticketId: string): Promise<void> {
  const path = `ti_tickets/${ticketId}`;
  try {
    await updateDoc(doc(db, 'ti_tickets', ticketId), {
      status: 'cancelado',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTicketByAdmin(
  ticketId: string,
  input: TiTicketAdminUpdateInput
): Promise<void> {
  const path = `ti_tickets/${ticketId}`;
  try {
    const clean = sanitizeTicketFields(input);
    await updateDoc(doc(db, 'ti_tickets', ticketId), {
      ...clean,
      status: input.status,
      assignedTo: clamp(input.assignedTo, 120),
      resolution: clamp(input.resolution, 2000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTicketStatusAndAssignee(
  ticketId: string,
  status: TicketStatus,
  assignedTo?: string,
  resolution?: string,
  internalReport?: string
): Promise<void> {
  const path = `ti_tickets/${ticketId}`;
  try {
    const payload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (assignedTo !== undefined) {
      payload.assignedTo = clamp(assignedTo, 120);
    }
    if (resolution !== undefined) {
      payload.resolution = clamp(resolution, 2000);
    }
    if (internalReport !== undefined) {
      payload.internalReport = clamp(internalReport, 2000);
    }
    await updateDoc(doc(db, 'ti_tickets', ticketId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchTicketMessages(
  ticketId: string
): Promise<TiTicketMessage[]> {
  const path = `ti_tickets/${ticketId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'ti_tickets', ticketId, 'messages'),
        orderBy('createdAt', 'asc'),
        limit(50)
      )
    );
    return snap.docs.map((d) => {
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
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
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
    (error) => {
      onError(error);
    }
  );
}

export async function sendTicketAdminMessage(
  ticketId: string,
  input: TiTicketAdminMessageInput
): Promise<TiTicketMessage> {
  const cleanBody = clamp(input.body, 2000);
  if (!cleanBody) {
    throw new Error('Digite uma mensagem antes de enviar para o colaborador.');
  }
  const cleanSender = clamp(input.senderName, 120) || 'Administração TI';
  const msgRef = doc(collection(db, 'ti_tickets', ticketId, 'messages'));
  const path = `ti_tickets/${ticketId}/messages/${msgRef.id}`;

  try {
    const batch = writeBatch(db);
    batch.set(msgRef, {
      ticketId,
      senderRole: 'admin',
      senderName: cleanSender,
      statusAtSend: input.statusAtSend,
      body: cleanBody,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'ti_tickets', ticketId), {
      assignedTo: cleanSender,
      resolution: cleanBody,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    return {
      id: msgRef.id,
      ticketId,
      senderRole: 'admin',
      senderName: cleanSender,
      statusAtSend: input.statusAtSend,
      body: cleanBody,
      createdAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTicket(ticketId: string): Promise<void> {
  const path = `ti_tickets/${ticketId}`;
  try {
    await deleteDoc(doc(db, 'ti_tickets', ticketId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteTicketsBatch(ticketIds: string[]): Promise<void> {
  if (ticketIds.length === 0) return;
  try {
    const chunkSize = 200;
    for (let i = 0; i < ticketIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const id of ticketIds.slice(i, i + chunkSize)) {
        batch.delete(doc(db, 'ti_tickets', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'ti_tickets');
  }
}
