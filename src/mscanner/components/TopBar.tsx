import { RefreshCw } from 'lucide-react';
import { ActiveTab } from '../types';

interface TopBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onOpenUpdater: () => void;
  historyCount: number;
}

export function TopBar({
  activeTab,
  onTabChange,
  onOpenUpdater,
  historyCount,
}: TopBarProps) {
  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'scanner', label: 'Scanner' },
    { id: 'history', label: historyCount > 0 ? `Histórico (${historyCount})` : 'Histórico' },
    { id: 'exe_kit', label: 'Kit EXE Windows' },
  ];

  return (
    <header className="h-14 shrink-0 border-b border-slate-800/80 bg-[#0d1424] px-5 flex items-center justify-between gap-8">
      {/* Zone 1: Single-line brand mark */}
      <button
        type="button"
        onClick={() => onTabChange('scanner')}
        className="flex items-center gap-2.5 text-slate-100 hover:text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded"
      >
        <img
          src="/src/assets/images/mscanner_icon_bright_1798475475887.jpg"
          alt="MScanner IP"
          width={28}
          height={28}
          referrerPolicy="no-referrer"
          className="w-7 h-7 rounded-md object-cover shrink-0"
        />
        <div className="flex flex-col items-start leading-tight">
          <span className="text-base font-semibold tracking-tight leading-none">MScanner IP</span>
          <span className="text-[10px] font-medium text-slate-400 tracking-wide mt-0.5 leading-none">
            Sistema Criado por James Oliveira
          </span>
        </div>
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Navegação principal" className="flex items-center gap-6 h-full">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`relative h-full flex items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-white ${
                isActive ? 'text-slate-50' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-500"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <button
        type="button"
        onClick={onOpenUpdater}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        Atualizar ZIP
      </button>
    </header>
  );
}
