import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Database,
  Download,
  FileSpreadsheet,
  Search,
  Upload,
} from 'lucide-react';
import {
  getVisibleModules,
  MODULES_CONFIG,
  type CategoryTheme,
  type ModuleDefinition,
  type ModuleId,
} from '../data/modulesConfig';
import type { TiRecord } from '../services/tiRecordsService';

interface MenuPrincipalViewProps {
  records: TiRecord[];
  customModules: ModuleDefinition[];
  onSelectModule: (moduleId: ModuleId) => void;
  onBackToPortal: () => void;
  onOpenSearch: () => void;
  onOpenWorkbookImport: () => void;
  onExportFullWorkbook: () => void;
  hasSeeded: boolean;
  isSeeding: boolean;
  onImportInitialData: () => void;
}

interface ModuleIconAsset {
  src: string;
  filter: string;
  cropStyle: {
    width: string;
    height: string;
    left: string;
    top: string;
  };
  ringClass: string;
  hoverBorderClass: string;
  hoverLinkClass: string;
}

const MODULE_ICON_ASSETS: Record<string, ModuleIconAsset> = {
  logins: {
    src: '/assets/aistudio/logins_e_senhas_4bcba487.png',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '135.9%', height: '134.3%', left: '-22.7%', top: '-22.7%' },
    ringClass: 'ring-amber-400/45 dark:ring-amber-400/40 shadow-[0_6px_18px_-6px_rgba(59,130,246,0.45)]',
    hoverBorderClass: 'hover:border-amber-400/65 dark:hover:border-amber-400/55',
    hoverLinkClass: 'group-hover:text-amber-600 dark:group-hover:text-amber-400',
  },
  pontos: {
    src: '/assets/aistudio/control_id_f64217d5.png',
    filter: 'saturate(1.16) contrast(1.04)',
    cropStyle: { width: '128.7%', height: '132.7%', left: '-16.3%', top: '-17.9%' },
    ringClass: 'ring-indigo-400/45 dark:ring-indigo-400/40 shadow-[0_6px_18px_-6px_rgba(79,70,229,0.45)]',
    hoverBorderClass: 'hover:border-indigo-400/65 dark:hover:border-indigo-400/55',
    hoverLinkClass: 'group-hover:text-indigo-600 dark:group-hover:text-indigo-400',
  },
  cameras: {
    src: '/assets/aistudio/cameras_518e0530.png',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '147.9%', height: '123.1%', left: '-31.5%', top: '-13.5%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  macs: {
    src: '/assets/aistudio/lista_de_macs_d789fbc6.png',
    filter: 'saturate(1.16) contrast(1.04)',
    cropStyle: { width: '155.9%', height: '122.3%', left: '-21.9%', top: '-10.8%' },
    ringClass: 'ring-indigo-400/45 dark:ring-indigo-400/40 shadow-[0_6px_18px_-6px_rgba(99,102,241,0.45)]',
    hoverBorderClass: 'hover:border-indigo-400/65 dark:hover:border-indigo-400/55',
    hoverLinkClass: 'group-hover:text-indigo-600 dark:group-hover:text-indigo-400',
  },
  impressoras: {
    src: '/assets/aistudio/impressoras_ee3ecac6.png',
    filter: 'saturate(1.24) contrast(1.05)',
    cropStyle: { width: '152.7%', height: '123.1%', left: '-29.9%', top: '-13.1%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.48)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  equipamentos: {
    src: '/assets/aistudio/equipamentos_ef8ece5d.png?v=2',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '135.1%', height: '116.7%', left: '-18.7%', top: '-6.8%' },
    ringClass: 'ring-cyan-400/45 dark:ring-cyan-400/40 shadow-[0_6px_18px_-6px_rgba(6,182,212,0.45)]',
    hoverBorderClass: 'hover:border-cyan-400/65 dark:hover:border-cyan-400/55',
    hoverLinkClass: 'group-hover:text-cyan-600 dark:group-hover:text-cyan-400',
  },
  emails_celulares: {
    src: '/assets/aistudio/celular_b93d402a.png',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '123.9%', height: '129.5%', left: '-13.1%', top: '-18.7%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(59,130,246,0.45)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  drives: {
    src: '/assets/aistudio/drive_02d0dc90.png',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '131%', height: '119%', left: '-17.9%', top: '-10.3%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  office: {
    src: '/assets/aistudio/office_71db0e60.png',
    filter: 'saturate(1.24) contrast(1.05)',
    cropStyle: { width: '139.1%', height: '139.9%', left: '-14.7%', top: '-26.7%' },
    ringClass: 'ring-blue-400/45 dark:ring-blue-400/40 shadow-[0_6px_18px_-6px_rgba(59,130,246,0.48)]',
    hoverBorderClass: 'hover:border-blue-400/65 dark:hover:border-blue-400/55',
    hoverLinkClass: 'group-hover:text-blue-600 dark:group-hover:text-blue-400',
  },
  ramais: {
    src: '/assets/aistudio/image_e44e7100.png',
    filter: 'saturate(1.2) contrast(1.04)',
    cropStyle: { width: '133.9%', height: '126.3%', left: '-16.3%', top: '-14.3%' },
    ringClass: 'ring-amber-400/45 dark:ring-amber-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]',
    hoverBorderClass: 'hover:border-amber-400/65 dark:hover:border-amber-400/55',
    hoverLinkClass: 'group-hover:text-amber-600 dark:group-hover:text-amber-400',
  },
  notebooks: {
    src: '/assets/aistudio/notebooks_a416b7cd.png',
    filter: 'saturate(1.16) contrast(1.04)',
    cropStyle: { width: '145.2%', height: '123%', left: '-25%', top: '-12.3%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  radios_comunicadores: {
    src: '/assets/aistudio/radios_a0abf2eb.png',
    filter: 'saturate(1.2) contrast(1.04)',
    cropStyle: { width: '147.9%', height: '142.3%', left: '-25.9%', top: '-27.1%' },
    ringClass: 'ring-sky-400/45 dark:ring-sky-400/40 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]',
    hoverBorderClass: 'hover:border-sky-400/65 dark:hover:border-sky-400/55',
    hoverLinkClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  tablets: {
    src: '/assets/aistudio/tablets_efea0a6b.png',
    filter: 'saturate(1.18) contrast(1.04)',
    cropStyle: { width: '139.9%', height: '143.1%', left: '-17.9%', top: '-26.7%' },
    ringClass: 'ring-cyan-400/45 dark:ring-cyan-400/40 shadow-[0_6px_18px_-6px_rgba(6,182,212,0.45)]',
    hoverBorderClass: 'hover:border-cyan-400/65 dark:hover:border-cyan-400/55',
    hoverLinkClass: 'group-hover:text-cyan-600 dark:group-hover:text-cyan-400',
  },
};

function resolveModuleIconAsset(mod: ModuleDefinition): ModuleIconAsset | undefined {
  if (MODULE_ICON_ASSETS[mod.id]) {
    return MODULE_ICON_ASSETS[mod.id];
  }
  const norm = `${mod.id} ${mod.title}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (/\b(ramal|ramais|central|centrais|voip|fxs|cip850|telefonia)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.ramais;
  }
  if (/\b(login|logins|senha|senhas|credencia)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.logins;
  }
  if (/\b(ponto|pontos|control\s*id|relogio)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.pontos;
  }
  if (/\b(camera|cameras|cftv|dvr|nvr)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.cameras;
  }
  if (/\b(mac|macs)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.macs;
  }
  if (/\b(impressora|impressoras|toner|toners)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.impressoras;
  }
  if (/\b(equipamento|equipamentos|mikrotik|roteador)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.equipamentos;
  }
  if (/\b(celular|celulares|family\s*link|e-?mail\s*cel)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.emails_celulares;
  }
  if (/\b(drive|drives)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.drives;
  }
  if (/\b(office|microsoft|365)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.office;
  }
  if (/\b(notebook|notebooks|periferico|perifericos)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.notebooks;
  }
  if (/\b(radio|radios|comunicador|comunicadores|motorola|baofeng)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.radios_comunicadores;
  }
  if (/\b(tablet|tablets|tablete|tabletes)\b/.test(norm)) {
    return MODULE_ICON_ASSETS.tablets;
  }
  return undefined;
}

const ICON_TONE: Record<CategoryTheme, string> = {
  green: 'text-emerald-700 bg-emerald-500/10 border-emerald-600/25 dark:text-emerald-400 dark:border-emerald-500/20',
  blue: 'text-sky-700 bg-sky-500/10 border-sky-600/25 dark:text-sky-400 dark:border-sky-500/20',
  amber: 'text-amber-700 bg-amber-500/10 border-amber-600/25 dark:text-amber-400 dark:border-amber-500/20',
};

const NEW_TOPIC_BADGE_TTL_MS = 24 * 60 * 60 * 1000;

function isNewTopicBadgeActive(mod: ModuleDefinition, nowMs: number): boolean {
  if (!mod.isCustom || typeof mod.createdAtMs !== 'number' || mod.createdAtMs <= 0) {
    return false;
  }
  const ageMs = nowMs - mod.createdAtMs;
  return ageMs >= -60_000 && ageMs < NEW_TOPIC_BADGE_TTL_MS;
}

export function MenuPrincipalView({
  records,
  customModules,
  onSelectModule,
  onOpenSearch,
  onOpenWorkbookImport,
  onExportFullWorkbook,
  hasSeeded,
  isSeeding,
  onImportInitialData,
}: MenuPrincipalViewProps) {
  const [brokenAssetIds, setBrokenAssetIds] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const allModules = getVisibleModules([...MODULES_CONFIG, ...customModules], records);

  useEffect(() => {
    const hasActiveBadge = customModules.some((m) => isNewTopicBadgeActive(m, Date.now()));
    if (!hasActiveBadge) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(id);
  }, [customModules]);

  const countByModule = (id: ModuleId) =>
    id === 'impressoras'
      ? records.filter((r) => r.moduleId === 'impressoras' || r.moduleId === 'estoque_toners')
          .length
      : records.filter((r) => r.moduleId === id).length;

  const camerasTotalCanais = records
    .filter((r) => r.moduleId === 'cameras')
    .reduce((sum, r) => sum + (parseInt(r.c5, 10) || 0), 0);

  const networkAssetsCount = countByModule('pontos') + countByModule('equipamentos');

  const kpiItems = [
    {
      value: String(countByModule('logins')),
      label: 'Credenciais e Acessos',
    },
    {
      value: String(networkAssetsCount),
      label: 'Pontos e Equipamentos',
    },
    {
      value: String(camerasTotalCanais),
      label: 'Canais CFTV',
    },
    {
      value: String(countByModule('macs')),
      label: 'Dispositivos MAC',
    },
    {
      value: String(countByModule('impressoras') + countByModule('office')),
      label: 'Impressoras, Toners e Office',
    },
    {
      value: String(allModules.length),
      label: 'Módulos da Planilha',
    },
  ];

  const renderModuleCard = (mod: ModuleDefinition) => {
    const asset = resolveModuleIconAsset(mod);
    const iconTone = ICON_TONE[mod.theme];
    const count = countByModule(mod.id);

    return (
      <button
        key={mod.id}
        type="button"
        onClick={() => onSelectModule(mod.id)}
        className={`group text-left bg-[#F9FAFC] hover:bg-white border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:hover:bg-[#162032] dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${
          asset?.hoverBorderClass ?? 'hover:border-slate-300 dark:hover:border-slate-600'
        }`}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            {asset && !brokenAssetIds[mod.id] ? (
              <div
                className={`relative w-14 h-14 rounded-2xl overflow-hidden shrink-0 ring-1 bg-slate-900 ${asset.ringClass}`}
              >
                <img
                  src={asset.src}
                  alt={mod.title}
                  className="absolute max-w-none transition-transform duration-200 group-hover:scale-[1.06]"
                  style={{
                    width: asset.cropStyle.width,
                    height: asset.cropStyle.height,
                    left: asset.cropStyle.left,
                    top: asset.cropStyle.top,
                    filter: asset.filter,
                  }}
                  loading="eager"
                  decoding="async"
                  onError={() =>
                    setBrokenAssetIds((prev) =>
                      prev[mod.id] ? prev : { ...prev, [mod.id]: true }
                    )
                  }
                />
              </div>
            ) : (
              <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center shrink-0 ${iconTone}`}>
                <FileSpreadsheet className="w-6 h-6" />
              </div>
            )}
            <div className="text-right pt-1">
              <span className="text-xs font-sans tabular-nums text-slate-500 dark:text-slate-400">
                {count} {count === 1 ? 'registro' : 'registros'}
              </span>
              {isNewTopicBadgeActive(mod, nowMs) && (
                <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                  Novo tópico
                </div>
              )}
            </div>
          </div>

          <div>
            <h3 className="text-base font-bold text-slate-900 group-hover:text-slate-950 dark:text-slate-100 dark:group-hover:text-white transition-colors">
              {mod.title}
            </h3>
            <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {mod.menuDescription}
            </p>
          </div>
        </div>

        <div
          className={`pt-3 border-t border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400 transition-colors ${
            asset?.hoverLinkClass ?? 'group-hover:text-blue-600 dark:group-hover:text-blue-400'
          }`}
        >
          <span>Abrir módulo</span>
          <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
        </div>
      </button>
    );
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Planilha Department Header */}
      <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Planilha — Infraestrutura, CFTV e Acessos
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Selecione um dos {allModules.length} tópicos abaixo ou importe sua planilha completa para replicar abas e dados automaticamente
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenWorkbookImport}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Importar Planilha (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={onExportFullWorkbook}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>Exportar Tudo (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Search className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>Busca Global ({records.length})</span>
          </button>
        </div>
      </section>

      {/* Initial Spreadsheet Data Load Prompt */}
      {!hasSeeded && records.length === 0 && (
        <div className="bg-amber-50 border border-amber-300 dark:bg-[#162032] dark:border-amber-500/40 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <Database className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-sm text-slate-700 dark:text-slate-200">
              <span className="font-semibold text-amber-800 dark:text-amber-300">Dados iniciais disponíveis:</span>{' '}
              Importe os registros iniciais das abas <strong>Logins e Senhas</strong>, <strong>Drives</strong>, <strong>Pontos Control iD</strong> e <strong>Câmeras</strong> para a sua base na nuvem.
            </div>
          </div>
          <button
            type="button"
            disabled={isSeeding}
            onClick={onImportInitialData}
            className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSeeding ? 'Importando registros...' : 'Carregar Dados Iniciais'}
          </button>
        </div>
      )}

      {/* Horizontal KPI Overview Strip */}
      <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-xl grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        {kpiItems.map((item) => (
          <div key={item.label} className="px-4 py-3.5">
            <div className="text-xl font-bold font-sans tabular-nums text-slate-900 dark:text-white">
              {item.value}
            </div>
            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              {item.label}
            </div>
          </div>
        ))}
      </section>

      {/* Modules Grid (Built-in + Auto-created Custom Topics) */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {allModules.map(renderModuleCard)}
      </section>
    </div>
  );
}
