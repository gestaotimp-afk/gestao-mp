import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';
import { isDesktopExeRuntime } from './utils/runtimeEnv';

export const TI_ADMIN_EMAIL = 'gestaotimp@gmail.com';

const app = initializeApp(firebaseConfig);

const databaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-bedd7175-e140-44a7-8286-1ed49935bb4e';

export const db = getFirestore(app, databaseId);
export const auth = getAuth(app);
export const desktopAuthInitPromise: Promise<void> = isDesktopExeRuntime()
  ? (async () => {
      try {
        await setPersistence(auth, inMemoryPersistence);
      } catch {
        // Ignore persistence switch errors
      }
      try {
        await signOut(auth);
      } catch {
        // Ignore signOut errors when already signed out
      }
    })()
  : Promise.resolve();
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
  login_hint: TI_ADMIN_EMAIL,
});

export function isTiAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === TI_ADMIN_EMAIL;
}

export function isTiAdminUser(user: User | null): boolean {
  return Boolean(user && isTiAdminEmail(user.email) && user.emailVerified);
}

export function mapTiAuthErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'E-mail inválido. Utilize gestaotimp@gmail.com.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'E-mail ou senha incorretos. Se for o primeiro acesso com este e-mail, clique em "Criar senha (1º acesso)".';
    case 'auth/email-already-in-use':
      return 'Esta conta já existe. Use a opção "Entrar" com a senha cadastrada ou clique em "Esqueci a senha".';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    case 'auth/operation-not-allowed':
      return 'Ative o provedor "E-mail/senha" em Authentication > Sign-in method no Console do Firebase.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'Não foi possível autenticar. Tente novamente.';
  }
}

export async function signInTiAdminWithEmail(
  email: string,
  password: string
): Promise<UserCredential> {
  await desktopAuthInitPromise;
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail !== TI_ADMIN_EMAIL) {
    throw new Error(`Acesso permitido somente para o e-mail da equipe: ${TI_ADMIN_EMAIL}`);
  }
  if (!password) {
    throw new Error('Informe a senha da Administração de TI.');
  }
  return signInWithEmailAndPassword(auth, cleanEmail, password);
}

export async function registerTiAdminWithEmail(
  email: string,
  password: string
): Promise<UserCredential> {
  await desktopAuthInitPromise;
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail !== TI_ADMIN_EMAIL) {
    throw new Error(`Somente o e-mail oficial ${TI_ADMIN_EMAIL} pode ser cadastrado aqui.`);
  }
  if (password.length < 6) {
    throw new Error('A senha deve ter pelo menos 6 caracteres.');
  }
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  await updateProfile(cred.user, { displayName: 'Gestão TI Meri Pobo' });
  await sendEmailVerification(cred.user);
  return cred;
}

export async function sendTiAdminPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail !== TI_ADMIN_EMAIL) {
    throw new Error(`Informe o e-mail ${TI_ADMIN_EMAIL} para recuperar a senha.`);
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

// In-memory cache only (never stored in localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;
let cachedGmailEmail: string | null = null;

const GMAIL_OAUTH_APP_NAME = 'meri-pobo-gmail-oauth';

function getIsolatedGmailAuth() {
  const existing = getApps().find((a) => a.name === GMAIL_OAUTH_APP_NAME);
  const gmailApp = existing ?? initializeApp(firebaseConfig, GMAIL_OAUTH_APP_NAME);
  return getAuth(gmailApp);
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGmailAccessToken = null;
    cachedGmailEmail = null;
  }
});

export function setGmailAccessToken(token: string | null): void {
  cachedGmailAccessToken = token;
  if (!token) {
    cachedGmailEmail = null;
  }
}

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function getGmailAuthorizedEmail(): string | null {
  return cachedGmailEmail;
}

export async function requestGmailAuthorization(loginHint?: string): Promise<string> {
  const gmailAuth = getIsolatedGmailAuth();
  try {
    await setPersistence(gmailAuth, inMemoryPersistence);
  } catch {
    // Fallback if persistence adjustment is unavailable
  }

  const gmailProvider = new GoogleAuthProvider();
  gmailProvider.addScope('https://www.googleapis.com/auth/gmail.send');
  const params: Record<string, string> = { prompt: 'select_account consent' };
  if (loginHint && loginHint.trim() && loginHint.toLowerCase().includes('@gmail.com')) {
    params.login_hint = loginHint.trim();
  }
  gmailProvider.setCustomParameters(params);

  const result = await signInWithPopup(gmailAuth, gmailProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken ?? null;
  const authorizedEmail = result.user?.email ?? null;

  // Sign out of the isolated secondary auth immediately so only the in-memory OAuth token remains
  try {
    await signOut(gmailAuth);
  } catch {
    // Ignore isolated sign-out cleanup error
  }

  if (!token) {
    throw new Error('Não foi possível obter a permissão de envio do Gmail.');
  }
  cachedGmailAccessToken = token;
  cachedGmailEmail = authorizedEmail;
  return token;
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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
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
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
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
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique a configuração do Firebase: cliente offline.');
    }
  }
}

void testConnection();
