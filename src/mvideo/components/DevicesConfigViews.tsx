import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  ChevronDown,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FolderPlus,
  Globe,
  HardDrive,
  Image,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { Device, DeviceGroup, DiscoveredDevice, NetworkInterfaceInfo, SystemSettings } from '../types/vms';
import {
  discoverDevicesSmart,
  getDesktopBridge,
  inspectDeviceSmart,
  openExternalUrlSmart,
} from '../utils/desktopBridge';
import {
  fetchDvrEncodeConfig,
  saveDvrEncodeConfig,
} from '../utils/mvideoEmbeddedBridge';

function buildBatchDeviceFromDiscovery(
  item: DiscoveredDevice,
  groupId: string,
  username: string,
  password: string,
  inspected?: Awaited<ReturnType<typeof inspectDeviceSmart>> | null,
  customName?: string
): Device {
  const devId = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const useInspected = Boolean(inspected?.ok);
  const authFailed = Boolean(inspected && !inspected.ok && inspected.authFailed);
  const type = (useInspected && inspected?.type ? inspected.type : item.type) || 'Câmera IP';
  const model = (useInspected && inspected?.model ? inspected.model : item.model) || 'Intelbras';
  const serialNumber = (useInspected && inspected?.serialNumber ? inspected.serialNumber : item.serialNumber) || '';
  const mac = (useInspected && inspected?.mac ? inspected.mac : item.mac) || '';
  const webPort = (useInspected && inspected?.webPort ? inspected.webPort : item.httpPort) || 80;
  const rtspPort = (useInspected && inspected?.rtspPort ? inspected.rtspPort : item.rtspPort) || 554;
  const analogChannels = useInspected
    ? Number(inspected?.analogChannels || 0)
    : Number(item.analogChannels || 0);
  const ipChannels = useInspected
    ? Number(inspected?.ipChannels || 0)
    : Number(item.ipChannels || 0);
  const channelsCount = Math.max(
    1,
    Math.min(
      64,
      useInspected && inspected?.channelsCount
        ? inspected.channelsCount
        : item.channelsCount || (type === 'Câmera IP' ? 1 : 4)
    )
  );
  const cleanName =
    customName && customName.trim()
      ? customName.trim()
      : item.name && item.name !== item.ip && item.name !== model
      ? item.name
      : `${type === 'Câmera IP' ? 'CAM' : model.split(' ')[0]}_${item.ip.split('.').slice(-2).join('.')}`;

  const channels = Array.from({ length: channelsCount }, (_, idx) => {
    const num = idx + 1;
    const chMeta = useInspected && inspected?.channels ? inspected.channels.find((c) => c.number === num) : null;
    const chName = chMeta?.name || `Câmera ${String(num).padStart(2, '0')}`;
    return {
      id: `${devId}-ch-${num}`,
      deviceId: devId,
      number: num,
      name: chName,
      osdName: (chMeta?.osdName || chName).slice(0, 24),
      status: authFailed ? ('offline' as const) : ('online' as const),
      resolution: type === 'Câmera IP' ? '1920x1080' : '1280x720',
      fps: 15,
      bitrateKbps: 1024,
      codec: 'H.265' as const,
      ptzEnabled: idx === 0,
      audioEnabled: false,
    };
  });

  return {
    id: devId,
    groupId,
    name: cleanName,
    ip: item.ip,
    port: Number(item.port) || 37777,
    rtspPort,
    webPort,
    username: username.trim() || 'admin',
    password: password || '',
    type,
    model,
    serialNumber,
    mac,
    analogChannels,
    ipChannels,
    connectionType: 'IP/Domínio',
    connectionMode: 'ip',
    autoConnect: true,
    compatibilityMode: false,
    preferredBrowser: 'Google Chrome',
    protocol: item.protocol || 'Intelbras',
    status: authFailed ? 'auth_error' : 'online',
    statusMessage: authFailed ? 'Usuário ou senha incorretos (HTTP 401).' : undefined,
    channels,
  };
}

/* ----------------------------- 4. Dispositivos ---------------------------- */
export const DevicesView: React.FC<{
  devices: Device[];
  groups: DeviceGroup[];
  settings: SystemSettings;
  onRequestAuth: (label: string, action: () => void) => void;
  onAddDevice: () => void;
  onAddBatchDevices: (newDevices: Device[]) => void;
  onUpdateDevice: (devId: string, patch: Partial<Device>) => void;
  onEditDevice: (dev: Device) => void;
  onDeleteDevice: (devId: string) => void;
  onDeleteDevicesBatch: (devIds: string[]) => void;
  onSaveDefaultCreds: (user: string, pass: string) => void;
  onNotify: (msg: string) => void;
}> = ({
  devices,
  groups,
  settings,
  onRequestAuth,
  onAddDevice,
  onAddBatchDevices,
  onUpdateDevice,
  onEditDevice,
  onDeleteDevice,
  onDeleteDevicesBatch,
  onSaveDefaultCreds,
  onNotify,
}) => {
  const [defaultUser, setDefaultUser] = useState(settings.defaultDeviceUser || '');
  const [defaultPass, setDefaultPass] = useState(settings.defaultDevicePassword || '');
  const [selectedRegistered, setSelectedRegistered] = useState<Record<string, boolean>>({});
  const [discoveredSelected, setDiscoveredSelected] = useState<Record<string, boolean>>({});
  const [discovered, setDiscovered] = useState<DiscoveredDevice[]>([]);
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [scanning, setScanning] = useState(false);
  const [addingBatch, setAddingBatch] = useState(false);
  const [batchStatus, setBatchStatus] = useState('');
  const [scanError, setScanError] = useState('');
  const [filterText, setFilterText] = useState('');
  const [showRanges, setShowRanges] = useState(false);
  const [extraRanges, setExtraRanges] = useState(() => {
    try {
      return window.localStorage.getItem('mvideo_scan_ranges') || '';
    } catch {
      return '';
    }
  });
  const [extraPorts, setExtraPorts] = useState(() => {
    try {
      return window.localStorage.getItem('mvideo_scan_ports') || '37777, 34777, 31777, 554, 80, 8080';
    } catch {
      return '37777, 34777, 31777, 554, 80, 8080';
    }
  });
  const [reconnectingId, setReconnectingId] = useState<string | null>(null);
  const [showDefaultPass, setShowDefaultPass] = useState(false);

  // SIM Next style "Adicionar Dispositivos da Rede" credentials modal
  const [addModalItems, setAddModalItems] = useState<DiscoveredDevice[] | null>(null);
  const [modalName, setModalName] = useState('');
  const [modalUser, setModalUser] = useState('');
  const [modalPass, setModalPass] = useState('');
  const [modalShowPass, setModalShowPass] = useState(false);
  const [modalGroupId, setModalGroupId] = useState(groups[0]?.id || 'grp-padrao');
  const [modalSaveDefault, setModalSaveDefault] = useState(true);
  const [modalError, setModalError] = useState('');
  const [modalAuthFailures, setModalAuthFailures] = useState<Array<{ item: DiscoveredDevice; error: string }>>([]);

  useEffect(() => {
    setDefaultUser(settings.defaultDeviceUser || '');
    setDefaultPass(settings.defaultDevicePassword || '');
  }, [settings.defaultDeviceUser, settings.defaultDevicePassword]);

  const registeredIpSet = useMemo(
    () => new Set(devices.map((d) => d.ip.trim().toLowerCase())),
    [devices]
  );

  const filteredDiscovered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return discovered;
    return discovered.filter(
      (d) =>
        d.ip.toLowerCase().includes(q) ||
        d.model.toLowerCase().includes(q) ||
        d.type.toLowerCase().includes(q) ||
        (d.mac || '').toLowerCase().includes(q) ||
        (d.name || '').toLowerCase().includes(q)
    );
  }, [discovered, filterText]);

  const runScan = useCallback(
    async (withRanges?: boolean) => {
      const bridge = getDesktopBridge();
      if (!bridge) {
        setScanError('A varredura automática de rede (UDP 37810/3702) funciona no aplicativo instalado (.exe).');
        return;
      }
      setScanning(true);
      setScanError('');
      try {
        const rangeStr = (withRanges ? extraRanges : '').trim();
        if (withRanges && rangeStr) {
          try {
            window.localStorage.setItem('mvideo_scan_ranges', rangeStr);
            window.localStorage.setItem('mvideo_scan_ports', extraPorts);
          } catch {
            // ignore storage errors
          }
        }
        const parsedPorts = extraPorts
          .split(/[\s,;]+/)
          .map((p) => Number(p))
          .filter((p) => p > 0 && p <= 65535);

        const res = await discoverDevicesSmart({
          timeoutMs: 2800,
          includeOnvif: true,
          ranges: rangeStr || undefined,
          ports: parsedPorts.length > 0 ? parsedPorts : undefined,
        });
        if (res.interfaces?.length) setInterfaces(res.interfaces);
        if (!res.ok) {
          setScanError(
            res.needsExeUpdate
              ? 'Atualize o aplicativo (.exe) na aba Atualizar para ativar a varredura de rede.'
              : res.error || 'Falha ao varrer a rede local.'
          );
          return;
        }
        setDiscovered(res.devices);
        setDiscoveredSelected({});
        onNotify(
          res.devices.length > 0
            ? `${res.devices.length} dispositivo(s) localizado(s) na rede.`
            : 'Nenhum dispositivo encontrado na sub-rede local. Tente adicionar faixas extras (VLAN/Sub-rede).'
        );
      } finally {
        setScanning(false);
      }
    },
    [extraRanges, extraPorts, onNotify]
  );

  // Auto-scan when opening Dispositivos inside the desktop app (.exe)
  useEffect(() => {
    if (getDesktopBridge()) {
      void runScan(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedDiscoveredItems = useMemo(
    () => discovered.filter((d) => discoveredSelected[d.ip]),
    [discovered, discoveredSelected]
  );

  const selectedRegisteredIds = useMemo(
    () => devices.filter((d) => selectedRegistered[d.id]).map((d) => d.id),
    [devices, selectedRegistered]
  );

  const openAddModal = () => {
    if (selectedDiscoveredItems.length === 0) {
      onAddDevice();
      return;
    }
    const itemsToAdd = selectedDiscoveredItems.filter((d) => !registeredIpSet.has(d.ip.toLowerCase()));
    if (itemsToAdd.length === 0) {
      onNotify('Os dispositivos selecionados já estão cadastrados.');
      return;
    }
    const single = itemsToAdd.length === 1 ? itemsToAdd[0] : null;
    setModalName(
      single
        ? single.name && single.name !== single.ip && single.name !== single.model
          ? single.name
          : `${single.type === 'Câmera IP' ? 'CAM' : single.model.split(' ')[0]}_${single.ip.split('.').slice(-2).join('.')}`
        : ''
    );
    setModalUser(defaultUser.trim());
    setModalPass(defaultPass);
    setModalShowPass(false);
    setModalGroupId(groups[0]?.id || 'grp-padrao');
    setModalSaveDefault(true);
    setModalError('');
    setModalAuthFailures([]);
    setAddModalItems(itemsToAdd);
  };

  const submitAddModal = async (forceAddOnAuthError = false) => {
    if (!addModalItems || addModalItems.length === 0) return;
    const user = modalUser.trim();
    if (!user) {
      setModalError('Informe o Usuário do DVR/câmera (ex.: MPadmin ou admin).');
      return;
    }
    setModalError('');
    setModalAuthFailures([]);
    setAddingBatch(true);

    const pass = modalPass;
    const groupId = modalGroupId || groups[0]?.id || 'grp-padrao';
    const created: Device[] = [];
    const failedAuth: Array<{ item: DiscoveredDevice; error: string }> = [];
    let inspectedOkCount = 0;

    try {
      for (let i = 0; i < addModalItems.length; i++) {
        const item = addModalItems[i];
        setBatchStatus(`Testando login e canais de ${item.ip} (${i + 1}/${addModalItems.length})...`);
        let inspected: Awaited<ReturnType<typeof inspectDeviceSmart>> | null = null;
        if (getDesktopBridge()) {
          inspected = await inspectDeviceSmart({
            ip: item.ip,
            port: item.port,
            webPort: item.httpPort || 80,
            username: user,
            password: pass,
          });
          if (inspected.ok) {
            inspectedOkCount++;
          } else if (inspected.authFailed && !forceAddOnAuthError) {
            failedAuth.push({ item, error: inspected.error || 'Usuário ou senha incorretos (HTTP 401).' });
            continue;
          }
        }
        const customName = addModalItems.length === 1 ? modalName : undefined;
        created.push(buildBatchDeviceFromDiscovery(item, groupId, user, pass, inspected, customName));
      }

      if (modalSaveDefault && (inspectedOkCount > 0 || forceAddOnAuthError || !getDesktopBridge())) {
        setDefaultUser(user);
        setDefaultPass(pass);
        onSaveDefaultCreds(user, pass);
      }

      if (created.length > 0) {
        onAddBatchDevices(created);
      }

      if (failedAuth.length > 0) {
        setModalAuthFailures(failedAuth);
        setModalError(
          `Login recusado em ${failedAuth.length} dispositivo(s) (${failedAuth.map((f) => f.item.ip).join(', ')}). Confira o Usuário e a Senha do DVR.`
        );
        // Keep only the failed items in the modal so user can fix password and retry
        setAddModalItems(failedAuth.map((f) => f.item));
        if (created.length > 0) {
          onNotify(`${created.length} adicionado(s). ${failedAuth.length} recusou usuário/senha.`);
        }
        return;
      }

      setAddModalItems(null);
      setDiscoveredSelected({});
      if (inspectedOkCount > 0) {
        onNotify(`${created.length} dispositivo(s) adicionado(s) com login confirmado e canais reais importados!`);
      } else {
        onNotify(`${created.length} dispositivo(s) adicionado(s).`);
      }
    } finally {
      setBatchStatus('');
      setAddingBatch(false);
    }
  };

  const handleReconnectDevice = async (dev: Device) => {
    const bridge = getDesktopBridge();
    if (!bridge) {
      onNotify(`Reconectar ${dev.name} requer o aplicativo desktop.`);
      return;
    }
    setReconnectingId(dev.id);
    try {
      const test = await bridge.testDevice({
        ip: dev.ip,
        port: dev.port,
        rtspPort: dev.rtspPort,
        webPort: dev.webPort || 80,
      });
      if (!test.ok) {
        onUpdateDevice(dev.id, { status: 'offline', statusMessage: test.message });
        onNotify(`${dev.name}: Offline (${test.message})`);
        return;
      }
      const insp = await inspectDeviceSmart({
        ip: dev.ip,
        port: dev.port,
        webPort: dev.webPort || 80,
        username: dev.username || defaultUser || 'admin',
        password: dev.password || defaultPass || '',
      });
      if (insp.ok) {
        const nextChannels = (insp.channels || []).map((ch, idx) => {
          const prev = dev.channels[idx];
          return prev
            ? { ...prev, name: ch.name || prev.name, osdName: ch.osdName || prev.osdName, status: 'online' as const }
            : {
                id: `${dev.id}-ch-${ch.number}`,
                deviceId: dev.id,
                number: ch.number,
                name: ch.name,
                osdName: ch.osdName,
                status: 'online' as const,
                resolution: dev.type === 'Câmera IP' ? '1920x1080' : '1280x720',
                fps: 15,
                bitrateKbps: 1024,
                codec: 'H.265' as const,
                ptzEnabled: idx === 0,
                audioEnabled: false,
              };
        });
        onUpdateDevice(dev.id, {
          status: 'online',
          statusMessage: undefined,
          model: insp.model || dev.model,
          serialNumber: insp.serialNumber || dev.serialNumber,
          mac: insp.mac || dev.mac,
          webPort: insp.webPort || dev.webPort,
          rtspPort: insp.rtspPort || dev.rtspPort,
          type: insp.type || dev.type,
          analogChannels: insp.analogChannels ?? dev.analogChannels,
          ipChannels: insp.ipChannels ?? dev.ipChannels,
          channels: nextChannels.length > 0 ? nextChannels : dev.channels,
        });
        onNotify(`${dev.name}: Online! (${nextChannels.length} canal(is) sincronizado(s))`);
      } else if (insp.authFailed) {
        onUpdateDevice(dev.id, {
          status: 'auth_error',
          statusMessage: 'Usuário ou senha recusados pelo DVR (HTTP 401). Clique em Editar para corrigir.',
        });
        onNotify(`${dev.name}: Usuário ou senha incorretos! Clique no lápis (Editar) para informar o login certo.`);
      } else {
        onUpdateDevice(dev.id, { status: 'online', statusMessage: undefined });
        onNotify(`${dev.name}: Porta TCP acessível. ${insp.error || ''}`);
      }
    } finally {
      setReconnectingId(null);
    }
  };

  const onlineCount = devices.filter((d) => d.status === 'online').length;
  const newSelectedCount = selectedDiscoveredItems.filter((d) => !registeredIpSet.has(d.ip.toLowerCase())).length;

  return (
    <div className="h-full flex flex-col bg-[#d7dadc] overflow-hidden text-[#1f2428]">
      {/* TOP HALF: Dispositivos localizados na rede matching SIM Next */}
      <div className="flex-[0.46] min-h-[210px] flex flex-col px-3 pt-2.5">
        <div className="flex flex-wrap items-end justify-between gap-2 mb-1">
          <div>
            <div className="text-[12px] font-bold text-[#1f2428] flex items-center gap-2">
              <span>Dispositivos localizados na rede</span>
              {scanning && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#007a37]">
                  <Loader2 className="w-3 h-3 animate-spin" /> Varrendo rede (DHIP 37810 + ONVIF 3702)...
                </span>
              )}
              {batchStatus && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#1d64a6]">
                  <Loader2 className="w-3 h-3 animate-spin" /> {batchStatus}
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#3f464d] tabular-nums flex flex-wrap items-center gap-x-3">
              <span>Disp. Online: {discovered.length}</span>
              {interfaces.length > 0 && (
                <span className="text-[10.5px] text-[#555e67]">
                  Placas: {interfaces.map((i) => i.cidr).join(' · ')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-white border border-[#adb3b8] rounded-[2px] h-[28px] px-2">
              <Search className="w-3.5 h-3.5 text-[#6b7280] mr-1.5" />
              <input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filtrar IP, modelo ou MAC..."
                className="w-[155px] text-[11px] focus:outline-none"
              />
              {filterText && (
                <button type="button" onClick={() => setFilterText('')} className="cursor-pointer">
                  <X className="w-3 h-3 text-[#6b7280]" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowRanges((v) => !v)}
              className={`h-[28px] px-3 border rounded-[2px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
                showRanges
                  ? 'bg-[#007a37] text-white border-[#005f2b]'
                  : 'bg-[#f3f4f6] hover:bg-white border-[#b4b9be] text-[#1f2428]'
              }`}
              title="Varrer outras sub-redes / VLANs via TCP e unicast DHIP"
            >
              <Network className="w-3.5 h-3.5" />
              <span>Faixas Extras (VLAN)</span>
            </button>
          </div>
        </div>

        {showRanges && (
          <div className="mb-1.5 p-2 bg-[#e8ebee] border border-[#b4b9be] rounded-[2px] flex flex-wrap items-end gap-2 text-[11px]">
            <label className="flex flex-col gap-0.5 flex-1 min-w-[230px]">
              <span className="font-medium text-[#374151]">
                Sub-redes / IPs extras (separados por vírgula — ex: 192.168.1, 192.168.20, 192.168.77.1-254)
              </span>
              <input
                value={extraRanges}
                onChange={(e) => setExtraRanges(e.target.value)}
                placeholder="Ex: 192.168.1, 192.168.2, 192.168.6, 192.168.10, 192.168.20, 192.168.77"
                className="h-[26px] px-2 bg-white border border-[#adb3b8] rounded-[2px] font-mono text-[11px]"
              />
            </label>
            <label className="flex flex-col gap-0.5 w-[210px]">
              <span className="font-medium text-[#374151]">Portas TCP</span>
              <input
                value={extraPorts}
                onChange={(e) => setExtraPorts(e.target.value)}
                className="h-[26px] px-2 bg-white border border-[#adb3b8] rounded-[2px] font-mono text-[11px]"
              />
            </label>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void runScan(true)}
              className="h-[26px] px-4 bg-[#009944] hover:bg-[#007a37] disabled:opacity-60 text-white border border-[#007a37] rounded-[2px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Varrer Faixas
            </button>
          </div>
        )}

        <div className="flex-1 min-h-0 bg-white border border-[#adb3b8] overflow-auto vms-scroll">
          <table className="w-full text-[11.5px] border-collapse">
            <thead className="bg-[#bfc3c6] border-b border-[#a7adb2] text-left sticky top-0 z-10">
              <tr>
                <th className="py-1.5 px-2.5 w-[34px] border-r border-[#aeb4b9]">
                  <input
                    type="checkbox"
                    checked={
                      filteredDiscovered.length > 0 &&
                      filteredDiscovered.every((d) => discoveredSelected[d.ip])
                    }
                    onChange={(e) => {
                      const next: Record<string, boolean> = { ...discoveredSelected };
                      filteredDiscovered.forEach((d) => {
                        if (e.target.checked) next[d.ip] = true;
                        else delete next[d.ip];
                      });
                      setDiscoveredSelected(next);
                    }}
                  />
                </th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">IP</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Tipo</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Modelo</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Mac</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Porta</th>
                <th className="py-1.5 px-2.5 font-medium text-center w-[96px]">Interface Web</th>
              </tr>
            </thead>
            <tbody>
              {filteredDiscovered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-[11px] text-[#6b7280]">
                    {scanning ? (
                      <span className="inline-flex items-center gap-2 text-[#374151]">
                        <Loader2 className="w-4 h-4 animate-spin text-[#009944]" />
                        Procurando DVRs, NVRs e câmeras IP na rede local...
                      </span>
                    ) : scanError ? (
                      <span className="text-[#991b1b]">{scanError}</span>
                    ) : (
                      <span>
                        Nenhum dispositivo listado. Clique em <strong>Atualizar</strong> para varrer a rede local
                        (portas 37810/3702) ou abra <strong>Faixas Extras (VLAN)</strong> para buscar em outras sub-redes.
                      </span>
                    )}
                  </td>
                </tr>
              ) : (
                filteredDiscovered.map((item) => {
                  const alreadyAdded = registeredIpSet.has(item.ip.toLowerCase());
                  const checked = !!discoveredSelected[item.ip];
                  return (
                    <tr
                      key={item.ip}
                      onClick={() =>
                        setDiscoveredSelected((prev) => ({ ...prev, [item.ip]: !prev[item.ip] }))
                      }
                      className={`border-b border-[#e2e5e8] cursor-pointer ${
                        checked
                          ? 'bg-[#dbeafe]'
                          : alreadyAdded
                          ? 'bg-[#f0fdf4] hover:bg-[#dcfce7]'
                          : 'hover:bg-[#eef5fc]'
                      }`}
                    >
                      <td className="py-1 px-2.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setDiscoveredSelected((prev) => ({ ...prev, [item.ip]: e.target.checked }))
                          }
                        />
                      </td>
                      <td className="py-1 px-2.5 font-mono tabular-nums">
                        {item.ip}
                        {alreadyAdded && (
                          <span className="ml-2 text-[10px] font-sans font-semibold text-[#15803d]">
                            (Cadastrado)
                          </span>
                        )}
                      </td>
                      <td className="py-1 px-2.5">{item.type}</td>
                      <td className="py-1 px-2.5 font-medium">{item.model}</td>
                      <td className="py-1 px-2.5 font-mono text-[11px] text-[#374151]">
                        {item.mac || '—'}
                      </td>
                      <td className="py-1 px-2.5 font-mono tabular-nums">{item.port}</td>
                      <td className="py-1 px-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => {
                            const url = `http://${item.ip}:${item.httpPort || 80}`;
                            void openExternalUrlSmart(url);
                            onNotify(`Abrindo interface web: ${url}`);
                          }}
                          className="p-1 bg-[#e6e9ec] hover:bg-white border border-[#c5cad0] rounded-[2px] inline-flex items-center justify-center cursor-pointer"
                          title={`Abrir http://${item.ip}:${item.httpPort || 80}`}
                        >
                          <Globe className="w-3.5 h-3.5 text-[#374151]" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanning || addingBatch}
              onClick={() => void runScan(false)}
              className="h-[24px] px-4 bg-[#e8eaec] hover:bg-white disabled:opacity-60 border border-[#b4b9be] rounded-[2px] text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              {scanning ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Atualizar
            </button>
            <button
              type="button"
              disabled={addingBatch}
              onClick={openAddModal}
              className="h-[24px] px-4 bg-[#009944] hover:bg-[#007a37] disabled:opacity-60 text-white border border-[#007a37] rounded-[2px] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              {addingBatch ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {newSelectedCount > 0 ? `Adicionar (${newSelectedCount})` : 'Adicionar'}
            </button>
          </div>
          <span className="text-[10.5px] text-[#4b5563] pr-1">
            Ao clicar em <strong>Adicionar</strong>, será pedido o Usuário e Senha do DVR (para importar os canais).
          </span>
        </div>
      </div>

      {/* Middle Credentials Strip matching SIM Next */}
      <div className="px-3 py-1.5 flex flex-wrap items-end justify-end gap-x-3 gap-y-1.5 border-y border-[#c1c6cb] bg-[#d2d5d8]">
        <div className="flex flex-col gap-1 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="w-[46px] text-right">Usuário:</span>
            <input
              value={defaultUser}
              onChange={(e) => setDefaultUser(e.target.value)}
              placeholder="ex: MPadmin"
              className="h-[24px] w-[160px] px-2 bg-[#4d5965] text-white placeholder:text-white/50 border border-[#3d464f] rounded-[1px] font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={() => onSaveDefaultCreds(defaultUser.trim(), defaultPass)}
              className="h-[24px] px-4 bg-[#eceeef] hover:bg-white border border-[#b4b9be] rounded-[2px] text-[11px] cursor-pointer"
            >
              Salvar
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-[46px] text-right">Senha:</span>
            <div className="relative flex items-center">
              <input
                type={showDefaultPass ? 'text' : 'password'}
                value={defaultPass}
                onChange={(e) => setDefaultPass(e.target.value)}
                className="h-[24px] w-[160px] pl-2 pr-6 bg-[#4d5965] text-white border border-[#3d464f] rounded-[1px] font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={() => setShowDefaultPass((v) => !v)}
                className="absolute right-1.5 text-white/70 hover:text-white cursor-pointer"
                title={showDefaultPass ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showDefaultPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setDefaultUser('admin');
                setDefaultPass('');
                onNotify('Campos restaurados.');
              }}
              className="h-[24px] px-3 bg-[#eceeef] hover:bg-white border border-[#b4b9be] rounded-[2px] text-[11px] cursor-pointer"
            >
              Restaurar
            </button>
          </div>
        </div>
      </div>

      {/* BOTTOM HALF: Dispositivos cadastrados no sistema matching SIM Next */}
      <div className="flex-[0.54] min-h-[200px] flex flex-col px-3 pt-2 pb-3">
        <div className="flex items-center justify-between mb-1.5">
          <div>
            <div className="text-[12px] font-bold text-[#1f2428]">Dispositivos cadastrados no sistema</div>
            <div className="text-[11px] text-[#3f464d] tabular-nums">
              Todos: {devices.length} &nbsp; Online: {onlineCount}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {selectedRegisteredIds.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onRequestAuth(
                    `Excluir ${selectedRegisteredIds.length} dispositivo(s)`,
                    () => {
                      onDeleteDevicesBatch(selectedRegisteredIds);
                      setSelectedRegistered({});
                    }
                  )
                }
                className="h-[28px] px-3 bg-[#fee2e2] hover:bg-[#fecaca] text-[#991b1b] border border-[#fca5a5] rounded-[2px] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Excluir Selecionados ({selectedRegisteredIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => onRequestAuth('Adicionar dispositivo manualmente', onAddDevice)}
              className="h-[28px] px-3 bg-[#f3f4f6] hover:bg-white border border-[#a8aeb4] rounded-[2px] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#009944]" /> Adicionar Manualmente
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 bg-white border border-[#adb3b8] overflow-auto vms-scroll">
          <table className="w-full text-[11.5px] border-collapse">
            <thead className="bg-[#bfc3c6] border-b border-[#a7adb2] text-left sticky top-0 z-10">
              <tr>
                <th className="py-1.5 px-2 w-[30px] border-r border-[#aeb4b9]">
                  <input
                    type="checkbox"
                    checked={devices.length > 0 && devices.every((d) => selectedRegistered[d.id])}
                    onChange={(e) => {
                      const next: Record<string, boolean> = {};
                      if (e.target.checked) devices.forEach((d) => (next[d.id] = true));
                      setSelectedRegistered(next);
                    }}
                  />
                </th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Nome</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Tipo</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Modelo</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Conexão Atual</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Porta</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Canal Nº</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Status</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Número de Série</th>
                <th className="py-1.5 px-2.5 border-r border-[#aeb4b9] font-medium">Tipo de conexão</th>
                <th className="py-1.5 px-2.5 font-medium text-center">Gerenciar</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-[12px] text-[#6b7280]">
                    Nenhum dispositivo cadastrado. Selecione os equipamentos localizados acima e clique em{' '}
                    <strong>Adicionar</strong> ou use <strong>Adicionar Manualmente</strong>.
                  </td>
                </tr>
              ) : (
                devices.map((dev) => {
                  const isBusy = reconnectingId === dev.id;
                  const totalCh = dev.channels.length;
                  const ipCh = dev.ipChannels ? dev.ipChannels : 0;
                  return (
                    <tr key={dev.id} className="border-b border-[#e2e5e8] hover:bg-[#eef5fc]">
                      <td className="py-1.5 px-2">
                        <input
                          type="checkbox"
                          checked={!!selectedRegistered[dev.id]}
                          onChange={(e) =>
                            setSelectedRegistered((p) => ({ ...p, [dev.id]: e.target.checked }))
                          }
                        />
                      </td>
                      <td className="py-1.5 px-2.5 font-semibold">{dev.name}</td>
                      <td className="py-1.5 px-2.5">{dev.type}</td>
                      <td className="py-1.5 px-2.5">{dev.model}</td>
                      <td className="py-1.5 px-2.5 font-mono tabular-nums">{dev.ip}</td>
                      <td className="py-1.5 px-2.5 font-mono tabular-nums">{dev.port}</td>
                      <td className="py-1.5 px-2.5 font-mono tabular-nums">
                        {totalCh}/{ipCh}/0/0
                      </td>
                      <td className="py-1.5 px-2.5">
                        {dev.status === 'online' ? (
                          <span className="inline-flex items-center gap-1 font-medium text-[#15803d]">
                            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#16a34a] inline-block" />
                            Online
                          </span>
                        ) : dev.status === 'auth_error' ? (
                          <span
                            className="inline-flex items-center gap-1 font-medium text-[#b45309]"
                            title={dev.statusMessage || 'Usuário ou senha incorretos'}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 text-[#d97706]" />
                            Erro de login
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 font-medium text-[#b91c1c]"
                            title={dev.statusMessage || 'Sem resposta'}
                          >
                            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#dc2626] inline-block" />
                            Offline
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-[#4b5563]">
                        {dev.serialNumber || '—'}
                      </td>
                      <td className="py-1.5 px-2.5">{dev.connectionType}</td>
                      <td className="py-1.5 px-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onRequestAuth(`Editar ${dev.name}`, () => onEditDevice(dev))}
                            className="p-1 bg-[#e6e9ec] hover:bg-white border border-[#c5cad0] rounded-[2px] cursor-pointer"
                            title="Editar"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#374151]" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReconnectDevice(dev)}
                            className="p-1 bg-[#e6e9ec] hover:bg-white border border-[#c5cad0] rounded-[2px] cursor-pointer disabled:opacity-50"
                            title="Testar conexão e sincronizar canais/nomes do DVR"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#1d64a6] animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5 text-[#1d64a6]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestAuth(`Excluir ${dev.name}`, () => onDeleteDevice(dev.id))}
                            className="p-1 bg-[#e6e9ec] hover:bg-red-50 border border-[#c5cad0] rounded-[2px] cursor-pointer"
                            title="Excluir"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[#b91c1c]" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const url = `http://${dev.ip}:${dev.webPort || 80}`;
                              void openExternalUrlSmart(url);
                              onNotify(`Abrindo interface web: ${url}`);
                            }}
                            className="p-1 bg-[#e6e9ec] hover:bg-white border border-[#c5cad0] rounded-[2px] cursor-pointer"
                            title="Abrir Interface Web"
                          >
                            <Globe className="w-3.5 h-3.5 text-[#374151]" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SIM Next style modal for DVR/Camera Username & Password when adding discovered devices */}
      {addModalItems && addModalItems.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitAddModal(false);
            }}
            className="w-full max-w-[440px] bg-[#f4f5f6] border border-[#8e969e] rounded-[3px] shadow-2xl overflow-hidden text-[#1f2428]"
          >
            <div className="px-3.5 py-2 bg-[#2c343b] text-white flex items-center justify-between">
              <div className="text-[12.5px] font-semibold">
                {addModalItems.length === 1
                  ? `Adicionar ${addModalItems[0].model} (${addModalItems[0].ip})`
                  : `Adicionar ${addModalItems.length} dispositivos da rede`}
              </div>
              <button
                type="button"
                disabled={addingBatch}
                onClick={() => setAddModalItems(null)}
                className="text-white/75 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-[11.5px]">
              <div className="bg-white border border-[#cfd4d9] rounded-[2px] max-h-[110px] overflow-y-auto vms-scroll px-2.5 py-1.5 text-[11px]">
                {addModalItems.map((it) => (
                  <div key={it.ip} className="flex items-center justify-between py-0.5 border-b border-[#eef0f2] last:border-0">
                    <span className="font-mono font-semibold">{it.ip}</span>
                    <span className="text-[#4b5563] truncate mx-2">{it.model}</span>
                    <span className="font-mono text-[#6b7280]">:{it.port}</span>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-[#374151] bg-[#e8f0fe] border border-[#bfdbfe] rounded-[2px] px-2.5 py-1.5">
                Informe o <strong>Usuário</strong> e a <strong>Senha do próprio DVR/câmera</strong> (não é a senha 1022 do programa).
              </div>

              {addModalItems.length === 1 && (
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Nome do dispositivo</span>
                  <input
                    value={modalName}
                    onChange={(e) => setModalName(e.target.value)}
                    className="h-[30px] px-2.5 bg-white border border-[#aeb5bc] rounded-[2px] text-[12px]"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1">
                <span className="font-medium">Usuário do DVR / Câmera</span>
                <input
                  autoFocus
                  value={modalUser}
                  onChange={(e) => setModalUser(e.target.value)}
                  placeholder="Ex: MPadmin ou admin"
                  className="h-[30px] px-2.5 bg-white border border-[#aeb5bc] rounded-[2px] font-mono text-[12px]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-medium">Senha do DVR / Câmera</span>
                <div className="relative flex items-center">
                  <input
                    type={modalShowPass ? 'text' : 'password'}
                    value={modalPass}
                    onChange={(e) => setModalPass(e.target.value)}
                    className="h-[30px] w-full pl-2.5 pr-8 bg-white border border-[#aeb5bc] rounded-[2px] font-mono text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => setModalShowPass((v) => !v)}
                    className="absolute right-2 text-[#525a62] hover:text-[#1f2428] cursor-pointer"
                    title={modalShowPass ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {modalShowPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-medium">Grupo</span>
                <select
                  value={modalGroupId}
                  onChange={(e) => setModalGroupId(e.target.value)}
                  className="h-[30px] px-2 bg-white border border-[#aeb5bc] rounded-[2px] text-[12px]"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-[11px] text-[#374151]">
                <input
                  type="checkbox"
                  checked={modalSaveDefault}
                  onChange={(e) => setModalSaveDefault(e.target.checked)}
                  className="accent-[#009944]"
                />
                <span>Salvar como usuário/senha padrão para os próximos dispositivos</span>
              </label>

              {modalError && (
                <div className="p-2 bg-[#fef2f2] border border-[#fca5a5] rounded-[2px] text-[11px] text-[#991b1b] flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#dc2626]" />
                  <span>{modalError}</span>
                </div>
              )}

              {batchStatus && (
                <div className="text-[11px] text-[#1d64a6] flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{batchStatus}</span>
                </div>
              )}
            </div>

            <div className="px-4 py-2.5 bg-[#e5e7eb] border-t border-[#cfd4d9] flex flex-wrap items-center justify-end gap-2">
              {modalAuthFailures.length > 0 && (
                <button
                  type="button"
                  disabled={addingBatch}
                  onClick={() => void submitAddModal(true)}
                  className="h-[28px] px-3 bg-[#fef3c7] hover:bg-[#fde68a] border border-[#f59e0b] rounded-[2px] text-[11px] font-medium text-[#92400e] cursor-pointer"
                >
                  Adicionar mesmo assim
                </button>
              )}
              <button
                type="button"
                disabled={addingBatch}
                onClick={() => setAddModalItems(null)}
                className="h-[28px] px-3 bg-white hover:bg-[#f3f4f6] border border-[#adb3b8] rounded-[2px] text-[11px] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={addingBatch}
                className="h-[28px] px-4 bg-[#009944] hover:bg-[#007a37] disabled:opacity-60 text-white border border-[#007a37] rounded-[2px] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {addingBatch && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Testar e Adicionar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

/* ---------------------- 5. Config. de Dispositivos ------------------------ */
type DevConfigSection = 'menu' | 'encoder' | 'params' | 'ptz' | 'ivs' | 'recording';
type EncoderModalTab = 'av' | 'foto' | 'sobrepor';

interface EncoderDraft {
  streamType: 'Contínua' | 'Movimento' | 'Alarme';
  codec: 'H.265' | 'H.264' | 'MJPEG';
  resolution: string;
  fps: number;
  bitrateControl: 'CBR' | 'VBR';
  bitrateKbps: number;
  audioEnabled: boolean;
  audioCodec: 'G.711A' | 'G.711Mu' | 'AAC' | 'PCM';
  watermarkEnabled: boolean;
  watermarkText: string;
  extraEnabled: boolean;
  extraCodec: 'H.265' | 'H.264' | 'MJPEG';
  extraResolution: string;
  extraFps: number;
  extraBitrateControl: 'CBR' | 'VBR';
  extraBitrateKbps: number;
  extraAudioEnabled: boolean;
  extraAudioCodec: 'G.711A' | 'G.711Mu' | 'AAC' | 'PCM';
  snapshotResolution: string;
  snapshotQuality: number;
  snapshotInterval: number;
  osdName: string;
  osdShowTitle: boolean;
  osdShowTime: boolean;
}

const SIM_SELECT_CLS =
  'h-[24px] w-full max-w-[146px] px-1.5 text-[11px] font-medium text-white bg-[#4f5963] bg-gradient-to-b from-[#69747f] to-[#4f5963] border border-[#3d464f] rounded-[2px] focus:outline-none focus:ring-1 focus:ring-[#1d64a6] cursor-pointer [color-scheme:dark] [&>option]:bg-[#3f4750] [&>option]:text-white';

const SIM_INPUT_CLS =
  'h-[24px] w-full max-w-[200px] px-2 text-[11px] font-medium text-white bg-[#57626d] border border-[#3d464f] rounded-[2px] focus:outline-none focus:ring-1 focus:ring-[#1d64a6] placeholder:text-white/55';

const SIM_BTN_CLS =
  'h-[26px] min-w-[76px] px-3 text-[11px] font-medium text-[#1f2428] bg-gradient-to-b from-[#f8f9fa] to-[#dcdfe2] hover:from-white hover:to-[#e6e9ec] active:from-[#d4d8dc] active:to-[#e6e9ec] border border-[#9ea4aa] rounded-[2px] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] disabled:opacity-55 cursor-pointer';

const MAIN_BITRATE_OPTIONS = [
  256, 384, 512, 768, 1024, 1280, 1536, 1792, 2048, 2304, 3072, 4096, 6144, 8192,
];

const EXTRA_BITRATE_OPTIONS = [176, 256, 384, 512, 768, 1024, 1536, 2048];

function normalizeCodec(val?: string): 'H.265' | 'H.264' | 'MJPEG' {
  const up = (val || '').toUpperCase();
  if (up.includes('265') || up.includes('HEVC')) return 'H.265';
  if (up.includes('MJPEG') || up.includes('MJPG')) return 'MJPEG';
  return 'H.264';
}

function normalizeResLabel(val?: string, fallback = '720P'): string {
  const up = (val || '').trim().toUpperCase();
  if (!up) return fallback;
  if (up === '1280X720') return '720P';
  if (up === '1920X1080') return '1080P';
  if (up === '960X1080') return '1080N';
  if (up === '640X720') return '720N';
  if (up === '640X480') return 'VGA';
  if (up === '704X480') return 'D1';
  if (up === '960X480') return '960H';
  if (up === '352X480') return 'HD1';
  if (up === '352X240') return 'CIF';
  if (up === '176X120') return 'QCIF';
  if (up === '2560X1440') return '4M';
  if (up === '3840X2160') return '4K';
  return val!.trim();
}

function normalizeAudioCodec(val?: string): 'G.711A' | 'G.711Mu' | 'AAC' | 'PCM' {
  const up = (val || '').toUpperCase();
  if (up.includes('MU')) return 'G.711Mu';
  if (up.includes('AAC')) return 'AAC';
  if (up.includes('PCM')) return 'PCM';
  return 'G.711A';
}

function buildEncoderDraft(ch: NonNullable<Device['channels'][number]>): EncoderDraft {
  return {
    streamType: ch.streamType || 'Contínua',
    codec: normalizeCodec(ch.codec),
    resolution: normalizeResLabel(ch.resolution, '720P'),
    fps: ch.fps || 10,
    bitrateControl: ch.bitrateControl === 'VBR' ? 'VBR' : 'CBR',
    bitrateKbps: ch.bitrateKbps || 2304,
    audioEnabled: Boolean(ch.audioEnabled),
    audioCodec: normalizeAudioCodec(ch.audioCodec),
    watermarkEnabled: Boolean(ch.watermarkEnabled),
    watermarkText: ch.watermarkText || 'Intelbras',
    extraEnabled: ch.extraEnabled !== undefined ? ch.extraEnabled : true,
    extraCodec: normalizeCodec(ch.extraCodec || ch.codec),
    extraResolution: normalizeResLabel(ch.extraResolution, 'VGA'),
    extraFps: ch.extraFps || 10,
    extraBitrateControl: ch.extraBitrateControl === 'VBR' ? 'VBR' : 'CBR',
    extraBitrateKbps: ch.extraBitrateKbps || 256,
    extraAudioEnabled: Boolean(ch.extraAudioEnabled),
    extraAudioCodec: normalizeAudioCodec(ch.extraAudioCodec),
    snapshotResolution: normalizeResLabel(ch.snapshotResolution || ch.resolution, '720P'),
    snapshotQuality: ch.snapshotQuality || 4,
    snapshotInterval: ch.snapshotInterval || 1,
    osdName: ch.osdName || ch.name || '',
    osdShowTitle: ch.osdShowTitle !== undefined ? ch.osdShowTitle : true,
    osdShowTime: ch.osdShowTime !== undefined ? ch.osdShowTime : true,
  };
}

function getMainBitrateRef(res: string): string {
  const up = res.toUpperCase();
  if (up === '4K' || up === '4M') return '1024kbps - 6144kbps';
  if (up === '1080P') return '512kbps - 4096kbps';
  if (up === '1080N' || up === '720P') return '256kbps - 2304kbps';
  return '176kbps - 1536kbps';
}

export const DeviceConfigView: React.FC<{
  devices: Device[];
  groups: DeviceGroup[];
  setDevices: React.Dispatch<React.SetStateAction<Device[]>>;
  onRequestAuth: (label: string, action: () => void) => void;
  onNotify: (msg: string) => void;
}> = ({ devices, groups, setDevices, onRequestAuth, onNotify }) => {
  const [search, setSearch] = useState('');
  const [expandedDevs, setExpandedDevs] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (devices[0]?.id) init[devices[0].id] = true;
    return init;
  });
  const [selectedDevId, setSelectedDevId] = useState<string | null>(devices[0]?.id ?? null);
  const [selectedChId, setSelectedChId] = useState<string | null>(devices[0]?.channels[0]?.id ?? null);
  const [section, setSection] = useState<DevConfigSection>('menu');
  const [encoderTab, setEncoderTab] = useState<EncoderModalTab>('av');
  const [encoderDraft, setEncoderDraft] = useState<EncoderDraft | null>(null);
  const [encoderLoading, setEncoderLoading] = useState(false);
  const [encoderSaving, setEncoderSaving] = useState(false);
  const [encoderNote, setEncoderNote] = useState<{ kind: 'info' | 'ok' | 'warn'; text: string } | null>(null);

  const selectedDev = devices.find((d) => d.id === selectedDevId) || null;
  const selectedCh = selectedDev?.channels.find((c) => c.id === selectedChId) || selectedDev?.channels[0] || null;

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.ip.toLowerCase().includes(q) ||
        d.channels.some((c) => (c.osdName || c.name).toLowerCase().includes(q))
    );
  }, [devices, search]);

  const loadEncoderForChannel = useCallback(
    async (dev: Device, ch: NonNullable<Device['channels'][number]>) => {
      const localDraft = buildEncoderDraft(ch);
      setEncoderDraft(localDraft);
      setEncoderNote(null);
      setEncoderLoading(true);
      const res = await fetchDvrEncodeConfig(dev, ch.number);
      setEncoderLoading(false);
      if (res.ok && res.data) {
        const d = res.data;
        setEncoderDraft({
          streamType: localDraft.streamType,
          codec: normalizeCodec(d.codec || localDraft.codec),
          resolution: normalizeResLabel(d.resolution || localDraft.resolution, '720P'),
          fps: d.fps || localDraft.fps,
          bitrateControl: (d.bitrateControl || '').toUpperCase() === 'VBR' ? 'VBR' : 'CBR',
          bitrateKbps: d.bitrateKbps || localDraft.bitrateKbps,
          audioEnabled: d.audioEnabled !== undefined ? d.audioEnabled : localDraft.audioEnabled,
          audioCodec: normalizeAudioCodec(d.audioCodec || localDraft.audioCodec),
          watermarkEnabled: d.watermarkEnabled !== undefined ? d.watermarkEnabled : localDraft.watermarkEnabled,
          watermarkText: d.watermarkText || localDraft.watermarkText,
          extraEnabled: d.extraEnabled !== undefined ? d.extraEnabled : localDraft.extraEnabled,
          extraCodec: normalizeCodec(d.extraCodec || localDraft.extraCodec),
          extraResolution: normalizeResLabel(d.extraResolution || localDraft.extraResolution, 'VGA'),
          extraFps: d.extraFps || localDraft.extraFps,
          extraBitrateControl: (d.extraBitrateControl || '').toUpperCase() === 'VBR' ? 'VBR' : 'CBR',
          extraBitrateKbps: d.extraBitrateKbps || localDraft.extraBitrateKbps,
          extraAudioEnabled: d.extraAudioEnabled !== undefined ? d.extraAudioEnabled : localDraft.extraAudioEnabled,
          extraAudioCodec: normalizeAudioCodec(d.extraAudioCodec || localDraft.extraAudioCodec),
          snapshotResolution: normalizeResLabel(d.snapshotResolution || localDraft.snapshotResolution, '720P'),
          snapshotQuality: d.snapshotQuality || localDraft.snapshotQuality,
          snapshotInterval: d.snapshotInterval || localDraft.snapshotInterval,
          osdName: d.osdName || localDraft.osdName,
          osdShowTitle: d.osdShowTitle !== undefined ? d.osdShowTitle : localDraft.osdShowTitle,
          osdShowTime: d.osdShowTime !== undefined ? d.osdShowTime : localDraft.osdShowTime,
        });
        setEncoderNote({ kind: 'ok', text: 'Configuração carregada diretamente do DVR.' });
      } else if (res.error) {
        setEncoderNote({ kind: 'info', text: res.error });
      }
    },
    []
  );

  // When opening Encoder or switching channel while Encoder modal is open, load draft & real DVR config
  useEffect(() => {
    if (section === 'encoder' && selectedDev && selectedCh) {
      void loadEncoderForChannel(selectedDev, selectedCh);
    }
  }, [section, selectedDev?.id, selectedCh?.id, loadEncoderForChannel]);

  const updateChannel = (patch: Partial<NonNullable<typeof selectedCh>>) => {
    if (!selectedDev || !selectedCh) return;
    onRequestAuth(`Alterar configuração de ${selectedCh.name}`, () => {
      setDevices((prev) =>
        prev.map((d) =>
          d.id === selectedDev.id
            ? {
                ...d,
                channels: d.channels.map((c) => (c.id === selectedCh.id ? { ...c, ...patch } : c)),
              }
            : d
        )
      );
      onNotify(`Configuração salva em ${selectedCh.name}.`);
    });
  };

  const commitEncoder = (closeAfter: boolean) => {
    if (!selectedDev || !selectedCh || !encoderDraft) return;
    const draftSnapshot = { ...encoderDraft };
    onRequestAuth(`Alterar Encoder de ${selectedCh.osdName || selectedCh.name}`, () => {
      void (async () => {
        setEncoderSaving(true);
        // Save locally right away in MVideo state
        setDevices((prev) =>
          prev.map((d) =>
            d.id === selectedDev.id
              ? {
                  ...d,
                  channels: d.channels.map((c) =>
                    c.id === selectedCh.id
                      ? {
                          ...c,
                          osdName: draftSnapshot.osdName.trim() || c.osdName,
                          streamType: draftSnapshot.streamType,
                          codec: draftSnapshot.codec,
                          resolution: draftSnapshot.resolution,
                          fps: draftSnapshot.fps,
                          bitrateControl: draftSnapshot.bitrateControl,
                          bitrateKbps: draftSnapshot.bitrateKbps,
                          audioEnabled: draftSnapshot.audioEnabled,
                          audioCodec: draftSnapshot.audioCodec,
                          watermarkEnabled: draftSnapshot.watermarkEnabled,
                          watermarkText: draftSnapshot.watermarkText,
                          extraEnabled: draftSnapshot.extraEnabled,
                          extraCodec: draftSnapshot.extraCodec,
                          extraResolution: draftSnapshot.extraResolution,
                          extraFps: draftSnapshot.extraFps,
                          extraBitrateControl: draftSnapshot.extraBitrateControl,
                          extraBitrateKbps: draftSnapshot.extraBitrateKbps,
                          extraAudioEnabled: draftSnapshot.extraAudioEnabled,
                          extraAudioCodec: draftSnapshot.extraAudioCodec,
                          snapshotResolution: draftSnapshot.snapshotResolution,
                          snapshotQuality: draftSnapshot.snapshotQuality,
                          snapshotInterval: draftSnapshot.snapshotInterval,
                          osdShowTitle: draftSnapshot.osdShowTitle,
                          osdShowTime: draftSnapshot.osdShowTime,
                        }
                      : c
                  ),
                }
              : d
          )
        );

        const dvrRes = await saveDvrEncodeConfig(selectedDev, selectedCh.number, {
          codec: draftSnapshot.codec,
          resolution: draftSnapshot.resolution,
          fps: draftSnapshot.fps,
          bitrateControl: draftSnapshot.bitrateControl,
          bitrateKbps: draftSnapshot.bitrateKbps,
          audioEnabled: draftSnapshot.audioEnabled,
          audioCodec: draftSnapshot.audioCodec,
          extraEnabled: draftSnapshot.extraEnabled,
          extraCodec: draftSnapshot.extraCodec,
          extraResolution: draftSnapshot.extraResolution,
          extraFps: draftSnapshot.extraFps,
          extraBitrateControl: draftSnapshot.extraBitrateControl,
          extraBitrateKbps: draftSnapshot.extraBitrateKbps,
          extraAudioEnabled: draftSnapshot.extraAudioEnabled,
          extraAudioCodec: draftSnapshot.extraAudioCodec,
          snapshotResolution: draftSnapshot.snapshotResolution,
          snapshotQuality: draftSnapshot.snapshotQuality,
          snapshotInterval: draftSnapshot.snapshotInterval,
          osdName: draftSnapshot.osdName.trim(),
          osdShowTitle: draftSnapshot.osdShowTitle,
          osdShowTime: draftSnapshot.osdShowTime,
        });

        setEncoderSaving(false);
        if (dvrRes.ok) {
          setEncoderNote({ kind: 'ok', text: 'Aplicado no DVR e salvo no MVideo.' });
          onNotify(`Encoder salvo no DVR (${selectedCh.osdName || selectedCh.name}).`);
        } else {
          setEncoderNote({
            kind: 'warn',
            text: `Salvo no MVideo. ${dvrRes.error || 'DVR não respondeu.'}`,
          });
          onNotify(`Encoder salvo localmente em ${selectedCh.osdName || selectedCh.name}.`);
        }
        if (closeAfter) {
          setSection('menu');
        }
      })();
    });
  };

  const mainBitrateList = useMemo(() => {
    const cur = encoderDraft?.bitrateKbps;
    if (cur && !MAIN_BITRATE_OPTIONS.includes(cur)) {
      return [...MAIN_BITRATE_OPTIONS, cur].sort((a, b) => a - b);
    }
    return MAIN_BITRATE_OPTIONS;
  }, [encoderDraft?.bitrateKbps]);

  const extraBitrateList = useMemo(() => {
    const cur = encoderDraft?.extraBitrateKbps;
    if (cur && !EXTRA_BITRATE_OPTIONS.includes(cur)) {
      return [...EXTRA_BITRATE_OPTIONS, cur].sort((a, b) => a - b);
    }
    return EXTRA_BITRATE_OPTIONS;
  }, [encoderDraft?.extraBitrateKbps]);

  return (
    <div className="h-full flex bg-[#e4e6e8] overflow-hidden text-[#1f2428] select-none">
      {/* Left Device Tree matching Intelbras SIM Next */}
      <aside className="w-[232px] shrink-0 bg-[#cfd2d4] border-r border-[#aab0b6] flex flex-col h-full">
        <div className="p-2 border-b border-[#b7bcc1]">
          <div className="flex items-center bg-[#5d6873] h-[24px] rounded-[1px]">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar"
              className="flex-1 min-w-0 bg-transparent px-2 text-[11px] text-white placeholder:text-white/75 focus:outline-none"
            />
            {search ? (
              <button type="button" onClick={() => setSearch('')} className="px-1 text-white cursor-pointer">
                <X className="w-3 h-3" />
              </button>
            ) : (
              <Search className="w-3.5 h-3.5 text-white mr-1.5" />
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto vms-scroll py-1.5 text-[11px]">
          {groups.map((grp) => (
            <div key={grp.id}>
              <div className="flex items-center gap-1 px-2 py-0.5 font-semibold text-[#1f2428]">
                <ChevronDown className="w-3 h-3 text-[#4b5563]" />
                <span>{grp.name}</span>
              </div>
              <div className="pl-2">
                {filteredDevices.filter((d) => d.groupId === grp.id).length === 0 ? (
                  <div className="px-4 py-2 text-[10.5px] text-[#525a62]">
                    Nenhum dispositivo cadastrado.
                  </div>
                ) : (
                  filteredDevices
                    .filter((d) => d.groupId === grp.id)
                    .map((dev) => {
                      const isExp = !!expandedDevs[dev.id] || search.trim().length > 0;
                      const isDevSel = selectedDevId === dev.id && !selectedChId;
                      return (
                        <div key={dev.id}>
                          <div
                            onClick={() => {
                              setSelectedDevId(dev.id);
                              setSelectedChId(dev.channels[0]?.id ?? null);
                              setExpandedDevs((p) => ({ ...p, [dev.id]: true }));
                            }}
                            className={`flex items-center gap-1 px-1.5 py-[2.5px] cursor-pointer ${
                              isDevSel ? 'bg-[#0078d7] text-white' : 'hover:bg-[#dfe4e9]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedDevs((p) => ({ ...p, [dev.id]: !p[dev.id] }));
                              }}
                              className="cursor-pointer"
                            >
                              {isExp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            </button>
                            <Server className="w-3 h-3 shrink-0 text-[#4b5563]" />
                            <span className="truncate">{dev.name}</span>
                          </div>
                          {isExp && (
                            <div className="pl-5">
                              {dev.channels.map((ch) => {
                                const isChSel = selectedChId === ch.id;
                                return (
                                  <div
                                    key={ch.id}
                                    onClick={() => {
                                      setSelectedDevId(dev.id);
                                      setSelectedChId(ch.id);
                                    }}
                                    className={`flex items-center gap-1.5 px-1.5 py-[2px] cursor-pointer ${
                                      isChSel ? 'bg-[#0078d7] text-white' : 'hover:bg-[#dfe4e9]'
                                    }`}
                                  >
                                    <Video className="w-3 h-3 shrink-0" />
                                    <span className="truncate">{ch.osdName || ch.name}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>
            </div>
          ))}
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 mt-1 text-[#2c333a]">
            <FolderPlus className="w-3.5 h-3.5 text-[#469835]" />
            <span>Novo Grupo</span>
          </div>
        </div>
      </aside>

      {/* Right Icon Categories Panel matching Intelbras SIM Next */}
      <div className="relative flex-1 min-w-0 p-6 overflow-y-auto vms-scroll bg-[#e4e6e8]">
        {/* Always show category grid behind floating Encoder window just like SIM Next */}
        {section === 'menu' || section === 'encoder' ? (
          <div className="space-y-12 max-w-[900px]">
            {/* Geral */}
            <div>
              <h3 className="text-[13px] font-semibold text-[#1d64a6] pb-1.5 border-b border-[#c5c9cd] mb-5">
                Geral
              </h3>
              <div className="flex flex-wrap gap-10 px-2">
                {[
                  { id: 'encoder' as const, label: 'Encoder', icon: <FileCode2 className="w-6 h-6 text-white" /> },
                  { id: 'params' as const, label: 'Parâmetros', icon: <Image className="w-6 h-6 text-white" /> },
                  { id: 'ptz' as const, label: 'PTZ', icon: <Eye className="w-6 h-6 text-white" /> },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'encoder') setEncoderTab('av');
                      setSection(item.id);
                    }}
                    className="flex flex-col items-center gap-2 w-[78px] cursor-pointer group"
                  >
                    <div className="w-[48px] h-[48px] rounded-[7px] bg-[#3f4f5e] group-hover:bg-[#007a37] flex items-center justify-center shadow-sm transition-colors">
                      {item.icon}
                    </div>
                    <span className="text-[11px] font-medium text-[#2c333a]">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Eventos */}
            <div>
              <h3 className="text-[13px] font-semibold text-[#1d64a6] pb-1.5 border-b border-[#c5c9cd] mb-5">
                Eventos
              </h3>
              <div className="flex flex-wrap gap-10 px-2">
                <button
                  type="button"
                  onClick={() => setSection('ivs')}
                  className="flex flex-col items-center gap-2 w-[90px] cursor-pointer group text-center"
                >
                  <div className="w-[48px] h-[48px] rounded-[7px] bg-[#3f4f5e] group-hover:bg-[#007a37] flex items-center justify-center shadow-sm transition-colors">
                    <Activity className="w-6 h-6 text-white" />
                  </div>
                  <span className="text-[11px] font-medium text-[#2c333a] leading-tight">
                    Inteligências de Vídeo
                  </span>
                </button>
              </div>
            </div>

            {/* Gravação */}
            <div>
              <h3 className="text-[13px] font-semibold text-[#1d64a6] pb-1.5 border-b border-[#c5c9cd] mb-5">
                Gravação
              </h3>
              <div className="flex flex-wrap gap-10 px-2">
                <button
                  type="button"
                  onClick={() => setSection('recording')}
                  className="flex flex-col items-center gap-2 w-[78px] cursor-pointer group"
                >
                  <div className="w-[48px] h-[48px] rounded-[7px] bg-[#3f4f5e] group-hover:bg-[#007a37] flex items-center justify-center shadow-sm transition-colors">
                    <HardDrive className="w-6 h-6 text-white" />
                  </div>
                  <span className="text-[11px] font-medium text-[#2c333a]">Gravação</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-[680px]">
            <button
              type="button"
              onClick={() => setSection('menu')}
              className="mb-4 px-3 py-1.5 bg-[#f4f5f6] hover:bg-white border border-[#b4b9be] rounded-[2px] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Voltar
            </button>

            {!selectedCh ? (
              <div className="bg-white border border-[#c5c9cd] rounded-[2px] p-6 text-center text-[12px] text-[#5c646c]">
                <Camera className="w-7 h-7 mx-auto mb-2 opacity-40" />
                Cadastre um dispositivo na aba <strong>Dispositivos</strong> e selecione um canal à esquerda para editar esta configuração.
              </div>
            ) : (
              <div className="bg-white border border-[#c5c9cd] rounded-[2px] p-5 space-y-4 text-[12px]">
                <div className="border-b border-[#e2e5e8] pb-2 font-bold text-[#1d64a6]">
                  {selectedDev?.name} · {selectedCh.osdName || selectedCh.name}
                </div>

                {section === 'params' && (
                  <div className="space-y-3">
                    <label className="flex flex-col gap-1">
                      Brilho ({selectedCh.brightness ?? 50})
                      <input type="range" min={0} max={100} defaultValue={selectedCh.brightness ?? 50} onMouseUp={(e) => updateChannel({ brightness: Number((e.target as HTMLInputElement).value) })} className="accent-[#009944]" />
                    </label>
                    <label className="flex flex-col gap-1">
                      Contraste ({selectedCh.contrast ?? 50})
                      <input type="range" min={0} max={100} defaultValue={selectedCh.contrast ?? 50} onMouseUp={(e) => updateChannel({ contrast: Number((e.target as HTMLInputElement).value) })} className="accent-[#009944]" />
                    </label>
                    <label className="flex flex-col gap-1">
                      Saturação ({selectedCh.saturation ?? 50})
                      <input type="range" min={0} max={100} defaultValue={selectedCh.saturation ?? 50} onMouseUp={(e) => updateChannel({ saturation: Number((e.target as HTMLInputElement).value) })} className="accent-[#009944]" />
                    </label>
                  </div>
                )}

                {section === 'ptz' && (
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Habilitar controle PTZ neste canal</span>
                    <input
                      type="checkbox"
                      checked={selectedCh.ptzEnabled}
                      onChange={() => updateChannel({ ptzEnabled: !selectedCh.ptzEnabled })}
                      className="w-4 h-4 accent-[#009944]"
                    />
                  </label>
                )}

                {section === 'ivs' && (
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Ativar Inteligência de Vídeo (Linha / Cerca Virtual)</span>
                    <input
                      type="checkbox"
                      checked={!!selectedCh.ivsEnabled}
                      onChange={() => updateChannel({ ivsEnabled: !selectedCh.ivsEnabled })}
                      className="w-4 h-4 accent-[#009944]"
                    />
                  </label>
                )}

                {section === 'recording' && (
                  <div className="space-y-2 text-[11.5px] text-[#353d44]">
                    <p>Configure o stream de gravação e o áudio captado neste canal.</p>
                    <label className="flex items-center justify-between cursor-pointer pt-2">
                      <span>Gravar áudio quando disponível</span>
                      <input
                        type="checkbox"
                        checked={selectedCh.audioEnabled}
                        onChange={() => updateChannel({ audioEnabled: !selectedCh.audioEnabled })}
                        className="w-4 h-4 accent-[#009944]"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SIM Next-style Floating Encoder Modal */}
        {section === 'encoder' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center p-4 bg-black/15">
            <div className="w-full max-w-[820px] bg-[#e9eaec] border border-[#5f6870] shadow-[0_12px_32px_rgba(0,0,0,0.35)] rounded-[3px] overflow-hidden flex flex-col max-h-[94%]">
              {/* Dark Charcoal Title Bar */}
              <div className="h-[28px] bg-gradient-to-b from-[#69737b] to-[#525a61] px-2.5 flex items-center justify-between border-b border-[#3e464d] shrink-0">
                <div className="w-5" />
                <div className="text-[11.5px] font-semibold text-white truncate px-2">
                  Config. de Encoder
                  {selectedCh && selectedDev
                    ? ` - ${selectedCh.osdName || selectedCh.name} - ${selectedDev.name}`
                    : ''}
                </div>
                <button
                  type="button"
                  onClick={() => setSection('menu')}
                  className="w-5 h-5 flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 rounded-[2px] cursor-pointer"
                  aria-label="Fechar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {!selectedCh || !selectedDev || !encoderDraft ? (
                <div className="p-8 text-center text-[12px] text-[#454d54] bg-[#efefef]">
                  <Camera className="w-7 h-7 mx-auto mb-2 opacity-40" />
                  Cadastre um dispositivo na aba <strong>Dispositivos</strong> e selecione uma câmera na árvore à esquerda.
                  <div className="mt-4">
                    <button type="button" onClick={() => setSection('menu')} className={SIM_BTN_CLS}>
                      Fechar
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Main Body: Left Vertical Tabs + Right Settings Area */}
                  <div className="flex flex-1 min-h-[420px] overflow-hidden">
                    {/* Left Tab Rail */}
                    <div className="w-[152px] shrink-0 bg-[#b7babd] border-r border-[#9ea3a8] flex flex-col pt-1">
                      {(
                        [
                          { id: 'av', label: 'Áudio/Vídeo' },
                          { id: 'foto', label: 'Foto' },
                          { id: 'sobrepor', label: 'Sobrepor' },
                        ] as const
                      ).map((tab) => {
                        const active = encoderTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setEncoderTab(tab.id)}
                            className={`h-[46px] px-4 text-left text-[11.5px] font-medium border-b border-[#a5a9ad] transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1e242a] text-white'
                                : 'bg-[#b7babd] text-[#2a3138] hover:bg-[#c5c8cb]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Right Tab Content */}
                    <div className="flex-1 min-w-0 bg-[#f0f1f2] p-5 overflow-y-auto vms-scroll text-[11.5px] text-[#22282e]">
                      {encoderTab === 'av' && (
                        <div className="space-y-4">
                          {/* Two-Column Streams */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            {/* Stream Principal */}
                            <div className="space-y-2.5">
                              <h4 className="text-[12px] font-bold text-[#15191e] mb-3">
                                Stream principal
                              </h4>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Tipo de stream</span>
                                <select
                                  value={encoderDraft.streamType}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      streamType: e.target.value as EncoderDraft['streamType'],
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  <option value="Contínua">Contínua</option>
                                  <option value="Movimento">Movimento</option>
                                  <option value="Alarme">Alarme</option>
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Compressão</span>
                                <select
                                  value={encoderDraft.codec}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      codec: e.target.value as EncoderDraft['codec'],
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  <option value="H.264">H.264</option>
                                  <option value="H.265">H.265</option>
                                  <option value="MJPEG">MJPEG</option>
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Resolução</span>
                                <select
                                  value={encoderDraft.resolution}
                                  onChange={(e) =>
                                    setEncoderDraft({ ...encoderDraft, resolution: e.target.value })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  {['4K', '4M', '1080P', '1080N', '720P', '720N', '960H', 'D1', 'VGA', 'CIF'].map((r) => (
                                    <option key={r} value={r}>
                                      {r}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>FPS</span>
                                <select
                                  value={encoderDraft.fps}
                                  onChange={(e) =>
                                    setEncoderDraft({ ...encoderDraft, fps: Number(e.target.value) })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  {[1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30].map((f) => (
                                    <option key={f} value={f}>
                                      {f}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Tipo</span>
                                <select
                                  value={encoderDraft.bitrateControl}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      bitrateControl: e.target.value as 'CBR' | 'VBR',
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  <option value="CBR">Constante</option>
                                  <option value="VBR">Variável</option>
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Bit Rate</span>
                                <select
                                  value={encoderDraft.bitrateKbps}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      bitrateKbps: Number(e.target.value),
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  {mainBitrateList.map((br) => (
                                    <option key={br} value={br}>
                                      {br} kbps
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                <span>Referência</span>
                                <span className="text-[11px] text-[#3f464d]">
                                  {getMainBitrateRef(encoderDraft.resolution)}
                                </span>
                              </div>
                            </div>

                            {/* Stream Extra */}
                            <div className="space-y-2.5">
                              <div>
                                <h4 className="text-[12px] font-bold text-[#15191e]">
                                  Stream extra
                                </h4>
                                <label className="inline-flex items-center gap-1.5 mt-1 cursor-pointer text-[11px]">
                                  <input
                                    type="checkbox"
                                    checked={encoderDraft.extraEnabled}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraEnabled: e.target.checked,
                                      })
                                    }
                                    className="w-3.5 h-3.5 accent-[#3a4550]"
                                  />
                                  <span>Habilitar Vídeo</span>
                                </label>
                                <div className="h-px bg-[#cfd3d7] mt-1.5 mb-2" />
                              </div>

                              <div className={encoderDraft.extraEnabled ? 'space-y-2.5' : 'space-y-2.5 opacity-55 pointer-events-none'}>
                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>Compressão</span>
                                  <select
                                    value={encoderDraft.extraCodec}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraCodec: e.target.value as EncoderDraft['extraCodec'],
                                      })
                                    }
                                    className={SIM_SELECT_CLS}
                                  >
                                    <option value="H.264">H.264</option>
                                    <option value="H.265">H.265</option>
                                    <option value="MJPEG">MJPEG</option>
                                  </select>
                                </div>

                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>Resolução</span>
                                  <select
                                    value={encoderDraft.extraResolution}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraResolution: e.target.value,
                                      })
                                    }
                                    className={SIM_SELECT_CLS}
                                  >
                                    {['720P', 'D1', 'VGA', 'HD1', 'CIF', 'QCIF'].map((r) => (
                                      <option key={r} value={r}>
                                        {r}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>FPS</span>
                                  <select
                                    value={encoderDraft.extraFps}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraFps: Number(e.target.value),
                                      })
                                    }
                                    className={SIM_SELECT_CLS}
                                  >
                                    {[1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30].map((f) => (
                                      <option key={f} value={f}>
                                        {f}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>Tipo</span>
                                  <select
                                    value={encoderDraft.extraBitrateControl}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraBitrateControl: e.target.value as 'CBR' | 'VBR',
                                      })
                                    }
                                    className={SIM_SELECT_CLS}
                                  >
                                    <option value="CBR">Constante</option>
                                    <option value="VBR">Variável</option>
                                  </select>
                                </div>

                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>Bit Rate</span>
                                  <select
                                    value={encoderDraft.extraBitrateKbps}
                                    onChange={(e) =>
                                      setEncoderDraft({
                                        ...encoderDraft,
                                        extraBitrateKbps: Number(e.target.value),
                                      })
                                    }
                                    className={SIM_SELECT_CLS}
                                  >
                                    {extraBitrateList.map((br) => (
                                      <option key={br} value={br}>
                                        {br} kbps
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                                  <span>Referência</span>
                                  <span className="text-[11px] text-[#3f464d]">176kbps - 1024kbps</span>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="h-px bg-[#cfd3d7]" />

                          {/* Two-Column Audio Settings */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                            <div className="space-y-2">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={encoderDraft.audioEnabled}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      audioEnabled: e.target.checked,
                                    })
                                  }
                                  className="w-3.5 h-3.5 accent-[#3a4550]"
                                />
                                <span>Habilitar Áudio</span>
                              </label>
                              <div className={`grid grid-cols-[120px_1fr] items-center gap-2 ${encoderDraft.audioEnabled ? '' : 'opacity-55 pointer-events-none'}`}>
                                <span>Modo</span>
                                <select
                                  value={encoderDraft.audioCodec}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      audioCodec: e.target.value as EncoderDraft['audioCodec'],
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  <option value="G.711A">G.711A</option>
                                  <option value="G.711Mu">G.711Mu</option>
                                  <option value="AAC">AAC</option>
                                  <option value="PCM">PCM</option>
                                </select>
                              </div>
                            </div>

                            <div className="space-y-2">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                                <input
                                  type="checkbox"
                                  checked={encoderDraft.extraAudioEnabled}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      extraAudioEnabled: e.target.checked,
                                    })
                                  }
                                  className="w-3.5 h-3.5 accent-[#3a4550]"
                                />
                                <span>Habilitar Áudio</span>
                              </label>
                              <div className={`grid grid-cols-[120px_1fr] items-center gap-2 ${encoderDraft.extraAudioEnabled ? '' : 'opacity-55 pointer-events-none'}`}>
                                <span>Modo</span>
                                <select
                                  value={encoderDraft.extraAudioCodec}
                                  onChange={(e) =>
                                    setEncoderDraft({
                                      ...encoderDraft,
                                      extraAudioCodec: e.target.value as EncoderDraft['extraAudioCodec'],
                                    })
                                  }
                                  className={SIM_SELECT_CLS}
                                >
                                  <option value="G.711A">G.711A</option>
                                  <option value="G.711Mu">G.711Mu</option>
                                  <option value="AAC">AAC</option>
                                  <option value="PCM">PCM</option>
                                </select>
                              </div>
                            </div>
                          </div>

                          <div className="h-px bg-[#cfd3d7]" />

                          {/* Watermark Row */}
                          <div className="space-y-2">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                              <input
                                type="checkbox"
                                checked={encoderDraft.watermarkEnabled}
                                onChange={(e) =>
                                  setEncoderDraft({
                                    ...encoderDraft,
                                    watermarkEnabled: e.target.checked,
                                  })
                                }
                                className="w-3.5 h-3.5 accent-[#3a4550]"
                              />
                              <span>Marca d'água</span>
                            </label>
                            <div className="grid grid-cols-[120px_1fr] items-center gap-2">
                              <span>Caracter</span>
                              <input
                                type="text"
                                value={encoderDraft.watermarkText}
                                onChange={(e) =>
                                  setEncoderDraft({
                                    ...encoderDraft,
                                    watermarkText: e.target.value,
                                  })
                                }
                                className={SIM_INPUT_CLS}
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      {encoderTab === 'foto' && (
                        <div className="space-y-3 max-w-[380px]">
                          <h4 className="text-[12px] font-bold text-[#15191e] mb-2">
                            Configuração de Foto (Snapshot)
                          </h4>
                          <div className="grid grid-cols-[130px_1fr] items-center gap-2">
                            <span>Resolução</span>
                            <select
                              value={encoderDraft.snapshotResolution}
                              onChange={(e) =>
                                setEncoderDraft({
                                  ...encoderDraft,
                                  snapshotResolution: e.target.value,
                                })
                              }
                              className={SIM_SELECT_CLS}
                            >
                              {['1080P', '1080N', '720P', '720N', 'D1', 'VGA', 'CIF'].map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="grid grid-cols-[130px_1fr] items-center gap-2">
                            <span>Qualidade</span>
                            <select
                              value={encoderDraft.snapshotQuality}
                              onChange={(e) =>
                                setEncoderDraft({
                                  ...encoderDraft,
                                  snapshotQuality: Number(e.target.value),
                                })
                              }
                              className={SIM_SELECT_CLS}
                            >
                              <option value={1}>1 (Mínima)</option>
                              <option value={2}>2 (Baixa)</option>
                              <option value={3}>3 (Média)</option>
                              <option value={4}>4 (Boa)</option>
                              <option value={5}>5 (Alta)</option>
                              <option value={6}>6 (Máxima)</option>
                            </select>
                          </div>
                          <div className="grid grid-cols-[130px_1fr] items-center gap-2">
                            <span>Intervalo</span>
                            <select
                              value={encoderDraft.snapshotInterval}
                              onChange={(e) =>
                                setEncoderDraft({
                                  ...encoderDraft,
                                  snapshotInterval: Number(e.target.value),
                                })
                              }
                              className={SIM_SELECT_CLS}
                            >
                              {[1, 2, 3, 4, 5, 10].map((s) => (
                                <option key={s} value={s}>
                                  {s}s
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}

                      {encoderTab === 'sobrepor' && (
                        <div className="space-y-4 max-w-[480px]">
                          <h4 className="text-[12px] font-bold text-[#15191e]">
                            Sobreposição de Texto no Vídeo (OSD)
                          </h4>
                          <div className="grid grid-cols-[130px_1fr] items-center gap-2">
                            <span>Nome do canal</span>
                            <input
                              type="text"
                              value={encoderDraft.osdName}
                              onChange={(e) =>
                                setEncoderDraft({ ...encoderDraft, osdName: e.target.value })
                              }
                              className={SIM_INPUT_CLS}
                            />
                          </div>
                          <div className="space-y-2 pt-1">
                            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                              <input
                                type="checkbox"
                                checked={encoderDraft.osdShowTitle}
                                onChange={(e) =>
                                  setEncoderDraft({
                                    ...encoderDraft,
                                    osdShowTitle: e.target.checked,
                                  })
                                }
                                className="w-3.5 h-3.5 accent-[#3a4550]"
                              />
                              <span>Exibir nome da câmera no vídeo</span>
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                              <input
                                type="checkbox"
                                checked={encoderDraft.osdShowTime}
                                onChange={(e) =>
                                  setEncoderDraft({
                                    ...encoderDraft,
                                    osdShowTime: e.target.checked,
                                  })
                                }
                                className="w-3.5 h-3.5 accent-[#3a4550]"
                              />
                              <span>Exibir data e hora no vídeo</span>
                            </label>
                          </div>

                          {/* Compact OSD Preview */}
                          <div className="relative h-[160px] rounded-[2px] border border-[#9aa0a6] bg-[#161b20] overflow-hidden">
                            {encoderDraft.osdShowTime && (
                              <div className="absolute top-2 right-2.5 text-[11px] font-mono font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                                31/12/2026 06:15:00
                              </div>
                            )}
                            {encoderDraft.osdShowTitle && (
                              <div className="absolute bottom-2 left-2.5 text-[12px] font-bold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                                {encoderDraft.osdName || selectedCh.name}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom Bar matching SIM Next */}
                  <div className="h-[44px] bg-[#dfe1e3] border-t border-[#c4c8cc] px-4 flex items-center justify-between gap-3 shrink-0">
                    <div className="text-[11px] min-w-0 truncate flex items-center gap-1.5">
                      {encoderLoading && (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1d64a6] shrink-0" />
                          <span className="text-[#3f464d]">Lendo configurações do DVR…</span>
                        </>
                      )}
                      {!encoderLoading && encoderNote && (
                        <span
                          className={
                            encoderNote.kind === 'ok'
                              ? 'text-[#0b7a3c] font-medium'
                              : encoderNote.kind === 'warn'
                                ? 'text-[#9a4d06] font-medium'
                                : 'text-[#4e565e]'
                          }
                        >
                          {encoderNote.text}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={encoderSaving}
                        onClick={() => commitEncoder(false)}
                        className={SIM_BTN_CLS}
                      >
                        {encoderSaving ? 'Aplicando…' : 'Aplicar'}
                      </button>
                      <button
                        type="button"
                        disabled={encoderSaving}
                        onClick={() => commitEncoder(true)}
                        className={SIM_BTN_CLS}
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        disabled={encoderSaving}
                        onClick={() => setSection('menu')}
                        className={SIM_BTN_CLS}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
