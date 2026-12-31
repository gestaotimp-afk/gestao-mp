import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  type Timestamp,
} from 'firebase/firestore';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  Search,
  Trash2,
  User,
  UserPlus,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  db,
  handleFirestoreError,
  mapTiAuthErrorMessage,
  OperationType,
  TI_ADMIN_EMAIL,
} from '../firebase';
import {
  downloadCredentialsTxtFile,
  type CredentialsTxtPayload,
} from '../utils/credentialsTxtDownload';

interface RegisteredUserEntry {
  uid: string;
  displayName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

type RecoveryModeTab = 'create' | 'reset';

const COLLAB_LOCAL_SUFFIX = '@colaborador.meripobo.local';
const FIREBASE_USERS_CONSOLE_URL =
  'https://console.firebase.google.com/project/empyrean-hawk-t8spf/authentication/users';

function normalizeCollaboratorLoginToEmail(rawLogin: string): string {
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
  return `${slug}${COLLAB_LOCAL_SUFFIX}`;
}

function formatFriendlyLogin(emailOrLogin: string): string {
  return emailOrLogin.endsWith(COLLAB_LOCAL_SUFFIX)
    ? emailOrLogin.slice(0, -COLLAB_LOCAL_SUFFIX.length)
    : emailOrLogin;
}

function formatTimestamp(ts?: Timestamp | null): string {
  if (!ts?.toDate) return '—';
  try {
    return ts.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

async function upsertCollaboratorDirectoryDocs(params: {
  uid: string;
  displayName: string;
  email: string;
  preserveCreatedAt?: boolean;
}) {
  const publicRef = doc(db, 'users', params.uid);
  const existingPublic = await getDoc(publicRef).catch(() => null);

  if (existingPublic?.exists() && params.preserveCreatedAt) {
    await setDoc(
      publicRef,
      {
        uid: params.uid,
        displayName: params.displayName || String(existingPublic.data().displayName || 'Colaborador'),
        createdAt: existingPublic.data().createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
  } else {
    await setDoc(publicRef, {
      uid: params.uid,
      displayName: params.displayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await setDoc(doc(db, 'users', params.uid, 'private', 'info'), {
    uid: params.uid,
    email: params.email,
    updatedAt: serverTimestamp(),
  });
}

export function PasswordRecoveryView() {
  const [modeTab, setModeTab] = useState<RecoveryModeTab>('create');

  // Create new collaborator states
  const [fullName, setFullName] = useState('');
  const [loginInput, setLoginInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [fieldsUnlocked, setFieldsUnlocked] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [alreadyExistsLoginHint, setAlreadyExistsLoginHint] = useState('');
  const [lastCreatedTxt, setLastCreatedTxt] =
    useState<CredentialsTxtPayload | null>(null);
  const [createStatusMsg, setCreateStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Reset / Create new password for existing user states
  const [resetLoginInput, setResetLoginInput] = useState('');
  const [resetCurrentPassword, setResetCurrentPassword] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showResetPasswords, setShowResetPasswords] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [sendingResetLink, setSendingResetLink] = useState(false);
  const [lastResetTxt, setLastResetTxt] = useState<CredentialsTxtPayload | null>(
    null
  );
  const [resetStatusMsg, setResetStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Directory states
  const [users, setUsers] = useState<RegisteredUserEntry[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState('');
  const [showDirectory, setShowDirectory] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loginByUid, setLoginByUid] = useState<
    Record<string, { loading: boolean; email?: string; missing?: boolean; error?: string }>
  >({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    setUsersError('');
    try {
      const adminUid = auth.currentUser?.uid || '';
      const snap = await getDocs(query(collection(db, 'users'), limit(200)));
      const rows: RegisteredUserEntry[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'Usuário sem nome'),
            createdAt: (data.createdAt as Timestamp | null) || null,
            updatedAt: (data.updatedAt as Timestamp | null) || null,
          };
        })
        .filter((row) => row.uid !== adminUid);
      rows.sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
      setUsers(rows);
    } catch (err) {
      setUsersError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar os cadastros.'
      );
      try {
        handleFirestoreError(err, OperationType.LIST, 'users');
      } catch {
        // Already surfaced inline
      }
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleCreateCollaborator = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim();
    const normalizedEmail = normalizeCollaboratorLoginToEmail(loginInput);

    setAlreadyExistsLoginHint('');
    if (!cleanName) {
      setCreateStatusMsg({
        type: 'error',
        text: 'Informe o nome completo do colaborador.',
      });
      return;
    }
    if (!normalizedEmail) {
      setCreateStatusMsg({
        type: 'error',
        text: 'Informe um login válido (ex: joao.silva).',
      });
      return;
    }
    if (
      normalizedEmail === TI_ADMIN_EMAIL ||
      normalizedEmail === 'gestaotimp@outlook.com.br' ||
      normalizedEmail === 'j4mesoliiveira1987@gmail.com'
    ) {
      setCreateStatusMsg({
        type: 'error',
        text: `O e-mail ${normalizedEmail} é reservado à Administração de TI.`,
      });
      return;
    }
    if (passwordInput.length < 6) {
      setCreateStatusMsg({
        type: 'error',
        text: 'A senha deve ter no mínimo 6 caracteres.',
      });
      return;
    }

    setCreatingAccount(true);
    setCreateStatusMsg(null);
    setLastCreatedTxt(null);
    const appName = `collab-provisioner-${Date.now()}`;
    const secondaryApp = initializeApp(firebaseConfig, appName);

    try {
      const secondaryAuth = getAuth(secondaryApp);
      await setPersistence(secondaryAuth, inMemoryPersistence).catch(() => {});

      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        normalizedEmail,
        passwordInput
      );

      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      await cred.user.getIdToken(true).catch(() => {});
      await signOut(secondaryAuth).catch(() => {});

      // Write profile using already-authenticated primary TI Admin db connection
      await upsertCollaboratorDirectoryDocs({
        uid: cred.user.uid,
        displayName: cleanName,
        email: normalizedEmail,
      });

      const displayLogin = formatFriendlyLogin(normalizedEmail);
      const txtPayload: CredentialsTxtPayload = {
        title: 'CREDENCIAIS DE ACESSO AO APLICATIVO',
        fullName: cleanName,
        login: displayLogin,
        email: normalizedEmail,
        password: passwordInput,
        note: 'Use o Login e a Senha acima para acessar o aplicativo da TI.',
        filePrefix: 'Acesso_Colaborador',
      };
      const downloadedFilename = downloadCredentialsTxtFile(txtPayload);
      setLastCreatedTxt(txtPayload);

      setCreateStatusMsg({
        type: 'success',
        text: `Colaborador "${cleanName}" cadastrado! Login: ${displayLogin} · Bloco de notas "${downloadedFilename}" baixado.`,
      });
      setFullName('');
      setLoginInput('');
      setPasswordInput('');
      void loadUsers();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        const displayLogin = formatFriendlyLogin(normalizedEmail);
        setAlreadyExistsLoginHint(displayLogin);
        setCreateStatusMsg({
          type: 'error',
          text: `O login "${displayLogin}" já existe cadastrado no Firebase Authentication. Para criar uma nova senha para este usuário, use a aba "Criar Nova Senha (Usuário Existente)" ou cadastre um novo login (ex: ${displayLogin}2).`,
        });
      } else {
        setCreateStatusMsg({
          type: 'error',
          text: mapTiAuthErrorMessage(err),
        });
      }
    } finally {
      await deleteApp(secondaryApp).catch(() => {});
      setCreatingAccount(false);
    }
  };

  const handleUpdateExistingPassword = async (e: FormEvent) => {
    e.preventDefault();
    const normalizedEmail = normalizeCollaboratorLoginToEmail(resetLoginInput);
    const displayLogin = formatFriendlyLogin(normalizedEmail);

    if (!normalizedEmail) {
      setResetStatusMsg({
        type: 'error',
        text: 'Informe o login ou e-mail do colaborador (ex: joao.silva).',
      });
      return;
    }
    if (!resetCurrentPassword) {
      setResetStatusMsg({
        type: 'error',
        text: 'Informe a senha atual do usuário para substituí-la pela nova senha.',
      });
      return;
    }
    if (resetNewPassword.length < 6) {
      setResetStatusMsg({
        type: 'error',
        text: 'A nova senha deve ter no mínimo 6 caracteres.',
      });
      return;
    }

    setResettingPassword(true);
    setResetStatusMsg(null);
    setLastResetTxt(null);
    const appName = `collab-password-updater-${Date.now()}`;
    const secondaryApp = initializeApp(firebaseConfig, appName);

    try {
      const secondaryAuth = getAuth(secondaryApp);
      await setPersistence(secondaryAuth, inMemoryPersistence).catch(() => {});

      const cred = await signInWithEmailAndPassword(
        secondaryAuth,
        normalizedEmail,
        resetCurrentPassword
      );
      await updatePassword(cred.user, resetNewPassword);
      const userName = cred.user.displayName || displayLogin;
      await signOut(secondaryAuth).catch(() => {});

      // Ensure directory profile exists in Firestore even if it was deleted before
      await upsertCollaboratorDirectoryDocs({
        uid: cred.user.uid,
        displayName: userName,
        email: normalizedEmail,
        preserveCreatedAt: true,
      }).catch(() => {});

      const txtPayload: CredentialsTxtPayload = {
        title: 'NOVA SENHA DE ACESSO AO APLICATIVO',
        fullName: userName,
        login: displayLogin,
        email: normalizedEmail,
        password: resetNewPassword,
        note: 'Senha atualizada pela equipe de TI. Use o Login e a Nova Senha acima para entrar.',
        filePrefix: 'Nova_Senha_Colaborador',
      };
      const downloadedFilename = downloadCredentialsTxtFile(txtPayload);
      setLastResetTxt(txtPayload);
      setResetStatusMsg({
        type: 'success',
        text: `Nova senha criada para "${displayLogin}"! Bloco de notas "${downloadedFilename}" baixado.`,
      });
      setResetCurrentPassword('');
      setResetNewPassword('');
      void loadUsers();
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found'
      ) {
        setResetStatusMsg({
          type: 'error',
          text: 'Login ou senha atual não conferem. Se o usuário esqueceu a senha atual: para e-mails reais use "Enviar Link por E-mail"; para logins locais (.local), remova o usuário antigo no Console Firebase ou crie um novo login (ex: nome2).',
        });
      } else {
        setResetStatusMsg({
          type: 'error',
          text: mapTiAuthErrorMessage(err),
        });
      }
    } finally {
      await deleteApp(secondaryApp).catch(() => {});
      setResettingPassword(false);
    }
  };

  const handleSendPasswordResetEmailForUser = async () => {
    const normalizedEmail = normalizeCollaboratorLoginToEmail(resetLoginInput);
    if (!normalizedEmail) {
      setResetStatusMsg({
        type: 'error',
        text: 'Informe o e-mail real do usuário (ex: usuario@meripobo.com) para enviar o link.',
      });
      return;
    }
    if (normalizedEmail.endsWith(COLLAB_LOCAL_SUFFIX)) {
      setResetStatusMsg({
        type: 'error',
        text: `O login "${formatFriendlyLogin(normalizedEmail)}" usa domínio interno (${COLLAB_LOCAL_SUFFIX}) e não possui caixa de e-mail para receber link. Informe a senha atual ao lado ou remova-o no Console do Firebase para recadastrar.`,
      });
      return;
    }

    setSendingResetLink(true);
    setResetStatusMsg(null);
    try {
      await sendPasswordResetEmail(auth, normalizedEmail);
      setResetStatusMsg({
        type: 'success',
        text: `Link oficial de criação de nova senha enviado para ${normalizedEmail}!`,
      });
    } catch (err) {
      setResetStatusMsg({
        type: 'error',
        text: mapTiAuthErrorMessage(err),
      });
    } finally {
      setSendingResetLink(false);
    }
  };

  const handleInspectLogin = async (uid: string): Promise<string | null> => {
    setLoginByUid((prev) => ({ ...prev, [uid]: { loading: true } }));
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
      if (!snap.exists()) {
        setLoginByUid((prev) => ({
          ...prev,
          [uid]: { loading: false, missing: true },
        }));
        return null;
      }
      const email = String(snap.data().email || '');
      setLoginByUid((prev) => ({
        ...prev,
        [uid]: { loading: false, email },
      }));
      return email;
    } catch (err) {
      setLoginByUid((prev) => ({
        ...prev,
        [uid]: {
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível consultar o login.',
        },
      }));
      return null;
    }
  };

  const handleOpenResetForUser = async (entry: RegisteredUserEntry) => {
    let email = loginByUid[entry.uid]?.email || '';
    if (!email) {
      email = (await handleInspectLogin(entry.uid)) || '';
    }
    const friendly = email ? formatFriendlyLogin(email) : entry.displayName;
    setResetLoginInput(friendly);
    setResetCurrentPassword('');
    setResetNewPassword('');
    setResetStatusMsg(null);
    setLastResetTxt(null);
    setModeTab('reset');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteUserEntry = async (uid: string) => {
    setDeletingUid(uid);
    try {
      await deleteDoc(doc(db, 'users', uid, 'private', 'info')).catch(() => {});
      await deleteDoc(doc(db, 'users', uid));
      setUsers((prev) => prev.filter((u) => u.uid !== uid));
    } catch (err) {
      setUsersError(
        err instanceof Error
          ? err.message
          : 'Não foi possível remover este cadastro.'
      );
    } finally {
      setDeletingUid(null);
    }
  };

  const handleClearAllUsers = async () => {
    setClearingAll(true);
    setUsersError('');
    try {
      for (const entry of users) {
        await deleteDoc(doc(db, 'users', entry.uid, 'private', 'info')).catch(() => {});
        await deleteDoc(doc(db, 'users', entry.uid));
      }
      setUsers([]);
      setConfirmClearAll(false);
      setShowDirectory(false);
    } catch (err) {
      setUsersError(
        err instanceof Error
          ? err.message
          : 'Não foi possível limpar os cadastros.'
      );
      void loadUsers();
    } finally {
      setClearingAll(false);
    }
  };

  const handleCopy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => {
      const loadedEmail = loginByUid[u.uid]?.email || '';
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        loadedEmail.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, loginByUid]);

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header Card */}
      <section className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none rounded-2xl p-6 flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-violet-500/10 border border-violet-500/25 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
          <KeyRound className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Cadastro e Senhas de Usuários
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Crie login e senha para novos colaboradores ou defina uma nova senha para usuários já cadastrados no aplicativo APK da TI, com download automático do bloco de notas (.txt).
          </p>
        </div>
      </section>

      {/* Main Action Card with 2 Tabs: Cadastrar Novo Usuário vs Criar Nova Senha */}
      <section className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none rounded-2xl p-6 space-y-5">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#E4E9F0] dark:bg-[#090E1A] border border-slate-300/80 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setModeTab('create');
              setCreateStatusMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              modeTab === 'create'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1E293B] dark:text-white'
                : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Cadastrar Novo Usuário</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setModeTab('reset');
              setResetStatusMsg(null);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              modeTab === 'reset'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1E293B] dark:text-white'
                : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Criar Nova Senha (Usuário Existente)</span>
          </button>
        </div>

        {modeTab === 'create' ? (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>Cadastrar Login e Senha do Novo Colaborador</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Cria uma nova conta no aplicativo sem desconectar sua sessão da TI e baixa o arquivo .txt com os dados.
              </p>
            </div>

            <form
              autoComplete="off"
              onSubmit={(e) => void handleCreateCollaborator(e)}
              className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div className="space-y-1">
                <label
                  htmlFor="mp-collab-fullname"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Nome do Colaborador
                </label>
                <input
                  id="mp-collab-fullname"
                  name="mp_collab_fullname_v2"
                  type="text"
                  required
                  maxLength={120}
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ex: João Silva"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="mp-collab-login"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Login (Usuário do App)
                </label>
                <input
                  id="mp-collab-login"
                  name="mp_collab_login_v2"
                  type="text"
                  required
                  maxLength={80}
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={loginInput}
                  onChange={(e) => setLoginInput(e.target.value)}
                  placeholder="Ex: joao.silva"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="mp-collab-passcode"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Senha (mín. 6 dígitos)
                </label>
                <div className="relative">
                  <input
                    id="mp-collab-passcode"
                    name="mp_collab_passcode_v2"
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    readOnly={!fieldsUnlocked}
                    onFocus={() => setFieldsUnlocked(true)}
                    onPointerDown={() => setFieldsUnlocked(true)}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Mín. 6 caracteres"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    aria-label={showNewPassword ? 'Ocultar senha' : 'Ver senha'}
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingAccount}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap h-[42px] cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>{creatingAccount ? 'Cadastrando...' : 'Cadastrar Usuário'}</span>
              </button>
            </form>

            {createStatusMsg && (
              <div
                className={`text-xs font-medium px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                  createStatusMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                    : 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-200'
                }`}
              >
                <span>{createStatusMsg.text}</span>

                {createStatusMsg.type === 'success' && lastCreatedTxt && (
                  <button
                    type="button"
                    onClick={() => downloadCredentialsTxtFile(lastCreatedTxt)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar Bloco de Notas (.txt)</span>
                  </button>
                )}

                {createStatusMsg.type === 'error' && alreadyExistsLoginHint && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setResetLoginInput(alreadyExistsLoginHint);
                        setResetStatusMsg(null);
                        setModeTab('reset');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 text-white hover:bg-violet-500 cursor-pointer whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Ir para Criar Nova Senha</span>
                    </button>
                    <a
                      href={FIREBASE_USERS_CONSOLE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white text-slate-800 border border-slate-300 hover:bg-slate-100 dark:bg-[#090E1A] dark:text-slate-200 dark:border-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Gerenciar no Firebase</span>
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                <span>Criar Nova Senha para Usuário Existente</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Substitua a senha usando a senha atual (funciona para qualquer login) ou envie um link de redefinição caso o usuário utilize e-mail real.
              </p>
            </div>

            <form
              autoComplete="off"
              onSubmit={(e) => void handleUpdateExistingPassword(e)}
              className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
            >
              <div className="space-y-1">
                <label
                  htmlFor="mp-reset-login"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Login ou E-mail do Usuário
                </label>
                <input
                  id="mp-reset-login"
                  name="mp_reset_login_v2"
                  type="text"
                  required
                  maxLength={120}
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={resetLoginInput}
                  onChange={(e) => setResetLoginInput(e.target.value)}
                  placeholder="Ex: joao.silva ou @meripobo.com"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="mp-reset-current-pass"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Senha Atual
                </label>
                <input
                  id="mp-reset-current-pass"
                  name="mp_reset_current_pass_v2"
                  type={showResetPasswords ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={resetCurrentPassword}
                  onChange={(e) => setResetCurrentPassword(e.target.value)}
                  placeholder="Senha atual do usuário"
                  className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="mp-reset-new-pass"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Nova Senha (mín. 6 dígitos)
                </label>
                <div className="relative">
                  <input
                    id="mp-reset-new-pass"
                    name="mp_reset_new_pass_v2"
                    type={showResetPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-form-type="other"
                    readOnly={!fieldsUnlocked}
                    onFocus={() => setFieldsUnlocked(true)}
                    onPointerDown={() => setFieldsUnlocked(true)}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Mín. 6 caracteres"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPasswords((prev) => !prev)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    aria-label={showResetPasswords ? 'Ocultar senhas' : 'Ver senhas'}
                  >
                    {showResetPasswords ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={resettingPassword}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap h-[42px] cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>{resettingPassword ? 'Salvando...' : 'Salvar Nova Senha'}</span>
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Se o usuário esqueceu a senha atual: para e-mail real envie o link abaixo; para login local sem e-mail, remova a conta antiga no Console Firebase ou crie um novo login (ex: <span className="font-mono">nome.sobrenome2</span>).
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sendingResetLink}
                  onClick={() => void handleSendPasswordResetEmailForUser()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {sendingResetLink ? 'Enviando...' : 'Enviar Link por E-mail'}
                  </span>
                </button>

                <a
                  href={FIREBASE_USERS_CONSOLE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 dark:text-slate-200 dark:bg-[#090E1A] dark:hover:bg-slate-800 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Usuários no Firebase</span>
                </a>
              </div>
            </div>

            {resetStatusMsg && (
              <div
                className={`text-xs font-medium px-3.5 py-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                  resetStatusMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                    : 'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-200'
                }`}
              >
                <span>{resetStatusMsg.text}</span>
                {resetStatusMsg.type === 'success' && lastResetTxt && (
                  <button
                    type="button"
                    onClick={() => downloadCredentialsTxtFile(lastResetTxt)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar Bloco de Notas (.txt)</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsible Directory */}
      <section className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-xs dark:shadow-none rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowDirectory((prev) => !prev)}
            className="inline-flex items-center gap-2 text-left text-sm font-bold text-slate-900 hover:text-amber-600 dark:text-white dark:hover:text-amber-300 transition-colors cursor-pointer"
          >
            {showDirectory ? (
              <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            )}
            <span>
              Cadastros registrados ({loadingUsers ? '...' : users.length})
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {users.length > 0 && (
              confirmClearAll ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={() => void handleClearAllUsers()}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    {clearingAll ? 'Removendo...' : `Confirmar remoção (${users.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={() => setConfirmClearAll(false)}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    Não
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-300 dark:text-rose-300 dark:bg-[#162032] dark:hover:bg-rose-950/50 dark:border-rose-500/35 rounded-lg cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Lista</span>
                </button>
              )
            )}

            <button
              type="button"
              disabled={loadingUsers}
              onClick={() => void loadUsers()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`}
              />
              <span>Atualizar</span>
            </button>
          </div>
        </div>

        {usersError && (
          <div className="text-xs font-medium bg-rose-50 border-rose-300 text-rose-900 dark:text-rose-200 dark:bg-rose-950/60 dark:border-rose-800 border px-3.5 py-2.5 rounded-xl">
            {usersError}
          </div>
        )}

        {showDirectory && (
          <div className="space-y-3 pt-1">
            {users.length > 0 && (
              <div className="relative sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar colaborador..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-violet-500 dark:focus:border-violet-400"
                />
              </div>
            )}

            {filteredUsers.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 py-4 text-center">
                Nenhum colaborador cadastrado no momento.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-[#090E1A]">
                {filteredUsers.map((entry) => {
                  const info = loginByUid[entry.uid];
                  const loadedEmail = info?.email || '';
                  const friendlyLogin = formatFriendlyLogin(loadedEmail);

                  return (
                    <div
                      key={entry.uid}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <User className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                          <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {entry.displayName}
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {formatTimestamp(entry.updatedAt || entry.createdAt)}
                          </span>
                        </div>

                        {loadedEmail && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300 pl-6">
                            <span>
                              Login:{' '}
                              <strong className="text-amber-700 dark:text-amber-300">{friendlyLogin}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(entry.uid, friendlyLogin)}
                              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                            >
                              {copiedId === entry.uid ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                  <span className="text-emerald-600 dark:text-emerald-400">Copiado</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copiar</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}

                        {info?.missing && (
                          <p className="text-xs text-slate-500 pl-6">
                            Sem login vinculado.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
                        {!loadedEmail && (
                          <button
                            type="button"
                            disabled={Boolean(info?.loading)}
                            onClick={() => void handleInspectLogin(entry.uid)}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
                          >
                            {info?.loading ? 'Consultando...' : 'Ver Login'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleOpenResetForUser(entry)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-300 dark:text-violet-300 dark:bg-violet-950/40 dark:hover:bg-violet-900/50 dark:border-violet-600/40 rounded-lg transition-colors cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Nova Senha</span>
                        </button>

                        <button
                          type="button"
                          disabled={deletingUid === entry.uid}
                          onClick={() => void handleDeleteUserEntry(entry.uid)}
                          title="Remover da lista (apenas da listagem do painel)"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-500 hover:text-rose-600 bg-[#EAEFF5] hover:bg-rose-50 border border-slate-300 dark:text-slate-400 dark:hover:text-rose-400 dark:bg-[#162032] dark:hover:bg-rose-950/40 dark:border-slate-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
