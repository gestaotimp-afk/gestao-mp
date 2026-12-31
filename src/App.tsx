import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  ArrowLeft,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  auth,
  desktopAuthInitPromise,
  googleProvider,
  handleFirestoreError,
  isTiAdminEmail,
  mapTiAuthErrorMessage,
  OperationType,
  registerTiAdminWithEmail,
  sendTiAdminPasswordReset,
  setGmailAccessToken,
  signInTiAdminWithEmail,
  TI_ADMIN_EMAIL,
} from './firebase';
import {
  getModuleById,
  getVisibleModules,
  MODULES_CONFIG,
  TONER_STOCK_MODULE_DEF,
  type ModuleDefinition,
  type ModuleId,
} from './data/modulesConfig';
import {
  batchDeleteRecords,
  batchImportMultiModuleRecords,
  batchImportRecords,
  batchUpdateRecordsPartial,
  createRecord,
  deduplicateAndSortLogins,
  deleteRecord,
  ensureUserProfile,
  hasInitialDataBeenSeeded,
  importInitialSpreadsheetData,
  organizeAllSupportedModules,
  reorderRecordsBatch,
  seedDrivesIfMissing,
  subscribeTiRecords,
  updateRecord,
  updateRecordPartial,
  type TiRecord,
  type TiRecordInput,
} from './services/tiRecordsService';
import {
  createCustomModulesBatch,
  subscribeTiCustomModules,
  type TiCustomModuleInput,
} from './services/tiCustomModulesService';
import {
  subscribeTiOvertimeEntries,
  type TiOvertimeEntry,
} from './services/tiOvertimeService';
import {
  createPlan,
  deletePlan,
  subscribeTiPlans,
  updatePlan,
  type TiPlan,
  type TiPlanInput,
} from './services/tiPlansService';
import {
  subscribeTiTickets,
  type TiTicket,
} from './services/tiTicketsService';
import { exportFullWorkbookToXlsx } from './utils/excelWorkbook';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MeriPoboLogo } from './components/MeriPoboLogo';
import { HexNetworkLoginBackdrop } from './components/HexNetworkLoginBackdrop';
import { DepartmentPortalView } from './components/DepartmentPortalView';
import { MenuPrincipalView } from './components/MenuPrincipalView';
import { ModuleDetailView } from './components/ModuleDetailView';
import { GlobalSearchView } from './components/GlobalSearchView';
const OvertimeBankView = lazy(() =>
  import('./components/OvertimeBankView').then((m) => ({ default: m.OvertimeBankView }))
);
const PlansSolutionsView = lazy(() =>
  import('./components/PlansSolutionsView').then((m) => ({ default: m.PlansSolutionsView }))
);
const MVideoSecurityView = lazy(() =>
  import('./components/MVideoSecurityView').then((m) => ({ default: m.MVideoSecurityView }))
);
const MScannerView = lazy(() =>
  import('./components/MScannerView').then((m) => ({ default: m.MScannerView }))
);
const ExePackagerView = lazy(() =>
  import('./components/ExePackagerView').then((m) => ({ default: m.ExePackagerView }))
);
const TiToolsHubView = lazy(() =>
  import('./components/TiToolsHubView').then((m) => ({ default: m.TiToolsHubView }))
);
const GateControlView = lazy(() =>
  import('./components/GateControlView').then((m) => ({ default: m.GateControlView }))
);
import {
  buildBackupPayload,
  isBackupDue,
  readBackupConfig,
  saveBackupConfig,
  saveBackupNow,
  type BackupScheduleConfig,
  type FullBackupPayload,
} from './utils/backupService';
import { isDesktopExeRuntime, isStudioRuntime } from './utils/runtimeEnv';
import { RecordModal } from './components/RecordModal';
import { ImportModal } from './components/ImportModal';
import { WorkbookImportModal } from './components/WorkbookImportModal';
import {
  downloadCredentialsTxtFile,
  type CredentialsTxtPayload,
} from './utils/credentialsTxtDownload';
import {
  applyThemeMode,
  readStoredThemeMode,
  type AppThemeMode,
} from './utils/themePreference';

type ActiveView =
  | { type: 'portal' }
  | { type: 'planilha' }
  | { type: 'overtime' }
  | { type: 'plans' }
  | { type: 'mvideo' }
  | { type: 'mscanner' }
  | { type: 'tools' }
  | { type: 'gate' }
  | { type: 'exe' }
  | { type: 'search' }
  | { type: 'module'; moduleId: ModuleId };

function PortalContent() {
  const [authReady, setAuthReady] = useState(() => isDesktopExeRuntime());
  const [user, setUser] = useState<User | null>(null);
  const [emailVerifiedFlag, setEmailVerifiedFlag] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [loginEmail, setLoginEmail] = useState(TI_ADMIN_EMAIL);
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [isLaunchingLogin, setIsLaunchingLogin] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [resendingVerification, setResendingVerification] = useState(false);

  const [records, setRecords] = useState<TiRecord[]>([]);
  const [customModules, setCustomModules] = useState<ModuleDefinition[]>([]);
  const [overtimeEntries, setOvertimeEntries] = useState<TiOvertimeEntry[]>([]);
  const [plans, setPlans] = useState<TiPlan[]>([]);
  const [tickets, setTickets] = useState<TiTicket[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [hasSeeded, setHasSeeded] = useState(true);
  const [isSeeding, setIsSeeding] = useState(false);

  const studioRuntime = isStudioRuntime();
  const [themeMode, setThemeMode] = useState<AppThemeMode>(readStoredThemeMode);
  const [lastTiCredentialsTxt, setLastTiCredentialsTxt] =
    useState<CredentialsTxtPayload | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>({ type: 'portal' });
  const [moduleInitialSubTab, setModuleInitialSubTab] = useState<string>('');

  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<TiRecord | null>(null);
  const [prefillDraft, setPrefillDraft] = useState<Partial<TiRecordInput> | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTargetModuleId, setImportTargetModuleId] = useState<ModuleId | null>(null);
  const [workbookImportOpen, setWorkbookImportOpen] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [backupConfig, setBackupConfig] = useState<BackupScheduleConfig>(readBackupConfig);
  const migrationAttemptedUidRef = useRef<string | null>(null);
  const autoBackupInFlightRef = useRef(false);

  useEffect(() => {
    applyThemeMode(themeMode);
  }, [themeMode]);

  // Automatic update check when the desktop .exe or browser regains focus after an AI Studio Publish
  useEffect(() => {
    let checking = false;
    const checkVersion = async () => {
      if (checking || typeof __APP_BUILD_VERSION__ !== 'string') return;
      checking = true;
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        if (data.version && data.version !== __APP_BUILD_VERSION__) {
          setUpdateAvailable(true);
        }
      } catch {
        // Ignore transient network errors during version check
      } finally {
        checking = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    };
    const onFocus = () => {
      void checkVersion();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Keep the local HTTP server inside MeriPoboTI.exe alive while the desktop window is open
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const host = window.location.hostname.toLowerCase();
    const portNum = Number(window.location.port);
    if ((host !== 'localhost' && host !== '127.0.0.1') || Number.isNaN(portNum) || portNum < 47832) {
      return;
    }

    const pingLocalServer = () => {
      void fetch(`/__local_heartbeat?t=${Date.now()}`, { cache: 'no-store' }).catch(() => {
        // Ignore transient disconnect
      });
    };

    pingLocalServer();
    const intervalId = window.setInterval(pingLocalServer, 15000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void desktopAuthInitPromise.finally(() => {
      if (!active) return;
      unsubscribe = onAuthStateChanged(auth, (nextUser) => {
        setUser(nextUser);
        setEmailVerifiedFlag(Boolean(nextUser?.emailVerified));
        setAuthReady(true);
        if (!nextUser) {
          migrationAttemptedUidRef.current = null;
          setRecords([]);
          setCustomModules([]);
          setOvertimeEntries([]);
          setPlans([]);
          setTickets([]);
          setHasSeeded(true);
          setLoadingRecords(false);
          setActiveView({ type: 'portal' });
        }
      });
    });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Real-time synchronization via Firestore onSnapshot whenever signed in as verified TI Admin
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid || !user) return;

    const userIsAdmin = isTiAdminEmail(user.email) && emailVerifiedFlag;
    if (!userIsAdmin) {
      setRecords([]);
      setCustomModules([]);
      setOvertimeEntries([]);
      setPlans([]);
      setTickets([]);
      setLoadingRecords(false);
      return;
    }

    setLoadingRecords(true);
    let cancelled = false;

    void (async () => {
      await ensureUserProfile(user);
      const seeded = await hasInitialDataBeenSeeded(uid);
      if (!cancelled) {
        setHasSeeded(seeded);
      }
    })();

    const unsubRecords = subscribeTiRecords(
      uid,
      userIsAdmin,
      (nextRecords) => {
        setRecords(nextRecords);
        setLoadingRecords(false);
      },
      (err) => {
        setLoadingRecords(false);
        handleFirestoreError(err, OperationType.LIST, 'ti_records');
      }
    );

    const unsubCustomModules = subscribeTiCustomModules(
      uid,
      userIsAdmin,
      (nextModules) => {
        setCustomModules(nextModules);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'ti_custom_modules');
      }
    );

    const unsubOvertime = subscribeTiOvertimeEntries(
      (nextOvertime) => {
        setOvertimeEntries(nextOvertime);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'ti_overtime_entries');
      }
    );

    const unsubPlans = subscribeTiPlans(
      uid,
      userIsAdmin,
      (nextPlans) => {
        setPlans(nextPlans);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'ti_plans');
      }
    );

    const unsubTickets = subscribeTiTickets(
      uid,
      userIsAdmin,
      (nextTickets) => {
        setTickets(nextTickets);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'ti_tickets');
      }
    );

    return () => {
      cancelled = true;
      unsubRecords();
      unsubCustomModules();
      unsubOvertime();
      unsubPlans();
      unsubTickets();
    };
  }, [authReady, user, emailVerifiedFlag]);

  const handleEmailAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setIsLaunchingLogin(true);
    setAuthError('');
    setAuthNotice('');
    try {
      const minAnimDelay = new Promise<void>((resolve) => {
        window.setTimeout(resolve, 600);
      });
      if (authMode === 'login') {
        setLastTiCredentialsTxt(null);
        await Promise.all([
          signInTiAdminWithEmail(loginEmail, loginPassword),
          minAnimDelay,
        ]);
      } else {
        await Promise.all([
          registerTiAdminWithEmail(loginEmail, loginPassword),
          minAnimDelay,
        ]);
        const tiTxtPayload: CredentialsTxtPayload = {
          title: 'ACESSO OFICIAL DA EQUIPE DE TI (3 NOTEBOOKS)',
          fullName: 'Equipe de Administração de TI Meri Pobo',
          login: loginEmail.trim().toLowerCase(),
          password: loginPassword,
          note: 'Mesmo login e senha para os 3 computadores da TI com sincronização em tempo real.',
          filePrefix: 'Acesso_Equipe_TI',
        };
        const downloadedTxt = downloadCredentialsTxtFile(tiTxtPayload);
        setLastTiCredentialsTxt(tiTxtPayload);
        setAuthNotice(
          `Conta criada! Enviamos o link de verificação para ${TI_ADMIN_EMAIL} e baixamos o bloco de notas "${downloadedTxt}".`
        );
      }
      setActiveView({ type: 'portal' });
    } catch (err) {
      setAuthError(mapTiAuthErrorMessage(err));
    } finally {
      setSigningIn(false);
      setIsLaunchingLogin(false);
    }
  };

  const handlePasswordReset = async () => {
    setSigningIn(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await sendTiAdminPasswordReset(loginEmail);
      setAuthNotice(
        `Enviamos um link de redefinição de senha para ${TI_ADMIN_EMAIL}.`
      );
    } catch (err) {
      setAuthError(mapTiAuthErrorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleCheckEmailVerification = async () => {
    if (!auth.currentUser) return;
    setCheckingVerification(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      const verified = Boolean(auth.currentUser.emailVerified);
      setEmailVerifiedFlag(verified);
      if (!verified) {
        setAuthError(
          `O e-mail ${TI_ADMIN_EMAIL} ainda não foi confirmado. Abra a caixa de entrada (ou spam) e clique no link enviado.`
        );
      }
    } catch (err) {
      setAuthError(mapTiAuthErrorMessage(err));
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setResendingVerification(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthNotice(`Novo link de confirmação enviado para ${TI_ADMIN_EMAIL}.`);
    } catch (err) {
      setAuthError(mapTiAuthErrorMessage(err));
    } finally {
      setResendingVerification(false);
    }
  };

  const handleSignInGoogle = async () => {
    setSigningIn(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await desktopAuthInitPromise;
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      setGmailAccessToken(credential?.accessToken ?? null);
      setActiveView({ type: 'portal' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível entrar.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Falha ao autenticar com o Google. Tente entrar com E-mail e Senha.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setGmailAccessToken(null);
    setEmailVerifiedFlag(false);
    setAuthError('');
    setAuthNotice('');
    await signOut(auth);
    setActiveView({ type: 'portal' });
  };

  const handleImportInitialData = async () => {
    if (!user) return;
    setIsSeeding(true);
    try {
      await importInitialSpreadsheetData(user.uid);
      setHasSeeded(true);
    } finally {
      setIsSeeding(false);
    }
  };

  const allModules = useMemo(
    () => [...MODULES_CONFIG, ...customModules],
    [customModules]
  );

  const planilhaRecords = useMemo(
    () => records.filter((r) => r.moduleId !== 'emprestimos_ti'),
    [records]
  );

  const activeLoansCount = useMemo(
    () =>
      records.filter(
        (r) => r.moduleId === 'emprestimos_ti' && r.status !== 'normal' && r.status !== 'desativado'
      ).length,
    [records]
  );

  const visibleModules = useMemo(
    () => getVisibleModules(allModules, planilhaRecords),
    [allModules, planilhaRecords]
  );

  const recordCountsByModule = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of planilhaRecords) {
      counts[r.moduleId] = (counts[r.moduleId] || 0) + 1;
    }
    return counts;
  }, [planilhaRecords]);

  const activeModuleDef = useMemo(() => {
    if (activeView.type === 'module') {
      return getModuleById(activeView.moduleId, allModules);
    }
    return null;
  }, [activeView, allModules]);

  const activeModuleRecords = useMemo(() => {
    if (activeView.type !== 'module') return [];
    if (activeView.moduleId === 'impressoras') {
      return records.filter(
        (r) => r.moduleId === 'impressoras' || r.moduleId === 'estoque_toners'
      );
    }
    return records.filter((r) => r.moduleId === activeView.moduleId);
  }, [records, activeView]);

  const modalModuleDef = useMemo(() => {
    if (
      editingRecord?.moduleId === TONER_STOCK_MODULE_DEF.id ||
      prefillDraft?.moduleId === TONER_STOCK_MODULE_DEF.id
    ) {
      return TONER_STOCK_MODULE_DEF;
    }
    if (activeModuleDef) return activeModuleDef;
    if (editingRecord) {
      return getModuleById(editingRecord.moduleId, allModules);
    }
    return null;
  }, [activeModuleDef, allModules, editingRecord, prefillDraft]);

  const importModalModuleDef = useMemo(() => {
    if (!activeModuleDef) return null;
    if (importTargetModuleId === TONER_STOCK_MODULE_DEF.id) {
      return TONER_STOCK_MODULE_DEF;
    }
    return activeModuleDef;
  }, [activeModuleDef, importTargetModuleId]);

  const isAdminEmail = isTiAdminEmail(user?.email);
  const isAdmin = Boolean(isAdminEmail && emailVerifiedFlag);

  // Automatic one-time live migration: seed Drives if missing, clean Logins & organize all modules
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid || loadingRecords || records.length === 0) return;
    if (migrationAttemptedUidRef.current === uid) return;

    const migKey = `mp_ti_mig_v4_organize_${uid}`;
    let alreadyDone = false;
    try {
      alreadyDone = window.localStorage.getItem(migKey) === 'done';
    } catch {
      alreadyDone = false;
    }

    const hasDrives = records.some((r) => r.moduleId === 'drives');
    if (alreadyDone && hasDrives) {
      migrationAttemptedUidRef.current = uid;
      return;
    }

    migrationAttemptedUidRef.current = uid;

    void (async () => {
      try {
        if (!hasDrives) {
          await seedDrivesIfMissing(uid);
        }
        const loginRows = records.filter((r) => r.moduleId === 'logins');
        if (loginRows.length > 0) {
          await deduplicateAndSortLogins(loginRows, isAdmin);
        }
        await organizeAllSupportedModules(records, isAdmin);
        try {
          window.localStorage.setItem(migKey, 'done');
        } catch {
          // Ignore storage restrictions
        }
      } catch (err) {
        console.error('Erro na organização automática:', err);
      }
    })();
  }, [authReady, user?.uid, loadingRecords, records, isAdmin]);

  const radioMigInFlightRef = useRef(false);

  // Automatic live migration: move any records from removed "Rádios" (radios_freq) into "Rádios Comunicadores"
  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid || loadingRecords || radioMigInFlightRef.current) return;

    const freqRecords = records.filter((r) => r.moduleId === 'radios_freq');
    if (freqRecords.length === 0) return;

    radioMigInFlightRef.current = true;
    const existingComMaxOrder = records
      .filter((r) => r.moduleId === 'radios_comunicadores')
      .reduce((max, r) => Math.max(max, r.sortOrder || 0), 0);

    const ops = freqRecords.map((rec, idx) => {
      const c1 = rec.c1.trim() || '-';
      const c4Raw = rec.c4.trim();
      const hasModelInC4 = Boolean(c4Raw) && !/^\d/.test(c4Raw);

      let c2 = rec.c2.trim();
      let c3 = rec.c3.trim();
      let c4 = c4Raw;

      if (hasModelInC4) {
        c2 = c4Raw;
        const freq = rec.c2.trim();
        const freqFmt = freq ? (/mhz/i.test(freq) ? freq : `${freq} MHz`) : '';
        const subtom = rec.c3.trim() ? `Subtom ${rec.c3.trim()}` : '';
        c3 = [freqFmt, subtom].filter(Boolean).join(' · ');
        c4 = '';
      }

      const c5 = rec.c5.trim();
      const unitHint = `${rec.c1} ${rec.c4} ${rec.c5} ${rec.c6} ${rec.notes}`;
      const c6 = /\b(lim|limoeiro|russas|mpr)\b/i.test(unitHint) ? 'LIM' : 'JAG';

      return {
        id: rec.id,
        patch: {
          moduleId: 'radios_comunicadores',
          c1,
          c2,
          c3,
          c4,
          c5,
          c6,
          sortOrder: existingComMaxOrder + idx + 1,
        },
      };
    });

    void batchUpdateRecordsPartial(ops)
      .catch((err) => {
        console.error('Erro ao migrar registros de Rádios para Rádios Comunicadores:', err);
      })
      .finally(() => {
        radioMigInFlightRef.current = false;
      });
  }, [authReady, user?.uid, loadingRecords, records]);

  const handleSaveRecord = async (input: TiRecordInput, recordId?: string) => {
    if (!user) return;
    if (recordId) {
      await updateRecord(recordId, input);
    } else {
      await createRecord(user.uid, input);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    if (!user) return;
    await deleteRecord(recordId);
  };

  const handleBatchImport = async (rows: Omit<TiRecordInput, 'moduleId'>[]) => {
    if (!user || activeView.type !== 'module') return;
    const targetId = importTargetModuleId || activeView.moduleId;
    await batchImportRecords(user.uid, targetId, rows);
  };

  const handleImportWorkbook = async (params: {
    newModules: TiCustomModuleInput[];
    records: TiRecordInput[];
  }) => {
    if (!user) return;
    if (params.newModules.length > 0) {
      await createCustomModulesBatch(user.uid, params.newModules);
    }
    if (params.records.length > 0) {
      await batchImportMultiModuleRecords(user.uid, params.records);
    }
  };

  const handleExportFullWorkbook = () => {
    exportFullWorkbookToXlsx([...allModules, TONER_STOCK_MODULE_DEF], records);
  };

  const handleCreatePlan = async (input: TiPlanInput): Promise<string> => {
    if (!user) return '';
    return createPlan(user.uid, input);
  };

  const handleUpdatePlan = async (planId: string, input: TiPlanInput) => {
    if (!user) return;
    await updatePlan(planId, input);
  };

  const handleDeletePlan = async (planId: string) => {
    if (!user) return;
    await deletePlan(planId);
  };

  const handleUpdateBackupConfig = (next: BackupScheduleConfig) => {
    setBackupConfig(next);
    saveBackupConfig(next);
  };

  // Automatic scheduled backup check every 60s (writes to C:\Backup Gestao Ti in .exe, or browser snapshot)
  useEffect(() => {
    if (!isAdmin || loadingRecords || records.length === 0 || !backupConfig.enabled) {
      return;
    }
    const runIfDue = async () => {
      if (autoBackupInFlightRef.current || !isBackupDue(backupConfig)) return;
      autoBackupInFlightRef.current = true;
      try {
        const payload = buildBackupPayload({
          records,
          customModules,
          plans,
          overtimeEntries,
        });
        const saved = await saveBackupNow(payload, backupConfig.keepLast, {
          alsoDownloadInBrowser: false,
        });
        const updated: BackupScheduleConfig = {
          ...backupConfig,
          lastBackupAt: payload.createdAt,
          lastBackupName: saved.filename,
        };
        setBackupConfig(updated);
        saveBackupConfig(updated);
      } catch (err) {
        console.error('Erro no backup automático agendado:', err);
      } finally {
        autoBackupInFlightRef.current = false;
      }
    };

    void runIfDue();
    const timer = window.setInterval(() => {
      void runIfDue();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [isAdmin, loadingRecords, records, customModules, plans, overtimeEntries, backupConfig]);

  const handleCreateLoan = async (input: TiRecordInput) => {
    if (!user) return;
    await createRecord(user.uid, input);
  };

  const handleUpdateLoan = async (id: string, input: Partial<TiRecordInput>) => {
    if (!user) return;
    await updateRecordPartial(id, input);
  };

  const handleRestoreBackup = async (
    payload: FullBackupPayload,
    mode: 'merge' | 'replace_planilha'
  ) => {
    if (!user) return;
    const incoming: TiRecordInput[] = payload.records.map((r, idx) => ({
      moduleId: r.moduleId as ModuleId,
      c1: r.c1,
      c2: r.c2,
      c3: r.c3,
      c4: r.c4,
      c5: r.c5,
      c6: r.c6,
      c7: r.c7,
      c8: r.c8,
      status: r.status,
      notes: r.notes,
      sortOrder: typeof r.sortOrder === 'number' ? r.sortOrder : idx,
    }));

    if (mode === 'replace_planilha') {
      const existingIds = records.map((r) => r.id);
      if (existingIds.length > 0) {
        await batchDeleteRecords(existingIds);
      }
      if (incoming.length > 0) {
        await batchImportMultiModuleRecords(user.uid, incoming);
      }
      return;
    }

    const keyOf = (r: { moduleId: string; c1: string; c2: string; c3: string; c4: string }) =>
      [r.moduleId, r.c1, r.c2, r.c3, r.c4]
        .map((v) => (v || '').trim().toLowerCase())
        .join('|');

    const existingKeys = new Set(records.map(keyOf));
    const toInsert = incoming.filter((r) => {
      const k = keyOf(r);
      if (existingKeys.has(k)) return false;
      existingKeys.add(k);
      return true;
    });

    if (toInsert.length > 0) {
      await batchImportMultiModuleRecords(user.uid, toInsert);
    }
  };



  const lockViewportToScreen =
    !user ||
    (isAdmin &&
      !loadingRecords &&
      (activeView.type === 'mvideo' || activeView.type === 'mscanner'));
  const lockPortalToScreen = isAdmin && !loadingRecords && activeView.type === 'portal';

  return (
    <div
      className={`min-h-dvh flex flex-col bg-[#EEF2F6] text-slate-900 dark:bg-[#090E1A] dark:text-slate-100 transition-colors ${
        lockViewportToScreen
          ? 'md:h-dvh md:overflow-hidden'
          : lockPortalToScreen
            ? 'lg:h-dvh lg:overflow-hidden'
            : ''
      }`}
    >
      {/* Top Bar shown only after login */}
      {user && (
        <header className="bg-[#FAFBFD] dark:bg-[#0D1424] border-b border-slate-200 dark:border-slate-800/90 sticky top-0 z-30">
          <div className="w-full max-w-[1840px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-6">
            <button
              type="button"
              onClick={() => setActiveView({ type: 'portal' })}
              className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Meri Pobo TI
            </button>

            <div className="flex items-center gap-2.5 shrink-0">
              {activeView.type !== 'portal' && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeView.type === 'module' || activeView.type === 'search') {
                      setActiveView({ type: 'planilha' });
                    } else {
                      setActiveView({ type: 'portal' });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 dark:text-amber-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-amber-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sair</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {updateAvailable && (
        <div className="bg-amber-400 text-slate-950 px-4 py-2 text-xs font-semibold flex flex-wrap items-center justify-center gap-3 z-40">
          <span>Nova atualização do sistema disponível.</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1 rounded-md bg-slate-950 text-amber-300 hover:bg-slate-800 cursor-pointer"
          >
            Atualizar agora
          </button>
        </div>
      )}

      {/* Main Content */}
      <main
        className={`flex-1 flex flex-col min-h-0 ${
          lockViewportToScreen
            ? 'md:overflow-hidden'
            : lockPortalToScreen
              ? 'lg:overflow-hidden'
              : ''
        }`}
      >
        {!authReady ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-12 bg-black text-slate-200">
            <MeriPoboLogo textTone="light" className="w-24 h-24" />
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <RefreshCw className="w-4 h-4 animate-spin text-sky-400" />
              <span>Abrindo o sistema...</span>
            </div>
          </div>
        ) : !user ? (
          /* Step 1: Clean Left-Aligned Dark Glass Login Panel over Black Glowing Hexagon Network */
          <div className="relative flex-1 min-h-0 flex items-center justify-center lg:justify-start lg:pl-[7%] xl:pl-[9%] px-4 py-4 sm:py-6 overflow-hidden bg-black">
            <HexNetworkLoginBackdrop boosted={isLaunchingLogin} />

            {/* Sleek Translucent Dark Glass Login Card positioned on the clean left area */}
            <div
              className={`relative z-10 w-full max-w-[400px] rounded-2xl bg-[#0a1220]/76 backdrop-blur-md border border-slate-700/70 shadow-[0_24px_72px_-20px_rgba(0,0,0,0.9),inset_0_0_24px_rgba(56,189,248,0.06)] p-5 sm:p-6 text-left transition-transform duration-300 ${
                isLaunchingLogin ? 'scale-[1.012]' : ''
              }`}
            >
              <div className="space-y-3 sm:space-y-3.5">
                {/* Official Logo + Title */}
                <div className="text-center space-y-1.5">
                  <MeriPoboLogo textTone="light" className="w-20 h-20 sm:w-24 sm:h-24" />
                  <div className="space-y-0.5">
                    <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                      Meri Pobo Agropecuária Ltda
                    </h1>
                    <p className="text-xs font-medium text-slate-300/90">
                      Administração de TI · Planilha &amp; Banco de Horas
                    </p>
                  </div>
                </div>

                {/* Mode Tabs: Entrar (TI) / Criar senha (1º acesso) */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950/70 border border-slate-700/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setAuthError('');
                      setAuthNotice('');
                    }}
                    className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                      authMode === 'login'
                        ? 'bg-blue-600 text-white shadow-[0_4px_14px_-4px_rgba(37,99,235,0.7)]'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                    }`}
                  >
                    Entrar (TI)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setAuthError('');
                      setAuthNotice('');
                    }}
                    className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      authMode === 'register'
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/70'
                    }`}
                  >
                    Criar senha (1º acesso)
                  </button>
                </div>

                {authError && (
                  <div className="text-xs font-semibold text-red-100 bg-red-950/75 border border-red-500/60 px-3 py-2 rounded-lg">
                    {authError}
                  </div>
                )}

                {authNotice && (
                  <div className="text-xs font-semibold text-emerald-100 bg-emerald-950/75 border border-emerald-500/60 px-3 py-2 rounded-lg">
                    {authNotice}
                  </div>
                )}

                <form onSubmit={(e) => void handleEmailAuthSubmit(e)} className="space-y-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-200">
                      E-mail da Equipe TI
                    </label>
                    <input
                      type="email"
                      required
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder={TI_ADMIN_EMAIL}
                      className="w-full px-3 py-2.5 text-sm bg-slate-950/65 border border-slate-700/80 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:bg-slate-950/90 focus:border-sky-400 focus:ring-2 focus:ring-sky-500/25 transition-colors"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-200">
                      {authMode === 'login' ? 'Senha' : 'Defina a Senha (mín. 6 dígitos)'}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={authMode === 'register' ? 6 : 1}
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="••••••"
                        className="w-full pl-3 pr-10 py-2.5 text-sm bg-slate-950/65 border border-slate-700/80 rounded-lg text-white placeholder:text-slate-500 focus:outline-none focus:bg-slate-950/90 focus:border-sky-400 focus:ring-2 focus:ring-sky-500/25 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                        aria-label={showPassword ? 'Ocultar senha' : 'Ver senha'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="relative pt-1">
                    {isLaunchingLogin && authMode === 'login' && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-lg animate-it-btn-ring"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={signingIn}
                      className={`group relative w-full overflow-hidden inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold rounded-lg transition-all cursor-pointer disabled:cursor-wait ${
                        authMode === 'login'
                          ? `text-white bg-gradient-to-r from-blue-600 via-sky-500 to-blue-600 hover:from-blue-500 hover:via-cyan-400 hover:to-blue-500 border border-sky-300/35 shadow-[0_8px_24px_-6px_rgba(14,165,233,0.65)] ${
                              isLaunchingLogin
                                ? 'animate-it-btn-launch'
                                : 'animate-it-btn-glow hover:scale-[1.01] active:scale-[0.98]'
                            }`
                          : 'text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60'
                      }`}
                    >
                      {authMode === 'login' && (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute inset-y-0 -left-16 w-16 bg-gradient-to-r from-transparent via-white/50 to-transparent ${
                            isLaunchingLogin ? 'animate-it-btn-fast-beam' : 'animate-it-btn-sheen'
                          }`}
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-2">
                        {isLaunchingLogin && authMode === 'login' ? (
                          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                        ) : (
                          <KeyRound className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          {isLaunchingLogin && authMode === 'login'
                            ? 'Acessando...'
                            : signingIn
                              ? 'Conectando...'
                              : authMode === 'login'
                                ? 'Entrar como Administração TI'
                                : 'Cadastrar e Baixar (.txt)'}
                        </span>
                      </span>
                    </button>
                  </div>
                </form>

                {authMode === 'login' && (
                  <div className="text-right leading-none">
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={() => void handlePasswordReset()}
                      className="text-xs font-semibold text-sky-400 hover:text-sky-200 underline underline-offset-2 cursor-pointer"
                    >
                      Esqueci a senha
                    </button>
                  </div>
                )}

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-slate-700/80" />
                  <span className="shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    ou
                  </span>
                  <div className="flex-grow border-t border-slate-700/80" />
                </div>

                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void handleSignInGoogle()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-100 bg-slate-900/75 hover:bg-slate-800/90 border border-slate-700/80 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="truncate">Entrar com Google ({TI_ADMIN_EMAIL})</span>
                </button>

                <p className="text-center text-[11px] font-medium text-slate-400">
                  Sistema Criado por James
                </p>
              </div>
            </div>
          </div>
        ) : isAdminEmail && !emailVerifiedFlag ? (
          <div className="flex-1 flex items-center justify-center px-4 py-12">
            <div className="max-w-md w-full text-center space-y-6">
              <MeriPoboLogo className="w-36 h-36" />

              <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 space-y-4 shadow-xl dark:shadow-2xl">
                <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-300 mx-auto">
                  <MailCheck className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                    Confirme o e-mail da equipe de TI
                  </h1>
                  <p className="text-xs text-slate-600 dark:text-slate-400 font-mono">
                    {user.email}
                  </p>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Abra a caixa de entrada de <strong>{TI_ADMIN_EMAIL}</strong> e clique no link de confirmação enviado pelo sistema. Isso é feito apenas uma vez para liberar a sincronização em tempo real nos 3 computadores.
                </p>

                {authError && (
                  <div className="text-xs font-medium bg-red-50 border-red-300 text-red-900 dark:text-red-200 dark:bg-red-950/60 dark:border-red-800 border px-3 py-2 rounded-lg">
                    {authError}
                  </div>
                )}

                {authNotice && (
                  <div className="text-xs font-medium bg-emerald-50 border-emerald-300 text-emerald-900 dark:text-emerald-200 dark:bg-emerald-950/60 dark:border-emerald-700 border px-3 py-2 rounded-lg">
                    {authNotice}
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={checkingVerification}
                    onClick={() => void handleCheckEmailVerification()}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${checkingVerification ? 'animate-spin' : ''}`} />
                    <span>
                      {checkingVerification ? 'Verificando...' : 'Já confirmei o e-mail — Entrar'}
                    </span>
                  </button>

                  {lastTiCredentialsTxt && (
                    <button
                      type="button"
                      onClick={() => downloadCredentialsTxtFile(lastTiCredentialsTxt)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 dark:text-emerald-200 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 dark:border-emerald-700 rounded-lg transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Baixar Bloco de Notas (.txt)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={resendingVerification}
                    onClick={() => void handleResendVerification()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>
                      {resendingVerification ? 'Reenviando...' : 'Reenviar link de confirmação'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sair</span>
                  </button>
                </div>
              </div>

              <p className="text-center text-xs text-slate-500">
                Sistema Criado por James
              </p>
            </div>
          </div>
        ) : !isAdmin ? (
          <div className="flex-1 flex items-center justify-center px-4 py-12">
            <div className="max-w-md w-full text-center space-y-6">
              <MeriPoboLogo className="w-36 h-36" />

              <div className="bg-[#F9FAFC] dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 space-y-4 shadow-xl dark:shadow-2xl">
                <div className="space-y-1.5">
                  <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                    Portal Exclusivo da Administração de TI
                  </h1>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Conectado como {user.email}
                  </p>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Este painel é restrito à conta oficial da equipe de TI (<strong>{TI_ADMIN_EMAIL}</strong>). Entre com esse e-mail para acessar Planilha e Banco de Horas sincronizados.
                </p>

                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-900 bg-slate-200 hover:bg-slate-300 border border-slate-300 dark:text-white dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sair e entrar com {TI_ADMIN_EMAIL}</span>
                </button>
              </div>

              <p className="text-center text-xs text-slate-500">
                Sistema Criado por James
              </p>
            </div>
          </div>
        ) : loadingRecords ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-12">
            <MeriPoboLogo className="w-24 h-24" />
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <RefreshCw className="w-4 h-4 animate-spin text-blue-600 dark:text-sky-400" />
              <span>Carregando dados...</span>
            </div>
          </div>
        ) : activeView.type === 'portal' ? (
          /* Step 2: TI Admin Portal (Planilha + Banco de horas + Manutenções + MVideo Security + MScanner IP + Central de Controle TI) */
          <DepartmentPortalView
            records={planilhaRecords}
            overtimeEntries={overtimeEntries}
            plansCount={plans.filter((p) => p.status !== 'arquivado').length}
            activeLoansCount={activeLoansCount}
            modulesCount={visibleModules.length}
            themeMode={themeMode}
            onChangeTheme={setThemeMode}
            onEnterPlanilha={() => setActiveView({ type: 'planilha' })}
            onEnterOvertime={() => setActiveView({ type: 'overtime' })}
            onEnterPlans={() => setActiveView({ type: 'plans' })}
            onEnterMVideo={() => setActiveView({ type: 'mvideo' })}
            onEnterMScanner={() => setActiveView({ type: 'mscanner' })}
            onEnterTools={() => setActiveView({ type: 'tools' })}
            onEnterGate={() => setActiveView({ type: 'gate' })}
            onEnterExePackager={
              studioRuntime ? () => setActiveView({ type: 'exe' }) : undefined
            }
          />
        ) : activeView.type === 'planilha' ? (
          /* Department 1: Planilha (Built-in + Dynamic Modules) */
          <MenuPrincipalView
            records={planilhaRecords}
            customModules={customModules}
            onSelectModule={(moduleId) => {
              setModuleInitialSubTab('');
              setActiveView({ type: 'module', moduleId });
            }}
            onBackToPortal={() => setActiveView({ type: 'portal' })}
            onOpenSearch={() => setActiveView({ type: 'search' })}
            onOpenWorkbookImport={() => setWorkbookImportOpen(true)}
            onExportFullWorkbook={handleExportFullWorkbook}
            hasSeeded={hasSeeded || planilhaRecords.length > 0}
            isSeeding={isSeeding}
            onImportInitialData={() => void handleImportInitialData()}
          />
        ) : activeView.type === 'overtime' ? (
          /* Department 2: Banco de horas/extras */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Carregando Banco de horas/extras...</span>
              </div>
            }
          >
            <OvertimeBankView
              entries={overtimeEntries}
              records={records}
              userUid={user?.uid ?? ''}
              userEmail={user?.email ?? ''}
            />
          </Suspense>
        ) : activeView.type === 'plans' ? (
          /* Department 3: Manutenções e Reparos */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
                <span>Carregando Manutenções e Reparos...</span>
              </div>
            }
          >
            <PlansSolutionsView
              plans={plans}
              onBackToPlanilha={() => setActiveView({ type: 'portal' })}
              onCreatePlan={handleCreatePlan}
              onUpdatePlan={handleUpdatePlan}
              onDeletePlan={handleDeletePlan}
              isAdmin={isAdmin}
              userEmail={user?.email ?? ''}
            />
          </Suspense>
        ) : activeView.type === 'mvideo' ? (
          /* Department 4: MVideo Security (integrado dentro do gestor) */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 bg-[#2c3035] text-xs font-medium text-white/80">
                <RefreshCw className="w-4 h-4 animate-spin text-amber-400" />
                <span>Carregando MVideo Security...</span>
              </div>
            }
          >
            <MVideoSecurityView />
          </Suspense>
        ) : activeView.type === 'mscanner' ? (
          /* Department 5: MScanner IP (integrado dentro do gestor) */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 bg-[#0b1120] text-xs font-medium text-slate-300">
                <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                <span>Carregando MScanner IP...</span>
              </div>
            }
          >
            <MScannerView />
          </Suspense>
        ) : activeView.type === 'tools' ? (
          /* Department 6: Central de Controle TI (Backup + Empréstimos + Duplicidades) */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-teal-500" />
                <span>Carregando Central de Controle TI...</span>
              </div>
            }
          >
            <TiToolsHubView
              records={records}
              allModules={[...allModules, TONER_STOCK_MODULE_DEF]}
              customModules={customModules}
              plans={plans}
              overtimeEntries={overtimeEntries}
              backupConfig={backupConfig}
              onUpdateBackupConfig={handleUpdateBackupConfig}
              onRestoreBackup={handleRestoreBackup}
              onCreateLoan={handleCreateLoan}
              onUpdateLoan={handleUpdateLoan}
              onDeleteRecord={handleDeleteRecord}
              onOpenModule={(moduleId) => {
                if (moduleId === TONER_STOCK_MODULE_DEF.id) {
                  setModuleInitialSubTab('TONERS');
                  setActiveView({ type: 'module', moduleId: 'impressoras' });
                } else {
                  setModuleInitialSubTab('');
                  setActiveView({ type: 'module', moduleId });
                }
              }}
              onEditRecord={(rec) => {
                setEditingRecord(rec);
                setPrefillDraft(null);
                setRecordModalOpen(true);
              }}
            />
          </Suspense>
        ) : activeView.type === 'gate' ? (
          /* Department 7: Controle de Portão (Câmera Intelbras + Abrir / Parar / Fechar) */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
                <span>Carregando Controle de Portão...</span>
              </div>
            }
          >
            <GateControlView records={records} />
          </Suspense>
        ) : activeView.type === 'exe' && studioRuntime ? (
          /* Gerador de Instalador Windows .EXE (Somente AI Studio) */
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <RefreshCw className="w-4 h-4 animate-spin text-sky-500" />
                <span>Carregando Gerador .EXE...</span>
              </div>
            }
          >
            <ExePackagerView />
          </Suspense>
        ) : activeView.type === 'search' ? (
          <GlobalSearchView
            records={planilhaRecords}
            allModules={[...allModules, TONER_STOCK_MODULE_DEF]}
            onBackToMenu={() => setActiveView({ type: 'planilha' })}
            onOpenModule={(moduleId) => {
              if (moduleId === TONER_STOCK_MODULE_DEF.id) {
                setModuleInitialSubTab('TONERS');
                setActiveView({ type: 'module', moduleId: 'impressoras' });
              } else {
                setModuleInitialSubTab('');
                setActiveView({ type: 'module', moduleId });
              }
            }}
          />
        ) : (
          activeModuleDef && (
            <ModuleDetailView
              moduleDef={activeModuleDef}
              records={activeModuleRecords}
              onBackToMenu={() => setActiveView({ type: 'planilha' })}
              onAddRecord={(draft) => {
                setEditingRecord(null);
                setPrefillDraft(draft || null);
                setRecordModalOpen(true);
              }}
              onEditRecord={(rec) => {
                setEditingRecord(rec);
                setPrefillDraft(null);
                setRecordModalOpen(true);
              }}
              onDeleteRecord={handleDeleteRecord}
              onReorderRecords={reorderRecordsBatch}
              onQuickPatchRecord={updateRecordPartial}
              onBatchPatchRecords={batchUpdateRecordsPartial}
              onOpenImport={(targetId) => {
                setImportTargetModuleId(targetId || null);
                setImportModalOpen(true);
              }}
              initialSubTab={moduleInitialSubTab}
              isAdmin={isAdmin}
            />
          )
        )}
      </main>

      {/* Modals */}
      {modalModuleDef && (
        <RecordModal
          isOpen={recordModalOpen}
          moduleDef={modalModuleDef}
          editingRecord={editingRecord}
          prefillDraft={prefillDraft}
          nextSortOrder={activeModuleRecords.length + 1}
          onClose={() => {
            setRecordModalOpen(false);
            setEditingRecord(null);
            setPrefillDraft(null);
          }}
          onSave={handleSaveRecord}
        />
      )}
      {importModalModuleDef && (
        <ImportModal
          isOpen={importModalOpen}
          moduleDef={importModalModuleDef}
          startSortOrder={activeModuleRecords.length + 1}
          onClose={() => {
            setImportModalOpen(false);
            setImportTargetModuleId(null);
          }}
          onImportRows={handleBatchImport}
          onOpenFullWorkbookImport={() => setWorkbookImportOpen(true)}
        />
      )}

      <WorkbookImportModal
        isOpen={workbookImportOpen}
        allModules={[...allModules, TONER_STOCK_MODULE_DEF]}
        existingRecordCounts={recordCountsByModule}
        onClose={() => setWorkbookImportOpen(false)}
        onImportWorkbook={handleImportWorkbook}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalContent />
    </ErrorBoundary>
  );
}
