import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  updateProfile,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const databaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-bedd7175-e140-44a7-8286-1ed49935bb4e';

export const db = getFirestore(app, databaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

const COLLAB_DOMAIN = 'colaborador.meripobo.local';

export function normalizeCollaboratorLoginToEmail(rawLogin: string): string {
  const cleaned = rawLogin
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (!cleaned) return '';

  if (cleaned.includes('@')) {
    return cleaned.replace(/\s+/g, '');
  }

  const slug = cleaned
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '');

  if (!slug) return '';
  return `${slug}@${COLLAB_DOMAIN}`;
}

export function mapAuthErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Login inválido. Use letras, números ou um e-mail válido (ex: joao.silva).';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Login ou senha incorretos. Verifique ou crie uma conta na aba "Criar Conta".';
    case 'auth/email-already-in-use':
      return 'Este login já está cadastrado. Acesse pela aba "Entrar".';
    case 'auth/weak-password':
      return 'A senha precisa ter pelo menos 6 caracteres.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas. Aguarde alguns instantes e tente novamente.';
    case 'auth/operation-not-allowed':
      return 'Ative o provedor "E-mail/senha" em Authentication > Sign-in method no Console do Firebase.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'Não foi possível concluir o acesso. Tente novamente.';
  }
}

export async function signInCollaboratorWithLogin(
  login: string,
  password: string
): Promise<UserCredential> {
  const email = normalizeCollaboratorLoginToEmail(login);
  if (!email) {
    throw new Error('Informe seu login ou e-mail.');
  }
  if (!password) {
    throw new Error('Informe sua senha.');
  }
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerCollaboratorWithLogin(
  login: string,
  password: string,
  fullName: string
): Promise<UserCredential> {
  const email = normalizeCollaboratorLoginToEmail(login);
  if (!email) {
    throw new Error('Crie um login válido (ex: joao.silva).');
  }
  if (
    email === 'gestaotimp@gmail.com' ||
    email === 'gestaotimp@outlook.com.br' ||
    email === 'j4mesoliiveira1987@gmail.com'
  ) {
    throw new Error('Este e-mail é reservado à Administração de TI.');
  }
  if (password.length < 6) {
    throw new Error('A senha deve ter no mínimo 6 caracteres.');
  }

  const cred = await createUserWithEmailAndPassword(auth, email, password);
  const cleanName = fullName.trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  return cred;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Verifique a configuração do Firebase: cliente offline.');
    }
  }
}

void testConnection();
