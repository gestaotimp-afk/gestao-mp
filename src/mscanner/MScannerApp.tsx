import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Play,
  Radar,
  Square,
} from 'lucide-react';
import {
  ActiveTab,
  FilterMode,
  NetworkDevice,
  ScanHistoryEntry,
  SortDirection,
  SortField,
  SubnetProfile,
  UpdateLogEntry,
  UpdateManifest,
} from './types';
import { lookupVendor } from './data/ouiDatabase';
import {
  ipToInt,
  parseIpRange,
} from './utils/networkEngine';
import {
  canUseRealMScanner,
  fetchRealInterfaces,
  scanRealIpBatch,
} from './utils/realScannerClient';
import { CURRENT_APP_VERSION } from './utils/windowsExeKit';
import { TopBar } from './components/TopBar';
import { SideActionPanel } from './components/SideActionPanel';
import { ZipUpdateModal } from './components/ZipUpdateModal';
import { ExeKitView } from './components/ExeKitView';
import { HistoryView } from './components/HistoryView';

const STORAGE_KEYS = {
  version: 'mscanner_ip_version',
  extraOui: 'mscanner_ip_extra_oui',
  notes: 'mscanner_ip_notes',
  history: 'mscanner_ip_history',
  updateLogs: 'mscanner_ip_update_logs',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function isLegacyDemoScanEntry(entry: ScanHistoryEntry): boolean {
  if (!entry || !Array.isArray(entry.devices)) return false;
  return entry.devices.some(
    (d) =>
      (d.hostname === 'ESTACAO-ADMIN (Este PC)' && d.mac === '00:1B:21:8A:4C:10') ||
      (d.hostname === 'RAMAL-104-VENDAS' && d.mac === 'EC:74:D7:73:0D:D1') ||
      (d.hostname === 'HP-LASERJET-EXP' && d.mac === '30:E1:F1:F6:4D:CB')
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scanner');
  const [currentVersion, setCurrentVersion] = useState<string>(() => {
    const stored = readStorage<string>(STORAGE_KEYS.version, CURRENT_APP_VERSION);
    const toTuple = (v: string) => (v.match(/\d+/g) || [0]).map(Number);
    const a = toTuple(stored);
    const b = toTuple(CURRENT_APP_VERSION);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) {
        return (a[i] || 0) > (b[i] || 0) ? stored : CURRENT_APP_VERSION;
      }
    }
    return CURRENT_APP_VERSION;
  });
  const [extraOui, setExtraOui] = useState<Record<string, string>>(() =>
    readStorage(STORAGE_KEYS.extraOui, {})
  );
  const [customNotes, setCustomNotes] = useState<Record<string, string>>(() =>
    readStorage(STORAGE_KEYS.notes, {})
  );
  const [history, setHistory] = useState<ScanHistoryEntry[]>(() => {
    const raw = readStorage<ScanHistoryEntry[]>(STORAGE_KEYS.history, []);
    return Array.isArray(raw) ? raw.filter((e) => !isLegacyDemoScanEntry(e)) : [];
  });
  const [updateLogs, setUpdateLogs] = useState<UpdateLogEntry[]>(() =>
    readStorage(STORAGE_KEYS.updateLogs, [])
  );

  // Real Windows NICs & scan state (never hardcoded/fake subnets or devices)
  const isDesktopRuntime = canUseRealMScanner();
  const [detectedSubnets, setDetectedSubnets] = useState<SubnetProfile[]>([]);
  const [selectedSubnetId, setSelectedSubnetId] = useState<string>('');
  const [rangeInput, setRangeInput] = useState<string>('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [scannerUnavailableMsg, setScannerUnavailableMsg] = useState<string | null>(null);
  const [devices, setDevices] = useState<NetworkDevice[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanLabel, setScanLabel] = useState('Pronto para iniciar a busca real');
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanRunIdRef = useRef(0);

  // Filtering & sorting
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortField, setSortField] = useState<SortField>('ip');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  // Selection & modals
  const [selectedIp, setSelectedIp] = useState<string | null>(null);
  const [updaterOpen, setUpdaterOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const hasDetectedSubnet = detectedSubnets.length > 0;
  const activeSubnet: SubnetProfile | null = useMemo(
    () => detectedSubnets.find((s) => s.id === selectedSubnetId) || detectedSubnets[0] || null,
    [detectedSubnets, selectedSubnetId]
  );

  const notify = (message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.version, JSON.stringify(currentVersion));
  }, [currentVersion]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.extraOui, JSON.stringify(extraOui));
  }, [extraOui]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(customNotes));
  }, [customNotes]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history.slice(0, 25)));
  }, [history]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.updateLogs, JSON.stringify(updateLogs));
  }, [updateLogs]);

  useEffect(() => {
    return () => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Load real Windows network adapters automatically on desktop launch
  useEffect(() => {
    if (!isDesktopRuntime) return;
    let cancelled = false;
    void (async () => {
      const res = await fetchRealInterfaces();
      if (cancelled) return;
      if (res.notSupported) {
        setScannerUnavailableMsg(res.error || 'Atualize o MeriPoboTI.exe para habilitar a varredura real da rede.');
        return;
      }
      if (res.ok && res.subnets.length > 0) {
        setScannerUnavailableMsg(null);
        setDetectedSubnets(res.subnets);
        setSelectedSubnetId(res.subnets[0].id);
        setRangeInput((prev) => prev || res.subnets[0].range);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDesktopRuntime]);

  const stopScan = () => {
    scanRunIdRef.current += 1;
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
      scanAbortRef.current = null;
    }
    setIsScanning(false);
    setScanLabel('Varredura interrompida');
  };

  const startScan = async (overrideRange?: string, overrideSubnetName?: string) => {
    const targetRange = (overrideRange ?? rangeInput).trim();
    if (!targetRange) {
      setRangeError('Informe um IP, faixa (ex: 192.168.1.1-192.168.1.254) ou sub-rede CIDR (ex: 10.0.0.1/24).');
      return;
    }
    if (!isDesktopRuntime) {
      setRangeError('Varredura real bloqueada no navegador para evitar dados falsos. Abra o MScanner IP dentro do MeriPoboTI.exe.');
      return;
    }
    const { ips, error } = parseIpRange(targetRange);
    if (error) {
      setRangeError(error);
      return;
    }
    setRangeError(null);
    stopScan();

    const runId = scanRunIdRef.current;
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setDevices([]);
    setSelectedIp(null);
    setIsScanning(true);
    setScanProgress(0);
    setScanLabel(`Verificando 0 de ${ips.length} endereços reais...`);

    const startedAt = Date.now();
    const collected: NetworkDevice[] = [];
    const batchSize = 24;
    let autoSelected = false;

    for (let i = 0; i < ips.length; i += batchSize) {
      if (scanRunIdRef.current !== runId || controller.signal.aborted) return;
      const slice = ips.slice(i, i + batchSize);
      const res = await scanRealIpBatch(slice, extraOui, controller.signal);
      if (scanRunIdRef.current !== runId || controller.signal.aborted) return;

      if (!res.ok) {
        if (res.error === 'aborted') return;
        setIsScanning(false);
        scanAbortRef.current = null;
        if (res.notSupported) {
          setScannerUnavailableMsg(res.error || 'Atualize o MeriPoboTI.exe para habilitar a varredura real da rede.');
        }
        setRangeError(res.error || 'Falha ao consultar a rede local.');
        setScanLabel('Erro na varredura real');
        return;
      }

      setScannerUnavailableMsg(null);
      collected.push(...res.devices);

      if (!autoSelected) {
        const firstUsed = res.devices.find((d) => d.status === 'used');
        if (firstUsed) {
          autoSelected = true;
          setSelectedIp(firstUsed.ip);
        }
      }

      const checked = Math.min(ips.length, i + slice.length);
      const usedSoFar = collected.filter((d) => d.status === 'used').length;
      setDevices([...collected]);
      setScanProgress(Math.round((checked / ips.length) * 100));
      setScanLabel(`Verificando ${checked} de ${ips.length} · ${usedSoFar} usados reais encontrados...`);
    }

    if (scanRunIdRef.current !== runId) return;
    scanAbortRef.current = null;
    setIsScanning(false);
    setScanProgress(100);
    const used = collected.filter((d) => d.status === 'used').length;
    const free = collected.length - used;
    setScanLabel('Varredura real concluída');

    const entry: ScanHistoryEntry = {
      id: `${Date.now()}`,
      timestamp: new Date().toLocaleString('pt-BR'),
      range: targetRange,
      subnetName: overrideSubnetName ?? activeSubnet?.name ?? 'Rede Local',
      totalIps: collected.length,
      usedCount: used,
      freeCount: free,
      durationMs: Date.now() - startedAt,
      devices: collected,
    };
    setHistory((prev) => [entry, ...prev].slice(0, 25));

    if (!autoSelected) {
      const firstUsed = collected.find((d) => d.status === 'used');
      if (firstUsed) setSelectedIp(firstUsed.ip);
    }
  };

  const handleAutoDetect = async () => {
    if (!isDesktopRuntime) {
      setRangeError('Detecção real da placa de rede disponível apenas no MeriPoboTI.exe.');
      return;
    }
    const res = await fetchRealInterfaces();
    if (!res.ok || res.subnets.length === 0) {
      if (res.notSupported) {
        setScannerUnavailableMsg(res.error || 'Atualize o MeriPoboTI.exe para habilitar a detecção real.');
      }
      setRangeError(res.error || 'Nenhuma placa de rede IPv4 conectada.');
      return;
    }
    setScannerUnavailableMsg(null);
    setDetectedSubnets(res.subnets);
    const curIdx = res.subnets.findIndex((s) => s.id === selectedSubnetId);
    const next = res.subnets.length > 1 && curIdx >= 0
      ? res.subnets[(curIdx + 1) % res.subnets.length]
      : res.subnets[0];
    setSelectedSubnetId(next.id);
    setRangeInput(next.range);
    setRangeError(null);
    notify(`Rede real detectada: ${next.cidr} (${next.interfaceName})`);
    void startScan(next.range, next.name);
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const usedCount = useMemo(
    () => devices.filter((d) => d.status === 'used').length,
    [devices]
  );
  const freeCount = devices.length - usedCount;

  const filteredDevices = useMemo(() => {
    const list = devices.filter((d) => {
      if (filterMode === 'used' && d.status !== 'used') return false;
      if (filterMode === 'free' && d.status !== 'free') return false;
      return true;
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'ip') {
        cmp = ipToInt(a.ip) - ipToInt(b.ip);
      } else if (sortField === 'status') {
        cmp = a.status.localeCompare(b.status);
      } else {
        cmp = a[sortField].localeCompare(b[sortField]);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [devices, filterMode, sortField, sortDir]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.ip === selectedIp) || null,
    [devices, selectedIp]
  );

  const handleSaveNote = (key: string, note: string) => {
    setCustomNotes((prev) => {
      const next = { ...prev };
      if (note) {
        next[key] = note;
      } else {
        delete next[key];
      }
      return next;
    });
  };

  const handleApplyUpdate = (manifest: UpdateManifest, fileName: string) => {
    const addedCount = manifest.extraOui ? Object.keys(manifest.extraOui).length : 0;
    const mergedOui = manifest.extraOui ? { ...extraOui, ...manifest.extraOui } : extraOui;
    setExtraOui(mergedOui);
    setCurrentVersion(manifest.version);

    // Re-resolve vendors for existing devices with updated OUI database
    if (addedCount > 0) {
      setDevices((prev) =>
        prev.map((d) =>
          d.mac !== '-' ? { ...d, vendor: lookupVendor(d.mac, mergedOui) } : d
        )
      );
    }

    const logEntry: UpdateLogEntry = {
      version: manifest.version,
      appliedAt: new Date().toLocaleString('pt-BR'),
      fileName,
      notes: manifest.changelog || [],
      addedVendors: addedCount,
    };
    setUpdateLogs((prev) => [logEntry, ...prev]);
    notify(`Atualização v${manifest.version} aplicada com sucesso!`);
  };

  const handleLoadHistory = (entry: ScanHistoryEntry) => {
    stopScan();
    setRangeInput(entry.range);
    setDevices(entry.devices);
    setScanProgress(100);
    setScanLabel(`Carregado do histórico (${entry.timestamp})`);
    const firstUsed = entry.devices.find((d) => d.status === 'used');
    setSelectedIp(firstUsed?.ip || entry.devices[0]?.ip || null);
    setActiveTab('scanner');
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-600" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-sky-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-sky-400" aria-hidden="true" />
    );
  };

  return (
    <div className="mscanner-root h-full w-full min-h-0 flex-1 overflow-hidden flex flex-col bg-[#0b1120] text-slate-100">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenUpdater={() => setUpdaterOpen(true)}
        historyCount={history.length}
      />

      {activeTab === 'exe_kit' ? (
        <ExeKitView currentVersion={currentVersion} onNotify={notify} />
      ) : activeTab === 'history' ? (
        <HistoryView
          history={history}
          onLoadScan={handleLoadHistory}
          onClearHistory={() => {
            setHistory([]);
            notify('Histórico limpo.');
          }}
        />
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Main Scanner Workspace */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Control toolbar */}
            <section className="shrink-0 bg-[#0f172a] border-b border-slate-800/80 px-5 py-3.5 space-y-3">
              <div className="flex flex-wrap items-end gap-2.5">
                {/* Auto-detected IP Range only (with CIDR prefix) */}
                <div className="flex-1 min-w-[260px] max-w-lg">
                  <label
                    htmlFor="ip-range-input"
                    className="block text-xs font-medium text-slate-400 mb-1"
                  >
                    Faixa de IP ou Endereço
                    {hasDetectedSubnet && activeSubnet && (
                      <>
                        {' '}
                        <span className="font-mono text-slate-300">/{activeSubnet.cidr.split('/')[1]}</span>
                      </>
                    )}
                  </label>
                  <input
                    id="ip-range-input"
                    type="text"
                    value={rangeInput}
                    onChange={(e) => {
                      setRangeInput(e.target.value);
                      if (rangeError) setRangeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') startScan();
                    }}
                    placeholder="Ex: 192.168.1.1-192.168.1.254 ou 192.168.0.1/16"
                    className="w-full h-9 rounded-md bg-[#0b1120] border border-slate-700/80 px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>

                {/* Scan / Stop / Auto-detect buttons */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startScan()}
                    disabled={isScanning}
                    className="h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    Verificar
                  </button>
                  <button
                    type="button"
                    onClick={stopScan}
                    disabled={!isScanning}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-35 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Parar
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoDetect}
                    className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Radar className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    Detectar Rede
                  </button>
                </div>
              </div>

              {rangeError && (
                <p className="text-xs text-rose-400">{rangeError}</p>
              )}

              {/* Filters, quiet inline metrics & search */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4">
                  {/* Interactive segmented filter */}
                  <div
                    role="group"
                    aria-label="Filtrar por status do IP"
                    className="inline-flex items-center p-0.5 rounded-md bg-[#0b1120] border border-slate-800"
                  >
                    {(
                      [
                        { id: 'all', label: `Todos (${devices.length})` },
                        { id: 'used', label: `Usados (${usedCount})` },
                        { id: 'free', label: `Livres (${freeCount})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFilterMode(opt.id)}
                        className={`min-w-[86px] px-3 py-1 text-xs font-medium tabular-nums rounded transition-colors whitespace-nowrap cursor-pointer ${
                          filterMode === opt.id
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Clean unboxed metadata */}
                  <div className="hidden xl:flex items-center gap-2 text-xs text-slate-400">
                    <span className="text-slate-300 font-medium">{scanLabel}</span>
                    {hasDetectedSubnet && activeSubnet && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Gateway <span className="font-mono text-slate-300">{activeSubnet.gateway}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Seu IP <span className="font-mono text-slate-300">{activeSubnet.localIp}</span>
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">v{currentVersion}</span>
                  </div>
                </div>

              </div>
            </section>

            {/* Thin progress bar */}
            <div className="h-[3px] w-full bg-slate-900 shrink-0 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-transform duration-150 origin-left"
                style={{ transform: `scaleX(${Math.max(0, Math.min(100, scanProgress)) / 100})` }}
              />
            </div>

            {/* Real-scan status notice (never displays simulated/fake LAN data) */}
            {(!isDesktopRuntime || scannerUnavailableMsg) && (
              <div className="shrink-0 px-5 py-1.5 bg-amber-950/50 border-b border-amber-700/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-200">
                <span>
                  {scannerUnavailableMsg ||
                    'Dados simulados desativados por segurança. Para varredura 100% real da rede local, abra o MScanner IP pelo MeriPoboTI.exe (ou use o MScanner IP.exe).'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('exe_kit')}
                  className="text-sky-300 hover:text-sky-200 font-medium whitespace-nowrap cursor-pointer"
                >
                  Kit MScanner IP.exe
                </button>
              </div>
            )}

            {/* Compact Data Table with cell grid lines */}
            <div className="flex-1 overflow-auto min-h-0">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="sticky top-0 z-10 bg-[#111827] text-slate-300">
                  <tr className="border-b border-slate-700/90">
                    {(
                      [
                        { field: 'ip', label: 'Endereço IP' },
                        { field: 'status', label: 'Status' },
                        { field: 'hostname', label: 'Nome / Hostname' },
                        { field: 'mac', label: 'Endereço MAC' },
                        { field: 'vendor', label: 'Fabricante' },
                      ] as const
                    ).map((col) => (
                      <th
                        key={col.field}
                        className="py-1.5 px-2.5 font-semibold whitespace-nowrap select-none text-left border-r border-slate-800/90"
                      >
                        <button
                          type="button"
                          onClick={() => handleSort(col.field)}
                          className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                        >
                          {col.label}
                          {renderSortIcon(col.field)}
                        </button>
                      </th>
                    ))}
                    <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap">
                      Portas / Serviços
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-20 px-4 text-center">
                        {isScanning ? (
                          <p className="text-xs text-slate-400">Iniciando varredura dos endereços IP...</p>
                        ) : devices.length === 0 ? (
                          <div className="flex flex-col items-center gap-2 max-w-md mx-auto">
                            <div className="w-10 h-10 rounded-full bg-slate-800/80 border border-slate-700/80 flex items-center justify-center text-sky-400">
                              <Radar className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <p className="text-sm font-semibold text-slate-200">
                              Pronto para iniciar a busca
                            </p>
                            <p className="text-xs text-slate-400 leading-relaxed">
                              Digite qualquer IP, faixa (ex:{' '}
                              <span className="font-mono text-slate-300">192.168.1.1-192.168.1.254</span>) ou
                              sub-rede CIDR acima e clique em <strong className="text-emerald-400">Verificar</strong> — ou use{' '}
                              <strong className="text-sky-400">Detectar Rede</strong>.
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500">
                            Nenhum endereço encontrado com os filtros atuais.
                          </p>
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredDevices.map((device) => {
                      const isSelected = device.ip === selectedIp;
                      const noteKey = device.mac !== '-' ? device.mac : device.ip;
                      const note = customNotes[noteKey];
                      const isUsed = device.status === 'used';

                      return (
                        <tr
                          key={device.ip}
                          onClick={() => setSelectedIp(device.ip)}
                          className={`h-7 border-b border-slate-800/80 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-sky-600/25 text-white'
                              : isUsed
                                ? 'hover:bg-slate-800/50 text-slate-200'
                                : 'hover:bg-slate-800/30 text-slate-500'
                          }`}
                        >
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap font-medium border-r border-slate-800/80">
                            <span
                              className={
                                isUsed
                                  ? isSelected
                                    ? 'text-rose-400'
                                    : 'text-rose-500'
                                  : isSelected
                                    ? 'text-emerald-400'
                                    : 'text-emerald-500'
                              }
                            >
                              {device.ip}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap font-medium border-r border-slate-800/80">
                            {isUsed ? (
                              <span className={isSelected ? 'text-rose-400' : 'text-rose-500'}>
                                Usado
                              </span>
                            ) : (
                              <span className={isSelected ? 'text-emerald-400' : 'text-emerald-500'}>
                                Livre
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap min-w-[130px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-200' : 'text-slate-600'}>
                              {device.hostname}
                            </span>
                            {note && (
                              <span className="ml-1.5 text-[10px] text-amber-300/90">
                                ({note})
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap min-w-[155px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-200' : 'text-slate-600'}>
                              {device.mac}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap min-w-[200px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-300' : 'text-slate-600'}>
                              {device.vendor}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap text-[11px]">
                            {device.openPorts.length > 0 ? (
                              <span className={isSelected ? 'text-sky-200' : 'text-slate-400'}>
                                {device.openPorts.map((p) => `${p.port}/${p.label}`).join(' · ')}
                              </span>
                            ) : (
                              <span className="text-slate-600">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

          </main>

          {/* Right side action + embedded Ping CMD panel */}
          <SideActionPanel
            device={selectedDevice}
            note={
              selectedDevice
                ? customNotes[selectedDevice.mac !== '-' ? selectedDevice.mac : selectedDevice.ip] || ''
                : ''
            }
            onSaveNote={handleSaveNote}
            onNotify={notify}
          />
        </div>
      )}

      {/* Modals */}

      <ZipUpdateModal
        open={updaterOpen}
        currentVersion={currentVersion}
        updateLogs={updateLogs}
        onClose={() => setUpdaterOpen(false)}
        onApplyUpdate={handleApplyUpdate}
        onNotify={notify}
      />

      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 right-5 z-50 px-4 py-2.5 rounded-md bg-slate-900 border border-slate-700 text-xs font-medium text-slate-100 animate-fade-in"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
