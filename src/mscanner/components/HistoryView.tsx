import { ArrowUpRight, Trash2, History } from 'lucide-react';
import { ScanHistoryEntry } from '../types';

interface HistoryViewProps {
  history: ScanHistoryEntry[];
  onLoadScan: (entry: ScanHistoryEntry) => void;
  onClearHistory: () => void;
}

export function HistoryView({
  history,
  onLoadScan,
  onClearHistory,
}: HistoryViewProps) {
  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h1 className="text-xl font-semibold text-slate-50">Histórico de varreduras</h1>
            <p className="text-xs text-slate-400 mt-1">
              As últimas varreduras realizadas ficam salvas localmente neste navegador para consulta rápida.
            </p>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Limpar histórico
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="py-16 text-center space-y-2 border border-dashed border-slate-800 rounded-lg bg-[#0d1424]">
            <History className="w-6 h-6 text-slate-500 mx-auto" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-300">Nenhuma varredura registrada ainda</p>
            <p className="text-xs text-slate-500">
              Volte à aba Scanner e clique em Verificar para registrar resultados no histórico.
            </p>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-800 bg-[#0d1424] overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold">
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Rede</th>
                  <th className="py-3 px-4">Faixa</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Usados</th>
                  <th className="py-3 px-4 text-right">Livres</th>
                  <th className="py-3 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {history.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                      {entry.timestamp}
                    </td>
                    <td className="py-3 px-4 text-slate-200 whitespace-nowrap">
                      {entry.subnetName}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                      {entry.range}
                    </td>
                    <td className="py-3 px-4 font-mono text-right text-slate-300 tabular-nums">
                      {entry.totalIps}
                    </td>
                    <td className="py-3 px-4 font-mono text-right text-rose-500 tabular-nums">
                      {entry.usedCount}
                    </td>
                    <td className="py-3 px-4 font-mono text-right text-emerald-500 tabular-nums">
                      {entry.freeCount}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onLoadScan(entry)}
                        className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap cursor-pointer"
                      >
                        Carregar
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
