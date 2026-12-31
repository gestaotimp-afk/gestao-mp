import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Play,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';

export interface IpTarget {
  label: string;
  rawValue: string;
  ip: string;
  webTarget: string;
  status: 'normal' | 'alerta' | 'desativado';
}

interface IpActionModalProps {
  target: IpTarget | null;
  onClose: () => void;
}

interface PingSample {
  seq: number;
  timeLabel: string;
  reachable: boolean;
  roundtripMs: number;
  ttl: number;
  bytes: number;
  statusText: string;
}

interface LocalPingResponse {
  ok?: boolean;
  ip?: string;
  reachable?: boolean;
  status?: string;
  roundtripMs?: number;
  ttl?: number;
  bytes?: number;
  error?: string;
}

export function extractIpDetails(raw: string): { ip: string; webTarget: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^\\\\+/, '').replace(/^https?:\/\//i, '');
  const match = cleaned.match(/^(\d{1,3}(?:\.\d{1,3}){3})((?::\d+)?(?:\/[^\s]*)?)?$/);
  if (!match) return null;

  const ip = match[1];
  const octets = ip.split('.').map(Number);
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;

  const suffix = match[2] || '';
  return {
    ip,
    webTarget: `${ip}${suffix}`,
  };
}

function isRunningInsideDesktopExe(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  const port = Number(window.location.port);
  return (host === 'localhost' || host === '127.0.0.1') && !Number.isNaN(port) && port >= 47832;
}

function formatPingStatusPt(status?: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'timedout') return 'Esgotado o tempo limite do pedido.';
  if (s === 'destinationhostunreachable') return 'Host de destino inacessível.';
  if (s === 'destinationnetworkunreachable') return 'Rede de destino inacessível.';
  if (s === 'success') return 'OK';
  return status || 'Sem resposta.';
}

export function IpActionModal({ target, onClose }: IpActionModalProps) {
  const [copiedMode, setCopiedMode] = useState<'cmd' | 'ip' | null>(null);
  const [isPinging, setIsPinging] = useState(false);
  const [samples, setSamples] = useState<PingSample[]>([]);
  const [pingError, setPingError] = useState('');
  const [endpointMissing, setEndpointMissing] = useState(false);

  const runningRef = useRef(false);
  const seqRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  const inDesktopExe = isRunningInsideDesktopExe();

  const stopPing = useCallback(() => {
    runningRef.current = false;
    setIsPinging(false);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopPing();
    };
  }, [stopPing]);

  useEffect(() => {
    stopPing();
    setSamples([]);
    setPingError('');
    setEndpointMissing(false);
    seqRef.current = 0;
  }, [target?.ip, stopPing]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [samples]);

  const executeSinglePing = useCallback(
    async (ip: string) => {
      if (!runningRef.current) return;
      seqRef.current += 1;
      const currentSeq = seqRef.current;
      const nowLabel = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      try {
        const res = await fetch(`/__local_ping?ip=${encodeURIComponent(ip)}&t=${Date.now()}`, {
          cache: 'no-store',
        });

        if (res.status === 404) {
          stopPing();
          setEndpointMissing(true);
          setPingError(
            'Esta versão do MeriPoboTI.exe ainda não tem o ping integrado. Atualize o .EXE pelo Gerador .EXE para pingar direto dentro do sistema.'
          );
          return;
        }

        const data = (await res.json()) as LocalPingResponse;
        if (!runningRef.current) return;

        if (!res.ok || data.ok === false) {
          setSamples((prev) => [
            ...prev.slice(-119),
            {
              seq: currentSeq,
              timeLabel: nowLabel,
              reachable: false,
              roundtripMs: -1,
              ttl: 0,
              bytes: 0,
              statusText: data.error || 'Falha ao enviar ping.',
            },
          ]);
        } else {
          setSamples((prev) => [
            ...prev.slice(-119),
            {
              seq: currentSeq,
              timeLabel: nowLabel,
              reachable: Boolean(data.reachable),
              roundtripMs: typeof data.roundtripMs === 'number' ? data.roundtripMs : -1,
              ttl: typeof data.ttl === 'number' ? data.ttl : 0,
              bytes: typeof data.bytes === 'number' ? data.bytes : 32,
              statusText: formatPingStatusPt(data.status),
            },
          ]);
        }
      } catch {
        if (!runningRef.current) return;
        stopPing();
        setPingError(
          'Não foi possível comunicar com o serviço local de ping. Use o MeriPoboTI.exe atualizado ou copie o comando abaixo.'
        );
        return;
      }

      if (runningRef.current) {
        timerRef.current = window.setTimeout(() => {
          void executeSinglePing(ip);
        }, 1000);
      }
    },
    [stopPing]
  );

  const handleTogglePing = () => {
    if (!target) return;
    if (isPinging) {
      stopPing();
      return;
    }
    setPingError('');
    setEndpointMissing(false);
    runningRef.current = true;
    setIsPinging(true);
    void executeSinglePing(target.ip);
  };

  if (!target) return null;

  const httpUrl = `http://${target.webTarget}`;
  const httpsUrl = `https://${target.webTarget}`;
  const pingCmd = `ping -t ${target.ip}`;

  const sentCount = samples.length;
  const receivedCount = samples.filter((s) => s.reachable).length;
  const lostCount = sentCount - receivedCount;
  const lossPct = sentCount > 0 ? Math.round((lostCount / sentCount) * 100) : 0;
  const validRtts = samples.filter((s) => s.reachable && s.roundtripMs >= 0).map((s) => s.roundtripMs);
  const avgRtt =
    validRtts.length > 0
      ? Math.round(validRtts.reduce((sum, n) => sum + n, 0) / validRtts.length)
      : null;
  const lastSample = samples.length > 0 ? samples[samples.length - 1] : null;

  const copyText = async (text: string, mode: 'cmd' | 'ip') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      window.setTimeout(() => {
        setCopiedMode((curr) => (curr === mode ? null : curr));
      }, 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleOpenCmd = () => {
    void copyText(pingCmd, 'cmd');

    const batContent = `@echo off\r\ntitle Ping Continuo - ${target.ip}\r\nping -t ${target.ip}\r\npause\r\n`;
    const blob = new Blob([batContent], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ping-${target.ip}.bat`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-xl w-full shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {target.label}
            </h2>
            <div className="mt-0.5 flex items-center gap-2 text-xs">
              <span
                className={`font-mono font-semibold ${
                  target.status === 'normal'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {target.rawValue}
              </span>
              <span className="text-slate-400 dark:text-slate-500">·</span>
              <span
                className={
                  target.status === 'normal'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }
              >
                {target.status === 'normal'
                  ? 'Ativo'
                  : target.status === 'desativado'
                  ? 'Desativado'
                  : 'Alerta'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopPing();
              onClose();
            }}
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer shrink-0"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Web Access: HTTP & HTTPS */}
          <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-400">
              <Globe className="w-4 h-4" />
              <span>Acessar via Navegador</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <a
                href={httpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
              >
                <span>Acessar HTTP</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>

              <a
                href={httpsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-100 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors"
              >
                <span>Acessar HTTPS</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Integrated Ping inside MeriPoboTI.exe */}
          <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <Activity className="w-4 h-4" />
                <span>Ping Direto no Sistema</span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                IP: {target.ip}
              </span>
            </div>

            {inDesktopExe ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePing}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        isPinging
                          ? 'text-white bg-rose-600 hover:bg-rose-500'
                          : 'text-slate-950 bg-emerald-400 hover:bg-emerald-300'
                      }`}
                    >
                      {isPinging ? (
                        <>
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>Parar Ping</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Pingar Agora</span>
                        </>
                      )}
                    </button>

                    {samples.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSamples([]);
                          seqRef.current = 0;
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Limpar</span>
                      </button>
                    )}
                  </div>

                  {lastSample && (
                    <span
                      className={`text-xs font-semibold ${
                        lastSample.reachable
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {lastSample.reachable
                        ? `Online · ${lastSample.roundtripMs < 1 ? '<1' : lastSample.roundtripMs}ms`
                        : 'Sem resposta'}
                    </span>
                  )}
                </div>

                {pingError && (
                  <div className="bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/50 dark:border-amber-700/70 dark:text-amber-200 px-3 py-2 rounded-lg text-xs">
                    {pingError}
                  </div>
                )}

                {samples.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 text-center bg-[#EEF2F6] dark:bg-[#060911] border border-slate-200 dark:border-slate-800 rounded-lg p-2">
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Enviados</div>
                      <div className="text-xs font-bold font-mono text-slate-900 dark:text-white">{sentCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Recebidos</div>
                      <div className="text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">{receivedCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Perda</div>
                      <div className={`text-xs font-bold font-mono ${lostCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>
                        {lossPct}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Média</div>
                      <div className="text-xs font-bold font-mono text-sky-700 dark:text-sky-400">
                        {avgRtt !== null ? `${avgRtt < 1 ? '<1' : avgRtt}ms` : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {(samples.length > 0 || isPinging) && (
                  <div
                    ref={logContainerRef}
                    className="bg-[#060911] border border-slate-800 rounded-lg p-3 h-40 overflow-y-auto font-mono text-[11px] leading-relaxed space-y-0.5"
                  >
                    <div className="text-slate-400">
                      Disparando {target.ip} com 32 bytes de dados:
                    </div>
                    {samples.map((s) => (
                      <div
                        key={s.seq}
                        className={s.reachable ? 'text-emerald-400' : 'text-rose-400'}
                      >
                        <span className="text-slate-500">[{s.timeLabel}]</span>{' '}
                        {s.reachable
                          ? `Resposta de ${target.ip}: bytes=${s.bytes} tempo=${s.roundtripMs < 1 ? '<1' : s.roundtripMs}ms TTL=${s.ttl}`
                          : s.statusText}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                O ping direto sem abrir janela funciona automaticamente dentro do aplicativo instalado <strong>MeriPoboTI.exe</strong> (onde há acesso à rede local). No navegador, use as opções abaixo.
              </div>
            )}

            {/* Secondary Copy / CMD Fallback (always shown in browser, compact in .exe if needed) */}
            {(!inDesktopExe || endpointMissing) && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#EEF2F6] border border-slate-200 dark:bg-[#060911] dark:border-slate-800 rounded-lg px-3.5 py-2.5">
                  <code className="font-mono text-xs sm:text-sm text-emerald-800 dark:text-emerald-300 select-all">
                    {pingCmd}
                  </code>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copyText(target.ip, 'ip')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-md transition-colors cursor-pointer"
                    >
                      {copiedMode === 'ip' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span className="text-emerald-700 dark:text-emerald-300">IP Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar IP</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void copyText(pingCmd, 'cmd')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors cursor-pointer"
                    >
                      {copiedMode === 'cmd' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Comando Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copiar Comando</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handleOpenCmd}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg transition-colors cursor-pointer"
                  >
                    <Terminal className="w-4 h-4" />
                    <span>Abrir CMD</span>
                  </button>
                </div>
              </div>
            )}

            {inDesktopExe && !endpointMissing && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => void copyText(target.ip, 'ip')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-md transition-colors cursor-pointer"
                >
                  {copiedMode === 'ip' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-700 dark:text-emerald-300">IP Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar IP</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
