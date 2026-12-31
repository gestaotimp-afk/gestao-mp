using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MeriPoboTIInstaller
{
    internal static class Program
    {
        private const string AppName = "Meri Pobo TI";
        private const string AppVersion = "1.1.0";
        private const string AppPublisher = "Sistema Criado por James";
        private const string UninstallRegPath = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MeriPoboTI";
        private const string RunRegPath = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string RunRegName = "MeriPoboTI_Alerta";

        // Configuracoes preenchidas automaticamente pelo Gerador .EXE do painel web
        private const bool DefaultDesktopShortcut = true;
        private const bool DefaultStartupAlert = true;
        private const bool DesktopShortcutAlertOnly = false;

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool uninstallMode = false;
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--uninstall", StringComparison.OrdinalIgnoreCase))
                    {
                        uninstallMode = true;
                        break;
                    }
                }
            }

            if (uninstallMode)
            {
                RunUninstall();
                return;
            }

            Application.Run(new InstallerForm());
        }

        internal static string GetInstallDir()
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrEmpty(localAppData))
            {
                localAppData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            }
            return Path.Combine(localAppData, AppName);
        }

        internal static string GetDesktopShortcutPath()
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            return Path.Combine(desktop, "Meri Pobo TI.lnk");
        }

        internal static string GetStartMenuFolder()
        {
            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            return Path.Combine(programs, AppName);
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
                            procs[i].WaitForExit(3000);
                        }
                    }
                    catch
                    {
                        // Ignora erro ao encerrar processo
                    }
                    finally
                    {
                        procs[i].Dispose();
                    }
                }
            }
            catch
            {
                // Ignora erro de listagem de processos
            }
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

        internal static void ExtractMpk1Package(string resourceName, string targetDir)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(resourceName))
            {
                if (stream == null) return;
                using (BinaryReader br = new BinaryReader(stream, Encoding.UTF8))
                {
                    byte[] magic = br.ReadBytes(4);
                    if (magic.Length != 4 || magic[0] != (byte)'M' || magic[1] != (byte)'P' || magic[2] != (byte)'K' || magic[3] != (byte)'1')
                    {
                        throw new InvalidDataException("Formato app_payload.pak invalido.");
                    }
                    int fileCount = br.ReadInt32();
                    if (!Directory.Exists(targetDir))
                    {
                        Directory.CreateDirectory(targetDir);
                    }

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

        internal static void CreateShortcut(string shortcutPath, string targetPath, string arguments, string workingDir, string iconPath, string description)
        {
            string parentDir = Path.GetDirectoryName(shortcutPath);
            if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
            {
                Directory.CreateDirectory(parentDir);
            }

            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null)
            {
                throw new InvalidOperationException("WScript.Shell indisponivel neste Windows.");
            }

            object shell = null;
            object shortcut = null;
            try
            {
                shell = Activator.CreateInstance(shellType);
                shortcut = shellType.InvokeMember(
                    "CreateShortcut",
                    BindingFlags.InvokeMethod,
                    null,
                    shell,
                    new object[] { shortcutPath }
                );

                Type shortcutType = shortcut.GetType();
                shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                shortcutType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { arguments ?? "" });
                shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
                if (!string.IsNullOrEmpty(iconPath) && File.Exists(iconPath))
                {
                    shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                }
                shortcutType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description ?? AppName });
                shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            finally
            {
                if (shortcut != null && System.Runtime.InteropServices.Marshal.IsComObject(shortcut))
                {
                    System.Runtime.InteropServices.Marshal.ReleaseComObject(shortcut);
                }
                if (shell != null && System.Runtime.InteropServices.Marshal.IsComObject(shell))
                {
                    System.Runtime.InteropServices.Marshal.ReleaseComObject(shell);
                }
            }
        }

        internal static void RunUninstall()
        {
            DialogResult confirm = MessageBox.Show(
                "Deseja realmente remover o " + AppName + " deste computador?",
                "Desinstalar " + AppName,
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm != DialogResult.Yes) return;

            StopRunningInstances();
            Thread.Sleep(350);

            try
            {
                using (RegistryKey runKey = Registry.CurrentUser.OpenSubKey(RunRegPath, true))
                {
                    if (runKey != null)
                    {
                        runKey.DeleteValue(RunRegName, false);
                        runKey.DeleteValue("MeriPoboTI", false);
                    }
                }
            }
            catch { }

            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(UninstallRegPath, false);
            }
            catch { }

            try
            {
                string desk = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string lnk1 = Path.Combine(desk, "Meri Pobo TI.lnk");
                string lnk2 = Path.Combine(desk, "Meri Pobo TI (Alerta Flutuante).lnk");
                if (File.Exists(lnk1)) File.Delete(lnk1);
                if (File.Exists(lnk2)) File.Delete(lnk2);
            }
            catch { }

            try
            {
                string startFolder = GetStartMenuFolder();
                if (Directory.Exists(startFolder)) Directory.Delete(startFolder, true);
            }
            catch { }

            string installDir = GetInstallDir();
            try
            {
                string cmdArgs = "/c timeout /t 1 /nobreak >nul & rmdir /s /q \"" + installDir + "\"";
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmdArgs);
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }

            MessageBox.Show(
                AppName + " foi removido com sucesso.",
                AppName,
                MessageBoxButtons.OK,
                MessageBoxIcon.Information
            );
        }

        private sealed class InstallerForm : Form
        {
            private readonly CheckBox _chkDesktop;
            private readonly CheckBox _chkStartup;
            private readonly CheckBox _chkLaunchNow;
            private readonly Label _lblStatus;
            private readonly ProgressBar _progress;
            private readonly Button _btnInstall;
            private readonly Button _btnCancel;

            public InstallerForm()
            {
                Text = "Instalador — " + AppName + " " + AppVersion;
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                MinimizeBox = true;
                StartPosition = FormStartPosition.CenterScreen;
                ClientSize = new Size(520, 385);
                BackColor = Color.FromArgb(9, 14, 26);
                ForeColor = Color.FromArgb(241, 245, 249);
                Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

                try
                {
                    using (Stream iconStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("icone.ico"))
                    {
                        if (iconStream != null)
                        {
                            Icon = new Icon(iconStream);
                        }
                    }
                }
                catch { }

                Panel header = new Panel();
                header.Bounds = new Rectangle(0, 0, 520, 92);
                header.BackColor = Color.FromArgb(13, 20, 36);
                Controls.Add(header);

                PictureBox picLogo = new PictureBox();
                picLogo.Bounds = new Rectangle(24, 18, 56, 56);
                picLogo.SizeMode = PictureBoxSizeMode.Zoom;
                try
                {
                    using (Stream logoStream = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png"))
                    {
                        if (logoStream != null)
                        {
                            picLogo.Image = Image.FromStream(logoStream);
                        }
                    }
                }
                catch { }
                header.Controls.Add(picLogo);

                Label lblTitle = new Label();
                lblTitle.Bounds = new Rectangle(94, 18, 400, 28);
                lblTitle.Text = "Meri Pobo TI — Instalador Windows";
                lblTitle.Font = new Font("Segoe UI", 13.5f, FontStyle.Bold);
                lblTitle.ForeColor = Color.White;
                header.Controls.Add(lblTitle);

                Label lblSubtitle = new Label();
                lblSubtitle.Bounds = new Rectangle(94, 48, 405, 32);
                lblSubtitle.Text = "Painel Administrativo de TI com Envio Direto e Ping Local\r\n" + AppPublisher;
                lblSubtitle.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
                lblSubtitle.ForeColor = Color.FromArgb(148, 163, 184);
                header.Controls.Add(lblSubtitle);

                Panel divider = new Panel();
                divider.Bounds = new Rectangle(0, 92, 520, 1);
                divider.BackColor = Color.FromArgb(30, 41, 59);
                Controls.Add(divider);

                Label lblDestTitle = new Label();
                lblDestTitle.Bounds = new Rectangle(24, 110, 470, 18);
                lblDestTitle.Text = "Pasta de instalação no Windows:";
                lblDestTitle.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
                lblDestTitle.ForeColor = Color.FromArgb(251, 191, 36);
                Controls.Add(lblDestTitle);

                Label lblDestPath = new Label();
                lblDestPath.Bounds = new Rectangle(24, 130, 472, 26);
                lblDestPath.Text = GetInstallDir();
                lblDestPath.BackColor = Color.FromArgb(17, 24, 39);
                lblDestPath.ForeColor = Color.FromArgb(203, 213, 225);
                lblDestPath.TextAlign = ContentAlignment.MiddleLeft;
                lblDestPath.Padding = new Padding(8, 0, 8, 0);
                Controls.Add(lblDestPath);

                _chkDesktop = new CheckBox();
                _chkDesktop.Bounds = new Rectangle(24, 174, 470, 24);
                _chkDesktop.Text = "Criar atalho na Área de Trabalho";
                _chkDesktop.Checked = DefaultDesktopShortcut;
                _chkDesktop.ForeColor = Color.FromArgb(226, 232, 240);
                Controls.Add(_chkDesktop);

                _chkStartup = new CheckBox();
                _chkStartup.Bounds = new Rectangle(24, 204, 470, 24);
                _chkStartup.Text = "Iniciar o Meri Pobo TI automaticamente ao ligar o Windows";
                _chkStartup.Checked = false;
                _chkStartup.ForeColor = Color.FromArgb(226, 232, 240);
                Controls.Add(_chkStartup);

                _chkLaunchNow = new CheckBox();
                _chkLaunchNow.Bounds = new Rectangle(24, 234, 470, 24);
                _chkLaunchNow.Text = "Abrir o Meri Pobo TI ao concluir a instalação";
                _chkLaunchNow.Checked = true;
                _chkLaunchNow.ForeColor = Color.FromArgb(56, 189, 248);
                Controls.Add(_chkLaunchNow);

                _progress = new ProgressBar();
                _progress.Bounds = new Rectangle(24, 274, 472, 16);
                _progress.Minimum = 0;
                _progress.Maximum = 100;
                _progress.Value = 0;
                Controls.Add(_progress);

                _lblStatus = new Label();
                _lblStatus.Bounds = new Rectangle(24, 296, 472, 22);
                _lblStatus.Text = "Pronto para instalar com seu ícone e URL sincronizados.";
                _lblStatus.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
                _lblStatus.ForeColor = Color.FromArgb(148, 163, 184);
                Controls.Add(_lblStatus);

                _btnInstall = new Button();
                _btnInstall.Bounds = new Rectangle(312, 332, 184, 34);
                _btnInstall.Text = "Instalar Agora";
                _btnInstall.FlatStyle = FlatStyle.Flat;
                _btnInstall.FlatAppearance.BorderSize = 0;
                _btnInstall.BackColor = Color.FromArgb(16, 185, 129);
                _btnInstall.ForeColor = Color.FromArgb(9, 14, 26);
                _btnInstall.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
                _btnInstall.Cursor = Cursors.Hand;
                _btnInstall.Click += OnInstallClick;
                Controls.Add(_btnInstall);

                _btnCancel = new Button();
                _btnCancel.Bounds = new Rectangle(200, 332, 102, 34);
                _btnCancel.Text = "Cancelar";
                _btnCancel.FlatStyle = FlatStyle.Flat;
                _btnCancel.FlatAppearance.BorderColor = Color.FromArgb(51, 65, 85);
                _btnCancel.FlatAppearance.BorderSize = 1;
                _btnCancel.BackColor = Color.FromArgb(22, 32, 50);
                _btnCancel.ForeColor = Color.FromArgb(226, 232, 240);
                _btnCancel.Cursor = Cursors.Hand;
                _btnCancel.Click += delegate { Close(); };
                Controls.Add(_btnCancel);
            }

            private void OnInstallClick(object sender, EventArgs e)
            {
                _btnInstall.Enabled = false;
                _btnCancel.Enabled = false;
                _chkDesktop.Enabled = false;
                _chkStartup.Enabled = false;
                _chkLaunchNow.Enabled = false;

                try
                {
                    string installDir = GetInstallDir();
                    _lblStatus.Text = "Fechando instâncias anteriores...";
                    _progress.Value = 15;
                    Application.DoEvents();

                    StopRunningInstances();
                    Thread.Sleep(300);

                    if (!Directory.Exists(installDir))
                    {
                        Directory.CreateDirectory(installDir);
                    }

                    _lblStatus.Text = "Instalando executável e recursos visuais...";
                    _progress.Value = 45;
                    Application.DoEvents();

                    string exeTarget = Path.Combine(installDir, "MeriPoboTI.exe");
                    string icoTarget = Path.Combine(installDir, "icone.ico");
                    string logoTarget = Path.Combine(installDir, "logo.png");
                    string urlTarget = Path.Combine(installDir, "url_sistema.txt");
                    string uninstTarget = Path.Combine(installDir, "Desinstalar.exe");

                    ExtractEmbeddedFile("MeriPoboTI.exe", exeTarget);
                    ExtractEmbeddedFile("icone.ico", icoTarget);
                    ExtractEmbeddedFile("logo.png", logoTarget);
                    ExtractEmbeddedFile("url_sistema.txt", urlTarget);
                    ExtractMpk1Package("app_payload.pak", Path.Combine(installDir, "web"));

                    // Atualiza configuração de URL em AppData para evitar link antigo
                    try
                    {
                        string appDataDir = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                            "MeriPoboTI"
                        );
                        if (!Directory.Exists(appDataDir)) Directory.CreateDirectory(appDataDir);
                        File.Copy(urlTarget, Path.Combine(appDataDir, "url_sistema.txt"), true);
                    }
                    catch { }

                    string currentExe = Assembly.GetExecutingAssembly().Location;
                    if (!string.IsNullOrEmpty(currentExe) && File.Exists(currentExe) &&
                        !string.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(uninstTarget), StringComparison.OrdinalIgnoreCase))
                    {
                        File.Copy(currentExe, uninstTarget, true);
                    }

                    _lblStatus.Text = "Criando atalhos e configurando inicialização...";
                    _progress.Value = 75;
                    Application.DoEvents();

                    string startDir = GetStartMenuFolder();
                    CreateShortcut(
                        Path.Combine(startDir, "Meri Pobo TI.lnk"),
                        exeTarget,
                        "",
                        installDir,
                        icoTarget,
                        "Painel Administrativo de TI — Meri Pobo"
                    );

                    // Remove atalhos antigos do alerta flutuante, se existirem
                    try
                    {
                        string oldStartLnk = Path.Combine(startDir, "Alerta Flutuante Meri Pobo TI.lnk");
                        if (File.Exists(oldStartLnk)) File.Delete(oldStartLnk);
                        string oldDeskLnk = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                            "Meri Pobo TI (Alerta Flutuante).lnk"
                        );
                        if (File.Exists(oldDeskLnk)) File.Delete(oldDeskLnk);
                    }
                    catch { }

                    if (_chkDesktop.Checked)
                    {
                        CreateShortcut(
                            GetDesktopShortcutPath(),
                            exeTarget,
                            "",
                            installDir,
                            icoTarget,
                            "Meri Pobo TI"
                        );
                    }

                    using (RegistryKey runKey = Registry.CurrentUser.CreateSubKey(RunRegPath))
                    {
                        if (runKey != null)
                        {
                            // Remove entrada antiga do icone flutuante
                            runKey.DeleteValue(RunRegName, false);
                            if (_chkStartup.Checked)
                            {
                                runKey.SetValue("MeriPoboTI", "\"" + exeTarget + "\"", RegistryValueKind.String);
                            }
                            else
                            {
                                runKey.DeleteValue("MeriPoboTI", false);
                            }
                        }
                    }

                    using (RegistryKey uninstKey = Registry.CurrentUser.CreateSubKey(UninstallRegPath))
                    {
                        if (uninstKey != null)
                        {
                            uninstKey.SetValue("DisplayName", AppName, RegistryValueKind.String);
                            uninstKey.SetValue("DisplayVersion", AppVersion, RegistryValueKind.String);
                            uninstKey.SetValue("Publisher", AppPublisher, RegistryValueKind.String);
                            uninstKey.SetValue("DisplayIcon", icoTarget, RegistryValueKind.String);
                            uninstKey.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                            uninstKey.SetValue("UninstallString", "\"" + uninstTarget + "\" --uninstall", RegistryValueKind.String);
                            uninstKey.SetValue("NoModify", 1, RegistryValueKind.DWord);
                            uninstKey.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                        }
                    }

                    _progress.Value = 100;
                    _lblStatus.Text = "Instalação concluída com sucesso!";
                    Application.DoEvents();

                    if (_chkLaunchNow.Checked)
                    {
                        ProcessStartInfo panelPsi = new ProcessStartInfo(exeTarget, "");
                        panelPsi.WorkingDirectory = installDir;
                        panelPsi.UseShellExecute = true;
                        Process.Start(panelPsi);
                    }

                    MessageBox.Show(
                        "Meri Pobo TI instalado com sucesso em:\r\n" + installDir,
                        "Instalação Concluída",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    Close();
                }
                catch (Exception ex)
                {
                    _lblStatus.Text = "Falha na instalação.";
                    _btnInstall.Enabled = true;
                    _btnCancel.Enabled = true;
                    _chkDesktop.Enabled = true;
                    _chkStartup.Enabled = true;
                    _chkLaunchNow.Enabled = true;
                    MessageBox.Show(
                        "Erro durante a instalação:\r\n" + ex.Message,
                        "Erro de Instalação",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
            }
        }
    }
}
