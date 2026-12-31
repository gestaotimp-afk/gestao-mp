import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Monitor,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import { NetworkDevice } from '../types';
import { copyTextToClipboard } from '../utils/networkEngine';
import { canUseRealMScanner, runRealPing } from '../utils/realScannerClient';

interface SideActionPanelProps {
  device: NetworkDevice | null;
  note: string;
  onSaveNote: (key: string, note: string) => void;
  onNotify: (msg: string) => void;
}

interface PingEntry {
  id: number;
  time: string;
  ok: boolean;
  ms?: number;
  text: string;
}

export function SideActionPanel({
  device,
  note,
  onSaveNote,
  onNotify,
}: SideActionPanelProps) {
  const [entries, setEntries] = useState<PingEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState(note);
  const [editingNote, setEditingNote] = useState(false);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);

  const pingInFlightRef = useRef(false);
  const targetIpRef = useRef<string | null>(null);

  const stopPing = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    targetIpRef.current = null;
    pingInFlightRef.current = false;
    setRunning(false);
  };

  const emitPing = async (target: NetworkDevice) => {
    if (pingInFlightRef.current) return;
    pingInFlightRef.current = true;
    const reqIp = target.ip;
    seqRef.current += 1;
    const seq = seqRef.current;
    const now = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    try {
      const res = await runRealPing(reqIp);
      if (targetIpRef.current !== reqIp) return;
      if (res.ok && res.reachable) {
        const ms = Math.max(0, Math.round(res.roundtripMs));
        const ttl = res.ttl || 0;
        const bytes = res.bytes || 32;
        setEntries((prev) => [
          ...prev.slice(-150),
          {
            id: seq,
            time: now,
            ok: true,
            ms,
            text: `Resposta de ${reqIp}: bytes=${bytes} tempo=${ms < 1 ? '<1' : ms}ms${ttl > 0 ? ` TTL=${ttl}` : ''}`,
          },
        ]);
      } else if (!res.ok && res.error) {
        setEntries((prev) => [
          ...prev.slice(-150),
          {
            id: seq,
            time: now,
            ok: false,
            text: res.error || 'Falha ao executar ping real.',
          },
        ]);
        stopPing();
      } else {
        setEntries((prev) => [
          ...prev.slice(-150),
          {
            id: seq,
            time: now,
            ok: false,
            text: `Esgotado o tempo limite do pedido.`,
          },
        ]);
      }
    } finally {
      pingInFlightRef.current = false;
    }
  };

  const startPing = (target: NetworkDevice) => {
    stopPing();
    setEntries([]);
    seqRef.current = 0;
    if (!canUseRealMScanner()) {
      setEntries([
        {
          id: 1,
          time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          ok: false,
          text: 'Ping real disponível apenas no aplicativo Windows (MeriPoboTI.exe).',
        },
      ]);
      return;
    }
    targetIpRef.current = target.ip;
    setRunning(true);
    void emitPing(target);
    timerRef.current = window.setInterval(() => {
      void emitPing(target);
    }, 1000);
  };

  useEffect(() => {
    setDraftNote(note);
    setEditingNote(false);
  }, [note, device?.ip]);

  useEffect(() => {
    stopPing();
    setEntries([]);
    seqRef.current = 0;
    return stopPing;
  }, [device?.ip]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [entries]);

  const handleCopy = async (label: string, value: string) => {
    await copyTextToClipboard(value);
    setCopiedKey(label);
    onNotify(`${label} copiado: ${value}`);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  if (!device) {
    return (
      <aside className="w-full lg:w-[440px] xl:w-[560px] 2xl:w-[660px] shrink-0 border-l border-slate-800/90 bg-[#0d1424] flex flex-col items-center justify-center p-6 text-center">
        <Activity className="w-7 h-7 text-slate-600 mb-2" aria-hidden="true" />
        <p className="text-sm font-medium text-slate-300">Selecione um IP na tabela</p>
        <p className="text-xs text-slate-500 mt-1">
          Aqui você acessa via HTTP/HTTPS, copia IP/MAC e executa o ping direto no painel.
        </p>
      </aside>
    );
  }

  const isUsed = device.status === 'used';
  const noteKey = device.mac !== '-' ? device.mac : device.ip;
  const title =
    note ||
    (device.hostname !== '-' ? device.hostname : '') ||
    (device.vendor !== '-' ? device.vendor : 'Endereço IP');

  const sent = entries.length;
  const received = entries.filter((e) => e.ok).length;
  const lost = sent - received;
  const lossPct = sent > 0 ? Math.round((lost / sent) * 100) : 0;
  const msValues = entries.filter((e) => e.ok && e.ms !== undefined).map((e) => e.ms as number);
  const lastMs = msValues.length ? msValues[msValues.length - 1] : null;
  const avgMs = msValues.length
    ? Math.round(msValues.reduce((a, b) => a + b, 0) / msValues.length)
    : null;

  return (
    <aside
      aria-label="Ações e console de ping do IP selecionado"
      className="w-full lg:w-[440px] xl:w-[560px] 2xl:w-[660px] shrink-0 border-l border-slate-800/90 bg-[#0d1424] flex flex-col h-full overflow-y-auto"
    >
      {/* Device header */}
      <div className="px-4 py-3.5 border-b border-slate-800/80 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-50 truncate">{title}</h2>
          <button
            type="button"
            onClick={() => setEditingNote((v) => !v)}
            className="text-[11px] text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {editingNote ? 'Fechar' : note ? 'Editar nome' : '+ Nomear'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className={`font-mono font-medium ${isUsed ? 'text-rose-500' : 'text-emerald-500'}`}>
            {device.ip}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className={`font-medium ${isUsed ? 'text-rose-500' : 'text-emerald-500'}`}>
            {isUsed ? 'Usado' : 'Livre'}
          </span>
          {device.mac !== '-' && (
            <>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="font-mono text-slate-400">{device.mac}</span>
            </>
          )}
        </div>
        {device.vendor !== '-' && (
          <p className="text-[11px] text-slate-400 truncate">{device.vendor}</p>
        )}
        {editingNote && (
          <div className="pt-2 flex gap-1.5">
            <input
              type="text"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
              placeholder="Ex: Roteador Recepção"
              className="flex-1 h-8 rounded-md bg-[#0b1120] border border-slate-700 px-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => {
                onSaveNote(noteKey, draftNote.trim());
                setEditingNote(false);
                onNotify('Identificação salva.');
              }}
              className="h-8 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              Salvar
            </button>
          </div>
        )}
      </div>

      {/* Main content */}
      <div className="flex-1 p-3.5 space-y-3 flex flex-col min-h-0">
        {/* Browser Access box */}
        <section className="rounded-lg border border-slate-800 bg-[#0b1120] p-3 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-400">
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Acessar via Navegador
          </div>
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`http://${device.ip}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              Acessar HTTP
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
            <a
              href={`https://${device.ip}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0d1424] hover:bg-slate-800 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              Acessar HTTPS
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => handleCopy('IP', device.ip)}
              className="h-8 inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'IP' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              Copiar IP
            </button>
            <button
              type="button"
              disabled={device.mac === '-'}
              onClick={() => handleCopy('MAC', device.mac)}
              className="h-8 inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0d1424] hover:bg-slate-800 border border-slate-700 text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedKey === 'MAC' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              Copiar MAC
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleCopy('Conexão Remota', `mstsc /v:${device.ip}`)}
            className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            {copiedKey === 'Conexão Remota' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Conexão Remota
          </button>
        </section>

        {/* Embedded live Ping box */}
        <section className="rounded-lg border border-slate-800 bg-[#0b1120] p-3 flex-1 flex flex-col min-h-[280px] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Ping Direto no Sistema
            </div>
            <span className="text-[11px] font-mono text-slate-400">IP: {device.ip}</span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {running ? (
                <button
                  type="button"
                  onClick={stopPing}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                  Parar Ping
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startPing(device)}
                  className="h-8 inline-flex items-center gap-1.5 px-3 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                  Iniciar Ping
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEntries([]);
                  seqRef.current = 0;
                }}
                className="h-8 inline-flex items-center gap-1.5 px-2.5 rounded-md bg-[#0d1424] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                Limpar
              </button>
            </div>
            <span
              className={`text-xs font-semibold font-mono whitespace-nowrap ${
                entries.length === 0
                  ? 'text-slate-500'
                  : entries[entries.length - 1]?.ok && lastMs !== null
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {entries.length === 0
                ? 'Pronto'
                : entries[entries.length - 1]?.ok && lastMs !== null
                  ? `Online · ${lastMs < 1 ? '<1' : lastMs}ms`
                  : 'Sem resposta'}
            </span>
          </div>

          {/* 4-column summary stats */}
          <div className="grid grid-cols-4 rounded-md border border-slate-800 bg-[#0d1424] py-2 text-center">
            <div>
              <div className="text-[10px] text-slate-400">Enviados</div>
              <div className="text-xs font-mono font-semibold text-slate-100 mt-0.5 tabular-nums">
                {sent}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Recebidos</div>
              <div className="text-xs font-mono font-semibold text-emerald-400 mt-0.5 tabular-nums">
                {received}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Perda</div>
              <div
                className={`text-xs font-mono font-semibold mt-0.5 tabular-nums ${
                  lossPct > 0 ? 'text-rose-400' : 'text-slate-100'
                }`}
              >
                {lossPct}%
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">Média</div>
              <div className="text-xs font-mono font-semibold text-sky-400 mt-0.5 tabular-nums">
                {avgMs !== null ? `${avgMs}ms` : '-'}
              </div>
            </div>
          </div>

          {/* Terminal output area */}
          <div
            ref={logRef}
            className="flex-1 min-h-[140px] max-h-[300px] overflow-y-auto rounded-md border border-slate-800/90 bg-[#070b14] p-2.5 font-mono text-[11px] leading-5"
          >
            <div className="text-slate-400 mb-1">
              Disparando {device.ip} com 32 bytes de dados:
            </div>
            {entries.length === 0 ? (
              <div className="text-slate-600">
                Clique em &quot;Iniciar Ping&quot; para disparar pacotes continuamente.
              </div>
            ) : (
              entries.map((e) => (
                <div key={e.id} className={e.ok ? 'text-emerald-400' : 'text-amber-400'}>
                  <span className="text-slate-500">[{e.time}]</span> {e.text}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
