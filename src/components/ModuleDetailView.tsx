import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Minus,
  Pencil,
  Plus,
  Terminal,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  TONER_STOCK_MODULE_DEF,
  type ColumnDefinition,
  type ModuleDefinition,
  type ModuleId,
} from '../data/modulesConfig';
import type { TiRecord, TiRecordInput } from '../services/tiRecordsService';
import {
  classifyOfficeRecord,
  extractDvrTabs,
  extractLoginTabs,
  extractOfficeFamilyTabs,
  getCameraDvrCode,
  getCameraPrefillForGroup,
  getLoginTabKey,
  getModuleGroupAndSort,
  getRadioBrand,
  getRecordUnitCode,
  getSectionAddConfig,
  isDvrSummaryRow,
  normalizeOfficeRowFields,
} from '../utils/moduleOrganizers';
import { extractIpDetails, IpActionModal, type IpTarget } from './IpActionModal';

interface ModuleDetailViewProps {
  moduleDef: ModuleDefinition;
  records: TiRecord[];
  onBackToMenu: () => void;
  onAddRecord: (prefillDraft?: Partial<TiRecordInput>) => void;
  onEditRecord: (record: TiRecord) => void;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onReorderRecords: (updates: { id: string; sortOrder: number }[]) => Promise<void>;
  onQuickPatchRecord: (
    recordId: string,
    patch: Partial<
      Pick<
        TiRecord,
        'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'notes' | 'status' | 'sortOrder'
      >
    >
  ) => Promise<void>;
  onBatchPatchRecords: (
    ops: {
      id: string;
      patch: Partial<
        Pick<
          TiRecord,
          'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8' | 'notes' | 'status' | 'sortOrder'
        >
      >;
    }[]
  ) => Promise<void>;
  onOpenImport: (targetModuleId?: ModuleId) => void;
  initialSubTab?: string;
  isAdmin: boolean;
}

const SHOW_PASSWORDS_STORAGE_KEY = 'mp_ti_show_passwords';

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export function ModuleDetailView({
  moduleDef,
  records,
  onAddRecord,
  onEditRecord,
  onDeleteRecord,
  onReorderRecords,
  onQuickPatchRecord,
  onBatchPatchRecords,
  onOpenImport,
  initialSubTab,
}: ModuleDetailViewProps) {
  const [subTab, setSubTab] = useState<string>('');
  const [showPasswords, setShowPasswords] = useState(() =>
    readStoredBoolean(SHOW_PASSWORDS_STORAGE_KEY, false)
  );
  const [revealedRowIds, setRevealedRowIds] = useState<Record<string, boolean>>({});
  const [copiedCellKey, setCopiedCellKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [unlockedRowId, setUnlockedRowId] = useState<string | null>(null);
  const [optimisticSortMap, setOptimisticSortMap] = useState<Record<string, number> | null>(null);
  const optimisticSortMapRef = useRef<Record<string, number> | null>(null);
  const reorderQueueRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightReorderCountRef = useRef(0);
  const unlockedRowRef = useRef<HTMLTableRowElement | null>(null);
  const [patchingQtyId, setPatchingQtyId] = useState<string | null>(null);
  const [selectedIpTarget, setSelectedIpTarget] = useState<IpTarget | null>(null);
  const [editingFamilyGroupTitle, setEditingFamilyGroupTitle] = useState<string | null>(null);
  const [editingFamilyName, setEditingFamilyName] = useState('');
  const [savingFamilyRename, setSavingFamilyRename] = useState(false);

  useEffect(() => {
    setUnlockedRowId(null);
    setConfirmDeleteId(null);
    setEditingFamilyGroupTitle(null);
    setEditingFamilyName('');
    optimisticSortMapRef.current = null;
    setOptimisticSortMap(null);
    setSubTab(initialSubTab || '');
  }, [moduleDef.id, initialSubTab]);

  const toggleShowPasswords = () => {
    setShowPasswords((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_PASSWORDS_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  const toggleRowSecret = (cellKey: string) => {
    setRevealedRowIds((prev) => ({
      ...prev,
      [cellKey]: !prev[cellKey],
    }));
  };

  // Module-specific Sub-Tab definitions
  const dvrTabs = useMemo(() => {
    if (moduleDef.id !== 'cameras') return [];
    return extractDvrTabs(records);
  }, [moduleDef.id, records]);

  const hasOtherCameras = useMemo(() => {
    if (moduleDef.id !== 'cameras') return false;
    return records.some((r) => !getCameraDvrCode(r));
  }, [moduleDef.id, records]);

  const officeFamilyTabs = useMemo(() => {
    if (moduleDef.id !== 'office') return [];
    return extractOfficeFamilyTabs(records);
  }, [moduleDef.id, records]);

  const loginTabs = useMemo(() => {
    if (moduleDef.id !== 'logins') return [];
    return extractLoginTabs(records);
  }, [moduleDef.id, records]);

  const macCounts = useMemo(() => {
    if (moduleDef.id !== 'macs') return null;
    let jag = 0;
    let lim = 0;
    for (const r of records) {
      const code = getRecordUnitCode('macs', r);
      if (code === 'JAG') jag++;
      else if (code === 'LIM') lim++;
    }
    return { jag, lim, total: records.length };
  }, [moduleDef.id, records]);

  const printerCounts = useMemo(() => {
    if (moduleDef.id !== 'impressoras') return null;
    let jag = 0;
    let lim = 0;
    let toners = 0;
    for (const r of records) {
      if (r.moduleId === 'estoque_toners') {
        toners++;
      } else {
        const code = getRecordUnitCode('impressoras', r);
        if (code === 'JAG') jag++;
        else if (code === 'LIM') lim++;
      }
    }
    return { jag, lim, toners };
  }, [moduleDef.id, records]);

  const radioCounts = useMemo(() => {
    if (moduleDef.id !== 'radios_comunicadores') return null;
    let jag = 0;
    let lim = 0;
    for (const r of records) {
      const code = getRecordUnitCode('radios_comunicadores', r);
      if (code === 'JAG') jag++;
      else if (code === 'LIM') lim++;
    }
    return { jag, lim, total: records.length };
  }, [moduleDef.id, records]);

  // Active sub-tab resolution
  const activeCameraTab = useMemo(() => {
    if (moduleDef.id !== 'cameras') return '';
    if (subTab === 'OUTRAS' && hasOtherCameras) return 'OUTRAS';
    if (subTab && dvrTabs.some((t) => t.id === subTab)) return subTab;
    return dvrTabs[0]?.id || (hasOtherCameras ? 'OUTRAS' : '');
  }, [moduleDef.id, subTab, dvrTabs, hasOtherCameras]);

  const activeMacTab = useMemo(() => {
    if (moduleDef.id !== 'macs') return 'JAG';
    if (subTab === 'JAG' || subTab === 'LIM') return subTab;
    return 'JAG';
  }, [moduleDef.id, subTab]);

  const activePrinterTab = useMemo(() => {
    if (moduleDef.id !== 'impressoras') return 'JAG';
    if (subTab === 'JAG' || subTab === 'LIM' || subTab === 'TONERS') {
      return subTab;
    }
    return 'JAG';
  }, [moduleDef.id, subTab]);

  const activeRadioTab = useMemo(() => {
    if (moduleDef.id !== 'radios_comunicadores') return 'JAG';
    if (subTab === 'JAG' || subTab === 'LIM') return subTab;
    return 'JAG';
  }, [moduleDef.id, subTab]);

  const activeOfficeTab = useMemo(() => {
    if (moduleDef.id !== 'office') return '';
    if (subTab && officeFamilyTabs.some((t) => t.key === subTab)) return subTab;
    return officeFamilyTabs[0]?.key || '';
  }, [moduleDef.id, subTab, officeFamilyTabs]);

  const activeLoginTab = useMemo(() => {
    if (moduleDef.id !== 'logins') return '';
    if (subTab && loginTabs.some((t) => t.key === subTab)) return subTab;
    return loginTabs[0]?.key || '';
  }, [moduleDef.id, subTab, loginTabs]);

  // Switch active schema to TONER_STOCK_MODULE_DEF when on Estoque de Toners tab
  const effectiveModuleDef = useMemo(() => {
    if (moduleDef.id === 'impressoras' && activePrinterTab === 'TONERS') {
      return TONER_STOCK_MODULE_DEF;
    }
    return moduleDef;
  }, [moduleDef, activePrinterTab]);

  // Scope records strictly to the active module (separates impressoras vs estoque_toners)
  const moduleScopeRecords = useMemo(() => {
    if (moduleDef.id === 'impressoras') {
      if (activePrinterTab === 'TONERS') {
        return records.filter((r) => r.moduleId === 'estoque_toners');
      }
      return records.filter((r) => r.moduleId === 'impressoras');
    }
    return records;
  }, [moduleDef.id, activePrinterTab, records]);

  const effectiveScopeRecords = useMemo(() => {
    if (!optimisticSortMap) return moduleScopeRecords;
    return moduleScopeRecords.map((r) =>
      optimisticSortMap[r.id] !== undefined
        ? { ...r, sortOrder: optimisticSortMap[r.id] }
        : r
    );
  }, [moduleScopeRecords, optimisticSortMap]);

  const hasSecrets = useMemo(
    () => effectiveModuleDef.columns.some((c) => c.secret),
    [effectiveModuleDef.columns]
  );

  const { filteredRecords, getGroupTitle } = useMemo(() => {
    const base = effectiveScopeRecords.filter((rec) => {
      // Sub-tab filtering
      if (moduleDef.id === 'cameras' && activeCameraTab) {
        const dvrCode = getCameraDvrCode(rec);
        if (activeCameraTab === 'OUTRAS') {
          if (dvrCode) return false;
        } else if (dvrCode !== activeCameraTab || isDvrSummaryRow(rec)) {
          return false;
        }
      } else if (moduleDef.id === 'macs') {
        if (getRecordUnitCode('macs', rec) !== activeMacTab) return false;
      } else if (
        moduleDef.id === 'impressoras' &&
        (activePrinterTab === 'JAG' || activePrinterTab === 'LIM')
      ) {
        if (getRecordUnitCode('impressoras', rec) !== activePrinterTab) return false;
      } else if (moduleDef.id === 'radios_comunicadores') {
        if (getRecordUnitCode('radios_comunicadores', rec) !== activeRadioTab) return false;
      } else if (moduleDef.id === 'office' && activeOfficeTab) {
        if (classifyOfficeRecord(rec).familyKey !== activeOfficeTab) return false;
      } else if (moduleDef.id === 'logins' && activeLoginTab) {
        if (getLoginTabKey(rec) !== activeLoginTab) return false;
      }

      return true;
    });

    const grouped = getModuleGroupAndSort(effectiveModuleDef.id, base);
    return {
      filteredRecords: grouped.sorted,
      getGroupTitle: grouped.getGroupTitle,
    };
  }, [
    effectiveScopeRecords,
    effectiveModuleDef.id,
    moduleDef.id,
    activeCameraTab,
    activeMacTab,
    activePrinterTab,
    activeRadioTab,
    activeOfficeTab,
    activeLoginTab,
  ]);

  const activeDvrTabInfo = useMemo(() => {
    if (moduleDef.id !== 'cameras' || !activeCameraTab || activeCameraTab === 'OUTRAS') {
      return null;
    }
    return dvrTabs.find((t) => t.id === activeCameraTab) || null;
  }, [moduleDef.id, activeCameraTab, dvrTabs]);

  const activeOfficeTabInfo = useMemo(() => {
    if (moduleDef.id !== 'office' || !activeOfficeTab) return null;
    return officeFamilyTabs.find((t) => t.key === activeOfficeTab) || null;
  }, [moduleDef.id, activeOfficeTab, officeFamilyTabs]);

  const activeLoginTabInfo = useMemo(() => {
    if (moduleDef.id !== 'logins' || !activeLoginTab) return null;
    return loginTabs.find((t) => t.key === activeLoginTab) || null;
  }, [moduleDef.id, activeLoginTab, loginTabs]);

  const primaryAddConfig = useMemo<{
    label: string;
    prefill: Partial<TiRecordInput>;
  }>(() => {
    if (moduleDef.id === 'cameras') {
      if (activeDvrTabInfo) {
        return {
          label: `Adicionar Câmera (${activeDvrTabInfo.dvrCode})`,
          prefill: getCameraPrefillForGroup(activeDvrTabInfo.dvrCode, moduleScopeRecords),
        };
      }
      return { label: 'Adicionar DVR / Câmera', prefill: {} };
    }
    if (moduleDef.id === 'impressoras') {
      if (activePrinterTab === 'TONERS') {
        return {
          label: 'Adicionar Toner',
          prefill: { moduleId: 'estoque_toners', c3: '1', c5: '1' },
        };
      }
      if (activePrinterTab === 'JAG') {
        return { label: 'Adicionar Impressora (JAG)', prefill: { c4: 'JAG' } };
      }
      if (activePrinterTab === 'LIM') {
        return { label: 'Adicionar Impressora (LIM)', prefill: { c4: 'LIM' } };
      }
      return { label: 'Adicionar Impressora', prefill: {} };
    }
    if (moduleDef.id === 'macs') {
      if (activeMacTab === 'JAG') {
        return { label: 'Adicionar MAC (JAG)', prefill: { c4: 'JAG' } };
      }
      if (activeMacTab === 'LIM') {
        return { label: 'Adicionar MAC (LIM)', prefill: { c4: 'LIM' } };
      }
      return { label: 'Adicionar MAC', prefill: {} };
    }
    if (moduleDef.id === 'radios_comunicadores') {
      if (activeRadioTab === 'JAG') {
        return { label: 'Adicionar Rádio (JAG)', prefill: { c6: 'JAG' } };
      }
      if (activeRadioTab === 'LIM') {
        return { label: 'Adicionar Rádio (LIM)', prefill: { c6: 'LIM' } };
      }
      return { label: 'Adicionar Rádio', prefill: {} };
    }
    if (moduleDef.id === 'office') {
      if (activeOfficeTabInfo) {
        return {
          label: `Adicionar em ${activeOfficeTabInfo.label}`,
          prefill: { c3: activeOfficeTabInfo.familyValue, c6: 'Atualizado' },
        };
      }
      return { label: 'Adicionar Conta Office', prefill: { c6: 'Atualizado' } };
    }
    if (moduleDef.id === 'logins') {
      if (activeLoginTabInfo) {
        return {
          label: activeLoginTabInfo.addLabel,
          prefill: { c5: activeLoginTabInfo.defaultCategoryLabel },
        };
      }
      return { label: 'Adicionar Equipamento', prefill: {} };
    }
    if (moduleDef.id === 'pontos') return { label: 'Adicionar Ponto Control iD', prefill: {} };
    if (moduleDef.id === 'equipamentos') return { label: 'Adicionar Equipamento', prefill: {} };
    if (moduleDef.id === 'emails_celulares') return { label: 'Adicionar E-mail Celular', prefill: {} };
    if (moduleDef.id === 'drives') return { label: 'Adicionar Drive', prefill: {} };
    if (moduleDef.id === 'ramais') return { label: 'Adicionar Ramal', prefill: {} };
    if (moduleDef.id === 'notebooks') return { label: 'Adicionar Notebook / Periférico', prefill: {} };
    if (moduleDef.id === 'tablets') return { label: 'Adicionar Tablet', prefill: {} };
    return { label: 'Novo Registro', prefill: {} };
  }, [
    moduleDef.id,
    activeDvrTabInfo,
    activePrinterTab,
    activeMacTab,
    activeRadioTab,
    activeOfficeTabInfo,
    activeLoginTabInfo,
    moduleScopeRecords,
  ]);

  const tonerTotals = useMemo(() => {
    if (effectiveModuleDef.id !== 'estoque_toners') return null;
    let totalUnits = 0;
    let lowStockCount = 0;
    for (const r of filteredRecords) {
      const qty = parseInt(r.c3, 10) || 0;
      const min = parseInt(r.c5, 10) || 0;
      totalUnits += qty;
      if ((min > 0 && qty <= min) || r.status !== 'normal') {
        lowStockCount++;
      }
    }
    return {
      modelsCount: filteredRecords.length,
      totalUnits,
      lowStockCount,
    };
  }, [effectiveModuleDef.id, filteredRecords]);

  const handleCopy = async (text: string, cellKey: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCellKey(cellKey);
      window.setTimeout(() => {
        setCopiedCellKey((curr) => (curr === cellKey ? null : curr));
      }, 1600);
    } catch {
      // Clipboard restricted
    }
  };

  const moveUnlockedRecord = useCallback(
    (rec: TiRecord, targetRec: TiRecord) => {
      if (rec.id === targetRec.id) return;

      const currentOptimistic = optimisticSortMapRef.current;
      const latestScope = currentOptimistic
        ? moduleScopeRecords.map((r) =>
            currentOptimistic[r.id] !== undefined
              ? { ...r, sortOrder: currentOptimistic[r.id] }
              : r
          )
        : moduleScopeRecords;

      const { sorted: fullSorted, getGroupTitle: getGroup } = getModuleGroupAndSort(
        effectiveModuleDef.id,
        latestScope
      );
      if (getGroup(rec) !== getGroup(targetRec)) return;

      const posA = fullSorted.findIndex((r) => r.id === rec.id);
      const posB = fullSorted.findIndex((r) => r.id === targetRec.id);
      if (posA < 0 || posB < 0 || posA === posB) return;

      const reordered = [...fullSorted];
      const [moved] = reordered.splice(posA, 1);
      reordered.splice(posB, 0, moved);

      const serverSortById = new Map(moduleScopeRecords.map((r) => [r.id, r.sortOrder]));
      const nextSortMap: Record<string, number> = {};
      const updates: { id: string; sortOrder: number }[] = [];

      reordered.forEach((item, idx) => {
        const nextOrder = idx + 1;
        nextSortMap[item.id] = nextOrder;
        if (serverSortById.get(item.id) !== nextOrder) {
          updates.push({ id: item.id, sortOrder: nextOrder });
        }
      });

      optimisticSortMapRef.current = nextSortMap;
      setOptimisticSortMap(nextSortMap);

      if (updates.length === 0) return;

      inFlightReorderCountRef.current += 1;
      reorderQueueRef.current = reorderQueueRef.current
        .catch(() => {})
        .then(async () => {
          await onReorderRecords(updates);
        })
        .finally(() => {
          inFlightReorderCountRef.current = Math.max(0, inFlightReorderCountRef.current - 1);
          if (inFlightReorderCountRef.current === 0) {
            window.setTimeout(() => {
              if (inFlightReorderCountRef.current === 0) {
                optimisticSortMapRef.current = null;
                setOptimisticSortMap(null);
              }
            }, 450);
          }
        });
    },
    [effectiveModuleDef.id, moduleScopeRecords, onReorderRecords]
  );

  useEffect(() => {
    const map = optimisticSortMapRef.current;
    if (!map || inFlightReorderCountRef.current > 0) return;
    const allSynced = moduleScopeRecords.every(
      (r) => map[r.id] === undefined || r.sortOrder === map[r.id]
    );
    if (allSynced) {
      optimisticSortMapRef.current = null;
      setOptimisticSortMap(null);
    }
  }, [moduleScopeRecords]);

  const unlockedIdx = useMemo(
    () => (unlockedRowId ? filteredRecords.findIndex((r) => r.id === unlockedRowId) : -1),
    [filteredRecords, unlockedRowId]
  );
  const unlockedRecord = unlockedIdx >= 0 ? filteredRecords[unlockedIdx] : null;
  const unlockedGroupTitle = unlockedRecord ? getGroupTitle(unlockedRecord) : null;

  useEffect(() => {
    if (unlockedRowId && unlockedRowRef.current) {
      unlockedRowRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [unlockedRowId, unlockedIdx]);

  useEffect(() => {
    if (!unlockedRecord) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (selectedIpTarget) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'ArrowUp') {
        if (
          unlockedIdx > 0 &&
          getGroupTitle(filteredRecords[unlockedIdx - 1]) === unlockedGroupTitle
        ) {
          e.preventDefault();
          moveUnlockedRecord(unlockedRecord, filteredRecords[unlockedIdx - 1]);
        }
      } else if (e.key === 'ArrowDown') {
        if (
          unlockedIdx < filteredRecords.length - 1 &&
          getGroupTitle(filteredRecords[unlockedIdx + 1]) === unlockedGroupTitle
        ) {
          e.preventDefault();
          moveUnlockedRecord(unlockedRecord, filteredRecords[unlockedIdx + 1]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setUnlockedRowId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    unlockedRecord,
    unlockedIdx,
    unlockedGroupTitle,
    filteredRecords,
    getGroupTitle,
    moveUnlockedRecord,
    selectedIpTarget,
  ]);

  const handleAdjustTonerQty = async (rec: TiRecord, delta: number) => {
    const current = parseInt(rec.c3, 10) || 0;
    const next = Math.max(0, current + delta);
    if (next === current) return;
    setPatchingQtyId(rec.id);
    try {
      await onQuickPatchRecord(rec.id, { c3: String(next) });
    } finally {
      setPatchingQtyId(null);
    }
  };

  const handleStartEditOfficeFamily = (groupTitle: string) => {
    const match = moduleScopeRecords.find(
      (r) => classifyOfficeRecord(r).groupTitle === groupTitle
    );
    let initialName = '';
    if (match) {
      const info = classifyOfficeRecord(match);
      if (
        info.familyKey !== 'outras' &&
        info.familyKey !== 'vagas' &&
        info.familyDisplayName !== '-'
      ) {
        initialName = info.familyDisplayName;
      }
    } else {
      const famMatch = groupTitle.match(/^FAMÍLIA\s*—\s*(.+)$/i);
      const raw = famMatch?.[1]?.trim() || '';
      if (raw && raw !== '-') {
        initialName = raw.toLowerCase().replace(/(?:^|\s)\S/g, (ch) => ch.toUpperCase());
      }
    }
    setEditingFamilyGroupTitle(groupTitle);
    setEditingFamilyName(initialName);
  };

  const handleSaveOfficeFamilyName = async (oldGroupTitle: string) => {
    const trimmed = editingFamilyName.trim();
    if (!trimmed || savingFamilyRename) return;

    const cleanName = trimmed.replace(/^fam[ií]lia\s*[:\-–]?\s*/i, '').trim() || trimmed;
    const targetRecords = moduleScopeRecords.filter(
      (r) => classifyOfficeRecord(r).groupTitle === oldGroupTitle
    );

    if (targetRecords.length === 0) {
      setEditingFamilyGroupTitle(null);
      setEditingFamilyName('');
      return;
    }

    setSavingFamilyRename(true);
    try {
      await onBatchPatchRecords(
        targetRecords.map((rec) => {
          const normFields = normalizeOfficeRowFields(rec);
          return {
            id: rec.id,
            patch: {
              c1: normFields.c1,
              c2: normFields.c2,
              c3: cleanName,
              c4: normFields.c4,
              c6: normFields.c6,
            },
          };
        })
      );

      if (activeOfficeTab) {
        const nextKey = cleanName
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .trim();
        if (nextKey) {
          setSubTab(nextKey);
        }
      }
      setEditingFamilyGroupTitle(null);
      setEditingFamilyName('');
    } finally {
      setSavingFamilyRename(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      ...effectiveModuleDef.columns.map((c) => c.label),
      ...(effectiveModuleDef.hasStatusSelector ? ['Status'] : []),
      effectiveModuleDef.notesLabel || 'Observações',
    ];

    const escapeCsv = (val: string) => {
      const s = String(val ?? '');
      if (s.includes(';') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const lines = [
      headers.map(escapeCsv).join(';'),
      ...filteredRecords.map((rec) => {
        const displayFields =
          moduleDef.id === 'office'
            ? { ...rec, ...normalizeOfficeRowFields(rec) }
            : rec;
        const cols = effectiveModuleDef.columns.map((c) => displayFields[c.key] || '');
        if (effectiveModuleDef.hasStatusSelector) {
          cols.push(rec.status);
        }
        cols.push(rec.notes || '');
        return cols.map(escapeCsv).join(';');
      }),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meri-pobo-${effectiveModuleDef.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const confirmAndDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteRecord(id);
      setConfirmDeleteId(null);
      if (unlockedRowId === id) setUnlockedRowId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const isUrlValue = (val: string) =>
    val.startsWith('http://') ||
    val.startsWith('https://') ||
    /^[a-z0-9.-]+\.(com|com\.br|co|cloud|io)(\/|$)/i.test(val);

  const normalizeHref = (val: string) =>
    val.startsWith('http://') || val.startsWith('https://') ? val : `https://${val}`;

  const renderCellContent = (rec: TiRecord, col: ColumnDefinition, isAlert: boolean) => {
    const displaySource =
      moduleDef.id === 'office'
        ? { ...rec, ...normalizeOfficeRowFields(rec) }
        : rec;
    const rawVal = displaySource[col.key] || '';
    const cellKey = `${rec.id}-${col.key}`;
    const isCopied = copiedCellKey === cellKey;

    // Inline -/+ stepper for Toner Stock quantity (c3)
    if (effectiveModuleDef.id === 'estoque_toners' && col.key === 'c3') {
      const qty = parseInt(rawVal, 10) || 0;
      const min = parseInt(rec.c5, 10) || 0;
      const isLow = min > 0 && qty <= min;
      const busy = patchingQtyId === rec.id;
      return (
        <div className="inline-flex items-center justify-center gap-1.5 w-full">
          <button
            type="button"
            disabled={busy || qty <= 0}
            onClick={() => void handleAdjustTonerQty(rec, -1)}
            title="Diminuir 1 unidade"
            className="p-1 text-slate-700 hover:text-slate-950 bg-white border border-slate-300 hover:border-slate-400 dark:text-slate-300 dark:hover:text-white dark:bg-[#090E1A] dark:border-slate-700 dark:hover:border-slate-500 disabled:opacity-40 rounded cursor-pointer"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span
            className={`min-w-[28px] text-center font-sans text-sm font-bold tabular-nums ${
              isLow ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {qty}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAdjustTonerQty(rec, 1)}
            title="Adicionar 1 unidade"
            className="p-1 text-slate-700 hover:text-slate-950 bg-white border border-slate-300 hover:border-slate-400 dark:text-slate-300 dark:hover:text-white dark:bg-[#090E1A] dark:border-slate-700 dark:hover:border-slate-500 disabled:opacity-40 rounded cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      );
    }

    if (!rawVal) {
      return <span className="text-slate-400 dark:text-slate-600 select-none">—</span>;
    }

    if (col.secret) {
      const isRevealed = showPasswords || Boolean(revealedRowIds[cellKey]);
      return (
        <div className="flex items-center justify-between gap-2 min-w-[155px]">
          <span
            className={`font-sans text-[13px] truncate max-w-[190px] ${
              isAlert ? 'text-red-800 dark:text-red-300 font-semibold' : 'text-slate-800 dark:text-slate-200'
            }`}
            title={isRevealed ? rawVal : 'Senha oculta'}
          >
            {isRevealed ? rawVal : '••••••••••'}
          </span>
          <div className="inline-flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => toggleRowSecret(cellKey)}
              title={isRevealed ? 'Ocultar senha' : 'Mostrar senha'}
              className="p-1 text-slate-500 hover:text-amber-600 dark:text-slate-400 dark:hover:text-amber-300 rounded transition-colors cursor-pointer"
            >
              {isRevealed ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy(rawVal, cellKey)}
              title="Copiar senha"
              className="p-1 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded transition-colors cursor-pointer"
            >
              {isCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      );
    }

    const ipDetails = !col.secret ? extractIpDetails(rawVal) : null;
    if (ipDetails) {
      const activeGreenClass = !isAlert
        ? 'text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300 font-semibold'
        : 'text-red-700 hover:text-red-600 dark:text-red-300 dark:hover:text-red-200 font-bold';

      return (
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() =>
              setSelectedIpTarget({
                label: displaySource.c1 || effectiveModuleDef.title,
                rawValue: rawVal,
                ip: ipDetails.ip,
                webTarget: ipDetails.webTarget,
                status: rec.status,
              })
            }
            title="Clique para ping -t ou acessar via web"
            className={`font-sans text-[13px] tabular-nums underline decoration-dotted underline-offset-4 transition-colors cursor-pointer text-left truncate max-w-[170px] inline-flex items-center gap-1.5 ${activeGreenClass}`}
          >
            <span className="truncate">{rawVal}</span>
            <Terminal className="w-3 h-3 opacity-60 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => void handleCopy(ipDetails.ip, cellKey)}
            title="Copiar IP"
            className="p-1 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 rounded transition-colors shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      );
    }

    if (col.url && isUrlValue(rawVal)) {
      return (
        <div className="flex items-center justify-between gap-1.5">
          <a
            href={normalizeHref(rawVal)}
            target="_blank"
            rel="noopener noreferrer"
            className="font-sans text-[13px] text-sky-700 hover:text-sky-600 dark:text-sky-400 dark:hover:text-sky-300 underline underline-offset-2 truncate max-w-[190px] inline-flex items-center gap-1"
            title={rawVal}
          >
            <span className="truncate">{rawVal}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
          <button
            type="button"
            onClick={() => void handleCopy(rawVal, cellKey)}
            title="Copiar endereço"
            className="p-1 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded transition-colors shrink-0 cursor-pointer"
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      );
    }

    const radioBrand =
      moduleDef.id === 'radios_comunicadores' && col.key === 'c2'
        ? getRadioBrand(rec)
        : null;

    return (
      <div className="flex items-center justify-between gap-1.5">
        <span
          className={`font-sans text-[13px] ${col.numeric ? 'tabular-nums' : ''} ${
            radioBrand === 'motorola'
              ? 'inline-flex items-center px-2 py-0.5 rounded bg-sky-100 border border-sky-300 text-sky-800 dark:bg-sky-500/15 dark:border-sky-500/35 dark:text-sky-300 font-semibold text-xs'
              : radioBrand === 'baofeng'
              ? 'inline-flex items-center px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/35 dark:text-emerald-300 font-semibold text-xs'
              : col.key === 'c1'
              ? 'font-semibold text-slate-900 dark:text-white min-w-[180px] max-w-[300px] break-words'
              : 'text-slate-700 dark:text-slate-200 max-w-[240px] break-words'
          } ${isAlert ? 'text-red-800 dark:text-red-300 font-bold' : ''} ${
            col.numeric ? 'text-center w-full block' : ''
          }`}
        >
          {rawVal}
        </span>
        {col.mono && !col.numeric && rawVal.length > 3 && (
          <button
            type="button"
            onClick={() => void handleCopy(rawVal, cellKey)}
            title={`Copiar ${col.label}`}
            className="p-1 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-colors shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 cursor-pointer"
          >
            {isCopied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="w-full max-w-[1840px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      {/* Module Header */}
      <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              {effectiveModuleDef.title}
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              {effectiveModuleDef.headerSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenImport(effectiveModuleDef.id)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-200 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar Excel / CSV</span>
            </button>

            {filteredRecords.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] border border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-200 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar CSV</span>
              </button>
            )}

            {hasSecrets && (
              <button
                type="button"
                onClick={toggleShowPasswords}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  showPasswords
                    ? 'text-amber-800 bg-amber-100 border-amber-400 hover:bg-amber-200/80 dark:text-amber-300 dark:bg-amber-950/40 dark:border-amber-600/50 dark:hover:bg-amber-950/60'
                    : 'text-slate-700 bg-[#EAEFF5] border-slate-300 hover:bg-[#DFE6EF] dark:text-slate-200 dark:bg-[#162032] dark:border-slate-700 dark:hover:bg-[#1E293B]'
                }`}
              >
                {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showPasswords ? 'Senhas: Visíveis' : 'Mostrar Senhas'}</span>
              </button>
            )}

            {moduleDef.id === 'office' && (
              <button
                type="button"
                onClick={() => onAddRecord({ c6: 'Atualizado' })}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 dark:text-amber-300 dark:bg-[#162032] dark:border-amber-500/40 dark:hover:bg-[#1E293B] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova Família / Conta</span>
              </button>
            )}

            {moduleDef.id !== 'logins' &&
              !(moduleDef.id === 'impressoras' && activePrinterTab !== 'TONERS') && (
                <button
                  type="button"
                  onClick={() => onAddRecord(primaryAddConfig.prefill)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>{primaryAddConfig.label}</span>
                </button>
              )}
          </div>
        </div>

        {/* Dedicated Tab Bar for DVRs/Câmeras */}
        {moduleDef.id === 'cameras' && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-1">
            {dvrTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeCameraTab === tab.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
                }`}
              >
                {tab.label} <span className="ml-1 font-sans tabular-nums opacity-80">({tab.count})</span>
              </button>
            ))}

            {hasOtherCameras && (
              <button
                type="button"
                onClick={() => setSubTab('OUTRAS')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeCameraTab === 'OUTRAS'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
                }`}
              >
                Outras Câmeras
              </button>
            )}
          </div>
        )}

        {/* Dedicated Tab Bar for Lista de MACs (Jaguaruana / Limoeiro) */}
        {moduleDef.id === 'macs' && macCounts && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('JAG')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeMacTab === 'JAG'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Jaguaruana (JAG) <span className="ml-1 font-sans tabular-nums opacity-80">({macCounts.jag})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('LIM')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeMacTab === 'LIM'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Limoeiro (LIM) <span className="ml-1 font-sans tabular-nums opacity-80">({macCounts.lim})</span>
            </button>
          </div>
        )}

        {/* Dedicated Tab Bar for Impressoras & Estoque de Toners */}
        {moduleDef.id === 'impressoras' && printerCounts && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('JAG')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activePrinterTab === 'JAG'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Impressoras Jaguaruana{' '}
              <span className="ml-1 font-sans tabular-nums opacity-80">({printerCounts.jag})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('LIM')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activePrinterTab === 'LIM'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Impressoras Limoeiro{' '}
              <span className="ml-1 font-sans tabular-nums opacity-80">({printerCounts.lim})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('TONERS')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activePrinterTab === 'TONERS'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-amber-800 bg-amber-50 border border-amber-300 hover:border-amber-400 dark:text-amber-300 dark:bg-[#090E1A] dark:border-amber-500/35 dark:hover:border-amber-400'
              }`}
            >
              Estoque de Toners{' '}
              <span className="ml-1 font-sans tabular-nums opacity-85">({printerCounts.toners})</span>
            </button>
          </div>
        )}

        {/* Dedicated Tab Bar for Rádios Comunicadores */}
        {moduleDef.id === 'radios_comunicadores' && radioCounts && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('JAG')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeRadioTab === 'JAG'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Jaguaruana (JAG) <span className="ml-1 font-sans tabular-nums opacity-80">({radioCounts.jag})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('LIM')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeRadioTab === 'LIM'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
              }`}
            >
              Limoeiro (LIM) <span className="ml-1 font-sans tabular-nums opacity-80">({radioCounts.lim})</span>
            </button>
          </div>
        )}

        {/* Dedicated Family Tab Bar for Office (Família Davi, Família James, etc.) */}
        {moduleDef.id === 'office' && officeFamilyTabs.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-1">
            {officeFamilyTabs.map((fam) => (
              <button
                key={fam.key}
                type="button"
                onClick={() => setSubTab(fam.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeOfficeTab === fam.key
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-amber-800 bg-amber-50 border border-amber-300 hover:border-amber-400 dark:text-amber-300 dark:bg-[#090E1A] dark:border-amber-500/30 dark:hover:border-amber-400'
                }`}
              >
                {fam.label} <span className="ml-1 font-sans tabular-nums opacity-80">({fam.count})</span>
              </button>
            ))}
          </div>
        )}

        {/* Dedicated Category Tab Bar for Logins e Senhas */}
        {moduleDef.id === 'logins' && loginTabs.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-1">
            {loginTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSubTab(tab.key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeLoginTab === tab.key
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 bg-white border border-slate-300 hover:text-slate-950 hover:border-slate-400 dark:text-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:text-white dark:hover:border-slate-700'
                }`}
              >
                {tab.label} <span className="ml-1 font-sans tabular-nums opacity-80">({tab.count})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Selected DVR Summary Banner */}
      {activeDvrTabInfo && (() => {
        const dvrDisplayName = activeDvrTabInfo.location
          ? `DVR ${activeDvrTabInfo.dvrCode} (${activeDvrTabInfo.location})`
          : `DVR ${activeDvrTabInfo.dvrCode}`;
        const dvrIpDetails = activeDvrTabInfo.ip ? extractIpDetails(activeDvrTabInfo.ip) : null;
        const dvrCopyKey = `dvr-banner-ip-${activeDvrTabInfo.dvrCode}`;
        const isDvrCopied = copiedCellKey === dvrCopyKey;

        return (
          <div className="bg-[#F9FAFC] border border-blue-300 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-blue-500/30 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
              <span className="font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wide">
                {dvrDisplayName}
              </span>
              {activeDvrTabInfo.ip && (
                <>
                  <span className="text-slate-400 dark:text-slate-500 font-bold">-</span>
                  {dvrIpDetails ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedIpTarget({
                            label: dvrDisplayName,
                            rawValue: activeDvrTabInfo.ip,
                            ip: dvrIpDetails.ip,
                            webTarget: dvrIpDetails.webTarget,
                            status: activeDvrTabInfo.summaryRecord?.status || 'normal',
                          })
                        }
                        title="Clique para ping -t ou acessar via web"
                        className="font-sans text-xs sm:text-sm font-semibold text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300 underline decoration-dotted underline-offset-4 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>{activeDvrTabInfo.ip}</span>
                        <Terminal className="w-3.5 h-3.5 opacity-80 shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(dvrIpDetails.ip, dvrCopyKey)}
                        title="Copiar IP do DVR"
                        className="p-1 text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 rounded transition-colors cursor-pointer"
                      >
                        {isDvrCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  ) : (
                    <span className="font-sans text-emerald-700 dark:text-emerald-400">{activeDvrTabInfo.ip}</span>
                  )}
                </>
              )}
              <span className="text-slate-400 dark:text-slate-600">·</span>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Unidade: <strong className="text-slate-900 dark:text-slate-200">{activeDvrTabInfo.unit}</strong>
              </span>
            </div>

            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onAddRecord(
                    getCameraPrefillForGroup(activeDvrTabInfo.dvrCode, moduleScopeRecords)
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 dark:text-amber-300 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:border-amber-500/35 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar Câmera em {activeDvrTabInfo.dvrCode}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeDvrTabInfo.summaryRecord) {
                    onEditRecord(activeDvrTabInfo.summaryRecord);
                  } else {
                    onAddRecord({
                      c1: activeDvrTabInfo.dvrCode,
                      c2: activeDvrTabInfo.unit,
                      c3: activeDvrTabInfo.ip,
                      c4: activeDvrTabInfo.location,
                    });
                  }
                }}
                title="Editar nome, localização e IP deste DVR"
                className="p-2 text-slate-700 hover:text-blue-600 bg-white hover:bg-slate-100 border border-slate-300 dark:text-slate-300 dark:hover:text-blue-400 dark:bg-[#090E1A] dark:hover:bg-slate-800 dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Toner Stock KPI Summary Strip */}
      {tonerTotals && (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="px-4 py-3.5">
            <div className="text-xs text-slate-600 dark:text-slate-400">Modelos de Toner / Refil</div>
            <div className="mt-0.5 text-xl font-bold font-sans tabular-nums text-slate-900 dark:text-white">
              {tonerTotals.modelsCount}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs text-slate-600 dark:text-slate-400">Unidades em Estoque</div>
            <div className="mt-0.5 text-xl font-bold font-sans tabular-nums text-emerald-700 dark:text-emerald-400">
              {tonerTotals.totalUnits}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs text-slate-600 dark:text-slate-400">Estoque Baixo / Repor</div>
            <div className="mt-0.5 text-xl font-bold font-sans tabular-nums text-red-600 dark:text-red-400">
              {tonerTotals.lowStockCount}
            </div>
          </div>
        </div>
      )}

      {/* High-Density Dual-Theme Data Grid with Sticky Right Actions & Padlock Reordering */}
      {filteredRecords.length === 0 ? (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl px-6 py-14 text-center">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            {moduleScopeRecords.length === 0
              ? `Nenhum registro cadastrado em ${effectiveModuleDef.title}`
              : activeOfficeTabInfo
              ? `Nenhum membro cadastrado em ${activeOfficeTabInfo.label}`
              : activeLoginTabInfo
              ? `Nenhum equipamento cadastrado em ${activeLoginTabInfo.label}`
              : 'Nenhum resultado encontrado nesta aba'}
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            {moduleScopeRecords.length === 0
              ? 'Use os botões no topo para adicionar manualmente ou importar dados da planilha.'
              : moduleDef.id === 'logins'
              ? 'Adicione um equipamento nesta categoria usando o botão abaixo.'
              : 'Use o botão de adicionar para cadastrar um registro nesta aba.'}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {(moduleDef.id === 'logins' || moduleDef.id === 'impressoras') && (
              <button
                type="button"
                onClick={() => onAddRecord(primaryAddConfig.prefill)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 dark:text-amber-300 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:border-amber-500/35 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{primaryAddConfig.label}</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl overflow-x-auto relative">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-[#F1F5F9] text-slate-700 border-b border-slate-200 dark:bg-[#0B1120] dark:text-slate-300 dark:border-slate-800">
                {effectiveModuleDef.columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-3 py-3 text-xs font-semibold tracking-wide border-r border-slate-200 dark:border-slate-800/80 whitespace-nowrap ${
                      col.numeric ? 'text-center' : ''
                    }`}
                  >
                    {col.label}
                  </th>
                ))}
                <th className="px-3.5 py-3 text-xs font-semibold tracking-wide border-r border-slate-200 dark:border-slate-800/80 whitespace-nowrap min-w-[260px]">
                  {effectiveModuleDef.notesLabel || 'Observações'}
                </th>
                <th className="sticky right-0 z-10 bg-[#F1F5F9] dark:bg-[#0B1120] px-3 py-3 text-xs font-semibold tracking-wide text-center whitespace-nowrap min-w-[124px] border-l border-slate-200 dark:border-slate-800 shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] dark:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.65)]">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 text-sm">
              {filteredRecords.map((rec, idx) => {
                const isLowToner =
                  effectiveModuleDef.id === 'estoque_toners' &&
                  (() => {
                    const q = parseInt(rec.c3, 10);
                    const m = parseInt(rec.c5, 10);
                    return !Number.isNaN(q) && !Number.isNaN(m) && m > 0 && q <= m;
                  })();

                const isAlert =
                  rec.status === 'alerta' || rec.status === 'desativado' || isLowToner;
                const radioBrand =
                  moduleDef.id === 'radios_comunicadores' ? getRadioBrand(rec) : null;
                const currentGroupTitle = getGroupTitle(rec);
                const prevGroupTitle =
                  idx > 0 ? getGroupTitle(filteredRecords[idx - 1]) : null;
                const showGroupHeader =
                  currentGroupTitle !== null && currentGroupTitle !== prevGroupTitle;

                const canMoveUp =
                  idx > 0 && getGroupTitle(filteredRecords[idx - 1]) === currentGroupTitle;
                const canMoveDown =
                  idx < filteredRecords.length - 1 &&
                  getGroupTitle(filteredRecords[idx + 1]) === currentGroupTitle;
                const isRowUnlocked = unlockedRowId === rec.id;

                const radioBorderClass = isRowUnlocked
                  ? 'border-l-4 border-l-amber-400'
                  : radioBrand === 'motorola'
                  ? 'border-l-4 border-l-sky-500'
                  : radioBrand === 'baofeng'
                  ? 'border-l-4 border-l-emerald-500'
                  : '';

                const rowBg = isRowUnlocked
                  ? 'bg-amber-50 hover:bg-amber-100/80 dark:bg-[#2B210B] dark:hover:bg-[#33270D] shadow-[inset_0_2px_0_0_rgba(251,191,36,0.85),inset_0_-2px_0_0_rgba(251,191,36,0.85)]'
                  : isAlert
                  ? 'bg-rose-50 hover:bg-rose-100/80 dark:bg-[#261117] dark:hover:bg-[#31161D]'
                  : idx % 2 === 0
                  ? 'bg-white hover:bg-slate-100/80 dark:bg-[#111827] dark:hover:bg-[#192338]'
                  : 'bg-[#F8FAFC] hover:bg-slate-100/80 dark:bg-[#0D1422] dark:hover:bg-[#192338]';

                const stickyCellBg = isRowUnlocked
                  ? 'bg-amber-50 group-hover/row:bg-amber-100/80 border-l border-amber-400/70 dark:bg-[#2B210B] dark:group-hover/row:bg-[#33270D] dark:border-amber-500/45 shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12),inset_0_2px_0_0_rgba(251,191,36,0.85),inset_0_-2px_0_0_rgba(251,191,36,0.85),inset_-2px_0_0_0_rgba(251,191,36,0.85)] dark:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.65),inset_0_2px_0_0_rgba(251,191,36,0.85),inset_0_-2px_0_0_rgba(251,191,36,0.85),inset_-2px_0_0_0_rgba(251,191,36,0.85)]'
                  : isAlert
                  ? 'bg-rose-50 group-hover/row:bg-rose-100/80 border-l border-slate-200 dark:bg-[#261117] dark:group-hover/row:bg-[#31161D] dark:border-slate-800 shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] dark:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.65)]'
                  : idx % 2 === 0
                  ? 'bg-white group-hover/row:bg-slate-100/80 border-l border-slate-200 dark:bg-[#111827] dark:group-hover/row:bg-[#192338] dark:border-slate-800 shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] dark:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.65)]'
                  : 'bg-[#F8FAFC] group-hover/row:bg-slate-100/80 border-l border-slate-200 dark:bg-[#0D1422] dark:group-hover/row:bg-[#192338] dark:border-slate-800 shadow-[-6px_0_12px_-6px_rgba(15,23,42,0.12)] dark:shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.65)]';

                const cellDividerClass = isRowUnlocked
                  ? 'border-r border-amber-400/50 dark:border-amber-500/30'
                  : 'border-r border-slate-200 dark:border-slate-800/70';

                let dividerRowClass =
                  'bg-[#EEF2F6] border-y border-amber-500/35 dark:bg-[#141C2E] dark:border-amber-500/25';
                let dividerTextClass = 'text-amber-700 dark:text-amber-400';

                if (moduleDef.id === 'radios_comunicadores' && currentGroupTitle) {
                  if (currentGroupTitle.includes('MOTOROLA')) {
                    dividerRowClass =
                      'bg-sky-50 border-y border-sky-300 dark:bg-[#0C1D36] dark:border-sky-500/40';
                    dividerTextClass = 'text-sky-700 dark:text-sky-300';
                  } else if (currentGroupTitle.includes('BAOFENG')) {
                    dividerRowClass =
                      'bg-emerald-50 border-y border-emerald-300 dark:bg-[#0B241E] dark:border-emerald-500/40';
                    dividerTextClass = 'text-emerald-700 dark:text-emerald-300';
                  }
                } else if (moduleDef.id === 'office') {
                  dividerRowClass =
                    idx === 0
                      ? 'bg-[#EDF1F7] border-y border-amber-500/40 dark:bg-[#181E2E] dark:border-amber-400/50'
                      : 'bg-[#EDF1F7] border-t-2 border-t-amber-500/70 border-b border-b-amber-500/30 dark:bg-[#181E2E] dark:border-t-amber-400/70 dark:border-b-amber-500/25';
                  dividerTextClass = 'text-amber-700 dark:text-amber-400';
                }

                const sectionAdd =
                  showGroupHeader && currentGroupTitle
                    ? getSectionAddConfig(
                        effectiveModuleDef.id,
                        currentGroupTitle,
                        moduleScopeRecords
                      )
                    : null;

                return (
                  <Fragment key={rec.id}>
                    {showGroupHeader && moduleDef.id !== 'cameras' && (
                      <tr className={dividerRowClass}>
                        <td
                          colSpan={effectiveModuleDef.columns.length + 2}
                          className="px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            {moduleDef.id === 'office' &&
                            currentGroupTitle &&
                            editingFamilyGroupTitle === currentGroupTitle ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleSaveOfficeFamilyName(currentGroupTitle);
                                }}
                                className="flex flex-wrap items-center gap-2 normal-case tracking-normal"
                              >
                                <span className={`${dividerTextClass} text-[11px] font-bold uppercase tracking-wider`}>
                                  Líder da Família:
                                </span>
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingFamilyName}
                                  onChange={(e) => setEditingFamilyName(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      setEditingFamilyGroupTitle(null);
                                      setEditingFamilyName('');
                                    }
                                  }}
                                  placeholder="Ex: Davi, James..."
                                  className="px-2.5 py-1 text-xs font-medium text-slate-900 bg-white border border-amber-500/60 dark:text-white dark:bg-[#090E1A] dark:border-amber-400/60 rounded-md focus:outline-none focus:border-amber-500 dark:focus:border-amber-300 min-w-[200px]"
                                />
                                <button
                                  type="submit"
                                  disabled={savingFamilyRename || !editingFamilyName.trim()}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-40 rounded-md transition-colors cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>{savingFamilyRename ? 'Salvando...' : 'Salvar'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingFamilyRename}
                                  onClick={() => {
                                    setEditingFamilyGroupTitle(null);
                                    setEditingFamilyName('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                  <span>Cancelar</span>
                                </button>
                              </form>
                            ) : (
                              <span className={dividerTextClass}>{currentGroupTitle}</span>
                            )}

                            <div className="inline-flex items-center gap-1.5">
                              {moduleDef.id === 'office' &&
                                currentGroupTitle &&
                                editingFamilyGroupTitle !== currentGroupTitle && (
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditOfficeFamily(currentGroupTitle)}
                                    title="Editar nome do líder desta família"
                                    className="inline-flex items-center justify-center p-1.5 text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 dark:text-amber-300 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:border-amber-500/35 rounded-md transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              {sectionAdd && (
                                <button
                                  type="button"
                                  onClick={() => onAddRecord(sectionAdd.prefill)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold normal-case tracking-normal text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 dark:text-amber-300 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:border-amber-500/35 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>{sectionAdd.label}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    <tr
                      ref={isRowUnlocked ? unlockedRowRef : undefined}
                      className={`group/row transition-colors ${rowBg} ${radioBorderClass}`}
                    >
                      {effectiveModuleDef.columns.map((col) => (
                        <td
                          key={col.key}
                          className={`px-3.5 py-2.5 ${cellDividerClass} align-middle`}
                        >
                          {renderCellContent(rec, col, isAlert)}
                        </td>
                      ))}
                      <td
                        className={`px-3.5 py-2.5 ${cellDividerClass} align-middle min-w-[260px] max-w-[520px]`}
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          {isAlert && (
                            <span className="inline-flex items-center gap-1 font-bold text-red-700 dark:text-red-400 shrink-0 whitespace-nowrap">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {rec.status === 'desativado'
                                  ? 'DESATIVADO'
                                  : isLowToner
                                  ? 'ESTOQUE BAIXO'
                                  : 'ALERTA'}
                              </span>
                            </span>
                          )}
                          {(rec.notes || !isAlert) && (
                            <span
                              className={`leading-snug ${
                                isAlert
                                  ? 'text-red-800 dark:text-red-300 font-semibold'
                                  : isRowUnlocked
                                  ? 'text-amber-950/85 dark:text-amber-100/85'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {rec.notes || '—'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className={`sticky right-0 z-10 px-2.5 py-2.5 text-center align-middle whitespace-nowrap transition-colors ${stickyCellBg}`}
                      >
                        {confirmDeleteId === rec.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === rec.id}
                              onClick={() => void confirmAndDelete(rec.id)}
                              className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-500 rounded cursor-pointer"
                            >
                              Excluir
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 dark:text-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded cursor-pointer"
                            >
                              Não
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-0.5">
                            {isRowUnlocked && (
                              <>
                                <button
                                  type="button"
                                  disabled={!canMoveUp}
                                  onClick={() => {
                                    if (canMoveUp) {
                                      moveUnlockedRecord(rec, filteredRecords[idx - 1]);
                                    }
                                  }}
                                  title="Subir linha (ou seta ↑)"
                                  className="p-1 text-amber-700 hover:text-slate-950 hover:bg-amber-300 dark:text-amber-300 dark:hover:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-25 disabled:pointer-events-none rounded transition-colors cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!canMoveDown}
                                  onClick={() => {
                                    if (canMoveDown) {
                                      moveUnlockedRecord(rec, filteredRecords[idx + 1]);
                                    }
                                  }}
                                  title="Descer linha (ou seta ↓)"
                                  className="p-1 text-amber-700 hover:text-slate-950 hover:bg-amber-300 dark:text-amber-300 dark:hover:text-slate-950 dark:hover:bg-amber-400 disabled:opacity-25 disabled:pointer-events-none rounded transition-colors cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setUnlockedRowId((curr) => (curr === rec.id ? null : rec.id))
                              }
                              title={
                                isRowUnlocked
                                  ? 'Travar linha'
                                  : 'Destravar linha para mover livremente'
                              }
                              className={`p-1.5 rounded transition-colors cursor-pointer ${
                                isRowUnlocked
                                  ? 'text-slate-950 bg-amber-400 hover:bg-amber-300 font-bold'
                                  : isAlert
                                  ? 'text-slate-600 hover:text-amber-700 hover:bg-rose-200/70 dark:text-slate-300 dark:hover:text-amber-300 dark:hover:bg-slate-800/80'
                                  : 'text-slate-500 hover:text-amber-700 hover:bg-slate-200/80 dark:text-slate-500 dark:hover:text-amber-300 dark:hover:bg-slate-800'
                              }`}
                            >
                              {isRowUnlocked ? (
                                <Unlock className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onEditRecord(
                                  moduleDef.id === 'office'
                                    ? { ...rec, ...normalizeOfficeRowFields(rec) }
                                    : rec
                                )
                              }
                              title="Editar registro"
                              className={`p-1.5 rounded transition-colors cursor-pointer ${
                                isAlert
                                  ? 'text-slate-700 hover:text-blue-700 hover:bg-rose-200/70 dark:text-slate-200 dark:hover:text-blue-300 dark:hover:bg-slate-800/80'
                                  : 'text-slate-500 hover:text-blue-600 hover:bg-slate-200/80 dark:text-slate-400 dark:hover:text-blue-400 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rec.id)}
                              title="Excluir registro"
                              className={`p-1.5 rounded transition-colors cursor-pointer ${
                                isAlert
                                  ? 'text-slate-700 hover:text-red-700 hover:bg-rose-200/70 dark:text-slate-200 dark:hover:text-red-300 dark:hover:bg-slate-800/80'
                                  : 'text-slate-500 hover:text-red-600 hover:bg-slate-200/80 dark:text-slate-400 dark:hover:text-red-400 dark:hover:bg-slate-800'
                              }`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* IP Ping -t & Web Access Modal */}
      <IpActionModal
        target={selectedIpTarget}
        onClose={() => setSelectedIpTarget(null)}
      />
    </div>
  );
}
