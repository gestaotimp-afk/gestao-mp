import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  auth,
  getGmailAccessToken,
  getGmailAuthorizedEmail,
  requestGmailAuthorization,
  setGmailAccessToken,
  TI_ADMIN_EMAIL,
} from '../firebase';
import {
  clearLocalSmtpConfig,
  fetchSmtpEmailConfig,
  parseRecipientEmails,
  saveLocalSmtpConfig,
  sendMonthlyPdfsViaGmail,
  sendMonthlyPdfsViaServerSmtp,
  type SmtpEmailConfig,
} from '../services/gmailService';
import {
  fetchPlanAttachments,
  uploadPlanAttachment,
  type PlanCategory,
  type PlanPriority,
  type PlanStatus,
  type PlanUnit,
  type TiPlan,
  type TiPlanAttachment,
  type TiPlanInput,
} from '../services/tiPlansService';
import {
  downloadPdfBlob,
  encodeTargetDateRange,
  extractPlanMonthRef,
  formatMonthRefLabel,
  formatTargetDateDisplay,
  generateDoneReportPdf,
  generateScheduledReportPdf,
  getCurrentMonthRef,
  getMonthlyReportDatasets,
  parseTargetDateRange,
  preparePlanAttachmentsForPdf,
} from '../utils/plansPdfGenerator';
import { PlanMediaModal } from './PlanMediaModal';

interface PlansSolutionsViewProps {
  plans: TiPlan[];
  onBackToPlanilha: () => void;
  onCreatePlan: (input: TiPlanInput) => Promise<string | void>;
  onUpdatePlan: (planId: string, input: TiPlanInput) => Promise<void>;
  onDeletePlan: (planId: string) => Promise<void>;
  isAdmin: boolean;
  userEmail: string;
}

type PlansSubTab = 'geral' | 'mensal' | 'email';

const CATEGORY_LABELS: Record<PlanCategory, string> = {
  planejamento: 'Planejamento',
  planejamento_mensal: 'Programação Mensal',
  solucao: 'Solução Técnica',
  melhoria: 'Melhoria',
  manutencao: 'Manutenção',
};

const STATUS_LABELS: Record<PlanStatus, string> = {
  pendente: 'Pendente',
  em_andamento: 'Em Andamento',
  concluido: 'Finalizado',
  arquivado: 'Arquivado',
};

const PRIORITY_LABELS: Record<PlanPriority, string> = {
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

const UNIT_LABELS: Record<PlanUnit, string> = {
  JAG: 'FAZENDA MP JAGUARUANA',
  LIM: 'FAZENDA MP LIMOEIRO',
  AMBAS: 'FAZENDA MP JAGUARUANA & LIMOEIRO',
};

const EMAIL_PREFS_STORAGE_KEY = 'mp_ti_report_recipients_v1';
const EMAIL_HISTORY_STORAGE_KEY = 'mp_ti_report_recipients_history_v1';
const MAX_SAVED_RECIPIENTS = 30;

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

function readInitialRecipientHistory(seedInput: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const pushEmail = (raw: string) => {
    const clean = raw.trim();
    const key = normalizeEmailKey(clean);
    if (!clean || !key || seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };

  try {
    const raw = window.localStorage.getItem(EMAIL_HISTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const { valid } = parseRecipientEmails(
          parsed.filter((item): item is string => typeof item === 'string').join(', ')
        );
        for (const email of valid) pushEmail(email);
      }
    }
  } catch {
    // Ignore storage read errors
  }

  if (seedInput.trim()) {
    const { valid } = parseRecipientEmails(seedInput);
    for (const email of valid) pushEmail(email);
  }

  return result.slice(0, MAX_SAVED_RECIPIENTS);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mimeType: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, mimeType: match[1].toLowerCase() };
  } catch {
    return null;
  }
}

export function PlansSolutionsView({
  plans,
  onCreatePlan,
  onUpdatePlan,
  onDeletePlan,
  isAdmin,
  userEmail,
}: PlansSolutionsViewProps) {
  const [activeTab, setActiveTab] = useState<PlansSubTab>('geral');

  // General tab filters
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | PlanCategory>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PlanStatus>('ALL');
  const [unitFilter, setUnitFilter] = useState<'ALL' | PlanUnit>('ALL');

  // Quick status update & Finalize modal
  const [updatingPlanId, setUpdatingPlanId] = useState<string | null>(null);
  const [quickActionError, setQuickActionError] = useState('');
  const [concludeModalPlan, setConcludeModalPlan] = useState<TiPlan | null>(null);
  const [concludeDetails, setConcludeDetails] = useState('');
  const [concludeError, setConcludeError] = useState('');
  const [concludingSaving, setConcludingSaving] = useState(false);

  // Modal Add/Edit
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<TiPlan | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PlanCategory>('manutencao');
  const [unit, setUnit] = useState<PlanUnit>('AMBAS');
  const [priority, setPriority] = useState<PlanPriority>('media');
  const [status, setStatus] = useState<PlanStatus>('pendente');
  const [responsible, setResponsible] = useState('');
  const [startDateTime, setStartDateTime] = useState('');
  const [endDateTime, setEndDateTime] = useState('');
  const [legacyTargetDate, setLegacyTargetDate] = useState('');
  const [monthRef, setMonthRef] = useState(getCurrentMonthRef);
  const [problemDescription, setProblemDescription] = useState('');
  const [solutionDetails, setSolutionDetails] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Media gallery & pending uploads for tasks (fotos e vídeos)
  const [mediaModalPlan, setMediaModalPlan] = useState<TiPlan | null>(null);
  const [planMediaCache, setPlanMediaCache] = useState<Record<string, TiPlanAttachment[]>>({});
  const [pendingCreateFiles, setPendingCreateFiles] = useState<File[]>([]);
  const [pendingConcludeFiles, setPendingConcludeFiles] = useState<File[]>([]);
  const [preparingPdfMedia, setPreparingPdfMedia] = useState(false);

  // Monthly tab states
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonthRef);

  // Quick-add form inside Monthly tab
  const [mTitle, setMTitle] = useState('');
  const [mUnit, setMUnit] = useState<PlanUnit>('JAG');
  const [mPriority, setMPriority] = useState<PlanPriority>('media');
  const [mStatus, setMStatus] = useState<PlanStatus>('pendente');
  const [mResponsible, setMResponsible] = useState('');
  const [mStartDateTime, setMStartDateTime] = useState('');
  const [mEndDateTime, setMEndDateTime] = useState('');
  const [mDetails, setMDetails] = useState('');
  const [mSaving, setMSaving] = useState(false);
  const [mError, setMError] = useState('');
  const [mSuccess, setMSuccess] = useState('');

  // Email PDF tab states
  const [emailMonth, setEmailMonth] = useState(getCurrentMonthRef);
  const [showAllMonthsInEmail, setShowAllMonthsInEmail] = useState(false);
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>(() =>
    plans.filter((p) => p.status === 'concluido').map((p) => p.id)
  );
  const [recipientsInput, setRecipientsInput] = useState(() => {
    try {
      return window.localStorage.getItem(EMAIL_PREFS_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [savedRecipients, setSavedRecipients] = useState<string[]>(() => {
    try {
      const seed = window.localStorage.getItem(EMAIL_PREFS_STORAGE_KEY) || '';
      return readInitialRecipientHistory(seed);
    } catch {
      return [];
    }
  });
  const [subjectTouched, setSubjectTouched] = useState(false);
  const [emailSubject, setEmailSubject] = useState(
    () => `Relatório de Manutenções de TI — ${formatMonthRefLabel(getCurrentMonthRef())}`
  );
  const [emailBodyNote, setEmailBodyNote] = useState(
    'Segue em anexo o relatório de manutenções realizadas (com o que foi feito em cada manutenção) e a programação mensal do Departamento de TI.'
  );
  const [hasGmailToken, setHasGmailToken] = useState(() => Boolean(getGmailAccessToken()));
  const [smtpConfig, setSmtpConfig] = useState<SmtpEmailConfig | null>(null);
  const [smtpChecked, setSmtpChecked] = useState(false);
  const [showLocalSmtpForm, setShowLocalSmtpForm] = useState(false);
  const [localSmtpSender, setLocalSmtpSender] = useState(TI_ADMIN_EMAIL);
  const [localSmtpPassword, setLocalSmtpPassword] = useState('');
  const [showLocalSmtpPassword, setShowLocalSmtpPassword] = useState(false);
  const [savingLocalSmtp, setSavingLocalSmtp] = useState(false);
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [emailSuccess, setEmailSuccess] = useState('');
  const [confirmEmailOpen, setConfirmEmailOpen] = useState(false);

  useEffect(() => {
    if (!subjectTouched) {
      setEmailSubject(
        `Relatório de Manutenções de TI — ${formatMonthRefLabel(emailMonth)}`
      );
    }
  }, [emailMonth, subjectTouched]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EMAIL_PREFS_STORAGE_KEY, recipientsInput);
    } catch {
      // Ignore storage failures
    }
  }, [recipientsInput]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EMAIL_HISTORY_STORAGE_KEY, JSON.stringify(savedRecipients));
    } catch {
      // Ignore storage failures
    }
  }, [savedRecipients]);

  const addEmailsToHistory = (emails: string[]) => {
    const cleanNew = emails.map((e) => e.trim()).filter(Boolean);
    if (cleanNew.length === 0) return;
    setSavedRecipients((prev) => {
      const nextKeys = new Set(cleanNew.map(normalizeEmailKey));
      const merged = [
        ...cleanNew.filter((email, idx, arr) => {
          const key = normalizeEmailKey(email);
          return arr.findIndex((item) => normalizeEmailKey(item) === key) === idx;
        }),
        ...prev.filter((item) => !nextKeys.has(normalizeEmailKey(item))),
      ];
      return merged.slice(0, MAX_SAVED_RECIPIENTS);
    });
  };

  const handleSaveCurrentRecipients = () => {
    const { valid, invalid } = parseRecipientEmails(recipientsInput);
    if (invalid.length > 0) {
      setEmailError(`E-mail(s) inválido(s): ${invalid.join(', ')}`);
      return;
    }
    if (valid.length === 0) {
      setEmailError('Digite um e-mail válido antes de salvar no histórico.');
      return;
    }
    setEmailError('');
    addEmailsToHistory(valid);
  };

  const handleToggleRecipientFromHistory = (email: string) => {
    const targetKey = normalizeEmailKey(email);
    const { valid } = parseRecipientEmails(recipientsInput);
    const exists = valid.some((item) => normalizeEmailKey(item) === targetKey);
    const nextList = exists
      ? valid.filter((item) => normalizeEmailKey(item) !== targetKey)
      : [...valid, email];
    setRecipientsInput(nextList.join(', '));
    setEmailError('');
  };

  const handleDeleteRecipientFromHistory = (email: string) => {
    const targetKey = normalizeEmailKey(email);
    setSavedRecipients((prev) =>
      prev.filter((item) => normalizeEmailKey(item) !== targetKey)
    );
  };

  useEffect(() => {
    setHasGmailToken(Boolean(getGmailAccessToken()));
    if (activeTab !== 'email') return;

    let cancelled = false;
    const loadSmtpConfig = async () => {
      try {
        const currentUser = auth.currentUser;
        if (!currentUser) {
          if (!cancelled) setSmtpChecked(true);
          return;
        }
        const idToken = await currentUser.getIdToken();
        const cfg = await fetchSmtpEmailConfig(idToken);
        if (!cancelled) {
          setSmtpConfig(cfg);
          if (cfg?.senderEmail) {
            setLocalSmtpSender(cfg.senderEmail);
          }
          setSmtpChecked(true);
        }
      } catch {
        if (!cancelled) {
          setSmtpChecked(true);
        }
      }
    };
    void loadSmtpConfig();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  const openCreateModal = (presetCategory: PlanCategory = 'manutencao', presetMonth = '') => {
    setEditingPlan(null);
    setTitle('');
    setCategory(presetCategory);
    setUnit('AMBAS');
    setPriority('media');
    setStatus('pendente');
    setResponsible('');
    setStartDateTime('');
    setEndDateTime('');
    setLegacyTargetDate('');
    setMonthRef(presetMonth || getCurrentMonthRef());
    setProblemDescription('');
    setSolutionDetails('');
    setPendingCreateFiles([]);
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (plan: TiPlan) => {
    const parsedSchedule = parseTargetDateRange(plan.targetDate);
    setEditingPlan(plan);
    setTitle(plan.title);
    setCategory(plan.category);
    setUnit(plan.unit);
    setPriority(plan.priority);
    setStatus(plan.status);
    setResponsible(plan.responsible);
    setStartDateTime(parsedSchedule.startIso);
    setEndDateTime(parsedSchedule.endIso);
    setLegacyTargetDate(parsedSchedule.legacyText);
    setMonthRef(plan.monthRef || extractPlanMonthRef(plan));
    setProblemDescription(plan.problemDescription);
    setSolutionDetails(plan.solutionDetails);
    setPendingCreateFiles([]);
    setFormError('');
    setModalOpen(true);
  };

  const uploadFilesForPlan = async (planId: string, files: File[]): Promise<string[]> => {
    const warnings: string[] = [];
    const currentUser = auth.currentUser;
    if (!currentUser || !planId || files.length === 0) return warnings;
    for (const file of files) {
      try {
        await uploadPlanAttachment(currentUser.uid, planId, file);
      } catch (err) {
        warnings.push(
          err instanceof Error ? err.message : `Falha ao anexar "${file.name}".`
        );
      }
    }
    return warnings;
  };

  const handleSubmitModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Informe um título para a manutenção.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const encodedDate =
        startDateTime || endDateTime
          ? encodeTargetDateRange(startDateTime, endDateTime)
          : legacyTargetDate;

      const payload: TiPlanInput = {
        title,
        category,
        unit,
        priority,
        status,
        responsible,
        targetDate: encodedDate,
        monthRef: monthRef || getCurrentMonthRef(),
        problemDescription,
        solutionDetails,
      };
      let targetPlanId = editingPlan?.id || '';
      if (editingPlan) {
        await onUpdatePlan(editingPlan.id, payload);
      } else {
        const createdId = await onCreatePlan(payload);
        if (typeof createdId === 'string') {
          targetPlanId = createdId;
        }
      }
      if (pendingCreateFiles.length > 0 && targetPlanId) {
        const warnings = await uploadFilesForPlan(targetPlanId, pendingCreateFiles);
        if (warnings.length > 0) {
          setQuickActionError(`Manutenção salva, mas alguns arquivos falharam: ${warnings.join(' ')}`);
        }
      }
      setPendingCreateFiles([]);
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickMonthlyAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!mTitle.trim()) {
      setMError('Informe o que será feito nesta manutenção mensal.');
      return;
    }
    setMSaving(true);
    setMError('');
    setMSuccess('');
    try {
      const savedTitle = mTitle.trim();
      await onCreatePlan({
        title: savedTitle,
        category: 'planejamento_mensal',
        unit: mUnit,
        priority: mPriority,
        status: mStatus,
        responsible: mResponsible,
        targetDate: encodeTargetDateRange(mStartDateTime, mEndDateTime),
        monthRef: selectedMonth,
        problemDescription: mDetails,
        solutionDetails: '',
      });
      setMTitle('');
      setMStartDateTime('');
      setMEndDateTime('');
      setMDetails('');
      setMSuccess(
        `Manutenção "${savedTitle}" adicionada à programação de ${formatMonthRefLabel(selectedMonth)}.`
      );
    } catch (err) {
      setMError(err instanceof Error ? err.message : 'Erro ao adicionar manutenção.');
    } finally {
      setMSaving(false);
    }
  };

  const handleQuickStatusChange = async (
    plan: TiPlan,
    nextStatus: PlanStatus,
    overrideSolutionDetails?: string
  ) => {
    setUpdatingPlanId(plan.id);
    setQuickActionError('');
    try {
      await onUpdatePlan(plan.id, {
        title: plan.title,
        category: plan.category,
        unit: plan.unit,
        priority: plan.priority,
        status: nextStatus,
        responsible: plan.responsible,
        targetDate: plan.targetDate,
        monthRef: plan.monthRef || extractPlanMonthRef(plan),
        problemDescription: plan.problemDescription,
        solutionDetails:
          overrideSolutionDetails !== undefined
            ? overrideSolutionDetails
            : plan.solutionDetails,
      });
    } catch (err) {
      setQuickActionError(
        err instanceof Error ? err.message : 'Não foi possível atualizar o status da manutenção.'
      );
    } finally {
      setUpdatingPlanId(null);
    }
  };

  const openConcludeModal = (plan: TiPlan) => {
    setConcludeModalPlan(plan);
    setConcludeDetails(plan.solutionDetails || '');
    setPendingConcludeFiles([]);
    setConcludeError('');
  };

  const handleConfirmConclude = async () => {
    if (!concludeModalPlan) return;
    setConcludingSaving(true);
    setConcludeError('');
    try {
      await handleQuickStatusChange(concludeModalPlan, 'concluido', concludeDetails.trim());
      if (pendingConcludeFiles.length > 0) {
        const warnings = await uploadFilesForPlan(concludeModalPlan.id, pendingConcludeFiles);
        if (warnings.length > 0) {
          setQuickActionError(
            `Manutenção finalizada, mas alguns arquivos falharam: ${warnings.join(' ')}`
          );
        }
      }
      setPendingConcludeFiles([]);
      setConcludeModalPlan(null);
    } catch (err) {
      setConcludeError(
        err instanceof Error ? err.message : 'Erro ao finalizar manutenção.'
      );
    } finally {
      setConcludingSaving(false);
    }
  };

  const filteredPlans = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return plans.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (unitFilter !== 'ALL' && p.unit !== unitFilter) return false;
      if (!q) return true;
      return [
        p.title,
        p.responsible,
        p.problemDescription,
        p.solutionDetails,
        p.unit,
        UNIT_LABELS[p.unit] ?? '',
        CATEGORY_LABELS[p.category],
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [plans, searchTerm, categoryFilter, statusFilter, unitFilter]);

  const counts = useMemo(() => {
    return {
      total: plans.length,
      pendente: plans.filter((p) => p.status === 'pendente').length,
      em_andamento: plans.filter((p) => p.status === 'em_andamento').length,
      concluido: plans.filter((p) => p.status === 'concluido').length,
    };
  }, [plans]);

  // Scheduled dataset (Anexo 2)
  const emailDatasets = useMemo(() => {
    return getMonthlyReportDatasets(plans, emailMonth, true);
  }, [plans, emailMonth]);

  // Selectable Maintenances for Email / PDF report
  const selectableReportPlans = useMemo(() => {
    const active = plans.filter((p) => p.status !== 'arquivado');
    if (showAllMonthsInEmail) return active;
    return active.filter((p) => extractPlanMonthRef(p) === emailMonth);
  }, [plans, emailMonth, showAllMonthsInEmail]);

  const selectedPlanIdSet = useMemo(() => new Set(selectedPlanIds), [selectedPlanIds]);

  const allVisiblePlansSelected =
    selectableReportPlans.length > 0 &&
    selectableReportPlans.every((p) => selectedPlanIdSet.has(p.id));

  const toggleSelectAllPlans = () => {
    const visibleIds = selectableReportPlans.map((p) => p.id);
    if (allVisiblePlansSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedPlanIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedPlanIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSinglePlan = (planId: string) => {
    setSelectedPlanIds((prev) =>
      prev.includes(planId) ? prev.filter((id) => id !== planId) : [...prev, planId]
    );
  };

  const selectedDonePlans = useMemo(
    () => selectableReportPlans.filter((p) => selectedPlanIdSet.has(p.id)),
    [selectableReportPlans, selectedPlanIdSet]
  );

  const emailCompletionPct = useMemo(() => {
    if (emailDatasets.scheduledPlans.length === 0) return 0;
    const done = emailDatasets.scheduledPlans.filter((p) => p.status === 'concluido').length;
    return Math.round((done / emailDatasets.scheduledPlans.length) * 100);
  }, [emailDatasets.scheduledPlans]);

  const collectSelectedPlanAttachments = async (
    targetPlans: TiPlan[]
  ): Promise<Record<string, TiPlanAttachment[]>> => {
    const rawMap: Record<string, TiPlanAttachment[]> = {};
    const plansWithMedia = targetPlans.filter(
      (p) => (p.attachmentsCount ?? 0) > 0 || (planMediaCache[p.id]?.length ?? 0) > 0
    );
    await Promise.all(
      plansWithMedia.map(async (plan) => {
        try {
          const list = await fetchPlanAttachments(plan.id);
          rawMap[plan.id] = list;
        } catch {
          if (planMediaCache[plan.id]) {
            rawMap[plan.id] = planMediaCache[plan.id];
          }
        }
      })
    );
    if (Object.keys(rawMap).length > 0) {
      setPlanMediaCache((prev) => ({ ...prev, ...rawMap }));
    }
    return rawMap;
  };

  const handleDownloadDonePdf = async () => {
    if (selectedDonePlans.length === 0) {
      setEmailError('Marque pelo menos uma manutenção para gerar o PDF.');
      return;
    }
    setEmailError('');
    setPreparingPdfMedia(true);
    try {
      const rawAtts = await collectSelectedPlanAttachments(selectedDonePlans);
      const pdfMedia = await preparePlanAttachmentsForPdf(rawAtts);
      const pdf = generateDoneReportPdf({
        monthRef: emailMonth,
        donePlans: selectedDonePlans,
        planAttachmentsById: pdfMedia,
      });
      downloadPdfBlob(pdf.blob, pdf.filename);
    } finally {
      setPreparingPdfMedia(false);
    }
  };

  const handleDownloadScheduledPdf = () => {
    const pdf = generateScheduledReportPdf({
      monthRef: emailMonth,
      scheduledPlans: emailDatasets.scheduledPlans,
    });
    downloadPdfBlob(pdf.blob, pdf.filename);
  };

  const handleDownloadBothAndOpenMailDraft = async () => {
    if (selectedDonePlans.length === 0) {
      setEmailError('Marque pelo menos uma manutenção para gerar os PDFs.');
      return;
    }
    setEmailError('');
    setPreparingPdfMedia(true);
    try {
      const rawAtts = await collectSelectedPlanAttachments(selectedDonePlans);
      const pdfMedia = await preparePlanAttachmentsForPdf(rawAtts);
      const donePdf = generateDoneReportPdf({
        monthRef: emailMonth,
        donePlans: selectedDonePlans,
        planAttachmentsById: pdfMedia,
      });
      const scheduledPdf = generateScheduledReportPdf({
        monthRef: emailMonth,
        scheduledPlans: emailDatasets.scheduledPlans,
      });
      downloadPdfBlob(donePdf.blob, donePdf.filename);
      setTimeout(() => {
        downloadPdfBlob(scheduledPdf.blob, scheduledPdf.filename);
      }, 350);

      const { valid } = parseRecipientEmails(recipientsInput);
      const toParam = encodeURIComponent(valid.join(','));
      const suParam = encodeURIComponent(emailSubject.trim());
      const bodyText = `${emailBodyNote}\n\nRelatórios anexados (${formatMonthRefLabel(emailMonth)}):\n1) ${donePdf.filename} (${selectedDonePlans.length} manutenções)\n2) ${scheduledPdf.filename} (${emailDatasets.scheduledPlans.length} programadas)\n\n(Selecione os 2 arquivos PDF baixados na sua pasta Downloads para anexar.)`;
      const bodyParam = encodeURIComponent(bodyText);

      const a = document.createElement('a');
      a.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${toParam}&su=${suParam}&body=${bodyParam}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      setEmailSuccess(
        `Os 2 PDFs (${donePdf.filename} e ${scheduledPdf.filename}) foram baixados com as fotos embutidas e o rascunho no Gmail foi aberto.`
      );
    } finally {
      setPreparingPdfMedia(false);
    }
  };

  const [gmailBlockedHelp, setGmailBlockedHelp] = useState(false);
  const [unauthorizedDomainHost, setUnauthorizedDomainHost] = useState('');
  const [copiedDomain, setCopiedDomain] = useState(false);

  const handleCopyUnauthorizedDomain = () => {
    if (!unauthorizedDomainHost || !navigator.clipboard) return;
    void navigator.clipboard.writeText(unauthorizedDomainHost).then(() => {
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2000);
    });
  };

  const handleConnectGmail = async () => {
    setConnectingGmail(true);
    setEmailError('');
    setGmailBlockedHelp(false);
    setUnauthorizedDomainHost('');
    try {
      await requestGmailAuthorization();
      setHasGmailToken(true);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Falha ao autorizar o Gmail.';
      if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
        const host = window.location.hostname || window.location.host || '';
        setUnauthorizedDomainHost(host);
        setEmailError(
          `Este endereço (${host || 'domínio atual'}) ainda não foi liberado nos Domínios Autorizados do Firebase Authentication para login com Google.`
        );
      } else if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        setEmailError(
          'O navegador bloqueou a janela popup do Google. Libere popups para este site e tente novamente, ou use "Baixar 2 PDFs + Abrir Gmail".'
        );
      } else if (
        code === 'auth/popup-closed-by-user' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('access_denied')
      ) {
        setGmailBlockedHelp(true);
        setEmailError(
          'Autorização cancelada ou bloqueada pelo Google (access_denied). Você pode liberar o e-mail Google nos Usuários de Teste ou usar o botão "Baixar 2 PDFs + Abrir Gmail" abaixo.'
        );
      } else {
        setEmailError(msg);
      }
    } finally {
      setConnectingGmail(false);
    }
  };

  const isSmtpActive = Boolean(smtpConfig?.configured);
  const isLocalDesktopSmtp = smtpConfig?.source === 'local_dpapi';
  const isLoopbackHost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '[::1]');
  const canAutoSendEmail = isSmtpActive || hasGmailToken;

  const handleSaveLocalSmtp = async () => {
    setEmailError('');
    setEmailSuccess('');
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setEmailError('Sessão expirada. Faça login novamente na Administração de TI.');
      return;
    }
    const cleanSender = localSmtpSender.trim();
    const cleanPass = localSmtpPassword.replace(/\s+/g, '').trim();
    if (!cleanSender || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanSender)) {
      setEmailError('Informe um e-mail Gmail remetente válido (ex.: gestaotimp@gmail.com).');
      return;
    }
    if (cleanPass.length < 8) {
      setEmailError('Informe a Senha de App de 16 caracteres gerada na sua conta Google.');
      return;
    }

    setSavingLocalSmtp(true);
    try {
      const idToken = await currentUser.getIdToken();
      const updated = await saveLocalSmtpConfig({
        idToken,
        senderEmail: cleanSender,
        appPassword: cleanPass,
      });
      setSmtpConfig(updated);
      setLocalSmtpPassword('');
      setShowLocalSmtpForm(false);
      setUnauthorizedDomainHost('');
      setGmailBlockedHelp(false);
      setEmailSuccess(
        `Envio direto ativado neste computador para ${updated.senderEmail}! A senha foi salva com criptografia do Windows.`
      );
    } catch (err) {
      setEmailError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a senha SMTP neste computador.'
      );
    } finally {
      setSavingLocalSmtp(false);
    }
  };

  const handleClearLocalSmtp = async () => {
    setEmailError('');
    setEmailSuccess('');
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setEmailError('Sessão expirada. Faça login novamente na Administração de TI.');
      return;
    }
    setSavingLocalSmtp(true);
    try {
      const idToken = await currentUser.getIdToken();
      const updated = await clearLocalSmtpConfig(idToken);
      setSmtpConfig(updated);
      setLocalSmtpPassword('');
      setShowLocalSmtpForm(true);
      setEmailSuccess('Configuração de envio direto removida deste computador.');
    } catch (err) {
      setEmailError(
        err instanceof Error
          ? err.message
          : 'Não foi possível remover a configuração SMTP deste computador.'
      );
    } finally {
      setSavingLocalSmtp(false);
    }
  };

  const handleRequestSendEmail = () => {
    setEmailError('');
    setEmailSuccess('');
    if (selectedDonePlans.length === 0) {
      setEmailError('Marque pelo menos uma manutenção para enviar no relatório.');
      return;
    }
    const { valid, invalid } = parseRecipientEmails(recipientsInput);
    if (valid.length === 0) {
      setEmailError('Informe pelo menos um e-mail de destino válido.');
      return;
    }
    if (invalid.length > 0) {
      setEmailError(`E-mail(s) inválido(s): ${invalid.join(', ')}`);
      return;
    }
    if (!emailSubject.trim()) {
      setEmailError('Informe o assunto do e-mail.');
      return;
    }
    if (!isSmtpActive && !getGmailAccessToken()) {
      setEmailError(
        'Configure a senha de app SMTP nas variáveis do projeto ou autorize uma conta Google antes de enviar.'
      );
      return;
    }
    setConfirmEmailOpen(true);
  };

  const handleConfirmSendEmail = async () => {
    const token = getGmailAccessToken();
    const currentUser = auth.currentUser;
    if (!isSmtpActive && !token) {
      setConfirmEmailOpen(false);
      setHasGmailToken(false);
      setEmailError('Sessão do Gmail expirada. Conecte novamente ou ative o envio automático SMTP.');
      return;
    }
    if (isSmtpActive && !currentUser) {
      setConfirmEmailOpen(false);
      setEmailError('Sessão expirada. Faça login novamente na Administração de TI.');
      return;
    }

    const { valid } = parseRecipientEmails(recipientsInput);
    if (valid.length === 0) {
      setConfirmEmailOpen(false);
      setEmailError('Informe pelo menos um e-mail de destino válido.');
      return;
    }

    setSendingEmail(true);
    setEmailError('');
    setEmailSuccess('');

    try {
      const rawAtts = await collectSelectedPlanAttachments(selectedDonePlans);
      const pdfMedia = await preparePlanAttachmentsForPdf(rawAtts);
      const donePdf = generateDoneReportPdf({
        monthRef: emailMonth,
        donePlans: selectedDonePlans,
        planAttachmentsById: pdfMedia,
      });
      const scheduledPdf = generateScheduledReportPdf({
        monthRef: emailMonth,
        scheduledPlans: emailDatasets.scheduledPlans,
      });

      const attachments: Array<{ filename: string; bytes: Uint8Array; mimeType: string }> = [
        {
          filename: donePdf.filename,
          bytes: donePdf.bytes,
          mimeType: 'application/pdf',
        },
        {
          filename: scheduledPdf.filename,
          bytes: scheduledPdf.bytes,
          mimeType: 'application/pdf',
        },
      ];

      let embeddedPhotosCount = 0;
      const storageVideoLinks: Array<{ planTitle: string; fileName: string; url: string }> = [];
      let attachedVideosCount = 0;
      let totalAttBytes = donePdf.bytes.byteLength + scheduledPdf.bytes.byteLength;

      for (const plan of selectedDonePlans) {
        const list = rawAtts[plan.id] || [];
        for (const item of list) {
          if (item.kind === 'image') {
            embeddedPhotosCount += 1;
          } else if (item.kind === 'video') {
            if (item.storageType === 'storage' && /^https?:\/\//i.test(item.url)) {
              storageVideoLinks.push({
                planTitle: plan.title,
                fileName: item.fileName,
                url: item.url,
              });
            } else if (item.storageType === 'inline' && attachments.length < 10) {
              const parsedVid = dataUrlToBytes(item.url);
              if (
                parsedVid &&
                parsedVid.bytes.byteLength > 0 &&
                totalAttBytes + parsedVid.bytes.byteLength <= 19 * 1024 * 1024
              ) {
                attachments.push({
                  filename: item.fileName,
                  bytes: parsedVid.bytes,
                  mimeType: parsedVid.mimeType,
                });
                totalAttBytes += parsedVid.bytes.byteLength;
                attachedVideosCount += 1;
              }
            }
          }
        }
      }

      const videosHtmlBlock =
        storageVideoLinks.length > 0
          ? `<div style="margin: 12px 0 16px 0; padding: 10px 12px; border: 1px solid #cbd5e1; background: #f8fafc; font-size: 13px;">
              <strong style="display: block; margin-bottom: 6px; color: #0f172a;">Vídeos das manutenções:</strong>
              <ul style="margin: 0; padding-left: 18px;">
                ${storageVideoLinks
                  .map(
                    (v) =>
                      `<li style="margin-bottom: 4px;"><a href="${escapeHtml(v.url)}" style="color: #0284c7; text-decoration: underline;">${escapeHtml(v.planTitle)} — ${escapeHtml(v.fileName)}</a></li>`
                  )
                  .join('')}
              </ul>
            </div>`
          : '';

      const evidenceSummaryParts: string[] = [];
      if (embeddedPhotosCount > 0) {
        evidenceSummaryParts.push(`${embeddedPhotosCount} foto(s) no PDF`);
      }
      if (attachedVideosCount > 0) {
        evidenceSummaryParts.push(`${attachedVideosCount} vídeo(s) em anexo`);
      }
      if (storageVideoLinks.length > 0) {
        evidenceSummaryParts.push(`${storageVideoLinks.length} vídeo(s) por link`);
      }
      const evidenceRowHtml =
        evidenceSummaryParts.length > 0
          ? `<tr>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1; background: #f8fafc;"><strong>Fotos e vídeos</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1;">${escapeHtml(evidenceSummaryParts.join(' · '))}</td>
            </tr>`
          : '';

      const senderLabel = isSmtpActive
        ? smtpConfig?.senderEmail || TI_ADMIN_EMAIL
        : userEmail || 'Equipe TI';
      const monthLabel = formatMonthRefLabel(emailMonth);
      const htmlBody = `
        <div style="font-family: Arial, Helvetica, sans-serif; color: #1e293b; max-width: 640px; line-height: 1.55;">
          <h2 style="font-size: 16px; color: #0f172a; margin: 0 0 4px 0;">Meri Pobo Agropecuária Ltda — Departamento de TI</h2>
          <p style="font-size: 13px; color: #475569; margin: 0 0 16px 0;">Relatórios de Manutenções · ${escapeHtml(monthLabel)}</p>
          <p style="font-size: 14px; margin: 0 0 14px 0;">${escapeHtml(emailBodyNote).replace(/\n/g, '<br/>')}</p>
          <table style="width: 100%; border-collapse: collapse; margin: 12px 0 16px 0; font-size: 13px;">
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1; background: #f8fafc;"><strong>Manutenções realizadas</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1;">${selectedDonePlans.length} manutenção(ões) (${escapeHtml(donePdf.filename)})</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1; background: #f8fafc;"><strong>Programação mensal</strong></td>
              <td style="padding: 8px 10px; border: 1px solid #cbd5e1;">${emailDatasets.scheduledPlans.length} item(ns) · ${emailCompletionPct}% finalizado (${escapeHtml(scheduledPdf.filename)})</td>
            </tr>
            ${evidenceRowHtml}
          </table>
          ${videosHtmlBlock}
          <p style="font-size: 12px; color: #64748b; margin: 12px 0 0 0;">Atenciosamente,<br/>Departamento de TI — Meri Pobo Agropecuária Ltda (${escapeHtml(senderLabel)})</p>
        </div>
      `;

      const evidenceSuffix =
        evidenceSummaryParts.length > 0 ? ` (${evidenceSummaryParts.join(', ')})` : '';

      if (isSmtpActive && currentUser) {
        const idToken = await currentUser.getIdToken();
        const result = await sendMonthlyPdfsViaServerSmtp({
          idToken,
          to: valid,
          subject: emailSubject.trim(),
          htmlBody,
          attachments,
        });
        addEmailsToHistory(valid);
        setConfirmEmailOpen(false);
        setEmailSuccess(
          `Relatório enviado automaticamente de ${result.senderEmail} para ${valid.join(', ')}${evidenceSuffix} às ${new Date().toLocaleTimeString('pt-BR')}.`
        );
      } else if (token) {
        await sendMonthlyPdfsViaGmail({
          accessToken: token,
          to: valid,
          subject: emailSubject.trim(),
          htmlBody,
          attachments,
        });
        addEmailsToHistory(valid);
        setConfirmEmailOpen(false);
        setEmailSuccess(
          `Relatório enviado com sucesso para ${valid.join(', ')}${evidenceSuffix} às ${new Date().toLocaleTimeString('pt-BR')}.`
        );
      }
    } catch (err) {
      setConfirmEmailOpen(false);
      const msg = err instanceof Error ? err.message : 'Erro ao enviar e-mail.';
      if (msg.startsWith('SESSION_EXPIRED:')) {
        setGmailAccessToken(null);
        setHasGmailToken(false);
        setEmailError(
          'Sua permissão de envio do Gmail expirou ou precisa ser renovada. Clique em "Conectar Gmail" e tente novamente.'
        );
      } else {
        setEmailError(`Não foi possível enviar o e-mail: ${msg}`);
      }
    } finally {
      setSendingEmail(false);
    }
  };

  const renderPlanCard = (plan: TiPlan) => {
    const isLockedNonAdmin = plan.status === 'arquivado' && !isAdmin;
    const statusColor =
      plan.status === 'concluido'
        ? 'text-emerald-700 dark:text-emerald-400'
        : plan.status === 'em_andamento'
        ? 'text-sky-700 dark:text-sky-400'
        : plan.status === 'arquivado'
        ? 'text-slate-500'
        : 'text-amber-700 dark:text-amber-400';

    const priorityColor =
      plan.priority === 'alta'
        ? 'text-red-700 dark:text-red-400'
        : plan.priority === 'media'
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-slate-500 dark:text-slate-400';

    const refLabel = plan.monthRef ? formatMonthRefLabel(plan.monthRef) : '';
    const formattedSchedule = formatTargetDateDisplay(plan.targetDate);
    const isUpdating = updatingPlanId === plan.id;

    return (
      <article
        key={plan.id}
        className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 space-y-3"
      >
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-sky-700 dark:text-sky-400">
                {CATEGORY_LABELS[plan.category]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {UNIT_LABELS[plan.unit] ?? plan.unit}
              </span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${priorityColor}`}>
                Prioridade {PRIORITY_LABELS[plan.priority]}
              </span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${statusColor}`}>
                {STATUS_LABELS[plan.status]}
              </span>
              {refLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-700 dark:text-slate-300">{refLabel}</span>
                </>
              )}
              {plan.responsible && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Resp.: {plan.responsible}</span>
                </>
              )}
              {formattedSchedule && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formattedSchedule}
                  </span>
                </>
              )}
            </div>

            <h3 className="text-base font-bold text-slate-900 dark:text-white">{plan.title}</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isLockedNonAdmin && plan.status === 'pendente' && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => void handleQuickStatusChange(plan, 'em_andamento')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-300 dark:text-sky-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{isUpdating ? 'Iniciando...' : 'Iniciar'}</span>
              </button>
            )}
            {!isLockedNonAdmin && (plan.status === 'pendente' || plan.status === 'em_andamento') && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => openConcludeModal(plan)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 dark:text-emerald-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Concluir</span>
              </button>
            )}
            {plan.status === 'concluido' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-300 dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-500/35 rounded-lg whitespace-nowrap shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Finalizado</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setMediaModalPlan(plan)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                (plan.attachmentsCount ?? 0) > 0
                  ? 'text-sky-700 bg-sky-50 hover:bg-sky-100 border-sky-300 dark:text-sky-300 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 dark:border-sky-700/70'
                  : 'text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700'
              }`}
              title="Adicionar ou visualizar fotos e vídeos desta tarefa"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>
                {(plan.attachmentsCount ?? 0) > 0
                  ? `Fotos / Vídeos (${plan.attachmentsCount})`
                  : 'Fotos / Vídeos'}
              </span>
            </button>

            <button
              type="button"
              disabled={isLockedNonAdmin}
              onClick={() => openEditModal(plan)}
              className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-blue-400 dark:hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer"
              title="Editar"
            >
              <Pencil className="w-4 h-4" />
            </button>

            {confirmDeleteId === plan.id ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    void onDeletePlan(plan.id);
                    setConfirmDeleteId(null);
                  }}
                  className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  Excluir
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="px-2 py-1 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 rounded cursor-pointer whitespace-nowrap shrink-0"
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(plan.id)}
                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                title="Excluir"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {(plan.problemDescription || plan.solutionDetails) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800/80 text-sm">
            {plan.problemDescription && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  {plan.category === 'planejamento_mensal'
                    ? 'O que será feito / Detalhamento'
                    : 'Escopo / Cenário / Problema'}
                </div>
                <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed text-[13px]">
                  {plan.problemDescription}
                </p>
              </div>
            )}
            {plan.solutionDetails && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Solução / O que Foi Feito</span>
                </div>
                <p className="text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed text-[13px]">
                  {plan.solutionDetails}
                </p>
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  const doneFilenamePreview = generateDoneReportPdf({
    monthRef: emailMonth,
    donePlans: selectedDonePlans,
  }).filename;

  const scheduledFilenamePreview = generateScheduledReportPdf({
    monthRef: emailMonth,
    scheduledPlans: emailDatasets.scheduledPlans,
  }).filename;

  const parsedRecipients = parseRecipientEmails(recipientsInput);

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header & Sub-Tabs */}
      <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Manutenções
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              Manutenções programadas, projetos de infraestrutura das fazendas e envio automático de relatórios em PDF
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              openCreateModal(
                activeTab === 'mensal' ? 'planejamento_mensal' : 'manutencao',
                activeTab === 'mensal' ? selectedMonth : ''
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start md:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Manutenção</span>
          </button>
        </div>

        {/* Sub-Tabs Segmented Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('geral')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'geral'
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Manutenções</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('mensal')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'mensal'
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span>Manutenção Mensal</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('email')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'email'
                ? 'bg-blue-600 text-white'
                : 'text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
            }`}
          >
            <Mail className="w-4 h-4" />
            <span>Enviar PDF por E-mail</span>
          </button>
        </div>
      </div>

      {/* TAB 1: GERAL */}
      {activeTab === 'geral' && (
        <>
          {quickActionError && (
            <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-4 py-2.5 text-xs font-medium rounded-lg">
              {quickActionError}
            </div>
          )}

          {/* KPI Strip */}
          <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="px-4 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400">Total Registrado</div>
              <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {counts.total}
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400">Pendentes</div>
              <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                {counts.pendente}
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400">Em Andamento</div>
              <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-sky-700 dark:text-sky-400">
                {counts.em_andamento}
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400">Finalizados</div>
              <div className="mt-0.5 text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {counts.concluido}
              </div>
            </div>
          </div>

          {/* Filters & Search */}
          <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar..."
                className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 dark:text-slate-100 dark:placeholder:text-slate-500 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | PlanCategory)}
                className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 dark:text-slate-200 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">Todas as categorias</option>
                <option value="manutencao">Manutenção</option>
                <option value="planejamento">Planejamento</option>
                <option value="planejamento_mensal">Programação Mensal</option>
                <option value="solucao">Solução Técnica</option>
                <option value="melhoria">Melhoria</option>
              </select>

              <select
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value as 'ALL' | PlanUnit)}
                className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 dark:text-slate-200 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">Todas as unidades</option>
                <option value="JAG">FAZENDA MP JAGUARUANA</option>
                <option value="LIM">FAZENDA MP LIMOEIRO</option>
                <option value="AMBAS">Ambas as Fazendas</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | PlanStatus)}
                className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 dark:text-slate-200 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">Todos os status</option>
                <option value="pendente">Pendente</option>
                <option value="em_andamento">Em Andamento</option>
                <option value="concluido">Finalizado</option>
                <option value="arquivado">Arquivado</option>
              </select>
            </div>
          </div>

          {/* Maintenances List */}
          {filteredPlans.length === 0 ? (
            <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl px-6 py-14 text-center">
              <ClipboardList className="w-10 h-10 text-slate-400 dark:text-slate-500 mx-auto mb-3" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {plans.length === 0
                  ? 'Nenhuma manutenção registrada ainda'
                  : 'Nenhum item encontrado com os filtros selecionados'}
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
                Registre manutenções, projetos de infraestrutura e soluções técnicas para toda a equipe acompanhar em tempo real.
              </p>
              {plans.length === 0 && (
                <button
                  type="button"
                  onClick={() => openCreateModal('manutencao')}
                  className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Criar Primeira Manutenção</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">{filteredPlans.map(renderPlanCard)}</div>
          )}
        </>
      )}

      {/* TAB 2: MANUTENÇÃO MENSAL */}
      {activeTab === 'mensal' && (
        <div className="space-y-5">
          {/* Month Selection Toolbar */}
          <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Mês de Referência
                </label>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => {
                    if (e.target.value) setSelectedMonth(e.target.value);
                  }}
                  className="px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 dark:text-white dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-5 text-sm font-bold text-amber-700 dark:text-amber-300">
                {formatMonthRefLabel(selectedMonth)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setEmailMonth(selectedMonth);
                setActiveTab('email');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 dark:text-emerald-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-emerald-500/40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Enviar PDF deste Mês</span>
            </button>
          </div>

          {/* Menu de Criar Manutenção Mensal */}
          <form
            onSubmit={(e) => void handleQuickMonthlyAdd(e)}
            className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Criar Manutenção Mensal — {formatMonthRefLabel(selectedMonth)}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Cadastre o que será executado neste mês nas fazendas, com dia e hora de início e término previsto.
              </p>
            </div>

            {mError && (
              <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2 text-xs font-medium rounded-lg">
                {mError}
              </div>
            )}

            {mSuccess && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
                {mSuccess}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
              <div className="md:col-span-5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  O que irá fazer (Manutenção) <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={mTitle}
                  onChange={(e) => setMTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Fazenda / Unidade
                </label>
                <select
                  value={mUnit}
                  onChange={(e) => setMUnit(e.target.value as PlanUnit)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="JAG">FAZENDA MP JAGUARUANA</option>
                  <option value="LIM">FAZENDA MP LIMOEIRO</option>
                  <option value="AMBAS">Ambas (JAG &amp; LIM)</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Prioridade
                </label>
                <select
                  value={mPriority}
                  onChange={(e) => setMPriority(e.target.value as PlanPriority)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="alta">Alta</option>
                  <option value="media">Média</option>
                  <option value="baixa">Baixa</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Status Inicial
                </label>
                <select
                  value={mStatus}
                  onChange={(e) => setMStatus(e.target.value as PlanStatus)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="pendente">Pendente</option>
                  <option value="em_andamento">Em Andamento</option>
                </select>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Responsável
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={mResponsible}
                  onChange={(e) => setMResponsible(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Dia e Hora do Início
                </label>
                <input
                  type="datetime-local"
                  value={mStartDateTime}
                  onChange={(e) => setMStartDateTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Dia e Hora do Término Previsto
                </label>
                <input
                  type="datetime-local"
                  value={mEndDateTime}
                  onChange={(e) => setMEndDateTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-3 flex items-end">
                <button
                  type="submit"
                  disabled={mSaving}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>{mSaving ? 'Salvando...' : 'Criar Manutenção'}</span>
                </button>
              </div>

              <div className="md:col-span-12">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Detalhamento / Materiais / Observações
                </label>
                <input
                  type="text"
                  maxLength={1500}
                  value={mDetails}
                  onChange={(e) => setMDetails(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: ENVIAR PDF POR E-MAIL */}
      {activeTab === 'email' && (
        <div className="space-y-5">
          {/* Email Settings & Send Bar */}
          <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Envio Automático de Relatórios Mensais em PDF
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Envia automaticamente dois arquivos PDF anexados no mesmo e-mail: um completo com tudo que foi feito e outro com tudo que estava programado para o mês.
                </p>
              </div>

              <div className="shrink-0">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  Mês do Relatório
                </label>
                <input
                  type="month"
                  value={emailMonth}
                  onChange={(e) => {
                    if (e.target.value) setEmailMonth(e.target.value);
                  }}
                  className="px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 dark:text-white dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {emailError && (
              <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-4 py-3 text-xs font-medium rounded-lg space-y-2.5">
                <div>{emailError}</div>

                {unauthorizedDomainHost && (
                  <div className="pt-2.5 border-t border-red-200 dark:border-red-800/60 text-slate-800 dark:text-slate-200 space-y-2 font-normal">
                    <div className="font-semibold">
                      Como liberar o envio automático neste endereço em 2 passos:
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-slate-700 dark:text-slate-300">
                      <li>
                        Copie este domínio:{' '}
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white dark:bg-[#090E1A] border border-slate-300 dark:border-slate-700 font-mono text-[11px] text-slate-900 dark:text-white">
                          <span>{unauthorizedDomainHost}</span>
                          <button
                            type="button"
                            onClick={handleCopyUnauthorizedDomain}
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-sky-400 hover:underline font-sans font-semibold cursor-pointer"
                          >
                            {copiedDomain ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                        </span>
                      </li>
                      <li>
                        Abra o{' '}
                        <a
                          href="https://console.firebase.google.com/project/empyrean-hawk-t8spf/authentication/settings"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sky-700 hover:text-sky-600 dark:text-sky-300 underline dark:hover:text-sky-200 font-semibold"
                        >
                          Firebase Console → Authentication → Settings → Authorized domains
                        </a>{' '}
                        e clique em <strong>Add domain</strong> colando o endereço copiado.
                      </li>
                    </ol>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">
                      Alternativa imediata sem configurar nada: clique em{' '}
                      <strong className="text-slate-900 dark:text-white">
                        Baixar 2 PDFs + Abrir Gmail
                      </strong>{' '}
                      abaixo ou envie pela versão web online do sistema (onde o envio automático SMTP funciona sem login Google).
                    </div>
                  </div>
                )}

                {gmailBlockedHelp && (
                  <div className="pt-2 border-t border-red-200 dark:border-red-800/60 text-slate-800 dark:text-slate-200 space-y-1.5 font-normal">
                    <div>
                      <strong>Como liberar o envio automático para sua conta Google:</strong>
                    </div>
                    <ol className="list-decimal list-inside space-y-1 text-slate-700 dark:text-slate-300">
                      <li>
                        Acesse a Tela de Permissão OAuth do projeto no Google Cloud:{' '}
                        <a
                          href="https://console.cloud.google.com/apis/credentials/consent?project=empyrean-hawk-t8spf"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sky-700 hover:text-sky-600 dark:text-sky-300 underline dark:hover:text-sky-200"
                        >
                          Abrir Console OAuth
                        </a>
                      </li>
                      <li>
                        Em <strong>Usuários de teste (Test users)</strong> → <strong>+ ADD USERS</strong>, adicione o e-mail <strong>@gmail.com</strong> que fará os envios e salve.
                      </li>
                      <li>
                        Ou clique em <strong>Baixar 2 PDFs + Abrir Gmail</strong> ao lado para enviar manualmente sem aguardar liberação.
                      </li>
                    </ol>
                  </div>
                )}
              </div>
            )}

            {emailSuccess && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200 px-4 py-3 text-xs font-medium rounded-lg">
                {emailSuccess}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  E-mail(s) de Destino <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={recipientsInput}
                    onChange={(e) => setRecipientsInput(e.target.value)}
                    placeholder="Ex.: nome@empresa.com"
                    className="flex-1 min-w-0 px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCurrentRecipients}
                    title="Salvar e-mail(s) no histórico"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 dark:text-sky-300 dark:bg-sky-950/50 dark:hover:bg-sky-900/60 dark:border-sky-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Salvar</span>
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  Separe múltiplos destinatários por vírgula. Os e-mails usados ficam salvos abaixo.
                </p>

                {savedRecipients.length > 0 && (
                  <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-[#090E1A]/70 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-600 dark:text-slate-300">
                        Histórico salvo ({savedRecipients.length})
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Clique para selecionar · X para excluir
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-0.5">
                      {savedRecipients.map((savedEmail) => {
                        const targetKey = normalizeEmailKey(savedEmail);
                        const isSelected = parsedRecipients.valid.some(
                          (item) => normalizeEmailKey(item) === targetKey
                        );
                        return (
                          <div
                            key={targetKey}
                            className={`inline-flex items-center max-w-full rounded-md border text-xs transition-colors ${
                              isSelected
                                ? 'border-blue-500 bg-blue-600/10 text-blue-800 dark:border-sky-500 dark:bg-sky-500/15 dark:text-sky-200'
                                : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-500'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleRecipientFromHistory(savedEmail)}
                              title={
                                isSelected
                                  ? 'Remover este e-mail do envio atual'
                                  : 'Adicionar este e-mail ao envio atual'
                              }
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 min-w-0 cursor-pointer"
                            >
                              {isSelected ? (
                                <Check className="w-3 h-3 shrink-0 text-blue-600 dark:text-sky-400" />
                              ) : (
                                <Mail className="w-3 h-3 shrink-0 opacity-60" />
                              )}
                              <span className="truncate">{savedEmail}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRecipientFromHistory(savedEmail)}
                              title={`Excluir ${savedEmail} do histórico`}
                              aria-label={`Excluir ${savedEmail} do histórico`}
                              className="px-1.5 py-1 border-l border-slate-200 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:border-slate-700/80 dark:hover:text-red-400 dark:hover:bg-red-950/50 rounded-r-md transition-colors cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Assunto do E-mail <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={180}
                  value={emailSubject}
                  onChange={(e) => {
                    setSubjectTouched(true);
                    setEmailSubject(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Mensagem no Corpo do E-mail
              </label>
              <textarea
                rows={2}
                maxLength={1500}
                value={emailBodyNote}
                onChange={(e) => setEmailBodyNote(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showAllMonthsInEmail}
                  onChange={(e) => setShowAllMonthsInEmail(e.target.checked)}
                  className="rounded border-slate-300 bg-white dark:border-slate-600 dark:bg-[#090E1A] text-blue-600 focus:ring-blue-500"
                />
                <span>Exibir manutenções de todos os meses (além de {formatMonthRefLabel(emailMonth)})</span>
              </label>

              <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                Selecionados para o relatório:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {selectedDonePlans.length} manutenção(ões)
                </strong>
              </div>
            </div>

            {smtpChecked && isLocalDesktopSmtp && (!isSmtpActive || showLocalSmtpForm) && (
              <div className="bg-slate-50 border border-slate-300 text-slate-900 dark:bg-[#090E1A] dark:border-slate-700 dark:text-slate-100 px-4 py-4 text-xs rounded-xl space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                      <KeyRound className="w-4 h-4 text-blue-600 dark:text-sky-400" />
                      <span>Configurar Envio Direto no Programa (.EXE)</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Salve uma única vez a <strong>Senha de App de 16 caracteres</strong> do Google. Ela fica protegida com criptografia do Windows apenas neste PC e dispensa login Google/localhost.
                    </p>
                  </div>
                  {isSmtpActive && (
                    <button
                      type="button"
                      onClick={() => setShowLocalSmtpForm(false)}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                    >
                      Fechar
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      E-mail remetente (Gmail)
                    </label>
                    <input
                      type="email"
                      value={localSmtpSender}
                      onChange={(e) => setLocalSmtpSender(e.target.value)}
                      placeholder="gestaotimp@gmail.com"
                      className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#111827] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Senha de App do Google (16 caracteres)
                    </label>
                    <div className="relative">
                      <input
                        type={showLocalSmtpPassword ? 'text' : 'password'}
                        value={localSmtpPassword}
                        onChange={(e) => setLocalSmtpPassword(e.target.value)}
                        placeholder="xxxx xxxx xxxx xxxx"
                        autoComplete="new-password"
                        className="w-full pl-3 pr-9 py-2 text-xs text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#111827] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLocalSmtpPassword((v) => !v)}
                        title={showLocalSmtpPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                      >
                        {showLocalSmtpPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-snug max-w-xl">
                    <strong>Não use a senha normal do Gmail.</strong> Ao trocar a senha da conta, o Google cancela as Senhas de App antigas — gere uma nova de 16 caracteres em{' '}
                    <span className="font-mono text-slate-900 dark:text-white">
                      myaccount.google.com/apppasswords
                    </span>{' '}
                    (Verificação em duas etapas ativa).
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {isSmtpActive && (
                      <button
                        type="button"
                        disabled={savingLocalSmtp}
                        onClick={() => void handleClearLocalSmtp()}
                        className="px-3 py-1.5 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-300 dark:text-red-300 dark:bg-red-950/50 dark:border-red-800 rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        Remover deste PC
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={savingLocalSmtp}
                      onClick={() => void handleSaveLocalSmtp()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {savingLocalSmtp ? 'Salvando...' : 'Salvar e Ativar Envio Direto'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {smtpChecked && smtpConfig === null && isLoopbackHost && (
              <div className="bg-amber-50 border border-amber-300 text-amber-950 dark:bg-amber-950/35 dark:border-amber-700/70 dark:text-amber-100 px-4 py-3 text-xs rounded-lg">
                Para ativar o <strong>envio direto dentro do programa (.EXE)</strong> sem precisar de login do Google, atualize o executável uma única vez pelo menu <strong>Gerador .EXE</strong>.
              </div>
            )}

            {smtpChecked && !isSmtpActive && smtpConfig !== null && !isLocalDesktopSmtp && (
              <div className="bg-amber-50 border border-amber-300 text-amber-950 dark:bg-amber-950/35 dark:border-amber-700/70 dark:text-amber-100 px-4 py-3 text-xs rounded-lg space-y-1.5">
                <div className="font-bold">
                  Ativar envio automático direto por {smtpConfig.senderEmail} (sem bloqueio do Google):
                </div>
                <ol className="list-decimal list-inside space-y-1 text-amber-900 dark:text-amber-200/90">
                  <li>
                    Na conta <strong>{smtpConfig.senderEmail}</strong>, ative a{' '}
                    <strong>Verificação em duas etapas</strong> e crie uma{' '}
                    <strong>Senha de app</strong> de 16 caracteres em{' '}
                    <span className="font-mono">myaccount.google.com/apppasswords</span>.
                  </li>
                  <li>
                    No painel <strong>Settings → Secrets</strong> deste projeto, adicione a variável{' '}
                    <code className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-black/40 font-mono">
                      GMAIL_SMTP_APP_PASSWORD
                    </code>{' '}
                    com a senha gerada e recarregue a página.
                  </li>
                </ol>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                {isSmtpActive ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/45 dark:border-emerald-700/70 dark:text-emerald-300 text-xs font-semibold">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Envio direto ativo via{' '}
                        <strong>{smtpConfig?.senderEmail || TI_ADMIN_EMAIL}</strong>{' '}
                        {isLocalDesktopSmtp ? '(no programa)' : '(SMTP)'}
                      </span>
                    </div>
                    {isLocalDesktopSmtp && !showLocalSmtpForm && (
                      <button
                        type="button"
                        onClick={() => setShowLocalSmtpForm(true)}
                        className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white underline cursor-pointer"
                      >
                        Alterar senha SMTP
                      </button>
                    )}
                  </div>
                ) : isLocalDesktopSmtp ? (
                  <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                    Informe a Senha de App do Google acima para enviar direto pelo programa.
                  </div>
                ) : !hasGmailToken ? (
                  <button
                    type="button"
                    disabled={connectingGmail}
                    onClick={() => void handleConnectGmail()}
                    className="inline-flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 disabled:opacity-60 rounded-lg border border-slate-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C.51 42.62 14.62 48 24 48z"
                      />
                    </svg>
                    <span>
                      {connectingGmail
                        ? 'Conectando...'
                        : 'Sign in with Google · Autorizar Envio Gmail'}
                    </span>
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    <span>
                      Gmail pronto para envio via{' '}
                      <strong>{getGmailAuthorizedEmail() || 'conta Google autorizada'}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={connectingGmail}
                      onClick={() => void handleConnectGmail()}
                      className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white underline cursor-pointer"
                    >
                      Trocar conta
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={preparingPdfMedia}
                  onClick={() => void handleDownloadBothAndOpenMailDraft()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {preparingPdfMedia ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>{preparingPdfMedia ? 'Preparando...' : 'Baixar 2 PDFs + Abrir Gmail'}</span>
                </button>

                <button
                  type="button"
                  disabled={sendingEmail || !canAutoSendEmail}
                  onClick={handleRequestSendEmail}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span>{sendingEmail ? 'Enviando...' : 'Enviar os 2 PDFs Automaticamente'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Selection Card: Manutenções (Marcar todas para enviar relatório escrito do que foi feito) */}
          <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Manutenções para Enviar no Relatório (O que Foi Feito)
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Marque as manutenções desejadas ou clique em &ldquo;Marcar todas&rdquo; para incluir o relatório escrito de cada uma no PDF.
                </p>
              </div>

              {selectableReportPlans.length > 0 && (
                <label className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 text-slate-800 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 dark:text-slate-200 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={allVisiblePlansSelected}
                    onChange={toggleSelectAllPlans}
                    className="rounded border-slate-400 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Marcar todas as manutenções ({selectableReportPlans.length})</span>
                </label>
              )}
            </div>

            {selectableReportPlans.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma manutenção encontrada para {formatMonthRefLabel(emailMonth)}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <th className="pb-2 pr-3 w-8">
                        <input
                          type="checkbox"
                          aria-label="Marcar todas as manutenções"
                          checked={allVisiblePlansSelected}
                          onChange={toggleSelectAllPlans}
                          className="rounded border-slate-400 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      </th>
                      <th className="pb-2 pr-3 font-semibold">Manutenção / Unidade</th>
                      <th className="pb-2 pr-3 font-semibold">Status</th>
                      <th className="pb-2 pr-3 font-semibold">O que Foi Feito</th>
                      <th className="pb-2 font-semibold text-right">Editar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {selectableReportPlans.map((p) => {
                      const checked = selectedPlanIdSet.has(p.id);
                      const schedule = formatTargetDateDisplay(p.targetDate);
                      return (
                        <tr
                          key={p.id}
                          className={checked ? 'bg-blue-50/40 dark:bg-blue-950/15' : ''}
                        >
                          <td className="py-2.5 pr-3 align-top">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSinglePlan(p.id)}
                              className="rounded border-slate-400 text-blue-600 focus:ring-blue-500 cursor-pointer mt-0.5"
                            />
                          </td>
                          <td className="py-2.5 pr-3 align-top">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {p.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span>
                                {UNIT_LABELS[p.unit] ?? p.unit}
                                {p.responsible ? ` · Resp.: ${p.responsible}` : ''}
                                {schedule ? ` · ${schedule}` : ''}
                              </span>
                              {(p.attachmentsCount ?? 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setMediaModalPlan(p)}
                                  className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  <span>{p.attachmentsCount} mídia(s)</span>
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                p.status === 'concluido'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : p.status === 'em_andamento'
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {STATUS_LABELS[p.status]}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 align-top text-slate-700 dark:text-slate-300 max-w-md whitespace-pre-wrap">
                            {p.solutionDetails || (
                              <span className="italic text-slate-400 dark:text-slate-500">
                                Sem relatório escrito (use Editar para preencher)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 align-top text-right">
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title="Editar o que foi feito"
                              className="p-1 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 2-Column Attachment Previews */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* PDF 1 Preview */}
            <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      Anexo 1 · Manutenções Realizadas
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                      Relatório do que Foi Feito
                    </h3>
                    <div className="mt-1 text-xs font-mono text-slate-600 dark:text-slate-400">
                      {doneFilenamePreview} ·{' '}
                      <span className="tabular-nums text-slate-900 dark:text-white font-semibold">
                        {selectedDonePlans.length} manutenção(ões)
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={preparingPdfMedia}
                    onClick={() => void handleDownloadDonePdf()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {preparingPdfMedia ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{preparingPdfMedia ? 'Gerando...' : 'Baixar PDF'}</span>
                  </button>
                </div>

                {selectedDonePlans.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800">
                    Marque acima as manutenções que deseja incluir neste relatório.
                  </div>
                ) : (
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <th className="pb-2 pr-3 font-semibold">Origem</th>
                          <th className="pb-2 pr-3 font-semibold">Título</th>
                          <th className="pb-2 font-semibold">Resp.</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {selectedDonePlans.slice(0, 10).map((p) => (
                          <tr key={p.id}>
                            <td className="py-2 pr-3 text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap">
                              Manutenção
                            </td>
                            <td className="py-2 pr-3 text-slate-900 dark:text-white font-medium">{p.title}</td>
                            <td className="py-2 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {p.responsible || 'TI'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {selectedDonePlans.length > 10 && (
                      <div className="pt-2 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        + {selectedDonePlans.length - 10} item(ns) adicionais incluídos no PDF
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* PDF 2 Preview: Tudo que Estava Programado */}
            <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                      Anexo 2 · Programação Mensal
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                      Manutenções Programadas no Mês
                    </h3>
                    <div className="mt-1 text-xs font-mono text-slate-600 dark:text-slate-400">
                      {scheduledFilenamePreview} ·{' '}
                      <span className="tabular-nums text-slate-900 dark:text-white font-semibold">
                        {emailDatasets.scheduledPlans.length} item(ns) ({emailCompletionPct}% finalizado)
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadScheduledPdf}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar PDF</span>
                  </button>
                </div>

                {emailDatasets.scheduledPlans.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800">
                    Nenhuma manutenção programada registrada para {formatMonthRefLabel(emailMonth)}.
                  </div>
                ) : (
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                          <th className="pb-2 pr-3 font-semibold">Unidade</th>
                          <th className="pb-2 pr-3 font-semibold">Programado</th>
                          <th className="pb-2 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {emailDatasets.scheduledPlans.slice(0, 8).map((p) => (
                          <tr key={p.id}>
                            <td className="py-2 pr-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {p.unit === 'JAG'
                                ? 'MP Jaguaruana'
                                : p.unit === 'LIM'
                                ? 'MP Limoeiro'
                                : 'Ambas'}
                            </td>
                            <td className="py-2 pr-3 text-slate-900 dark:text-white font-medium">{p.title}</td>
                            <td
                              className={`py-2 font-semibold whitespace-nowrap ${
                                p.status === 'concluido'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : p.status === 'em_andamento'
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {STATUS_LABELS[p.status]}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {emailDatasets.scheduledPlans.length > 8 && (
                      <div className="pt-2 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        + {emailDatasets.scheduledPlans.length - 8} item(ns) adicionais incluídos no PDF
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Dialog for Sending Email */}
      {confirmEmailOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Confirmar Envio de Relatórios por E-mail
                </h2>
              </div>
              <button
                type="button"
                disabled={sendingEmail}
                onClick={() => setConfirmEmailOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <p className="text-slate-700 dark:text-slate-300 text-xs leading-relaxed">
                {isSmtpActive
                  ? 'Você está prestes a enviar automaticamente um e-mail direto via SMTP do Gmail com os dois relatórios em PDF anexados:'
                  : 'Você está prestes a enviar automaticamente um e-mail pelo Gmail da conta conectada com os dois relatórios em PDF anexados:'}
              </p>

              <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-lg p-3.5 space-y-2 text-xs">
                <div>
                  <span className="text-slate-600 dark:text-slate-400">Remetente: </span>
                  <span className="text-slate-900 dark:text-white font-semibold">
                    {isSmtpActive
                      ? `${smtpConfig?.senderEmail || TI_ADMIN_EMAIL} (SMTP automático)`
                      : getGmailAuthorizedEmail() || userEmail || 'Conta Google conectada'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 dark:text-slate-400">Para: </span>
                  <span className="text-slate-900 dark:text-white font-semibold">
                    {parsedRecipients.valid.join(', ')}
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 dark:text-slate-400">Assunto: </span>
                  <span className="text-slate-900 dark:text-white">{emailSubject}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="text-emerald-700 dark:text-emerald-300 font-mono">
                    1. {doneFilenamePreview} ({selectedDonePlans.length} manutenção(ões))
                  </div>
                  <div className="text-amber-700 dark:text-amber-300 font-mono">
                    2. {scheduledFilenamePreview} ({emailDatasets.scheduledPlans.length} programadas)
                  </div>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={sendingEmail}
                  onClick={() => setConfirmEmailOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={sendingEmail}
                  onClick={() => void handleConfirmSendEmail()}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingEmail ? 'Enviando...' : 'Confirmar e Enviar'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Concluir / Finalizar Manutenção */}
      {concludeModalPlan && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Finalizar Manutenção
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  {concludeModalPlan.title}
                </p>
              </div>
              <button
                type="button"
                disabled={concludingSaving}
                onClick={() => setConcludeModalPlan(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  O que foi feito
                </label>
                <textarea
                  rows={4}
                  maxLength={2000}
                  autoFocus
                  value={concludeDetails}
                  onChange={(e) => setConcludeDetails(e.target.value)}
                  placeholder="Descreva o serviço executado para constar no relatório PDF e e-mail..."
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Fotos e Vídeos da Execução (Opcional)
                </label>
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-300 dark:text-sky-300 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 dark:border-sky-700 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Anexar Fotos / Vídeos</span>
                  <input
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = e.target.files ? Array.from(e.target.files) : [];
                      e.target.value = '';
                      if (files.length > 0) {
                        setPendingConcludeFiles((prev) => [...prev, ...files].slice(0, 15));
                      }
                    }}
                  />
                </label>
                {pendingConcludeFiles.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {pendingConcludeFiles.map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <span className="truncate max-w-[180px]">{f.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingConcludeFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {concludeError && (
                <div className="text-xs font-medium text-rose-700 dark:text-rose-300">
                  {concludeError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={concludingSaving}
                  onClick={() => setConcludeModalPlan(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={concludingSaving}
                  onClick={() => void handleConfirmConclude()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{concludingSaving ? 'Finalizando...' : 'Confirmar e Ir para Finalizado'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Add / Edit Manutenção */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPlan ? 'Editar Manutenção' : 'Nova Manutenção'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitModal(e)}
              className="p-5 overflow-y-auto space-y-4"
            >
              {formError && (
                <div className="bg-red-50 border border-red-300 text-red-900 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Título <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Categoria
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as PlanCategory)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="manutencao">Manutenção</option>
                    <option value="planejamento">Planejamento</option>
                    <option value="planejamento_mensal">Programação Mensal</option>
                    <option value="solucao">Solução Técnica</option>
                    <option value="melhoria">Melhoria</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Unidade
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as PlanUnit)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="AMBAS">Ambas (JAG &amp; LIM)</option>
                    <option value="JAG">FAZENDA MP JAGUARUANA</option>
                    <option value="LIM">FAZENDA MP LIMOEIRO</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Prioridade
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as PlanPriority)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="alta">Alta</option>
                    <option value="media">Média</option>
                    <option value="baixa">Baixa</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as PlanStatus)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  >
                    <option value="pendente">Pendente</option>
                    <option value="em_andamento">Em Andamento</option>
                    <option value="concluido">Finalizado</option>
                    <option value="arquivado">Arquivado</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Responsável
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={responsible}
                    onChange={(e) => setResponsible(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Mês de Referência
                  </label>
                  <input
                    type="month"
                    value={monthRef}
                    onChange={(e) => setMonthRef(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Dia e Hora do Início
                  </label>
                  <input
                    type="datetime-local"
                    value={startDateTime}
                    onChange={(e) => {
                      setStartDateTime(e.target.value);
                      setLegacyTargetDate('');
                    }}
                    className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Dia e Hora do Término Previsto
                  </label>
                  <input
                    type="datetime-local"
                    value={endDateTime}
                    onChange={(e) => {
                      setEndDateTime(e.target.value);
                      setLegacyTargetDate('');
                    }}
                    className="w-full px-3 py-2 text-sm font-mono text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                {legacyTargetDate && !startDateTime && !endDateTime && (
                  <div className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-400">
                    Prazo anterior registrado: <span className="font-mono">{legacyTargetDate}</span> (selecione início e término acima para atualizar)
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Escopo / Cenário / O que Fazer
                </label>
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={problemDescription}
                  onChange={(e) => setProblemDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Solução / O que Foi Feito
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={solutionDetails}
                  onChange={(e) => setSolutionDetails(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Fotos e Vídeos (Evidências)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {editingPlan ? (
                    <button
                      type="button"
                      onClick={() => setMediaModalPlan(editingPlan)}
                      className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-300 dark:text-sky-300 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 dark:border-sky-700 rounded-lg cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>
                        {(editingPlan.attachmentsCount ?? 0) > 0
                          ? `Gerenciar Fotos / Vídeos (${editingPlan.attachmentsCount})`
                          : 'Abrir Galeria de Fotos / Vídeos'}
                      </span>
                    </button>
                  ) : (
                    <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 border border-sky-300 dark:text-sky-300 dark:bg-sky-950/40 dark:hover:bg-sky-900/50 dark:border-sky-700 rounded-lg cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Selecionar Fotos / Vídeos</span>
                      <input
                        type="file"
                        accept="image/*,video/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const files = e.target.files ? Array.from(e.target.files) : [];
                          e.target.value = '';
                          if (files.length > 0) {
                            setPendingCreateFiles((prev) => [...prev, ...files].slice(0, 15));
                          }
                        }}
                      />
                    </label>
                  )}
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Fotos vão no PDF; vídeos curtos vão anexados no e-mail.
                  </span>
                </div>
                {!editingPlan && pendingCreateFiles.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {pendingCreateFiles.map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                      >
                        <span className="truncate max-w-[180px]">{f.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingCreateFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-300 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {mediaModalPlan && (
        <PlanMediaModal
          plan={mediaModalPlan}
          isAdmin={isAdmin}
          onClose={() => setMediaModalPlan(null)}
          onAttachmentsChanged={(planId, nextItems) => {
            setPlanMediaCache((prev) => ({ ...prev, [planId]: nextItems }));
          }}
        />
      )}
    </div>
  );
}
