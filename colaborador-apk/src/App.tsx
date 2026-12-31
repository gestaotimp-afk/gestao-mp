import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  LifeBuoy,
  LogIn,
  LogOut,
  MessageCircle,
  Plus,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react';
import {
  auth,
  mapAuthErrorMessage,
  registerCollaboratorWithLogin,
  signInCollaboratorWithLogin,
} from './firebase';
import {
  ensureUserProfile,
  getTicketDisplayCode,
  loadLocalCollaboratorProfile,
  saveCollaboratorProfile,
  subscribeMyTickets,
  type CollaboratorProfile,
  type TicketStatus,
  type TicketUrgency,
  type TiTicket,
} from './services/ticketsClientService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MeriPoboLogo } from './components/MeriPoboLogo';
import { OpenTicketModal } from './components/OpenTicketModal';
import { TicketDetailSheet } from './components/TicketDetailSheet';

type AuthMode = 'login' | 'register';

const STATUS_LABELS: Record<TicketStatus, string> = {
  aberto: 'Em Andamento',
  em_atendimento: 'Em Andamento',
  aguardando_usuario: 'Aguardando Outros Setores',
  resolvido: 'Finalizado',
  cancelado: 'Cancelado',
};

const STATUS_TEXT_CLASS: Record<TicketStatus, string> = {
  aberto: 'text-sky-300',
  em_atendimento: 'text-sky-300',
  aguardando_usuario: 'text-orange-300',
  resolvido: 'text-emerald-400',
  cancelado: 'text-slate-500',
};

const URGENCY_LABELS: Record<TicketUrgency, string> = {
  baixa: 'Baixa',
  media: 'Média',
  alta: 'Alta',
  critica: 'Crítica',
};

const URGENCY_DOT_CLASS: Record<TicketUrgency, string> = {
  baixa: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]',
  media: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.65)]',
  alta: 'bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.7)]',
  critica: 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)]',
};

const URGENCY_BORDER_CLASS: Record<TicketUrgency, string> = {
  baixa: 'border-l-4 border-l-emerald-400',
  media: 'border-l-4 border-l-amber-400',
  alta: 'border-l-4 border-l-orange-500',
  critica: 'border-l-4 border-l-rose-500',
};

function formatDate(ts?: { toDate?: () => Date } | null): string {
  if (!ts?.toDate) return 'Agora';
  try {
    return ts.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function CollaboratorPortal() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [authLogin, setAuthLogin] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [regFullName, setRegFullName] = useState('');
  const [regUnit, setRegUnit] = useState<'JAG' | 'LIM'>('JAG');
  const [regSector, setRegSector] = useState('');
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [authError, setAuthError] = useState('');
  const [showEntryEffects, setShowEntryEffects] = useState(true);

  const [tickets, setTickets] = useState<TiTicket[]>([]);
  const [showOlderTickets, setShowOlderTickets] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [openModal, setOpenModal] = useState(false);

  const [profile, setProfile] = useState<CollaboratorProfile>({
    fullName: 'Colaborador',
    defaultUnit: 'JAG',
    defaultSector: '',
    contactPhone: '',
  });
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (!user) {
      setShowEntryEffects(true);
      const timer = window.setTimeout(() => {
        setShowEntryEffects(false);
      }, 3000);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [user]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setProfile(loadLocalCollaboratorProfile(nextUser));
        void ensureUserProfile(nextUser);
      } else {
        setTickets([]);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const uid = user?.uid;
    if (!authReady || !uid) return;

    const unsub = subscribeMyTickets(
      uid,
      (items) => setTickets(items),
      () => {
        // Error surfaced cleanly via ErrorBoundary if critical
      }
    );
    return unsub;
  }, [authReady, user?.uid]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let handle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (selectedTicketId) {
        setSelectedTicketId(null);
      } else if (openModal) {
        setOpenModal(false);
      } else if (profileModalOpen) {
        setProfileModalOpen(false);
      } else if (canGoBack) {
        window.history.back();
      } else {
        void CapacitorApp.exitApp();
      }
    }).then((h) => {
      handle = h;
    });
    return () => {
      if (handle) {
        void handle.remove();
      }
    };
  }, [selectedTicketId, openModal, profileModalOpen]);


  const visibleTickets = useMemo(
    () => tickets.filter((t) => t.status !== 'cancelado'),
    [tickets]
  );

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittingAuth(true);
    setAuthError('');

    try {
      if (authMode === 'login') {
        await signInCollaboratorWithLogin(authLogin, authPassword);
      } else {
        if (!regFullName.trim()) {
          setAuthError('Informe seu nome completo para o cadastro.');
          setSubmittingAuth(false);
          return;
        }
        const cred = await registerCollaboratorWithLogin(
          authLogin,
          authPassword,
          regFullName
        );
        const saved = await saveCollaboratorProfile(cred.user, {
          fullName: regFullName.trim(),
          defaultUnit: regUnit,
          defaultSector: regSector.trim(),
          contactPhone: '',
        });
        setProfile(saved);
      }
    } catch (err) {
      setAuthError(mapAuthErrorMessage(err));
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingProfile(true);
    try {
      const saved = await saveCollaboratorProfile(user, profile);
      setProfile(saved);
      setProfileModalOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#090E1A]">
        <div className="w-36 h-36 rounded-full bg-[#111827] animate-pulse" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="relative min-h-screen flex flex-col justify-center px-4 py-8 overflow-x-hidden bg-[#090E1A]">
        {/* Atmospheric radial glow + subtle scanner dot grid (igual ao portal TI) */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden z-0"
        >
          <div className="absolute top-10 left-1/2 -translate-x-1/2 w-[540px] h-[280px] rounded-full bg-[radial-gradient(ellipse_at_center,rgba(14,165,233,0.20)_0%,rgba(16,185,129,0.10)_45%,transparent_75%)] blur-2xl animate-portal-glow" />
          <div className="absolute inset-0 bg-[radial-gradient(rgba(56,189,248,0.22)_1px,transparent_1px)] bg-[length:28px_28px] animate-portal-scanner-grid" />
        </div>

        {/* Full-screen Top-to-Bottom Scanner Beam */}
        {showEntryEffects && (
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 overflow-hidden z-20"
          >
            <div className="absolute top-0 left-0 right-0 h-28 bg-gradient-to-b from-transparent via-sky-500/15 to-cyan-300/35 border-b-2 border-cyan-300 shadow-[0_6px_32px_3px_rgba(56,189,248,0.65)] animate-portal-scanner-beam" />
          </div>
        )}

        <div className="relative z-10 max-w-md w-full mx-auto flex flex-col items-center space-y-5">
          {/* Official Meri Pobo Logo with gentle scanner zoom + diagonal metallic sheen */}
          <div className="relative animate-portal-logo-scanner">
            <MeriPoboLogo className="w-36 h-36 sm:w-40 sm:h-40" />

            {showEntryEffects && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-4 rounded-full overflow-hidden"
              >
                <div className="absolute -inset-y-6 left-0 w-14 bg-gradient-to-r from-transparent via-white/45 to-transparent blur-[2px] animate-portal-emblem-sheen" />
              </div>
            )}
          </div>

          <div className="text-center space-y-1 animate-portal-title">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
              Suporte TI — Colaborador
            </h1>
            <p className="text-xs text-slate-400">
              Jaguaruana (JAG) · Limoeiro do Norte (LIM)
            </p>
          </div>

          {/* Simple Login / Sign-up Card with glowing rim pulse */}
          <div className="relative w-full animate-portal-card-1 bg-[#111827]/95 border border-slate-800 rounded-2xl p-5 sm:p-6 shadow-2xl overflow-hidden space-y-4">
            {showEntryEffects && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-sky-400/75 shadow-[inset_0_0_24px_rgba(56,189,248,0.22)] animate-portal-card-rim"
              />
            )}

            {/* Segmented Mode Switch: Entrar / Criar Conta */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#090E1A] border border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError('');
                }}
                className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  authMode === 'login'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Entrar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError('');
                }}
                className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  authMode === 'register'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Criar Conta</span>
              </button>
            </div>

            {authError && (
              <div className="text-xs font-medium text-red-200 bg-red-950/60 border border-red-800 px-3 py-2.5 rounded-xl">
                {authError}
              </div>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3.5">
              {authMode === 'register' && (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-300">
                      Seu Nome Completo *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={regFullName}
                      onChange={(e) => setRegFullName(e.target.value)}
                      placeholder="Ex: João Silva"
                      className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-300">
                        Unidade *
                      </label>
                      <select
                        value={regUnit}
                        onChange={(e) =>
                          setRegUnit(e.target.value === 'LIM' ? 'LIM' : 'JAG')
                        }
                        className="w-full min-h-[44px] px-2.5 py-2 text-xs sm:text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-sky-400"
                      >
                        <option value="JAG">Jaguaruana</option>
                        <option value="LIM">Limoeiro</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-300">
                        Setor / Local
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={regSector}
                        onChange={(e) => setRegSector(e.target.value)}
                        placeholder="Ex: Indústria"
                        className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {authMode === 'login' ? 'Login ou E-mail *' : 'Crie um Login *'}
                </label>
                <input
                  type="text"
                  required
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={authLogin}
                  onChange={(e) => setAuthLogin(e.target.value)}
                  placeholder="Ex: joao.silva"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {authMode === 'login' ? 'Senha *' : 'Crie uma Senha (mín. 6 dígitos) *'}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={authMode === 'register' ? 6 : 1}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••"
                    className="w-full min-h-[44px] pl-3 pr-11 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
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

              <button
                type="submit"
                disabled={submittingAuth}
                className={`w-full min-h-[48px] px-5 py-3 text-sm font-bold text-slate-950 rounded-xl inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer ${
                  authMode === 'login'
                    ? 'bg-sky-400 hover:bg-sky-300'
                    : 'bg-amber-400 hover:bg-amber-300'
                }`}
              >
                <KeyRound className="w-4 h-4" />
                <span>
                  {submittingAuth
                    ? 'Conectando...'
                    : authMode === 'login'
                      ? 'Entrar no Suporte TI'
                      : 'Criar Conta e Entrar'}
                </span>
              </button>
            </form>
          </div>

          <p className="text-center text-xs text-slate-500 animate-portal-footer">
            Sistema Criado por James
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#090E1A] text-slate-100 pb-24 sm:pb-8">
      {/* Compact 3-zone Top App Bar */}
      <header className="sticky top-0 z-30 bg-[#0D1424]/95 backdrop-blur-md border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          <span className="text-sm sm:text-base font-extrabold tracking-tight text-white whitespace-nowrap shrink-0">
            Meri Pobo Suporte TI
          </span>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-200 bg-[#162032] hover:bg-[#1E293B] border border-slate-700 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCog className="w-3.5 h-3.5 text-amber-300" />
              <span>Cadastro</span>
            </button>

            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-300 bg-[#162032] hover:bg-[#1E293B] border border-slate-700 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sair</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 py-6 space-y-5 flex-1">
        {/* Welcome & Desktop CTA */}
        <section className="bg-[#111827] border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-bold text-white">
              Olá, {profile.fullName}
            </h1>
            <p className="text-xs text-slate-400">
              {profile.defaultUnit === 'LIM'
                ? 'Fazenda de Limoeiro'
                : 'Fazenda de Jaguaruana'}
              {profile.defaultSector ? ` · ${profile.defaultSector}` : ' · Toque em Cadastro para definir seu setor'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOpenModal(true)}
            className="hidden sm:inline-flex min-h-[44px] items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Abrir Ticket para Suporte TI</span>
          </button>
        </section>

        {/* Live Attendance List (1 active/latest card + collapsible previous list) */}
        {visibleTickets.length === 0 ? (
          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-8 text-center space-y-2.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 mx-auto">
              <LifeBuoy className="w-5 h-5" />
            </div>
            <h2 className="text-sm font-bold text-white">
              Nenhum atendimento aberto ainda
            </h2>
            <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
              Após abrir um chamado abaixo, ele aparecerá aqui com a situação do atendimento informada em tempo real pelo ADM de TI.
            </p>
          </section>
        ) : (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Atendimento Atual
              </h2>
              <div className="flex items-center gap-2.5 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>Baixa</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>Média</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-orange-500" />
                  <span>Alta</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  <span>Crítica</span>
                </span>
              </div>
            </div>

            {(() => {
              const latest = visibleTickets[0];
              const older = visibleTickets.slice(1);
              return (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setSelectedTicketId(latest.id)}
                    className={`w-full text-left bg-[#111827] hover:bg-[#162032] border border-slate-800 hover:border-slate-700 ${URGENCY_BORDER_CLASS[latest.urgency]} rounded-2xl p-4 sm:p-5 space-y-3 transition-colors cursor-pointer`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${URGENCY_DOT_CLASS[latest.urgency]}`}
                          title={`Urgência ${URGENCY_LABELS[latest.urgency]}`}
                          aria-label={`Urgência ${URGENCY_LABELS[latest.urgency]}`}
                        />
                        <span className="font-bold tabular-nums text-amber-300">
                          {getTicketDisplayCode(latest)}
                        </span>
                        <span aria-hidden="true" className="text-slate-600">·</span>
                        <span className={`font-semibold ${STATUS_TEXT_CLASS[latest.status]}`}>
                          {STATUS_LABELS[latest.status]}
                        </span>
                      </div>
                      <span className="text-slate-500 tabular-nums">
                        {formatDate(latest.createdAt)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-white break-words">
                        {latest.title}
                      </h3>
                      <p className="text-xs text-slate-400">
                        {latest.unit === 'LIM'
                          ? 'Fazenda de Limoeiro'
                          : latest.unit === 'JAG'
                            ? 'Fazenda de Jaguaruana'
                            : 'Jaguaruana e Limoeiro'}{' '}
                        — {latest.sector}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-slate-800 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                          {latest.resolution ? (
                            <MessageCircle className="w-3.5 h-3.5 text-sky-400" />
                          ) : (
                            <Info className="w-3.5 h-3.5 text-amber-300" />
                          )}
                          <span>
                            Situação do Atendimento
                            {latest.assignedTo ? ` · TI: ${latest.assignedTo}` : ''}
                          </span>
                        </span>
                        <span className="font-semibold text-amber-300">Abrir</span>
                      </div>

                      <p className="text-slate-200 line-clamp-2 leading-relaxed">
                        {latest.resolution
                          ? latest.resolution
                          : 'Chamado recebido pelo painel da TI. Aguardando mensagem de atualização do ADM.'}
                      </p>
                    </div>
                  </button>

                  {older.length > 0 && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowOlderTickets((prev) => !prev)}
                        className="w-full min-h-[42px] px-4 py-2 text-xs font-semibold text-slate-300 bg-[#111827] hover:bg-[#162032] border border-slate-800 rounded-xl flex items-center justify-between cursor-pointer"
                      >
                        <span>Atendimentos anteriores ({older.length})</span>
                        {showOlderTickets ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </button>

                      {showOlderTickets && (
                        <div className="space-y-1.5">
                          {older.map((ticket) => (
                            <button
                              key={ticket.id}
                              type="button"
                              onClick={() => setSelectedTicketId(ticket.id)}
                              className="w-full text-left bg-[#111827] hover:bg-[#162032] border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs cursor-pointer"
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${URGENCY_DOT_CLASS[ticket.urgency]}`}
                                  title={`Urgência ${URGENCY_LABELS[ticket.urgency]}`}
                                  aria-label={`Urgência ${URGENCY_LABELS[ticket.urgency]}`}
                                />
                                <span className="font-bold tabular-nums text-amber-300 shrink-0">
                                  {getTicketDisplayCode(ticket)}
                                </span>
                                <span className="text-white font-semibold truncate">
                                  {ticket.title}
                                </span>
                              </div>
                              <span className={`font-semibold shrink-0 ${STATUS_TEXT_CLASS[ticket.status]}`}>
                                {STATUS_LABELS[ticket.status]}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </section>
        )}
      </main>

      <footer className="text-center text-xs text-slate-500 px-4 pb-6">
        Sistema Criado por James
      </footer>

      {/* Sticky Thumb-Zone Primary CTA on Mobile */}
      <div className="sm:hidden fixed bottom-0 left-0 right-0 z-30 p-3 bg-gradient-to-t from-[#090E1A] via-[#090E1A]/95 to-transparent">
        <button
          type="button"
          onClick={() => setOpenModal(true)}
          className="w-full min-h-[48px] px-5 py-3 text-sm font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-xl shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Abrir Ticket para Suporte TI</span>
        </button>
      </div>

      <OpenTicketModal
        isOpen={openModal}
        uid={user.uid}
        profile={profile}
        onClose={() => setOpenModal(false)}
      />

      <TicketDetailSheet
        ticket={selectedTicket}
        collaboratorName={profile.fullName}
        onClose={() => setSelectedTicketId(null)}
      />

      {/* Initial Profile Registration Modal */}
      {profileModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setProfileModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-[#111827] border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-white">
                Cadastro Inicial do Colaborador
              </h2>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProfile(e)} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Nome Completo *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={profile.fullName}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, fullName: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Unidade Padrão *
                </label>
                <select
                  value={profile.defaultUnit}
                  onChange={(e) =>
                    setProfile((p) => ({
                      ...p,
                      defaultUnit: e.target.value === 'LIM' ? 'LIM' : 'JAG',
                    }))
                  }
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="JAG">Fazenda de Jaguaruana</option>
                  <option value="LIM">Fazenda de Limoeiro</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Setor / Local Padrão
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={profile.defaultSector}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, defaultSector: e.target.value }))
                  }
                  placeholder="Ex: Indústria, Escritório, Balança..."
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-300">
                  Ramal ou WhatsApp de Contato
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={profile.contactPhone}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, contactPhone: e.target.value }))
                  }
                  placeholder="Opcional"
                  className="w-full min-h-[44px] px-3 py-2 text-sm bg-[#090E1A] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-xl cursor-pointer"
              >
                {savingProfile ? 'Salvando...' : 'Salvar Cadastro'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CollaboratorPortal />
    </ErrorBoundary>
  );
}
