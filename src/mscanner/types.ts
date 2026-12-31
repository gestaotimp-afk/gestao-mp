export type DeviceStatus = 'used' | 'free';

export type DeviceCategory =
  | 'router'
  | 'workstation'
  | 'ip_phone'
  | 'camera'
  | 'access_point'
  | 'server'
  | 'printer'
  | 'switch'
  | 'iot'
  | 'unknown';

export interface OpenPort {
  port: number;
  protocol: string;
  label: string;
  urlScheme?: 'http' | 'https';
}

export interface NetworkDevice {
  ip: string;
  status: DeviceStatus;
  hostname: string;
  mac: string;
  vendor: string;
  latencyMs: number | null;
  ttl: number | null;
  category: DeviceCategory;
  openPorts: OpenPort[];
  netbiosName?: string;
  lastSeen?: string;
  isGateway?: boolean;
  isLocalHost?: boolean;
}

export interface SubnetProfile {
  id: string;
  name: string;
  interfaceName: string;
  cidr: string;
  range: string;
  gateway: string;
  localIp: string;
  dns: string;
  mask: string;
}

export interface ScanHistoryEntry {
  id: string;
  timestamp: string;
  range: string;
  subnetName: string;
  totalIps: number;
  usedCount: number;
  freeCount: number;
  durationMs: number;
  devices: NetworkDevice[];
}

export interface UpdateManifest {
  appName: string;
  version: string;
  releaseDate: string;
  channel: string;
  minVersion?: string;
  changelog: string[];
  files: string[];
  extraOui?: Record<string, string>;
}

export interface UpdateLogEntry {
  version: string;
  appliedAt: string;
  fileName: string;
  notes: string[];
  addedVendors: number;
}

export type ActiveTab = 'scanner' | 'history' | 'exe_kit';
export type FilterMode = 'all' | 'used' | 'free';
export type SortField = 'ip' | 'status' | 'hostname' | 'mac' | 'vendor';
export type SortDirection = 'asc' | 'desc';
