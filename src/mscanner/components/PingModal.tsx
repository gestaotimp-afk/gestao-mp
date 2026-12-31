import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Play, Square, Terminal, X } from 'lucide-react';
import { NetworkDevice } from '../types';
import { copyTextToClipboard } from '../utils/networkEngine';

interface PingModalProps {
  device: NetworkDevice | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

interface PingLine {
  seq: number;
  text: string;
  ok: boolean;
  ms?: number;
}

export function PingModal({ device, onClose, onNotify }: PingModalProps) {
  const [lines, setLines] = useState<PingLine[]>([]);
  const [running, setRunning] = useState(false);
  const [continuous, setContinuous] = useState(false);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const stopPing = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRunning(false);
  };

  const runPing = (isContinuous: boolean) => {
    if (!device) return;
    stopPing();
    setLines([]);
    setRunning(true);
    setContinuous(isContinuous);
    seqRef.current = 0;

    const emitOne = () => {
      seqRef.current += 1;
      const seq = seqRef.current;
      if (device.status === 'used') {
        const base = device.latencyMs ?? 2;
        const jitter = ((seq * 13) % 7) * 0.2;
        const ms = Math.max(0.4, Number((base + jitter).toFixed(1)));
        const ttl = device.ttl ?? 64;
        setLines((prev) => [
          ...prev,
          {
            seq,
            ok: true,
            ms,
            text: `Resposta de ${device.ip}: bytes=32 tempo=${ms < 1 ? '<1' : ms}ms TTL=${ttl}`,
          },
        ]);
      } else {
        setLines((prev) => [
          ...prev,
          {
            seq,
            ok: false,
            text: `Esgotado o tempo limite do pedido (${device.ip}).`,
          },
        ]);
      }

      if (!isContinuous && seq >= 4) {
        stopPing();
      }
    };

    emitOne();
    timerRef.current = window.setInterval(emitOne, 650);
  };

  useEffect(() => {
    if (device) {
      runPing(false);
    }
    return stopPing;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.ip]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines]);

  if (!device) return null;

  const sent = lines.length;
  const received = lines.filter((l) => l.ok).length;
  const lost = sent - received;
  const lossPct = sent > 0 ? Math.round((lost / sent) * 100) : 0;
  const latencies = lines.filter((l) => l.ok && l.ms !== undefined).map((l) => l.ms as number);
  const minMs = latencies.length ? Math.min(...latencies).toFixed(1) : '-';
  const maxMs = latencies.length ? Math.max(...latencies).toFixed(1) : '-';
  const avgMs = latencies.length
    ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1)
    : '-';

  const cmdText = continuous ? `ping -t ${device.ip}` : `ping -n 4 ${device.ip}`;

  const handleCopyCmd = async () => {
    await copyTextToClipboard(cmdText);
    setCopied(true);
    onNotify(`Comando copiado: ${cmdText}`);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Console de Ping para ${device.ip}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-lg border border-slate-700/80 bg-[#0d1424] overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Terminal className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              Pingar IP — <span className="font-mono">{device.ip}</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar console de ping"
            className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Terminal output */}
        <div
          ref={scrollRef}
          className="h-64 overflow-y-auto bg-[#070b14] p-4 font-mono text-xs leading-6 text-slate-200 border-b border-slate-800"
        >
          <div className="text-slate-400 mb-2">
            Disparando {device.ip} com 32 bytes de dados
            {device.hostname !== '-' ? ` (${device.hostname})` : ''}:
          </div>
          {lines.map((line) => (
            <div key={line.seq} className={line.ok ? 'text-emerald-300' : 'text-amber-400'}>
              {line.text}
            </div>
          ))}
          {!running && sent > 0 && (
            <div className="mt-3 pt-2 border-t border-slate-800/80 text-slate-300">
              <div>Estatísticas do Ping para {device.ip}:</div>
              <div className="pl-3 text-slate-400">
                Pacotes: Enviados = {sent}, Recebidos = {received}, Perdidos = {lost} ({lossPct}% de perda)
              </div>
              {latencies.length > 0 && (
                <div className="pl-3 text-slate-400">
                  Mínimo = {minMs}ms, Máximo = {maxMs}ms, Média = {avgMs}ms
                </div>
              )}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-[#0e1627]">
          <div className="flex items-center gap-2">
            {running ? (
              <button
                type="button"
                onClick={stopPing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-md transition-colors cursor-pointer"
              >
                <Square className="w-3 h-3" aria-hidden="true" />
                Parar
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => runPing(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 rounded-md transition-colors cursor-pointer"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  Pingar 4x
                </button>
                <button
                  type="button"
                  onClick={() => runPing(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors cursor-pointer"
                >
                  Contínuo (-t)
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopyCmd}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-sky-300 border border-slate-700 hover:border-sky-500/60 rounded-md transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {cmdText}
          </button>
        </div>
      </div>
    </div>
  );
}
