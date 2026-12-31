import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { ModuleId } from '../data/modulesConfig';
import {
  INITIAL_DRIVES_RECORDS,
  INITIAL_SPREADSHEET_RECORDS,
  type SeedRecordInput,
} from '../data/initialSpreadsheetData';
import { planLoginsCleanup } from '../utils/loginsOrganizer';
import { planGeneralModulesNormalization } from '../utils/moduleOrganizers';

export interface TiRecord {
  id: string;
  ownerId: string;
  moduleId: ModuleId;
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  c6: string;
  c7: string;
  c8: string;
  status: 'normal' | 'alerta' | 'desativado';
  notes: string;
  sortOrder: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiRecordInput {
  moduleId: ModuleId;
  c1: string;
  c2: string;
  c3: string;
  c4: string;
  c5: string;
  c6: string;
  c7: string;
  c8: string;
  status: 'normal' | 'alerta' | 'desativado';
  notes: string;
  sortOrder: number;
}

function clampStr(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

function sanitizeInput(input: TiRecordInput) {
  const c1 = clampStr(input.c1, 300) || '-';
  const sortOrder = Math.max(0, Math.min(100000, Math.trunc(Number(input.sortOrder) || 0)));
  return {
    moduleId: input.moduleId,
    c1,
    c2: clampStr(input.c2, 300),
    c3: clampStr(input.c3, 300),
    c4: clampStr(input.c4, 300),
    c5: clampStr(input.c5, 300),
    c6: clampStr(input.c6, 300),
    c7: clampStr(input.c7, 300),
    c8: clampStr(input.c8, 300),
    status: input.status,
    notes: clampStr(input.notes, 1000),
    sortOrder,
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const displayName = clampStr(user.displayName || user.email?.split('@')[0] || 'Operador TI', 120) || 'Operador TI';
  const email = clampStr(user.email || 'usuario@meripobo.com.br', 254);

  try {
    const existingPublic = await getDoc(publicRef);
    if (!existingPublic.exists()) {
      await setDoc(publicRef, {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existingPublic.data()?.displayName !== displayName) {
      await updateDoc(publicRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }

  try {
    const existingPrivate = await getDoc(privateRef);
    if (!existingPrivate.exists()) {
      await setDoc(privateRef, {
        uid: user.uid,
        email,
        updatedAt: serverTimestamp(),
      });
    } else if (existingPrivate.data()?.email !== email) {
      await updateDoc(privateRef, {
        email,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}/private/info`);
  }
}

export function subscribeTiRecords(
  uid: string,
  isAdmin: boolean,
  onData: (records: TiRecord[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_records';
  const q = isAdmin
    ? query(collection(db, path), limit(2500))
    : query(collection(db, path), where('ownerId', '==', uid), limit(1500));
  return onSnapshot(
    q,
    (snap) => {
      const items: TiRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          moduleId: data.moduleId as ModuleId,
          c1: String(data.c1 || ''),
          c2: String(data.c2 || ''),
          c3: String(data.c3 || ''),
          c4: String(data.c4 || ''),
          c5: String(data.c5 || ''),
          c6: String(data.c6 || ''),
          c7: String(data.c7 || ''),
          c8: String(data.c8 || ''),
          status: (data.status as TiRecord['status']) || 'normal',
          notes: String(data.notes || ''),
          sortOrder: Number(data.sortOrder || 0),
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });
      onData(items.sort((a, b) => a.sortOrder - b.sortOrder));
    },
    (error) => {
      onError(error);
    }
  );
}

export async function fetchAllRecords(uid: string, isAdmin = false): Promise<TiRecord[]> {
  const path = 'ti_records';
  try {
    const q = isAdmin
      ? query(collection(db, path), limit(2500))
      : query(collection(db, path), where('ownerId', '==', uid), limit(1500));
    const snap = await getDocs(q);
    const items: TiRecord[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        moduleId: data.moduleId as ModuleId,
        c1: String(data.c1 || ''),
        c2: String(data.c2 || ''),
        c3: String(data.c3 || ''),
        c4: String(data.c4 || ''),
        c5: String(data.c5 || ''),
        c6: String(data.c6 || ''),
        c7: String(data.c7 || ''),
        c8: String(data.c8 || ''),
        status: (data.status as TiRecord['status']) || 'normal',
        notes: String(data.notes || ''),
        sortOrder: Number(data.sortOrder || 0),
        createdAt: data.createdAt || null,
        updatedAt: data.updatedAt || null,
      };
    });
    return items.sort((a, b) => a.sortOrder - b.sortOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function hasInitialDataBeenSeeded(uid: string): Promise<boolean> {
  const path = `ti_seed_status/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'ti_seed_status', uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function importInitialSpreadsheetData(uid: string): Promise<number> {
  const alreadySeeded = await hasInitialDataBeenSeeded(uid);
  if (alreadySeeded) {
    return 0;
  }

  const rows: SeedRecordInput[] = INITIAL_SPREADSHEET_RECORDS;
  try {
    const batch = writeBatch(db);
    for (const row of rows) {
      const ref = doc(collection(db, 'ti_records'));
      const clean = sanitizeInput(row);
      batch.set(ref, {
        ...clean,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'ti_seed_status', uid), {
      ownerId: uid,
      seededCount: rows.length,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function createRecord(uid: string, input: TiRecordInput): Promise<string> {
  const path = 'ti_records';
  try {
    const ref = doc(collection(db, path));
    const clean = sanitizeInput(input);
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

export async function updateRecord(recordId: string, input: TiRecordInput): Promise<void> {
  const path = `ti_records/${recordId}`;
  try {
    const clean = sanitizeInput(input);
    await updateDoc(doc(db, 'ti_records', recordId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateRecordPartial(
  recordId: string,
  patch: Partial<Pick<TiRecord, 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'notes' | 'status' | 'sortOrder'>>
): Promise<void> {
  const path = `ti_records/${recordId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    (['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const).forEach((k) => {
      if (patch[k] !== undefined) {
        payload[k] = k === 'c1' ? clampStr(patch[k], 300) || '-' : clampStr(patch[k], 300);
      }
    });
    if (patch.notes !== undefined) payload.notes = clampStr(patch.notes, 1000);
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.sortOrder !== undefined) {
      payload.sortOrder = Math.max(0, Math.min(100000, Math.trunc(patch.sortOrder)));
    }
    await updateDoc(doc(db, 'ti_records', recordId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function batchUpdateRecordsPartial(
  ops: {
    id: string;
    patch: Partial<
      Pick<
        TiRecord,
        | 'moduleId'
        | 'c1'
        | 'c2'
        | 'c3'
        | 'c4'
        | 'c5'
        | 'c6'
        | 'c7'
        | 'c8'
        | 'notes'
        | 'status'
        | 'sortOrder'
      >
    >;
  }[]
): Promise<void> {
  if (ops.length === 0) return;
  const chunkSize = 400;
  try {
    for (let i = 0; i < ops.length; i += chunkSize) {
      const slice = ops.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const payload: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (item.patch.moduleId !== undefined) {
          const cleanModuleId = clampStr(item.patch.moduleId, 64).replace(/[^a-zA-Z0-9_-]/g, '_');
          if (cleanModuleId) payload.moduleId = cleanModuleId;
        }
        (['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const).forEach((k) => {
          if (item.patch[k] !== undefined) {
            payload[k] =
              k === 'c1' ? clampStr(item.patch[k], 300) || '-' : clampStr(item.patch[k], 300);
          }
        });
        if (item.patch.notes !== undefined) payload.notes = clampStr(item.patch.notes, 1000);
        if (item.patch.status !== undefined) payload.status = item.patch.status;
        if (item.patch.sortOrder !== undefined) {
          payload.sortOrder = Math.max(0, Math.min(100000, Math.trunc(item.patch.sortOrder)));
        }
        batch.update(doc(db, 'ti_records', item.id), payload);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function reorderRecordsBatch(
  updates: { id: string; sortOrder: number }[]
): Promise<void> {
  if (updates.length === 0) return;
  const chunkSize = 400;
  try {
    for (let i = 0; i < updates.length; i += chunkSize) {
      const slice = updates.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.update(doc(db, 'ti_records', item.id), {
          sortOrder: Math.max(0, Math.min(100000, Math.trunc(item.sortOrder))),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function deleteRecord(recordId: string): Promise<void> {
  const path = `ti_records/${recordId}`;
  try {
    await deleteDoc(doc(db, 'ti_records', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchDeleteRecords(recordIds: string[]): Promise<number> {
  if (recordIds.length === 0) return 0;
  const chunkSize = 400;
  try {
    for (let i = 0; i < recordIds.length; i += chunkSize) {
      const slice = recordIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const id of slice) {
        batch.delete(doc(db, 'ti_records', id));
      }
      await batch.commit();
    }
    return recordIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'ti_records');
  }
}

export async function batchImportRecords(
  uid: string,
  moduleId: ModuleId,
  rows: Omit<TiRecordInput, 'moduleId'>[]
): Promise<number> {
  if (rows.length === 0) return 0;
  const chunkSize = 400;
  try {
    for (let i = 0; i < rows.length; i += chunkSize) {
      const slice = rows.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const row of slice) {
        const ref = doc(collection(db, 'ti_records'));
        const clean = sanitizeInput({ ...row, moduleId });
        batch.set(ref, {
          ...clean,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function batchImportMultiModuleRecords(
  uid: string,
  items: TiRecordInput[]
): Promise<number> {
  if (items.length === 0) return 0;
  const chunkSize = 400;
  try {
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const row of slice) {
        const ref = doc(collection(db, 'ti_records'));
        const clean = sanitizeInput(row);
        batch.set(ref, {
          ...clean,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function seedDrivesIfMissing(uid: string): Promise<number> {
  const rows = INITIAL_DRIVES_RECORDS;
  if (rows.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const row of rows) {
      const ref = doc(collection(db, 'ti_records'));
      const clean = sanitizeInput(row);
      batch.set(ref, {
        ...clean,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function deduplicateAndSortLogins(
  loginRecords: TiRecord[],
  isAdmin: boolean
): Promise<{ removedCount: number; reorderedCount: number }> {
  const plan = planLoginsCleanup(loginRecords, isAdmin);
  if (plan.toDeleteIds.length === 0 && plan.toUpdate.length === 0) {
    return { removedCount: 0, reorderedCount: 0 };
  }

  type BatchOp =
    | { kind: 'delete'; id: string }
    | {
        kind: 'update';
        id: string;
        patch: (typeof plan.toUpdate)[number]['patch'];
      };

  const ops: BatchOp[] = [
    ...plan.toDeleteIds.map((id) => ({ kind: 'delete' as const, id })),
    ...plan.toUpdate.map((u) => ({
      kind: 'update' as const,
      id: u.id,
      patch: u.patch,
    })),
  ];

  const chunkSize = 400;
  try {
    for (let i = 0; i < ops.length; i += chunkSize) {
      const slice = ops.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const op of slice) {
        const ref = doc(db, 'ti_records', op.id);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          batch.update(ref, {
            c2: clampStr(op.patch.c2, 300),
            c3: clampStr(op.patch.c3, 300),
            c4: clampStr(op.patch.c4, 300),
            c5: clampStr(op.patch.c5, 300),
            c6: clampStr(op.patch.c6, 300),
            c7: clampStr(op.patch.c7, 300),
            c8: clampStr(op.patch.c8, 300),
            notes: clampStr(op.patch.notes, 1000),
            sortOrder: Math.max(0, Math.min(100000, Math.trunc(op.patch.sortOrder))),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    }
    return {
      removedCount: plan.removedCount,
      reorderedCount: plan.reorderedCount,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}

export async function organizeAllSupportedModules(
  allRecords: TiRecord[],
  isAdmin: boolean
): Promise<number> {
  const plan = planGeneralModulesNormalization(allRecords, isAdmin);
  if (plan.toDeleteIds.length === 0 && plan.toUpdate.length === 0) return 0;

  type BatchOp =
    | { kind: 'delete'; id: string }
    | {
        kind: 'update';
        id: string;
        patch: (typeof plan.toUpdate)[number]['patch'];
      };

  const ops: BatchOp[] = [
    ...plan.toDeleteIds.map((id) => ({ kind: 'delete' as const, id })),
    ...plan.toUpdate.map((u) => ({
      kind: 'update' as const,
      id: u.id,
      patch: u.patch,
    })),
  ];

  const chunkSize = 400;
  try {
    for (let i = 0; i < ops.length; i += chunkSize) {
      const slice = ops.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const op of slice) {
        const ref = doc(db, 'ti_records', op.id);
        if (op.kind === 'delete') {
          batch.delete(ref);
        } else {
          const payload: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (op.patch.c1 !== undefined) payload.c1 = clampStr(op.patch.c1, 300) || '-';
          if (op.patch.c2 !== undefined) payload.c2 = clampStr(op.patch.c2, 300);
          if (op.patch.c3 !== undefined) payload.c3 = clampStr(op.patch.c3, 300);
          if (op.patch.c4 !== undefined) payload.c4 = clampStr(op.patch.c4, 300);
          if (op.patch.c5 !== undefined) payload.c5 = clampStr(op.patch.c5, 300);
          if (op.patch.c6 !== undefined) payload.c6 = clampStr(op.patch.c6, 300);
          if (op.patch.c7 !== undefined) payload.c7 = clampStr(op.patch.c7, 300);
          if (op.patch.c8 !== undefined) payload.c8 = clampStr(op.patch.c8, 300);
          if (op.patch.notes !== undefined) payload.notes = clampStr(op.patch.notes, 1000);
          if (op.patch.sortOrder !== undefined) {
            payload.sortOrder = Math.max(0, Math.min(100000, Math.trunc(op.patch.sortOrder)));
          }
          batch.update(ref, payload);
        }
      }
      await batch.commit();
    }
    return ops.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'ti_records');
  }
}
