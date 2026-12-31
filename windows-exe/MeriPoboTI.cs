using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Net.Mail;
using System.Net.Security;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace MeriPoboTI
{
    internal static class Program
    {
        private const string EmbeddedModeToken = "EMBUTIDO";
        private const int BaseLocalPort = 47832;
        private const string DefaultAppUrl = "EMBUTIDO";
        private const string DefaultAdminEmail = "gestaotimp@gmail.com";
        private const string FirebaseApiKey = "AIzaSyC9RcAEOnose_EFn_ZHdxR5PkpGnEd8h-Y";
        private const string RunRegistrySubkey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string RunRegistryValueName = "MeriPoboTI_Alerta";

        [STAThread]
        private static void Main(string[] args)
        {
            ConfigureTls();
            RemoveLegacyStartupAlertKey();

            // Chamadas antigas com "--alerta" (atalhos ou atualizadores anteriores)
            // agora abrem diretamente o painel principal em vez de encerrar em silencio.
            try
            {
                LaunchMainPanel();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Nao foi possivel iniciar o Meri Pobo TI:\n\n" + ex.Message,
                    "Meri Pobo TI",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        internal static void ConfigureTls()
        {
            try
            {
                // SecurityProtocolType.Tls12 = 3072 (compatível com compilação no .NET 4.0)
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls;
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls;
                }
                catch
                {
                    // Ignora caso já esteja configurado pelo sistema
                }
            }
            try
            {
                // .NET Framework limita a 2 conexoes por IP por padrao; isso travava loadfile.cgi com cameras abertas
                ServicePointManager.DefaultConnectionLimit = 64;
                ServicePointManager.Expect100Continue = false;
            }
            catch
            {
                // Ignora
            }
        }

        internal static string GetAppDataDir()
        {
            string dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MeriPoboTI"
            );
            try
            {
                Directory.CreateDirectory(dir);
            }
            catch
            {
                // Ignora erro de criação
            }
            return dir;
        }

        internal static void RemoveLegacyStartupAlertKey()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunRegistrySubkey, true))
                {
                    if (key != null)
                    {
                        key.DeleteValue(RunRegistryValueName, false);
                    }
                }
            }
            catch
            {
                // Ignora caso bloqueado por politica
            }
        }

        private static EmbeddedWebServer _localServer;

        internal static void LaunchMainPanel()
        {
            string configured = ReadConfiguredUrl();
            bool useEmbedded = string.IsNullOrEmpty(configured) ||
                string.Equals(configured, EmbeddedModeToken, StringComparison.OrdinalIgnoreCase);

            string appUrl;
            bool waitBrowserIfOwnServer = false;

            if (useEmbedded)
            {
                int activePort = WaitForRunningLocalServerPort(0);
                if (activePort <= 0)
                {
                    activePort = EnsureEmbeddedWebServerRunning();
                    waitBrowserIfOwnServer = true;
                }
                if (activePort <= 0)
                {
                    MessageBox.Show(
                        "Nao foi possivel iniciar o servidor local do Meri Pobo TI.\n" +
                        "Verifique se a pasta 'web' ou 'app_payload.pak' acompanha o programa.",
                        "Meri Pobo TI",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }
                string buildTag = Assembly.GetExecutingAssembly().ManifestModule.ModuleVersionId.ToString("N").Substring(0, 8);
                appUrl = "http://localhost:" + activePort + "/?desktop=1&v=" + buildTag;
            }
            else
            {
                appUrl = ResolveReachableUrl(configured);
                if (string.IsNullOrEmpty(appUrl)) return;
                if (appUrl.IndexOf("desktop=1", StringComparison.OrdinalIgnoreCase) < 0)
                {
                    appUrl += (appUrl.IndexOf('?') >= 0 ? "&" : "?") + "desktop=1";
                }
            }

            string profileDir = Path.Combine(GetAppDataDir(), "Profile");
            try
            {
                Directory.CreateDirectory(profileDir);
            }
            catch
            {
                // Ignora erro de pasta
            }

            Process launchedProc = null;
            bool usedChromiumAppMode = false;
            string browserPath = FindChromiumAppBrowser();
            if (!string.IsNullOrEmpty(browserPath))
            {
                try
                {
                    launchedProc = Process.Start(new ProcessStartInfo
                    {
                        FileName = browserPath,
                        Arguments = string.Format(
                            "--app=\"{0}\" --user-data-dir=\"{1}\" --no-first-run --no-default-browser-check --start-maximized",
                            appUrl,
                            profileDir
                        ),
                        UseShellExecute = false,
                    });
                    usedChromiumAppMode = (launchedProc != null);
                }
                catch
                {
                    launchedProc = null;
                }
            }

            if (launchedProc == null)
            {
                try
                {
                    launchedProc = Process.Start(new ProcessStartInfo
                    {
                        FileName = appUrl,
                        UseShellExecute = true,
                    });
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "Nao foi possivel abrir o Sistema Meri Pobo TI:\n\n" + ex.Message,
                        "Meri Pobo TI",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }
            }

            if (waitBrowserIfOwnServer && _localServer != null)
            {
                try
                {
                    WaitForEmbeddedServerLifetime(launchedProc, profileDir, usedChromiumAppMode);
                }
                finally
                {
                    StopGo2Rtc();
                }
            }
        }

        private static bool IsChromiumProfileLocked(string profileDir)
        {
            if (string.IsNullOrEmpty(profileDir)) return false;
            try
            {
                string lockPath = Path.Combine(profileDir, "lockfile");
                if (!File.Exists(lockPath)) return false;
                using (FileStream fs = new FileStream(lockPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    return false;
                }
            }
            catch (IOException)
            {
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void WaitForEmbeddedServerLifetime(Process launchedProc, string profileDir, bool usedChromiumAppMode)
        {
            // No Windows 10/11, o Edge/Chrome frequentemente delega a janela para outro processo
            // e encerra o processo inicial em menos de 1 segundo. Mantemos o servidor local ativo
            // enquanto a janela existir (lockfile do perfil), o processo estiver vivo ou houver
            // requisicoes/heartbeat recentes.
            DateTime startUtc = DateTime.UtcNow;
            while (true)
            {
                Thread.Sleep(2000);

                double elapsedSec = (DateTime.UtcNow - startUtc).TotalSeconds;
                if (elapsedSec < 25.0)
                {
                    continue;
                }

                bool procAlive = false;
                if (launchedProc != null)
                {
                    try
                    {
                        procAlive = !launchedProc.HasExited;
                    }
                    catch
                    {
                        procAlive = false;
                    }
                }
                if (procAlive)
                {
                    continue;
                }

                if (usedChromiumAppMode && IsChromiumProfileLocked(profileDir))
                {
                    continue;
                }

                if (_localServer != null && _localServer.GetIdleSeconds() < 90.0)
                {
                    continue;
                }

                break;
            }
        }

        private static int ProbeHttpStatus(string url)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 2000;
                req.AllowAutoRedirect = true;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode;
                }
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    int code = (int)errResp.StatusCode;
                    errResp.Close();
                    return code;
                }
                return 0;
            }
            catch
            {
                return 0;
            }
        }

        private static string ResolveReachableUrl(string configuredUrl)
        {
            int status = ProbeHttpStatus(configuredUrl);
            if (status != 404)
            {
                return configuredUrl;
            }
            return PromptEditUrl(configuredUrl, true);
        }

        internal static string PromptEditUrl(string currentUrl)
        {
            return PromptEditUrl(currentUrl, false);
        }

        internal static string PromptEditUrl(string currentUrl, bool cameFrom404)
        {
            string selectedResult = string.Empty;
            using (Form dlg = new Form())
            {
                dlg.Text = cameFrom404
                    ? "Meri Pobo TI — URL externa indisponivel (404)"
                    : "Modo de Abertura — Meri Pobo TI";
                dlg.FormBorderStyle = FormBorderStyle.FixedDialog;
                dlg.MaximizeBox = false;
                dlg.MinimizeBox = false;
                dlg.TopMost = true;
                dlg.StartPosition = FormStartPosition.CenterScreen;
                dlg.ClientSize = new Size(520, cameFrom404 ? 245 : 200);
                dlg.BackColor = Color.FromArgb(17, 24, 39);
                dlg.ForeColor = Color.White;
                dlg.Font = new Font("Segoe UI", 9f);

                int y = 16;
                Label info = new Label();
                info.Text = cameFrom404
                    ? "A URL externa configurada retornou erro 404.\r\nUse o App Embutido (sem login do Google AI Studio) ou informe uma URL publicada valida:"
                    : "Por padrao o Meri Pobo TI roda 100% embutido no programa (zero login Google).\r\nSe quiser conectar a uma URL publicada externa, cole abaixo ou volte ao modo EMBUTIDO:";
                info.Location = new Point(16, y);
                info.Size = new Size(488, 44);
                info.ForeColor = cameFrom404 ? Color.FromArgb(251, 191, 36) : Color.FromArgb(226, 232, 240);
                dlg.Controls.Add(info);
                y += 52;

                TextBox txt = new TextBox();
                txt.Text = string.Equals(currentUrl, EmbeddedModeToken, StringComparison.OrdinalIgnoreCase)
                    ? string.Empty
                    : currentUrl;
                txt.Location = new Point(16, y);
                txt.Size = new Size(488, 24);
                txt.BackColor = Color.FromArgb(9, 14, 26);
                txt.ForeColor = Color.White;
                dlg.Controls.Add(txt);
                y += 32;

                Label statusLbl = new Label();
                statusLbl.Text = "Modo atual: " + currentUrl;
                statusLbl.Location = new Point(16, y);
                statusLbl.Size = new Size(488, 22);
                statusLbl.ForeColor = Color.FromArgb(148, 163, 184);
                dlg.Controls.Add(statusLbl);
                y += 34;

                Button btnEmbedded = new Button();
                btnEmbedded.Text = "Usar App Embutido (Sem Google)";
                btnEmbedded.Location = new Point(16, y);
                btnEmbedded.Size = new Size(218, 34);
                btnEmbedded.FlatStyle = FlatStyle.Flat;
                btnEmbedded.FlatAppearance.BorderSize = 0;
                btnEmbedded.BackColor = Color.FromArgb(16, 185, 129);
                btnEmbedded.ForeColor = Color.FromArgb(9, 14, 26);
                btnEmbedded.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
                btnEmbedded.Cursor = Cursors.Hand;
                btnEmbedded.Click += delegate
                {
                    SaveConfiguredUrl(EmbeddedModeToken);
                    int port = EnsureEmbeddedWebServerRunning();
                    selectedResult = port > 0 ? ("http://localhost:" + port + "/?desktop=1") : EmbeddedModeToken;
                    dlg.DialogResult = DialogResult.OK;
                    dlg.Close();
                };

                Button btnSave = new Button();
                btnSave.Text = "Salvar URL Externa";
                btnSave.Location = new Point(256, y);
                btnSave.Size = new Size(146, 34);
                btnSave.FlatStyle = FlatStyle.Flat;
                btnSave.FlatAppearance.BorderSize = 0;
                btnSave.BackColor = Color.FromArgb(245, 158, 11);
                btnSave.ForeColor = Color.FromArgb(15, 23, 42);
                btnSave.Font = new Font("Segoe UI", 8.5f, FontStyle.Bold);
                btnSave.Cursor = Cursors.Hand;
                btnSave.Click += delegate
                {
                    string nextUrl = txt.Text.Trim();
                    if (!nextUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                        !nextUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                    {
                        statusLbl.ForeColor = Color.FromArgb(252, 165, 165);
                        statusLbl.Text = "Informe uma URL valida com https:// ou clique em 'Usar App Embutido'.";
                        return;
                    }
                    int code = ProbeHttpStatus(nextUrl);
                    if (code == 404)
                    {
                        statusLbl.ForeColor = Color.FromArgb(252, 165, 165);
                        statusLbl.Text = "Essa URL retornou erro 404! Clique em 'Usar App Embutido (Sem Google)'.";
                        return;
                    }
                    SaveConfiguredUrl(nextUrl);
                    selectedResult = nextUrl;
                    dlg.DialogResult = DialogResult.OK;
                    dlg.Close();
                };

                Button btnCancel = new Button();
                btnCancel.Text = "Fechar";
                btnCancel.DialogResult = DialogResult.Cancel;
                btnCancel.Location = new Point(410, y);
                btnCancel.Size = new Size(94, 34);
                btnCancel.FlatStyle = FlatStyle.Flat;
                btnCancel.BackColor = Color.FromArgb(30, 41, 59);
                btnCancel.ForeColor = Color.White;
                btnCancel.Cursor = Cursors.Hand;

                dlg.Controls.Add(btnEmbedded);
                dlg.Controls.Add(btnSave);
                dlg.Controls.Add(btnCancel);
                dlg.CancelButton = btnCancel;

                if (dlg.ShowDialog() == DialogResult.OK)
                {
                    return selectedResult;
                }
            }
            return string.Empty;
        }

        internal static void SaveConfiguredUrl(string nextUrl)
        {
            string clean = (nextUrl ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(clean)) return;
            try
            {
                File.WriteAllText(Path.Combine(GetAppDataDir(), "url_sistema.txt"), clean + "\r\n", Encoding.UTF8);
            }
            catch { }
            try
            {
                File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "url_sistema.txt"), clean + "\r\n", Encoding.UTF8);
            }
            catch { }
        }

        internal static string EnsureEmbeddedWebFilesReady()
        {
            string appDataWeb = Path.Combine(GetAppDataDir(), "web");
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string localWeb = Path.Combine(baseDir, "web");

            // Se houver payload embutido no .exe (MPK1), extrai para AppData\MeriPoboTI\web quando necessario
            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream pak = asm.GetManifestResourceStream("app_payload.pak"))
                {
                    if (pak != null)
                    {
                        string stampFile = Path.Combine(appDataWeb, ".pak_stamp");
                        string expectedStamp = asm.ManifestModule.ModuleVersionId.ToString() + "_" + pak.Length.ToString();
                        string existingStamp = File.Exists(stampFile) ? File.ReadAllText(stampFile).Trim() : string.Empty;
                        if (!File.Exists(Path.Combine(appDataWeb, "index.html")) || existingStamp != expectedStamp)
                        {
                            if (Directory.Exists(appDataWeb))
                            {
                                try
                                {
                                    Directory.Delete(appDataWeb, true);
                                }
                                catch { }
                            }
                            ExtractMpk1Stream(pak, appDataWeb);
                            File.WriteAllText(stampFile, expectedStamp, Encoding.UTF8);
                        }
                        if (File.Exists(Path.Combine(appDataWeb, "index.html")))
                        {
                            return appDataWeb;
                        }
                    }
                }
            }
            catch
            {
                // Continua verificando pasta web em disco
            }

            if (File.Exists(Path.Combine(localWeb, "index.html")))
            {
                return localWeb;
            }

            try
            {
                DirectoryInfo parent = Directory.GetParent(baseDir.TrimEnd('\\', '/'));
                if (parent != null)
                {
                    string parentWeb = Path.Combine(parent.FullName, "web");
                    if (File.Exists(Path.Combine(parentWeb, "index.html")))
                    {
                        return parentWeb;
                    }
                }
            }
            catch { }

            if (File.Exists(Path.Combine(appDataWeb, "index.html")))
            {
                return appDataWeb;
            }

            return string.Empty;
        }

        private static void ExtractMpk1Stream(Stream stream, string targetDir)
        {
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

        private static int ReadRecordedLocalPort()
        {
            try
            {
                string portFile = Path.Combine(GetAppDataDir(), "local_port.txt");
                if (File.Exists(portFile))
                {
                    int parsed;
                    if (int.TryParse(File.ReadAllText(portFile).Trim(), out parsed) && parsed > 0)
                    {
                        return parsed;
                    }
                }
            }
            catch { }
            return BaseLocalPort;
        }

        private static bool IsLocalPortOpen(int port, int timeoutMs)
        {
            if (port <= 0) return false;
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult ar = client.BeginConnect("127.0.0.1", port, null, null);
                    bool connected = ar.AsyncWaitHandle.WaitOne(timeoutMs, false);
                    if (!connected)
                    {
                        try { client.Close(); } catch { }
                        return false;
                    }
                    client.EndConnect(ar);
                    return client.Connected;
                }
            }
            catch
            {
                return false;
            }
        }

        private static int WaitForRunningLocalServerPort(int maxWaitMs)
        {
            int waited = 0;
            while (waited <= maxWaitMs)
            {
                int candidate = ReadRecordedLocalPort();
                if (IsLocalPortOpen(candidate, 150) &&
                    ProbeHttpStatus("http://127.0.0.1:" + candidate + "/index.html") == 200)
                {
                    return candidate;
                }
                if (candidate != BaseLocalPort &&
                    IsLocalPortOpen(BaseLocalPort, 150) &&
                    ProbeHttpStatus("http://127.0.0.1:" + BaseLocalPort + "/index.html") == 200)
                {
                    return BaseLocalPort;
                }
                if (waited >= maxWaitMs) break;
                Thread.Sleep(200);
                waited += 200;
            }
            return 0;
        }

        internal static int EnsureEmbeddedWebServerRunning()
        {
            if (_localServer != null && _localServer.Port > 0)
            {
                return _localServer.Port;
            }

            int already = WaitForRunningLocalServerPort(0);
            if (already > 0)
            {
                return already;
            }

            string webRoot = EnsureEmbeddedWebFilesReady();
            if (string.IsNullOrEmpty(webRoot))
            {
                return 0;
            }

            for (int port = BaseLocalPort; port <= BaseLocalPort + 12; port++)
            {
                EmbeddedWebServer srv = new EmbeddedWebServer(webRoot, port);
                if (srv.TryStart())
                {
                    _localServer = srv;
                    try
                    {
                        File.WriteAllText(Path.Combine(GetAppDataDir(), "local_port.txt"), port.ToString(), Encoding.UTF8);
                    }
                    catch { }
                    return port;
                }
            }
            return 0;
        }

        private static readonly object _smtpFileLock = new object();
        private static readonly string[] AllowedAdminEmails = new[]
        {
            "gestaotimp@gmail.com",
            "gestaotimp@outlook.com.br",
        };
        private static readonly Regex StrictEmailRegex = new Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$", RegexOptions.Compiled);

        internal static bool IsValidEmailAddress(string email)
        {
            if (string.IsNullOrEmpty(email) || email.Length > 254) return false;
            if (email.IndexOf('\r') >= 0 || email.IndexOf('\n') >= 0) return false;
            return StrictEmailRegex.IsMatch(email);
        }

        internal static bool IsAllowedAdminEmail(string email)
        {
            if (string.IsNullOrEmpty(email)) return false;
            string normalized = email.Trim().ToLowerInvariant();
            for (int i = 0; i < AllowedAdminEmails.Length; i++)
            {
                if (string.Equals(AllowedAdminEmails[i], normalized, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        internal static bool VerifyTiAdminIdToken(string idToken, out string verifiedEmail, out int httpStatus, out string errorMsg)
        {
            verifiedEmail = string.Empty;
            httpStatus = 401;
            errorMsg = "Sessao nao autenticada. Faca login na Administracao de TI.";

            string cleanToken = (idToken ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(cleanToken) || cleanToken.Length > 8192)
            {
                return false;
            }

            try
            {
                ConfigureTls();
                string url = "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + Uri.EscapeDataString(FirebaseApiKey);
                JavaScriptSerializer js = new JavaScriptSerializer();
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["idToken"] = cleanToken;
                byte[] bodyBytes = Encoding.UTF8.GetBytes(js.Serialize(payload));

                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.ContentType = "application/json; charset=utf-8";
                req.Timeout = 10000;
                req.ContentLength = bodyBytes.Length;
                using (Stream reqStream = req.GetRequestStream())
                {
                    reqStream.Write(bodyBytes, 0, bodyBytes.Length);
                }

                string respText;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream respStream = resp.GetResponseStream())
                using (StreamReader sr = new StreamReader(respStream, Encoding.UTF8))
                {
                    respText = sr.ReadToEnd();
                }

                Dictionary<string, object> parsed = js.DeserializeObject(respText) as Dictionary<string, object>;
                if (parsed == null || !parsed.ContainsKey("users"))
                {
                    errorMsg = "Token de sessao invalido ou expirado.";
                    return false;
                }

                object[] users = parsed["users"] as object[];
                if (users == null || users.Length == 0)
                {
                    errorMsg = "Usuario nao encontrado na sessao atual.";
                    return false;
                }

                Dictionary<string, object> userObj = users[0] as Dictionary<string, object>;
                if (userObj == null)
                {
                    errorMsg = "Resposta de autenticacao invalida.";
                    return false;
                }

                string email = userObj.ContainsKey("email") ? (Convert.ToString(userObj["email"]) ?? string.Empty).Trim().ToLowerInvariant() : string.Empty;
                bool emailVerified = false;
                if (userObj.ContainsKey("emailVerified") && userObj["emailVerified"] is bool)
                {
                    emailVerified = (bool)userObj["emailVerified"];
                }

                if (!emailVerified || !IsAllowedAdminEmail(email))
                {
                    httpStatus = 403;
                    errorMsg = "Acesso restrito a conta oficial verificada da Administracao de TI.";
                    return false;
                }

                verifiedEmail = email;
                httpStatus = 200;
                errorMsg = string.Empty;
                return true;
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    int code = (int)errResp.StatusCode;
                    errResp.Close();
                    if (code == 400 || code == 401 || code == 403)
                    {
                        httpStatus = 401;
                        errorMsg = "Sessao expirada ou invalida. Faca login novamente.";
                        return false;
                    }
                }
                httpStatus = 502;
                errorMsg = "Sem conexao para validar a sessao com o servidor de autenticacao.";
                return false;
            }
            catch
            {
                httpStatus = 500;
                errorMsg = "Nao foi possivel validar a sessao atual.";
                return false;
            }
        }

        internal static void LoadLocalSmtpConfig(out bool configured, out string senderEmail, out string appPassword)
        {
            configured = false;
            senderEmail = DefaultAdminEmail;
            appPassword = string.Empty;

            lock (_smtpFileLock)
            {
                try
                {
                    string path = Path.Combine(GetAppDataDir(), "smtp_config.dat");
                    if (!File.Exists(path)) return;

                    byte[] encrypted = File.ReadAllBytes(path);
                    byte[] raw = ProtectedData.Unprotect(encrypted, null, DataProtectionScope.CurrentUser);
                    string text = Encoding.UTF8.GetString(raw);
                    string[] parts = text.Split('\n');
                    if (parts.Length >= 2)
                    {
                        string mail = (parts[0] ?? string.Empty).Trim();
                        string pass = Regex.Replace(parts[1] ?? string.Empty, "\\s+", "").Trim();
                        if (IsValidEmailAddress(mail) && pass.Length >= 8)
                        {
                            senderEmail = mail;
                            appPassword = pass;
                            configured = true;
                        }
                    }
                }
                catch
                {
                    configured = false;
                    senderEmail = DefaultAdminEmail;
                    appPassword = string.Empty;
                }
            }
        }

        internal static void SaveLocalSmtpConfig(string senderEmail, string appPassword)
        {
            string cleanEmail = (senderEmail ?? string.Empty).Trim();
            string cleanPass = Regex.Replace(appPassword ?? string.Empty, "\\s+", "").Trim();

            lock (_smtpFileLock)
            {
                string path = Path.Combine(GetAppDataDir(), "smtp_config.dat");
                string plain = string.Format("{0}\n{1}", cleanEmail, cleanPass);
                byte[] encrypted = ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), null, DataProtectionScope.CurrentUser);
                File.WriteAllBytes(path, encrypted);
            }
        }

        internal static void ClearLocalSmtpConfig()
        {
            lock (_smtpFileLock)
            {
                try
                {
                    string path = Path.Combine(GetAppDataDir(), "smtp_config.dat");
                    if (File.Exists(path))
                    {
                        File.Delete(path);
                    }
                }
                catch
                {
                    // Ignora erro ao remover
                }
            }
        }

        internal static string ReadConfiguredUrl()
        {
            string[] candidates = new[]
            {
                Path.Combine(GetAppDataDir(), "url_sistema.txt"),
                Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "url_sistema.txt"),
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                try
                {
                    if (File.Exists(candidates[i]))
                    {
                        string raw = File.ReadAllText(candidates[i]).Trim();
                        if (string.Equals(raw, EmbeddedModeToken, StringComparison.OrdinalIgnoreCase))
                        {
                            return EmbeddedModeToken;
                        }
                        if (raw.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                            raw.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                        {
                            return raw;
                        }
                    }
                }
                catch
                {
                    // Continua para próximo arquivo
                }
            }
            return DefaultAppUrl;
        }

        private static string FindChromiumAppBrowser()
        {
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf64 = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);

            string[] candidates = new[]
            {
                Path.Combine(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf64, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(localApp, "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(pf64, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(pf86, "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(localApp, "Google", "Chrome", "Application", "chrome.exe"),
            };

            foreach (string candidate in candidates)
            {
                if (!string.IsNullOrEmpty(candidate) && File.Exists(candidate))
                {
                    return candidate;
                }
            }
            return string.Empty;
        }

        private static string GetMVideoPathFile()
        {
            return Path.Combine(GetAppDataDir(), "mvideo_path.txt");
        }

        private static bool IsValidMVideoExePath(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            try
            {
                string trimmed = path.Trim();
                if (!trimmed.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return false;
                return File.Exists(trimmed);
            }
            catch
            {
                return false;
            }
        }

        private static string ResolveSavedOrDefaultMVideoExe()
        {
            try
            {
                string savedFile = GetMVideoPathFile();
                if (File.Exists(savedFile))
                {
                    string savedPath = File.ReadAllText(savedFile, Encoding.UTF8).Trim();
                    if (IsValidMVideoExePath(savedPath))
                    {
                        return Path.GetFullPath(savedPath);
                    }
                }
            }
            catch
            {
                // Ignora erro de leitura
            }

            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf64 = Environment.GetEnvironmentVariable("ProgramW6432") ?? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;

            string[] candidates = new[]
            {
                @"C:\MVideoSecurity\MVideo Security.exe",
                @"C:\MVideoSecurity\MVideoSecurity.exe",
                Path.Combine(localApp, "Programs", "MVideo Security", "MVideo Security.exe"),
                Path.Combine(localApp, "Programs", "mvideo-security", "MVideo Security.exe"),
                Path.Combine(localApp, "Programs", "MVideoSecurity", "MVideoSecurity.exe"),
                Path.Combine(localApp, "MVideoSecurity", "MVideo Security.exe"),
                Path.Combine(localApp, "MVideoSecurity", "MVideoSecurity.exe"),
                Path.Combine(pf64, "MVideo Security", "MVideo Security.exe"),
                Path.Combine(pf64, "MVideoSecurity", "MVideoSecurity.exe"),
                Path.Combine(pf86, "MVideo Security", "MVideo Security.exe"),
                Path.Combine(pf86, "MVideoSecurity", "MVideoSecurity.exe"),
                Path.Combine(baseDir, "mvideo", "MVideo Security.exe"),
                Path.Combine(baseDir, "MVideo Security.exe"),
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                string candidate = candidates[i];
                if (IsValidMVideoExePath(candidate))
                {
                    return Path.GetFullPath(candidate);
                }
            }

            return string.Empty;
        }

        private static string PromptForMVideoExecutable()
        {
            string selectedPath = string.Empty;
            Thread staThread = new Thread(delegate()
            {
                try
                {
                    using (Form owner = new Form())
                    {
                        owner.TopMost = true;
                        owner.StartPosition = FormStartPosition.CenterScreen;
                        owner.Width = 1;
                        owner.Height = 1;
                        owner.ShowInTaskbar = false;
                        owner.FormBorderStyle = FormBorderStyle.None;
                        owner.Opacity = 0;
                        owner.Show();
                        owner.Activate();

                        using (OpenFileDialog dlg = new OpenFileDialog())
                        {
                            dlg.Title = "Selecione o executavel do MVideo Security (.exe)";
                            dlg.Filter = "Executavel MVideo Security (*.exe)|*.exe";
                            dlg.CheckFileExists = true;
                            dlg.Multiselect = false;
                            if (Directory.Exists(@"C:\MVideoSecurity"))
                            {
                                dlg.InitialDirectory = @"C:\MVideoSecurity";
                            }
                            if (dlg.ShowDialog(owner) == DialogResult.OK)
                            {
                                selectedPath = dlg.FileName ?? string.Empty;
                            }
                        }
                    }
                }
                catch
                {
                    selectedPath = string.Empty;
                }
            });
            staThread.SetApartmentState(ApartmentState.STA);
            staThread.Start();
            staThread.Join();
            return selectedPath;
        }

        internal static bool LaunchMVideoSecurity(bool forceChoose, out string statusMessage, out string launchedPath, out bool cancelled)
        {
            statusMessage = string.Empty;
            launchedPath = string.Empty;
            cancelled = false;

            string targetExe = forceChoose ? string.Empty : ResolveSavedOrDefaultMVideoExe();
            if (string.IsNullOrEmpty(targetExe))
            {
                string picked = PromptForMVideoExecutable();
                if (string.IsNullOrEmpty(picked))
                {
                    cancelled = true;
                    statusMessage = "Selecao cancelada. Indique o arquivo MVideo Security.exe para abrir pelo painel.";
                    return false;
                }
                if (!IsValidMVideoExePath(picked))
                {
                    statusMessage = "Arquivo selecionado invalido. Escolha o executavel (.exe) do MVideo Security.";
                    return false;
                }
                targetExe = Path.GetFullPath(picked);
            }

            try
            {
                File.WriteAllText(GetMVideoPathFile(), targetExe, Encoding.UTF8);
            }
            catch
            {
                // Ignora erro ao salvar caminho
            }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = targetExe;
                psi.WorkingDirectory = Path.GetDirectoryName(targetExe);
                psi.UseShellExecute = false;
                Process.Start(psi);

                launchedPath = targetExe;
                statusMessage = "MVideo Security iniciado em janela separada.";
                return true;
            }
            catch (Exception ex)
            {
                statusMessage = "Nao foi possivel abrir o MVideo Security: " + ex.Message;
                return false;
            }
        }

        private const string MVideoDataDir = @"C:\MVideoSecurity\dados";
        private const string MVideoConfigPath = @"C:\MVideoSecurity\dados\config.json";
        private const string MVideoUpdatesDistDir = @"C:\MVideoSecurity\atualizacoes\dist";
        private const int Go2RtcPort = 1984;
        private static readonly object _go2rtcLock = new object();
        private static Process _go2rtcProcess = null;

        private static string ResolveGo2RtcExe(string installedDir)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            List<string> candidates = new List<string>();
            candidates.Add(@"C:\MVideoSecurity\go2rtc\go2rtc.exe");
            candidates.Add(@"C:\MVideoSecurity\go2rtc.exe");
            if (!string.IsNullOrEmpty(installedDir))
            {
                candidates.Add(Path.Combine(installedDir, "resources", "go2rtc", "go2rtc.exe"));
                candidates.Add(Path.Combine(installedDir, "go2rtc", "go2rtc.exe"));
                candidates.Add(Path.Combine(installedDir, "go2rtc.exe"));
            }
            candidates.Add(Path.Combine(baseDir, "go2rtc", "go2rtc.exe"));
            candidates.Add(Path.Combine(baseDir, "go2rtc.exe"));

            for (int i = 0; i < candidates.Count; i++)
            {
                string c = candidates[i];
                if (!string.IsNullOrEmpty(c) && File.Exists(c))
                {
                    return Path.GetFullPath(c);
                }
            }
            return string.Empty;
        }

        private static string ResolveInstalledMVideoDist(string installedDir)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            List<string> candidates = new List<string>();
            candidates.Add(MVideoUpdatesDistDir);
            if (!string.IsNullOrEmpty(installedDir))
            {
                candidates.Add(Path.Combine(installedDir, "resources", "mvideo", "dist"));
                candidates.Add(Path.Combine(installedDir, "mvideo", "dist"));
            }
            candidates.Add(Path.Combine(baseDir, "mvideo", "dist"));

            for (int i = 0; i < candidates.Count; i++)
            {
                string d = candidates[i];
                try
                {
                    if (!string.IsNullOrEmpty(d) && File.Exists(Path.Combine(d, "index.html")))
                    {
                        return Path.GetFullPath(d);
                    }
                }
                catch
                {
                    // Ignora erro de acesso
                }
            }
            return string.Empty;
        }

        private static string ResolveGo2RtcConfigPath(string go2rtcExe)
        {
            List<string> candidates = new List<string>();
            if (!string.IsNullOrEmpty(go2rtcExe))
            {
                string dir = Path.GetDirectoryName(go2rtcExe);
                if (!string.IsNullOrEmpty(dir))
                {
                    candidates.Add(Path.Combine(dir, "go2rtc.yaml"));
                    candidates.Add(Path.Combine(dir, "go2rtc.yml"));
                }
            }
            candidates.Add(Path.Combine(MVideoDataDir, "go2rtc.yaml"));
            candidates.Add(Path.Combine(MVideoDataDir, "go2rtc.yml"));
            candidates.Add(@"C:\MVideoSecurity\go2rtc.yaml");
            candidates.Add(@"C:\MVideoSecurity\go2rtc.yml");

            for (int i = 0; i < candidates.Count; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i]))
                {
                    return Path.GetFullPath(candidates[i]);
                }
            }
            return string.Empty;
        }

        private static bool EnsureGo2RtcYamlAllowsCors(string cfgPath)
        {
            if (string.IsNullOrEmpty(cfgPath) || !File.Exists(cfgPath)) return false;
            try
            {
                string yaml = File.ReadAllText(cfgPath, Encoding.UTF8);
                if (Regex.IsMatch(yaml, @"(?m)^\s*origin\s*:\s*['""]?\*['""]?[ \t]*(?:#[^\r\n]*)?\r?$"))
                {
                    return false;
                }

                string updated;
                if (Regex.IsMatch(yaml, @"(?m)^\s*origin\s*:"))
                {
                    updated = Regex.Replace(yaml, @"(?m)^(\s*)origin\s*:[^\r\n]*", "$1origin: \"*\"");
                }
                else if (Regex.IsMatch(yaml, @"(?m)^api\s*:[ \t]*(?:#[^\r\n]*)?\r?$"))
                {
                    updated = Regex.Replace(yaml, @"(?m)^(api\s*:[ \t]*(?:#[^\r\n]*)?\r?\n)", "$1  origin: \"*\"\r\n");
                }
                else
                {
                    updated = "api:\r\n  listen: \"127.0.0.1:" + Go2RtcPort + "\"\r\n  origin: \"*\"\r\n\r\n" + yaml;
                }

                File.WriteAllText(cfgPath, updated, new UTF8Encoding(false));
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool ProbeGo2RtcWsOriginAllowed()
        {
            try
            {
                using (TcpClient tcp = new TcpClient())
                {
                    IAsyncResult ar = tcp.BeginConnect("127.0.0.1", Go2RtcPort, null, null);
                    if (!ar.AsyncWaitHandle.WaitOne(1200, false))
                    {
                        return true;
                    }
                    tcp.EndConnect(ar);
                    tcp.ReceiveTimeout = 1500;
                    tcp.SendTimeout = 1500;
                    using (NetworkStream ns = tcp.GetStream())
                    {
                        string req =
                            "GET /api/ws?src=__cors_probe__ HTTP/1.1\r\n" +
                            "Host: 127.0.0.1:" + Go2RtcPort + "\r\n" +
                            "Origin: http://localhost:8080\r\n" +
                            "Upgrade: websocket\r\n" +
                            "Connection: Upgrade\r\n" +
                            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
                            "Sec-WebSocket-Version: 13\r\n\r\n";
                        byte[] bytes = Encoding.ASCII.GetBytes(req);
                        ns.Write(bytes, 0, bytes.Length);
                        byte[] buf = new byte[256];
                        int read = ns.Read(buf, 0, buf.Length);
                        if (read <= 0) return true;
                        string head = Encoding.ASCII.GetString(buf, 0, read);
                        int nl = head.IndexOf('\n');
                        string statusLine = nl > 0 ? head.Substring(0, nl) : head;
                        if (statusLine.IndexOf(" 403 ", StringComparison.Ordinal) >= 0)
                        {
                            return false;
                        }
                        return true;
                    }
                }
            }
            catch
            {
                return true;
            }
        }

        private static void TryPatchGo2RtcOriginViaApi()
        {
            try
            {
                byte[] patchBody = Encoding.UTF8.GetBytes("api:\r\n  origin: \"*\"\r\n");
                HttpWebRequest patchReq = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Go2RtcPort + "/api/config");
                patchReq.Method = "PATCH";
                patchReq.ContentType = "text/plain; charset=utf-8";
                patchReq.Timeout = 2500;
                patchReq.ContentLength = patchBody.Length;
                using (Stream rs = patchReq.GetRequestStream())
                {
                    rs.Write(patchBody, 0, patchBody.Length);
                }
                using (HttpWebResponse resp = (HttpWebResponse)patchReq.GetResponse())
                {
                    // Ignora corpo
                }
            }
            catch
            {
                // Ignora se go2rtc nao aceitar PATCH /api/config
            }

            try
            {
                HttpWebRequest restartReq = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Go2RtcPort + "/api/restart");
                restartReq.Method = "POST";
                restartReq.ContentLength = 0;
                restartReq.Timeout = 2000;
                using (HttpWebResponse resp = (HttpWebResponse)restartReq.GetResponse())
                {
                    // Ignora corpo
                }
            }
            catch
            {
                // Ignora erro ao reiniciar via API
            }
        }

        internal static bool IsGo2RtcRunning()
        {
            int status = ProbeHttpStatus("http://127.0.0.1:" + Go2RtcPort + "/api/streams");
            return status >= 200 && status < 500;
        }

        private static int CountMVideoDvrs(string configText)
        {
            if (string.IsNullOrEmpty(configText)) return 0;
            try
            {
                JavaScriptSerializer js = new JavaScriptSerializer();
                js.MaxJsonLength = 16 * 1024 * 1024;
                object parsed = js.DeserializeObject(configText);
                object[] arr = parsed as object[];
                if (arr != null) return arr.Length;
                Dictionary<string, object> dict = parsed as Dictionary<string, object>;
                if (dict != null)
                {
                    string[] keys = new[] { "dvrs", "devices", "nvrs", "recorders", "cameras", "equipamentos", "items", "itens" };
                    for (int i = 0; i < keys.Length; i++)
                    {
                        foreach (KeyValuePair<string, object> kv in dict)
                        {
                            if (string.Equals(kv.Key, keys[i], StringComparison.OrdinalIgnoreCase))
                            {
                                object[] kArr = kv.Value as object[];
                                if (kArr != null) return kArr.Length;
                            }
                        }
                    }
                    int maxLen = 0;
                    foreach (KeyValuePair<string, object> kv in dict)
                    {
                        object[] kArr = kv.Value as object[];
                        if (kArr != null && kArr.Length > maxLen)
                        {
                            maxLen = kArr.Length;
                        }
                    }
                    return maxLen;
                }
            }
            catch
            {
                return 0;
            }
            return 0;
        }

        internal static Dictionary<string, object> GetMVideoStatus()
        {
            string exePath = ResolveSavedOrDefaultMVideoExe();
            string installedDir = !string.IsNullOrEmpty(exePath)
                ? (Path.GetDirectoryName(exePath) ?? string.Empty)
                : (Directory.Exists(@"C:\MVideoSecurity") ? @"C:\MVideoSecurity" : string.Empty);

            string go2rtcPath = ResolveGo2RtcExe(installedDir);
            string installedDistPath = ResolveInstalledMVideoDist(installedDir);
            bool configExists = File.Exists(MVideoConfigPath);
            int dvrCount = 0;
            if (configExists)
            {
                try
                {
                    string rawCfg = File.ReadAllText(MVideoConfigPath, Encoding.UTF8);
                    dvrCount = CountMVideoDvrs(rawCfg);
                }
                catch
                {
                    dvrCount = 0;
                }
            }

            bool ownedRunning = false;
            lock (_go2rtcLock)
            {
                try
                {
                    ownedRunning = (_go2rtcProcess != null && !_go2rtcProcess.HasExited);
                }
                catch
                {
                    ownedRunning = false;
                }
            }

            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["ok"] = true;
            resp["configExists"] = configExists;
            resp["configPath"] = MVideoConfigPath;
            resp["dvrCount"] = dvrCount;
            resp["updatesDistExists"] = Directory.Exists(MVideoUpdatesDistDir);
            resp["updatesDistPath"] = MVideoUpdatesDistDir;
            resp["installedDir"] = installedDir;
            resp["go2rtcFound"] = !string.IsNullOrEmpty(go2rtcPath);
            resp["go2rtcPath"] = go2rtcPath;
            resp["go2rtcRunning"] = IsGo2RtcRunning();
            resp["go2rtcOwned"] = ownedRunning;
            resp["go2rtcPort"] = Go2RtcPort;
            resp["installedDistExists"] = !string.IsNullOrEmpty(installedDistPath);
            resp["installedDistPath"] = installedDistPath;
            return resp;
        }

        internal static bool StartGo2Rtc(out bool alreadyRunning, out string message)
        {
            alreadyRunning = false;
            message = string.Empty;

            if (IsGo2RtcRunning())
            {
                if (ProbeGo2RtcWsOriginAllowed())
                {
                    alreadyRunning = true;
                    message = "Motor go2rtc ja esta em execucao.";
                    return true;
                }

                // Existing go2rtc is blocking cross-origin WebSockets (HTTP 403).
                // Patch its YAML config and restart it cleanly so origin: "*" is enabled.
                string existingExe = ResolveGo2RtcExe(
                    Directory.Exists(@"C:\MVideoSecurity") ? @"C:\MVideoSecurity" : string.Empty);
                string existingCfg = ResolveGo2RtcConfigPath(existingExe);
                if (!string.IsNullOrEmpty(existingCfg))
                {
                    EnsureGo2RtcYamlAllowsCors(existingCfg);
                }
                TryPatchGo2RtcOriginViaApi();
                for (int w = 0; w < 10; w++)
                {
                    Thread.Sleep(250);
                    if (IsGo2RtcRunning() && ProbeGo2RtcWsOriginAllowed())
                    {
                        alreadyRunning = true;
                        message = "Motor go2rtc reiniciado com CORS liberado.";
                        return true;
                    }
                }
                StopGo2Rtc();
                Thread.Sleep(300);
            }

            string exePath = ResolveSavedOrDefaultMVideoExe();
            string installedDir = !string.IsNullOrEmpty(exePath)
                ? (Path.GetDirectoryName(exePath) ?? string.Empty)
                : (Directory.Exists(@"C:\MVideoSecurity") ? @"C:\MVideoSecurity" : string.Empty);
            string go2rtcPath = ResolveGo2RtcExe(installedDir);
            if (string.IsNullOrEmpty(go2rtcPath))
            {
                message = "Arquivo go2rtc.exe nao encontrado. Clique em Localizar instalacao do MVideo Security.";
                return false;
            }

            lock (_go2rtcLock)
            {
                if (_go2rtcProcess != null)
                {
                    try
                    {
                        if (!_go2rtcProcess.HasExited)
                        {
                            alreadyRunning = true;
                            message = "Motor go2rtc ja esta iniciando.";
                            return true;
                        }
                    }
                    catch
                    {
                        // Ignora
                    }
                    _go2rtcProcess = null;
                }

                try
                {
                    string cfgPath = ResolveGo2RtcConfigPath(go2rtcPath);
                    if (!string.IsNullOrEmpty(cfgPath))
                    {
                        EnsureGo2RtcYamlAllowsCors(cfgPath);
                    }
                    else
                    {
                        try
                        {
                            Directory.CreateDirectory(MVideoDataDir);
                            string defaultCfg = Path.Combine(MVideoDataDir, "go2rtc.yaml");
                            string minimalYaml = "api:\r\n  listen: \"127.0.0.1:" + Go2RtcPort + "\"\r\n  origin: \"*\"\r\nstreams: {}\r\n";
                            File.WriteAllText(defaultCfg, minimalYaml, new UTF8Encoding(false));
                            cfgPath = defaultCfg;
                        }
                        catch
                        {
                            string go2Dir = Path.GetDirectoryName(go2rtcPath);
                            if (!string.IsNullOrEmpty(go2Dir))
                            {
                                try
                                {
                                    string altCfg = Path.Combine(go2Dir, "go2rtc.yaml");
                                    string minimalYaml = "api:\r\n  listen: \"127.0.0.1:" + Go2RtcPort + "\"\r\n  origin: \"*\"\r\nstreams: {}\r\n";
                                    File.WriteAllText(altCfg, minimalYaml, new UTF8Encoding(false));
                                    cfgPath = altCfg;
                                }
                                catch { }
                            }
                        }
                    }
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = go2rtcPath;
                    psi.WorkingDirectory = Path.GetDirectoryName(go2rtcPath);
                    if (!string.IsNullOrEmpty(cfgPath))
                    {
                        psi.Arguments = "-config \"" + cfgPath.Replace("\"", string.Empty) + "\"";
                    }
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.WindowStyle = ProcessWindowStyle.Hidden;
                    _go2rtcProcess = Process.Start(psi);
                }
                catch (Exception ex)
                {
                    message = "Nao foi possivel iniciar o go2rtc: " + ex.Message;
                    return false;
                }
            }

            for (int i = 0; i < 20; i++)
            {
                Thread.Sleep(250);
                if (IsGo2RtcRunning())
                {
                    message = "Motor go2rtc iniciado em segundo plano.";
                    return true;
                }
            }

            message = "Motor go2rtc iniciado, aguardando resposta na porta " + Go2RtcPort + ".";
            return true;
        }

        internal static void StopGo2Rtc()
        {
            Process procToStop = null;
            lock (_go2rtcLock)
            {
                procToStop = _go2rtcProcess;
                _go2rtcProcess = null;
            }

            if (procToStop != null)
            {
                try
                {
                    if (!procToStop.HasExited)
                    {
                        procToStop.Kill();
                        procToStop.WaitForExit(1500);
                    }
                }
                catch
                {
                    // Ignora erro ao encerrar go2rtc
                }
                try
                {
                    procToStop.Dispose();
                }
                catch
                {
                    // Ignora
                }
            }
        }

        internal static bool PickMVideoExePath(out string selectedPath, out bool cancelled, out string message)
        {
            selectedPath = string.Empty;
            cancelled = false;
            message = string.Empty;

            string picked = PromptForMVideoExecutable();
            if (string.IsNullOrEmpty(picked))
            {
                cancelled = true;
                message = "Selecao cancelada.";
                return false;
            }
            if (!IsValidMVideoExePath(picked))
            {
                message = "Arquivo invalido. Selecione o executavel (.exe) do MVideo Security.";
                return false;
            }

            selectedPath = Path.GetFullPath(picked);
            try
            {
                File.WriteAllText(GetMVideoPathFile(), selectedPath, Encoding.UTF8);
            }
            catch
            {
                // Ignora erro ao salvar caminho
            }
            message = "Pasta do MVideo Security salva com sucesso.";
            return true;
        }

        internal static bool ProxyGo2RtcGet(string pathAndQuery, out int statusCode, out string contentType, out byte[] body, out string errorMsg)
        {
            statusCode = 502;
            contentType = "application/json; charset=utf-8";
            body = null;
            errorMsg = string.Empty;

            if (string.IsNullOrEmpty(pathAndQuery) || !pathAndQuery.StartsWith("/api/"))
            {
                statusCode = 400;
                errorMsg = "Caminho de proxy invalido.";
                return false;
            }

            string url = "http://127.0.0.1:" + Go2RtcPort + pathAndQuery;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = 4000;
                req.ReadWriteTimeout = 4000;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    statusCode = (int)resp.StatusCode;
                    contentType = string.IsNullOrEmpty(resp.ContentType) ? "application/octet-stream" : resp.ContentType;
                    using (Stream rs = resp.GetResponseStream())
                    using (MemoryStream ms = new MemoryStream())
                    {
                        byte[] buf = new byte[8192];
                        int read;
                        while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                        {
                            ms.Write(buf, 0, read);
                        }
                        body = ms.ToArray();
                    }
                }
                return true;
            }
            catch (WebException wex)
            {
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    statusCode = (int)errResp.StatusCode;
                    errorMsg = "go2rtc retornou HTTP " + statusCode + ".";
                }
                else
                {
                    statusCode = 503;
                    errorMsg = "Motor go2rtc nao esta respondendo na porta " + Go2RtcPort + ".";
                }
                return false;
            }
            catch (Exception ex)
            {
                statusCode = 502;
                errorMsg = "Falha ao conectar ao go2rtc: " + ex.Message;
                return false;
            }
        }

        private const int Go2RtcRtspPort = 8554;

        internal static string GetMVideoInstalledDir()
        {
            string exePath = ResolveSavedOrDefaultMVideoExe();
            if (!string.IsNullOrEmpty(exePath))
            {
                return Path.GetDirectoryName(exePath) ?? string.Empty;
            }
            return Directory.Exists(@"C:\MVideoSecurity") ? @"C:\MVideoSecurity" : string.Empty;
        }

        internal static string ResolveFfmpegExe(string installedDir)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            List<string> candidates = new List<string>();
            candidates.Add(@"C:\MVideoSecurity\ffmpeg\ffmpeg.exe");
            candidates.Add(@"C:\MVideoSecurity\ffmpeg.exe");
            if (!string.IsNullOrEmpty(installedDir))
            {
                candidates.Add(Path.Combine(installedDir, "resources", "ffmpeg", "ffmpeg.exe"));
                candidates.Add(Path.Combine(installedDir, "ffmpeg", "ffmpeg.exe"));
            }
            candidates.Add(Path.Combine(baseDir, "ffmpeg", "ffmpeg.exe"));
            for (int i = 0; i < candidates.Count; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i]))
                {
                    return Path.GetFullPath(candidates[i]);
                }
            }
            return string.Empty;
        }

        private static string SafeRtspCred(string val)
        {
            return Uri.EscapeDataString(val ?? string.Empty);
        }

        private static int ReadIntOrDefault(Dictionary<string, object> dict, string key, int fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return fallback;
            int v;
            if (int.TryParse(Convert.ToString(dict[key]), out v) && v > 0) return v;
            return fallback;
        }

        private static string ReadStringOrDefault(Dictionary<string, object> dict, string key, string fallback)
        {
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return fallback;
            return Convert.ToString(dict[key]) ?? fallback;
        }

        private static Dictionary<string, string> BuildGo2RtcStreamsMap(object[] devices)
        {
            Dictionary<string, string> streams = new Dictionary<string, string>();
            if (devices == null) return streams;
            for (int d = 0; d < devices.Length; d++)
            {
                Dictionary<string, object> dev = devices[d] as Dictionary<string, object>;
                if (dev == null) continue;
                string ip = ReadStringOrDefault(dev, "ip", string.Empty).Trim();
                if (string.IsNullOrEmpty(ip)) continue;
                string connMode = ReadStringOrDefault(dev, "connectionMode", "ip").Trim();
                if (string.Equals(connMode, "cloud", StringComparison.OrdinalIgnoreCase)) continue;
                string altIp = ReadStringOrDefault(dev, "altIp", string.Empty).Trim();
                string host = (string.Equals(connMode, "alt_ip", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrEmpty(altIp)) ? altIp : ip;
                if (string.IsNullOrEmpty(host)) continue;

                string devId = ReadStringOrDefault(dev, "id", "dev" + (d + 1)).Trim();
                int rtspPort = ReadIntOrDefault(dev, "rtspPort", 554);
                string user = SafeRtspCred(ReadStringOrDefault(dev, "username", "admin"));
                string pass = SafeRtspCred(ReadStringOrDefault(dev, "password", string.Empty));

                int count = 16;
                if (dev.ContainsKey("channels"))
                {
                    object[] chArr = dev["channels"] as object[];
                    if (chArr != null && chArr.Length > 0) count = chArr.Length;
                }
                if (count < 1) count = 1;
                if (count > 32) count = 32;

                for (int i = 1; i <= count; i++)
                {
                    string baseId = devId + "_ch" + i;
                    streams[baseId + "_sub"] = "rtsp://" + user + ":" + pass + "@" + host + ":" + rtspPort + "/cam/realmonitor?channel=" + i + "&subtype=1#backchannel=0";
                    streams[baseId + "_main"] = "rtsp://" + user + ":" + pass + "@" + host + ":" + rtspPort + "/cam/realmonitor?channel=" + i + "&subtype=0#backchannel=0";
                }
            }
            return streams;
        }

        private static string WriteGo2RtcYamlFromDevices(object[] devices, out Dictionary<string, string> streams)
        {
            streams = BuildGo2RtcStreamsMap(devices);
            string go2rtcFolder = @"C:\MVideoSecurity\go2rtc";
            try
            {
                Directory.CreateDirectory(go2rtcFolder);
            }
            catch
            {
                // Ignora erro ao criar pasta
            }

            StringBuilder sb = new StringBuilder();
            sb.AppendLine("# Gerado automaticamente pelo MVideo Security integrado ao Meri Pobo TI");
            sb.AppendLine("api:");
            sb.AppendLine("  listen: \"127.0.0.1:" + Go2RtcPort + "\"");
            sb.AppendLine("  origin: \"*\"");
            sb.AppendLine("rtsp:");
            sb.AppendLine("  listen: \"127.0.0.1:" + Go2RtcRtspPort + "\"");
            sb.AppendLine("streams:");
            if (streams.Count == 0)
            {
                sb.AppendLine("  {}");
            }
            else
            {
                foreach (KeyValuePair<string, string> kv in streams)
                {
                    sb.AppendLine("  " + kv.Key + ": \"" + kv.Value.Replace("\"", "\\\"") + "\"");
                }
            }

            List<string> subKeys = new List<string>();
            foreach (KeyValuePair<string, string> kv in streams)
            {
                if (kv.Key.EndsWith("_sub", StringComparison.OrdinalIgnoreCase))
                {
                    subKeys.Add(kv.Key);
                    if (subKeys.Count >= 16) break;
                }
            }
            if (subKeys.Count > 0)
            {
                sb.AppendLine("preload:");
                for (int i = 0; i < subKeys.Count; i++)
                {
                    sb.AppendLine("  " + subKeys[i] + ": \"video\"");
                }
            }

            string yamlPath = Path.Combine(go2rtcFolder, "go2rtc.yaml");
            File.WriteAllText(yamlPath, sb.ToString(), new UTF8Encoding(false));
            return yamlPath;
        }

        private static bool PutGo2RtcStream(string name, string src)
        {
            string url = "http://127.0.0.1:" + Go2RtcPort + "/api/streams?name=" + Uri.EscapeDataString(name) + "&src=" + Uri.EscapeDataString(src);
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "PUT";
                req.ContentLength = 0;
                req.Timeout = 4000;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    int code = (int)resp.StatusCode;
                    return code >= 200 && code < 300;
                }
            }
            catch
            {
                return false;
            }
        }

        private static int CountGo2RtcActiveStreams()
        {
            int pCode;
            string pType;
            byte[] pBody;
            string pErr;
            if (!ProxyGo2RtcGet("/api/streams", out pCode, out pType, out pBody, out pErr) || pBody == null) return 0;
            try
            {
                JavaScriptSerializer js = new JavaScriptSerializer();
                js.MaxJsonLength = 8 * 1024 * 1024;
                Dictionary<string, object> dict = js.DeserializeObject(Encoding.UTF8.GetString(pBody)) as Dictionary<string, object>;
                return dict != null ? dict.Count : 0;
            }
            catch
            {
                return 0;
            }
        }

        internal static Dictionary<string, object> GetMVideoGatewayStatus()
        {
            string installedDir = GetMVideoInstalledDir();
            string exePath = ResolveGo2RtcExe(installedDir);
            bool running = IsGo2RtcRunning();
            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["ok"] = true;
            resp["running"] = running;
            resp["exeFound"] = !string.IsNullOrEmpty(exePath);
            resp["exePath"] = exePath;
            resp["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
            resp["port"] = Go2RtcPort;
            resp["rtspPort"] = Go2RtcRtspPort;
            resp["streamCount"] = running ? CountGo2RtcActiveStreams() : 0;
            return resp;
        }

        internal static Dictionary<string, object> SyncMVideoGatewayStreams(object[] devices)
        {
            Dictionary<string, string> streams;
            WriteGo2RtcYamlFromDevices(devices, out streams);
            string installedDir = GetMVideoInstalledDir();
            string exePath = ResolveGo2RtcExe(installedDir);
            bool running = IsGo2RtcRunning();
            int registered = 0;
            if (running)
            {
                foreach (KeyValuePair<string, string> kv in streams)
                {
                    if (PutGo2RtcStream(kv.Key, kv.Value)) registered++;
                }
            }
            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["ok"] = running;
            resp["running"] = running;
            resp["exeFound"] = !string.IsNullOrEmpty(exePath);
            resp["exePath"] = exePath;
            resp["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
            resp["port"] = Go2RtcPort;
            resp["streamCount"] = running ? CountGo2RtcActiveStreams() : 0;
            resp["registered"] = registered;
            return resp;
        }

        internal static Dictionary<string, object> StartMVideoGatewayWithDevices(object[] devices)
        {
            if (IsGo2RtcRunning())
            {
                return SyncMVideoGatewayStreams(devices);
            }

            string installedDir = GetMVideoInstalledDir();
            string exePath = ResolveGo2RtcExe(installedDir);
            if (string.IsNullOrEmpty(exePath))
            {
                Dictionary<string, object> notFound = new Dictionary<string, object>();
                notFound["ok"] = false;
                notFound["running"] = false;
                notFound["exeFound"] = false;
                notFound["exePath"] = string.Empty;
                notFound["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
                notFound["port"] = Go2RtcPort;
                notFound["streamCount"] = 0;
                notFound["message"] = "go2rtc.exe nao encontrado. Instale o MVideo Security ou coloque em C:\\MVideoSecurity\\go2rtc\\go2rtc.exe.";
                return notFound;
            }

            Dictionary<string, string> streams;
            string yamlPath = WriteGo2RtcYamlFromDevices(devices, out streams);

            lock (_go2rtcLock)
            {
                if (_go2rtcProcess != null)
                {
                    try
                    {
                        if (_go2rtcProcess.HasExited) _go2rtcProcess = null;
                    }
                    catch
                    {
                        _go2rtcProcess = null;
                    }
                }
                if (_go2rtcProcess == null)
                {
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo();
                        psi.FileName = exePath;
                        psi.WorkingDirectory = Path.GetDirectoryName(yamlPath);
                        psi.Arguments = "-config \"" + yamlPath.Replace("\"", string.Empty) + "\"";
                        psi.UseShellExecute = false;
                        psi.CreateNoWindow = true;
                        psi.WindowStyle = ProcessWindowStyle.Hidden;
                        _go2rtcProcess = Process.Start(psi);
                    }
                    catch (Exception ex)
                    {
                        Dictionary<string, object> err = new Dictionary<string, object>();
                        err["ok"] = false;
                        err["running"] = false;
                        err["exeFound"] = true;
                        err["exePath"] = exePath;
                        err["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
                        err["port"] = Go2RtcPort;
                        err["streamCount"] = 0;
                        err["message"] = "Nao foi possivel iniciar o go2rtc: " + ex.Message;
                        return err;
                    }
                }
            }

            for (int i = 0; i < 24; i++)
            {
                Thread.Sleep(250);
                if (IsGo2RtcRunning())
                {
                    Dictionary<string, object> ok = new Dictionary<string, object>();
                    ok["ok"] = true;
                    ok["running"] = true;
                    ok["exeFound"] = true;
                    ok["exePath"] = exePath;
                    ok["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
                    ok["port"] = Go2RtcPort;
                    ok["streamCount"] = CountGo2RtcActiveStreams();
                    return ok;
                }
            }

            Dictionary<string, object> timeout = new Dictionary<string, object>();
            timeout["ok"] = false;
            timeout["running"] = false;
            timeout["exeFound"] = true;
            timeout["exePath"] = exePath;
            timeout["go2rtcFolder"] = @"C:\MVideoSecurity\go2rtc";
            timeout["port"] = Go2RtcPort;
            timeout["streamCount"] = 0;
            timeout["message"] = "Tempo esgotado aguardando resposta do go2rtc na porta " + Go2RtcPort + ".";
            return timeout;
        }

        internal static bool SaveMVideoStatePatch(Dictionary<string, object> patch, out string errorMsg)
        {
            errorMsg = string.Empty;
            try
            {
                Directory.CreateDirectory(MVideoDataDir);
                JavaScriptSerializer js = new JavaScriptSerializer();
                js.MaxJsonLength = 32 * 1024 * 1024;
                Dictionary<string, object> current = new Dictionary<string, object>();
                if (File.Exists(MVideoConfigPath))
                {
                    try
                    {
                        string existingRaw = File.ReadAllText(MVideoConfigPath, Encoding.UTF8);
                        Dictionary<string, object> parsed = js.DeserializeObject(existingRaw) as Dictionary<string, object>;
                        if (parsed != null) current = parsed;
                    }
                    catch
                    {
                        current = new Dictionary<string, object>();
                    }
                }
                if (patch != null)
                {
                    foreach (KeyValuePair<string, object> kv in patch)
                    {
                        current[kv.Key] = kv.Value;
                    }
                }
                string tmpFile = MVideoConfigPath + ".tmp";
                File.WriteAllText(tmpFile, js.Serialize(current), new UTF8Encoding(false));
                File.Copy(tmpFile, MVideoConfigPath, true);
                try { File.Delete(tmpFile); } catch { }
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = "Falha ao gravar config.json: " + ex.Message;
                return false;
            }
        }

        private static bool ProbeTcpPortFast(string host, int port, int timeoutMs, out int latencyMs)
        {
            latencyMs = 0;
            Stopwatch sw = Stopwatch.StartNew();
            try
            {
                using (TcpClient tcp = new TcpClient())
                {
                    IAsyncResult ar = tcp.BeginConnect(host, port, null, null);
                    bool signaled = ar.AsyncWaitHandle.WaitOne(timeoutMs, false);
                    if (!signaled) return false;
                    tcp.EndConnect(ar);
                    sw.Stop();
                    latencyMs = (int)sw.ElapsedMilliseconds;
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        internal static Dictionary<string, object> TestMVideoDevice(string ip, int port, int rtspPort, int webPort)
        {
            Dictionary<string, object> res = new Dictionary<string, object>();
            string host = (ip ?? string.Empty).Trim();
            res["host"] = host;
            if (string.IsNullOrEmpty(host))
            {
                res["ok"] = false;
                res["serviceOpen"] = false;
                res["rtspOpen"] = false;
                res["httpOpen"] = false;
                res["ports"] = new Dictionary<string, object>();
                res["message"] = "Endereco IP ou dominio vazio.";
                return res;
            }

            List<int> checkList = new List<int>();
            int[] rawPorts = new[] { port > 0 ? port : 37777, rtspPort > 0 ? rtspPort : 554, webPort > 0 ? webPort : 80, 80 };
            for (int i = 0; i < rawPorts.Length; i++)
            {
                if (rawPorts[i] > 0 && !checkList.Contains(rawPorts[i])) checkList.Add(rawPorts[i]);
            }

            Dictionary<string, object> portMap = new Dictionary<string, object>();
            for (int i = 0; i < checkList.Count; i++)
            {
                int p = checkList[i];
                int lat;
                bool open = ProbeTcpPortFast(host, p, 1400, out lat);
                Dictionary<string, object> entry = new Dictionary<string, object>();
                entry["port"] = p;
                entry["open"] = open;
                entry["latencyMs"] = lat;
                portMap[Convert.ToString(p)] = entry;
            }

            int svcP = port > 0 ? port : 37777;
            int rtspP = rtspPort > 0 ? rtspPort : 554;
            int webP = webPort > 0 ? webPort : 80;
            bool svcOpen = portMap.ContainsKey(Convert.ToString(svcP)) && Convert.ToBoolean(((Dictionary<string, object>)portMap[Convert.ToString(svcP)])["open"]);
            bool rtspOpen = portMap.ContainsKey(Convert.ToString(rtspP)) && Convert.ToBoolean(((Dictionary<string, object>)portMap[Convert.ToString(rtspP)])["open"]);
            bool httpOpen = (portMap.ContainsKey(Convert.ToString(webP)) && Convert.ToBoolean(((Dictionary<string, object>)portMap[Convert.ToString(webP)])["open"]))
                || (portMap.ContainsKey("80") && Convert.ToBoolean(((Dictionary<string, object>)portMap["80"])["open"]));

            res["ok"] = svcOpen || rtspOpen || httpOpen;
            res["serviceOpen"] = svcOpen;
            res["rtspOpen"] = rtspOpen;
            res["httpOpen"] = httpOpen;
            res["ports"] = portMap;
            if (rtspOpen) res["message"] = "DVR acessivel! RTSP (" + rtspP + ") aberto — pronto para video ao vivo.";
            else if (httpOpen) res["message"] = "DVR acessivel via HTTP! Snapshots CGI disponiveis.";
            else if (svcOpen) res["message"] = "Porta de servico " + svcP + " respondeu! Ative RTSP (554) ou HTTP (80) no DVR.";
            else res["message"] = "Nenhuma porta respondeu em " + host + ". Verifique IP, rede local e firewall.";
            return res;
        }

        private static readonly object DvrChannelBaseCacheLock = new object();
        private static readonly Dictionary<string, int> DvrChannelBaseCache = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        private static string ComputeMd5Hex(string input)
        {
            using (MD5 md5 = MD5.Create())
            {
                byte[] hash = md5.ComputeHash(Encoding.UTF8.GetBytes(input ?? string.Empty));
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private static string GenerateRandomHex(int numBytes)
        {
            byte[] buf = new byte[numBytes];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(buf);
            }
            StringBuilder sb = new StringBuilder(buf.Length * 2);
            for (int i = 0; i < buf.Length; i++)
            {
                sb.Append(buf[i].ToString("x2"));
            }
            return sb.ToString();
        }

        private static Dictionary<string, string> ParseDigestChallengeHeader(string header)
        {
            if (string.IsNullOrEmpty(header)) return null;
            string trimmed = header.Trim();
            if (!Regex.IsMatch(trimmed, @"^digest\s+", RegexOptions.IgnoreCase)) return null;
            string body = Regex.Replace(trimmed, @"^digest\s+", string.Empty, RegexOptions.IgnoreCase);
            Dictionary<string, string> outMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            MatchCollection matches = Regex.Matches(body, @"(\w+)=(?:""([^""]*)""|([^\s,]+))");
            foreach (Match m in matches)
            {
                string key = m.Groups[1].Value;
                string val = m.Groups[2].Success ? m.Groups[2].Value : m.Groups[3].Value;
                outMap[key] = val;
            }
            return outMap;
        }

        private static string BuildDigestAuthHeader(Dictionary<string, string> challenge, string method, string uri, string username, string password)
        {
            string realm = challenge.ContainsKey("realm") ? challenge["realm"] : string.Empty;
            string nonce = challenge.ContainsKey("nonce") ? challenge["nonce"] : string.Empty;
            string qopRaw = challenge.ContainsKey("qop") ? challenge["qop"] : string.Empty;
            string qop = string.Empty;
            if (!string.IsNullOrEmpty(qopRaw))
            {
                string[] qParts = qopRaw.Split(',');
                qop = qParts[0].Trim();
            }
            string opaque = challenge.ContainsKey("opaque") ? challenge["opaque"] : string.Empty;
            string nc = "00000001";
            string cnonce = GenerateRandomHex(8);

            string ha1 = ComputeMd5Hex((username ?? string.Empty) + ":" + realm + ":" + (password ?? string.Empty));
            string ha2 = ComputeMd5Hex(method + ":" + uri);
            string response = !string.IsNullOrEmpty(qop)
                ? ComputeMd5Hex(ha1 + ":" + nonce + ":" + nc + ":" + cnonce + ":" + qop + ":" + ha2)
                : ComputeMd5Hex(ha1 + ":" + nonce + ":" + ha2);

            List<string> parts = new List<string>();
            parts.Add("username=\"" + (username ?? string.Empty) + "\"");
            parts.Add("realm=\"" + realm + "\"");
            parts.Add("nonce=\"" + nonce + "\"");
            parts.Add("uri=\"" + uri + "\"");
            parts.Add("response=\"" + response + "\"");
            if (!string.IsNullOrEmpty(qop))
            {
                parts.Add("qop=" + qop);
                parts.Add("nc=" + nc);
                parts.Add("cnonce=\"" + cnonce + "\"");
            }
            if (!string.IsNullOrEmpty(opaque))
            {
                parts.Add("opaque=\"" + opaque + "\"");
            }
            return "Digest " + string.Join(", ", parts.ToArray());
        }

        private static int[] BuildDvrCandidatePorts(int webPort)
        {
            List<int> list = new List<int>();
            int first = webPort > 0 ? webPort : 80;
            list.Add(first);
            if (!list.Contains(80)) list.Add(80);
            if (!list.Contains(8080)) list.Add(8080);
            return list.ToArray();
        }

        internal static int ToIntOrDefault(object val, int defVal)
        {
            if (val == null) return defVal;
            try
            {
                return Convert.ToInt32(val);
            }
            catch
            {
                int parsed;
                if (int.TryParse(Convert.ToString(val), out parsed)) return parsed;
                return defVal;
            }
        }

        private static byte[] ReadWebResponseBytesLimited(HttpWebResponse webResp, int maxBytes)
        {
            using (Stream rs = webResp.GetResponseStream())
            {
                if (rs == null) return new byte[0];
                using (MemoryStream ms = new MemoryStream())
                {
                    byte[] buf = new byte[8192];
                    int read;
                    while ((read = rs.Read(buf, 0, buf.Length)) > 0)
                    {
                        ms.Write(buf, 0, read);
                        if (ms.Length > maxBytes) break;
                    }
                    return ms.ToArray();
                }
            }
        }

        private static bool DigestHttpGetBytes(string host, int port, string uri, string username, string password, int timeoutMs, int maxBytes, out int statusCode, out string contentType, out byte[] body, out string errorMsg)
        {
            statusCode = 0;
            contentType = string.Empty;
            body = null;
            errorMsg = string.Empty;

            if (string.IsNullOrEmpty(host) || host.IndexOfAny(new char[] { '\r', '\n', ' ', '\t', '/', '\\' }) >= 0)
            {
                errorMsg = "Host invalido.";
                return false;
            }
            string url = "http://" + host + ":" + port + uri;
            string authHeaderToSend = null;

            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Method = "GET";
                    req.Timeout = timeoutMs;
                    req.ReadWriteTimeout = timeoutMs;
                    req.AllowAutoRedirect = false;
                    req.KeepAlive = false;
                    if (!string.IsNullOrEmpty(authHeaderToSend))
                    {
                        req.Headers["Authorization"] = authHeaderToSend;
                    }

                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        statusCode = (int)resp.StatusCode;
                        contentType = resp.ContentType ?? string.Empty;
                        body = ReadWebResponseBytesLimited(resp, maxBytes);
                        return true;
                    }
                }
                catch (WebException wex)
                {
                    HttpWebResponse errResp = wex.Response as HttpWebResponse;
                    if (errResp != null)
                    {
                        try
                        {
                            statusCode = (int)errResp.StatusCode;
                            if (attempt == 0 && statusCode == 401)
                            {
                                string[] authHeaders = errResp.Headers.GetValues("WWW-Authenticate");
                                string digestHdr = null;
                                string basicHdr = null;
                                if (authHeaders != null)
                                {
                                    for (int i = 0; i < authHeaders.Length; i++)
                                    {
                                        string h = (authHeaders[i] ?? string.Empty).Trim();
                                        if (h.StartsWith("Digest", StringComparison.OrdinalIgnoreCase) && digestHdr == null) digestHdr = h;
                                        else if (h.StartsWith("Basic", StringComparison.OrdinalIgnoreCase) && basicHdr == null) basicHdr = h;
                                    }
                                }
                                if (digestHdr != null)
                                {
                                    Dictionary<string, string> challenge = ParseDigestChallengeHeader(digestHdr);
                                    if (challenge != null)
                                    {
                                        authHeaderToSend = BuildDigestAuthHeader(challenge, "GET", uri, username ?? "admin", password ?? string.Empty);
                                        continue;
                                    }
                                }
                                if (basicHdr != null)
                                {
                                    string creds = (username ?? "admin") + ":" + (password ?? string.Empty);
                                    authHeaderToSend = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(creds));
                                    continue;
                                }
                            }
                            contentType = errResp.ContentType ?? string.Empty;
                            body = ReadWebResponseBytesLimited(errResp, Math.Min(maxBytes, 65536));
                            errorMsg = "HTTP " + statusCode;
                            return false;
                        }
                        finally
                        {
                            errResp.Close();
                        }
                    }
                    errorMsg = wex.Message;
                    return false;
                }
                catch (Exception ex)
                {
                    errorMsg = ex.Message;
                    return false;
                }
            }
            if (string.IsNullOrEmpty(errorMsg)) errorMsg = "Falha de autenticacao.";
            return false;
        }

        private static bool DigestHttpGetText(string host, int port, string uri, string username, string password, int timeoutMs, out string text)
        {
            text = string.Empty;
            int statusCode;
            string contentType;
            byte[] body;
            string err;
            bool ok = DigestHttpGetBytes(host, port, uri, username, password, timeoutMs, 2 * 1024 * 1024, out statusCode, out contentType, out body, out err);
            if (!ok || statusCode < 200 || statusCode >= 300 || body == null) return false;
            text = Encoding.UTF8.GetString(body);
            return true;
        }

        internal static Dictionary<string, object> FetchMVideoSnapshot(string ip, int webPort, string username, string password, int channel)
        {
            return FetchMVideoSnapshot(ip, webPort, username, password, channel, 0);
        }

        internal static Dictionary<string, object> FetchMVideoSnapshot(string ip, int webPort, string username, string password, int channel, int subtype)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string host = (ip ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(host))
            {
                resp["ok"] = false;
                resp["error"] = "IP vazio.";
                return resp;
            }
            int ch = channel > 0 ? channel : 1;
            int sub = subtype == 1 ? 1 : 0;
            string uri = sub == 1
                ? ("/cgi-bin/snapshot.cgi?channel=" + ch + "&subtype=1")
                : ("/cgi-bin/snapshot.cgi?channel=" + ch);
            int[] ports = BuildDvrCandidatePorts(webPort);
            string lastErr = "Snapshot indisponivel.";

            for (int i = 0; i < ports.Length; i++)
            {
                int port = ports[i];
                int statusCode;
                string contentType;
                byte[] imgBytes;
                string err;
                if (DigestHttpGetBytes(host, port, uri, username ?? "admin", password ?? string.Empty, 3500, 8 * 1024 * 1024, out statusCode, out contentType, out imgBytes, out err))
                {
                    bool looksImage = (contentType.IndexOf("image", StringComparison.OrdinalIgnoreCase) >= 0) ||
                                      (imgBytes != null && imgBytes.Length >= 4 && imgBytes[0] == 0xFF && imgBytes[1] == 0xD8);
                    if (statusCode == 200 && imgBytes != null && imgBytes.Length >= 100 && looksImage)
                    {
                        resp["ok"] = true;
                        resp["port"] = port;
                        resp["dataUrl"] = "data:image/jpeg;base64," + Convert.ToBase64String(imgBytes);
                        return resp;
                    }
                    lastErr = "Imagem invalida ou vazia retornada pelo DVR.";
                }
                else
                {
                    lastErr = "Snapshot indisponivel: " + err;
                }
            }
            resp["ok"] = false;
            resp["error"] = lastErr;
            return resp;
        }

        internal sealed class GateStreamSession
        {
            public string Token;
            public string Host;
            public int Port;
            public int ResolvedPort;
            public string Username;
            public string Password;
            public int Channel;
            public int Subtype;
            public string CameraTitle;
            public DateTime ExpiresAtUtc;
            public readonly object Sync = new object();
            public HttpWebRequest ActiveRequest;
            public Dictionary<string, string> CachedDigestChallenge;
            public string CachedBasicHeader;
            public int StreamGeneration;
        }

        private static readonly object _gateStreamLock = new object();
        private static readonly Dictionary<string, GateStreamSession> _gateStreamSessions = new Dictionary<string, GateStreamSession>(StringComparer.Ordinal);

        private static void CleanupGateStreamSessionsLocked()
        {
            DateTime now = DateTime.UtcNow;
            List<string> expired = new List<string>();
            foreach (KeyValuePair<string, GateStreamSession> kv in _gateStreamSessions)
            {
                if (kv.Value == null || kv.Value.ExpiresAtUtc <= now)
                {
                    expired.Add(kv.Key);
                }
            }
            for (int i = 0; i < expired.Count; i++)
            {
                GateStreamSession old;
                if (_gateStreamSessions.TryGetValue(expired[i], out old) && old != null)
                {
                    AbortGateStreamRequest(old);
                }
                _gateStreamSessions.Remove(expired[i]);
            }
            while (_gateStreamSessions.Count > 12)
            {
                string oldestKey = null;
                DateTime oldestTime = DateTime.MaxValue;
                foreach (KeyValuePair<string, GateStreamSession> kv in _gateStreamSessions)
                {
                    if (kv.Value != null && kv.Value.ExpiresAtUtc < oldestTime)
                    {
                        oldestTime = kv.Value.ExpiresAtUtc;
                        oldestKey = kv.Key;
                    }
                }
                if (oldestKey == null) break;
                GateStreamSession removed;
                if (_gateStreamSessions.TryGetValue(oldestKey, out removed) && removed != null)
                {
                    AbortGateStreamRequest(removed);
                }
                _gateStreamSessions.Remove(oldestKey);
            }
        }

        private static void AbortGateStreamRequest(GateStreamSession session)
        {
            if (session == null) return;
            HttpWebRequest reqToAbort = null;
            lock (session.Sync)
            {
                session.StreamGeneration++;
                reqToAbort = session.ActiveRequest;
                session.ActiveRequest = null;
            }
            if (reqToAbort != null)
            {
                try { reqToAbort.Abort(); } catch { }
            }
        }

        private static GateStreamSession GetGateStreamSession(string token)
        {
            if (string.IsNullOrEmpty(token)) return null;
            lock (_gateStreamLock)
            {
                CleanupGateStreamSessionsLocked();
                GateStreamSession sess;
                if (_gateStreamSessions.TryGetValue(token, out sess) && sess != null && sess.ExpiresAtUtc > DateTime.UtcNow)
                {
                    sess.ExpiresAtUtc = DateTime.UtcNow.AddMinutes(15);
                    return sess;
                }
                return null;
            }
        }

        private static string FetchGateCameraTitle(string host, int webPort, string username, string password, int channel, out int resolvedPort)
        {
            resolvedPort = webPort > 0 ? webPort : 80;
            int chIdx = Math.Max(0, channel - 1);
            int[] ports = BuildDvrCandidatePorts(webPort);
            string uri = "/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle[" + chIdx + "]";
            for (int i = 0; i < ports.Length; i++)
            {
                string text;
                if (DigestHttpGetText(host, ports[i], uri, username ?? "admin", password ?? string.Empty, 2200, out text))
                {
                    resolvedPort = ports[i];
                    if (!string.IsNullOrEmpty(text))
                    {
                        Match m = Regex.Match(text, @"ChannelTitle\[\d+\]\.Name=([^\r\n]+)", RegexOptions.IgnoreCase);
                        if (m.Success)
                        {
                            string parsed = m.Groups[1].Value.Trim();
                            if (!string.IsNullOrEmpty(parsed)) return parsed;
                        }
                    }
                    return string.Empty;
                }
            }
            return string.Empty;
        }

        internal static Dictionary<string, object> CreateGateStreamSession(string host, int webPort, string username, string password, int channel, int subtype)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string cleanHost = (host ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(cleanHost))
            {
                resp["ok"] = false;
                resp["error"] = "IP do DVR nao configurado.";
                return resp;
            }
            int ch = Math.Max(1, Math.Min(64, channel));
            int sub = subtype == 1 ? 1 : 0;
            int resolvedPort;
            string cameraTitle = FetchGateCameraTitle(cleanHost, webPort, username, password, ch, out resolvedPort);

            byte[] randBytes = new byte[18];
            using (System.Security.Cryptography.RNGCryptoServiceProvider rng = new System.Security.Cryptography.RNGCryptoServiceProvider())
            {
                rng.GetBytes(randBytes);
            }
            StringBuilder sb = new StringBuilder(randBytes.Length * 2);
            for (int i = 0; i < randBytes.Length; i++) sb.Append(randBytes[i].ToString("x2"));
            string token = sb.ToString();

            GateStreamSession sess = new GateStreamSession();
            sess.Token = token;
            sess.Host = cleanHost;
            sess.Port = webPort > 0 ? webPort : 80;
            sess.ResolvedPort = resolvedPort;
            sess.Username = string.IsNullOrEmpty(username) ? "admin" : username.Trim();
            sess.Password = password ?? string.Empty;
            sess.Channel = ch;
            sess.Subtype = sub;
            sess.CameraTitle = cameraTitle;
            sess.ExpiresAtUtc = DateTime.UtcNow.AddMinutes(15);

            lock (_gateStreamLock)
            {
                CleanupGateStreamSessionsLocked();
                _gateStreamSessions[token] = sess;
            }

            resp["ok"] = true;
            resp["token"] = token;
            resp["port"] = resolvedPort;
            resp["cameraTitle"] = cameraTitle;
            resp["mjpegUrl"] = "/api/gate/mjpeg?token=" + Uri.EscapeDataString(token);
            resp["snapshotUrl"] = "/api/gate/snapshot-raw?token=" + Uri.EscapeDataString(token);
            return resp;
        }

        internal static void StopGateStreamSession(string token)
        {
            if (string.IsNullOrEmpty(token)) return;
            GateStreamSession sess;
            lock (_gateStreamLock)
            {
                _gateStreamSessions.TryGetValue(token, out sess);
            }
            if (sess != null)
            {
                AbortGateStreamRequest(sess);
            }
        }

        internal static Dictionary<string, object> EnsureGateGo2RtcStream(
            string host,
            int webPort,
            int rtspPort,
            string username,
            string password,
            int channel,
            int subtype)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string cleanHost = (host ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(cleanHost))
            {
                resp["ok"] = false;
                resp["error"] = "IP do DVR nao configurado.";
                return resp;
            }

            int ch = Math.Max(1, Math.Min(64, channel));
            int sub = subtype == 1 ? 1 : 0;
            int safeRtspPort = (rtspPort >= 1 && rtspPort <= 65535) ? rtspPort : 554;
            string safeUser = string.IsNullOrEmpty(username) ? "admin" : username.Trim();
            string safePass = password ?? string.Empty;

            // Create snapshot session first (also fetches real DVR channel title e.g. J05C19)
            Dictionary<string, object> sessResp = CreateGateStreamSession(cleanHost, webPort, safeUser, safePass, ch, sub);
            string cameraTitle = sessResp.ContainsKey("cameraTitle") ? (Convert.ToString(sessResp["cameraTitle"]) ?? string.Empty) : string.Empty;
            string token = sessResp.ContainsKey("token") ? (Convert.ToString(sessResp["token"]) ?? string.Empty) : string.Empty;
            string snapshotUrl = sessResp.ContainsKey("snapshotUrl") ? (Convert.ToString(sessResp["snapshotUrl"]) ?? string.Empty) : string.Empty;
            int resolvedPort = sessResp.ContainsKey("port") ? Convert.ToInt32(sessResp["port"]) : (webPort > 0 ? webPort : 80);

            string go2rtcErr = string.Empty;
            if (!IsGo2RtcRunning() || !ProbeGo2RtcWsOriginAllowed())
            {
                bool alreadyRunning;
                string startMsg;
                StartGo2Rtc(out alreadyRunning, out startMsg);
                if (!IsGo2RtcRunning())
                {
                    go2rtcErr = string.IsNullOrEmpty(startMsg) ? "Motor go2rtc indisponivel." : startMsg;
                }
            }

            string safeHostTag = Regex.Replace(cleanHost, @"[^a-zA-Z0-9]", "_");
            string streamName = "gate_" + safeHostTag + "_ch" + ch + (sub == 1 ? "_sub" : "_main");
            bool go2rtcReady = false;
            if (IsGo2RtcRunning())
            {
                string rtspUrl = "rtsp://" + Uri.EscapeDataString(safeUser) + ":" + Uri.EscapeDataString(safePass) +
                    "@" + cleanHost + ":" + safeRtspPort + "/cam/realmonitor?channel=" + ch + "&subtype=" + sub + "#backchannel=0";
                go2rtcReady = PutGo2RtcStream(streamName, rtspUrl);
                if (!go2rtcReady)
                {
                    go2rtcErr = "Falha ao registrar stream RTSP no go2rtc.";
                }
            }

            resp["ok"] = true;
            resp["engine"] = go2rtcReady ? "go2rtc" : "snapshot";
            resp["streamName"] = streamName;
            resp["go2rtcPort"] = Go2RtcPort;
            resp["subtype"] = sub;
            resp["channel"] = ch;
            resp["port"] = resolvedPort;
            resp["cameraTitle"] = cameraTitle;
            resp["token"] = token;
            resp["snapshotUrl"] = snapshotUrl;
            if (!string.IsNullOrEmpty(go2rtcErr))
            {
                resp["go2rtcMessage"] = go2rtcErr;
            }
            return resp;
        }

        private static Dictionary<string, string> ParseDvrKeyValues(string text)
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(text)) return map;
            string[] lines = text.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < lines.Length; i++)
            {
                string line = lines[i].Trim();
                int eq = line.IndexOf('=');
                if (eq <= 0) continue;
                string key = line.Substring(0, eq).Trim();
                string val = line.Substring(eq + 1).Trim();
                if (key.StartsWith("table.", StringComparison.OrdinalIgnoreCase))
                {
                    key = key.Substring(6);
                }
                map[key] = val;
            }
            return map;
        }

        private static string GetMapVal(Dictionary<string, string> map, string key, string fallback)
        {
            string val;
            if (map != null && map.TryGetValue(key, out val) && val != null && val.Length > 0)
            {
                return val;
            }
            return fallback;
        }

        private static int ParseIntSafe(string raw, int fallback)
        {
            int parsed;
            if (int.TryParse((raw ?? string.Empty).Trim(), out parsed)) return parsed;
            return fallback;
        }

        private static bool ParseBoolSafe(string raw, bool fallback)
        {
            string v = (raw ?? string.Empty).Trim().ToLowerInvariant();
            if (v == "true" || v == "1") return true;
            if (v == "false" || v == "0") return false;
            return fallback;
        }

        private static void MapResolutionToSize(string res, out int width, out int height)
        {
            string r = (res ?? string.Empty).Trim().ToUpperInvariant();
            if (r == "4K" || r == "3840X2160") { width = 3840; height = 2160; return; }
            if (r == "5M" || r == "2560X1920") { width = 2560; height = 1920; return; }
            if (r == "4M" || r == "2560X1440") { width = 2560; height = 1440; return; }
            if (r == "1080P" || r == "1920X1080") { width = 1920; height = 1080; return; }
            if (r == "1080N" || r == "960X1080") { width = 960; height = 1080; return; }
            if (r == "720P" || r == "1280X720") { width = 1280; height = 720; return; }
            if (r == "720N" || r == "640X720") { width = 640; height = 720; return; }
            if (r == "960H" || r == "960X480") { width = 960; height = 480; return; }
            if (r == "D1" || r == "704X480") { width = 704; height = 480; return; }
            if (r == "VGA" || r == "640X480") { width = 640; height = 480; return; }
            if (r == "HD1" || r == "352X480") { width = 352; height = 480; return; }
            if (r == "CIF" || r == "352X240") { width = 352; height = 240; return; }
            if (r == "QCIF" || r == "176X120") { width = 176; height = 120; return; }
            width = 0;
            height = 0;
        }

        private static string SizeToResolutionLabel(string rawRes, int width, int height, string fallback)
        {
            string r = (rawRes ?? string.Empty).Trim();
            if (!string.IsNullOrEmpty(r) && r.IndexOf('x') < 0 && r.IndexOf('X') < 0)
            {
                return r;
            }
            if (width == 1920 && height == 1080) return "1080P";
            if (width == 960 && height == 1080) return "1080N";
            if (width == 1280 && height == 720) return "720P";
            if (width == 640 && height == 720) return "720N";
            if (width == 960 && height == 480) return "960H";
            if (width == 704 && height == 480) return "D1";
            if (width == 640 && height == 480) return "VGA";
            if (width == 352 && height == 480) return "HD1";
            if (width == 352 && height == 240) return "CIF";
            if (width == 176 && height == 120) return "QCIF";
            if (width == 2560 && height == 1440) return "4M";
            if (width == 3840 && height == 2160) return "4K";
            if (!string.IsNullOrEmpty(r)) return r;
            return fallback;
        }

        internal static Dictionary<string, object> GetDvrChannelEncodeConfig(
            string host,
            int webPort,
            string username,
            string password,
            int channel)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string cleanHost = (host ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(cleanHost))
            {
                resp["ok"] = false;
                resp["error"] = "IP do DVR nao informado.";
                return resp;
            }

            int ch = Math.Max(1, Math.Min(64, channel));
            int chIdx = ch - 1;
            int[] ports = BuildDvrCandidatePorts(webPort);
            string safeUser = string.IsNullOrEmpty(username) ? "admin" : username.Trim();
            string safePass = password ?? string.Empty;

            int resolvedPort = webPort > 0 ? webPort : 80;
            string encodeText = string.Empty;
            bool gotEncode = false;
            for (int i = 0; i < ports.Length; i++)
            {
                string txt;
                if (DigestHttpGetText(cleanHost, ports[i], "/cgi-bin/configManager.cgi?action=getConfig&name=Encode[" + chIdx + "]", safeUser, safePass, 3500, out txt) &&
                    !string.IsNullOrEmpty(txt) && txt.IndexOf("Encode[", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    resolvedPort = ports[i];
                    encodeText = txt;
                    gotEncode = true;
                    break;
                }
            }

            if (!gotEncode)
            {
                resp["ok"] = false;
                resp["error"] = "Nao foi possivel ler configuracao de Encoder do DVR.";
                return resp;
            }

            Dictionary<string, string> enc = ParseDvrKeyValues(encodeText);

            string titleText;
            string osdName = string.Empty;
            if (DigestHttpGetText(cleanHost, resolvedPort, "/cgi-bin/configManager.cgi?action=getConfig&name=ChannelTitle[" + chIdx + "]", safeUser, safePass, 2500, out titleText))
            {
                Dictionary<string, string> tm = ParseDvrKeyValues(titleText);
                osdName = GetMapVal(tm, "ChannelTitle[" + chIdx + "].Name", string.Empty);
            }

            bool showTitle = true;
            bool showTime = true;
            string widgetText;
            if (DigestHttpGetText(cleanHost, resolvedPort, "/cgi-bin/configManager.cgi?action=getConfig&name=VideoWidget[" + chIdx + "]", safeUser, safePass, 2500, out widgetText))
            {
                Dictionary<string, string> wm = ParseDvrKeyValues(widgetText);
                showTitle = ParseBoolSafe(GetMapVal(wm, "VideoWidget[" + chIdx + "].ChannelTitle.EncodeBlend", "true"), true);
                showTime = ParseBoolSafe(GetMapVal(wm, "VideoWidget[" + chIdx + "].TimeTitle.EncodeBlend", "true"), true);
            }

            string pfxMain = "Encode[" + chIdx + "].MainFormat[0]";
            string pfxExtra = "Encode[" + chIdx + "].ExtraFormat[0]";
            string pfxSnap = "Encode[" + chIdx + "].SnapFormat[0]";

            string mainRes = SizeToResolutionLabel(
                GetMapVal(enc, pfxMain + ".Video.resolution", string.Empty),
                ParseIntSafe(GetMapVal(enc, pfxMain + ".Video.Width", "0"), 0),
                ParseIntSafe(GetMapVal(enc, pfxMain + ".Video.Height", "0"), 0),
                "720P");
            string extraRes = SizeToResolutionLabel(
                GetMapVal(enc, pfxExtra + ".Video.resolution", string.Empty),
                ParseIntSafe(GetMapVal(enc, pfxExtra + ".Video.Width", "0"), 0),
                ParseIntSafe(GetMapVal(enc, pfxExtra + ".Video.Height", "0"), 0),
                "VGA");
            string snapRes = SizeToResolutionLabel(
                GetMapVal(enc, pfxSnap + ".Video.resolution", string.Empty),
                ParseIntSafe(GetMapVal(enc, pfxSnap + ".Video.Width", "0"), 0),
                ParseIntSafe(GetMapVal(enc, pfxSnap + ".Video.Height", "0"), 0),
                mainRes);

            Dictionary<string, object> data = new Dictionary<string, object>();
            data["codec"] = GetMapVal(enc, pfxMain + ".Video.Compression", "H.264");
            data["resolution"] = mainRes;
            data["fps"] = ParseIntSafe(GetMapVal(enc, pfxMain + ".Video.FPS", "10"), 10);
            data["bitrateControl"] = GetMapVal(enc, pfxMain + ".Video.BitRateControl", "CBR");
            data["bitrateKbps"] = ParseIntSafe(GetMapVal(enc, pfxMain + ".Video.BitRate", "2048"), 2048);
            data["audioEnabled"] = ParseBoolSafe(GetMapVal(enc, pfxMain + ".AudioEnable", "false"), false);
            data["audioCodec"] = GetMapVal(enc, pfxMain + ".Audio.Compression", "G.711A");
            data["watermarkEnabled"] = ParseBoolSafe(GetMapVal(enc, pfxMain + ".Video.WaterMarkEnable", "false"), false);
            data["watermarkText"] = GetMapVal(enc, pfxMain + ".Video.WaterMarkString", "Intelbras");

            data["extraEnabled"] = ParseBoolSafe(GetMapVal(enc, pfxExtra + ".VideoEnable", "true"), true);
            data["extraCodec"] = GetMapVal(enc, pfxExtra + ".Video.Compression", "H.264");
            data["extraResolution"] = extraRes;
            data["extraFps"] = ParseIntSafe(GetMapVal(enc, pfxExtra + ".Video.FPS", "10"), 10);
            data["extraBitrateControl"] = GetMapVal(enc, pfxExtra + ".Video.BitRateControl", "CBR");
            data["extraBitrateKbps"] = ParseIntSafe(GetMapVal(enc, pfxExtra + ".Video.BitRate", "256"), 256);
            data["extraAudioEnabled"] = ParseBoolSafe(GetMapVal(enc, pfxExtra + ".AudioEnable", "false"), false);
            data["extraAudioCodec"] = GetMapVal(enc, pfxExtra + ".Audio.Compression", "G.711A");

            data["snapshotResolution"] = snapRes;
            data["snapshotQuality"] = ParseIntSafe(GetMapVal(enc, pfxSnap + ".Video.Quality", "4"), 4);
            data["snapshotInterval"] = ParseIntSafe(GetMapVal(enc, pfxSnap + ".Video.FPS", "1"), 1);

            data["osdName"] = osdName;
            data["osdShowTitle"] = showTitle;
            data["osdShowTime"] = showTime;

            resp["ok"] = true;
            resp["port"] = resolvedPort;
            resp["data"] = data;
            return resp;
        }

        internal static Dictionary<string, object> SetDvrChannelEncodeConfig(
            string host,
            int webPort,
            string username,
            string password,
            int channel,
            Dictionary<string, object> cfg)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string cleanHost = (host ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(cleanHost) || cfg == null)
            {
                resp["ok"] = false;
                resp["error"] = "Parametros invalidos para gravar Encoder.";
                return resp;
            }

            int ch = Math.Max(1, Math.Min(64, channel));
            int chIdx = ch - 1;
            int[] ports = BuildDvrCandidatePorts(webPort);
            string safeUser = string.IsNullOrEmpty(username) ? "admin" : username.Trim();
            string safePass = password ?? string.Empty;

            string pfxMain = "Encode[" + chIdx + "].MainFormat[0]";
            string pfxExtra = "Encode[" + chIdx + "].ExtraFormat[0]";
            string pfxSnap = "Encode[" + chIdx + "].SnapFormat[0]";

            List<string> pairs = new List<string>();
            if (cfg.ContainsKey("codec")) pairs.Add(pfxMain + ".Video.Compression=" + Uri.EscapeDataString(Convert.ToString(cfg["codec"]) ?? "H.264"));
            if (cfg.ContainsKey("resolution"))
            {
                string mr = Convert.ToString(cfg["resolution"]) ?? "720P";
                pairs.Add(pfxMain + ".Video.resolution=" + Uri.EscapeDataString(mr));
                int mw; int mh;
                MapResolutionToSize(mr, out mw, out mh);
                if (mw > 0 && mh > 0)
                {
                    pairs.Add(pfxMain + ".Video.Width=" + mw);
                    pairs.Add(pfxMain + ".Video.Height=" + mh);
                }
            }
            if (cfg.ContainsKey("fps")) pairs.Add(pfxMain + ".Video.FPS=" + Math.Max(1, Math.Min(60, ParseIntSafe(Convert.ToString(cfg["fps"]), 10))));
            if (cfg.ContainsKey("bitrateControl")) pairs.Add(pfxMain + ".Video.BitRateControl=" + Uri.EscapeDataString(Convert.ToString(cfg["bitrateControl"]) ?? "CBR"));
            if (cfg.ContainsKey("bitrateKbps")) pairs.Add(pfxMain + ".Video.BitRate=" + Math.Max(64, Math.Min(16384, ParseIntSafe(Convert.ToString(cfg["bitrateKbps"]), 2048))));
            if (cfg.ContainsKey("audioEnabled")) pairs.Add(pfxMain + ".AudioEnable=" + (ParseBoolSafe(Convert.ToString(cfg["audioEnabled"]), false) ? "true" : "false"));
            if (cfg.ContainsKey("audioCodec")) pairs.Add(pfxMain + ".Audio.Compression=" + Uri.EscapeDataString(Convert.ToString(cfg["audioCodec"]) ?? "G.711A"));

            if (cfg.ContainsKey("extraEnabled")) pairs.Add(pfxExtra + ".VideoEnable=" + (ParseBoolSafe(Convert.ToString(cfg["extraEnabled"]), true) ? "true" : "false"));
            if (cfg.ContainsKey("extraCodec")) pairs.Add(pfxExtra + ".Video.Compression=" + Uri.EscapeDataString(Convert.ToString(cfg["extraCodec"]) ?? "H.264"));
            if (cfg.ContainsKey("extraResolution"))
            {
                string er = Convert.ToString(cfg["extraResolution"]) ?? "VGA";
                pairs.Add(pfxExtra + ".Video.resolution=" + Uri.EscapeDataString(er));
                int ew; int eh;
                MapResolutionToSize(er, out ew, out eh);
                if (ew > 0 && eh > 0)
                {
                    pairs.Add(pfxExtra + ".Video.Width=" + ew);
                    pairs.Add(pfxExtra + ".Video.Height=" + eh);
                }
            }
            if (cfg.ContainsKey("extraFps")) pairs.Add(pfxExtra + ".Video.FPS=" + Math.Max(1, Math.Min(30, ParseIntSafe(Convert.ToString(cfg["extraFps"]), 10))));
            if (cfg.ContainsKey("extraBitrateControl")) pairs.Add(pfxExtra + ".Video.BitRateControl=" + Uri.EscapeDataString(Convert.ToString(cfg["extraBitrateControl"]) ?? "CBR"));
            if (cfg.ContainsKey("extraBitrateKbps")) pairs.Add(pfxExtra + ".Video.BitRate=" + Math.Max(64, Math.Min(8192, ParseIntSafe(Convert.ToString(cfg["extraBitrateKbps"]), 256))));
            if (cfg.ContainsKey("extraAudioEnabled")) pairs.Add(pfxExtra + ".AudioEnable=" + (ParseBoolSafe(Convert.ToString(cfg["extraAudioEnabled"]), false) ? "true" : "false"));
            if (cfg.ContainsKey("extraAudioCodec")) pairs.Add(pfxExtra + ".Audio.Compression=" + Uri.EscapeDataString(Convert.ToString(cfg["extraAudioCodec"]) ?? "G.711A"));

            if (cfg.ContainsKey("snapshotResolution")) pairs.Add(pfxSnap + ".Video.resolution=" + Uri.EscapeDataString(Convert.ToString(cfg["snapshotResolution"]) ?? "720P"));
            if (cfg.ContainsKey("snapshotQuality")) pairs.Add(pfxSnap + ".Video.Quality=" + Math.Max(1, Math.Min(6, ParseIntSafe(Convert.ToString(cfg["snapshotQuality"]), 4))));
            if (cfg.ContainsKey("snapshotInterval")) pairs.Add(pfxSnap + ".Video.FPS=" + Math.Max(1, Math.Min(10, ParseIntSafe(Convert.ToString(cfg["snapshotInterval"]), 1))));

            string setEncodeUri = "/cgi-bin/configManager.cgi?action=setConfig&" + string.Join("&", pairs.ToArray());
            bool savedEncode = false;
            int resolvedPort = webPort > 0 ? webPort : 80;
            string lastText = string.Empty;
            for (int i = 0; i < ports.Length; i++)
            {
                string txt;
                if (DigestHttpGetText(cleanHost, ports[i], setEncodeUri, safeUser, safePass, 4500, out txt))
                {
                    resolvedPort = ports[i];
                    lastText = txt;
                    if (txt != null && txt.Trim().StartsWith("OK", StringComparison.OrdinalIgnoreCase))
                    {
                        savedEncode = true;
                        break;
                    }
                }
            }

            if (cfg.ContainsKey("osdName"))
            {
                string newName = (Convert.ToString(cfg["osdName"]) ?? string.Empty).Trim();
                if (!string.IsNullOrEmpty(newName))
                {
                    string dummy;
                    DigestHttpGetText(cleanHost, resolvedPort, "/cgi-bin/configManager.cgi?action=setConfig&ChannelTitle[" + chIdx + "].Name=" + Uri.EscapeDataString(newName), safeUser, safePass, 2500, out dummy);
                }
            }

            List<string> osdPairs = new List<string>();
            if (cfg.ContainsKey("osdShowTitle")) osdPairs.Add("VideoWidget[" + chIdx + "].ChannelTitle.EncodeBlend=" + (ParseBoolSafe(Convert.ToString(cfg["osdShowTitle"]), true) ? "true" : "false"));
            if (cfg.ContainsKey("osdShowTime")) osdPairs.Add("VideoWidget[" + chIdx + "].TimeTitle.EncodeBlend=" + (ParseBoolSafe(Convert.ToString(cfg["osdShowTime"]), true) ? "true" : "false"));
            if (osdPairs.Count > 0)
            {
                string dummy;
                DigestHttpGetText(cleanHost, resolvedPort, "/cgi-bin/configManager.cgi?action=setConfig&" + string.Join("&", osdPairs.ToArray()), safeUser, safePass, 2500, out dummy);
            }

            resp["ok"] = savedEncode;
            resp["port"] = resolvedPort;
            if (!savedEncode)
            {
                resp["error"] = string.IsNullOrEmpty(lastText)
                    ? "DVR nao respondeu ao gravar configuracao de Encoder."
                    : ("DVR recusou configuracao: " + lastText.Trim());
            }
            return resp;
        }

        private static string BuildCachedGateAuthHeader(GateStreamSession session, string method, string uri)
        {
            lock (session.Sync)
            {
                if (session.CachedDigestChallenge != null)
                {
                    return BuildDigestAuthHeader(session.CachedDigestChallenge, method, uri, session.Username, session.Password);
                }
                if (!string.IsNullOrEmpty(session.CachedBasicHeader))
                {
                    return session.CachedBasicHeader;
                }
            }
            return null;
        }

        private static void StoreGateAuthChallenge(GateStreamSession session, HttpWebResponse errResp)
        {
            if (errResp == null) return;
            string[] authHeaders = errResp.Headers.GetValues("WWW-Authenticate");
            if (authHeaders == null) return;
            string digestHdr = null;
            string basicHdr = null;
            for (int i = 0; i < authHeaders.Length; i++)
            {
                string h = (authHeaders[i] ?? string.Empty).Trim();
                if (h.StartsWith("Digest", StringComparison.OrdinalIgnoreCase) && digestHdr == null) digestHdr = h;
                else if (h.StartsWith("Basic", StringComparison.OrdinalIgnoreCase) && basicHdr == null) basicHdr = h;
            }
            lock (session.Sync)
            {
                if (digestHdr != null)
                {
                    Dictionary<string, string> challenge = ParseDigestChallengeHeader(digestHdr);
                    if (challenge != null)
                    {
                        session.CachedDigestChallenge = challenge;
                        session.CachedBasicHeader = null;
                        return;
                    }
                }
                if (basicHdr != null)
                {
                    string creds = session.Username + ":" + session.Password;
                    session.CachedBasicHeader = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(creds));
                    session.CachedDigestChallenge = null;
                }
            }
        }

        internal static bool FetchGateSnapshotRaw(string token, out byte[] imgBytes, out string contentType, out string err)
        {
            imgBytes = null;
            contentType = "image/jpeg";
            err = "Sessao de camera expirada.";
            GateStreamSession session = GetGateStreamSession(token);
            if (session == null) return false;

            int[] ports = BuildDvrCandidatePorts(session.ResolvedPort > 0 ? session.ResolvedPort : session.Port);
            int[] subtypes = session.Subtype == 1 ? new int[] { 1, 0 } : new int[] { 0, 1 };

            for (int p = 0; p < ports.Length; p++)
            {
                int port = ports[p];
                for (int s = 0; s < subtypes.Length; s++)
                {
                    string uri = subtypes[s] == 1
                        ? ("/cgi-bin/snapshot.cgi?channel=" + session.Channel + "&subtype=1")
                        : ("/cgi-bin/snapshot.cgi?channel=" + session.Channel);
                    string url = "http://" + session.Host + ":" + port + uri;

                    for (int attempt = 0; attempt < 2; attempt++)
                    {
                        try
                        {
                            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                            req.Method = "GET";
                            req.Timeout = 2800;
                            req.ReadWriteTimeout = 2800;
                            req.AllowAutoRedirect = false;
                            req.KeepAlive = true;
                            string auth = BuildCachedGateAuthHeader(session, "GET", uri);
                            if (!string.IsNullOrEmpty(auth)) req.Headers["Authorization"] = auth;

                            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                            {
                                string ct = resp.ContentType ?? "image/jpeg";
                                byte[] data = ReadWebResponseBytesLimited(resp, 4 * 1024 * 1024);
                                bool looksImg = (ct.IndexOf("image", StringComparison.OrdinalIgnoreCase) >= 0) ||
                                                (data != null && data.Length >= 4 && data[0] == 0xFF && data[1] == 0xD8);
                                if ((int)resp.StatusCode == 200 && looksImg && data != null && data.Length >= 100)
                                {
                                    session.ResolvedPort = port;
                                    imgBytes = data;
                                    contentType = string.IsNullOrEmpty(ct) ? "image/jpeg" : ct;
                                    err = string.Empty;
                                    return true;
                                }
                                err = "Imagem vazia do DVR.";
                                break;
                            }
                        }
                        catch (WebException wex)
                        {
                            HttpWebResponse errResp = wex.Response as HttpWebResponse;
                            if (errResp != null)
                            {
                                try
                                {
                                    if (attempt == 0 && (int)errResp.StatusCode == 401)
                                    {
                                        lock (session.Sync)
                                        {
                                            session.CachedDigestChallenge = null;
                                            session.CachedBasicHeader = null;
                                        }
                                        StoreGateAuthChallenge(session, errResp);
                                        continue;
                                    }
                                    err = "HTTP " + (int)errResp.StatusCode;
                                }
                                finally
                                {
                                    errResp.Close();
                                }
                            }
                            else
                            {
                                err = wex.Message;
                            }
                            break;
                        }
                        catch (Exception ex)
                        {
                            err = ex.Message;
                            break;
                        }
                    }
                }
            }
            return false;
        }

        internal static bool StreamGateMjpeg(string token, NetworkStream clientStream, TcpClient tcpClient, out string failReason)
        {
            failReason = "Sessao de stream invalida ou expirada.";
            GateStreamSession session = GetGateStreamSession(token);
            if (session == null) return false;

            // Encerra qualquer stream anterior dessa mesma sessao para nao pesar no DVR
            AbortGateStreamRequest(session);
            int myGen;
            lock (session.Sync)
            {
                myGen = session.StreamGeneration;
            }

            int[] ports = BuildDvrCandidatePorts(session.ResolvedPort > 0 ? session.ResolvedPort : session.Port);
            int[] subtypes = session.Subtype == 1 ? new int[] { 1, 0 } : new int[] { 0, 1 };

            for (int p = 0; p < ports.Length; p++)
            {
                int port = ports[p];
                for (int s = 0; s < subtypes.Length; s++)
                {
                    string uri = "/cgi-bin/mjpg/video.cgi?channel=" + session.Channel + "&subtype=" + subtypes[s];
                    string url = "http://" + session.Host + ":" + port + uri;

                    for (int attempt = 0; attempt < 2; attempt++)
                    {
                        HttpWebRequest req = null;
                        try
                        {
                            lock (session.Sync)
                            {
                                if (session.StreamGeneration != myGen)
                                {
                                    failReason = "Stream substituido.";
                                    return true;
                                }
                            }
                            req = (HttpWebRequest)WebRequest.Create(url);
                            req.Method = "GET";
                            req.Timeout = 6000;
                            req.ReadWriteTimeout = 20000;
                            req.AllowAutoRedirect = false;
                            req.KeepAlive = false;
                            req.Proxy = null;
                            string auth = BuildCachedGateAuthHeader(session, "GET", uri);
                            if (!string.IsNullOrEmpty(auth)) req.Headers["Authorization"] = auth;

                            lock (session.Sync)
                            {
                                if (session.StreamGeneration != myGen)
                                {
                                    failReason = "Stream substituido.";
                                    return true;
                                }
                                session.ActiveRequest = req;
                            }

                            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                            {
                                string ct = resp.ContentType ?? string.Empty;
                                if ((int)resp.StatusCode != 200 || ct.IndexOf("multipart", StringComparison.OrdinalIgnoreCase) < 0)
                                {
                                    failReason = "DVR nao retornou stream MJPEG (" + ct + ").";
                                    break;
                                }

                                session.ResolvedPort = port;
                                try
                                {
                                    tcpClient.NoDelay = true;
                                    tcpClient.SendTimeout = 10000;
                                    tcpClient.SendBufferSize = 65536;
                                }
                                catch { }

                                string hdr = "HTTP/1.1 200 OK\r\n"
                                    + "Content-Type: " + ct + "\r\n"
                                    + "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n"
                                    + "Pragma: no-cache\r\n"
                                    + "X-Accel-Buffering: no\r\n"
                                    + "Connection: close\r\n\r\n";
                                byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
                                clientStream.Write(hdrBytes, 0, hdrBytes.Length);
                                clientStream.Flush();

                                using (Stream rs = resp.GetResponseStream())
                                {
                                    if (rs == null) return true;
                                    byte[] buf = new byte[16384];
                                    while (true)
                                    {
                                        lock (session.Sync)
                                        {
                                            if (session.StreamGeneration != myGen) break;
                                        }
                                        int read = rs.Read(buf, 0, buf.Length);
                                        if (read <= 0) break;
                                        clientStream.Write(buf, 0, read);
                                        session.ExpiresAtUtc = DateTime.UtcNow.AddMinutes(15);
                                    }
                                }
                                failReason = string.Empty;
                                return true;
                            }
                        }
                        catch (WebException wex)
                        {
                            HttpWebResponse errResp = wex.Response as HttpWebResponse;
                            if (errResp != null)
                            {
                                try
                                {
                                    if (attempt == 0 && (int)errResp.StatusCode == 401)
                                    {
                                        lock (session.Sync)
                                        {
                                            session.CachedDigestChallenge = null;
                                            session.CachedBasicHeader = null;
                                        }
                                        StoreGateAuthChallenge(session, errResp);
                                        continue;
                                    }
                                    failReason = "HTTP " + (int)errResp.StatusCode;
                                }
                                finally
                                {
                                    errResp.Close();
                                }
                            }
                            else
                            {
                                failReason = wex.Message;
                            }
                            break;
                        }
                        catch
                        {
                            // Cliente fechou a aba/pausou ou DVR interrompeu
                            failReason = string.Empty;
                            return true;
                        }
                        finally
                        {
                            lock (session.Sync)
                            {
                                if (session.ActiveRequest == req) session.ActiveRequest = null;
                            }
                        }
                    }
                }
            }
            return false;
        }

        private static int ParseDahuaTimeToSec(string str)
        {
            if (string.IsNullOrEmpty(str)) return -1;
            Match m = Regex.Match(str, @"(\d{2}):(\d{2}):(\d{2})");
            if (!m.Success) return -1;
            return int.Parse(m.Groups[1].Value) * 3600 + int.Parse(m.Groups[2].Value) * 60 + int.Parse(m.Groups[3].Value);
        }

        private static string ParseDahuaDateIso(string str)
        {
            if (string.IsNullOrEmpty(str)) return null;
            Match m = Regex.Match(str, @"(\d{4})-(\d{2})-(\d{2})");
            if (!m.Success) return null;
            return m.Groups[1].Value + "-" + m.Groups[2].Value + "-" + m.Groups[3].Value;
        }

        private static string MapDahuaRecordToType(Dictionary<string, string> rec)
        {
            string[] keys = new string[] { "Flags[0]", "Flags[1]", "Flags[2]", "Events[0]", "Events[1]", "Events[2]", "Event", "Type" };
            List<string> vals = new List<string>();
            for (int i = 0; i < keys.Length; i++)
            {
                string v;
                if (rec.TryGetValue(keys[i], out v) && !string.IsNullOrEmpty(v)) vals.Add(v);
            }
            string joined = string.Join(" ", vals.ToArray()).ToLowerInvariant();
            string filePath;
            if (!rec.TryGetValue("FilePath", out filePath) || filePath == null) filePath = string.Empty;

            if (joined.Contains("alarm") || joined.Contains("io") || Regex.IsMatch(filePath, @"\[A\]", RegexOptions.IgnoreCase)) return "alarm";
            if (joined.Contains("motion") || joined.Contains("md") || Regex.IsMatch(filePath, @"\[M\]", RegexOptions.IgnoreCase)) return "motion";
            if (joined.Contains("ivs") || joined.Contains("smart") || Regex.IsMatch(filePath, @"\[I\]|\[S\]", RegexOptions.IgnoreCase)) return "smart";
            if (joined.Contains("pos") || Regex.IsMatch(filePath, @"\[P\]", RegexOptions.IgnoreCase)) return "pos";
            return "regular";
        }

        private static List<Dictionary<string, string>> ParseDahuaFindItems(string text)
        {
            Dictionary<string, Dictionary<string, string>> items = new Dictionary<string, Dictionary<string, string>>();
            List<string> order = new List<string>();
            if (!string.IsNullOrEmpty(text))
            {
                string[] lines = text.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                for (int i = 0; i < lines.Length; i++)
                {
                    Match im = Regex.Match(lines[i].Trim(), @"^items\[(\d+)\]\.([^=]+)=(.*)$");
                    if (!im.Success) continue;
                    string idx = im.Groups[1].Value;
                    Dictionary<string, string> entry;
                    if (!items.TryGetValue(idx, out entry))
                    {
                        entry = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                        items[idx] = entry;
                        order.Add(idx);
                    }
                    entry[im.Groups[2].Value] = im.Groups[3].Value;
                }
            }
            List<Dictionary<string, string>> result = new List<Dictionary<string, string>>(order.Count);
            for (int i = 0; i < order.Count; i++)
            {
                result.Add(items[order[i]]);
            }
            return result;
        }

        private static bool RunMediaFileFind(string host, int port, string username, string password, int channel, string startStr, string endStr, string extraQuery, int maxBatches, int batchSize, out List<Dictionary<string, string>> collected)
        {
            collected = new List<Dictionary<string, string>>();
            int chZero = Math.Max(0, channel - 1);
            int chOne = Math.Max(1, channel);
            string cacheKey = host + ":" + port;
            int cachedBase = -1;
            lock (DvrChannelBaseCacheLock)
            {
                if (DvrChannelBaseCache.ContainsKey(cacheKey)) cachedBase = DvrChannelBaseCache[cacheKey];
            }
            int[] chCandidates = cachedBase == 1 ? new int[] { chOne, chZero } : new int[] { chZero, chOne };
            string objectId = null;
            try
            {
                string createdText;
                if (!DigestHttpGetText(host, port, "/cgi-bin/mediaFileFind.cgi?action=factory.create", username, password, 3000, out createdText))
                {
                    return false;
                }
                Match m = Regex.Match(createdText, @"result=(\d+)", RegexOptions.IgnoreCase);
                if (!m.Success) return false;
                objectId = m.Groups[1].Value;

                bool findOk = false;
                for (int i = 0; i < chCandidates.Length; i++)
                {
                    int chIdx = chCandidates[i];
                    string startUri = "/cgi-bin/mediaFileFind.cgi?action=findFile&object=" + objectId +
                        "&condition.Channel=" + chIdx +
                        "&condition.StartTime=" + startStr +
                        "&condition.EndTime=" + endStr +
                        (extraQuery ?? string.Empty);
                    string findText;
                    if (DigestHttpGetText(host, port, startUri, username, password, 3500, out findText) &&
                        Regex.IsMatch(findText, @"\bOK\b", RegexOptions.IgnoreCase))
                    {
                        lock (DvrChannelBaseCacheLock)
                        {
                            DvrChannelBaseCache[cacheKey] = (chIdx == chOne) ? 1 : 0;
                        }
                        findOk = true;
                        break;
                    }
                }
                if (!findOk) return true;

                for (int batch = 0; batch < maxBatches; batch++)
                {
                    string nextUri = "/cgi-bin/mediaFileFind.cgi?action=findNextFile&object=" + objectId + "&count=" + batchSize;
                    string nextText;
                    if (!DigestHttpGetText(host, port, nextUri, username, password, 4500, out nextText)) break;
                    Match foundMatch = Regex.Match(nextText, @"found=(\d+)", RegexOptions.IgnoreCase);
                    int foundCount = foundMatch.Success ? int.Parse(foundMatch.Groups[1].Value) : 0;
                    List<Dictionary<string, string>> batchItems = ParseDahuaFindItems(nextText);
                    if (batchItems.Count == 0) break;
                    collected.AddRange(batchItems);
                    if (foundCount == 0 || batchItems.Count < batchSize) break;
                }
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (!string.IsNullOrEmpty(objectId))
                {
                    string dummy;
                    DigestHttpGetText(host, port, "/cgi-bin/mediaFileFind.cgi?action=close&object=" + objectId, username, password, 1000, out dummy);
                    DigestHttpGetText(host, port, "/cgi-bin/mediaFileFind.cgi?action=destroy&object=" + objectId, username, password, 1000, out dummy);
                }
            }
        }

        private class DvrSegmentRecord
        {
            public int StartSec;
            public int EndSec;
            public string Type;
        }

        internal static Dictionary<string, object> ListDvrRecordings(string ip, int webPort, string username, string password, int channel, string date)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string host = (ip ?? string.Empty).Trim();
            string safeDate = (date ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(host) || !Regex.IsMatch(safeDate, @"^\d{4}-\d{2}-\d{2}$"))
            {
                resp["ok"] = false;
                resp["segments"] = new List<object>();
                resp["error"] = "IP ou data ausente.";
                return resp;
            }

            int[] ports = BuildDvrCandidatePorts(webPort);
            string startStr = safeDate + "%2000:00:00";
            string endStr = safeDate + "%2023:59:59";
            string uName = string.IsNullOrEmpty(username) ? "admin" : username;
            string uPass = password ?? string.Empty;
            int ch = channel > 0 ? channel : 1;

            for (int p = 0; p < ports.Length; p++)
            {
                int port = ports[p];
                List<Dictionary<string, string>> allItems = null;
                List<Dictionary<string, string>> dmItems = null;
                bool allOk = false;
                bool dmOk = false;

                using (ManualResetEvent done = new ManualResetEvent(false))
                {
                    int remaining = 2;
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try
                        {
                            List<Dictionary<string, string>> tmp;
                            allOk = RunMediaFileFind(host, port, uName, uPass, ch, startStr, endStr, "&condition.Types[0]=dav", 25, 100, out tmp);
                            allItems = tmp;
                        }
                        finally
                        {
                            if (Interlocked.Decrement(ref remaining) == 0)
                            {
                                try { done.Set(); } catch (ObjectDisposedException) { }
                            }
                        }
                    });
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try
                        {
                            List<Dictionary<string, string>> tmp;
                            dmOk = RunMediaFileFind(host, port, uName, uPass, ch, startStr, endStr, "&condition.Types[0]=dav&condition.Flags[0]=Event&condition.Events[0]=VideoMotion", 25, 100, out tmp);
                            dmItems = tmp;
                        }
                        finally
                        {
                            if (Interlocked.Decrement(ref remaining) == 0)
                            {
                                try { done.Set(); } catch (ObjectDisposedException) { }
                            }
                        }
                    });
                    done.WaitOne(25000);
                }

                if (!allOk) continue;

                if ((allItems == null || allItems.Count == 0) && (!dmOk || dmItems == null || dmItems.Count == 0))
                {
                    using (ManualResetEvent doneFb = new ManualResetEvent(false))
                    {
                        int remainingFb = 2;
                        List<Dictionary<string, string>> allFb = null;
                        List<Dictionary<string, string>> dmFb = null;
                        bool allFbOk = false;
                        bool dmFbOk = false;
                        ThreadPool.QueueUserWorkItem(delegate
                        {
                            try
                            {
                                List<Dictionary<string, string>> tmp;
                                allFbOk = RunMediaFileFind(host, port, uName, uPass, ch, startStr, endStr, string.Empty, 25, 100, out tmp);
                                allFb = tmp;
                            }
                            finally
                            {
                                if (Interlocked.Decrement(ref remainingFb) == 0)
                                {
                                    try { doneFb.Set(); } catch (ObjectDisposedException) { }
                                }
                            }
                        });
                        ThreadPool.QueueUserWorkItem(delegate
                        {
                            try
                            {
                                List<Dictionary<string, string>> tmp;
                                dmFbOk = RunMediaFileFind(host, port, uName, uPass, ch, startStr, endStr, "&condition.Flags[0]=Event&condition.Events[0]=VideoMotion", 25, 100, out tmp);
                                dmFb = tmp;
                            }
                            finally
                            {
                                if (Interlocked.Decrement(ref remainingFb) == 0)
                                {
                                    try { doneFb.Set(); } catch (ObjectDisposedException) { }
                                }
                            }
                        });
                        doneFb.WaitOne(25000);
                        if (allFbOk) allItems = allFb;
                        if (dmFbOk) { dmOk = true; dmItems = dmFb; }
                    }
                }

                HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                List<DvrSegmentRecord> segs = new List<DvrSegmentRecord>();

                if (allItems != null)
                {
                    for (int i = 0; i < allItems.Count; i++)
                    {
                        Dictionary<string, string> rec = allItems[i];
                        string sRaw = rec.ContainsKey("StartTime") ? rec["StartTime"] : string.Empty;
                        string eRaw = rec.ContainsKey("EndTime") ? rec["EndTime"] : string.Empty;
                        int sSec = ParseDahuaTimeToSec(sRaw);
                        int eSec = ParseDahuaTimeToSec(eRaw);
                        if (sSec < 0 || eSec < 0 || eSec <= sSec) continue;
                        string tp = MapDahuaRecordToType(rec);
                        string key = tp + "_" + sSec + "_" + eSec;
                        if (seen.Add(key))
                        {
                            DvrSegmentRecord sr = new DvrSegmentRecord();
                            sr.StartSec = sSec;
                            sr.EndSec = eSec;
                            sr.Type = tp;
                            segs.Add(sr);
                        }
                    }
                }
                if (dmOk && dmItems != null)
                {
                    for (int i = 0; i < dmItems.Count; i++)
                    {
                        Dictionary<string, string> rec = dmItems[i];
                        string sRaw = rec.ContainsKey("StartTime") ? rec["StartTime"] : string.Empty;
                        string eRaw = rec.ContainsKey("EndTime") ? rec["EndTime"] : string.Empty;
                        int sSec = ParseDahuaTimeToSec(sRaw);
                        int eSec = ParseDahuaTimeToSec(eRaw);
                        if (sSec < 0 || eSec < 0 || eSec <= sSec) continue;
                        string key = "motion_" + sSec + "_" + eSec;
                        if (seen.Add(key))
                        {
                            DvrSegmentRecord sr = new DvrSegmentRecord();
                            sr.StartSec = sSec;
                            sr.EndSec = eSec;
                            sr.Type = "motion";
                            segs.Add(sr);
                        }
                    }
                }

                segs.Sort(delegate(DvrSegmentRecord a, DvrSegmentRecord b)
                {
                    return a.StartSec.CompareTo(b.StartSec);
                });

                List<object> outSegs = new List<object>(segs.Count);
                for (int i = 0; i < segs.Count; i++)
                {
                    Dictionary<string, object> d = new Dictionary<string, object>();
                    d["startSec"] = segs[i].StartSec;
                    d["endSec"] = segs[i].EndSec;
                    d["type"] = segs[i].Type;
                    outSegs.Add(d);
                }

                resp["ok"] = true;
                resp["segments"] = outSegs;
                resp["port"] = port;
                return resp;
            }

            resp["ok"] = false;
            resp["segments"] = new List<object>();
            resp["error"] = "Nao foi possivel consultar gravacoes via HTTP CGI no DVR.";
            return resp;
        }

        internal static Dictionary<string, object> ListDvrRecordedDays(string ip, int webPort, string username, string password, int channel, int year, int month)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string host = (ip ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(host) || year < 2000 || year > 2100 || month < 1 || month > 12)
            {
                resp["ok"] = false;
                resp["days"] = new List<string>();
                resp["error"] = "Parametros de mes invalidos.";
                return resp;
            }

            string mm = month.ToString("00");
            string ymPrefix = year.ToString("0000") + "-" + mm + "-";
            int daysInMonth = DateTime.DaysInMonth(year, month);
            int[] ports = BuildDvrCandidatePorts(webPort);
            string monthStart = ymPrefix + "01%2000:00:00";
            string monthEnd = ymPrefix + daysInMonth.ToString("00") + "%2023:59:59";
            string uName = string.IsNullOrEmpty(username) ? "admin" : username;
            string uPass = password ?? string.Empty;
            int ch = channel > 0 ? channel : 1;

            for (int p = 0; p < ports.Length; p++)
            {
                int port = ports[p];
                List<Dictionary<string, string>> quickItems;
                if (!RunMediaFileFind(host, port, uName, uPass, ch, monthStart, monthEnd, string.Empty, 1, 100, out quickItems))
                {
                    continue;
                }

                object daysLock = new object();
                HashSet<string> monthDays = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < quickItems.Count; i++)
                {
                    Dictionary<string, string> rec = quickItems[i];
                    string s1 = rec.ContainsKey("StartTime") ? ParseDahuaDateIso(rec["StartTime"]) : null;
                    string s2 = rec.ContainsKey("EndTime") ? ParseDahuaDateIso(rec["EndTime"]) : null;
                    string s3 = rec.ContainsKey("FilePath") ? ParseDahuaDateIso(rec["FilePath"]) : null;
                    if (s1 != null && s1.StartsWith(ymPrefix, StringComparison.Ordinal)) monthDays.Add(s1);
                    if (s2 != null && s2.StartsWith(ymPrefix, StringComparison.Ordinal)) monthDays.Add(s2);
                    if (s3 != null && s3.StartsWith(ymPrefix, StringComparison.Ordinal)) monthDays.Add(s3);
                }

                DateTime now = DateTime.Now;
                int maxDay;
                if (year == now.Year && month == now.Month) maxDay = Math.Min(daysInMonth, now.Day);
                else if (year > now.Year || (year == now.Year && month > now.Month)) maxDay = 0;
                else maxDay = daysInMonth;

                List<string> toCheck = new List<string>();
                for (int d = 1; d <= maxDay; d++)
                {
                    string iso = ymPrefix + d.ToString("00");
                    if (!monthDays.Contains(iso)) toCheck.Add(iso);
                }

                if (toCheck.Count > 0)
                {
                    int workerCount = Math.Min(4, toCheck.Count);
                    int cursor = -1;
                    int remainingWorkers = workerCount;
                    using (ManualResetEvent done = new ManualResetEvent(false))
                    {
                        for (int w = 0; w < workerCount; w++)
                        {
                            ThreadPool.QueueUserWorkItem(delegate
                            {
                                try
                                {
                                    while (true)
                                    {
                                        int idx = Interlocked.Increment(ref cursor);
                                        if (idx >= toCheck.Count) break;
                                        string iso = toCheck[idx];
                                        List<Dictionary<string, string>> dayItems;
                                        if (RunMediaFileFind(host, port, uName, uPass, ch, iso + "%2000:00:00", iso + "%2023:59:59", string.Empty, 1, 1, out dayItems) && dayItems.Count > 0)
                                        {
                                            lock (daysLock)
                                            {
                                                monthDays.Add(iso);
                                            }
                                        }
                                    }
                                }
                                finally
                                {
                                    if (Interlocked.Decrement(ref remainingWorkers) == 0)
                                    {
                                        try { done.Set(); } catch (ObjectDisposedException) { }
                                    }
                                }
                            });
                        }
                        done.WaitOne(35000);
                    }
                }

                List<string> sortedDays;
                lock (daysLock)
                {
                    sortedDays = new List<string>(monthDays);
                }
                sortedDays.Sort(StringComparer.Ordinal);
                resp["ok"] = true;
                resp["days"] = sortedDays;
                resp["port"] = port;
                return resp;
            }

            resp["ok"] = false;
            resp["days"] = new List<string>();
            resp["error"] = "Nao foi possivel consultar os dias gravados no HD do DVR.";
            return resp;
        }

        internal const string MVideoClipCacheDir = @"C:\MVideoSecurity\gravacoes\_cache";
        internal static readonly string PlaybackCacheToken = GenerateRandomHex(16);
        private static readonly object LoadFileChannelBaseCacheLock = new object();
        private static readonly Dictionary<string, int> LoadFileChannelBaseCache = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        private static string FormatDahuaCliTime(string dateStr, int sec)
        {
            int s = sec;
            if (s < 0) s = 0;
            if (s > 86399) s = 86399;
            int hh = s / 3600;
            int mm = (s % 3600) / 60;
            int ss = s % 60;
            return dateStr + " " + hh.ToString("00") + ":" + mm.ToString("00") + ":" + ss.ToString("00");
        }

        private static readonly object _clipDlLock = new object();
        private static string _clipDlPhase = "idle";
        private static int _clipDlPercent = 0;
        private static long _clipDlBytes = 0;
        private static long _clipDlTotalBytes = 0;
        private static bool _clipDlEstimated = false;

        private static void SetClipDownloadProgress(string phase, int percent, long bytes, long totalBytes, bool estimated)
        {
            lock (_clipDlLock)
            {
                _clipDlPhase = phase ?? "idle";
                _clipDlPercent = Math.Max(0, Math.Min(100, percent));
                _clipDlBytes = Math.Max(0L, bytes);
                _clipDlTotalBytes = Math.Max(0L, totalBytes);
                _clipDlEstimated = estimated;
            }
        }

        internal static Dictionary<string, object> GetClipDownloadProgress()
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            lock (_clipDlLock)
            {
                resp["ok"] = true;
                resp["phase"] = _clipDlPhase;
                resp["percent"] = _clipDlPercent;
                resp["bytes"] = _clipDlBytes;
                resp["totalBytes"] = _clipDlTotalBytes;
                resp["estimated"] = _clipDlEstimated;
            }
            return resp;
        }

        private static bool StreamHttpToFile(string host, int port, string uri, string authHeader, string destPath, int timeoutMs, out int statusCode, out string wwwAuthHeader, out long totalBytes)
        {
            string errDetail;
            return StreamHttpToFile(host, port, uri, authHeader, destPath, timeoutMs, timeoutMs, null, out statusCode, out wwwAuthHeader, out totalBytes, out errDetail);
        }

        private static bool StreamHttpToFile(string host, int port, string uri, string authHeader, string destPath, int connectTimeoutMs, int readWriteTimeoutMs, Action<long, long> onProgress, out int statusCode, out string wwwAuthHeader, out long totalBytes, out string errDetail)
        {
            statusCode = 0;
            wwwAuthHeader = string.Empty;
            totalBytes = 0;
            errDetail = string.Empty;
            if (string.IsNullOrEmpty(host) || host.IndexOfAny(new char[] { '\r', '\n', ' ', '\t', '/', '\\' }) >= 0) return false;
            string url = "http://" + host + ":" + port + uri;

            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "GET";
                req.Timeout = connectTimeoutMs;
                req.ReadWriteTimeout = readWriteTimeoutMs;
                req.AllowAutoRedirect = false;
                req.KeepAlive = false;
                if (!string.IsNullOrEmpty(authHeader))
                {
                    req.Headers["Authorization"] = authHeader;
                }

                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    statusCode = (int)resp.StatusCode;
                    if (statusCode < 200 || statusCode >= 300)
                    {
                        errDetail = "HTTP " + statusCode;
                        return false;
                    }
                    string cType = (resp.ContentType ?? string.Empty).ToLowerInvariant();
                    if (cType.IndexOf("text/html", StringComparison.Ordinal) >= 0 ||
                        cType.IndexOf("text/plain", StringComparison.Ordinal) >= 0 ||
                        cType.IndexOf("application/json", StringComparison.Ordinal) >= 0)
                    {
                        errDetail = "DVR retornou texto (" + cType + ") em vez de video.";
                        return false;
                    }
                    long contentLen = resp.ContentLength;
                    long lastReportTicks = DateTime.UtcNow.Ticks;
                    bool reportedFirst = false;
                    using (Stream rs = resp.GetResponseStream())
                    using (FileStream fs = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None, 262144))
                    {
                        byte[] buf = new byte[262144];
                        int read;
                        while (rs != null && (read = rs.Read(buf, 0, buf.Length)) > 0)
                        {
                            fs.Write(buf, 0, read);
                            totalBytes += read;
                            if (onProgress != null)
                            {
                                long nowTicks = DateTime.UtcNow.Ticks;
                                if (!reportedFirst || (nowTicks - lastReportTicks) >= 1200000L || (contentLen > 0 && totalBytes >= contentLen))
                                {
                                    reportedFirst = true;
                                    lastReportTicks = nowTicks;
                                    try { onProgress(totalBytes, contentLen); } catch { }
                                }
                            }
                            if (contentLen > 0 && totalBytes >= contentLen) break;
                            if (totalBytes > 512L * 1024L * 1024L) break;
                        }
                    }
                    if (onProgress != null && totalBytes > 1024)
                    {
                        try { onProgress(totalBytes, contentLen); } catch { }
                    }
                    if (totalBytes <= 1024)
                    {
                        errDetail = "Resposta vazia do DVR (" + totalBytes + " bytes).";
                        return false;
                    }
                    return true;
                }
            }
            catch (WebException wex)
            {
                if (wex.Status == WebExceptionStatus.Timeout)
                {
                    errDetail = "Tempo esgotado aguardando resposta do DVR.";
                }
                else
                {
                    errDetail = wex.Message;
                }
                HttpWebResponse errResp = wex.Response as HttpWebResponse;
                if (errResp != null)
                {
                    try
                    {
                        statusCode = (int)errResp.StatusCode;
                        errDetail = "HTTP " + statusCode;
                        string[] vals = errResp.Headers.GetValues("WWW-Authenticate");
                        if (vals != null && vals.Length > 0)
                        {
                            string digestPick = null;
                            string basicPick = null;
                            for (int i = 0; i < vals.Length; i++)
                            {
                                string v = (vals[i] ?? string.Empty).Trim();
                                if (v.StartsWith("Digest", StringComparison.OrdinalIgnoreCase) && digestPick == null) digestPick = v;
                                else if (v.StartsWith("Basic", StringComparison.OrdinalIgnoreCase) && basicPick == null) basicPick = v;
                            }
                            wwwAuthHeader = digestPick != null ? digestPick : (basicPick != null ? basicPick : vals[0]);
                        }
                    }
                    finally
                    {
                        errResp.Close();
                    }
                }
                try { if (File.Exists(destPath)) File.Delete(destPath); } catch { }
                return false;
            }
            catch (Exception ex)
            {
                errDetail = ex.Message;
                try { if (File.Exists(destPath)) File.Delete(destPath); } catch { }
                return false;
            }
        }

        private static bool DownloadDvrClipToPath(string host, int webPort, string username, string password, int channel, string dateStr, int startSec, int endSec, int subtype, string destPath, out long bytesOut, out string errorMsg)
        {
            return DownloadDvrClipToPath(host, webPort, username, password, channel, dateStr, startSec, endSec, subtype, destPath, null, out bytesOut, out errorMsg);
        }

        private static bool DownloadDvrClipToPath(string host, int webPort, string username, string password, int channel, string dateStr, int startSec, int endSec, int subtype, string destPath, Action<long, long> onProgress, out long bytesOut, out string errorMsg)
        {
            bytesOut = 0;
            errorMsg = string.Empty;
            int ch1 = channel > 0 ? channel : 1;
            int sub = subtype == 1 ? 1 : 0;
            string startTime = FormatDahuaCliTime(dateStr, startSec);
            string endTime = FormatDahuaCliTime(dateStr, endSec);
            string tmpPath = destPath + ".part_" + DateTime.UtcNow.Ticks;
            int[] candidatePorts = BuildDvrCandidatePorts(webPort);
            string cacheKey = host + ":" + (webPort > 0 ? webPort : 80);
            int cachedBase = -1;
            lock (LoadFileChannelBaseCacheLock)
            {
                if (LoadFileChannelBaseCache.ContainsKey(cacheKey)) cachedBase = LoadFileChannelBaseCache[cacheKey];
            }
            // Intelbras/Dahua loadfile.cgi is 1-BASED (channel=1 -> CAM01), unlike mediaFileFind.cgi
            int[] bases = (cachedBase == 0) ? new int[] { 0, 1 } : new int[] { 1, 0 };

            bool sawAuthFail = false;
            bool sawForbidden = false;
            bool sawNotFound = false;
            bool sawTimeout = false;
            string lastErrDetail = string.Empty;

            try
            {
                for (int pi = 0; pi < candidatePorts.Length; pi++)
                {
                    int p = candidatePorts[pi];
                    for (int bi = 0; bi < bases.Length; bi++)
                    {
                        int baseVal = bases[bi];
                        int chIdx = baseVal == 1 ? ch1 : Math.Max(0, ch1 - 1);
                        string uri = "/cgi-bin/loadfile.cgi?action=startLoad&channel=" + chIdx +
                            "&startTime=" + Uri.EscapeDataString(startTime) +
                            "&endTime=" + Uri.EscapeDataString(endTime) +
                            "&subtype=" + sub;

                        try
                        {
                            int status;
                            string wwwAuth;
                            long bytes;
                            string err1;
                            // Fast 6s/8s timeout on unauthenticated probe so dead ports/auth challenges fail quickly
                            if (StreamHttpToFile(host, p, uri, null, tmpPath, 6000, 8000, onProgress, out status, out wwwAuth, out bytes, out err1))
                            {
                                lock (LoadFileChannelBaseCacheLock)
                                {
                                    LoadFileChannelBaseCache[cacheKey] = baseVal;
                                }
                                if (File.Exists(destPath)) File.Delete(destPath);
                                File.Move(tmpPath, destPath);
                                bytesOut = bytes;
                                return true;
                            }
                            if (!string.IsNullOrEmpty(err1)) lastErrDetail = err1;
                            if (err1 != null && err1.IndexOf("esgotado", StringComparison.OrdinalIgnoreCase) >= 0) sawTimeout = true;

                            if (status == 401 && !string.IsNullOrEmpty(wwwAuth))
                            {
                                string authHeader = null;
                                Dictionary<string, string> challenge = ParseDigestChallengeHeader(wwwAuth);
                                if (challenge != null)
                                {
                                    authHeader = BuildDigestAuthHeader(challenge, "GET", uri, username, password);
                                }
                                else if (wwwAuth.StartsWith("Basic", StringComparison.OrdinalIgnoreCase))
                                {
                                    authHeader = "Basic " + Convert.ToBase64String(Encoding.UTF8.GetBytes(username + ":" + password));
                                }

                                if (!string.IsNullOrEmpty(authHeader))
                                {
                                    int status2;
                                    string wwwAuth2;
                                    long bytes2;
                                    string err2;
                                    if (StreamHttpToFile(host, p, uri, authHeader, tmpPath, 25000, 240000, onProgress, out status2, out wwwAuth2, out bytes2, out err2))
                                    {
                                        lock (LoadFileChannelBaseCacheLock)
                                        {
                                            LoadFileChannelBaseCache[cacheKey] = baseVal;
                                        }
                                        if (File.Exists(destPath)) File.Delete(destPath);
                                        File.Move(tmpPath, destPath);
                                        bytesOut = bytes2;
                                        return true;
                                    }
                                    if (!string.IsNullOrEmpty(err2)) lastErrDetail = err2;
                                    if (status2 == 401) sawAuthFail = true;
                                    if (status2 == 403) sawForbidden = true;
                                    if (status2 == 404) sawNotFound = true;
                                    if (err2 != null && err2.IndexOf("esgotado", StringComparison.OrdinalIgnoreCase) >= 0) sawTimeout = true;
                                }
                            }
                            else if (status == 403)
                            {
                                sawForbidden = true;
                            }
                            else if (status == 404)
                            {
                                sawNotFound = true;
                            }
                        }
                        finally
                        {
                            try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
                        }
                    }
                }
                if (sawAuthFail)
                {
                    errorMsg = "O DVR recusou login/senha (HTTP 401) ao baixar a gravacao.";
                }
                else if (sawForbidden)
                {
                    errorMsg = "Usuario sem permissao de backup/download no DVR (HTTP 403).";
                }
                else if (sawNotFound)
                {
                    errorMsg = "Nenhuma gravacao encontrada no DVR para esse canal e horario (HTTP 404).";
                }
                else if (sawTimeout)
                {
                    errorMsg = "Tempo esgotado aguardando o DVR enviar a gravacao. Tente um trecho menor.";
                }
                else
                {
                    errorMsg = "O DVR nao retornou o arquivo de video via HTTP (loadfile.cgi)" +
                        (!string.IsNullOrEmpty(lastErrDetail) ? ": " + lastErrDetail : ". Verifique se ha gravacao nesse horario e se o usuario tem permissao de backup.");
                }
                return false;
            }
            finally
            {
                try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
            }
        }

        private static bool RunFfmpegProcess(string ffmpegExe, string args, int timeoutMs, out string stderrOut)
        {
            stderrOut = string.Empty;
            StringBuilder errSb = new StringBuilder();
            object errLock = new object();
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = ffmpegExe;
                psi.Arguments = args;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;

                using (Process proc = new Process())
                {
                    proc.StartInfo = psi;
                    proc.OutputDataReceived += delegate { };
                    proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                    {
                        if (!string.IsNullOrEmpty(e.Data))
                        {
                            lock (errLock)
                            {
                                if (errSb.Length < 4096) errSb.AppendLine(e.Data);
                            }
                        }
                    };
                    if (!proc.Start()) return false;
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    bool exited = proc.WaitForExit(timeoutMs);
                    if (!exited)
                    {
                        try { proc.Kill(); } catch { }
                        stderrOut = "Tempo esgotado no FFmpeg.";
                        return false;
                    }
                    lock (errLock)
                    {
                        stderrOut = errSb.ToString().Trim();
                    }
                    return proc.ExitCode == 0;
                }
            }
            catch (Exception ex)
            {
                stderrOut = ex.Message;
                return false;
            }
        }

        private static bool RemuxDavToMp4(string ffmpegExe, string davPath, string mp4Path, out string modeOut, out long bytesOut, out string errorMsg)
        {
            modeOut = string.Empty;
            bytesOut = 0;
            errorMsg = string.Empty;
            string tmpMp4 = mp4Path + ".tmp_" + DateTime.UtcNow.Ticks + ".mp4";
            try
            {
                // 1. Ultra-fast zero-CPU stream copy with genpts & faststart moov atom
                string copyArgs = "-y -hide_banner -loglevel error -fflags +genpts -probesize 5M -analyzeduration 3M -i \"" + davPath + "\" -c:v copy -movflags +faststart -an \"" + tmpMp4 + "\"";
                string errCopy;
                if (RunFfmpegProcess(ffmpegExe, copyArgs, 90000, out errCopy) && File.Exists(tmpMp4))
                {
                    long len = new FileInfo(tmpMp4).Length;
                    if (len > 1024)
                    {
                        if (File.Exists(mp4Path)) File.Delete(mp4Path);
                        File.Move(tmpMp4, mp4Path);
                        modeOut = "copy";
                        bytesOut = len;
                        return true;
                    }
                }
                try { if (File.Exists(tmpMp4)) File.Delete(tmpMp4); } catch { }

                // 2. Fallback: fast H.264 re-encode when DVR outputs non-MP4-compatible stream
                string encArgs = "-y -hide_banner -loglevel error -probesize 10M -analyzeduration 5M -i \"" + davPath + "\" -c:v libx264 -preset ultrafast -crf 26 -pix_fmt yuv420p -movflags +faststart -an \"" + tmpMp4 + "\"";
                string errEnc;
                if (RunFfmpegProcess(ffmpegExe, encArgs, 240000, out errEnc) && File.Exists(tmpMp4))
                {
                    long len = new FileInfo(tmpMp4).Length;
                    if (len > 1024)
                    {
                        if (File.Exists(mp4Path)) File.Delete(mp4Path);
                        File.Move(tmpMp4, mp4Path);
                        modeOut = "transcode";
                        bytesOut = len;
                        return true;
                    }
                }
                errorMsg = !string.IsNullOrEmpty(errEnc) ? "Erro ao converter video para MP4: " + errEnc : "FFmpeg nao gerou um arquivo MP4 valido.";
                return false;
            }
            catch (Exception ex)
            {
                errorMsg = "Erro ao converter video para MP4: " + ex.Message;
                return false;
            }
            finally
            {
                try { if (File.Exists(tmpMp4)) File.Delete(tmpMp4); } catch { }
            }
        }

        internal static Dictionary<string, object> PreparePlaybackMp4(string ip, int webPort, string username, string password, int channel, string dateStr, int startSecIn, int durationSecIn, int subtypeIn)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            try { if (!Directory.Exists(MVideoClipCacheDir)) Directory.CreateDirectory(MVideoClipCacheDir); } catch { }

            string installedDir = GetMVideoInstalledDir();
            string ffmpeg = ResolveFfmpegExe(installedDir);
            if (string.IsNullOrEmpty(ffmpeg))
            {
                resp["ok"] = false;
                resp["needsFfmpeg"] = true;
                resp["error"] = "FFmpeg nao encontrado em C:\\MVideoSecurity\\ffmpeg\\ffmpeg.exe.";
                return resp;
            }

            string host = (ip ?? string.Empty).Trim();
            string safeDate = (dateStr ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(host) || !Regex.IsMatch(safeDate, @"^\d{4}-\d{2}-\d{2}$"))
            {
                resp["ok"] = false;
                resp["error"] = "Parametros invalidos para preparar bloco MP4.";
                return resp;
            }

            string safeHost = Regex.Replace(host, @"[^a-zA-Z0-9_-]", "_");
            int ch = channel > 0 ? channel : 1;
            int subtype = (subtypeIn == 0) ? 0 : 1;
            int startSec = startSecIn;
            if (startSec < 0) startSec = 0;
            if (startSec > 86340) startSec = 86340;
            int durationSec = durationSecIn;
            if (durationSec < 30) durationSec = 120;
            if (durationSec > 600) durationSec = 600;
            int endSec = Math.Min(86399, startSec + durationSec);

            // _c1b marks 1-based loadfile.cgi channel cache
            string filename = safeHost + "_ch" + ch + "_" + safeDate + "_" + startSec + "_" + endSec + "_s" + subtype + "_c1b.mp4";
            string mp4Path = Path.Combine(MVideoClipCacheDir, filename);
            string url = "/api/mvideo/playback-cache/" + Uri.EscapeDataString(filename) + "?t=" + PlaybackCacheToken;

            if (File.Exists(mp4Path))
            {
                long cachedLen = new FileInfo(mp4Path).Length;
                if (cachedLen > 2048)
                {
                    resp["ok"] = true;
                    resp["cached"] = true;
                    resp["url"] = url;
                    resp["filename"] = filename;
                    resp["startSec"] = startSec;
                    resp["endSec"] = endSec;
                    resp["bytes"] = cachedLen;
                    return resp;
                }
            }

            string uName = string.IsNullOrEmpty(username) ? "admin" : username;
            string uPass = password ?? string.Empty;
            string tmpDav = Path.Combine(MVideoClipCacheDir, filename + ".part_" + DateTime.UtcNow.Ticks + ".dav");
            try
            {
                long dlBytes;
                string dlErr;
                bool dlOk = DownloadDvrClipToPath(host, webPort, uName, uPass, ch, safeDate, startSec, endSec, subtype, tmpDav, out dlBytes, out dlErr);
                // Some DVRs only record main stream (subtype=0)
                if (!dlOk && subtype == 1)
                {
                    dlOk = DownloadDvrClipToPath(host, webPort, uName, uPass, ch, safeDate, startSec, endSec, 0, tmpDav, out dlBytes, out dlErr);
                }
                if (!dlOk)
                {
                    resp["ok"] = false;
                    resp["error"] = !string.IsNullOrEmpty(dlErr) ? dlErr : "DVR nao retornou video para esse bloco.";
                    return resp;
                }

                string mode;
                long mp4Bytes;
                string remuxErr;
                if (!RemuxDavToMp4(ffmpeg, tmpDav, mp4Path, out mode, out mp4Bytes, out remuxErr))
                {
                    resp["ok"] = false;
                    resp["error"] = !string.IsNullOrEmpty(remuxErr) ? remuxErr : "Falha ao converter bloco para MP4.";
                    return resp;
                }

                resp["ok"] = true;
                resp["cached"] = false;
                resp["mode"] = mode;
                resp["url"] = url;
                resp["filename"] = filename;
                resp["startSec"] = startSec;
                resp["endSec"] = endSec;
                resp["bytes"] = mp4Bytes;
                return resp;
            }
            finally
            {
                try { if (File.Exists(tmpDav)) File.Delete(tmpDav); } catch { }
            }
        }

        internal static string ExtractQueryParamValue(string queryString, string key)
        {
            if (string.IsNullOrEmpty(queryString) || string.IsNullOrEmpty(key)) return string.Empty;
            string[] pairs = queryString.Split('&');
            for (int i = 0; i < pairs.Length; i++)
            {
                int eq = pairs[i].IndexOf('=');
                if (eq > 0)
                {
                    string k = Uri.UnescapeDataString(pairs[i].Substring(0, eq).Replace('+', ' '));
                    if (string.Equals(k, key, StringComparison.Ordinal))
                    {
                        return Uri.UnescapeDataString(pairs[i].Substring(eq + 1).Replace('+', ' '));
                    }
                }
            }
            return string.Empty;
        }

        internal static bool ConstantTimeEqualsAscii(string a, string b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            int diff = 0;
            for (int i = 0; i < a.Length; i++)
            {
                diff |= a[i] ^ b[i];
            }
            return diff == 0;
        }

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        private static string ShowNativeSaveFileDialog(string title, string defaultFilename, string filterStr, string initialDir)
        {
            string selectedPath = string.Empty;
            Thread staThread = new Thread(delegate()
            {
                IntPtr fgHwnd = GetForegroundWindow();
                uint fgPid;
                uint fgTid = fgHwnd != IntPtr.Zero ? GetWindowThreadProcessId(fgHwnd, out fgPid) : 0;
                uint curTid = GetCurrentThreadId();
                bool attached = false;
                try
                {
                    if (fgTid != 0 && fgTid != curTid)
                    {
                        attached = AttachThreadInput(curTid, fgTid, true);
                    }
                    using (Form owner = new Form())
                    {
                        owner.TopMost = true;
                        owner.StartPosition = FormStartPosition.Manual;
                        owner.Left = -32000;
                        owner.Top = -32000;
                        owner.Width = 1;
                        owner.Height = 1;
                        owner.ShowInTaskbar = false;
                        owner.FormBorderStyle = FormBorderStyle.None;
                        owner.Opacity = 0.01;
                        owner.Show();
                        try
                        {
                            SetForegroundWindow(owner.Handle);
                        }
                        catch { }
                        owner.BringToFront();
                        owner.Activate();

                        using (SaveFileDialog dlg = new SaveFileDialog())
                        {
                            dlg.AutoUpgradeEnabled = true;
                            dlg.RestoreDirectory = true;
                            dlg.Title = string.IsNullOrEmpty(title) ? "Salvar arquivo" : title;
                            dlg.Filter = string.IsNullOrEmpty(filterStr) ? "Todos os arquivos (*.*)|*.*" : filterStr;
                            dlg.FileName = string.IsNullOrEmpty(defaultFilename) ? "arquivo" : Path.GetFileName(defaultFilename);
                            dlg.OverwritePrompt = true;
                            dlg.AddExtension = true;
                            if (!string.IsNullOrEmpty(initialDir))
                            {
                                try { if (!Directory.Exists(initialDir)) Directory.CreateDirectory(initialDir); } catch { }
                                if (Directory.Exists(initialDir)) dlg.InitialDirectory = initialDir;
                            }
                            if (dlg.ShowDialog(owner) == DialogResult.OK)
                            {
                                selectedPath = dlg.FileName ?? string.Empty;
                            }
                        }
                    }
                }
                catch
                {
                    selectedPath = string.Empty;
                }
                finally
                {
                    if (attached)
                    {
                        try { AttachThreadInput(curTid, fgTid, false); } catch { }
                    }
                }
            });
            staThread.SetApartmentState(ApartmentState.STA);
            staThread.IsBackground = true;
            staThread.Start();
            staThread.Join();
            return selectedPath;
        }

        private static string BuildWinFormsFilter(object filtersObj, string defaultExt)
        {
            List<string> parts = new List<string>();
            object[] arr = filtersObj as object[];
            if (arr != null)
            {
                for (int i = 0; i < arr.Length; i++)
                {
                    Dictionary<string, object> f = arr[i] as Dictionary<string, object>;
                    if (f == null) continue;
                    string name = f.ContainsKey("name") ? Convert.ToString(f["name"]) : "Arquivo";
                    object[] exts = f.ContainsKey("extensions") ? (f["extensions"] as object[]) : null;
                    if (exts == null || exts.Length == 0) continue;
                    List<string> patterns = new List<string>();
                    for (int j = 0; j < exts.Length; j++)
                    {
                        string ext = (Convert.ToString(exts[j]) ?? string.Empty).Trim().TrimStart('.');
                        if (!string.IsNullOrEmpty(ext)) patterns.Add("*." + ext);
                    }
                    if (patterns.Count > 0)
                    {
                        string joined = string.Join(";", patterns.ToArray());
                        parts.Add(name.Replace("|", " ") + " (" + joined + ")|" + joined);
                    }
                }
            }
            if (parts.Count == 0 && !string.IsNullOrEmpty(defaultExt))
            {
                string cleanExt = defaultExt.Trim().TrimStart('.');
                parts.Add("Arquivo " + cleanExt.ToUpperInvariant() + " (*." + cleanExt + ")|*." + cleanExt);
            }
            parts.Add("Todos os arquivos (*.*)|*.*");
            return string.Join("|", parts.ToArray());
        }

        internal static Dictionary<string, object> SaveMVideoFileWithDialog(Dictionary<string, object> payload)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string title = payload != null && payload.ContainsKey("title") ? Convert.ToString(payload["title"]) : "Salvar arquivo";
            string defaultName = payload != null && payload.ContainsKey("defaultFilename") ? Path.GetFileName(Convert.ToString(payload["defaultFilename"])) : ("mvideo_" + DateTime.UtcNow.Ticks + ".png");
            if (string.IsNullOrEmpty(defaultName)) defaultName = "mvideo_" + DateTime.UtcNow.Ticks + ".png";

            string ext = Path.GetExtension(defaultName);
            string filterStr = BuildWinFormsFilter(payload != null && payload.ContainsKey("filters") ? payload["filters"] : null, ext);
            string initDir = string.Equals(ext, ".png", StringComparison.OrdinalIgnoreCase)
                ? @"C:\MVideoSecurity\snapshots"
                : @"C:\MVideoSecurity\gravacoes";

            string chosenPath = ShowNativeSaveFileDialog(title, defaultName, filterStr, initDir);
            if (string.IsNullOrEmpty(chosenPath))
            {
                resp["ok"] = false;
                resp["canceled"] = true;
                return resp;
            }

            try
            {
                byte[] fileBytes = null;
                if (payload != null && payload.ContainsKey("dataUrl") && payload["dataUrl"] != null)
                {
                    string dataUrl = Convert.ToString(payload["dataUrl"]);
                    int commaIdx = dataUrl.IndexOf(',');
                    string b64 = commaIdx >= 0 ? dataUrl.Substring(commaIdx + 1) : dataUrl;
                    fileBytes = Convert.FromBase64String(b64);
                }
                else if (payload != null && payload.ContainsKey("base64") && payload["base64"] != null)
                {
                    fileBytes = Convert.FromBase64String(Convert.ToString(payload["base64"]));
                }
                if (fileBytes == null || fileBytes.Length == 0)
                {
                    resp["ok"] = false;
                    resp["error"] = "Conteudo do arquivo vazio.";
                    return resp;
                }
                string parentDir = Path.GetDirectoryName(chosenPath);
                if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir)) Directory.CreateDirectory(parentDir);
                File.WriteAllBytes(chosenPath, fileBytes);
                resp["ok"] = true;
                resp["filePath"] = chosenPath;
                resp["bytes"] = fileBytes.Length;
                return resp;
            }
            catch (Exception ex)
            {
                resp["ok"] = false;
                resp["error"] = "Falha ao salvar arquivo no disco: " + ex.Message;
                return resp;
            }
        }

        internal static Dictionary<string, object> DownloadDvrClipWithDialog(Dictionary<string, object> payload)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string host = payload != null && payload.ContainsKey("ip") ? (Convert.ToString(payload["ip"]) ?? string.Empty).Trim() : string.Empty;
            int wPort = payload != null && payload.ContainsKey("webPort") ? ToIntOrDefault(payload["webPort"], 80) : 80;
            string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
            string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
            int ch = payload != null && payload.ContainsKey("channel") ? ToIntOrDefault(payload["channel"], 1) : 1;
            string dateStr = payload != null && payload.ContainsKey("date") ? (Convert.ToString(payload["date"]) ?? string.Empty).Trim() : string.Empty;
            int startSec = payload != null && payload.ContainsKey("startSec") ? ToIntOrDefault(payload["startSec"], 0) : 0;
            int endSec = payload != null && payload.ContainsKey("endSec") ? ToIntOrDefault(payload["endSec"], startSec + 60) : (startSec + 60);
            int subtype = payload != null && payload.ContainsKey("subtype") ? ToIntOrDefault(payload["subtype"], 0) : 0;
            string defaultName = payload != null && payload.ContainsKey("defaultFilename") ? Path.GetFileName(Convert.ToString(payload["defaultFilename"])) : ("backup_dvr_" + DateTime.UtcNow.Ticks + ".mp4");
            if (string.IsNullOrEmpty(defaultName)) defaultName = "backup_dvr_" + DateTime.UtcNow.Ticks + ".mp4";

            if (string.IsNullOrEmpty(host) || !Regex.IsMatch(dateStr, @"^\d{4}-\d{2}-\d{2}$") || endSec <= startSec)
            {
                resp["ok"] = false;
                resp["error"] = "Parametros invalidos para baixar video do DVR.";
                return resp;
            }

            SetClipDownloadProgress("waiting_dialog", 0, 0, 0, false);
            string filterStr = "Video MP4 (*.mp4)|*.mp4|Video Original DVR (*.dav)|*.dav|Todos os arquivos (*.*)|*.*";
            string chosenPath = ShowNativeSaveFileDialog("Salvar video do DVR", defaultName, filterStr, @"C:\MVideoSecurity\gravacoes");
            if (string.IsNullOrEmpty(chosenPath))
            {
                SetClipDownloadProgress("idle", 0, 0, 0, false);
                resp["ok"] = false;
                resp["canceled"] = true;
                return resp;
            }

            try { if (!Directory.Exists(MVideoClipCacheDir)) Directory.CreateDirectory(MVideoClipCacheDir); } catch { }
            string tmpDav = Path.Combine(MVideoClipCacheDir, "export_" + DateTime.UtcNow.Ticks + ".dav");
            int durSec = Math.Max(1, endSec - startSec);
            long estimatedTotal = Math.Max(512L * 1024L, (long)durSec * (subtype == 1 ? 65000L : 140000L));
            Action<long, long> progressCb = delegate(long readBytes, long contentLen)
            {
                if (contentLen > 0)
                {
                    int pct = (int)Math.Min(90L, (readBytes * 90L) / contentLen);
                    SetClipDownloadProgress("downloading", pct, readBytes, contentLen, false);
                }
                else
                {
                    int pct = (int)Math.Min(88L, (readBytes * 88L) / Math.Max(estimatedTotal, readBytes + 131072L));
                    SetClipDownloadProgress("downloading", Math.Max(2, pct), readBytes, 0, true);
                }
            };

            try
            {
                long dlBytes;
                string dlErr;
                SetClipDownloadProgress("downloading", 2, 0, 0, true);
                if (!DownloadDvrClipToPath(host, wPort, string.IsNullOrEmpty(uName) ? "admin" : uName, uPass ?? string.Empty, ch, dateStr, startSec, endSec, subtype, tmpDav, progressCb, out dlBytes, out dlErr))
                {
                    if (subtype == 0)
                    {
                        SetClipDownloadProgress("downloading", 2, 0, 0, true);
                        if (!DownloadDvrClipToPath(host, wPort, string.IsNullOrEmpty(uName) ? "admin" : uName, uPass ?? string.Empty, ch, dateStr, startSec, endSec, 1, tmpDav, progressCb, out dlBytes, out dlErr))
                        {
                            SetClipDownloadProgress("idle", 0, 0, 0, false);
                            resp["ok"] = false;
                            resp["error"] = !string.IsNullOrEmpty(dlErr) ? dlErr : "Falha ao baixar video do DVR.";
                            return resp;
                        }
                    }
                    else
                    {
                        SetClipDownloadProgress("idle", 0, 0, 0, false);
                        resp["ok"] = false;
                        resp["error"] = !string.IsNullOrEmpty(dlErr) ? dlErr : "Falha ao baixar video do DVR.";
                        return resp;
                    }
                }

                string parentDir = Path.GetDirectoryName(chosenPath);
                if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir)) Directory.CreateDirectory(parentDir);

                bool wantsMp4 = string.Equals(Path.GetExtension(chosenPath), ".mp4", StringComparison.OrdinalIgnoreCase);
                if (wantsMp4)
                {
                    string installedDir = GetMVideoInstalledDir();
                    string ffmpeg = ResolveFfmpegExe(installedDir);
                    if (!string.IsNullOrEmpty(ffmpeg))
                    {
                        SetClipDownloadProgress("converting", 93, dlBytes, dlBytes, false);
                        string modeOut;
                        long mp4Bytes;
                        string remuxErr;
                        if (RemuxDavToMp4(ffmpeg, tmpDav, chosenPath, out modeOut, out mp4Bytes, out remuxErr))
                        {
                            SetClipDownloadProgress("done", 100, mp4Bytes, mp4Bytes, false);
                            resp["ok"] = true;
                            resp["filePath"] = chosenPath;
                            resp["bytes"] = mp4Bytes;
                            resp["format"] = "mp4";
                            return resp;
                        }
                    }
                    // Fallback: save raw .dav with matching name so user does not lose the downloaded recording
                    string davFallback = Path.ChangeExtension(chosenPath, ".dav");
                    if (File.Exists(davFallback)) File.Delete(davFallback);
                    File.Move(tmpDav, davFallback);
                    long fbBytes = new FileInfo(davFallback).Length;
                    SetClipDownloadProgress("done", 100, fbBytes, fbBytes, false);
                    resp["ok"] = true;
                    resp["filePath"] = davFallback;
                    resp["bytes"] = fbBytes;
                    resp["format"] = "dav";
                    return resp;
                }

                if (File.Exists(chosenPath)) File.Delete(chosenPath);
                File.Move(tmpDav, chosenPath);
                long finalBytes = new FileInfo(chosenPath).Length;
                SetClipDownloadProgress("done", 100, finalBytes, finalBytes, false);
                resp["ok"] = true;
                resp["filePath"] = chosenPath;
                resp["bytes"] = finalBytes;
                resp["format"] = "dav";
                return resp;
            }
            catch (Exception ex)
            {
                resp["ok"] = false;
                resp["error"] = "Falha ao salvar video do DVR: " + ex.Message;
                return resp;
            }
            finally
            {
                try { if (File.Exists(tmpDav)) File.Delete(tmpDav); } catch { }
            }
        }

        internal static Dictionary<string, object> PrepareDvrClipExport(Dictionary<string, object> payload)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            string host = payload != null && payload.ContainsKey("ip") ? (Convert.ToString(payload["ip"]) ?? string.Empty).Trim() : string.Empty;
            int wPort = payload != null && payload.ContainsKey("webPort") ? ToIntOrDefault(payload["webPort"], 80) : 80;
            string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
            string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
            int ch = payload != null && payload.ContainsKey("channel") ? ToIntOrDefault(payload["channel"], 1) : 1;
            string dateStr = payload != null && payload.ContainsKey("date") ? (Convert.ToString(payload["date"]) ?? string.Empty).Trim() : string.Empty;
            int startSec = payload != null && payload.ContainsKey("startSec") ? ToIntOrDefault(payload["startSec"], 0) : 0;
            int endSec = payload != null && payload.ContainsKey("endSec") ? ToIntOrDefault(payload["endSec"], startSec + 60) : (startSec + 60);
            int subtype = payload != null && payload.ContainsKey("subtype") ? ToIntOrDefault(payload["subtype"], 0) : 0;
            string formatReq = payload != null && payload.ContainsKey("format") ? (Convert.ToString(payload["format"]) ?? "mp4").Trim().ToLowerInvariant() : "mp4";
            bool wantsMp4 = !string.Equals(formatReq, "dav", StringComparison.OrdinalIgnoreCase);

            if (string.IsNullOrEmpty(host) || !Regex.IsMatch(dateStr, @"^\d{4}-\d{2}-\d{2}$") || endSec <= startSec)
            {
                resp["ok"] = false;
                resp["error"] = "Parametros invalidos para baixar video do DVR.";
                return resp;
            }
            if ((endSec - startSec) > 1800)
            {
                resp["ok"] = false;
                resp["error"] = "Intervalo maximo permitido por exportacao: 30 minutos.";
                return resp;
            }

            try { if (!Directory.Exists(MVideoClipCacheDir)) Directory.CreateDirectory(MVideoClipCacheDir); } catch { }
            string safeHost = Regex.Replace(host, @"[^a-zA-Z0-9_-]", "_");
            string baseFile = "exp_" + safeHost + "_ch" + ch + "_" + dateStr + "_" + startSec + "_" + endSec + "_" + DateTime.UtcNow.Ticks;
            string tmpDav = Path.Combine(MVideoClipCacheDir, baseFile + ".dav");
            int durSec = Math.Max(1, endSec - startSec);
            long estimatedTotal = Math.Max(512L * 1024L, (long)durSec * (subtype == 1 ? 65000L : 140000L));
            Action<long, long> progressCb = delegate(long readBytes, long contentLen)
            {
                if (contentLen > 0)
                {
                    int pct = (int)Math.Min(90L, (readBytes * 90L) / contentLen);
                    SetClipDownloadProgress("downloading", Math.Max(1, pct), readBytes, contentLen, false);
                }
                else
                {
                    int pct = (int)Math.Min(88L, (readBytes * 88L) / Math.Max(estimatedTotal, readBytes + 131072L));
                    SetClipDownloadProgress("downloading", Math.Max(2, pct), readBytes, 0, true);
                }
            };

            try
            {
                long dlBytes;
                string dlErr;
                SetClipDownloadProgress("connecting", 1, 0, 0, true);
                if (!DownloadDvrClipToPath(host, wPort, string.IsNullOrEmpty(uName) ? "admin" : uName, uPass ?? string.Empty, ch, dateStr, startSec, endSec, subtype, tmpDav, progressCb, out dlBytes, out dlErr))
                {
                    if (subtype == 0)
                    {
                        SetClipDownloadProgress("connecting", 2, 0, 0, true);
                        if (!DownloadDvrClipToPath(host, wPort, string.IsNullOrEmpty(uName) ? "admin" : uName, uPass ?? string.Empty, ch, dateStr, startSec, endSec, 1, tmpDav, progressCb, out dlBytes, out dlErr))
                        {
                            SetClipDownloadProgress("idle", 0, 0, 0, false);
                            resp["ok"] = false;
                            resp["error"] = !string.IsNullOrEmpty(dlErr) ? dlErr : "Falha ao baixar video do DVR.";
                            return resp;
                        }
                    }
                    else
                    {
                        SetClipDownloadProgress("idle", 0, 0, 0, false);
                        resp["ok"] = false;
                        resp["error"] = !string.IsNullOrEmpty(dlErr) ? dlErr : "Falha ao baixar video do DVR.";
                        return resp;
                    }
                }

                if (wantsMp4)
                {
                    string installedDir = GetMVideoInstalledDir();
                    string ffmpeg = ResolveFfmpegExe(installedDir);
                    if (!string.IsNullOrEmpty(ffmpeg))
                    {
                        string mp4Name = baseFile + ".mp4";
                        string mp4Path = Path.Combine(MVideoClipCacheDir, mp4Name);
                        SetClipDownloadProgress("converting", 92, dlBytes, dlBytes, false);
                        string modeOut;
                        long mp4Bytes;
                        string remuxErr;
                        if (RemuxDavToMp4(ffmpeg, tmpDav, mp4Path, out modeOut, out mp4Bytes, out remuxErr))
                        {
                            try { if (File.Exists(tmpDav)) File.Delete(tmpDav); } catch { }
                            SetClipDownloadProgress("done", 98, mp4Bytes, mp4Bytes, false);
                            resp["ok"] = true;
                            resp["url"] = "/api/mvideo/playback-cache/" + Uri.EscapeDataString(mp4Name) + "?t=" + PlaybackCacheToken;
                            resp["filename"] = mp4Name;
                            resp["bytes"] = mp4Bytes;
                            resp["format"] = "mp4";
                            return resp;
                        }
                    }
                }

                string davName = Path.GetFileName(tmpDav);
                long finalBytes = new FileInfo(tmpDav).Length;
                SetClipDownloadProgress("done", 98, finalBytes, finalBytes, false);
                resp["ok"] = true;
                resp["url"] = "/api/mvideo/playback-cache/" + Uri.EscapeDataString(davName) + "?t=" + PlaybackCacheToken;
                resp["filename"] = davName;
                resp["bytes"] = finalBytes;
                resp["format"] = "dav";
                tmpDav = string.Empty;
                return resp;
            }
            catch (Exception ex)
            {
                SetClipDownloadProgress("idle", 0, 0, 0, false);
                resp["ok"] = false;
                resp["error"] = "Falha ao preparar video do DVR: " + ex.Message;
                return resp;
            }
            finally
            {
                if (!string.IsNullOrEmpty(tmpDav))
                {
                    try { if (File.Exists(tmpDav)) File.Delete(tmpDav); } catch { }
                }
            }
        }

        internal static Dictionary<string, object> GetMVideoAppInfo()
        {
            string installedDir = GetMVideoInstalledDir();
            Dictionary<string, object> folders = new Dictionary<string, object>();
            folders["root"] = @"C:\MVideoSecurity";
            folders["dados"] = MVideoDataDir;
            folders["atualizacoes"] = @"C:\MVideoSecurity\atualizacoes";
            folders["gravacoes"] = @"C:\MVideoSecurity\gravacoes";
            folders["snapshots"] = @"C:\MVideoSecurity\snapshots";
            folders["backups"] = @"C:\MVideoSecurity\backups";
            folders["executavel"] = @"C:\MVideoSecurity\executavel";
            folders["go2rtc"] = @"C:\MVideoSecurity\go2rtc";
            folders["ffmpeg"] = @"C:\MVideoSecurity\ffmpeg";
            folders["activeDist"] = MVideoUpdatesDistDir;

            Dictionary<string, object> info = new Dictionary<string, object>();
            info["isDesktop"] = true;
            info["version"] = "1.5.4";
            info["isAsar"] = false;
            info["engineSupportsHotSwap"] = true;
            info["embeddedMode"] = true;
            info["folders"] = folders;
            info["go2rtcPort"] = Go2RtcPort;
            info["go2rtcExeFound"] = !string.IsNullOrEmpty(ResolveGo2RtcExe(installedDir));
            info["ffmpegExeFound"] = !string.IsNullOrEmpty(ResolveFfmpegExe(installedDir));
            info["usingOverride"] = File.Exists(Path.Combine(MVideoUpdatesDistDir, "index.html"));
            return info;
        }

        internal static Dictionary<string, object> GetLocalNetworkInterfacesList()
        {
            List<object> list = new List<object>();
            try
            {
                System.Net.NetworkInformation.NetworkInterface[] nics = System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces();
                for (int i = 0; i < nics.Length; i++)
                {
                    System.Net.NetworkInformation.NetworkInterface nic = nics[i];
                    if (nic.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Loopback) continue;
                    System.Net.NetworkInformation.IPInterfaceProperties props = nic.GetIPProperties();
                    for (int j = 0; j < props.UnicastAddresses.Count; j++)
                    {
                        System.Net.NetworkInformation.UnicastIPAddressInformation uni = props.UnicastAddresses[j];
                        if (uni.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                        string ip = uni.Address.ToString();
                        string mask = uni.IPv4Mask != null ? uni.IPv4Mask.ToString() : "255.255.255.0";
                        Dictionary<string, object> item = new Dictionary<string, object>();
                        item["name"] = nic.Name;
                        item["address"] = ip;
                        item["netmask"] = mask;
                        string[] parts = ip.Split('.');
                        item["subnet"] = parts.Length == 4 ? (parts[0] + "." + parts[1] + "." + parts[2]) : ip;
                        list.Add(item);
                    }
                }
            }
            catch
            {
                // Ignora erro de enumeração
            }
            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["ok"] = true;
            resp["interfaces"] = list;
            return resp;
        }

        [DllImport("iphlpapi.dll", ExactSpelling = true)]
        private static extern int SendARP(uint DestIP, uint SrcIP, byte[] pMacAddr, ref int PhyAddrLen);

        private static string FormatPhysicalAddress(byte[] bytes)
        {
            if (bytes == null || bytes.Length != 6) return "-";
            bool allZero = true;
            bool allFf = true;
            for (int i = 0; i < 6; i++)
            {
                if (bytes[i] != 0) allZero = false;
                if (bytes[i] != 255) allFf = false;
            }
            if (allZero || allFf) return "-";
            return string.Format("{0:X2}:{1:X2}:{2:X2}:{3:X2}:{4:X2}:{5:X2}",
                bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
        }

        private static uint IpToUintBigEndian(IPAddress ip)
        {
            byte[] b = ip.GetAddressBytes();
            return ((uint)b[0] << 24) | ((uint)b[1] << 16) | ((uint)b[2] << 8) | (uint)b[3];
        }

        private static string UintBigEndianToIp(uint val)
        {
            return ((val >> 24) & 255) + "." + ((val >> 16) & 255) + "." + ((val >> 8) & 255) + "." + (val & 255);
        }

        private static int CountMaskBits(IPAddress mask)
        {
            if (mask == null || mask.AddressFamily != AddressFamily.InterNetwork) return 24;
            byte[] b = mask.GetAddressBytes();
            int bits = 0;
            for (int i = 0; i < b.Length; i++)
            {
                int v = b[i];
                for (int k = 7; k >= 0; k--)
                {
                    if ((v & (1 << k)) != 0) bits++;
                }
            }
            return (bits >= 8 && bits <= 32) ? bits : 24;
        }

        private static string GetMacViaSendArp(IPAddress ip)
        {
            try
            {
                byte[] ipBytes = ip.GetAddressBytes();
                uint destIp = BitConverter.ToUInt32(ipBytes, 0);
                byte[] mac = new byte[6];
                int len = mac.Length;
                int res = SendARP(destIp, 0, mac, ref len);
                if (res == 0 && len == 6)
                {
                    return FormatPhysicalAddress(mac);
                }
            }
            catch
            {
                // Ignora falha individual de ARP
            }
            return "-";
        }

        private static bool ProbeTcpPortFast(IPAddress ip, int port, int timeoutMs)
        {
            TcpClient client = null;
            try
            {
                client = new TcpClient();
                IAsyncResult ar = client.BeginConnect(ip, port, null, null);
                bool signaled = ar.AsyncWaitHandle.WaitOne(timeoutMs, false);
                if (!signaled)
                {
                    return false;
                }
                client.EndConnect(ar);
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (client != null)
                {
                    try { client.Close(); } catch { }
                }
            }
        }

        private static string ResolveHostnameWithTimeout(IPAddress ip, int timeoutMs)
        {
            string ipStr = ip.ToString();
            try
            {
                IAsyncResult ar = Dns.BeginGetHostEntry(ip, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(timeoutMs, false))
                {
                    return "-";
                }
                IPHostEntry entry = Dns.EndGetHostEntry(ar);
                if (entry != null && !string.IsNullOrEmpty(entry.HostName))
                {
                    string h = entry.HostName.Trim().TrimEnd('.');
                    if (!string.IsNullOrEmpty(h) && !string.Equals(h, ipStr, StringComparison.OrdinalIgnoreCase))
                    {
                        return h;
                    }
                }
            }
            catch
            {
                // Sem registro DNS/NetBIOS reverso
            }
            return "-";
        }

        internal static Dictionary<string, object> GetMScannerInterfaces()
        {
            List<object> list = new List<object>();
            try
            {
                System.Net.NetworkInformation.NetworkInterface[] nics = System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces();
                for (int i = 0; i < nics.Length; i++)
                {
                    System.Net.NetworkInformation.NetworkInterface nic = nics[i];
                    if (nic.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Loopback) continue;
                    if (nic.NetworkInterfaceType == System.Net.NetworkInformation.NetworkInterfaceType.Tunnel) continue;

                    System.Net.NetworkInformation.IPInterfaceProperties props = nic.GetIPProperties();
                    string gwStr = string.Empty;
                    for (int g = 0; g < props.GatewayAddresses.Count; g++)
                    {
                        IPAddress ga = props.GatewayAddresses[g].Address;
                        if (ga != null && ga.AddressFamily == AddressFamily.InterNetwork && !ga.Equals(IPAddress.Any))
                        {
                            gwStr = ga.ToString();
                            break;
                        }
                    }

                    List<string> dnsList = new List<string>();
                    for (int d = 0; d < props.DnsAddresses.Count; d++)
                    {
                        IPAddress da = props.DnsAddresses[d];
                        if (da != null && da.AddressFamily == AddressFamily.InterNetwork)
                        {
                            dnsList.Add(da.ToString());
                        }
                    }

                    string nicMac = "-";
                    try
                    {
                        byte[] mb = nic.GetPhysicalAddress().GetAddressBytes();
                        nicMac = FormatPhysicalAddress(mb);
                    }
                    catch { }

                    for (int j = 0; j < props.UnicastAddresses.Count; j++)
                    {
                        System.Net.NetworkInformation.UnicastIPAddressInformation uni = props.UnicastAddresses[j];
                        if (uni.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                        string ip = uni.Address.ToString();
                        if (ip.StartsWith("169.254.", StringComparison.Ordinal)) continue;

                        IPAddress maskObj = uni.IPv4Mask != null ? uni.IPv4Mask : IPAddress.Parse("255.255.255.0");
                        int prefixLen = CountMaskBits(maskObj);
                        uint ipU = IpToUintBigEndian(uni.Address);
                        uint maskU = IpToUintBigEndian(maskObj);
                        uint netU = ipU & maskU;
                        string cidr = UintBigEndianToIp(netU) + "/" + prefixLen;

                        string rangeStr;
                        if (prefixLen >= 22)
                        {
                            int hostBits = 32 - prefixLen;
                            uint total = (uint)(1 << hostBits);
                            uint startU = total > 2 ? (netU + 1) : netU;
                            uint endU = total > 2 ? (netU + total - 2) : (netU + total - 1);
                            rangeStr = UintBigEndianToIp(startU) + "-" + UintBigEndianToIp(endU);
                        }
                        else
                        {
                            uint net24 = ipU & 0xFFFFFF00u;
                            rangeStr = UintBigEndianToIp(net24 + 1) + "-" + UintBigEndianToIp(net24 + 254);
                        }

                        Dictionary<string, object> item = new Dictionary<string, object>();
                        item["id"] = "nic-" + i + "-" + j;
                        item["name"] = nic.Name;
                        item["interfaceName"] = nic.Name + (string.IsNullOrEmpty(nic.Description) ? string.Empty : " · " + nic.Description);
                        item["localIp"] = ip;
                        item["mask"] = maskObj.ToString();
                        item["prefixLength"] = prefixLen;
                        item["cidr"] = cidr;
                        item["range"] = rangeStr;
                        item["gateway"] = string.IsNullOrEmpty(gwStr) ? "-" : gwStr;
                        item["dns"] = dnsList.Count > 0 ? string.Join(" / ", dnsList.ToArray()) : "-";
                        item["mac"] = nicMac;
                        item["machineName"] = Environment.MachineName;
                        list.Add(item);
                    }
                }
            }
            catch
            {
                // Ignora erro de enumeração
            }

            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["ok"] = true;
            resp["machineName"] = Environment.MachineName;
            resp["interfaces"] = list;
            return resp;
        }

        private class ScannerPortDef
        {
            public int Port;
            public string Protocol;
            public string Label;
            public string UrlScheme;
        }

        private static readonly ScannerPortDef[] MScannerPorts = new ScannerPortDef[]
        {
            new ScannerPortDef { Port = 22, Protocol = "TCP", Label = "SSH", UrlScheme = null },
            new ScannerPortDef { Port = 23, Protocol = "TCP", Label = "Telnet", UrlScheme = null },
            new ScannerPortDef { Port = 80, Protocol = "TCP", Label = "HTTP", UrlScheme = "http" },
            new ScannerPortDef { Port = 443, Protocol = "TCP", Label = "HTTPS", UrlScheme = "https" },
            new ScannerPortDef { Port = 445, Protocol = "TCP", Label = "SMB", UrlScheme = null },
            new ScannerPortDef { Port = 554, Protocol = "TCP", Label = "RTSP", UrlScheme = null },
            new ScannerPortDef { Port = 3389, Protocol = "TCP", Label = "RDP", UrlScheme = null },
            new ScannerPortDef { Port = 5060, Protocol = "TCP", Label = "SIP", UrlScheme = null },
            new ScannerPortDef { Port = 8080, Protocol = "TCP", Label = "HTTP-Alt", UrlScheme = "http" },
            new ScannerPortDef { Port = 8291, Protocol = "TCP", Label = "WinBox", UrlScheme = null },
            new ScannerPortDef { Port = 8443, Protocol = "TCP", Label = "HTTPS-Alt", UrlScheme = "https" },
            new ScannerPortDef { Port = 9100, Protocol = "TCP", Label = "RAW", UrlScheme = null },
            new ScannerPortDef { Port = 37777, Protocol = "TCP", Label = "Intelbras", UrlScheme = null }
        };

        private static readonly int[] MScannerQuickProbePorts = new int[] { 80, 443, 445, 22, 3389, 554, 8080, 8443, 37777 };

        internal static Dictionary<string, object> ScanMScannerBatch(Dictionary<string, object> payload)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            List<IPAddress> validIps = new List<IPAddress>();
            if (payload != null && payload.ContainsKey("ips") && payload["ips"] is object[])
            {
                object[] rawIps = (object[])payload["ips"];
                for (int i = 0; i < rawIps.Length && validIps.Count < 64; i++)
                {
                    string s = (Convert.ToString(rawIps[i]) ?? string.Empty).Trim();
                    IPAddress ipObj;
                    if (!string.IsNullOrEmpty(s) &&
                        IPAddress.TryParse(s, out ipObj) &&
                        ipObj.AddressFamily == AddressFamily.InterNetwork &&
                        string.Equals(ipObj.ToString(), s, StringComparison.Ordinal))
                    {
                        validIps.Add(ipObj);
                    }
                }
            }

            if (validIps.Count == 0)
            {
                resp["ok"] = false;
                resp["devices"] = new List<object>();
                resp["error"] = "Nenhum endereco IPv4 valido informado.";
                return resp;
            }

            // Collect real local PC IPs, MACs, and gateways
            Dictionary<string, string> localMacs = new Dictionary<string, string>(StringComparer.Ordinal);
            HashSet<string> gatewayIps = new HashSet<string>(StringComparer.Ordinal);
            try
            {
                System.Net.NetworkInformation.NetworkInterface[] nics = System.Net.NetworkInformation.NetworkInterface.GetAllNetworkInterfaces();
                for (int i = 0; i < nics.Length; i++)
                {
                    System.Net.NetworkInformation.NetworkInterface nic = nics[i];
                    if (nic.OperationalStatus != System.Net.NetworkInformation.OperationalStatus.Up) continue;
                    string nicMac = "-";
                    try { nicMac = FormatPhysicalAddress(nic.GetPhysicalAddress().GetAddressBytes()); } catch { }
                    System.Net.NetworkInformation.IPInterfaceProperties props = nic.GetIPProperties();
                    for (int j = 0; j < props.UnicastAddresses.Count; j++)
                    {
                        IPAddress a = props.UnicastAddresses[j].Address;
                        if (a != null && a.AddressFamily == AddressFamily.InterNetwork)
                        {
                            localMacs[a.ToString()] = nicMac;
                        }
                    }
                    for (int g = 0; g < props.GatewayAddresses.Count; g++)
                    {
                        IPAddress ga = props.GatewayAddresses[g].Address;
                        if (ga != null && ga.AddressFamily == AddressFamily.InterNetwork && !ga.Equals(IPAddress.Any))
                        {
                            gatewayIps.Add(ga.ToString());
                        }
                    }
                }
            }
            catch { }

            Dictionary<string, object>[] results = new Dictionary<string, object>[validIps.Count];
            int nextIndex = -1;
            int workerCount = Math.Min(16, validIps.Count);
            Thread[] workers = new Thread[workerCount];
            string nowTime = DateTime.Now.ToString("HH:mm:ss");
            string localHostName = Environment.MachineName;

            for (int w = 0; w < workerCount; w++)
            {
                workers[w] = new Thread(delegate()
                {
                    while (true)
                    {
                        int idx = Interlocked.Increment(ref nextIndex);
                        if (idx >= validIps.Count) break;

                        IPAddress targetIp = validIps[idx];
                        string ipStr = targetIp.ToString();
                        bool isLocal = localMacs.ContainsKey(ipStr);
                        bool isGateway = gatewayIps.Contains(ipStr);

                        bool pingOk = false;
                        long latencyMs = -1;
                        int ttl = 0;
                        if (isLocal)
                        {
                            pingOk = true;
                            latencyMs = 0;
                            ttl = 128;
                        }
                        else
                        {
                            try
                            {
                                using (System.Net.NetworkInformation.Ping pinger = new System.Net.NetworkInformation.Ping())
                                {
                                    System.Net.NetworkInformation.PingReply reply = pinger.Send(targetIp, 450);
                                    if (reply != null && reply.Status == System.Net.NetworkInformation.IPStatus.Success)
                                    {
                                        pingOk = true;
                                        latencyMs = reply.RoundtripTime;
                                        ttl = reply.Options != null ? reply.Options.Ttl : 0;
                                    }
                                }
                            }
                            catch { }
                        }

                        string macStr = isLocal ? localMacs[ipStr] : GetMacViaSendArp(targetIp);
                        bool hasMac = !string.IsNullOrEmpty(macStr) && macStr != "-";

                        List<object> openPorts = new List<object>();
                        bool alive = isLocal || pingOk || hasMac;

                        if (alive)
                        {
                            for (int pi = 0; pi < MScannerPorts.Length; pi++)
                            {
                                ScannerPortDef def = MScannerPorts[pi];
                                if (ProbeTcpPortFast(targetIp, def.Port, 160))
                                {
                                    Dictionary<string, object> pObj = new Dictionary<string, object>();
                                    pObj["port"] = def.Port;
                                    pObj["protocol"] = def.Protocol;
                                    pObj["label"] = def.Label;
                                    if (!string.IsNullOrEmpty(def.UrlScheme)) pObj["urlScheme"] = def.UrlScheme;
                                    openPorts.Add(pObj);
                                }
                            }
                        }
                        else
                        {
                            // Even if ICMP and ARP were blocked/missed (e.g. routed VLAN or firewall), probe key TCP ports
                            for (int qi = 0; qi < MScannerQuickProbePorts.Length; qi++)
                            {
                                int qPort = MScannerQuickProbePorts[qi];
                                if (ProbeTcpPortFast(targetIp, qPort, 120))
                                {
                                    alive = true;
                                    break;
                                }
                            }
                            if (alive)
                            {
                                macStr = GetMacViaSendArp(targetIp);
                                hasMac = !string.IsNullOrEmpty(macStr) && macStr != "-";
                                for (int pi = 0; pi < MScannerPorts.Length; pi++)
                                {
                                    ScannerPortDef def = MScannerPorts[pi];
                                    if (ProbeTcpPortFast(targetIp, def.Port, 160))
                                    {
                                        Dictionary<string, object> pObj = new Dictionary<string, object>();
                                        pObj["port"] = def.Port;
                                        pObj["protocol"] = def.Protocol;
                                        pObj["label"] = def.Label;
                                        if (!string.IsNullOrEmpty(def.UrlScheme)) pObj["urlScheme"] = def.UrlScheme;
                                        openPorts.Add(pObj);
                                    }
                                }
                            }
                        }

                        string hostname = "-";
                        if (isLocal)
                        {
                            hostname = localHostName;
                        }
                        else if (alive)
                        {
                            hostname = ResolveHostnameWithTimeout(targetIp, 350);
                        }

                        Dictionary<string, object> dev = new Dictionary<string, object>();
                        dev["ip"] = ipStr;
                        dev["status"] = alive ? "used" : "free";
                        dev["hostname"] = hostname;
                        dev["mac"] = hasMac ? macStr : "-";
                        if (alive && latencyMs >= 0) dev["latencyMs"] = latencyMs;
                        else dev["latencyMs"] = null;
                        if (alive && ttl > 0) dev["ttl"] = ttl;
                        else dev["ttl"] = null;
                        dev["openPorts"] = openPorts;
                        dev["lastSeen"] = alive ? nowTime : null;
                        dev["isGateway"] = isGateway;
                        dev["isLocalHost"] = isLocal;
                        results[idx] = dev;
                    }
                });
                workers[w].IsBackground = true;
                workers[w].Start();
            }

            for (int w = 0; w < workerCount; w++)
            {
                workers[w].Join();
            }

            List<object> outDevices = new List<object>(results.Length);
            for (int i = 0; i < results.Length; i++)
            {
                if (results[i] != null) outDevices.Add(results[i]);
            }

            resp["ok"] = true;
            resp["devices"] = outDevices;
            return resp;
        }

        internal static bool OpenMVideoFolder(string folderKey, out string errorMsg)
        {
            errorMsg = string.Empty;
            string target = @"C:\MVideoSecurity";
            string k = (folderKey ?? string.Empty).Trim().ToLowerInvariant();
            if (k == "dados") target = MVideoDataDir;
            else if (k == "atualizacoes") target = @"C:\MVideoSecurity\atualizacoes";
            else if (k == "gravacoes") target = @"C:\MVideoSecurity\gravacoes";
            else if (k == "snapshots") target = @"C:\MVideoSecurity\snapshots";
            else if (k == "backups") target = @"C:\MVideoSecurity\backups";
            else if (k == "executavel") target = @"C:\MVideoSecurity\executavel";
            else if (k == "go2rtc") target = @"C:\MVideoSecurity\go2rtc";
            else if (k == "ffmpeg") target = @"C:\MVideoSecurity\ffmpeg";
            else if (k == "activedist" || k == "active_dist") target = MVideoUpdatesDistDir;

            try
            {
                Directory.CreateDirectory(target);
                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + target + "\"") { UseShellExecute = false });
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = "Nao foi possivel abrir a pasta: " + ex.Message;
                return false;
            }
        }
    }

    internal sealed class EmbeddedWebServer
    {
        private readonly string _rootDir;
        private readonly string _fullRoot;
        public readonly int Port;

        private TcpListener _v4Listener;
        private TcpListener _v6Listener;
        private volatile bool _running;
        private long _lastRequestTicks;

        public EmbeddedWebServer(string rootDir, int port)
        {
            _rootDir = rootDir;
            _fullRoot = Path.GetFullPath(rootDir).TrimEnd('\\') + "\\";
            Port = port;
            _lastRequestTicks = DateTime.UtcNow.Ticks;
        }

        public void TouchActivity()
        {
            Interlocked.Exchange(ref _lastRequestTicks, DateTime.UtcNow.Ticks);
        }

        public double GetIdleSeconds()
        {
            long ticks = Interlocked.Read(ref _lastRequestTicks);
            return (DateTime.UtcNow - new DateTime(ticks, DateTimeKind.Utc)).TotalSeconds;
        }

        public bool TryStart()
        {
            try
            {
                _v4Listener = new TcpListener(IPAddress.Loopback, Port);
                _v4Listener.Start();
            }
            catch
            {
                return false;
            }

            try
            {
                _v6Listener = new TcpListener(IPAddress.IPv6Loopback, Port);
                _v6Listener.Start();
            }
            catch
            {
                _v6Listener = null;
            }

            _running = true;
            TouchActivity();

            Thread t4 = new Thread(new ThreadStart(delegate { AcceptLoop(_v4Listener); }));
            t4.IsBackground = true;
            t4.Start();

            if (_v6Listener != null)
            {
                Thread t6 = new Thread(new ThreadStart(delegate { AcceptLoop(_v6Listener); }));
                t6.IsBackground = true;
                t6.Start();
            }

            return true;
        }

        private void AcceptLoop(TcpListener listener)
        {
            while (_running && listener != null)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(new WaitCallback(HandleClientState), client);
                }
                catch
                {
                    if (!_running) break;
                    Thread.Sleep(50);
                }
            }
        }

        private void HandleClientState(object state)
        {
            TcpClient client = state as TcpClient;
            if (client != null)
            {
                HandleClient(client);
            }
        }

        private static bool IsLoopbackOrigin(string originHeader)
        {
            if (string.IsNullOrEmpty(originHeader)) return true;
            try
            {
                Uri uri = new Uri(originHeader.Trim());
                if (!string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
                string h = uri.Host.ToLowerInvariant();
                return h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]";
            }
            catch
            {
                return false;
            }
        }

        private static string ExtractBearerToken(string authHeader)
        {
            if (string.IsNullOrEmpty(authHeader)) return string.Empty;
            string prefix = "Bearer ";
            if (authHeader.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                return authHeader.Substring(prefix.Length).Trim();
            }
            return string.Empty;
        }

        private static string SanitizeHeaderText(string value, int maxLen)
        {
            string clean = (value ?? string.Empty).Replace("\r", " ").Replace("\n", " ").Trim();
            if (clean.Length > maxLen) clean = clean.Substring(0, maxLen);
            return clean;
        }

        private static bool IsAllowedAttachmentMime(string mimeType)
        {
            if (string.IsNullOrEmpty(mimeType)) return false;
            return Regex.IsMatch(
                mimeType.Trim(),
                "^(application/pdf|image/(jpeg|png|webp|gif)|video/(mp4|webm|quicktime|3gpp|x-msvideo|ogg))$",
                RegexOptions.IgnoreCase
            );
        }

        private static string DefaultExtensionForMime(string mimeType)
        {
            string m = (mimeType ?? string.Empty).Trim().ToLowerInvariant();
            if (m == "application/pdf") return ".pdf";
            if (m == "image/jpeg") return ".jpg";
            if (m == "image/png") return ".png";
            if (m == "image/webp") return ".webp";
            if (m == "image/gif") return ".gif";
            if (m == "video/mp4") return ".mp4";
            if (m == "video/webm") return ".webm";
            if (m == "video/quicktime") return ".mov";
            if (m == "video/3gpp") return ".3gp";
            if (m == "video/x-msvideo") return ".avi";
            if (m == "video/ogg") return ".ogv";
            return ".bin";
        }

        private static string SanitizeAttachmentFilename(string value, string mimeType, int index)
        {
            string rawName = string.Empty;
            try
            {
                rawName = Path.GetFileName(value ?? string.Empty);
            }
            catch
            {
                rawName = string.Empty;
            }
            char[] invalid = Path.GetInvalidFileNameChars();
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < rawName.Length; i++)
            {
                char ch = rawName[i];
                if (ch == '\r' || ch == '\n' || ch == '"' || Array.IndexOf(invalid, ch) >= 0)
                {
                    sb.Append('_');
                }
                else
                {
                    sb.Append(ch);
                }
            }
            string ext = DefaultExtensionForMime(mimeType);
            string safe = sb.ToString().Trim();
            if (string.IsNullOrEmpty(safe))
            {
                safe = "anexo-ti-" + (index + 1).ToString() + ext;
            }
            if (!Regex.IsMatch(safe, "\\.[a-zA-Z0-9]{2,5}$"))
            {
                safe += ext;
            }
            return safe;
        }

        private static void SendJson(NetworkStream ns, int statusCode, Dictionary<string, object> obj, bool headOnly)
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            byte[] data = Encoding.UTF8.GetBytes(js.Serialize(obj));
            SendResponse(ns, statusCode, "application/json; charset=utf-8", data, headOnly);
        }

        private static void SendJsonError(NetworkStream ns, int statusCode, string message, bool headOnly)
        {
            Dictionary<string, object> err = new Dictionary<string, object>();
            err["error"] = message;
            SendJson(ns, statusCode, err, headOnly);
        }

        private void HandleClient(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 30000;
                    client.SendTimeout = 30000;
                    using (NetworkStream ns = client.GetStream())
                    {
                        string requestLine = ReadLineAscii(ns);
                        if (string.IsNullOrEmpty(requestLine)) return;

                        int contentLength = 0;
                        string authHeader = string.Empty;
                        string originHeader = string.Empty;
                        string rangeHeader = string.Empty;
                        // Consome cabeçalhos até linha em branco
                        while (true)
                        {
                            string hdr = ReadLineAscii(ns);
                            if (string.IsNullOrEmpty(hdr)) break;
                            if (hdr.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int parsedLen;
                                if (int.TryParse(hdr.Substring(15).Trim(), out parsedLen) && parsedLen > 0)
                                {
                                    contentLength = parsedLen;
                                }
                            }
                            else if (hdr.StartsWith("Authorization:", StringComparison.OrdinalIgnoreCase))
                            {
                                authHeader = hdr.Substring(14).Trim();
                            }
                            else if (hdr.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                            {
                                originHeader = hdr.Substring(7).Trim();
                            }
                            else if (hdr.StartsWith("Range:", StringComparison.OrdinalIgnoreCase))
                            {
                                rangeHeader = hdr.Substring(6).Trim();
                            }
                        }

                        string[] parts = requestLine.Split(' ');
                        string method = parts.Length > 0 ? parts[0].ToUpperInvariant() : "GET";
                        string rawTarget = parts.Length > 1 ? parts[1] : "/";

                        string queryString = string.Empty;
                        int qIdx = rawTarget.IndexOf('?');
                        if (qIdx >= 0)
                        {
                            queryString = rawTarget.Substring(qIdx + 1);
                            rawTarget = rawTarget.Substring(0, qIdx);
                        }

                        TouchActivity();

                        if (string.Equals(rawTarget, "/__local_heartbeat", StringComparison.OrdinalIgnoreCase))
                        {
                            SendResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":true}"), method == "HEAD");
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/email-config", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "GET" && method != "HEAD")
                            {
                                SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, method == "HEAD");
                                return;
                            }

                            bool configured;
                            string senderEmail;
                            string unusedPass;
                            Program.LoadLocalSmtpConfig(out configured, out senderEmail, out unusedPass);
                            Dictionary<string, object> cfgResp = new Dictionary<string, object>();
                            cfgResp["configured"] = configured;
                            cfgResp["senderEmail"] = senderEmail;
                            cfgResp["source"] = "local_dpapi";
                            SendJson(ns, 200, cfgResp, method == "HEAD");
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/local-smtp-config", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "POST")
                            {
                                SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, method == "HEAD");
                                return;
                            }
                            if (contentLength <= 0 || contentLength > 16384)
                            {
                                SendJsonError(ns, 400, "Dados de configuracao invalidos.", false);
                                return;
                            }

                            byte[] cfgBytes = ReadExactBytes(ns, contentLength);
                            string cfgJson = Encoding.UTF8.GetString(cfgBytes);
                            JavaScriptSerializer cfgJs = new JavaScriptSerializer();
                            Dictionary<string, object> cfgPayload = cfgJs.DeserializeObject(cfgJson) as Dictionary<string, object>;
                            if (cfgPayload == null)
                            {
                                SendJsonError(ns, 400, "Formato JSON invalido.", false);
                                return;
                            }

                            string action = cfgPayload.ContainsKey("action") ? (Convert.ToString(cfgPayload["action"]) ?? string.Empty).Trim().ToLowerInvariant() : string.Empty;
                            if (action == "clear")
                            {
                                Program.ClearLocalSmtpConfig();
                                Dictionary<string, object> cleared = new Dictionary<string, object>();
                                cleared["configured"] = false;
                                cleared["senderEmail"] = "gestaotimp@gmail.com";
                                cleared["source"] = "local_dpapi";
                                SendJson(ns, 200, cleared, false);
                                return;
                            }

                            string nextSender = cfgPayload.ContainsKey("senderEmail") ? (Convert.ToString(cfgPayload["senderEmail"]) ?? string.Empty).Trim() : string.Empty;
                            string rawPass = cfgPayload.ContainsKey("appPassword") ? (Convert.ToString(cfgPayload["appPassword"]) ?? string.Empty) : string.Empty;
                            string cleanPass = Regex.Replace(rawPass, "\\s+", "").Trim();

                            if (!Program.IsValidEmailAddress(nextSender))
                            {
                                SendJsonError(ns, 400, "Informe um e-mail remetente valido (ex.: gestaotimp@gmail.com).", false);
                                return;
                            }
                            if (cleanPass.Length < 8 || cleanPass.Length > 128)
                            {
                                SendJsonError(ns, 400, "Informe uma Senha de App valida (16 caracteres do Google).", false);
                                return;
                            }

                            Program.SaveLocalSmtpConfig(nextSender, cleanPass);
                            Dictionary<string, object> savedResp = new Dictionary<string, object>();
                            savedResp["configured"] = true;
                            savedResp["senderEmail"] = nextSender;
                            savedResp["source"] = "local_dpapi";
                            SendJson(ns, 200, savedResp, false);
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/send-email", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "POST")
                            {
                                SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, method == "HEAD");
                                return;
                            }

                            bool smtpConfigured;
                            string smtpSender;
                            string smtpPass;
                            Program.LoadLocalSmtpConfig(out smtpConfigured, out smtpSender, out smtpPass);
                            if (!smtpConfigured)
                            {
                                SendJsonError(ns, 503, "Envio direto ainda nao configurado neste PC. Informe a Senha de App do Google logo abaixo.", false);
                                return;
                            }

                            const int MaxEmailBodyBytes = 30 * 1024 * 1024;
                            if (contentLength <= 0 || contentLength > MaxEmailBodyBytes)
                            {
                                SendJsonError(ns, 413, "Tamanho da requisicao invalido ou acima de 30 MB.", false);
                                return;
                            }

                            byte[] reqBytes = ReadExactBytes(ns, contentLength);
                            string reqJson = Encoding.UTF8.GetString(reqBytes);
                            JavaScriptSerializer mailJs = new JavaScriptSerializer();
                            mailJs.MaxJsonLength = 35 * 1024 * 1024;
                            Dictionary<string, object> mailPayload = mailJs.DeserializeObject(reqJson) as Dictionary<string, object>;
                            if (mailPayload == null)
                            {
                                SendJsonError(ns, 400, "Corpo JSON invalido.", false);
                                return;
                            }

                            object[] rawTo = mailPayload.ContainsKey("to") ? mailPayload["to"] as object[] : null;
                            if (rawTo == null || rawTo.Length == 0 || rawTo.Length > 20)
                            {
                                SendJsonError(ns, 400, "Informe entre 1 e 20 destinatarios validos.", false);
                                return;
                            }

                            List<string> validRecipients = new List<string>();
                            for (int i = 0; i < rawTo.Length; i++)
                            {
                                string rec = (Convert.ToString(rawTo[i]) ?? string.Empty).Trim();
                                if (!Program.IsValidEmailAddress(rec))
                                {
                                    SendJsonError(ns, 400, "E-mail de destino invalido: " + (string.IsNullOrEmpty(rec) ? "(vazio)" : rec), false);
                                    return;
                                }
                                if (!validRecipients.Contains(rec))
                                {
                                    validRecipients.Add(rec);
                                }
                            }

                            string subjectRaw = mailPayload.ContainsKey("subject") ? Convert.ToString(mailPayload["subject"]) : string.Empty;
                            string subject = SanitizeHeaderText(subjectRaw, 200);
                            if (string.IsNullOrEmpty(subject))
                            {
                                SendJsonError(ns, 400, "Assunto do e-mail e obrigatorio.", false);
                                return;
                            }

                            string htmlBody = mailPayload.ContainsKey("htmlBody") ? (Convert.ToString(mailPayload["htmlBody"]) ?? string.Empty) : string.Empty;
                            if (string.IsNullOrEmpty(htmlBody.Trim()) || htmlBody.Length > 200000)
                            {
                                SendJsonError(ns, 400, "Corpo do e-mail invalido ou muito grande.", false);
                                return;
                            }

                            object[] rawAttachments = mailPayload.ContainsKey("attachments") ? mailPayload["attachments"] as object[] : null;
                            if (rawAttachments == null || rawAttachments.Length == 0 || rawAttachments.Length > 10)
                            {
                                SendJsonError(ns, 400, "Envie entre 1 e 10 anexos validos.", false);
                                return;
                            }

                            List<PreparedMimeAttachment> preparedAttachments = new List<PreparedMimeAttachment>();
                            long totalAttachmentBytes = 0;
                            try
                            {
                                for (int i = 0; i < rawAttachments.Length; i++)
                                {
                                    Dictionary<string, object> attObj = rawAttachments[i] as Dictionary<string, object>;
                                    if (attObj == null)
                                    {
                                        SendJsonError(ns, 400, "Anexo invalido.", false);
                                        return;
                                    }
                                    string mimeType = attObj.ContainsKey("mimeType") ? (Convert.ToString(attObj["mimeType"]) ?? string.Empty).Trim().ToLowerInvariant() : string.Empty;
                                    string filename = attObj.ContainsKey("filename") ? (Convert.ToString(attObj["filename"]) ?? string.Empty) : string.Empty;
                                    string contentB64 = attObj.ContainsKey("contentBase64") ? (Convert.ToString(attObj["contentBase64"]) ?? string.Empty) : string.Empty;
                                    if (!IsAllowedAttachmentMime(mimeType) || string.IsNullOrEmpty(contentB64))
                                    {
                                        SendJsonError(ns, 400, "Apenas PDFs, imagens e videos suportados sao permitidos.", false);
                                        return;
                                    }
                                    byte[] fileBytes;
                                    try
                                    {
                                        fileBytes = Convert.FromBase64String(contentB64);
                                    }
                                    catch
                                    {
                                        SendJsonError(ns, 400, "Conteudo base64 do anexo invalido.", false);
                                        return;
                                    }
                                    if (fileBytes.Length == 0 || fileBytes.Length > 15 * 1024 * 1024)
                                    {
                                        SendJsonError(ns, 400, "Anexo vazio ou acima de 15 MB.", false);
                                        return;
                                    }
                                    totalAttachmentBytes += fileBytes.Length;
                                    if (totalAttachmentBytes > 20 * 1024 * 1024)
                                    {
                                        SendJsonError(ns, 400, "Tamanho total dos anexos excede 20 MB.", false);
                                        return;
                                    }

                                    PreparedMimeAttachment pa = new PreparedMimeAttachment();
                                    pa.FileName = SanitizeAttachmentFilename(filename, mimeType, i);
                                    pa.MimeType = mimeType;
                                    pa.Data = fileBytes;
                                    preparedAttachments.Add(pa);
                                }

                                string messageId = SendGmailDirectTlsWithFallback(
                                    smtpSender,
                                    smtpPass,
                                    validRecipients,
                                    subject,
                                    htmlBody,
                                    preparedAttachments
                                );

                                Dictionary<string, object> sentResp = new Dictionary<string, object>();
                                sentResp["messageId"] = messageId;
                                sentResp["senderEmail"] = smtpSender;
                                SendJson(ns, 200, sentResp, false);
                            }
                            catch (Exception ex)
                            {
                                string detail = ex.Message ?? string.Empty;
                                string innerMsg = string.Empty;
                                Exception curInner = ex.InnerException;
                                int depth = 0;
                                while (curInner != null && depth < 3)
                                {
                                    if (!string.IsNullOrEmpty(curInner.Message))
                                    {
                                        innerMsg = string.IsNullOrEmpty(innerMsg)
                                            ? curInner.Message
                                            : (innerMsg + " -> " + curInner.Message);
                                    }
                                    curInner = curInner.InnerException;
                                    depth++;
                                }
                                string combined = detail + " " + innerMsg;
                                if (combined.IndexOf("5.7.0", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("5.7.8", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("5.7.9", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("535", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("534", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("Authentication", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("Username and Password", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("BadCredentials", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    combined.IndexOf("Application-specific password", StringComparison.OrdinalIgnoreCase) >= 0)
                                {
                                    SendJsonError(ns, 401, "Falha de autenticacao no Gmail SMTP para " + smtpSender + ". Confira se a Senha de App foi criada logado nessa mesma conta (nao na conta pessoal) e sem bloqueio de seguranca no Gmail. Resposta do Google: " + detail, false);
                                }
                                else
                                {
                                    string fullCause = string.IsNullOrEmpty(innerMsg) ? detail : (detail + " | Causa: " + innerMsg);
                                    SendJsonError(ns, 502, "Falha no envio SMTP direto (" + fullCause + ").", false);
                                }
                            }
                            return;
                        }

                        if (rawTarget.StartsWith("/api/backup/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, method == "HEAD");
                                return;
                            }

                            const string backupDir = @"C:\Backup Gestao Ti";
                            JavaScriptSerializer backupJs = new JavaScriptSerializer();
                            backupJs.MaxJsonLength = 32 * 1024 * 1024;

                            try
                            {
                                if (!Directory.Exists(backupDir))
                                {
                                    Directory.CreateDirectory(backupDir);
                                }
                            }
                            catch (Exception exDir)
                            {
                                SendJsonError(ns, 500, "Nao foi possivel criar a pasta C:\\Backup Gestao Ti: " + exDir.Message, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/backup/status", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "GET")
                                {
                                    SendJsonError(ns, 405, "Metodo invalido.", method == "HEAD");
                                    return;
                                }
                                try
                                {
                                    DirectoryInfo di = new DirectoryInfo(backupDir);
                                    FileInfo[] files = di.GetFiles("*.json");
                                    Array.Sort(files, delegate(FileInfo a, FileInfo b) {
                                        return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc);
                                    });
                                    List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
                                    foreach (FileInfo fi in files)
                                    {
                                        Dictionary<string, object> item = new Dictionary<string, object>();
                                        item["filename"] = fi.Name;
                                        item["sizeBytes"] = fi.Length;
                                        item["createdAt"] = fi.LastWriteTimeUtc.ToString("o");
                                        list.Add(item);
                                    }
                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = true;
                                    resp["folder"] = backupDir;
                                    resp["files"] = list;
                                    SendJson(ns, 200, resp, false);
                                }
                                catch (Exception exList)
                                {
                                    SendJsonError(ns, 500, "Falha ao listar backups em C:\\Backup Gestao Ti: " + exList.Message, false);
                                }
                                return;
                            }

                            if (method != "POST")
                            {
                                SendJsonError(ns, 405, "Metodo invalido.", false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/backup/open-folder", StringComparison.OrdinalIgnoreCase))
                            {
                                try
                                {
                                    Process.Start("explorer.exe", backupDir);
                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = true;
                                    resp["folder"] = backupDir;
                                    SendJson(ns, 200, resp, false);
                                }
                                catch (Exception exOpen)
                                {
                                    SendJsonError(ns, 500, "Nao foi possivel abrir C:\\Backup Gestao Ti: " + exOpen.Message, false);
                                }
                                return;
                            }

                            if (contentLength <= 0 || contentLength > 25 * 1024 * 1024)
                            {
                                SendJsonError(ns, 400, "Corpo da requisicao invalido ou acima do limite (25 MB).", false);
                                return;
                            }

                            byte[] reqBytes = ReadExactBytes(ns, contentLength);
                            if (reqBytes == null || reqBytes.Length == 0)
                            {
                                SendJsonError(ns, 400, "Falha ao ler dados da requisicao.", false);
                                return;
                            }

                            Dictionary<string, object> reqPayload;
                            try
                            {
                                reqPayload = backupJs.DeserializeObject(Encoding.UTF8.GetString(reqBytes)) as Dictionary<string, object>;
                            }
                            catch
                            {
                                reqPayload = null;
                            }
                            if (reqPayload == null || !reqPayload.ContainsKey("filename"))
                            {
                                SendJsonError(ns, 400, "Parametro filename obrigatorio.", false);
                                return;
                            }

                            string rawFileName = Convert.ToString(reqPayload["filename"]) ?? string.Empty;
                            string safeFileName = Path.GetFileName(rawFileName.Trim());
                            if (string.IsNullOrEmpty(safeFileName) ||
                                !string.Equals(safeFileName, rawFileName.Trim(), StringComparison.Ordinal) ||
                                !Regex.IsMatch(safeFileName, @"^[a-zA-Z0-9._-]+\.json$", RegexOptions.IgnoreCase))
                            {
                                SendJsonError(ns, 400, "Nome de arquivo de backup invalido.", false);
                                return;
                            }

                            string baseDirFull = Path.GetFullPath(backupDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                            string targetFull = Path.GetFullPath(Path.Combine(backupDir, safeFileName));
                            if (!targetFull.StartsWith(baseDirFull, StringComparison.OrdinalIgnoreCase))
                            {
                                SendJsonError(ns, 400, "Caminho fora da pasta permitida.", false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/backup/save", StringComparison.OrdinalIgnoreCase))
                            {
                                if (!reqPayload.ContainsKey("content"))
                                {
                                    SendJsonError(ns, 400, "Conteudo do backup ausente.", false);
                                    return;
                                }
                                string content = Convert.ToString(reqPayload["content"]) ?? string.Empty;
                                int keepLast = 20;
                                if (reqPayload.ContainsKey("keepLast"))
                                {
                                    try { keepLast = Math.Max(1, Math.Min(100, Convert.ToInt32(reqPayload["keepLast"]))); } catch { keepLast = 20; }
                                }
                                try
                                {
                                    File.WriteAllText(targetFull, content, Encoding.UTF8);

                                    DirectoryInfo di = new DirectoryInfo(backupDir);
                                    FileInfo[] files = di.GetFiles("backup_gestao_ti_*.json");
                                    Array.Sort(files, delegate(FileInfo a, FileInfo b) {
                                        return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc);
                                    });
                                    for (int idx = keepLast; idx < files.Length; idx++)
                                    {
                                        try { files[idx].Delete(); } catch { }
                                    }

                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = true;
                                    resp["filename"] = safeFileName;
                                    resp["folder"] = backupDir;
                                    SendJson(ns, 200, resp, false);
                                }
                                catch (Exception exSave)
                                {
                                    SendJsonError(ns, 500, "Falha ao salvar backup em C:\\Backup Gestao Ti: " + exSave.Message, false);
                                }
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/backup/read", StringComparison.OrdinalIgnoreCase))
                            {
                                if (!File.Exists(targetFull))
                                {
                                    SendJsonError(ns, 404, "Arquivo de backup nao encontrado.", false);
                                    return;
                                }
                                try
                                {
                                    string content = File.ReadAllText(targetFull, Encoding.UTF8);
                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = true;
                                    resp["filename"] = safeFileName;
                                    resp["content"] = content;
                                    byte[] outBytes = Encoding.UTF8.GetBytes(backupJs.Serialize(resp));
                                    SendResponse(ns, 200, "application/json; charset=utf-8", outBytes, false);
                                }
                                catch (Exception exRead)
                                {
                                    SendJsonError(ns, 500, "Falha ao ler arquivo de backup: " + exRead.Message, false);
                                }
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/backup/delete", StringComparison.OrdinalIgnoreCase))
                            {
                                try
                                {
                                    if (File.Exists(targetFull))
                                    {
                                        File.Delete(targetFull);
                                    }
                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = true;
                                    resp["filename"] = safeFileName;
                                    SendJson(ns, 200, resp, false);
                                }
                                catch (Exception exDel)
                                {
                                    SendJsonError(ns, 500, "Falha ao excluir backup: " + exDel.Message, false);
                                }
                                return;
                            }

                            SendJsonError(ns, 404, "Rota de backup nao encontrada.", false);
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/gate/mjpeg", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "GET")
                            {
                                SendJsonError(ns, 405, "Metodo invalido.", false);
                                return;
                            }
                            string tok = Program.ExtractQueryParamValue(queryString, "token");
                            string failReason;
                            bool streamed = Program.StreamGateMjpeg(tok, ns, client, out failReason);
                            if (!streamed)
                            {
                                SendJsonError(ns, 502, string.IsNullOrEmpty(failReason) ? "Stream MJPEG indisponivel." : failReason, false);
                            }
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/gate/snapshot-raw", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "GET")
                            {
                                SendJsonError(ns, 405, "Metodo invalido.", false);
                                return;
                            }
                            string tok = Program.ExtractQueryParamValue(queryString, "token");
                            byte[] rawImg;
                            string rawCt;
                            string rawErr;
                            if (Program.FetchGateSnapshotRaw(tok, out rawImg, out rawCt, out rawErr) && rawImg != null)
                            {
                                SendResponse(ns, 200, rawCt, rawImg, false);
                            }
                            else
                            {
                                SendJsonError(ns, 502, string.IsNullOrEmpty(rawErr) ? "Sem imagem do DVR." : rawErr, false);
                            }
                            return;
                        }

                        if (rawTarget.StartsWith("/api/gate/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "POST")
                            {
                                SendJsonError(ns, 405, "Metodo invalido.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, false);
                                return;
                            }
                            if (contentLength <= 0 || contentLength > 32768)
                            {
                                SendJsonError(ns, 400, "Corpo da requisicao invalido.", false);
                                return;
                            }
                            byte[] reqBytes = ReadExactBytes(ns, contentLength);
                            if (reqBytes == null || reqBytes.Length == 0)
                            {
                                SendJsonError(ns, 400, "Falha ao ler dados da requisicao.", false);
                                return;
                            }

                            JavaScriptSerializer gateJs = new JavaScriptSerializer();
                            gateJs.MaxJsonLength = 16 * 1024 * 1024;
                            Dictionary<string, object> reqPayload;
                            try
                            {
                                reqPayload = gateJs.DeserializeObject(Encoding.UTF8.GetString(reqBytes)) as Dictionary<string, object>;
                            }
                            catch
                            {
                                reqPayload = null;
                            }
                            if (reqPayload == null || !reqPayload.ContainsKey("host"))
                            {
                                SendJsonError(ns, 400, "Parametro host obrigatorio.", false);
                                return;
                            }

                            string host = (Convert.ToString(reqPayload["host"]) ?? string.Empty).Trim();
                            if (string.IsNullOrEmpty(host) ||
                                !Regex.IsMatch(host, @"^[a-zA-Z0-9.-]{1,120}$") ||
                                string.Equals(host, "169.254.169.254", StringComparison.Ordinal))
                            {
                                SendJsonError(ns, 400, "Host/IP invalido.", false);
                                return;
                            }

                            int port = 80;
                            if (reqPayload.ContainsKey("port"))
                            {
                                try { port = Math.Max(1, Math.Min(65535, Convert.ToInt32(reqPayload["port"]))); } catch { port = 80; }
                            }

                            if (string.Equals(rawTarget, "/api/gate/status", StringComparison.OrdinalIgnoreCase))
                            {
                                bool online = false;
                                string errMsg = null;
                                try
                                {
                                    using (TcpClient tcp = new TcpClient())
                                    {
                                        IAsyncResult ar = tcp.BeginConnect(host, port, null, null);
                                        if (ar.AsyncWaitHandle.WaitOne(2500, false) && tcp.Connected)
                                        {
                                            tcp.EndConnect(ar);
                                            online = true;
                                        }
                                        else
                                        {
                                            errMsg = "Tempo limite ao conectar em " + host + ":" + port;
                                        }
                                    }
                                }
                                catch (Exception exTcp)
                                {
                                    errMsg = exTcp.Message;
                                }

                                Dictionary<string, object> resp = new Dictionary<string, object>();
                                resp["ok"] = true;
                                resp["online"] = online;
                                if (!string.IsNullOrEmpty(errMsg)) resp["error"] = errMsg;
                                SendJson(ns, 200, resp, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/gate/trigger", StringComparison.OrdinalIgnoreCase))
                            {
                                string gateUser = reqPayload.ContainsKey("username") ? (Convert.ToString(reqPayload["username"]) ?? "admin").Trim() : "admin";
                                string gatePass = reqPayload.ContainsKey("password") ? (Convert.ToString(reqPayload["password"]) ?? string.Empty) : string.Empty;
                                int doorNum = 1;
                                if (reqPayload.ContainsKey("doorNum"))
                                {
                                    try { doorNum = Math.Max(1, Math.Min(16, Convert.ToInt32(reqPayload["doorNum"]))); } catch { doorNum = 1; }
                                }
                                string targetUrl = "http://" + host + ":" + port + "/fcgi/do?action=OpenDoor&UserName=" +
                                    Uri.EscapeDataString(gateUser) + "&Password=" + Uri.EscapeDataString(gatePass) + "&DoorNum=" + doorNum;

                                try
                                {
                                    HttpWebRequest httpReq = (HttpWebRequest)WebRequest.Create(targetUrl);
                                    httpReq.Method = "GET";
                                    httpReq.Timeout = 6000;
                                    httpReq.ReadWriteTimeout = 6000;
                                    httpReq.KeepAlive = false;
                                    using (HttpWebResponse httpResp = (HttpWebResponse)httpReq.GetResponse())
                                    {
                                        int code = (int)httpResp.StatusCode;
                                        Dictionary<string, object> resp = new Dictionary<string, object>();
                                        resp["ok"] = code >= 200 && code < 300;
                                        resp["httpCode"] = code;
                                        SendJson(ns, resp["ok"].Equals(true) ? 200 : 502, resp, false);
                                    }
                                }
                                catch (WebException wex)
                                {
                                    int code = 0;
                                    if (wex.Response is HttpWebResponse)
                                    {
                                        code = (int)((HttpWebResponse)wex.Response).StatusCode;
                                    }
                                    Dictionary<string, object> resp = new Dictionary<string, object>();
                                    resp["ok"] = false;
                                    if (code > 0) resp["httpCode"] = code;
                                    resp["error"] = code > 0
                                        ? "Controlador retornou erro HTTP " + code + "."
                                        : "Controlador sem resposta. Verifique o Wi-Fi/LAN.";
                                    SendJson(ns, 502, resp, false);
                                }
                                catch (Exception exGate)
                                {
                                    SendJsonError(ns, 502, "Falha ao acionar portao: " + exGate.Message, false);
                                }
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/gate/stream-session", StringComparison.OrdinalIgnoreCase))
                            {
                                string camUser = reqPayload.ContainsKey("username") ? (Convert.ToString(reqPayload["username"]) ?? "admin").Trim() : "admin";
                                string camPass = reqPayload.ContainsKey("password") ? (Convert.ToString(reqPayload["password"]) ?? string.Empty) : string.Empty;
                                int channel = 1;
                                if (reqPayload.ContainsKey("channel"))
                                {
                                    try { channel = Math.Max(1, Math.Min(64, Convert.ToInt32(reqPayload["channel"]))); } catch { channel = 1; }
                                }
                                int subtype = 1;
                                if (reqPayload.ContainsKey("subtype"))
                                {
                                    try { subtype = Convert.ToInt32(reqPayload["subtype"]) == 0 ? 0 : 1; } catch { subtype = 1; }
                                }
                                Dictionary<string, object> sessResp = Program.CreateGateStreamSession(host, port, camUser, camPass, channel, subtype);
                                byte[] outBytes = Encoding.UTF8.GetBytes(gateJs.Serialize(sessResp));
                                bool sessOk = sessResp.ContainsKey("ok") && sessResp["ok"] is bool && (bool)sessResp["ok"];
                                SendResponse(ns, sessOk ? 200 : 400, "application/json; charset=utf-8", outBytes, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/gate/live-stream", StringComparison.OrdinalIgnoreCase))
                            {
                                string camUser = reqPayload.ContainsKey("username") ? (Convert.ToString(reqPayload["username"]) ?? "admin").Trim() : "admin";
                                string camPass = reqPayload.ContainsKey("password") ? (Convert.ToString(reqPayload["password"]) ?? string.Empty) : string.Empty;
                                int channel = 1;
                                if (reqPayload.ContainsKey("channel"))
                                {
                                    try { channel = Math.Max(1, Math.Min(64, Convert.ToInt32(reqPayload["channel"]))); } catch { channel = 1; }
                                }
                                int subtype = 0;
                                if (reqPayload.ContainsKey("subtype"))
                                {
                                    try { subtype = Convert.ToInt32(reqPayload["subtype"]) == 1 ? 1 : 0; } catch { subtype = 0; }
                                }
                                int rtspPort = 554;
                                if (reqPayload.ContainsKey("rtspPort"))
                                {
                                    try { rtspPort = Math.Max(1, Math.Min(65535, Convert.ToInt32(reqPayload["rtspPort"]))); } catch { rtspPort = 554; }
                                }
                                Dictionary<string, object> liveResp = Program.EnsureGateGo2RtcStream(host, port, rtspPort, camUser, camPass, channel, subtype);
                                byte[] outBytes = Encoding.UTF8.GetBytes(gateJs.Serialize(liveResp));
                                bool liveOk = liveResp.ContainsKey("ok") && liveResp["ok"] is bool && (bool)liveResp["ok"];
                                SendResponse(ns, liveOk ? 200 : 400, "application/json; charset=utf-8", outBytes, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/gate/stream-stop", StringComparison.OrdinalIgnoreCase))
                            {
                                string tok = reqPayload.ContainsKey("token") ? (Convert.ToString(reqPayload["token"]) ?? string.Empty).Trim() : string.Empty;
                                Program.StopGateStreamSession(tok);
                                SendResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":true}"), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/gate/snapshot", StringComparison.OrdinalIgnoreCase))
                            {
                                string camUser = reqPayload.ContainsKey("username") ? (Convert.ToString(reqPayload["username"]) ?? "admin").Trim() : "admin";
                                string camPass = reqPayload.ContainsKey("password") ? (Convert.ToString(reqPayload["password"]) ?? string.Empty) : string.Empty;
                                int channel = 1;
                                if (reqPayload.ContainsKey("channel"))
                                {
                                    try { channel = Math.Max(1, Math.Min(64, Convert.ToInt32(reqPayload["channel"]))); } catch { channel = 1; }
                                }
                                int subtype = 0;
                                if (reqPayload.ContainsKey("subtype"))
                                {
                                    try { subtype = Convert.ToInt32(reqPayload["subtype"]) == 1 ? 1 : 0; } catch { subtype = 0; }
                                }
                                Dictionary<string, object> snapResp = Program.FetchMVideoSnapshot(host, port, camUser, camPass, channel, subtype);
                                byte[] outBytes = Encoding.UTF8.GetBytes(gateJs.Serialize(snapResp));
                                bool snapOk = snapResp.ContainsKey("ok") && snapResp["ok"] is bool && (bool)snapResp["ok"];
                                SendResponse(ns, snapOk ? 200 : 502, "application/json; charset=utf-8", outBytes, false);
                                return;
                            }

                            SendJsonError(ns, 404, "Rota do portao nao encontrada.", false);
                            return;
                        }

                        if (string.Equals(rawTarget, "/api/open-mvideo", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            if (method != "POST")
                            {
                                SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                return;
                            }
                            string verifiedEmail;
                            int authCode;
                            string authErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out verifiedEmail, out authCode, out authErr))
                            {
                                SendJsonError(ns, authCode, authErr, false);
                                return;
                            }

                            bool chooseFile = false;
                            if (contentLength > 0 && contentLength <= 4096)
                            {
                                byte[] reqBody = ReadExactBytes(ns, contentLength);
                                if (reqBody != null && reqBody.Length > 0)
                                {
                                    try
                                    {
                                        string jsonStr = Encoding.UTF8.GetString(reqBody);
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        Dictionary<string, object> payload = js.DeserializeObject(jsonStr) as Dictionary<string, object>;
                                        if (payload != null && payload.ContainsKey("chooseFile"))
                                        {
                                            chooseFile = Convert.ToBoolean(payload["chooseFile"]);
                                        }
                                    }
                                    catch
                                    {
                                        chooseFile = false;
                                    }
                                }
                            }

                            string mvMsg;
                            string mvPath;
                            bool mvCancelled;
                            bool mvOk = Program.LaunchMVideoSecurity(chooseFile, out mvMsg, out mvPath, out mvCancelled);
                            Dictionary<string, object> mvResp = new Dictionary<string, object>();
                            mvResp["ok"] = mvOk;
                            mvResp["cancelled"] = mvCancelled;
                            mvResp["message"] = mvMsg;
                            mvResp["path"] = mvPath;
                            SendJson(ns, mvOk || mvCancelled ? 200 : 500, mvResp, false);
                            return;
                        }

                        // Cached MP4 playback streaming (HTML5 <video> cannot attach Bearer header; guarded by per-session token + loopback + strict filename allowlist)
                        if (rawTarget.StartsWith("/api/mvideo/playback-cache/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            string tok = Program.ExtractQueryParamValue(queryString, "t");
                            if (!Program.ConstantTimeEqualsAscii(tok, Program.PlaybackCacheToken))
                            {
                                SendJsonError(ns, 401, "Token de reproducao invalido.", method == "HEAD");
                                return;
                            }
                            if (method != "GET" && method != "HEAD")
                            {
                                SendJsonError(ns, 405, "Metodo invalido.", false);
                                return;
                            }
                            string rawName = rawTarget.Substring("/api/mvideo/playback-cache/".Length);
                            string decodedName;
                            try { decodedName = Uri.UnescapeDataString(rawName); } catch { decodedName = string.Empty; }
                            string safeName = Path.GetFileName(decodedName);
                            if (string.IsNullOrEmpty(safeName) || !string.Equals(safeName, decodedName, StringComparison.Ordinal) || !Regex.IsMatch(safeName, @"^[a-zA-Z0-9._-]+\.(mp4|dav)$", RegexOptions.IgnoreCase))
                            {
                                SendJsonError(ns, 400, "Nome de clipe invalido.", method == "HEAD");
                                return;
                            }
                            string baseFull = Path.GetFullPath(Program.MVideoClipCacheDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                            string fileFull = Path.GetFullPath(Path.Combine(Program.MVideoClipCacheDir, safeName));
                            if (!fileFull.StartsWith(baseFull, StringComparison.OrdinalIgnoreCase) || !File.Exists(fileFull))
                            {
                                SendJsonError(ns, 404, "Clipe nao encontrado.", method == "HEAD");
                                return;
                            }
                            SendMp4FileWithRange(ns, fileFull, rangeHeader, method == "HEAD");
                            return;
                        }

                        if (rawTarget.StartsWith("/api/mvideo/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            string mvEmail;
                            int mvAuthCode;
                            string mvAuthErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out mvEmail, out mvAuthCode, out mvAuthErr))
                            {
                                SendJsonError(ns, mvAuthCode, mvAuthErr, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/status", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "GET" && method != "HEAD")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                    return;
                                }
                                SendJson(ns, 200, Program.GetMVideoStatus(), method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/config", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "GET" && method != "HEAD")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                    return;
                                }
                                string cfgFile = @"C:\MVideoSecurity\dados\config.json";
                                if (!File.Exists(cfgFile))
                                {
                                    Dictionary<string, object> missing = new Dictionary<string, object>();
                                    missing["ok"] = false;
                                    missing["exists"] = false;
                                    missing["path"] = cfgFile;
                                    missing["error"] = "Arquivo C:\\MVideoSecurity\\dados\\config.json nao encontrado neste computador.";
                                    SendJson(ns, 200, missing, method == "HEAD");
                                    return;
                                }
                                try
                                {
                                    string rawText = File.ReadAllText(cfgFile, Encoding.UTF8);
                                    Dictionary<string, object> cfgResp = new Dictionary<string, object>();
                                    cfgResp["ok"] = true;
                                    cfgResp["exists"] = true;
                                    cfgResp["path"] = cfgFile;
                                    cfgResp["raw"] = rawText;
                                    SendJson(ns, 200, cfgResp, method == "HEAD");
                                }
                                catch (Exception ex)
                                {
                                    SendJsonError(ns, 500, "Nao foi possivel ler config.json: " + ex.Message, method == "HEAD");
                                }
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/go2rtc/start", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                bool alreadyRunning;
                                string startMsg;
                                bool started = Program.StartGo2Rtc(out alreadyRunning, out startMsg);
                                Dictionary<string, object> stResp = Program.GetMVideoStatus();
                                stResp["ok"] = started;
                                stResp["alreadyRunning"] = alreadyRunning;
                                stResp["message"] = startMsg;
                                SendJson(ns, started ? 200 : 404, stResp, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/go2rtc/stop", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Program.StopGo2Rtc();
                                Dictionary<string, object> stopResp = Program.GetMVideoStatus();
                                stopResp["message"] = "Motor go2rtc encerrado.";
                                SendJson(ns, 200, stopResp, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/pick-exe", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                string pickedPath;
                                bool pickCancelled;
                                string pickMsg;
                                bool pickOk = Program.PickMVideoExePath(out pickedPath, out pickCancelled, out pickMsg);
                                Dictionary<string, object> pickResp = Program.GetMVideoStatus();
                                pickResp["ok"] = pickOk;
                                pickResp["cancelled"] = pickCancelled;
                                pickResp["message"] = pickMsg;
                                pickResp["pickedPath"] = pickedPath;
                                SendJson(ns, 200, pickResp, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/streams", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "GET" && method != "HEAD")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                    return;
                                }
                                int pCode;
                                string pType;
                                byte[] pBody;
                                string pErr;
                                if (!Program.ProxyGo2RtcGet("/api/streams", out pCode, out pType, out pBody, out pErr))
                                {
                                    SendJsonError(ns, pCode, pErr, method == "HEAD");
                                    return;
                                }
                                SendResponse(ns, pCode, "application/json; charset=utf-8", pBody, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/frame", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "GET" && method != "HEAD")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", method == "HEAD");
                                    return;
                                }
                                string srcName = string.Empty;
                                if (!string.IsNullOrEmpty(queryString))
                                {
                                    foreach (string pair in queryString.Split('&'))
                                    {
                                        int eqIdx = pair.IndexOf('=');
                                        if (eqIdx > 0)
                                        {
                                            string k = pair.Substring(0, eqIdx);
                                            if (string.Equals(k, "src", StringComparison.OrdinalIgnoreCase))
                                            {
                                                srcName = Uri.UnescapeDataString(pair.Substring(eqIdx + 1)).Trim();
                                                break;
                                            }
                                        }
                                    }
                                }
                                if (string.IsNullOrEmpty(srcName) || srcName.Length > 128 || srcName.IndexOfAny(new char[] { '\r', '\n', '/', '\\' }) >= 0)
                                {
                                    SendJsonError(ns, 400, "Nome de stream invalido.", method == "HEAD");
                                    return;
                                }
                                int fCode;
                                string fType;
                                byte[] fBody;
                                string fErr;
                                string proxyPath = "/api/frame.jpeg?src=" + Uri.EscapeDataString(srcName);
                                if (!Program.ProxyGo2RtcGet(proxyPath, out fCode, out fType, out fBody, out fErr))
                                {
                                    SendJsonError(ns, fCode, fErr, method == "HEAD");
                                    return;
                                }
                                SendResponse(ns, fCode, "image/jpeg", fBody, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/save-state", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                if (contentLength <= 0 || contentLength > 32 * 1024 * 1024)
                                {
                                    SendJsonError(ns, 400, "Corpo de configuracao invalido.", false);
                                    return;
                                }
                                byte[] reqBody = ReadExactBytes(ns, contentLength);
                                try
                                {
                                    JavaScriptSerializer js = new JavaScriptSerializer();
                                    js.MaxJsonLength = 32 * 1024 * 1024;
                                    Dictionary<string, object> patch = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    string saveErr;
                                    bool saved = Program.SaveMVideoStatePatch(patch, out saveErr);
                                    Dictionary<string, object> sResp = new Dictionary<string, object>();
                                    sResp["ok"] = saved;
                                    if (!saved) sResp["error"] = saveErr;
                                    SendJson(ns, saved ? 200 : 500, sResp, false);
                                }
                                catch (Exception ex)
                                {
                                    SendJsonError(ns, 400, "JSON invalido: " + ex.Message, false);
                                }
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/gateway-status", StringComparison.OrdinalIgnoreCase))
                            {
                                SendJson(ns, 200, Program.GetMVideoGatewayStatus(), method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/start-gateway", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                object[] devs = null;
                                if (contentLength > 0 && contentLength <= 16 * 1024 * 1024)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        js.MaxJsonLength = 16 * 1024 * 1024;
                                        Dictionary<string, object> payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                        if (payload != null && payload.ContainsKey("devices"))
                                        {
                                            devs = payload["devices"] as object[];
                                        }
                                    }
                                    catch
                                    {
                                        devs = null;
                                    }
                                }
                                SendJson(ns, 200, Program.StartMVideoGatewayWithDevices(devs), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/sync-gateway-streams", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                object[] devs = null;
                                if (contentLength > 0 && contentLength <= 16 * 1024 * 1024)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        js.MaxJsonLength = 16 * 1024 * 1024;
                                        Dictionary<string, object> payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                        if (payload != null && payload.ContainsKey("devices"))
                                        {
                                            devs = payload["devices"] as object[];
                                        }
                                    }
                                    catch
                                    {
                                        devs = null;
                                    }
                                }
                                SendJson(ns, 200, Program.SyncMVideoGatewayStreams(devs), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/test-device", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? Convert.ToString(payload["ip"]) : string.Empty;
                                int pPort = payload != null && payload.ContainsKey("port") ? Convert.ToInt32(payload["port"]) : 37777;
                                int rPort = payload != null && payload.ContainsKey("rtspPort") ? Convert.ToInt32(payload["rtspPort"]) : 554;
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Convert.ToInt32(payload["webPort"]) : 80;
                                SendJson(ns, 200, Program.TestMVideoDevice(ip, pPort, rPort, wPort), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/fetch-snapshot", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? Convert.ToString(payload["ip"]) : string.Empty;
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Convert.ToInt32(payload["webPort"]) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Convert.ToInt32(payload["channel"]) : 1;
                                SendJson(ns, 200, Program.FetchMVideoSnapshot(ip, wPort, uName, uPass, chNum), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/dvr-config/get-encode", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? (Convert.ToString(payload["ip"]) ?? string.Empty).Trim() : string.Empty;
                                if (string.IsNullOrEmpty(ip) || !Regex.IsMatch(ip, @"^[a-zA-Z0-9.-]{1,120}$") || string.Equals(ip, "169.254.169.254", StringComparison.Ordinal))
                                {
                                    SendJsonError(ns, 400, "IP invalido.", false);
                                    return;
                                }
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Convert.ToInt32(payload["webPort"]) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Convert.ToInt32(payload["channel"]) : 1;
                                SendJson(ns, 200, Program.GetDvrChannelEncodeConfig(ip, wPort, uName, uPass, chNum), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/dvr-config/set-encode", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? (Convert.ToString(payload["ip"]) ?? string.Empty).Trim() : string.Empty;
                                if (string.IsNullOrEmpty(ip) || !Regex.IsMatch(ip, @"^[a-zA-Z0-9.-]{1,120}$") || string.Equals(ip, "169.254.169.254", StringComparison.Ordinal))
                                {
                                    SendJsonError(ns, 400, "IP invalido.", false);
                                    return;
                                }
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Convert.ToInt32(payload["webPort"]) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Convert.ToInt32(payload["channel"]) : 1;
                                Dictionary<string, object> cfgDict = payload != null && payload.ContainsKey("config")
                                    ? payload["config"] as Dictionary<string, object>
                                    : null;
                                SendJson(ns, 200, Program.SetDvrChannelEncodeConfig(ip, wPort, uName, uPass, chNum, cfgDict), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/list-recordings", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? Convert.ToString(payload["ip"]) : string.Empty;
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Program.ToIntOrDefault(payload["webPort"], 80) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Program.ToIntOrDefault(payload["channel"], 1) : 1;
                                string dateStr = payload != null && payload.ContainsKey("date") ? Convert.ToString(payload["date"]) : string.Empty;
                                SendJson(ns, 200, Program.ListDvrRecordings(ip, wPort, uName, uPass, chNum, dateStr), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/list-recorded-days", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? Convert.ToString(payload["ip"]) : string.Empty;
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Program.ToIntOrDefault(payload["webPort"], 80) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Program.ToIntOrDefault(payload["channel"], 1) : 1;
                                int yearNum = payload != null && payload.ContainsKey("year") ? Program.ToIntOrDefault(payload["year"], 0) : 0;
                                int monthNum = payload != null && payload.ContainsKey("month") ? Program.ToIntOrDefault(payload["month"], 0) : 0;
                                SendJson(ns, 200, Program.ListDvrRecordedDays(ip, wPort, uName, uPass, chNum, yearNum, monthNum), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/app-info", StringComparison.OrdinalIgnoreCase))
                            {
                                SendJson(ns, 200, Program.GetMVideoAppInfo(), method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/network-interfaces", StringComparison.OrdinalIgnoreCase))
                            {
                                SendJson(ns, 200, Program.GetLocalNetworkInterfacesList(), method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/ffmpeg-status", StringComparison.OrdinalIgnoreCase))
                            {
                                string installedDir = Program.GetMVideoInstalledDir();
                                string fPath = Program.ResolveFfmpegExe(installedDir);
                                Dictionary<string, object> ff = new Dictionary<string, object>();
                                ff["ok"] = true;
                                ff["exeFound"] = !string.IsNullOrEmpty(fPath);
                                ff["exePath"] = fPath;
                                ff["ffmpegFolder"] = @"C:\MVideoSecurity\ffmpeg";
                                SendJson(ns, 200, ff, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/prepare-playback-mp4", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                string ip = payload != null && payload.ContainsKey("ip") ? Convert.ToString(payload["ip"]) : string.Empty;
                                int wPort = payload != null && payload.ContainsKey("webPort") ? Program.ToIntOrDefault(payload["webPort"], 80) : 80;
                                string uName = payload != null && payload.ContainsKey("username") ? Convert.ToString(payload["username"]) : "admin";
                                string uPass = payload != null && payload.ContainsKey("password") ? Convert.ToString(payload["password"]) : string.Empty;
                                int chNum = payload != null && payload.ContainsKey("channel") ? Program.ToIntOrDefault(payload["channel"], 1) : 1;
                                string dateStr = payload != null && payload.ContainsKey("date") ? Convert.ToString(payload["date"]) : string.Empty;
                                int startSec = payload != null && payload.ContainsKey("startSec") ? Program.ToIntOrDefault(payload["startSec"], 0) : 0;
                                int durSec = payload != null && payload.ContainsKey("durationSec") ? Program.ToIntOrDefault(payload["durationSec"], 120) : 120;
                                int subtype = payload != null && payload.ContainsKey("subtype") ? Program.ToIntOrDefault(payload["subtype"], 1) : 1;
                                SendJson(ns, 200, Program.PreparePlaybackMp4(ip, wPort, uName, uPass, chNum, dateStr, startSec, durSec, subtype), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/save-file", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                if (contentLength <= 0 || contentLength > 24 * 1024 * 1024)
                                {
                                    SendJsonError(ns, 400, "Arquivo invalido ou muito grande.", false);
                                    return;
                                }
                                byte[] reqBody = ReadExactBytes(ns, contentLength);
                                Dictionary<string, object> payload = null;
                                try
                                {
                                    JavaScriptSerializer js = new JavaScriptSerializer();
                                    js.MaxJsonLength = 24 * 1024 * 1024;
                                    payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                }
                                catch
                                {
                                    SendJsonError(ns, 400, "JSON invalido.", false);
                                    return;
                                }
                                SendJson(ns, 200, Program.SaveMVideoFileWithDialog(payload), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/download-dvr-clip/progress", StringComparison.OrdinalIgnoreCase))
                            {
                                SendJson(ns, 200, Program.GetClipDownloadProgress(), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/prepare-dvr-clip", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                SendJson(ns, 200, Program.PrepareDvrClipExport(payload), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/download-dvr-clip", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                SendJson(ns, 200, Program.DownloadDvrClipWithDialog(payload), false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/open-folder", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                string fKey = "root";
                                if (contentLength > 0 && contentLength <= 4096)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        Dictionary<string, object> payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                        if (payload != null && payload.ContainsKey("folderKey"))
                                        {
                                            fKey = Convert.ToString(payload["folderKey"]) ?? "root";
                                        }
                                    }
                                    catch
                                    {
                                        fKey = "root";
                                    }
                                }
                                string openErr;
                                bool opened = Program.OpenMVideoFolder(fKey, out openErr);
                                Dictionary<string, object> oResp = new Dictionary<string, object>();
                                oResp["ok"] = opened;
                                if (!opened) oResp["error"] = openErr;
                                SendJson(ns, 200, oResp, false);
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mvideo/open-external", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                string rawUrl = string.Empty;
                                if (contentLength > 0 && contentLength <= 4096)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        Dictionary<string, object> payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                        if (payload != null && payload.ContainsKey("url"))
                                        {
                                            rawUrl = (Convert.ToString(payload["url"]) ?? string.Empty).Trim();
                                        }
                                    }
                                    catch
                                    {
                                        rawUrl = string.Empty;
                                    }
                                }
                                if (rawUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || rawUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                                {
                                    try
                                    {
                                        Process.Start(new ProcessStartInfo(rawUrl) { UseShellExecute = true });
                                        Dictionary<string, object> uOk = new Dictionary<string, object>();
                                        uOk["ok"] = true;
                                        SendJson(ns, 200, uOk, false);
                                    }
                                    catch (Exception ex)
                                    {
                                        SendJsonError(ns, 500, ex.Message, false);
                                    }
                                }
                                else
                                {
                                    SendJsonError(ns, 400, "URL invalida.", false);
                                }
                                return;
                            }

                            SendJsonError(ns, 404, "Endpoint MVideo nao encontrado.", method == "HEAD");
                            return;
                        }

                        if (rawTarget.StartsWith("/api/mscanner/", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!IsLoopbackOrigin(originHeader))
                            {
                                SendJsonError(ns, 403, "Origem nao permitida.", method == "HEAD");
                                return;
                            }
                            string msEmail;
                            int msAuthCode;
                            string msAuthErr;
                            if (!Program.VerifyTiAdminIdToken(ExtractBearerToken(authHeader), out msEmail, out msAuthCode, out msAuthErr))
                            {
                                SendJsonError(ns, msAuthCode, msAuthErr, method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mscanner/interfaces", StringComparison.OrdinalIgnoreCase))
                            {
                                SendJson(ns, 200, Program.GetMScannerInterfaces(), method == "HEAD");
                                return;
                            }

                            if (string.Equals(rawTarget, "/api/mscanner/scan", StringComparison.OrdinalIgnoreCase))
                            {
                                if (method != "POST")
                                {
                                    SendJsonError(ns, 400, "Metodo invalido.", false);
                                    return;
                                }
                                Dictionary<string, object> payload = null;
                                if (contentLength > 0 && contentLength <= 65536)
                                {
                                    byte[] reqBody = ReadExactBytes(ns, contentLength);
                                    try
                                    {
                                        JavaScriptSerializer js = new JavaScriptSerializer();
                                        payload = js.DeserializeObject(Encoding.UTF8.GetString(reqBody)) as Dictionary<string, object>;
                                    }
                                    catch
                                    {
                                        payload = null;
                                    }
                                }
                                SendJson(ns, 200, Program.ScanMScannerBatch(payload), false);
                                return;
                            }

                            SendJsonError(ns, 404, "Endpoint MScanner nao encontrado.", method == "HEAD");
                            return;
                        }

                        if (string.Equals(rawTarget, "/__local_ping", StringComparison.OrdinalIgnoreCase))
                        {
                            if (method == "OPTIONS")
                            {
                                SendResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":true}"), false);
                                return;
                            }

                            string targetIp = string.Empty;
                            if (method == "POST" && contentLength > 0 && contentLength <= 4096)
                            {
                                byte[] reqBody = ReadExactBytes(ns, contentLength);
                                string jsonStr = Encoding.UTF8.GetString(reqBody);
                                JavaScriptSerializer js = new JavaScriptSerializer();
                                Dictionary<string, object> payload = js.DeserializeObject(jsonStr) as Dictionary<string, object>;
                                if (payload != null && payload.ContainsKey("ip"))
                                {
                                    targetIp = (Convert.ToString(payload["ip"]) ?? string.Empty).Trim();
                                }
                            }
                            else if (!string.IsNullOrEmpty(queryString))
                            {
                                foreach (string pair in queryString.Split('&'))
                                {
                                    int eqIdx = pair.IndexOf('=');
                                    if (eqIdx > 0)
                                    {
                                        string k = pair.Substring(0, eqIdx);
                                        if (string.Equals(k, "ip", StringComparison.OrdinalIgnoreCase))
                                        {
                                            targetIp = Uri.UnescapeDataString(pair.Substring(eqIdx + 1)).Trim();
                                            break;
                                        }
                                    }
                                }
                            }

                            IPAddress parsedIp;
                            if (string.IsNullOrEmpty(targetIp) ||
                                !IPAddress.TryParse(targetIp, out parsedIp) ||
                                parsedIp.AddressFamily != AddressFamily.InterNetwork ||
                                !string.Equals(parsedIp.ToString(), targetIp, StringComparison.Ordinal))
                            {
                                SendResponse(ns, 400, "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"IPv4 invalido.\"}"), method == "HEAD");
                                return;
                            }

                            JavaScriptSerializer resJs = new JavaScriptSerializer();
                            Dictionary<string, object> pingResult = new Dictionary<string, object>();
                            try
                            {
                                using (System.Net.NetworkInformation.Ping pinger = new System.Net.NetworkInformation.Ping())
                                {
                                    System.Net.NetworkInformation.PingReply reply = pinger.Send(parsedIp, 1500);
                                    bool reachable = reply != null && reply.Status == System.Net.NetworkInformation.IPStatus.Success;
                                    pingResult["ok"] = true;
                                    pingResult["ip"] = parsedIp.ToString();
                                    pingResult["reachable"] = reachable;
                                    pingResult["status"] = reply != null ? reply.Status.ToString() : "Unknown";
                                    pingResult["roundtripMs"] = reachable ? reply.RoundtripTime : -1L;
                                    pingResult["ttl"] = (reachable && reply.Options != null) ? reply.Options.Ttl : 0;
                                    pingResult["bytes"] = (reachable && reply.Buffer != null) ? reply.Buffer.Length : 0;
                                }
                                SendResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(resJs.Serialize(pingResult)), method == "HEAD");
                            }
                            catch (Exception ex)
                            {
                                pingResult["ok"] = false;
                                pingResult["ip"] = parsedIp.ToString();
                                pingResult["reachable"] = false;
                                pingResult["error"] = ex.Message;
                                SendResponse(ns, 500, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(resJs.Serialize(pingResult)), method == "HEAD");
                            }
                            return;
                        }

                        string relPath;
                        try
                        {
                            relPath = Uri.UnescapeDataString(rawTarget);
                        }
                        catch
                        {
                            relPath = rawTarget;
                        }

                        relPath = relPath.TrimStart('/');
                        if (string.IsNullOrEmpty(relPath))
                        {
                            relPath = "index.html";
                        }

                        if (relPath.IndexOf("..", StringComparison.Ordinal) >= 0)
                        {
                            SendResponse(ns, 403, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), method == "HEAD");
                            return;
                        }

                        string candidate = Path.GetFullPath(Path.Combine(_rootDir, relPath.Replace('/', '\\')));
                        if (!candidate.StartsWith(_fullRoot, StringComparison.OrdinalIgnoreCase))
                        {
                            SendResponse(ns, 403, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), method == "HEAD");
                            return;
                        }

                        if (!File.Exists(candidate) && string.Equals(relPath, "favicon.ico", StringComparison.OrdinalIgnoreCase))
                        {
                            string baseIco = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icone.ico");
                            if (File.Exists(baseIco))
                            {
                                candidate = baseIco;
                            }
                        }

                        if (!File.Exists(candidate))
                        {
                            string extMissing = Path.GetExtension(relPath);
                            if (string.IsNullOrEmpty(extMissing))
                            {
                                candidate = Path.Combine(_rootDir, "index.html");
                            }
                        }

                        if (!File.Exists(candidate))
                        {
                            SendResponse(ns, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), method == "HEAD");
                            return;
                        }

                        byte[] body = File.ReadAllBytes(candidate);
                        string mime = GetMimeType(candidate);
                        SendResponse(ns, 200, mime, body, method == "HEAD");
                    }
                }
                catch
                {
                    // Ignora conexão interrompida pelo navegador
                }
            }
        }

        private static byte[] ReadExactBytes(NetworkStream ns, int count)
        {
            byte[] buf = new byte[count];
            int offset = 0;
            while (offset < count)
            {
                int n = ns.Read(buf, offset, count - offset);
                if (n <= 0) break;
                offset += n;
            }
            if (offset == count) return buf;
            byte[] trimmed = new byte[offset];
            Buffer.BlockCopy(buf, 0, trimmed, 0, offset);
            return trimmed;
        }

        private static string ReadLineAscii(NetworkStream ns)
        {
            MemoryStream ms = new MemoryStream();
            while (true)
            {
                int b = ns.ReadByte();
                if (b == -1) break;
                if (b == '\n') break;
                if (b != '\r')
                {
                    ms.WriteByte((byte)b);
                }
                if (ms.Length > 8192) break;
            }
            return Encoding.ASCII.GetString(ms.ToArray());
        }

        private static void SendMp4FileWithRange(NetworkStream ns, string filePath, string rangeHeader, bool headOnly)
        {
            long fileSize = new FileInfo(filePath).Length;
            long start = 0;
            long end = fileSize - 1;
            bool isPartial = false;

            if (!string.IsNullOrEmpty(rangeHeader))
            {
                Match m = Regex.Match(rangeHeader.Trim(), @"^bytes=(\d*)-(\d*)$", RegexOptions.IgnoreCase);
                if (!m.Success)
                {
                    byte[] h416 = Encoding.ASCII.GetBytes(
                        "HTTP/1.1 416 Range Not Satisfiable\r\n" +
                        "Content-Range: bytes */" + fileSize + "\r\n" +
                        "Content-Length: 0\r\n" +
                        "Connection: close\r\n\r\n"
                    );
                    ns.Write(h416, 0, h416.Length);
                    return;
                }
                bool hasStart = !string.IsNullOrEmpty(m.Groups[1].Value);
                bool hasEnd = !string.IsNullOrEmpty(m.Groups[2].Value);
                if (hasStart)
                {
                    if (!long.TryParse(m.Groups[1].Value, out start)) start = 0;
                    end = hasEnd ? long.Parse(m.Groups[2].Value) : (fileSize - 1);
                }
                else if (hasEnd)
                {
                    long suffix = long.Parse(m.Groups[2].Value);
                    start = Math.Max(0, fileSize - suffix);
                    end = fileSize - 1;
                }
                if (end >= fileSize) end = fileSize - 1;
                if (start < 0 || start > end || start >= fileSize)
                {
                    byte[] h416 = Encoding.ASCII.GetBytes(
                        "HTTP/1.1 416 Range Not Satisfiable\r\n" +
                        "Content-Range: bytes */" + fileSize + "\r\n" +
                        "Content-Length: 0\r\n" +
                        "Connection: close\r\n\r\n"
                    );
                    ns.Write(h416, 0, h416.Length);
                    return;
                }
                isPartial = true;
            }

            long contentLen = fileSize == 0 ? 0 : (end - start + 1);
            StringBuilder hdr = new StringBuilder();
            if (isPartial)
            {
                hdr.Append("HTTP/1.1 206 Partial Content\r\n");
                hdr.Append("Content-Range: bytes ").Append(start).Append("-").Append(end).Append("/").Append(fileSize).Append("\r\n");
            }
            else
            {
                hdr.Append("HTTP/1.1 200 OK\r\n");
            }
            bool isDavFile = filePath.EndsWith(".dav", StringComparison.OrdinalIgnoreCase);
            hdr.Append("Content-Type: ").Append(isDavFile ? "application/octet-stream" : "video/mp4").Append("\r\n");
            hdr.Append("Accept-Ranges: bytes\r\n");
            hdr.Append("Content-Length: ").Append(contentLen).Append("\r\n");
            hdr.Append("Cache-Control: private, max-age=3600\r\n");
            hdr.Append("Connection: close\r\n\r\n");

            byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr.ToString());
            ns.Write(hdrBytes, 0, hdrBytes.Length);
            if (headOnly || contentLen <= 0) return;

            using (FileStream fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                fs.Seek(start, SeekOrigin.Begin);
                byte[] buf = new byte[65536];
                long remaining = contentLen;
                while (remaining > 0)
                {
                    int toRead = (int)Math.Min(buf.Length, remaining);
                    int read = fs.Read(buf, 0, toRead);
                    if (read <= 0) break;
                    ns.Write(buf, 0, read);
                    remaining -= read;
                }
            }
        }

        private static void SendResponse(NetworkStream ns, int statusCode, string contentType, byte[] body, bool headOnly)
        {
            string statusText = "OK";
            if (statusCode == 400) statusText = "Bad Request";
            else if (statusCode == 401) statusText = "Unauthorized";
            else if (statusCode == 403) statusText = "Forbidden";
            else if (statusCode == 404) statusText = "Not Found";
            else if (statusCode == 413) statusText = "Payload Too Large";
            else if (statusCode == 500) statusText = "Internal Server Error";
            else if (statusCode == 502) statusText = "Bad Gateway";
            else if (statusCode == 503) statusText = "Service Unavailable";

            string headers = string.Format(
                "HTTP/1.1 {0} {1}\r\n" +
                "Content-Type: {2}\r\n" +
                "Content-Length: {3}\r\n" +
                "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n" +
                "Pragma: no-cache\r\n" +
                "Expires: 0\r\n" +
                "Connection: close\r\n\r\n",
                statusCode,
                statusText,
                contentType,
                body != null ? body.Length : 0
            );
            byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
            ns.Write(headerBytes, 0, headerBytes.Length);
            if (!headOnly && body != null && body.Length > 0)
            {
                ns.Write(body, 0, body.Length);
            }
            ns.Flush();
        }

        private static string GetMimeType(string filePath)
        {
            string ext = (Path.GetExtension(filePath) ?? string.Empty).ToLowerInvariant();
            if (ext == ".html" || ext == ".htm") return "text/html; charset=utf-8";
            if (ext == ".js" || ext == ".mjs") return "application/javascript; charset=utf-8";
            if (ext == ".css") return "text/css; charset=utf-8";
            if (ext == ".json") return "application/json; charset=utf-8";
            if (ext == ".png") return "image/png";
            if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
            if (ext == ".svg") return "image/svg+xml";
            if (ext == ".ico") return "image/x-icon";
            if (ext == ".woff2") return "font/woff2";
            if (ext == ".woff") return "font/woff";
            return "application/octet-stream";
        }

        private class PreparedMimeAttachment
        {
            public string FileName;
            public string MimeType;
            public byte[] Data;
        }

        private static string EncodeMimeHeaderUtf8(string text)
        {
            if (string.IsNullOrEmpty(text)) return string.Empty;
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            return "=?UTF-8?B?" + Convert.ToBase64String(bytes) + "?=";
        }

        private static void WriteBase64Wrapped(Stream stream, byte[] data)
        {
            string b64 = Convert.ToBase64String(data);
            const int chunkSize = 76;
            for (int i = 0; i < b64.Length; i += chunkSize)
            {
                int len = Math.Min(chunkSize, b64.Length - i);
                byte[] line = Encoding.ASCII.GetBytes(b64.Substring(i, len) + "\r\n");
                stream.Write(line, 0, line.Length);
            }
        }

        private static void WriteAsciiLine(Stream stream, string text)
        {
            byte[] bytes = Encoding.ASCII.GetBytes(text + "\r\n");
            stream.Write(bytes, 0, bytes.Length);
            stream.Flush();
        }

        private static string ReadSmtpResponse(Stream stream, out int statusCode)
        {
            statusCode = 0;
            StringBuilder sb = new StringBuilder();
            List<byte> lineBuf = new List<byte>(256);

            while (true)
            {
                lineBuf.Clear();
                int b;
                while ((b = stream.ReadByte()) != -1)
                {
                    if (b == '\n') break;
                    if (b != '\r')
                    {
                        lineBuf.Add((byte)b);
                        if (lineBuf.Count > 4096) break;
                    }
                }
                if (b == -1 && lineBuf.Count == 0)
                {
                    throw new IOException("Conexao SMTP encerrada pelo servidor.");
                }

                string line = Encoding.UTF8.GetString(lineBuf.ToArray());
                if (sb.Length > 0) sb.Append(" | ");
                sb.Append(line);

                if (line.Length >= 3)
                {
                    int parsed;
                    if (int.TryParse(line.Substring(0, 3), out parsed))
                    {
                        statusCode = parsed;
                    }
                    // Final line has space or end-of-line at index 3 (multi-line replies have '-')
                    if (line.Length == 3 || line[3] == ' ')
                    {
                        break;
                    }
                }
                else
                {
                    break;
                }
            }
            return sb.ToString();
        }

        private static void EnsureSmtpReply(Stream stream, int expectedCode, int altExpectedCode, string stepLabel)
        {
            int code;
            string reply = ReadSmtpResponse(stream, out code);
            if (code != expectedCode && (altExpectedCode <= 0 || code != altExpectedCode))
            {
                throw new InvalidOperationException(stepLabel + " falhou: " + reply);
            }
        }

        private static bool IsAuthFailureMessage(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            return text.IndexOf("535", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("534", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("5.7.8", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("5.7.9", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("BadCredentials", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("Username and Password", StringComparison.OrdinalIgnoreCase) >= 0 ||
                text.IndexOf("Application-specific password", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static string SendGmailDirectTlsWithFallback(
            string senderEmail,
            string appPassword,
            List<string> recipients,
            string subject,
            string htmlBody,
            List<PreparedMimeAttachment> attachments
        )
        {
            Program.ConfigureTls();
            string messageId = Guid.NewGuid().ToString("N");
            try
            {
                // Porta 465 (SSL/TLS implicito) — identico ao servidor Node/nodemailer, evita net_io_connectionclosed no .NET 4.0
                SendGmailDirectTlsOnPort("smtp.gmail.com", 465, true, senderEmail, appPassword, recipients, subject, htmlBody, attachments, messageId);
                return messageId;
            }
            catch (Exception ex465)
            {
                if (IsAuthFailureMessage(ex465.Message))
                {
                    throw;
                }
                try
                {
                    // Fallback automatico: porta 587 com STARTTLS via SslStream
                    SendGmailDirectTlsOnPort("smtp.gmail.com", 587, false, senderEmail, appPassword, recipients, subject, htmlBody, attachments, messageId);
                    return messageId;
                }
                catch (Exception ex587)
                {
                    if (IsAuthFailureMessage(ex587.Message))
                    {
                        throw;
                    }
                    throw new IOException("Porta 465: " + ex465.Message + " | Porta 587: " + ex587.Message, ex587);
                }
            }
        }

        private static void SendGmailDirectTlsOnPort(
            string host,
            int port,
            bool implicitSsl,
            string senderEmail,
            string appPassword,
            List<string> recipients,
            string subject,
            string htmlBody,
            List<PreparedMimeAttachment> attachments,
            string messageId
        )
        {
            using (TcpClient client = new TcpClient())
            {
                client.ReceiveTimeout = 60000;
                client.SendTimeout = 60000;

                IAsyncResult ar = client.BeginConnect(host, port, null, null);
                if (!ar.AsyncWaitHandle.WaitOne(20000, false))
                {
                    throw new TimeoutException("Tempo esgotado ao conectar em " + host + ":" + port + ".");
                }
                client.EndConnect(ar);

                Stream activeStream = client.GetStream();
                SslStream ssl = null;

                try
                {
                    if (implicitSsl)
                    {
                        ssl = AuthenticateTlsStream(activeStream, host);
                        activeStream = ssl;
                    }

                    EnsureSmtpReply(activeStream, 220, 0, "Saudacao SMTP");
                    WriteAsciiLine(activeStream, "EHLO meripoboti.local");
                    EnsureSmtpReply(activeStream, 250, 0, "EHLO");

                    if (!implicitSsl)
                    {
                        WriteAsciiLine(activeStream, "STARTTLS");
                        EnsureSmtpReply(activeStream, 220, 0, "STARTTLS");
                        ssl = AuthenticateTlsStream(activeStream, host);
                        activeStream = ssl;
                        WriteAsciiLine(activeStream, "EHLO meripoboti.local");
                        EnsureSmtpReply(activeStream, 250, 0, "EHLO TLS");
                    }

                    WriteAsciiLine(activeStream, "AUTH LOGIN");
                    EnsureSmtpReply(activeStream, 334, 0, "AUTH LOGIN");
                    WriteAsciiLine(activeStream, Convert.ToBase64String(Encoding.UTF8.GetBytes(senderEmail)));
                    EnsureSmtpReply(activeStream, 334, 0, "AUTH USER");
                    WriteAsciiLine(activeStream, Convert.ToBase64String(Encoding.UTF8.GetBytes(appPassword)));
                    EnsureSmtpReply(activeStream, 235, 0, "AUTH PASS");

                    WriteAsciiLine(activeStream, "MAIL FROM:<" + senderEmail + ">");
                    EnsureSmtpReply(activeStream, 250, 0, "MAIL FROM");

                    for (int i = 0; i < recipients.Count; i++)
                    {
                        WriteAsciiLine(activeStream, "RCPT TO:<" + recipients[i] + ">");
                        EnsureSmtpReply(activeStream, 250, 251, "RCPT TO");
                    }

                    WriteAsciiLine(activeStream, "DATA");
                    EnsureSmtpReply(activeStream, 354, 0, "DATA");

                    string boundary = "----=_MeriPoboTI_" + Guid.NewGuid().ToString("N");
                    StringBuilder hdr = new StringBuilder();
                    hdr.Append("From: ").Append(EncodeMimeHeaderUtf8("Central de TI Meri Pobo")).Append(" <").Append(senderEmail).Append(">\r\n");
                    hdr.Append("To: ").Append(string.Join(", ", recipients.ToArray())).Append("\r\n");
                    hdr.Append("Subject: ").Append(EncodeMimeHeaderUtf8(subject)).Append("\r\n");
                    hdr.Append("Date: ").Append(DateTime.UtcNow.ToString("ddd, dd MMM yyyy HH:mm:ss +0000", System.Globalization.CultureInfo.InvariantCulture)).Append("\r\n");
                    hdr.Append("Message-ID: <").Append(messageId).Append("@meripoboti.local>\r\n");
                    hdr.Append("MIME-Version: 1.0\r\n");
                    hdr.Append("Content-Type: multipart/mixed; boundary=\"").Append(boundary).Append("\"\r\n\r\n");

                    hdr.Append("--").Append(boundary).Append("\r\n");
                    hdr.Append("Content-Type: text/html; charset=UTF-8\r\n");
                    hdr.Append("Content-Transfer-Encoding: base64\r\n\r\n");
                    byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr.ToString());
                    activeStream.Write(hdrBytes, 0, hdrBytes.Length);

                    WriteBase64Wrapped(activeStream, Encoding.UTF8.GetBytes(htmlBody));

                    for (int i = 0; i < attachments.Count; i++)
                    {
                        PreparedMimeAttachment att = attachments[i];
                        string safeAsciiName = att.FileName.Replace("\"", "'").Replace("\r", "").Replace("\n", "");
                        StringBuilder partHdr = new StringBuilder();
                        partHdr.Append("\r\n--").Append(boundary).Append("\r\n");
                        partHdr.Append("Content-Type: ").Append(att.MimeType).Append("; name=\"").Append(safeAsciiName).Append("\"\r\n");
                        partHdr.Append("Content-Disposition: attachment; filename=\"").Append(safeAsciiName).Append("\"\r\n");
                        partHdr.Append("Content-Transfer-Encoding: base64\r\n\r\n");
                        byte[] partHdrBytes = Encoding.ASCII.GetBytes(partHdr.ToString());
                        activeStream.Write(partHdrBytes, 0, partHdrBytes.Length);
                        WriteBase64Wrapped(activeStream, att.Data);
                    }

                    byte[] endBytes = Encoding.ASCII.GetBytes("\r\n--" + boundary + "--\r\n.\r\n");
                    activeStream.Write(endBytes, 0, endBytes.Length);
                    activeStream.Flush();

                    EnsureSmtpReply(activeStream, 250, 0, "Envio do corpo");

                    try
                    {
                        WriteAsciiLine(activeStream, "QUIT");
                    }
                    catch { }
                }
                finally
                {
                    if (ssl != null)
                    {
                        try { ssl.Dispose(); } catch { }
                    }
                }
            }
        }

        private static SslStream AuthenticateTlsStream(Stream innerStream, string host)
        {
            SslStream ssl = new SslStream(innerStream, false);
            try
            {
                // 3072 = Tls12, 768 = Tls11 (compativel com compilacao no .NET Framework 4.0)
                ssl.AuthenticateAsClient(host, null, (SslProtocols)3072 | (SslProtocols)768 | SslProtocols.Tls, false);
                return ssl;
            }
            catch
            {
                try { ssl.Dispose(); } catch { }
                throw;
            }
        }
    }
}
