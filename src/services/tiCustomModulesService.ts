import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  buildCustomModuleDefinition,
  type CategoryTheme,
  type ModuleDefinition,
} from '../data/modulesConfig';

export interface TiCustomModule {
  id: string;
  ownerId: string;
  moduleId: string;
  title: string;
  description: string;
  theme: CategoryTheme;
  columnLabels: string[];
  notesLabel: string;
  sortOrder: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TiCustomModuleInput {
  moduleId: string;
  title: string;
  description: string;
  theme: CategoryTheme;
  columnLabels: string[];
  notesLabel: string;
  sortOrder: number;
}

function clampStr(val: string | undefined, max: number): string {
  return (val ?? '').trim().slice(0, max);
}

const renamedDocIds = new Set<string>();

function normalizeCustomModuleTitle(rawTitle: string, moduleId: string): string {
  const lower = rawTitle.toLowerCase();
  if (
    lower.includes('ramaisn') ||
    (lower.includes('ramais') && lower.includes('central telef')) ||
    moduleId.includes('ramaisnumeros')
  ) {
    return 'Ramais e Centrais';
  }
  return rawTitle;
}

export function subscribeTiCustomModules(
  uid: string,
  isAdmin: boolean,
  onData: (modules: ModuleDefinition[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = 'ti_custom_modules';
  const q = isAdmin
    ? query(collection(db, path), limit(200))
    : query(collection(db, path), where('ownerId', '==', uid), limit(200));

  return onSnapshot(
    q,
    (snap) => {
      const items: TiCustomModule[] = snap.docs.map((d) => {
        const data = d.data();
        const rawLabels = Array.isArray(data.columnLabels)
          ? data.columnLabels.map((x) => String(x || '').trim()).filter(Boolean)
          : ['Item'];

        const moduleId = String(data.moduleId || d.id);
        const rawTitle = String(data.title || 'Novo Tópico');
        const rawDescription = String(data.description || '');
        const normalizedTitle = normalizeCustomModuleTitle(rawTitle, moduleId);
        const normalizedDescription =
          normalizedTitle === 'Ramais e Centrais' &&
          (rawDescription.toLowerCase().includes('ramaisn') ||
            rawDescription.toLowerCase().includes('central telef'))
            ? 'Ramais VoIP/FXS CIP850, números Vivo, IPs e portas'
            : rawDescription;

        if (
          (normalizedTitle !== rawTitle || normalizedDescription !== rawDescription) &&
          !renamedDocIds.has(d.id)
        ) {
          renamedDocIds.add(d.id);
          void updateDoc(doc(db, path, d.id), {
            title: normalizedTitle,
            description: normalizedDescription,
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking title normalization
          });
        }

        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          moduleId,
          title: normalizedTitle,
          description: normalizedDescription,
          theme: (data.theme as CategoryTheme) || 'blue',
          columnLabels: rawLabels.length > 0 ? rawLabels.slice(0, 8) : ['Item'],
          notesLabel: String(data.notesLabel || 'Observações'),
          sortOrder: Number(data.sortOrder || 0),
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        };
      });

      items.sort((a, b) => a.sortOrder - b.sortOrder);

      const defs = items.map((m) =>
        buildCustomModuleDefinition({
          firestoreDocId: m.id,
          moduleId: m.moduleId,
          title: m.title,
          description: m.description,
          theme: m.theme,
          columnLabels: m.columnLabels,
          notesLabel: m.notesLabel,
          createdAtMs: m.createdAt?.toMillis?.() ?? null,
        })
      );

      onData(defs);
    },
    (error) => {
      onError(error);
    }
  );
}

export async function createCustomModulesBatch(
  uid: string,
  modules: TiCustomModuleInput[]
): Promise<void> {
  if (modules.length === 0) return;
  const path = 'ti_custom_modules';

  try {
    const batch = writeBatch(db);
    for (const mod of modules) {
      const ref = doc(collection(db, path));
      const cleanLabels = mod.columnLabels
        .map((l) => clampStr(l, 80))
        .filter(Boolean)
        .slice(0, 8);
      if (cleanLabels.length === 0) {
        cleanLabels.push('Item');
      }

      batch.set(ref, {
        ownerId: uid,
        moduleId: clampStr(mod.moduleId, 64).replace(/[^a-zA-Z0-9_-]/g, '_'),
        title: clampStr(mod.title, 100) || 'Novo Tópico',
        description: clampStr(mod.description, 240),
        theme: mod.theme,
        columnLabels: cleanLabels,
        notesLabel: clampStr(mod.notesLabel, 80) || 'Observações',
        sortOrder: Math.max(0, Math.min(10000, Math.trunc(Number(mod.sortOrder) || 0))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCustomModule(moduleDocId: string): Promise<void> {
  const path = `ti_custom_modules/${moduleDocId}`;
  try {
    await deleteDoc(doc(db, 'ti_custom_modules', moduleDocId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
