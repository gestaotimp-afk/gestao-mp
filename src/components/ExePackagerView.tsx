import { useEffect, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileArchive,
  FolderArchive,
  Monitor,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { TI_ADMIN_EMAIL } from '../firebase';
import {
  buildWindowsExeZipPackage,
  buildWindowsUpdaterZipPackage,
  DEFAULT_SHARED_APP_URL,
  generateIconBundle,
  normalizeAppUrl,
  triggerBlobDownload,
  type ExeExecutionMode,
  type ExeLaunchMode,
  type IconPresetId,
  type IconStudioSettings,
} from '../utils/windowsExePackager';

const LAUNCH_MODE_OPTIONS: Array<{
  id: ExeLaunchMode;
  title: string;
  description: string;
}> = [
  {
    id: 'panel-and-startup-alert',
    title: 'Painel Completo + Alerta ao Ligar o Windows (Recomendado)',
    description:
      'Instala o MeriPoboTI.exe e registra o alerta flutuante (--alerta) para iniciar sozinho ao ligar o Windows, mesmo sem abrir o painel.',
  },
  {
    id: 'alert-only-tray',
    title: 'Atalho Direto no Alerta Flutuante (--alerta)',
    description:
      'O atalho abre direto a bolinha multi-cor em segundo plano; clique com o botão direito ou no popup para abrir o painel completo.',
  },
  {
    id: 'panel-manual-alert',
    title: 'Inicialização Manual (Alerta opcional no instalador)',
    description:
      'Deixa a inicialização automática com o Windows desmarcada por padrão para escolha manual durante a instalação.',
  },
];

const ICON_PRESETS: Array<{
  id: Exclude<IconPresetId, 'custom'>;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'oficial-transparente',
    label: 'Meri Pobo Oficial',
    subtitle: 'Emblema sem fundo',
  },
  {
    id: 'oficial-dark',
    label: 'Meri Pobo Dark',
    subtitle: 'Fundo #090E1A',
  },
  {
    id: 'oficial-amber',
    label: 'Meri Pobo Âmbar',
    subtitle: 'Moldura dourada TI',
  },
];

export function ExePackagerView() {
  const [executionMode, setExecutionMode] = useState<ExeExecutionMode>('embedded');
  const [appUrl, setAppUrl] = useState(DEFAULT_SHARED_APP_URL);
  const [urlProbeStatus, setUrlProbeStatus] = useState<
    { state: 'idle' | 'checking' | 'ok' | 'not_found' | 'unknown'; detail: string }
  >({ state: 'idle', detail: '' });
  const [launchMode, setLaunchMode] = useState<ExeLaunchMode>('panel-and-startup-alert');
  const [createDesktopShortcut, setCreateDesktopShortcut] = useState(true);

  const [iconSettings, setIconSettings] = useState<IconStudioSettings>({
    preset: 'oficial-transparente',
    borderRadiusPct: 0,
    paddingPct: 2,
    zoomPct: 0,
    customImageUrl: null,
    customFileName: null,
  });

  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadingUpdater, setDownloadingUpdater] = useState(false);
  const [downloadingIco, setDownloadingIco] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Clean up uploaded object URL on unmount or replacement
  useEffect(() => {
    const currentUrl = iconSettings.customImageUrl;
    return () => {
      if (currentUrl && currentUrl.startsWith('blob:')) {
        URL.revokeObjectURL(currentUrl);
      }
    };
  }, [iconSettings.customImageUrl]);

  // Live re-render icon preview whenever settings change
  useEffect(() => {
    let active = true;
    void generateIconBundle(iconSettings)
      .then((bundle) => {
        if (active) {
          setPreviewDataUrl(bundle.previewDataUrl);
        }
      })
      .catch(() => {
        // Keep previous preview silently
      });
    return () => {
      active = false;
    };
  }, [iconSettings]);

  const handleUploadCustomLogo = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusMessage({
        type: 'error',
        text: 'Selecione um arquivo de imagem válido (PNG, JPG ou SVG).',
      });
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setIconSettings((prev) => ({
      ...prev,
      preset: 'custom',
      customImageUrl: objectUrl,
      customFileName: file.name,
    }));
    setStatusMessage(null);
    e.target.value = '';
  };

  const handleDownloadIco = async () => {
    setDownloadingIco(true);
    setStatusMessage(null);
    try {
      const bundle = await generateIconBundle(iconSettings);
      const blob = new Blob([bundle.icoBytes.slice()], {
        type: 'image/x-icon',
      });
      triggerBlobDownload(blob, 'icone.ico');
      setStatusMessage({
        type: 'success',
        text: 'Arquivo icone.ico multi-camada (16px a 256px) gerado e baixado.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível gerar o arquivo icone.ico.',
      });
    } finally {
      setDownloadingIco(false);
    }
  };

  const handleDownloadZip = async () => {
    setDownloadingZip(true);
    setStatusMessage(null);
    try {
      const result = await buildWindowsExeZipPackage({
        executionMode,
        appUrl: normalizeAppUrl(appUrl),
        launchMode,
        createDesktopShortcut,
        iconSettings,
      });
      triggerBlobDownload(result.blob, result.filename);
      setStatusMessage({
        type: 'success',
        text: `Pacote ${result.filename} baixado com ${result.embeddedFileCount} arquivos do sistema embutidos! Extraia o ZIP no Windows e execute compilar_instalador.bat para gerar bin\\MeriPoboTI.exe, output\\Instalador_MeriPoboTI.exe e output\\Atualizador_MeriPoboTI.exe.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível montar o pacote ZIP do instalador.',
      });
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadUpdaterZip = async () => {
    setDownloadingUpdater(true);
    setStatusMessage(null);
    try {
      const result = await buildWindowsUpdaterZipPackage({
        executionMode,
        appUrl: normalizeAppUrl(appUrl),
        iconSettings,
      });
      triggerBlobDownload(result.blob, result.filename);
      setStatusMessage({
        type: 'success',
        text: `Atualizador ${result.filename} baixado (${result.embeddedFileCount} arquivos atualizados)! Extraia e dê 2 cliques em atualizar_agora.bat — ele gera e abre o Atualizador_MeriPoboTI.exe direto no programa instalado, sem desinstalar nem perder seu login.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível montar o pacote do atualizador.',
      });
    } finally {
      setDownloadingUpdater(false);
    }
  };

  const normalizedUrl = normalizeAppUrl(appUrl);

  const checkUrlAvailability = async (targetUrl: string) => {
    const clean = normalizeAppUrl(targetUrl);
    setUrlProbeStatus({ state: 'checking', detail: 'Verificando resposta da URL...' });
    try {
      const resp = await fetch(`${clean}/version.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (resp.ok) {
        setUrlProbeStatus({
          state: 'ok',
          detail: 'URL online (200 OK) — pronta para abrir no .EXE.',
        });
        return;
      }
      if (resp.status === 404) {
        setUrlProbeStatus({
          state: 'not_found',
          detail:
            'Erro 404 nesta URL (app não publicado). Volte para "App 100% Embutido no .EXE" para não depender de link externo.',
        });
      } else {
        setUrlProbeStatus({
          state: 'unknown',
          detail: `Resposta HTTP ${resp.status}. Verifique se a URL publicada está acessível.`,
        });
      }
    } catch {
      setUrlProbeStatus({
        state: 'unknown',
        detail:
          'Não foi possível validar do navegador atual. Recomendamos usar "App 100% Embutido no .EXE" para garantir abertura direta sem login do Google.',
      });
    }
  };

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Top Banner Card */}
      <section className="bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            <FolderArchive className="w-6 h-6" />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Gerador de Executável Windows (.EXE) — 100% Embutido
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Empacota o painel completo dentro do <strong className="text-slate-900 dark:text-slate-200">MeriPoboTI.exe</strong> e do <strong className="text-slate-900 dark:text-slate-200">Instalador_MeriPoboTI.exe</strong> (roda em <code className="text-emerald-700 dark:text-emerald-300">localhost:47832</code> direto no login <strong className="text-slate-900 dark:text-slate-200">{TI_ADMIN_EMAIL}</strong>, sem pedir conta do Google AI Studio e sem erro 404, conectado em tempo real com o Firebase e o APK).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={downloadingUpdater || downloadingZip}
            onClick={() => void handleDownloadUpdaterZip()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${downloadingUpdater ? 'animate-spin' : ''}`} />
            <span>
              {downloadingUpdater ? 'Gerando Atualizador...' : 'Baixar Atualizador (.EXE)'}
            </span>
          </button>

          <button
            type="button"
            disabled={downloadingZip || downloadingUpdater}
            onClick={() => void handleDownloadZip()}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileArchive className="w-4 h-4" />
            <span>
              {downloadingZip ? 'Empacotando .ZIP...' : 'Baixar Instalador Completo (.ZIP)'}
            </span>
          </button>
        </div>
      </section>

      {statusMessage && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium flex items-start gap-2.5 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-300 text-rose-800 dark:bg-rose-950/60 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Standalone single-EXE sharing summary */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#F9FAFC] border border-emerald-300/70 dark:bg-[#111827] dark:border-emerald-700/50 rounded-xl p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            <FileArchive className="w-4 h-4" />
          </div>
          <div className="space-y-1 text-xs leading-relaxed">
            <div className="font-bold text-slate-900 dark:text-white">
              Instalador Único: <code className="text-emerald-700 dark:text-emerald-300">Instalador_MeriPoboTI.exe</code>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Ao rodar <strong className="text-slate-800 dark:text-slate-200">compilar_instalador.bat</strong>, a pasta <strong className="text-slate-800 dark:text-slate-200">PRONTO_PARA_ENVIAR</strong> abre sozinha contendo apenas os arquivos únicos. <strong className="text-slate-800 dark:text-slate-200">Envie somente esse .EXE</strong> (sem pasta extra) — ele já leva todo o sistema, logo e ícone embutidos.
            </p>
          </div>
        </div>

        <div className="bg-[#F9FAFC] border border-sky-300/70 dark:bg-[#111827] dark:border-sky-700/50 rounded-xl p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-500/10 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
            <RefreshCw className="w-4 h-4" />
          </div>
          <div className="space-y-1 text-xs leading-relaxed">
            <div className="font-bold text-slate-900 dark:text-white">
              Atualizador Único: <code className="text-sky-700 dark:text-sky-300">Atualizador_MeriPoboTI.exe</code>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Também é gerado como <strong className="text-slate-800 dark:text-slate-200">1 único arquivo</strong> dentro de <strong className="text-slate-800 dark:text-slate-200">PRONTO_PARA_ENVIAR</strong>. Envie só ele para quem já tem o programa instalado — atualiza tudo e limpa o cache antigo sem perder login.
            </p>
          </div>
        </div>
      </section>

      {/* 2-Column Workspace */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: Executable Configuration */}
        <div className="lg:col-span-6 bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                1. Configuração do Executável Windows
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Escolha como o aplicativo e a bolinha flutuante de chamados serão instalados nos computadores da TI.
              </p>
            </div>

            <div className="space-y-2.5">
              {LAUNCH_MODE_OPTIONS.map((opt) => {
                const selected = launchMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLaunchMode(opt.id)}
                    className={`w-full text-left rounded-xl p-4 border transition-colors cursor-pointer space-y-1 ${
                      selected
                        ? 'bg-emerald-50 border-emerald-500 text-slate-900 dark:bg-emerald-500/10 dark:border-emerald-500/70 dark:text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <p
                      className={`text-sm font-bold ${
                        selected ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {opt.title}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2.5 pt-1">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Modo de Execução do Programa
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setExecutionMode('embedded');
                    setUrlProbeStatus({ state: 'idle', detail: '' });
                  }}
                  className={`text-left rounded-xl p-3.5 border transition-colors cursor-pointer space-y-1 ${
                    executionMode === 'embedded'
                      ? 'bg-emerald-50 border-emerald-500 text-slate-900 dark:bg-emerald-500/10 dark:border-emerald-500/70 dark:text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <p
                    className={`text-xs font-bold ${
                      executionMode === 'embedded' ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    App 100% Embutido no .EXE (Recomendado)
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Abre em <code className="text-emerald-700 dark:text-emerald-300">localhost:47832</code> direto no painel da TI — sem conta do Google AI Studio e sem 404.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setExecutionMode('online')}
                  className={`text-left rounded-xl p-3.5 border transition-colors cursor-pointer space-y-1 ${
                    executionMode === 'online'
                      ? 'bg-amber-50 border-amber-500 text-slate-900 dark:bg-amber-500/10 dark:border-amber-500/70 dark:text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:text-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <p
                    className={`text-xs font-bold ${
                      executionMode === 'online' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    Usar URL Externa Publicada (Opcional)
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Carrega de um endereço HTTPS próprio em vez do servidor embutido no executável.
                  </p>
                </button>
              </div>

              {executionMode === 'embedded' ? (
                <div className="bg-emerald-50/70 border border-emerald-300 dark:bg-[#090E1A] dark:border-emerald-500/30 rounded-xl px-3.5 py-2.5 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  Os 3 computadores da TI entram apenas com <strong className="text-slate-950 dark:text-white">{TI_ADMIN_EMAIL}</strong> e senha, recebendo chamados e atualizações do Firebase/APK em tempo real sem depender de servidor do AI Studio.
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="exe-app-url"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      URL Publicada Externa
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setAppUrl(DEFAULT_SHARED_APP_URL);
                        void checkUrlAvailability(DEFAULT_SHARED_APP_URL);
                      }}
                      className="text-[11px] font-semibold text-amber-700 hover:text-amber-600 dark:text-amber-300 dark:hover:text-amber-200 cursor-pointer whitespace-nowrap"
                    >
                      Restaurar URL Padrão (ais-pre)
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="exe-app-url"
                      type="url"
                      value={appUrl}
                      onChange={(e) => {
                        setAppUrl(e.target.value);
                        setUrlProbeStatus({ state: 'idle', detail: '' });
                      }}
                      placeholder={DEFAULT_SHARED_APP_URL}
                      className="flex-1 min-w-0 px-3.5 py-2.5 text-xs font-mono bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 dark:bg-[#090E1A] dark:border-slate-700 dark:text-white dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => void checkUrlAvailability(appUrl)}
                      className="px-3 py-2.5 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#090E1A] dark:hover:bg-slate-800 dark:border-slate-700 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Testar URL
                    </button>
                  </div>
                  {urlProbeStatus.detail && (
                    <p
                      className={`text-[11px] leading-relaxed ${
                        urlProbeStatus.state === 'ok'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : urlProbeStatus.state === 'not_found'
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-amber-700 dark:text-amber-300/90'
                      }`}
                    >
                      {urlProbeStatus.detail}
                    </p>
                  )}
                </div>
              )}
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={createDesktopShortcut}
                onChange={(e) => setCreateDesktopShortcut(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
              />
              <span>Criar atalho na Área de Trabalho durante a instalação</span>
            </label>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              Arquivos gerados ao rodar compilar_instalador.bat no Windows:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-xl p-3 space-y-0.5">
                <p className="font-bold text-emerald-700 dark:text-emerald-300 font-mono">
                  bin\MeriPoboTI.exe
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Executável portátil completo com ping local e envio direto (sem precisar instalar).
                </p>
              </div>
              <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-xl p-3 space-y-0.5">
                <p className="font-bold text-amber-700 dark:text-amber-300 font-mono">
                  output\Instalador_MeriPoboTI.exe
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Instalador único pronto para instalar ou enviar para outro computador.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Custom .ICO Icon Studio */}
        <div className="lg:col-span-6 bg-[#F9FAFC] border border-slate-200 shadow-xs dark:shadow-none dark:bg-[#111827] dark:border-slate-800 rounded-2xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  2. Estúdio de Ícone Personalizado (.ICO)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Escolha um visual ou envie sua logo para converter em .ICO multi-camada real.
                </p>
              </div>

              <button
                type="button"
                disabled={downloadingIco}
                onClick={() => void handleDownloadIco()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-200 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300" />
                <span>{downloadingIco ? 'Gerando...' : 'Baixar icone.ico'}</span>
              </button>
            </div>

            {/* Presets + Upload */}
            <div className="grid grid-cols-2 gap-2.5">
              {ICON_PRESETS.map((preset) => {
                const selected = iconSettings.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setIconSettings((prev) => ({ ...prev, preset: preset.id }))
                    }
                    className={`text-left rounded-xl p-3 border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-emerald-50 border-emerald-500 dark:bg-emerald-500/10 dark:border-emerald-500/70'
                        : 'bg-white border-slate-200 hover:border-slate-300 dark:bg-[#090E1A] dark:border-slate-800 dark:hover:border-slate-700'
                    }`}
                  >
                    <p
                      className={`text-xs font-bold ${
                        selected ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {preset.label}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">{preset.subtitle}</p>
                  </button>
                );
              })}

              <label
                className={`text-left rounded-xl p-3 border transition-colors cursor-pointer flex items-center gap-2.5 ${
                  iconSettings.preset === 'custom'
                    ? 'bg-emerald-50 border-emerald-500 dark:bg-emerald-500/10 dark:border-emerald-500/70'
                    : 'bg-white border-dashed border-slate-300 hover:border-amber-500 dark:bg-[#090E1A] dark:border-slate-700 dark:hover:border-amber-400/60'
                }`}
              >
                <Upload className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    Enviar Logo
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                    {iconSettings.customFileName || 'PNG, JPG ou SVG'}
                  </p>
                </div>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleUploadCustomLogo}
                  className="hidden"
                />
              </label>
            </div>

            {/* Sliders */}
            <div className="space-y-3.5 pt-1">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300 font-medium">Arredondamento</span>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300 font-bold">
                    {iconSettings.borderRadiusPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={1}
                  value={iconSettings.borderRadiusPct}
                  onChange={(e) =>
                    setIconSettings((prev) => ({
                      ...prev,
                      borderRadiusPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300 font-medium">Margem Interna</span>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300 font-bold">
                    {iconSettings.paddingPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={1}
                  value={iconSettings.paddingPct}
                  onChange={(e) =>
                    setIconSettings((prev) => ({
                      ...prev,
                      paddingPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-700 dark:text-slate-300 font-medium">Zoom do Ícone</span>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300 font-bold">
                    {iconSettings.zoomPct > 0
                      ? `+${iconSettings.zoomPct}%`
                      : `${iconSettings.zoomPct}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-20}
                  max={30}
                  step={1}
                  value={iconSettings.zoomPct}
                  onChange={(e) =>
                    setIconSettings((prev) => ({
                      ...prev,
                      zoomPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-emerald-500 cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Windows 10 / 11 Desktop Shortcut Preview */}
          <div className="bg-white border border-slate-200 dark:bg-[#090E1A] dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                <Monitor className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Prévia do Atalho na Área de Trabalho</span>
              </span>
              <span className="font-mono">Windows 10 / 11</span>
            </div>

            <div className="flex items-center gap-4">
              <div className="flex flex-col items-center gap-1.5 p-2.5 rounded-lg bg-[#EEF2F6] border border-slate-200 dark:bg-[#111827] dark:border-slate-800 shrink-0 w-24">
                <div className="w-12 h-12 flex items-center justify-center">
                  {previewDataUrl ? (
                    <img
                      src={previewDataUrl}
                      alt="Prévia do ícone MeriPoboTI.exe"
                      className="w-12 h-12 object-contain"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
                  )}
                </div>
                <span className="text-[11px] font-semibold text-slate-900 dark:text-white text-center leading-tight">
                  Meri Pobo TI
                </span>
              </div>

              <div className="min-w-0 space-y-1 text-xs">
                <p className="text-slate-700 dark:text-slate-300 truncate">
                  Executável: <strong className="text-slate-900 dark:text-white font-mono">MeriPoboTI.exe</strong>
                </p>
                <p className="text-slate-700 dark:text-slate-300 truncate">
                  Conta Sincronizada:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-300 font-mono">{TI_ADMIN_EMAIL}</strong>
                </p>
                <p className="text-slate-600 dark:text-slate-400 truncate">
                  Alerta Windows:{' '}
                  <span className="text-amber-700 dark:text-amber-300 font-semibold">
                    {launchMode === 'panel-manual-alert'
                      ? 'Manual'
                      : 'Automático ao ligar (--alerta)'}
                  </span>
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300/90 font-mono truncate">
                  {executionMode === 'embedded'
                    ? 'App Embutido: 100% local (sem Google Login)'
                    : normalizedUrl}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
