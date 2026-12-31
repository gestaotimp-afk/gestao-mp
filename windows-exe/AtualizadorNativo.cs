using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MeriPoboTIUpdater
{
    internal static class Program
    {
        private const string AppName = "Meri Pobo TI";
        private const string InnoAppIdKey = "{8F6E1C2D-9C44-4B8F-A7F1-4D88A91B1022}_is1";
        private const string NativeUninstallKey = "MeriPoboTI";
        private const string RunRegPath = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string RunRegName = "MeriPoboTI_Alerta";

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--silent", StringComparison.OrdinalIgnoreCase))
                    {
                        silent = true;
                        break;
                    }
                }
            }

            if (silent)
            {
                string dir = DetectExistingInstallDir();
                if (!string.IsNullOrEmpty(dir))
                {
                    PerformInPlaceUpdate(dir, true, false, null);
                    return;
                }
            }

            Application.Run(new UpdaterForm());
        }

        internal static string GetAppDataDir()
        {
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrEmpty(localApp))
            {
                localApp = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            }
            return Path.Combine(localApp, "MeriPoboTI");
        }

        private static string CleanRegPath(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            string s = raw.Trim().Trim('"');
            if (s.EndsWith("\\", StringComparison.Ordinal))
            {
                s = s.TrimEnd('\\');
            }
            return s;
        }

        private static string TryReadInstallLocationFromKey(RegistryKey root, string subKey)
        {
            try
            {
                using (RegistryKey key = root.OpenSubKey(subKey, false))
                {
                    if (key == null) return string.Empty;
                    object val = key.GetValue("InstallLocation");
                    string path = CleanRegPath(val != null ? val.ToString() : string.Empty);
                    if (!string.IsNullOrEmpty(path) && Directory.Exists(path))
                    {
                        return path;
                    }
                    object dispIcon = key.GetValue("DisplayIcon");
                    string iconPath = CleanRegPath(dispIcon != null ? dispIcon.ToString() : string.Empty);
                    int commaIdx = iconPath.IndexOf(',');
                    if (commaIdx > 0) iconPath = iconPath.Substring(0, commaIdx).Trim('"');
                    if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
                    {
                        return Path.GetDirectoryName(iconPath);
                    }
                }
            }
            catch { }
            return string.Empty;
        }

        internal static string DetectExistingInstallDir()
        {
            List<string> candidates = new List<string>();

            // 1. Registro do Inno Setup (usuario atual e maquina)
            string[] uninstallKeys = new[]
            {
                "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + InnoAppIdKey,
                "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + InnoAppIdKey,
                "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + NativeUninstallKey,
            };

            for (int i = 0; i < uninstallKeys.Length; i++)
            {
                string hkcu = TryReadInstallLocationFromKey(Registry.CurrentUser, uninstallKeys[i]);
                if (!string.IsNullOrEmpty(hkcu)) candidates.Add(hkcu);
                string hklm = TryReadInstallLocationFromKey(Registry.LocalMachine, uninstallKeys[i]);
                if (!string.IsNullOrEmpty(hklm)) candidates.Add(hklm);
            }

            // 2. Chave Run do alerta flutuante
            try
            {
                using (RegistryKey runKey = Registry.CurrentUser.OpenSubKey(RunRegPath, false))
                {
                    if (runKey != null)
                    {
                        object runVal = runKey.GetValue(RunRegName);
                        if (runVal != null)
                        {
                            string raw = runVal.ToString().Trim();
                            if (raw.StartsWith("\"", StringComparison.Ordinal))
                            {
                                int endQuote = raw.IndexOf('"', 1);
                                if (endQuote > 1)
                                {
                                    string exePath = raw.Substring(1, endQuote - 1);
                                    if (File.Exists(exePath))
                                    {
                                        candidates.Add(Path.GetDirectoryName(exePath));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            catch { }

            // 3. Pastas padrao do Inno Setup e Instalador Nativo
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf64 = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);

            if (!string.IsNullOrEmpty(localApp))
            {
                candidates.Add(Path.Combine(Path.Combine(localApp, "Programs"), AppName));
                candidates.Add(Path.Combine(localApp, AppName));
            }
            if (!string.IsNullOrEmpty(pf86))
            {
                candidates.Add(Path.Combine(pf86, AppName));
            }
            if (!string.IsNullOrEmpty(pf64))
            {
                candidates.Add(Path.Combine(pf64, AppName));
            }

            // Retorna primeiro diretorio que ja contenha MeriPoboTI.exe
            for (int i = 0; i < candidates.Count; i++)
            {
                string dir = candidates[i];
                if (!string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "MeriPoboTI.exe")))
                {
                    return dir;
                }
            }

            // Fallback: primeiro diretorio valido encontrado
            for (int i = 0; i < candidates.Count; i++)
            {
                string dir = candidates[i];
                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                {
                    return dir;
                }
            }

            if (!string.IsNullOrEmpty(localApp))
            {
                return Path.Combine(Path.Combine(localApp, "Programs"), AppName);
            }
            return AppDomain.CurrentDomain.BaseDirectory;
        }

        internal static void StopRunningInstances()
        {
            try
            {
                Process[] procs = Process.GetProcessesByName("MeriPoboTI");
                for (int i = 0; i < procs.Length; i++)
                {
                    try
                    {
                        if (!procs[i].HasExited)
                        {
                            procs[i].Kill();
                            procs[i].WaitForExit(3500);
                        }
                    }
                    catch { }
                    finally
                    {
                        procs[i].Dispose();
                    }
                }
            }
            catch { }
        }

        internal static void ExtractEmbeddedFile(string resourceName, string destinationPath)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(resourceName))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("Recurso embutido nao encontrado: " + resourceName);
                }

                string dir = Path.GetDirectoryName(destinationPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }

                using (FileStream fs = new FileStream(destinationPath, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        fs.Write(buffer, 0, read);
                    }
                }
            }
        }

        internal static void ClearBrowserHttpCacheOnly(string profileDir)
        {
            if (string.IsNullOrEmpty(profileDir) || !Directory.Exists(profileDir)) return;
            string defaultDir = Path.Combine(profileDir, "Default");
            string[] cacheDirs = new string[]
            {
                Path.Combine(defaultDir, "Cache"),
                Path.Combine(defaultDir, "Code Cache"),
                Path.Combine(defaultDir, "GPUCache"),
                Path.Combine(Path.Combine(defaultDir, "Service Worker"), "CacheStorage"),
                Path.Combine(profileDir, "ShaderCache"),
                Path.Combine(profileDir, "GrShaderCache"),
            };
            for (int i = 0; i < cacheDirs.Length; i++)
            {
                try
                {
                    if (Directory.Exists(cacheDirs[i]))
                    {
                        Directory.Delete(cacheDirs[i], true);
                    }
                }
                catch { }
            }
        }

        internal static void ExtractMpk1Package(string resourceName, string targetDir)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(resourceName))
            {
                if (stream == null) return;

                if (Directory.Exists(targetDir))
                {
                    try
                    {
                        Directory.Delete(targetDir, true);
                    }
                    catch { }
                }
                if (!Directory.Exists(targetDir))
                {
                    Directory.CreateDirectory(targetDir);
                }

                using (BinaryReader br = new BinaryReader(stream, Encoding.UTF8))
                {
                    byte[] magic = br.ReadBytes(4);
                    if (magic.Length != 4 || magic[0] != (byte)'M' || magic[1] != (byte)'P' || magic[2] != (byte)'K' || magic[3] != (byte)'1')
                    {
                        throw new InvalidDataException("Formato app_payload.pak invalido.");
                    }
                    int fileCount = br.ReadInt32();

                    string fullTargetRoot = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";
                    for (int i = 0; i < fileCount; i++)
                    {
                        ushort pathLen = br.ReadUInt16();
                        byte[] pathBytes = br.ReadBytes(pathLen);
                        string relPath = Encoding.UTF8.GetString(pathBytes).Replace('/', '\\').TrimStart('\\');
                        int dataLen = br.ReadInt32();
                        byte[] data = br.ReadBytes(dataLen);

                        if (string.IsNullOrEmpty(relPath) || relPath.IndexOf("..", StringComparison.Ordinal) >= 0)
                        {
                            continue;
                        }

                        string outPath = Path.GetFullPath(Path.Combine(targetDir, relPath));
                        if (!outPath.StartsWith(fullTargetRoot, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        string outDir = Path.GetDirectoryName(outPath);
                        if (!string.IsNullOrEmpty(outDir) && !Directory.Exists(outDir))
                        {
                            Directory.CreateDirectory(outDir);
                        }
                        File.WriteAllBytes(outPath, data);
                    }
                }
            }
        }

        internal static void PerformInPlaceUpdate(
            string installDir,
            bool restartAlert,
            bool openPanel,
            Action<int, string> onProgress
        )
        {
            if (onProgress != null) onProgress(15, "Fechando instancias em execucao...");
            StopRunningInstances();
            Thread.Sleep(350);

            if (!Directory.Exists(installDir))
            {
                Directory.CreateDirectory(installDir);
            }

            if (onProgress != null) onProgress(45, "Atualizando executavel e icones...");
            string exeTarget = Path.Combine(installDir, "MeriPoboTI.exe");
            string icoTarget = Path.Combine(installDir, "icone.ico");
            string logoTarget = Path.Combine(installDir, "logo.png");
            string urlTarget = Path.Combine(installDir, "url_sistema.txt");

            ExtractEmbeddedFile("MeriPoboTI.exe", exeTarget);
            ExtractEmbeddedFile("icone.ico", icoTarget);
            ExtractEmbeddedFile("logo.png", logoTarget);
            ExtractEmbeddedFile("url_sistema.txt", urlTarget);

            if (onProgress != null) onProgress(70, "Atualizando interface web embutida...");
            string installWebDir = Path.Combine(installDir, "web");
            try
            {
                string installStamp = Path.Combine(installWebDir, ".pak_stamp");
                if (File.Exists(installStamp)) File.Delete(installStamp);
            }
            catch { }
            ExtractMpk1Package("app_payload.pak", installWebDir);

            string appDataDir = GetAppDataDir();
            try
            {
                if (!Directory.Exists(appDataDir)) Directory.CreateDirectory(appDataDir);
                File.Copy(urlTarget, Path.Combine(appDataDir, "url_sistema.txt"), true);
                string appDataWebDir = Path.Combine(appDataDir, "web");
                string appDataStamp = Path.Combine(appDataWebDir, ".pak_stamp");
                if (File.Exists(appDataStamp)) File.Delete(appDataStamp);
                ExtractMpk1Package("app_payload.pak", appDataWebDir);
            }
            catch { }

            if (onProgress != null) onProgress(84, "Limpando cache antigo (preservando login)...");
            ClearBrowserHttpCacheOnly(Path.Combine(appDataDir, "Profile"));

            // Remove entrada antiga de inicializacao automatica do icone flutuante
            try
            {
                using (RegistryKey runKey = Registry.CurrentUser.OpenSubKey(RunRegPath, true))
                {
                    if (runKey != null) runKey.DeleteValue(RunRegName, false);
                }
            }
            catch { }

            if (onProgress != null) onProgress(92, "Finalizando atualizacao do Meri Pobo TI...");
            if (openPanel && File.Exists(exeTarget))
            {
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exeTarget,
                        WorkingDirectory = installDir,
                        UseShellExecute = false,
                    });
                }
                catch { }
            }

            if (onProgress != null) onProgress(100, "Atualizacao concluida!");
        }

        private sealed class UpdaterForm : Form
        {
            private readonly TextBox _txtDir;
            private readonly CheckBox _chkOpenPanel;
            private readonly ProgressBar _progress;
            private readonly Label _lblStatus;
            private readonly Button _btnUpdate;
            private readonly Button _btnBrowse;
            private readonly Button _btnClose;

            public UpdaterForm()
            {
                Text = "Atualizador Rapido — Meri Pobo TI";
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                MinimizeBox = false;
                StartPosition = FormStartPosition.CenterScreen;
                ClientSize = new Size(520, 340);
                BackColor = Color.FromArgb(9, 14, 26);
                ForeColor = Color.White;
                Font = new Font("Segoe UI", 9.5f);

                try
                {
                    Assembly asm = Assembly.GetExecutingAssembly();
                    using (Stream icoStream = asm.GetManifestResourceStream("icone.ico"))
                    {
                        if (icoStream != null)
                        {
                            Icon = new Icon(icoStream);
                        }
                    }
                }
                catch { }

                Panel header = new Panel();
                header.Location = new Point(0, 0);
                header.Size = new Size(520, 82);
                header.BackColor = Color.FromArgb(17, 24, 39);
                Controls.Add(header);

                PictureBox logoBox = new PictureBox();
                logoBox.Location = new Point(20, 15);
                logoBox.Size = new Size(52, 52);
                logoBox.SizeMode = PictureBoxSizeMode.Zoom;
                try
                {
                    Assembly asm = Assembly.GetExecutingAssembly();
                    using (Stream logoStream = asm.GetManifestResourceStream("logo.png"))
                    {
                        if (logoStream != null)
                        {
                            logoBox.Image = Image.FromStream(logoStream);
                        }
                    }
                }
                catch { }
                header.Controls.Add(logoBox);

                Label lblTitle = new Label();
                lblTitle.Text = "Atualizador Rapido — Meri Pobo TI";
                lblTitle.Font = new Font("Segoe UI", 13f, FontStyle.Bold);
                lblTitle.ForeColor = Color.White;
                lblTitle.Location = new Point(84, 16);
                lblTitle.Size = new Size(416, 26);
                header.Controls.Add(lblTitle);

                Label lblSub = new Label();
                lblSub.Text = "Sem desinstalar nem perder login — Pacote: __BUILD_LABEL__";
                lblSub.Font = new Font("Segoe UI", 9f);
                lblSub.ForeColor = Color.FromArgb(148, 163, 184);
                lblSub.Location = new Point(84, 45);
                lblSub.Size = new Size(416, 20);
                header.Controls.Add(lblSub);

                Label lblDir = new Label();
                lblDir.Text = "Pasta instalada detectada:";
                lblDir.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
                lblDir.ForeColor = Color.FromArgb(203, 213, 225);
                lblDir.Location = new Point(22, 98);
                lblDir.Size = new Size(476, 20);
                Controls.Add(lblDir);

                _txtDir = new TextBox();
                _txtDir.Text = DetectExistingInstallDir();
                _txtDir.Location = new Point(22, 122);
                _txtDir.Size = new Size(392, 25);
                _txtDir.BackColor = Color.FromArgb(17, 24, 39);
                _txtDir.ForeColor = Color.White;
                Controls.Add(_txtDir);

                _btnBrowse = new Button();
                _btnBrowse.Text = "Pasta...";
                _btnBrowse.Location = new Point(422, 121);
                _btnBrowse.Size = new Size(76, 26);
                _btnBrowse.FlatStyle = FlatStyle.Flat;
                _btnBrowse.FlatAppearance.BorderColor = Color.FromArgb(51, 65, 85);
                _btnBrowse.BackColor = Color.FromArgb(30, 41, 59);
                _btnBrowse.ForeColor = Color.White;
                _btnBrowse.Cursor = Cursors.Hand;
                _btnBrowse.Click += delegate
                {
                    using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                    {
                        fbd.Description = "Selecione a pasta onde o Meri Pobo TI esta instalado:";
                        fbd.SelectedPath = _txtDir.Text;
                        if (fbd.ShowDialog() == DialogResult.OK && !string.IsNullOrEmpty(fbd.SelectedPath))
                        {
                            _txtDir.Text = fbd.SelectedPath;
                        }
                    }
                };
                Controls.Add(_btnBrowse);

                Label lblInfo = new Label();
                lblInfo.Text = "Serao atualizados: MeriPoboTI.exe, arquivos web embutidos e icone.\nSeu login, perfil e configuracoes serao preservados.";
                lblInfo.Font = new Font("Segoe UI", 8.5f);
                lblInfo.ForeColor = Color.FromArgb(148, 163, 184);
                lblInfo.Location = new Point(22, 158);
                lblInfo.Size = new Size(476, 36);
                Controls.Add(lblInfo);

                _chkOpenPanel = new CheckBox();
                _chkOpenPanel.Text = "Abrir o painel Meri Pobo TI apos atualizar";
                _chkOpenPanel.Checked = true;
                _chkOpenPanel.ForeColor = Color.FromArgb(226, 232, 240);
                _chkOpenPanel.Location = new Point(22, 202);
                _chkOpenPanel.Size = new Size(476, 24);
                Controls.Add(_chkOpenPanel);

                _progress = new ProgressBar();
                _progress.Location = new Point(22, 236);
                _progress.Size = new Size(476, 16);
                _progress.Minimum = 0;
                _progress.Maximum = 100;
                Controls.Add(_progress);

                _lblStatus = new Label();
                _lblStatus.Text = "Pronto para atualizar o programa instalado.";
                _lblStatus.Font = new Font("Segoe UI", 8.5f);
                _lblStatus.ForeColor = Color.FromArgb(56, 189, 248);
                _lblStatus.Location = new Point(22, 258);
                _lblStatus.Size = new Size(476, 20);
                Controls.Add(_lblStatus);

                _btnClose = new Button();
                _btnClose.Text = "Fechar";
                _btnClose.Location = new Point(242, 290);
                _btnClose.Size = new Size(100, 34);
                _btnClose.FlatStyle = FlatStyle.Flat;
                _btnClose.FlatAppearance.BorderColor = Color.FromArgb(51, 65, 85);
                _btnClose.BackColor = Color.FromArgb(17, 24, 39);
                _btnClose.ForeColor = Color.White;
                _btnClose.Cursor = Cursors.Hand;
                _btnClose.Click += delegate { Close(); };
                Controls.Add(_btnClose);

                _btnUpdate = new Button();
                _btnUpdate.Text = "Atualizar Agora";
                _btnUpdate.Location = new Point(352, 290);
                _btnUpdate.Size = new Size(146, 34);
                _btnUpdate.FlatStyle = FlatStyle.Flat;
                _btnUpdate.FlatAppearance.BorderSize = 0;
                _btnUpdate.BackColor = Color.FromArgb(16, 185, 129);
                _btnUpdate.ForeColor = Color.FromArgb(9, 14, 26);
                _btnUpdate.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
                _btnUpdate.Cursor = Cursors.Hand;
                _btnUpdate.Click += OnUpdateClick;
                Controls.Add(_btnUpdate);
            }

            private void OnUpdateClick(object sender, EventArgs e)
            {
                string targetDir = (_txtDir.Text ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(targetDir))
                {
                    MessageBox.Show("Informe a pasta de instalacao do Meri Pobo TI.", "Atualizador", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                _btnUpdate.Enabled = false;
                _btnBrowse.Enabled = false;
                _btnClose.Enabled = false;
                _txtDir.Enabled = false;
                _chkOpenPanel.Enabled = false;

                try
                {
                    PerformInPlaceUpdate(
                        targetDir,
                        true,
                        _chkOpenPanel.Checked,
                        delegate(int pct, string msg)
                        {
                            _progress.Value = Math.Max(0, Math.Min(100, pct));
                            _lblStatus.Text = msg;
                            Application.DoEvents();
                        }
                    );

                    _lblStatus.ForeColor = Color.FromArgb(52, 211, 153);
                    MessageBox.Show(
                        "Meri Pobo TI atualizado com sucesso!\n\nPasta atualizada:\n" + targetDir + "\n\nA nova versao ja esta pronta para uso.",
                        "Atualizacao Concluida",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    Close();
                }
                catch (Exception ex)
                {
                    _lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
                    _lblStatus.Text = "Falha na atualizacao: " + ex.Message;
                    MessageBox.Show(
                        "Nao foi possivel atualizar na pasta selecionada:\n\n" + ex.Message +
                        "\n\nSe o programa estiver em Arquivos de Programas, clique com o botao direito no Atualizador e escolha 'Executar como administrador'.",
                        "Erro ao Atualizar",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    _btnUpdate.Enabled = true;
                    _btnBrowse.Enabled = true;
                    _btnClose.Enabled = true;
                    _txtDir.Enabled = true;
                    _chkOpenPanel.Enabled = true;
                }
            }
        }
    }
}
