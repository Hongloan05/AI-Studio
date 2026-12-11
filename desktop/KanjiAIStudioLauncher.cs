using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace KanjiAIStudioLauncher
{
    internal static class Program
    {
        private const string DefaultProjectDir = "__DEFAULT_PROJECT_DIR__";
        private const string DefaultNodeExe = "__DEFAULT_NODE_EXE__";
        private const string AppUrl = "http://127.0.0.1:3001";
        private const string HealthUrl = "http://127.0.0.1:3001/api/health";
        private const string MutexName = "Local\\KanjiAIStudioLauncherMutex";
        private const string OpenEventName = "Local\\KanjiAIStudioOpenBrowser";

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    SignalExistingInstance();
                    return;
                }

                string nodeExe = ResolveNodeExecutable();
                if (string.IsNullOrEmpty(nodeExe))
                {
                    MessageBox.Show(
                        "Không tìm thấy Node.js (yêu cầu Node.js 22.18 trở lên).\nHãy cài đặt Node.js từ nodejs.org rồi chạy lại.",
                        "Kanji AI Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

#if PORTABLE
                string projectDir;
                bool restartingForExeUpdate;
                try { projectDir = PortableInstall.Prepare(nodeExe, out restartingForExeUpdate); }
                catch (Exception ex)
                {
                    MessageBox.Show(ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
                if (restartingForExeUpdate)
                {
                    return;
                }
#else
                string projectDir = ResolveProjectDirectory();
#endif
                if (string.IsNullOrEmpty(projectDir))
                {
                    return;
                }

                using (LauncherContext context = new LauncherContext(projectDir, nodeExe))
                {
                    Application.Run(context);
                }
            }
        }

        private static void SignalExistingInstance()
        {
            try
            {
                using (EventWaitHandle openEvent = EventWaitHandle.OpenExisting(OpenEventName))
                {
                    openEvent.Set();
                    return;
                }
            }
            catch
            {
                // Fall back to opening the URL directly if the event handle is unavailable.
            }

            if (IsServerHealthy())
            {
                OpenBrowser(AppUrl);
            }
        }

        internal static bool IsValidProjectDir(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return false;
            try
            {
                return Directory.Exists(dir)
                    && File.Exists(Path.Combine(dir, "server", "index.ts"))
                    && File.Exists(Path.Combine(dir, "package.json"));
            }
            catch
            {
                return false;
            }
        }

        private static string GetAppDataDir()
        {
            string dir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "KanjiAIStudio"
            );
            Directory.CreateDirectory(dir);
            return dir;
        }

        internal static string GetSavedProjectPathFile()
        {
            return Path.Combine(GetAppDataDir(), "project-path.txt");
        }

        internal static string GetServerLogPath()
        {
            return Path.Combine(GetAppDataDir(), "server.log");
        }

        private static string ResolveProjectDirectory()
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            if (IsValidProjectDir(exeDir)) return exeDir;

            string savedPathFile = GetSavedProjectPathFile();
            if (File.Exists(savedPathFile))
            {
                string saved = File.ReadAllText(savedPathFile, Encoding.UTF8).Trim();
                if (IsValidProjectDir(saved)) return saved;
            }

            if (IsValidProjectDir(DefaultProjectDir)) return DefaultProjectDir;

            return PromptForProjectDirectory(null);
        }

        internal static string PromptForProjectDirectory(string initialPath)
        {
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "Chọn thư mục chứa mã nguồn Kanji AI Studio (có server/index.ts và package.json):";
                dialog.ShowNewFolderButton = false;
                if (!string.IsNullOrEmpty(initialPath) && Directory.Exists(initialPath))
                {
                    dialog.SelectedPath = initialPath;
                }
                while (dialog.ShowDialog() == DialogResult.OK)
                {
                    if (IsValidProjectDir(dialog.SelectedPath))
                    {
                        File.WriteAllText(GetSavedProjectPathFile(), dialog.SelectedPath, Encoding.UTF8);
                        return dialog.SelectedPath;
                    }
                    MessageBox.Show(
                        "Thư mục vừa chọn không chứa server\\index.ts và package.json của Kanji AI Studio.",
                        "Kanji AI Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                }
            }
            return null;
        }

        private static string ResolveNodeExecutable()
        {
            if (!string.IsNullOrEmpty(DefaultNodeExe) && DefaultNodeExe != "__DEFAULT_NODE_EXE__" && File.Exists(DefaultNodeExe))
            {
                return DefaultNodeExe;
            }

            string[] commonPaths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
            };
            foreach (string candidate in commonPaths)
            {
                if (!string.IsNullOrEmpty(candidate) && File.Exists(candidate)) return candidate;
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (string dir in dirs)
            {
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch
                {
                    // Ignore malformed PATH entries.
                }
            }
            return null;
        }

        internal static bool IsServerHealthy()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)res.StatusCode != 200) return false;
                    using (StreamReader reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        return body.IndexOf("Kanji AI Studio", StringComparison.Ordinal) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        internal static void OpenBrowser(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("Không thể mở trình duyệt tại " + url + "\n" + ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        internal static void OpenFolder(string folder)
        {
            try
            {
                Directory.CreateDirectory(folder);
                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + folder + "\"") { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("Không thể mở thư mục: " + ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }

    internal sealed class LauncherContext : ApplicationContext
    {
        private readonly string _nodeExe;
        private readonly NotifyIcon _trayIcon;
        private readonly EventWaitHandle _openEvent;
        private readonly Thread _signalThread;
        private readonly object _logLock = new object();
        private string _projectDir;
        private Process _serverProcess;
        private bool _serverOwned;
        private volatile bool _exiting;

        public LauncherContext(string projectDir, string nodeExe)
        {
            _projectDir = projectDir;
            _nodeExe = nodeExe;

            bool createdEvent;
            _openEvent = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\KanjiAIStudioOpenBrowser", out createdEvent);

            ContextMenuStrip menu = new ContextMenuStrip();
            ToolStripMenuItem openItem = new ToolStripMenuItem("Mở Kanji AI Studio", null, OnOpenApp);
            openItem.Font = new Font(openItem.Font, FontStyle.Bold);
            menu.Items.Add(openItem);
            menu.Items.Add(new ToolStripMenuItem("Mở thư mục Output", null, OnOpenOutput));
            menu.Items.Add(new ToolStripMenuItem("Mở thư mục dự án", null, OnOpenProject));
            menu.Items.Add(new ToolStripMenuItem("Xem log máy chủ", null, OnOpenLog));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Đổi thư mục dự án...", null, OnChangeProject));
            menu.Items.Add(new ToolStripMenuItem("Kiểm tra cập nhật từ GitHub", null, OnCheckUpdate));
            menu.Items.Add(new ToolStripMenuItem("Khởi động lại máy chủ", null, OnRestartServer));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(new ToolStripMenuItem("Thoát Kanji AI Studio", null, OnExit));

            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                appIcon = SystemIcons.Application;
            }

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = appIcon ?? SystemIcons.Application;
            _trayIcon.Text = "Kanji AI Studio (http://127.0.0.1:3001)";
            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.DoubleClick += OnOpenApp;
            _trayIcon.Visible = true;

            _signalThread = new Thread(ListenForOpenSignals);
            _signalThread.IsBackground = true;
            _signalThread.Start();

            Thread bootThread = new Thread(BootAndOpen);
            bootThread.IsBackground = true;
            bootThread.Start();
        }

        private void ListenForOpenSignals()
        {
            while (!_exiting)
            {
                try
                {
                    if (_openEvent.WaitOne(500) && !_exiting)
                    {
                        Program.OpenBrowser("http://127.0.0.1:3001");
                    }
                }
                catch
                {
                    break;
                }
            }
        }

        private void BootAndOpen()
        {
            if (StartServerIfNeeded())
            {
                Program.OpenBrowser("http://127.0.0.1:3001");
            }
        }

        private bool EnsureProductionBuild()
        {
            string distIndex = Path.Combine(_projectDir, "dist", "index.html");
            if (File.Exists(distIndex)) return true;

            string npmCmd = Path.Combine(Path.GetDirectoryName(_nodeExe) ?? "", "npm.cmd");
            if (!File.Exists(npmCmd)) npmCmd = "npm.cmd";

            _trayIcon.ShowBalloonTip(3000, "Kanji AI Studio", "Đang build giao diện lần đầu, vui lòng đợi...", ToolTipIcon.Info);

            try
            {
                string nodeDir = Path.GetDirectoryName(_nodeExe) ?? "";
                ProcessStartInfo psi = new ProcessStartInfo(npmCmd, "run build");
                psi.WorkingDirectory = _projectDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                if (!string.IsNullOrEmpty(nodeDir))
                {
                    string currentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                    psi.EnvironmentVariables["PATH"] = nodeDir + ";" + currentPath;
                }
                using (Process build = Process.Start(psi))
                {
                    string output = build.StandardOutput.ReadToEnd();
                    string error = build.StandardError.ReadToEnd();
                    build.WaitForExit();
                    AppendLog("[build]\n" + output + "\n" + error);
                    if (build.ExitCode != 0 || !File.Exists(distIndex))
                    {
                        MessageBox.Show(
                            "Không thể build Kanji AI Studio.\nKiểm tra log tại: " + Program.GetServerLogPath(),
                            "Kanji AI Studio",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Error
                        );
                        return false;
                    }
                }
                return true;
            }
            catch (Exception ex)
            {
                MessageBox.Show("Lỗi khi build Kanji AI Studio: " + ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        private bool StartServerIfNeeded()
        {
            if (Program.IsServerHealthy())
            {
                _serverOwned = false;
                _trayIcon.ShowBalloonTip(2000, "Kanji AI Studio", "Đã kết nối máy chủ đang chạy tại http://127.0.0.1:3001", ToolTipIcon.Info);
                return true;
            }

            if (!EnsureProductionBuild()) return false;

            try
            {
                string logPath = Program.GetServerLogPath();
                File.WriteAllText(logPath, string.Format("[{0:yyyy-MM-dd HH:mm:ss}] Starting Kanji AI Studio in {1}\r\n", DateTime.Now, _projectDir), Encoding.UTF8);

                ProcessStartInfo psi = new ProcessStartInfo(_nodeExe, "server/index.ts --production");
                psi.WorkingDirectory = _projectDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                Process proc = new Process();
                proc.StartInfo = psi;
                proc.EnableRaisingEvents = true;
                proc.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data + "\r\n");
                };
                proc.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (!string.IsNullOrEmpty(e.Data)) AppendLog("[err] " + e.Data + "\r\n");
                };

                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                _serverProcess = proc;
                _serverOwned = true;

                DateTime deadline = DateTime.UtcNow.AddSeconds(20);
                while (DateTime.UtcNow < deadline && !_exiting)
                {
                    if (Program.IsServerHealthy())
                    {
                        _trayIcon.ShowBalloonTip(2000, "Kanji AI Studio", "Đang chạy tại http://127.0.0.1:3001", ToolTipIcon.Info);
                        return true;
                    }
                    if (proc.HasExited) break;
                    Thread.Sleep(250);
                }

                string detail = File.Exists(logPath) ? File.ReadAllText(logPath, Encoding.UTF8) : "";
                if (detail.Length > 600) detail = detail.Substring(detail.Length - 600);
                MessageBox.Show(
                    "Máy chủ không khởi động được trên cổng 3001.\n\n" + detail,
                    "Kanji AI Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }
            catch (Exception ex)
            {
                MessageBox.Show("Không thể khởi động máy chủ: " + ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
        }

        private void AppendLog(string text)
        {
            lock (_logLock)
            {
                try
                {
                    File.AppendAllText(Program.GetServerLogPath(), text, Encoding.UTF8);
                }
                catch
                {
                    // Ignore transient log file locks.
                }
            }
        }

        private void StopOwnedServer()
        {
            if (!_serverOwned || _serverProcess == null) return;
            try
            {
                if (!_serverProcess.HasExited)
                {
                    int pid = _serverProcess.Id;
                    try
                    {
                        ProcessStartInfo killer = new ProcessStartInfo("taskkill.exe", string.Format("/PID {0} /T /F", pid));
                        killer.UseShellExecute = false;
                        killer.CreateNoWindow = true;
                        using (Process killProc = Process.Start(killer))
                        {
                            killProc.WaitForExit(3000);
                        }
                    }
                    catch
                    {
                        _serverProcess.Kill();
                    }
                }
            }
            catch
            {
                // Ignore if already exited.
            }
            finally
            {
                try { _serverProcess.Dispose(); } catch { }
                _serverProcess = null;
                _serverOwned = false;
            }
        }

        private void OnOpenApp(object sender, EventArgs e)
        {
            if (!Program.IsServerHealthy())
            {
                Thread t = new Thread(BootAndOpen);
                t.IsBackground = true;
                t.Start();
            }
            else
            {
                Program.OpenBrowser("http://127.0.0.1:3001");
            }
        }

        private void OnOpenOutput(object sender, EventArgs e)
        {
            Program.OpenFolder(Path.Combine(_projectDir, "output"));
        }

        private void OnOpenProject(object sender, EventArgs e)
        {
            Program.OpenFolder(_projectDir);
        }

        private void OnOpenLog(object sender, EventArgs e)
        {
            string logPath = Program.GetServerLogPath();
            if (!File.Exists(logPath)) File.WriteAllText(logPath, "", Encoding.UTF8);
            try
            {
                Process.Start(new ProcessStartInfo(logPath) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                MessageBox.Show("Không mở được file log: " + ex.Message, "Kanji AI Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private void OnChangeProject(object sender, EventArgs e)
        {
            string selected = Program.PromptForProjectDirectory(_projectDir);
            if (!string.IsNullOrEmpty(selected) && selected != _projectDir)
            {
                _projectDir = selected;
                OnRestartServer(sender, e);
            }
        }

        private void OnRestartServer(object sender, EventArgs e)
        {
            StopOwnedServer();
            Thread t = new Thread(BootAndOpen);
            t.IsBackground = true;
            t.Start();
        }

        private void OnCheckUpdate(object sender, EventArgs e)
        {
            Thread t = new Thread(RunManualUpdateCheck);
            t.IsBackground = true;
            t.Start();
        }

        private void RunManualUpdateCheck()
        {
            string remoteSha = GitHubUpdater.FetchRemoteMainSha();
            if (string.IsNullOrEmpty(remoteSha))
            {
                MessageBox.Show(
                    "Không kết nối được GitHub (https://github.com/Hongloan05/AI-Studio).\nHãy kiểm tra Internet rồi thử lại.",
                    "Kanji AI Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            string gitDir = Path.Combine(_projectDir, ".git");
            if (Directory.Exists(gitDir))
            {
                string localGitSha = RunGitRevParseHead(_projectDir);
                if (!string.IsNullOrEmpty(localGitSha) && string.Equals(localGitSha, remoteSha, StringComparison.OrdinalIgnoreCase))
                {
                    MessageBox.Show(
                        "Mã nguồn đang ở phiên bản mới nhất (" + remoteSha.Substring(0, 7) + ").",
                        "Kanji AI Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    return;
                }

                DialogResult answer = MessageBox.Show(
                    "GitHub có bản cập nhật mới (" + remoteSha.Substring(0, 7) + ").\nThư mục hiện tại là repo Git phát triển — bạn có muốn mở trang GitHub để xem hoặc kéo cập nhật không?",
                    "Kanji AI Studio",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information
                );
                if (answer == DialogResult.Yes)
                {
                    Program.OpenBrowser("https://github.com/Hongloan05/AI-Studio");
                }
                return;
            }

            string localSha = GitHubUpdater.ReadLocalVersion(_projectDir);
            if (!string.IsNullOrEmpty(localSha) && string.Equals(localSha, remoteSha, StringComparison.OrdinalIgnoreCase))
            {
                MessageBox.Show(
                    "Kanji AI Studio đang ở phiên bản mới nhất (" + remoteSha.Substring(0, 7) + ").",
                    "Kanji AI Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                return;
            }

            StopOwnedServer();
            try
            {
                bool allowSelfExe = false;
#if PORTABLE
                allowSelfExe = true;
#endif
                bool scheduledRestart;
                GitHubUpdater.ApplyArchiveUpdate(_projectDir, remoteSha, _nodeExe, allowSelfExe, AppendLog, out scheduledRestart);
                if (scheduledRestart)
                {
                    _exiting = true;
                    try { _openEvent.Set(); } catch { }
                    _trayIcon.Visible = false;
                    Application.Exit();
                    return;
                }
                _trayIcon.ShowBalloonTip(2500, "Kanji AI Studio", "Đã cập nhật lên bản mới (" + remoteSha.Substring(0, 7) + "). Đang khởi động lại...", ToolTipIcon.Info);
                BootAndOpen();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Không thể cập nhật từ GitHub: " + ex.Message,
                    "Kanji AI Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private static string RunGitRevParseHead(string projectDir)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("git.exe", "rev-parse HEAD");
                psi.WorkingDirectory = projectDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                using (Process p = Process.Start(psi))
                {
                    string outText = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(3000);
                    return p.ExitCode == 0 ? GitHubUpdater.NormalizeSha(outText) : null;
                }
            }
            catch
            {
                return null;
            }
        }

        private void OnExit(object sender, EventArgs e)
        {
            _exiting = true;
            try { _openEvent.Set(); } catch { }
            StopOwnedServer();
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            try { _openEvent.Dispose(); } catch { }
            ExitThread();
        }
    }
}
