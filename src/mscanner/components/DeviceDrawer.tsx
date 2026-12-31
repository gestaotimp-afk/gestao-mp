import { useState, useEffect } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Terminal,
  X,
  Save,
  Radio,
  Monitor,
  Router,
  Phone,
  Camera,
  Wifi,
  Server,
  Printer,
  Network,
  Cpu,
  CircleSlash,
} from 'lucide-react';
import { NetworkDevice } from '../types';
import { copyTextToClipboard, getCategoryLabel } from '../utils/networkEngine';

interface DeviceDrawerProps {
  device: NetworkDevice | null;
  note: string;
  onSaveNote: (key: string, note: string) => void;
  onClose: () => void;
  onPing: (device: NetworkDevice) => void;
  onNotify: (msg: string) => void;
}

function CategoryIcon({ category }: { category: NetworkDevice['category'] }) {
  const cls = 'w-4 h-4 text-slate-300 shrink-0';
  switch (category) {
    case 'router':
      return <Router className={cls} aria-hidden="true" />;
    case 'workstation':
      return <Monitor className={cls} aria-hidden="true" />;
    case 'ip_phone':
      return <Phone className={cls} aria-hidden="true" />;
    case 'camera':
      return <Camera className={cls} aria-hidden="true" />;
    case 'access_point':
      return <Wifi className={cls} aria-hidden="true" />;
    case 'server':
      return <Server className={cls} aria-hidden="true" />;
    case 'printer':
      return <Printer className={cls} aria-hidden="true" />;
    case 'switch':
      return <Network className={cls} aria-hidden="true" />;
    case 'iot':
      return <Cpu className={cls} aria-hidden="true" />;
    default:
      return <CircleSlash className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />;
  }
}

export function DeviceDrawer({
  device,
  note,
  onSaveNote,
  onClose,
  onPing,
  onNotify,
}: DeviceDrawerProps) {
  const [draftNote, setDraftNote] = useState(note);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    setDraftNote(note);
  }, [note, device?.ip]);

  if (!device) return null;

  const noteKey = device.mac !== '-' ? device.mac : device.ip;
  const hasWebHttps = device.openPorts.some((p) => p.urlScheme === 'https');
  const httpUrl = `http://${device.ip}`;
  const httpsUrl = `https://${device.ip}`;

  const handleCopy = async (label: string, value: string) => {
    await copyTextToClipboard(value);
    setCopiedField(label);
    onNotify(`${label} copiado: ${value}`);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const handleCopySummary = async () => {
    const ports =
      device.openPorts.length > 0
        ? device.openPorts.map((p) => `${p.port}/${p.label}`).join(', ')
        : 'Nenhuma detectada';
    const text = [
      `IP: ${device.ip}`,
      `Status: ${device.status === 'used' ? 'USADO' : 'LIVRE'}`,
      `Hostname: ${device.hostname}`,
      `MAC: ${device.mac}`,
      `Fabricante: ${device.vendor}`,
      `Portas: ${ports}`,
      draftNote ? `Etiqueta: ${draftNote}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    await copyTextToClipboard(text);
    setCopiedField('Resumo');
    onNotify(`Resumo de ${device.ip} copiado.`);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const wolCommand =
    device.mac !== '-'
      ? `wakeonlan ${device.mac}`
      : '';

  return (
    <aside
      aria-label="Detalhes do endereço IP"
      className="w-full lg:w-[360px] shrink-0 border-l border-slate-800/80 bg-[#0e1627] flex flex-col h-full overflow-y-auto animate-fade-in"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-800/80 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CategoryIcon category={device.category} />
            <span className="truncate">{getCategoryLabel(device.category)}</span>
          </div>
          <h2 className="mt-1 text-xl font-semibold font-mono text-slate-50 tracking-tight">
            {device.ip}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 truncate">
            {device.status === 'used' ? (
              <>
                <span className="text-emerald-400 font-medium">Usado</span>
                {device.ttl !== null && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono">TTL {device.ttl}</span>
                  </>
                )}
              </>
            ) : (
              <span className="text-slate-400">Livre — sem resposta ICMP/ARP</span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar painel de detalhes"
          className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary actions */}
      <div className="px-5 py-4 border-b border-slate-800/80 grid grid-cols-2 gap-2">
        <a
          href={hasWebHttps ? httpsUrl : httpUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-md transition-colors whitespace-nowrap"
        >
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          Abrir na Web
        </a>
        <button
          type="button"
          onClick={() => onPing(device)}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
          Pingar IP
        </button>
        <button
          type="button"
          onClick={() => handleCopy('IP', device.ip)}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          {copiedField === 'IP' ? (
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          Copiar IP
        </button>
        <button
          type="button"
          onClick={() => handleCopy('MAC', device.mac)}
          disabled={device.mac === '-'}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          {copiedField === 'MAC' ? (
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          Copiar MAC
        </button>
      </div>

      {/* Identification details */}
      <div className="px-5 py-4 border-b border-slate-800/80 space-y-3">
        <h3 className="text-xs font-semibold text-slate-300">Identificação do dispositivo</h3>
        <dl className="space-y-2.5 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Hostname</dt>
            <dd className="text-slate-100 font-mono text-right break-all">{device.hostname}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Endereço MAC</dt>
            <dd className="text-slate-100 font-mono text-right">{device.mac}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-400 shrink-0">Fabricante</dt>
            <dd className="text-slate-100 text-right">{device.vendor}</dd>
          </div>
          {device.netbiosName && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Nome NetBIOS</dt>
              <dd className="text-slate-100 font-mono text-right">{device.netbiosName}</dd>
            </div>
          )}
          {device.lastSeen && (
            <div className="flex justify-between gap-3">
              <dt className="text-slate-400 shrink-0">Visto por último</dt>
              <dd className="text-slate-200 font-mono text-right">{device.lastSeen}</dd>
            </div>
          )}
        </dl>
        <button
          type="button"
          onClick={handleCopySummary}
          className="mt-2 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 border border-slate-700/80 hover:border-slate-600 hover:text-white rounded-md transition-colors cursor-pointer"
        >
          {copiedField === 'Resumo' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          Copiar informações completas
        </button>
      </div>

      {/* Open ports & web links */}
      <div className="px-5 py-4 border-b border-slate-800/80 space-y-2.5">
        <h3 className="text-xs font-semibold text-slate-300">Portas e serviços</h3>
        {device.openPorts.length === 0 ? (
          <p className="text-xs text-slate-500">
            {device.status === 'used'
              ? 'Nenhuma porta TCP comum respondeu nesta varredura.'
              : 'IP disponível para uso na rede.'}
          </p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {device.openPorts.map((port) => {
              const targetUrl = port.urlScheme
                ? `${port.urlScheme}://${device.ip}${
                    port.port !== 80 && port.port !== 443 ? `:${port.port}` : ''
                  }`
                : null;
              return (
                <div
                  key={`${port.port}-${port.protocol}`}
                  className="py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-medium text-slate-100">{port.port}</span>
                    <span className="text-slate-500">{port.protocol}</span>
                    <span className="text-slate-300 truncate">{port.label}</span>
                  </div>
                  {targetUrl ? (
                    <a
                      href={targetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-400 hover:text-sky-300 font-medium inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      Abrir
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          `Porta ${port.port}`,
                          port.label === 'RDP'
                            ? `mstsc /v:${device.ip}`
                            : port.label === 'SMB'
                              ? `\\\\${device.ip}`
                              : port.label === 'SSH'
                                ? `ssh admin@${device.ip}`
                                : `${device.ip}:${port.port}`
                        )
                      }
                      className="text-slate-400 hover:text-slate-200 whitespace-nowrap cursor-pointer"
                    >
                      Copiar cmd
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Custom label / note */}
      <div className="px-5 py-4 border-b border-slate-800/80 space-y-2">
        <label htmlFor="device-note" className="block text-xs font-semibold text-slate-300">
          Etiqueta ou observação
        </label>
        <textarea
          id="device-note"
          rows={2}
          value={draftNote}
          onChange={(e) => setDraftNote(e.target.value)}
          placeholder="Ex: Câmera portão principal, PC do caixa..."
          className="w-full rounded-md bg-[#0b1120] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500 resize-none"
        />
        <button
          type="button"
          onClick={() => {
            onSaveNote(noteKey, draftNote.trim());
            onNotify('Etiqueta salva localmente.');
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" aria-hidden="true" />
          Salvar etiqueta
        </button>
      </div>

      {/* Windows commands */}
      {device.status === 'used' && (
        <div className="px-5 py-4 space-y-2">
          <h3 className="text-xs font-semibold text-slate-300">Comandos rápidos (Windows)</h3>
          <div className="space-y-1.5 text-xs font-mono">
            {[
              { label: 'Ping contínuo', cmd: `ping -t ${device.ip}` },
              { label: 'Acesso remoto RDP', cmd: `mstsc /v:${device.ip}` },
              { label: 'Pasta de rede SMB', cmd: `\\\\${device.ip}` },
              ...(wolCommand
                ? [{ label: 'Wake-on-LAN', cmd: wolCommand }]
                : []),
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded bg-[#0b1120] border border-slate-800/80"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-sans text-slate-500">{item.label}</div>
                  <div className="text-slate-200 truncate">{item.cmd}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(item.label, item.cmd)}
                  className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                  aria-label={`Copiar ${item.label}`}
                >
                  {copiedField === item.label ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : item.label === 'Wake-on-LAN' ? (
                    <Radio className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
