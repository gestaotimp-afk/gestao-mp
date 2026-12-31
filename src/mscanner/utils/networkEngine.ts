import { NetworkDevice } from '../types';

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return -1;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function intToIp(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

export function isValidIpv4(ip: string): boolean {
  return ipToInt(ip) >= 0;
}

/**
 * Parses formats:
 *  - 192.168.1.1-192.168.1.50
 *  - 192.168.1.1-254
 *  - 192.168.1.0/24
 *  - 192.168.1.10 (single IP)
 */
export function parseIpRange(input: string): { ips: string[]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ips: [], error: 'Informe uma faixa de IP válida (ex: 192.168.1.1-192.168.1.50).' };
  }

  // CIDR format: 192.168.1.0/24
  if (trimmed.includes('/')) {
    const [baseIp, prefixStr] = trimmed.split('/');
    const baseInt = ipToInt(baseIp);
    const prefix = Number(prefixStr);
    if (baseInt < 0 || Number.isNaN(prefix) || prefix < 22 || prefix > 32) {
      return { ips: [], error: 'CIDR inválido. Use prefixos entre /22 e /32 (ex: 192.168.1.0/24).' };
    }
    const hostBits = 32 - prefix;
    const mask = hostBits === 32 ? 0 : (0xffffffff << hostBits) >>> 0;
    const network = (baseInt & mask) >>> 0;
    const total = Math.pow(2, hostBits);
    const start = total > 2 ? network + 1 : network;
    const end = total > 2 ? network + total - 2 : network + total - 1;
    const ips: string[] = [];
    for (let cur = start; cur <= end && ips.length < 512; cur++) {
      ips.push(intToIp(cur));
    }
    return { ips };
  }

  // Range format: 192.168.1.1-192.168.1.50 or 192.168.1.1-50
  if (trimmed.includes('-')) {
    const [startRaw, endRaw] = trimmed.split('-').map((s) => s.trim());
    const startInt = ipToInt(startRaw);
    if (startInt < 0) {
      return { ips: [], error: 'IP inicial inválido. Exemplo: 192.168.1.1-192.168.1.50.' };
    }

    let endInt: number;
    if (/^\d{1,3}$/.test(endRaw)) {
      const lastOctet = Number(endRaw);
      if (lastOctet < 0 || lastOctet > 255) {
        return { ips: [], error: 'Octeto final inválido (deve ser entre 0 e 255).' };
      }
      const prefix = startRaw.split('.').slice(0, 3).join('.');
      endInt = ipToInt(`${prefix}.${lastOctet}`);
    } else {
      endInt = ipToInt(endRaw);
    }

    if (endInt < 0) {
      return { ips: [], error: 'IP final inválido. Exemplo: 192.168.1.1-192.168.1.254.' };
    }
    if (endInt < startInt) {
      return { ips: [], error: 'O IP final precisa ser maior ou igual ao IP inicial.' };
    }
    const count = endInt - startInt + 1;
    if (count > 512) {
      return { ips: [], error: 'Limite de 512 endereços por varredura no modo navegador.' };
    }
    const ips: string[] = [];
    for (let cur = startInt; cur <= endInt; cur++) {
      ips.push(intToIp(cur));
    }
    return { ips };
  }

  // Single IP
  if (isValidIpv4(trimmed)) {
    return { ips: [trimmed] };
  }

  return {
    ips: [],
    error: 'Formato não reconhecido. Use 192.168.1.1-192.168.1.50, 192.168.1.1-254 ou 192.168.1.0/24.',
  };
}


export function exportToCsv(devices: NetworkDevice[], customNotes: Record<string, string>): string {
  const headers = [
    'Endereco IP',
    'Status',
    'Hostname',
    'Etiqueta / Nota',
    'TTL',
    'Endereco MAC',
    'Fabricante',
    'Portas Abertas',
  ];

  const rows = devices.map((d) => {
    const note = customNotes[d.mac !== '-' ? d.mac : d.ip] || '';
    const ports = d.openPorts.map((p) => `${p.port}/${p.label}`).join(' | ');
    return [
      d.ip,
      d.status === 'used' ? 'USADO' : 'LIVRE',
      d.hostname,
      note,
      d.ttl !== null ? String(d.ttl) : '',
      d.mac,
      d.vendor,
      ports,
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(';');
  });

  // UTF-8 BOM so Excel in PT-BR opens accents cleanly
  return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function getCategoryLabel(cat: NetworkDevice['category']): string {
  switch (cat) {
    case 'router':
      return 'Roteador / Gateway';
    case 'workstation':
      return 'Estação / PC';
    case 'ip_phone':
      return 'Telefone IP / VoIP';
    case 'camera':
      return 'Câmera IP / NVR';
    case 'access_point':
      return 'Access Point Wi-Fi';
    case 'server':
      return 'Servidor / NAS';
    case 'printer':
      return 'Impressora de Rede';
    case 'switch':
      return 'Switch Gerenciável';
    case 'iot':
      return 'Dispositivo IoT / Smart';
    default:
      return 'Livre / Sem resposta';
  }
}
