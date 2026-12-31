import { useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { getModuleById, type ModuleDefinition, type ModuleId } from '../data/modulesConfig';
import type { TiRecord } from '../services/tiRecordsService';

interface GlobalSearchViewProps {
  records: TiRecord[];
  allModules: ModuleDefinition[];
  onBackToMenu: () => void;
  onOpenModule: (moduleId: ModuleId) => void;
}

export function GlobalSearchView({
  records,
  allModules,
  onOpenModule,
}: GlobalSearchViewProps) {
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return records
      .filter((r) =>
        [r.c1, r.c2, r.c3, r.c4, r.c5, r.c6, r.c7, r.c8, r.notes]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 80);
  }, [records, query]);

  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-4">
      <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 sm:p-5">
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
          Busca Global em Todos os Módulos
        </h1>
        <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
          Localize rapidamente IPs, MACs, senhas, DVRs, ramais, colaboradores ou equipamentos em toda a base
        </p>
      </div>

      <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4">
        <div className="relative max-w-2xl">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar..."
            className="w-full pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 dark:text-slate-100 dark:placeholder:text-slate-500 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      {!query.trim() ? (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl px-6 py-12 text-center text-sm text-slate-600 dark:text-slate-400">
          Digite acima para pesquisar simultaneamente nos {records.length} registros cadastrados.
        </div>
      ) : matches.length === 0 ? (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl px-6 py-12 text-center text-sm text-slate-600 dark:text-slate-400">
          Nenhum registro encontrado para &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {matches.map((rec) => {
            const mod = getModuleById(rec.moduleId, allModules);
            return (
              <div
                key={rec.id}
                className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-100/70 dark:hover:bg-[#162032] transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-sky-700 dark:text-sky-400">{mod.title}</span>
                    {rec.c2 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans text-slate-700 dark:text-slate-300">{rec.c2}</span>
                      </>
                    )}
                    {rec.c3 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans text-slate-700 dark:text-slate-300">{rec.c3}</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {rec.c1}
                    {rec.c4 ? ` — ${rec.c4}` : ''}
                  </div>
                  {rec.notes && (
                    <div className="text-xs text-slate-600 dark:text-slate-400">{rec.notes}</div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onOpenModule(rec.moduleId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-white border border-slate-300 hover:border-blue-500 hover:text-blue-600 dark:text-slate-200 dark:bg-[#090E1A] dark:border-slate-700 dark:hover:border-blue-500 dark:hover:text-blue-400 rounded-lg transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <span>Abrir módulo</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
