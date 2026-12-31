import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmEvent,
  Device,
  DeviceGroup,
  FavoriteLayout,
  GridSplit,
  LocalVideoAsset,
  LogEntry,
  MediaClip,
  OpenTab,
  ScheduleCellType,
  SystemSettings,
  TabType,
  UserAccount,
} from './types/vms';
import {
  createDefaultScheduleMatrix,
  INITIAL_ALARMS,
  INITIAL_DATE,
  INITIAL_DEVICES,
  INITIAL_FAVORITES,
  INITIAL_GROUPS,
  INITIAL_LIVE_SLOTS,
  INITIAL_LOGS,
  INITIAL_MEDIA,
  INITIAL_SETTINGS,
  INITIAL_USERS,
} from './data/seedData';
import { usePersistentState } from './hooks/usePersistentState';
import { getDesktopBridge } from './utils/desktopBridge';
import { TopBar } from './components/TopBar';
import { NewTabLauncher } from './components/NewTabLauncher';
import type { UpdateHistoryEntry } from './components/UpdateTab';

const LiveViewTab = lazy(() =>
  import('./components/LiveViewTab').then((m) => ({ default: m.LiveViewTab }))
);
const PlaybackTab = lazy(() =>
  import('./components/PlaybackTab').then((m) => ({ default: m.PlaybackTab }))
);
const AlarmsView = lazy(() =>
  import('./components/AlarmsMediaViews').then((m) => ({ default: m.AlarmsView }))
);
const MediaView = lazy(() =>
  import('./components/AlarmsMediaViews').then((m) => ({ default: m.MediaView }))
);
const DevicesView = lazy(() =>
  import('./components/DevicesConfigViews').then((m) => ({ default: m.DevicesView }))
);
const DeviceConfigView = lazy(() =>
  import('./components/DevicesConfigViews').then((m) => ({ default: m.DeviceConfigView }))
);
const SystemConfigPanel = lazy(() =>
  import('./components/SystemConfigView').then((m) => ({ default: m.SystemConfigPanel }))
);
const UpdateTab = lazy(() =>
  import('./components/UpdateTab').then((m) => ({ default: m.UpdateTab }))
);
const AccountsView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.AccountsView }))
);
const EmapView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.EmapView }))
);
const HelpView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.HelpView }))
);
const IpUtilityView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.IpUtilityView }))
);
const LiveVideoFocusView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.LiveVideoFocusView }))
);
const LogsView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.LogsView }))
);
const PlansView = lazy(() =>
  import('./components/ManagementViews').then((m) => ({ default: m.PlansView }))
);
import {
  DeviceFormModal,
  DeviceFormPayload,
  LockScreenModal,
  PasswordGateModal,
  PerformanceModal,
} from './components/Overlays';

interface PendingAuthAction {
  label: string;
  action: () => void;
  forcePrompt?: boolean;
}

export default function App() {
  // v2 storage keys: start clean without pre-seeded demo devices so user adds manually
  const [devices, setDevices] = usePersistentState<Device[]>('mvideo_devices_v2', INITIAL_DEVICES);
  const [groups, setGroups] = usePersistentState<DeviceGroup[]>('mvideo_groups_v2', INITIAL_GROUPS);
  const [liveSlots, setLiveSlots] = usePersistentState<(string | null)[]>('mvideo_live_slots_v2', INITIAL_LIVE_SLOTS);
  const [split, setSplit] = usePersistentState<GridSplit>('mvideo_split_v2', 49);
  const [favorites, setFavorites] = usePersistentState<FavoriteLayout[]>('mvideo_favorites_v2', INITIAL_FAVORITES);
  const [alarms, setAlarms] = usePersistentState<AlarmEvent[]>('mvideo_alarms_v2', INITIAL_ALARMS);
  const [media, setMedia] = usePersistentState<MediaClip[]>('mvideo_media_v2', INITIAL_MEDIA);
  const [logs, setLogs] = usePersistentState<LogEntry[]>('mvideo_logs_v2', INITIAL_LOGS);
  const [users, setUsers] = usePersistentState<UserAccount[]>('mvideo_users_v2', INITIAL_USERS);
  const [settings, setSettings] = usePersistentState<SystemSettings>('mvideo_settings_v2', INITIAL_SETTINGS);
  const [schedule, setSchedule] = usePersistentState<ScheduleCellType[][]>(
    'mvideo_schedule_v2',
    createDefaultScheduleMatrix()
  );

  const [localVideos, setLocalVideos] = useState<LocalVideoAsset[]>([]);
  const [appVersion, setAppVersion] = usePersistentState<string>('mvideo_version_v2', '1.5.4');
  const [updateHistory, setUpdateHistory] = usePersistentState<UpdateHistoryEntry[]>('mvideo_update_history_v2', []);

  // Disk persistence (C:\MVideoSecurity\dados\config.json) so updates/restarts/port changes NEVER wipe DVRs
  const diskHydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef({
    devices,
    groups,
    liveSlots,
    split,
    favorites,
    settings,
    users,
    schedule,
    updateHistory,
  });
  latestStateRef.current = {
    devices,
    groups,
    liveSlots,
    split,
    favorites,
    settings,
    users,
    schedule,
    updateHistory,
  };

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) {
      diskHydratedRef.current = true;
      return;
    }
    let cancelled = false;
    const loadFromDisk = async () => {
      try {
        let data: Record<string, unknown> | null = null;
        if (typeof bridge.loadState === 'function') {
          data = await bridge.loadState();
        } else {
          const r = await fetch('/api/state', { cache: 'no-store' });
          if (r.ok) {
            const j = await r.json();
            if (j?.ok && j.state && typeof j.state === 'object') data = j.state;
          }
        }
        if (cancelled) return;
        const hasDiskDevices = Boolean(data && Array.isArray(data.devices) && data.devices.length > 0);
        if (data && hasDiskDevices) {
          setDevices(data.devices as Device[]);
          if (Array.isArray(data.groups) && data.groups.length > 0) setGroups(data.groups as DeviceGroup[]);
          if (Array.isArray(data.liveSlots)) setLiveSlots(data.liveSlots as (string | null)[]);
          if (typeof data.split === 'number') setSplit(data.split as GridSplit);
          if (Array.isArray(data.favorites)) setFavorites(data.favorites as FavoriteLayout[]);
          if (data.settings && typeof data.settings === 'object') setSettings((prev) => ({ ...prev, ...(data.settings as Partial<SystemSettings>) }));
          if (Array.isArray(data.users) && data.users.length > 0) setUsers(data.users as UserAccount[]);
          if (Array.isArray(data.schedule)) setSchedule(data.schedule as ScheduleCellType[][]);
          if (Array.isArray(data.updateHistory)) setUpdateHistory(data.updateHistory as UpdateHistoryEntry[]);
        } else if (data && Object.keys(data).length > 0) {
          if (Array.isArray(data.groups) && data.groups.length > 0) setGroups(data.groups as DeviceGroup[]);
          if (Array.isArray(data.favorites)) setFavorites(data.favorites as FavoriteLayout[]);
          if (data.settings && typeof data.settings === 'object') setSettings((prev) => ({ ...prev, ...(data.settings as Partial<SystemSettings>) }));
          if (Array.isArray(data.updateHistory)) setUpdateHistory(data.updateHistory as UpdateHistoryEntry[]);
        }
        // Always mark hydrated AFTER reading disk; if disk had no DVRs yet but localStorage does, persist them now!
        diskHydratedRef.current = true;
        if (!hasDiskDevices && latestStateRef.current.devices.length > 0) {
          const payload = latestStateRef.current;
          if (typeof bridge.saveState === 'function') {
            void bridge.saveState(payload);
          } else {
            void fetch('/api/state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            }).catch(() => {});
          }
        }
      } catch {
        diskHydratedRef.current = true;
      }
    };
    void loadFromDisk();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!diskHydratedRef.current) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const payload = {
        devices,
        groups,
        liveSlots,
        split,
        favorites,
        settings,
        users,
        schedule,
        updateHistory,
      };
      if (typeof bridge.saveState === 'function') {
        void bridge.saveState(payload);
      } else {
        void fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => {});
      }
    }, 250);
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [devices, groups, liveSlots, split, favorites, settings, users, schedule, updateHistory]);

  const [tabs, setTabs] = useState<OpenTab[]>([
    { id: 'tab-new', type: 'new_tab', title: 'Nova Aba', closable: false },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-new');

  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [showPerf, setShowPerf] = useState(false);
  const [locked, setLocked] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeLiveTiles, setActiveLiveTiles] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [editingDevice, setEditingDevice] = useState<Device | null | undefined>(undefined);

  // Alteration password gate (default 1022 for gestaotimp@gmail.com; entering/exiting needs NO password)
  const [editUnlocked, setEditUnlocked] = useState(false);
  const [pendingAuth, setPendingAuth] = useState<PendingAuthAction | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const requestAuth = useCallback(
    (label: string, action: () => void, forcePrompt = false) => {
      if (!forcePrompt && editUnlocked) {
        action();
        return;
      }
      setPendingAuth({ label, action, forcePrompt });
    },
    [editUnlocked]
  );

  const appendLog = useCallback(
    (category: LogEntry['category'], action: string, detail: string) => {
      const ts = new Date().toLocaleString('pt-BR', { hour12: false });
      setLogs((prev) => [
        { id: `log-${Date.now()}`, timestamp: ts, user: 'gestaotimp@gmail.com', category, action, detail },
        ...prev.slice(0, 149),
      ]);
    },
    [setLogs]
  );

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const openTabType = useCallback(
    (type: TabType, title: string, extra?: Partial<OpenTab>) => {
      const existing = tabs.find((t) => t.type === type);
      if (existing) {
        if (extra) {
          setTabs((prev) => prev.map((t) => (t.id === existing.id ? { ...t, ...extra } : t)));
        }
        setActiveTabId(existing.id);
        return;
      }
      const id = `tab-${type}-${Date.now()}`;
      const next: OpenTab = { id, type, title, closable: true, ...extra };
      setTabs((prev) => [...prev, next]);
      setActiveTabId(id);
    },
    [tabs]
  );

  const openPlaybackAt = useCallback(
    (channelId: string, timeSec?: number, date?: string) => {
      const existing = tabs.find((t) => t.type === 'playback');
      if (existing) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === existing.id
              ? { ...t, initialChannelId: channelId, initialTimeSec: timeSec, initialDate: date }
              : t
          )
        );
        setActiveTabId(existing.id);
      } else {
        const id = `tab-playback-${Date.now()}`;
        setTabs((prev) => [
          ...prev,
          {
            id,
            type: 'playback',
            title: 'Reprodução',
            closable: true,
            initialChannelId: channelId,
            initialTimeSec: timeSec,
            initialDate: date,
          },
        ]);
        setActiveTabId(id);
      }
      appendLog('Reprodução', 'Abertura rápida', `Canal ${channelId}`);
    },
    [tabs, appendLog]
  );

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const remaining = prev.filter((t) => t.id !== id);
        if (activeTabId === id) {
          const fallback = remaining[remaining.length - 1] || remaining[0];
          if (fallback) setActiveTabId(fallback.id);
        }
        return remaining;
      });
    },
    [activeTabId]
  );

  const handleSaveFavorite = useCallback(
    (name: string, mode: 'view' | 'tour', favSplit: GridSplit, slots: (string | null)[]) => {
      const newFav: FavoriteLayout = {
        id: `fav-${Date.now()}`,
        name,
        mode,
        split: favSplit,
        slots,
        tourIntervalSec: mode === 'tour' ? 6 : undefined,
      };
      setFavorites((prev) => [...prev, newFav]);
      appendLog('Usuário', 'Favorito salvo', name);
      notify(`Favorito salvo: ${name}`);
    },
    [setFavorites, appendLog, notify]
  );

  const handleSaveDevice = (data: DeviceFormPayload) => {
    if (data.id) {
      setDevices((prev) => {
        const next = prev.map((d) =>
          d.id === data.id
            ? {
                ...d,
                name: data.name,
                ip: data.ip,
                port: data.port,
                rtspPort: data.rtspPort,
                username: data.username,
                password: data.password,
                type: data.type,
                model: data.model,
                serialNumber: data.serialNumber,
                connectionType: data.connectionType,
                connectionMode: data.connectionMode,
                autoRegisterId: data.autoRegisterId,
                ddnsDomain: data.ddnsDomain,
                altIp: data.altIp,
                cloudId: data.cloudId,
                webPort: data.webPort,
                autoConnect: data.autoConnect,
                compatibilityMode: data.compatibilityMode,
                preferredBrowser: data.preferredBrowser,
                protocol: data.protocol,
                groupId: data.groupId,
                status: 'online' as const,
                statusMessage: undefined,
                channels: Array.from(
                  { length: Math.max(1, Math.min(64, data.channelsCount || d.channels.length || 16)) },
                  (_, idx) => {
                    const existing = d.channels[idx];
                    if (existing) {
                      return idx === 0
                        ? { ...existing, streamUrl: data.streamUrl || existing.streamUrl }
                        : existing;
                    }
                    const chNum = idx + 1;
                    return {
                      id: `${d.id}-ch-${chNum}`,
                      deviceId: d.id,
                      number: chNum,
                      name: `Câmera ${String(chNum).padStart(2, '0')}`,
                      osdName: `CAM${String(chNum).padStart(2, '0')}`,
                      status: 'searching' as const,
                      resolution: '1280x720',
                      fps: 15,
                      bitrateKbps: 1024,
                      codec: 'H.265' as const,
                      ptzEnabled: false,
                      audioEnabled: false,
                    };
                  }
                ),
              }
            : d
        );
        const bridge = getDesktopBridge();
        if (bridge) {
          void bridge.syncGatewayStreams(next).catch(() => {});
        }
        return next;
      });
      appendLog('Dispositivo', 'Atualizado', `${data.name} (${data.ip})`);
      notify(`Dispositivo atualizado: ${data.name}`);
    } else {
      const devId = `dev-${Date.now()}`;
      const newDevice: Device = {
        id: devId,
        groupId: data.groupId,
        name: data.name,
        ip: data.ip,
        port: data.port,
        rtspPort: data.rtspPort,
        username: data.username,
        password: data.password,
        type: data.type,
        model: data.model,
        serialNumber: data.serialNumber,
        connectionType: data.connectionType,
        connectionMode: data.connectionMode,
        autoRegisterId: data.autoRegisterId,
        ddnsDomain: data.ddnsDomain,
        altIp: data.altIp,
        cloudId: data.cloudId,
        webPort: data.webPort,
        autoConnect: data.autoConnect,
        compatibilityMode: data.compatibilityMode,
        preferredBrowser: data.preferredBrowser,
        protocol: data.protocol,
        status: 'online',
        channels: Array.from({ length: data.channelsCount }, (_, idx) => ({
          id: `${devId}-ch-${idx + 1}`,
          deviceId: devId,
          number: idx + 1,
          name: `Câmera ${String(idx + 1).padStart(2, '0')}`,
          osdName: `CAM${String(idx + 1).padStart(2, '0')}`,
          status: idx === 0 && data.streamUrl ? 'online' : 'searching',
          streamUrl: idx === 0 && data.streamUrl ? data.streamUrl : undefined,
          resolution: '1280x720',
          fps: 15,
          bitrateKbps: 1024,
          codec: 'H.265',
          ptzEnabled: idx === 0,
          audioEnabled: idx === 0,
        })),
      };
      setDevices((prev) => [...prev, newDevice]);
      appendLog('Dispositivo', 'Cadastrado', `${data.name} (${data.ip})`);
      notify(`Dispositivo adicionado: ${data.name}`);
    }
    setEditingDevice(undefined);
  };

  const handleSyncChannelTitles = useCallback(
    (deviceId: string, titles: Array<{ number: number; name: string; osdName?: string }>) => {
      if (!titles || titles.length === 0) return;
      const byNum = new Map<number, { name: string; osdName?: string }>();
      for (const t of titles) {
        const clean = String(t.name || '').trim();
        if (clean) byNum.set(Number(t.number), { name: clean, osdName: t.osdName?.trim() });
      }
      if (byNum.size === 0) return;
      setDevices((prev) => {
        let changed = false;
        const next = prev.map((d) => {
          if (d.id !== deviceId) return d;
          const nextChannels = d.channels.map((ch) => {
            const found = byNum.get(ch.number);
            if (!found || found.name === ch.name) return ch;
            changed = true;
            return { ...ch, name: found.name, osdName: found.osdName || found.name.slice(0, 24) };
          });
          return changed ? { ...d, channels: nextChannels } : d;
        });
        return changed ? next : prev;
      });
    },
    [setDevices]
  );

  const handleDeleteDevice = (devId: string) => {
    const dev = devices.find((d) => d.id === devId);
    setDevices((prev) => prev.filter((d) => d.id !== devId));
    setLiveSlots((prev) => prev.map((id) => (id && id.startsWith(devId) ? null : id)));
    if (dev) {
      appendLog('Dispositivo', 'Removido', dev.name);
      notify(`Dispositivo removido: ${dev.name}`);
    }
  };

  const handleAddBatchDevices = (newDevices: Device[]) => {
    if (newDevices.length === 0) return;
    setDevices((prev) => {
      const existingIps = new Set(prev.map((d) => d.ip.trim().toLowerCase()));
      const unique = newDevices.filter((d) => !existingIps.has(d.ip.trim().toLowerCase()));
      const next = [...prev, ...unique];
      const bridge = getDesktopBridge();
      if (bridge) {
        void bridge.syncGatewayStreams(next).catch(() => {});
      }
      return next;
    });
    appendLog('Dispositivo', 'Cadastro em lote', `${newDevices.length} dispositivo(s) via varredura de rede`);
  };

  const handleUpdateDevice = (devId: string, patch: Partial<Device>) => {
    setDevices((prev) => {
      const next = prev.map((d) => (d.id === devId ? { ...d, ...patch } : d));
      if (patch.username !== undefined || patch.password !== undefined || patch.channels !== undefined || patch.rtspPort !== undefined) {
        const bridge = getDesktopBridge();
        if (bridge) {
          void bridge.syncGatewayStreams(next).catch(() => {});
        }
      }
      return next;
    });
  };

  const handleDeleteDevicesBatch = (devIds: string[]) => {
    if (devIds.length === 0) return;
    const idSet = new Set(devIds);
    setDevices((prev) => prev.filter((d) => !idSet.has(d.id)));
    setLiveSlots((prev) => prev.map((slot) => (slot && devIds.some((id) => slot.startsWith(id)) ? null : slot)));
    appendLog('Dispositivo', 'Exclusão em lote', `${devIds.length} dispositivo(s)`);
    notify(`${devIds.length} dispositivo(s) removido(s).`);
  };

  const handleAddMediaClip = useCallback(
    (clip: {
      title: string;
      channelName: string;
      kind: 'snapshot' | 'clip' | 'plate';
      durationSec?: number;
      sizeLabel: string;
      thumbnailUrl?: string;
      videoUrl?: string;
    }) => {
      setMedia((prev) => [
        {
          id: `med-${Date.now()}`,
          createdAt: new Date().toLocaleString('pt-BR', { hour12: false }),
          date: INITIAL_DATE,
          ...clip,
        },
        ...prev,
      ]);
    },
    [setMedia]
  );

  const handleImportBackup = useCallback(
    (data: unknown) => {
      if (!data || typeof data !== 'object') {
        notify('Arquivo de backup inválido.');
        return;
      }
      const obj = data as Partial<{
        devices: Device[];
        groups: DeviceGroup[];
        settings: SystemSettings;
        users: UserAccount[];
      }>;
      if (Array.isArray(obj.devices)) setDevices(obj.devices);
      if (Array.isArray(obj.groups)) setGroups(obj.groups);
      if (obj.settings && typeof obj.settings === 'object') setSettings(obj.settings);
      if (Array.isArray(obj.users)) setUsers(obj.users);
      notify('Backup restaurado.');
    },
    [notify, setDevices, setGroups, setSettings, setUsers]
  );

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
  const pendingAlarmsCount = useMemo(
    () => alarms.reduce((acc, a) => acc + (a.status === 'pendente' ? 1 : 0), 0),
    [alarms]
  );

  const tabLoadingFallback = (
    <div className="w-full h-full flex items-center justify-center bg-[#2c3035] text-white/80 text-xs font-medium">
      Carregando módulo...
    </div>
  );

  return (
    <div className="mvideo-root h-full w-full flex flex-col overflow-hidden bg-[#2c3035] text-[#1f2428] select-none">
      <TopBar
        tabs={tabs}
        activeTabId={activeTabId}
        onSelectTab={setActiveTabId}
        onCloseTab={closeTab}
        onOpenNewTabLauncher={() => setActiveTabId('tab-new')}
        onOpenTabType={(type, title) => openTabType(type, title)}
        onTogglePerformance={() => setShowPerf((v) => !v)}
        onToggleLock={() => setLocked(true)}
        onToggleFullscreen={toggleFullscreen}
        onToggleSidebar={() => setSidebarVisible((v) => !v)}
        isFullscreen={isFullscreen}
        sidebarVisible={sidebarVisible}
        pendingAlarmsCount={pendingAlarmsCount}
      />

      <main className="flex-1 min-h-0 w-full relative overflow-hidden">
        {activeTab.type === 'new_tab' && (
          <NewTabLauncher
            onOpenModule={(type, title) => openTabType(type, title)}
            onNotify={notify}
          />
        )}

        <Suspense fallback={tabLoadingFallback}>

        {tabs
          .filter((t) => t.type === 'live_view')
          .map((liveTab) => {
            const isLiveActive = activeTab.id === liveTab.id;
            return (
              <div
                key={liveTab.id}
                className={
                  isLiveActive
                    ? 'relative z-10 w-full h-full'
                    : 'absolute inset-0 z-0 w-full h-full invisible pointer-events-none'
                }
              >
                <LiveViewTab
                  devices={devices}
                  groups={groups}
                  setGroups={setGroups}
                  liveSlots={liveSlots}
                  setLiveSlots={setLiveSlots}
                  split={split}
                  setSplit={setSplit}
                  favorites={favorites}
                  onSaveFavorite={handleSaveFavorite}
                  settings={settings}
                  sidebarVisible={sidebarVisible}
                  alarms={alarms}
                  onOpenPlayback={openPlaybackAt}
                  onOpenAlarms={() => openTabType('alarms', 'Alarme')}
                  onOpenUpdates={() => openTabType('updates', 'Atualizar')}
                  onAddSnapshotMedia={(title, channelName, dataUrl) =>
                    handleAddMediaClip({
                      title,
                      channelName,
                      kind: 'snapshot',
                      sizeLabel: '410 KB',
                      thumbnailUrl: dataUrl,
                    })
                  }
                  onDeleteDevice={(dev) =>
                    requestAuth(`Excluir o DVR "${dev.name}"`, () => handleDeleteDevice(dev.id), true)
                  }
                  onNotify={notify}
                  onActiveTileCountChange={setActiveLiveTiles}
                  onSyncChannelTitles={handleSyncChannelTitles}
                  isTabActive={isLiveActive}
                />
              </div>
            );
          })}

        {activeTab.type === 'playback' && (
          <PlaybackTab
            devices={devices}
            settings={settings}
            sidebarVisible={sidebarVisible}
            initialChannelId={activeTab.initialChannelId}
            initialTimeSec={activeTab.initialTimeSec}
            initialDate={activeTab.initialDate}
            localVideos={localVideos}
            onAddLocalVideo={(asset) => setLocalVideos((p) => [asset, ...p])}
            onAddMediaClip={handleAddMediaClip}
            onOpenUpdates={() => openTabType('updates', 'Atualizar')}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'devices' && (
          <DevicesView
            devices={devices}
            groups={groups}
            settings={settings}
            onRequestAuth={requestAuth}
            onAddDevice={() => setEditingDevice(null)}
            onAddBatchDevices={handleAddBatchDevices}
            onUpdateDevice={handleUpdateDevice}
            onEditDevice={(dev) => setEditingDevice(dev)}
            onDeleteDevice={handleDeleteDevice}
            onDeleteDevicesBatch={handleDeleteDevicesBatch}
            onSaveDefaultCreds={(user, pass) => {
              setSettings((s) => ({ ...s, defaultDeviceUser: user, defaultDevicePassword: pass }));
              notify('Credenciais padrão salvas.');
            }}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'device_config' && (
          <DeviceConfigView
            devices={devices}
            groups={groups}
            setDevices={setDevices}
            onRequestAuth={requestAuth}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'media' && (
          <MediaView
            media={media}
            onDeleteMedia={(id) =>
              requestAuth('Excluir item de mídia', () => {
                setMedia((prev) => prev.filter((m) => m.id !== id));
                notify('Item excluído.');
              })
            }
            onNotify={notify}
          />
        )}

        {activeTab.type === 'alarms' && (
          <AlarmsView
            alarms={alarms}
            devices={devices}
            onUpdateAlarm={(id, patch) =>
              setAlarms((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
            }
            onOpenPlayback={openPlaybackAt}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'emap' && (
          <EmapView devices={devices} onOpenPlayback={(chId) => openPlaybackAt(chId)} />
        )}

        {activeTab.type === 'plans' && (
          <PlansView
            devices={devices}
            schedule={schedule}
            setSchedule={setSchedule}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'live_video' && (
          <LiveVideoFocusView devices={devices} onOpenPlayback={(chId) => openPlaybackAt(chId)} />
        )}

        {activeTab.type === 'system_config' && (
          <SystemConfigPanel
            settings={settings}
            setSettings={setSettings}
            initialSection="basico"
            onRequestAuth={requestAuth}
            onClearLogs={() => {
              setLogs([]);
              notify('Logs do sistema apagados.');
            }}
            onExportBackup={() => ({ devices, groups, settings, users })}
            onImportBackup={handleImportBackup}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'local_recording' && (
          <SystemConfigPanel
            settings={settings}
            setSettings={setSettings}
            initialSection="diretorios"
            onRequestAuth={requestAuth}
            onClearLogs={() => {
              setLogs([]);
              notify('Logs do sistema apagados.');
            }}
            onExportBackup={() => ({ devices, groups, settings, users })}
            onImportBackup={handleImportBackup}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'alarm_config' && (
          <SystemConfigPanel
            settings={settings}
            setSettings={setSettings}
            initialSection="alarmes"
            onRequestAuth={requestAuth}
            onClearLogs={() => {
              setLogs([]);
              notify('Logs do sistema apagados.');
            }}
            onExportBackup={() => ({ devices, groups, settings, users })}
            onImportBackup={handleImportBackup}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'logs' && <LogsView logs={logs} onNotify={notify} />}

        {activeTab.type === 'accounts' && (
          <AccountsView
            users={users}
            adminPassword={settings.adminPassword}
            editUnlocked={editUnlocked}
            onLockEdits={() => {
              setEditUnlocked(false);
              notify('Alterações bloqueadas por senha.');
            }}
            onUnlockEdits={() =>
              requestAuth('Desbloquear alterações nesta sessão', () => {
                setEditUnlocked(true);
                notify('Alterações desbloqueadas.');
              })
            }
            onRequestAuth={requestAuth}
            onAddUser={(u) => {
              setUsers((prev) => [...prev, u]);
              appendLog('Usuário', 'Conta criada', u.email);
              notify(`Usuário ${u.email} criado.`);
            }}
            onToggleUser={(id) =>
              setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, active: !u.active } : u)))
            }
            onChangePassword={(nextPassword) => {
              setSettings((s) => ({ ...s, adminPassword: nextPassword }));
              appendLog('Usuário', 'Senha alterada', 'gestaotimp@gmail.com');
              notify('Senha de alterações atualizada com sucesso.');
            }}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'ip_utility' && (
          <IpUtilityView
            devices={devices}
            onQuickAdd={(ip, model) =>
              requestAuth(`Adicionar dispositivo ${ip}`, () => {
                handleSaveDevice({
                  name: `DISP_${ip.split('.').slice(-2).join('_')}`,
                  connectionMode: 'ip',
                  ip,
                  autoRegisterId: '',
                  ddnsDomain: '',
                  altIp: '',
                  cloudId: '',
                  port: 37777,
                  webPort: 34567,
                  rtspPort: 554,
                  username: settings.defaultDeviceUser || 'admin',
                  password: settings.defaultDevicePassword || '',
                  autoConnect: true,
                  compatibilityMode: false,
                  preferredBrowser: 'Internet Explorer',
                  type: 'DVR Inteligente',
                  model,
                  serialNumber: '',
                  connectionType: 'IP/Domínio',
                  protocol: 'Intelbras',
                  groupId: groups[0]?.id || 'grp-padrao',
                  channelsCount: 4,
                  streamUrl: '',
                });
              })
            }
            onNotify={notify}
          />
        )}

        {activeTab.type === 'updates' && (
          <UpdateTab
            currentVersion={appVersion}
            setCurrentVersion={setAppVersion}
            updateHistory={updateHistory}
            setUpdateHistory={setUpdateHistory}
            devices={devices}
            groups={groups}
            settings={settings}
            users={users}
            onApplyDataPatch={(patch) => {
              if (patch.devices) setDevices(patch.devices);
              if (patch.groups) setGroups(patch.groups);
              if (patch.settings) setSettings((s) => ({ ...s, ...patch.settings }));
              if (patch.users) setUsers(patch.users);
            }}
            onRequestAuth={requestAuth}
            onNotify={notify}
          />
        )}

        {activeTab.type === 'help' && <HelpView />}
        </Suspense>
      </main>

      {showPerf && (
        <PerformanceModal
          activeTiles={activeLiveTiles}
          deviceCount={devices.length}
          onClose={() => setShowPerf(false)}
        />
      )}

      {locked && <LockScreenModal onUnlock={() => setLocked(false)} />}

      {pendingAuth && (
        <PasswordGateModal
          actionLabel={pendingAuth.label}
          expectedPassword={settings.adminPassword}
          hideRememberOption={pendingAuth.forcePrompt}
          onConfirm={(rememberSession) => {
            const act = pendingAuth.action;
            const force = pendingAuth.forcePrompt;
            setPendingAuth(null);
            if (!force && rememberSession) setEditUnlocked(true);
            act();
          }}
          onCancel={() => setPendingAuth(null)}
        />
      )}

      {editingDevice !== undefined && (
        <DeviceFormModal
          device={editingDevice}
          groups={groups}
          defaultUser={settings.defaultDeviceUser}
          defaultPassword={settings.defaultDevicePassword}
          onSave={handleSaveDevice}
          onClose={() => setEditingDevice(undefined)}
        />
      )}

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-3.5 py-2 bg-[#1f2428] text-white text-[11.5px] font-medium border border-[#009944] rounded-[2px] shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
