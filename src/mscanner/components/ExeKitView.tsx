import { useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderArchive, Terminal } from 'lucide-react';
import { buildSampleUpdateZip, buildWindowsExeKitZip, getKitFiles } from '../utils/windowsExeKit';
import { copyTextToClipboard, triggerFileDownload } from '../utils/networkEngine';

interface ExeKitViewProps {
  currentVersion: string;
  onNotify: (msg: string) => void;
}

export function ExeKitView({ currentVersion, onNotify }: ExeKitViewProps) {
  const files = getKitFiles(currentVersion);
  const [selectedPath, setSelectedPath] = useState(files[0].path);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const activeFile = files.find((f) => f.path === selectedPath) || files[0];

  const handleDownloadKit = async () => {
    setDownloading(true);
    try {
      const blob = await buildWindowsExeKitZip(currentVersion);
      triggerFileDownload(blob, `MScannerIP_Windows_v${currentVersion}.zip`);
      onNotify(`Kit MScannerIP_Windows_v${currentVersion}.zip baixado com sucesso!`);
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadSamplePatch = async () => {
    const blob = await buildSampleUpdateZip();
    triggerFileDownload(blob, 'MScannerIP_Patch_OUI_v2.5.6.zip');
    onNotify('Patch de exemplo de fabricantes OUI (v2.5.6) baixado.');
  };

  const handleCopyCode = async () => {
    await copyTextToClipboard(activeFile.content);
    setCopied(true);
    onNotify(`Conteúdo de ${activeFile.label} copiado.`);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top summary & download CTA */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-800/80">
          <div className="flex items-start gap-4 max-w-2xl">
            <img
              src="/src/assets/images/mscanner_icon_bright_1798475475887.jpg"
              alt="Ícone oficial do MScanner IP"
              width={56}
              height={56}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-700/60"
            />
            <div className="space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-50">
                Gerar executável Windows (MScanner IP.exe)
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed">
                O navegador não tem permissão para disparar pings ICMP ou ler a tabela ARP da sua rede local.
                Baixe o pacote completo abaixo com o código Python atualizado, ícone oficial (<span className="font-mono text-slate-300">mscanner_icon.png</span> → <span className="font-mono text-slate-300">.ico</span>), banco OUI offline e script automático para compilar o seu{' '}
                <span className="font-mono text-slate-200">MScanner IP.exe</span> no Windows 10/11.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleDownloadSamplePatch}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderArchive className="w-4 h-4 text-slate-400" aria-hidden="true" />
              Baixar Patch OUI (Exemplo)
            </button>
            <button
              type="button"
              onClick={handleDownloadKit}
              disabled={downloading}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {downloading ? 'Gerando pacote...' : `Baixar Kit .EXE (v${currentVersion})`}
            </button>
          </div>
        </div>

        {/* 3 steps */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pb-6 border-b border-slate-800/80 text-sm">
          <div className="space-y-1">
            <p className="text-xs font-medium text-emerald-400">Passo 1</p>
            <h2 className="font-semibold text-slate-100">Extraia o pacote</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Descompacte <span className="font-mono text-slate-300">MScannerIP_Windows_v{currentVersion}.zip</span> em uma pasta no computador (ex: <span className="font-mono text-slate-300">C:\MScannerIP</span>).
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium text-emerald-400">Passo 2</p>
            <h2 className="font-semibold text-slate-100">Execute build_exe.bat</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Com Python 3.10+ instalado, dê duplo clique em <span className="font-mono text-slate-300">build_exe.bat</span>. Ele embute tudo em um único <span className="font-mono text-slate-300">MScanner IP.exe</span> e gera o instalador <span className="font-mono text-slate-300">MScannerIP_Setup_v{currentVersion}.exe</span> (com Inno Setup 6 automático via winget).
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium text-emerald-400">Passo 3</p>
            <h2 className="font-semibold text-slate-100">Compartilhe apenas o instalador</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Envie somente <span className="font-mono text-slate-300">dist_installer\MScannerIP_Setup_v{currentVersion}.exe</span>. Ele instala tudo em um único arquivo, aparece em <strong className="text-slate-200">Aplicativos Instalados</strong> no Windows, cria atalhos e inclui desinstalador oficial.
            </p>
          </div>
        </div>

        {/* File inspector */}
        <div className="rounded-lg border border-slate-800 bg-[#0d1424] overflow-hidden grid grid-cols-1 lg:grid-cols-[260px_1fr] min-h-[460px]">
          <div className="border-b lg:border-b-0 lg:border-r border-slate-800 p-3 space-y-1">
            <div className="px-2.5 py-1.5 text-xs font-semibold text-slate-400">
              Arquivos do pacote
            </div>
            {files.map((file) => {
              const isSelected = file.path === activeFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-xs font-mono transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-600/20 text-sky-200'
                      : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{file.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col min-w-0">
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-mono font-semibold text-slate-100">
                    {activeFile.label}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">{activeFile.description}</p>
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                Copiar arquivo
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-4 bg-[#070b14] text-xs font-mono leading-relaxed text-slate-300 max-h-[500px]">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
