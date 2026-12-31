export const BASE_OUI_DATABASE: Record<string, string> = {
  // Dell
  '78:2B:CB': 'Dell Inc.',
  '98:E7:43': 'Dell Inc.',
  '6C:2B:59': 'Dell Inc.',
  'A4:BA:DB': 'Dell Inc.',
  'B8:CA:3A': 'Dell Inc.',
  'F8:B1:56': 'Dell Inc.',
  'D4:BE:D9': 'Dell Inc.',
  '00:14:22': 'Dell Inc.',
  '18:A9:9B': 'Dell Inc.',
  '34:17:EB': 'Dell Inc.',

  // Intelbras
  '44:3B:32': 'Intelbras',
  '58:10:8C': 'Intelbras',
  'E4:11:5B': 'Intelbras',
  'A0:BD:1D': 'Intelbras',
  '30:E1:F1': 'Intelbras',
  '9C:53:22': 'Intelbras',
  'B4:B0:24': 'Intelbras',
  'C4:E9:84': 'Intelbras',

  // Grandstream
  'C0:74:AD': 'Grandstream Networks',
  '00:0B:82': 'Grandstream Networks',
  'EC:74:D7': 'Grandstream Networks',

  // Ubiquiti
  '78:45:58': 'Ubiquiti Inc.',
  'FC:EC:DA': 'Ubiquiti Inc.',
  '24:5A:4C': 'Ubiquiti Inc.',
  'B4:FB:E4': 'Ubiquiti Inc.',
  '80:2A:A8': 'Ubiquiti Inc.',
  '68:D7:9A': 'Ubiquiti Inc.',
  'E0:63:DA': 'Ubiquiti Inc.',

  // MikroTik
  '04:01:A1': 'MikroTik / Gateway',
  'CC:2D:E0': 'MikroTik',
  '64:D1:54': 'MikroTik',
  '48:8F:5A': 'MikroTik',
  'B8:69:F4': 'MikroTik',
  'DC:2C:6E': 'MikroTik',
  '18:FD:74': 'MikroTik',

  // TP-Link / Mercusys
  '50:C7:BF': 'TP-Link',
  'C0:4A:00': 'TP-Link',
  'AC:84:C6': 'TP-Link',
  'D8:07:B6': 'TP-Link',
  '14:CC:20': 'TP-Link',
  'E8:94:F6': 'TP-Link',
  '98:DA:C4': 'TP-Link',

  // Hikvision & Dahua (CFTV)
  'BC:AD:28': 'Hikvision',
  '4C:BD:8F': 'Hikvision',
  'C0:56:E3': 'Hikvision',
  '28:57:BE': 'Hikvision',
  '3C:EF:8C': 'Dahua Technology',
  'E0:50:8B': 'Dahua Technology',
  '90:02:A9': 'Dahua Technology',

  // Cisco
  '00:1A:A1': 'Cisco Systems',
  '3C:CE:73': 'Cisco Systems',
  '58:AC:78': 'Cisco Systems',
  '00:26:0B': 'Cisco Systems',

  // HP / Aruba
  '3C:D9:2B': 'HP Inc.',
  '94:57:A5': 'HP Inc.',
  'D0:67:26': 'Hewlett Packard Enterprise',
  '20:B5:C6': 'HP / Dispositivo IP',

  // Apple
  'F0:18:98': 'Apple, Inc.',
  'A4:83:E7': 'Apple, Inc.',
  'DC:A9:04': 'Apple, Inc.',
  '3C:06:30': 'Apple, Inc.',
  '8C:85:90': 'Apple, Inc.',

  // Samsung
  '84:25:DB': 'Samsung Electronics',
  'CC:07:AB': 'Samsung Electronics',
  '30:07:4D': 'Samsung Electronics',
  '50:01:BB': 'Samsung Electronics',

  // Lenovo / Asus / Acer / Realtek / Intel
  '84:7B:EB': 'Dell / Workstation',
  '98:E5:5B': 'Dispositivo IP',
  'AE:90:15': 'Dispositivo IP (Privado)',
  '00:E0:4C': 'Realtek Semiconductor',
  '00:1B:21': 'Intel Corporate',
  '7C:10:C9': 'ASUSTek Computer',
  'F0:76:1C': 'Lenovo',
  '00:11:32': 'Synology Inc.',
  '24:5E:BE': 'QNAP Systems',
  'B8:27:EB': 'Raspberry Pi Foundation',
  'DC:A6:32': 'Raspberry Pi Foundation',
  '24:6F:28': 'Espressif (IoT)',
  '00:0C:29': 'VMware, Inc.',
  '08:00:27': 'Oracle VirtualBox',
  '00:17:C8': 'Kyocera / Impressora',
  '00:26:AB': 'Seiko Epson',
  '00:1E:8F': 'Canon Inc.',
  '58:23:8C': 'Positivo / Multilaser',
  'E8:DE:27': 'TP-Link / Omada',
};

export function lookupVendor(
  mac: string,
  extraOui?: Record<string, string>
): string {
  if (!mac || mac === '-') return '-';
  const clean = mac.toUpperCase().replace(/-/g, ':');
  const merged = extraOui ? { ...BASE_OUI_DATABASE, ...extraOui } : BASE_OUI_DATABASE;

  // Match 4-octet prefix first if present
  const p4 = clean.slice(0, 11);
  if (merged[p4]) return merged[p4];

  const p3 = clean.slice(0, 8);
  if (merged[p3]) return merged[p3];

  // Check locally administered MAC bit
  const firstOctet = parseInt(clean.slice(0, 2), 16);
  if (!Number.isNaN(firstOctet) && (firstOctet & 0x02) !== 0) {
    return 'MAC Privado / Aleatório';
  }

  return 'Fabricante Desconhecido';
}
