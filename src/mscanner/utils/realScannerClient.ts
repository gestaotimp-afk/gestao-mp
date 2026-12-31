import { auth } from '../../firebase';
import { isDesktopExeRuntime } from '../../utils/runtimeEnv';
import { lookupVendor } from '../data/ouiDatabase';
import { DeviceCategory, NetworkDevice, OpenPort, SubnetProfile } from '../types';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

export interface RealInterfacesResult {
  ok: boolean;
  notSupported?: boolean;
  machineName?: string;
  subnets: SubnetProfile[];
  error?: string;
}

export interface RealScanBatchResult {
  ok: boolean;
  notSupported?: boolean;
  devices: NetworkDevice[];
  error?: string;
}

export interface RealPingResult {
  ok: boolean;
  ip: string;
  reachable: boolean;
  roundtripMs: number;
  ttl: number;
  bytes: number;
  status?: string;
  error?: string;
}

export function canUseRealMScanner(): boolean {
  return isDesktopExeRuntime();
}

function inferCategory(vendor: string, ports: OpenPort[], isGateway?: boolean): DeviceCategory {
  if (isGateway) return 'router';
  const v = vendor.toLowerCase();
  const pSet = new Set(ports.map((p) => p.port));
  if (pSet.has(8291)) return 'router';
  if (pSet.has(37777) || pSet.has(554)) return 'camera';
  if (pSet.has(9100)) return 'printer';
  if (pSet.has(5060)) return 'ip_phone';
  if (v.includes('grandstream') && pSet.has(8443)) return 'access_point';
  if (v.includes('ubiquiti') || (v.includes('tp-link') && pSet.has(8043))) return 'access_point';
  if (pSet.has(3389) || pSet.has(445)) return 'workstation';
  if (v.includes('synology') || v.includes('qnap')) return 'server';
  if (v.includes('grandstream')) return 'ip_phone';
  if (v.includes('intelbras') || v.includes('hikvision') || v.includes('dahua')) return 'camera';
  if (v.includes('dell') || v.includes('lenovo') || v.includes('apple')) return 'workstation';
  return 'unknown';
}

export async function fetchRealInterfaces(): Promise<RealInterfacesResult> {
  if (!isDesktopExeRuntime()) {
    return { ok: false, notSupported: true, subnets: [], error: 'Disponível apenas no aplicativo Windows.' };
  }
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/mscanner/interfaces', {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    if (res.status === 404) {
      return {
        ok: false,
        notSupported: true,
        subnets: [],
        error: 'Atualize o MeriPoboTI.exe para habilitar a detecção real de rede.',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      machineName?: string;
      interfaces?: Array<{
        id?: string;
        name?: string;
        interfaceName?: string;
        localIp?: string;
        mask?: string;
        cidr?: string;
        range?: string;
        gateway?: string;
        dns?: string;
      }>;
      error?: string;
    };
    if (!data?.ok || !Array.isArray(data.interfaces)) {
      return { ok: false, subnets: [], error: data?.error || 'Nenhuma placa de rede IPv4 ativa encontrada.' };
    }
    const subnets: SubnetProfile[] = data.interfaces
      .filter((nic) => Boolean(nic.localIp && nic.range))
      .map((nic, idx) => ({
        id: nic.id || `nic-${idx}`,
        name: nic.name || `Rede ${idx + 1}`,
        interfaceName: nic.interfaceName || nic.name || 'Adaptador de rede',
        cidr: nic.cidr || `${nic.localIp}/24`,
        range: nic.range || `${nic.localIp}-${nic.localIp}`,
        gateway: nic.gateway || '-',
        localIp: nic.localIp || '-',
        dns: nic.dns || '-',
        mask: nic.mask || '255.255.255.0',
      }));
    return {
      ok: subnets.length > 0,
      machineName: data.machineName,
      subnets,
      error: subnets.length === 0 ? 'Nenhuma placa de rede IPv4 conectada.' : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      subnets: [],
      error: err instanceof Error ? err.message : 'Falha ao ler placas de rede do Windows.',
    };
  }
}

export async function scanRealIpBatch(
  ips: string[],
  extraOui?: Record<string, string>,
  signal?: AbortSignal
): Promise<RealScanBatchResult> {
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      notSupported: true,
      devices: [],
      error: 'Varredura real disponível apenas no aplicativo Windows (MeriPoboTI.exe).',
    };
  }
  try {
    const authHeaders = await getAuthHeaders();
    const res = await fetch('/api/mscanner/scan', {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ips }),
      cache: 'no-store',
      signal,
    });
    if (res.status === 404) {
      return {
        ok: false,
        notSupported: true,
        devices: [],
        error: 'Este executável ainda não possui a varredura real integrada. Gere e aplique o novo MeriPoboTI_Atualizador.',
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      devices?: Array<{
        ip: string;
        status: 'used' | 'free';
        hostname?: string;
        mac?: string;
        latencyMs?: number | null;
        ttl?: number | null;
        openPorts?: OpenPort[];
        lastSeen?: string | null;
        isGateway?: boolean;
        isLocalHost?: boolean;
      }>;
      error?: string;
    };
    if (!res.ok || !data?.ok || !Array.isArray(data.devices)) {
      return {
        ok: false,
        devices: [],
        error: data?.error || `Falha na varredura real (HTTP ${res.status}).`,
      };
    }
    const devices: NetworkDevice[] = data.devices.map((d) => {
      const mac = d.mac && d.mac !== '' ? d.mac : '-';
      const vendor = d.status === 'used' && mac !== '-' ? lookupVendor(mac, extraOui) : '-';
      const ports = Array.isArray(d.openPorts) ? d.openPorts : [];
      return {
        ip: d.ip,
        status: d.status === 'used' ? 'used' : 'free',
        hostname: d.hostname && d.hostname !== '' ? d.hostname : '-',
        mac,
        vendor,
        latencyMs: typeof d.latencyMs === 'number' ? d.latencyMs : null,
        ttl: typeof d.ttl === 'number' ? d.ttl : null,
        category: d.status === 'used' ? inferCategory(vendor, ports, d.isGateway) : 'unknown',
        openPorts: ports,
        lastSeen: d.lastSeen || undefined,
        isGateway: Boolean(d.isGateway),
        isLocalHost: Boolean(d.isLocalHost),
      };
    });
    return { ok: true, devices };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, devices: [], error: 'aborted' };
    }
    return {
      ok: false,
      devices: [],
      error: err instanceof Error ? err.message : 'Erro ao executar varredura real.',
    };
  }
}

export async function runRealPing(ip: string): Promise<RealPingResult> {
  if (!isDesktopExeRuntime()) {
    return {
      ok: false,
      ip,
      reachable: false,
      roundtripMs: -1,
      ttl: 0,
      bytes: 0,
      error: 'Ping real disponível apenas no aplicativo Windows (MeriPoboTI.exe).',
    };
  }
  try {
    const res = await fetch(`/__local_ping?ip=${encodeURIComponent(ip)}`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = (await res.json()) as Partial<RealPingResult>;
    return {
      ok: Boolean(data.ok),
      ip,
      reachable: Boolean(data.reachable),
      roundtripMs: typeof data.roundtripMs === 'number' ? data.roundtripMs : -1,
      ttl: typeof data.ttl === 'number' ? data.ttl : 0,
      bytes: typeof data.bytes === 'number' ? data.bytes : 32,
      status: data.status,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      ip,
      reachable: false,
      roundtripMs: -1,
      ttl: 0,
      bytes: 0,
      error: err instanceof Error ? err.message : 'Falha ao executar ping.',
    };
  }
}
