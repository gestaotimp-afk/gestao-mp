import { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileArchive,
  Lock,
  Upload,
  X,
} from 'lucide-react';
import { UpdateLogEntry, UpdateManifest } from '../types';
import { buildSampleUpdateZip } from '../utils/windowsExeKit';
import { triggerFileDownload } from '../utils/networkEngine';

const UPDATE_MENU_PASSWORD = '1022';

interface ZipUpdateModalProps {
  open: boolean;
  currentVersion: string;
  updateLogs: UpdateLogEntry[];
  onClose: () => void;
  onApplyUpdate: (manifest: UpdateManifest, fileName: string) => void;
  onNotify: (msg: string) => void;
}

interface ParsedPackage {
  fileName: string;
  sizeBytes: number;
  manifest: UpdateManifest;
  fileList: string[];
}

export function ZipUpdateModal({
  open,
  currentVersion,
  updateLogs,
  onClose,
  onApplyUpdate,
  onNotify,
}: ZipUpdateModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pkg, setPkg] = useState<ParsedPackage | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setUnlocked(false);
      setPassword('');
      setPasswordError(null);
      setError(null);
      setPkg(null);
      window.setTimeout(() => passwordInputRef.current?.focus(), 40);
    }
  }, [open]);

  if (!open) return null;

  const handleUnlock = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (password.trim() === UPDATE_MENU_PASSWORD) {
      setUnlocked(true);
      setPasswordError(null);
    } else {
      setPasswordError('Senha incorreta. Tente novamente.');
      setPassword('');
      passwordInputRef.current?.focus();
    }
  };

  const inspectZipFile = async (file: File) => {
    setError(null);
    setPkg(null);
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('Selecione um arquivo válido no formato .zip.');
      return;
    }

    setLoading(true);
    try {
      const zip = await JSZip.loadAsync(file);
      const entries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);
      const findEntry = (name: string) =>
        entries.find((e) => e.replace(/\\/g, '/').split('/').pop()?.toLowerCase() === name);

      const stripBom = (text: string) => text.replace(/^\uFEFF/, '').trim();
      const manifestEntry = findEntry('manifest.json');
      const versionEntry = findEntry('version.json');
      const ouiEntry = findEntry('oui_database.json');
      const hasCodeOrExe = entries.some((e) => /\.(exe|py|json)$/i.test(e));

      let parsed: UpdateManifest | null = null;
      if (manifestEntry) {
        const rawText = stripBom(await zip.files[manifestEntry].async('string'));
        parsed = JSON.parse(rawText) as UpdateManifest;
      } else if (versionEntry) {
        const vData = JSON.parse(stripBom(await zip.files[versionEntry].async('string'))) as {
          appName?: string;
          version?: string;
          releaseDate?: string;
        };
        parsed = {
          appName: vData.appName || 'MScanner IP',
          version: vData.version || '2.1.0',
          releaseDate: vData.releaseDate || new Date().toISOString().slice(0, 10),
          channel: 'stable',
          changelog: [`Pacote lido via version.json (${entries.length} arquivos)`],
          files: entries,
        };
      } else if (hasCodeOrExe) {
        const matchVer = file.name.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
        parsed = {
          appName: 'MScanner IP',
          version: matchVer ? matchVer[1] : `${currentVersion}+`,
          releaseDate: new Date().toISOString().slice(0, 10),
          channel: 'stable',
          changelog: [`Pacote direto contendo: ${entries.slice(0, 4).join(', ')}`],
          files: entries,
        };
      }

      if (!parsed || !parsed.version) {
        setError('Nenhum arquivo de atualização reconhecido (.exe, .py, manifest.json ou version.json).');
        return;
      }

      // Also merge oui_database.json directly if manifest didn't provide extraOui
      if (!parsed.extraOui && ouiEntry) {
        try {
          const ouiRaw = JSON.parse(stripBom(await zip.files[ouiEntry].async('string'))) as Record<string, string>;
          if (ouiRaw && typeof ouiRaw === 'object') {
            parsed.extraOui = ouiRaw;
          }
        } catch {
          // ignore malformed optional OUI json
        }
      }

      setPkg({
        fileName: file.name,
        sizeBytes: file.size,
        manifest: parsed,
        fileList: entries,
      });
    } catch {
      setError('Não foi possível ler este arquivo .zip. Verifique se o pacote não está corrompido.');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadSample = async () => {
    const blob = await buildSampleUpdateZip();
    triggerFileDownload(blob, 'MScannerIP_Patch_OUI_v2.5.6.zip');
    onNotify('Patch de exemplo OUI v2.5.6 baixado. Selecione-o acima para testar.');
  };

  const handleApply = () => {
    if (!pkg) return;
    onApplyUpdate(pkg.manifest, pkg.fileName);
    setPkg(null);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Atualizador via arquivo ZIP"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-lg border border-slate-700/80 bg-[#0d1424] overflow-hidden animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img
              src="/src/assets/images/mscanner_icon_bright_1798475475887.jpg"
              alt="MScanner IP"
              width={22}
              height={22}
              referrerPolicy="no-referrer"
              className="w-5.5 h-5.5 rounded object-cover shrink-0"
            />
            <h2 className="text-sm font-semibold text-slate-100">
              Atualizar MScanner IP via arquivo ZIP
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar atualizador"
            className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!unlocked ? (
          <form onSubmit={handleUnlock} className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-md bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4 text-sky-400" aria-hidden="true" />
              </div>
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-slate-100">
                  Acesso restrito
                </h3>
                <p className="text-xs text-slate-400">
                  Digite a senha para acessar o menu de atualização do sistema.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="update-password-input" className="block text-xs font-medium text-slate-300">
                Senha de atualização
              </label>
              <input
                ref={passwordInputRef}
                id="update-password-input"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (passwordError) setPasswordError(null);
                }}
                placeholder="Digite a senha"
                autoComplete="off"
                className="w-full h-9 rounded-md bg-[#0b1120] border border-slate-700/90 px-3 text-sm font-mono tracking-widest text-slate-100 placeholder:text-slate-500 placeholder:tracking-normal focus:outline-none focus:border-sky-500"
              />
              {passwordError && (
                <p className="text-xs text-rose-400 flex items-center gap-1.5 pt-0.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {passwordError}
                </p>
              )}
            </div>

            <div className="pt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white border border-slate-700 hover:border-slate-500 rounded-md transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-md transition-colors cursor-pointer"
              >
                Entrar
              </button>
            </div>
          </form>
        ) : (
        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <span>
              Versão instalada: <strong className="font-mono text-slate-100">v{currentVersion}</strong>
            </span>
            <button
              type="button"
              onClick={handleDownloadSample}
              className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300 font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Baixar patch OUI de exemplo (v2.5.6)
            </button>
          </div>

          {/* Drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) inspectZipFile(file);
            }}
            onClick={() => inputRef.current?.click()}
            className={`rounded-lg border border-dashed p-6 text-center transition-colors cursor-pointer ${
              dragging
                ? 'border-sky-400 bg-sky-500/10'
                : 'border-slate-700 bg-[#0b1120] hover:border-slate-500'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".zip"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) inspectZipFile(file);
                e.target.value = '';
              }}
            />
            <Upload className="w-6 h-6 mx-auto text-slate-400 mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-200">
              {loading ? 'Analisando pacote ZIP...' : 'Clique para escolher o arquivo .zip de atualização'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Ou arraste o pacote para cá. Aceita manifest.json, version.json, oui_database.json, .py ou .exe.
            </p>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {pkg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileArchive className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-100 truncate">
                      {pkg.manifest.appName || 'MScanner IP'} v{pkg.manifest.version}
                    </p>
                    <p className="text-xs text-slate-400 font-mono truncate">
                      {pkg.fileName} · {(pkg.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-400 shrink-0">Validado</span>
              </div>

              {pkg.manifest.changelog && pkg.manifest.changelog.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-300">Novidades incluídas:</p>
                  <ul className="space-y-1 text-xs text-slate-400 list-disc pl-4">
                    {pkg.manifest.changelog.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="text-xs text-slate-400">
                Arquivos no pacote ({pkg.fileList.length}):{' '}
                <span className="font-mono text-slate-300">{pkg.fileList.join(', ')}</span>
              </div>

              {pkg.manifest.extraOui && Object.keys(pkg.manifest.extraOui).length > 0 && (
                <div className="text-xs text-emerald-300">
                  +{Object.keys(pkg.manifest.extraOui).length} novos prefixos MAC/fabricantes serão integrados ao banco OUI.
                </div>
              )}

              <div className="pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPkg(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white rounded-md cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleApply}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 rounded-md transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Aplicar atualização v{pkg.manifest.version}
                </button>
              </div>
            </div>
          )}

          {/* Update history */}
          {updateLogs.length > 0 && (
            <div className="pt-2 border-t border-slate-800 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-300">Atualizações aplicadas</h3>
              <div className="space-y-2">
                {updateLogs.map((log, idx) => (
                  <div
                    key={`${log.version}-${idx}`}
                    className="flex items-start justify-between gap-3 text-xs py-2 border-b border-slate-800/60 last:border-b-0"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-medium text-slate-200">
                        v{log.version}{' '}
                        <span className="font-normal text-slate-500">· {log.fileName}</span>
                      </p>
                      {log.addedVendors > 0 && (
                        <p className="text-emerald-400">
                          +{log.addedVendors} fabricantes OUI adicionados
                        </p>
                      )}
                    </div>
                    <span className="text-slate-500 font-mono shrink-0">{log.appliedAt}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            No aplicativo desktop <strong className="text-slate-400">MScanner IP.exe</strong>, este mesmo botão faz backup automático em <code className="font-mono text-slate-400">./backups</code>, substitui os arquivos com validação de segurança e reinicia o executável automaticamente.
          </p>
        </div>
        )}
      </div>
    </div>
  );
}
