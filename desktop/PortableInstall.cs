using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace KanjiAIStudioLauncher
{
    internal sealed class UpdateStatusWindow : Form
    {
        private readonly Label _statusLabel;

        private UpdateStatusWindow(string initialMessage)
        {
            Text = "Kanji AI Studio";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            ControlBox = false;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(420, 128);
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                // Ignore icon extraction errors.
            }

            _statusLabel = new Label();
            _statusLabel.AutoSize = false;
            _statusLabel.Location = new Point(20, 18);
            _statusLabel.Size = new Size(380, 46);
            _statusLabel.Text = initialMessage;

            ProgressBar bar = new ProgressBar();
            bar.Style = ProgressBarStyle.Marquee;
            bar.MarqueeAnimationSpeed = 30;
            bar.Location = new Point(20, 74);
            bar.Size = new Size(380, 22);

            Controls.Add(_statusLabel);
            Controls.Add(bar);
        }

        internal static UpdateStatusWindow Open(string initialMessage)
        {
            UpdateStatusWindow form = null;
            using (ManualResetEvent ready = new ManualResetEvent(false))
            {
                Thread uiThread = new Thread(delegate()
                {
                    form = new UpdateStatusWindow(initialMessage);
                    form.Shown += delegate { ready.Set(); };
                    Application.Run(form);
                });
                uiThread.SetApartmentState(ApartmentState.STA);
                uiThread.IsBackground = true;
                uiThread.Start();
                ready.WaitOne(5000);
            }
            return form;
        }

        internal void SetStatus(string text)
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired)
                {
                    BeginInvoke(new Action<string>(SetStatus), text);
                    return;
                }
                _statusLabel.Text = text;
            }
            catch
            {
                // Ignore if window already closing.
            }
        }

        internal void CloseSafely()
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired)
                {
                    BeginInvoke(new Action(CloseSafely));
                    return;
                }
                Close();
            }
            catch
            {
                // Ignore if window already closed.
            }
        }
    }

    internal static class GitHubUpdater
    {
        internal const string EmbeddedCommit = "__EMBEDDED_COMMIT__";
        internal const string VersionFileName = ".app-version";
        internal const string SetupMarkerName = ".setup-complete";
        private const string ExeUpdateMarkerName = ".exe-update-sha";
        private const string GitRefsUrl = "https://github.com/Hongloan05/AI-Studio.git/info/refs?service=git-upload-pack";
        private const string GitCommitApiUrl = "https://api.github.com/repos/Hongloan05/AI-Studio/commits/main";
        private const string MainZipUrl = "https://github.com/Hongloan05/AI-Studio/archive/refs/heads/main.zip";

        private static readonly string[] ReplaceableCodeDirectories = new string[]
        {
            "desktop", "public", "reference", "remotion", "scripts", "server", "shared", "src", "tests"
        };

        private static readonly HashSet<string> PreservedRootFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            VersionFileName, SetupMarkerName, ExeUpdateMarkerName
        };

        private static readonly HashSet<string> SkippedArchiveDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".git", ".github", ".idea", ".vscode", ".npm-cache", "data", "dist", "downloads", "node_modules", "output"
        };

        internal static void EnableModernTls()
        {
            try
            {
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072 | (SecurityProtocolType)12288;
            }
            catch
            {
                try
                {
                    ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
                }
                catch
                {
                    // Rely on OS default protocol when TLS 1.2 enum value is unavailable.
                }
            }
        }

        internal static string NormalizeSha(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            string trimmed = raw.Trim().ToLowerInvariant();
            if (trimmed.Length != 40) return null;
            for (int i = 0; i < trimmed.Length; i++)
            {
                char c = trimmed[i];
                bool isHex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
                if (!isHex) return null;
            }
            return trimmed;
        }

        internal static string ReadLocalVersion(string projectDir)
        {
            try
            {
                string file = Path.Combine(projectDir, VersionFileName);
                if (!File.Exists(file)) return null;
                return NormalizeSha(File.ReadAllText(file, Encoding.UTF8));
            }
            catch
            {
                return null;
            }
        }

        internal static string FetchRemoteMainSha()
        {
            EnableModernTls();
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(GitRefsUrl);
                req.Method = "GET";
                req.Timeout = 3500;
                req.ReadWriteTimeout = 3500;
                req.UserAgent = "git/2.40";
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader reader = new StreamReader(res.GetResponseStream(), Encoding.ASCII))
                {
                    string body = reader.ReadToEnd();
                    Match m = Regex.Match(body, @"([0-9a-f]{40})\s+refs/heads/main(?:\0|\r|\n|\s|$)", RegexOptions.IgnoreCase);
                    string sha = m.Success ? NormalizeSha(m.Groups[1].Value) : null;
                    if (sha != null) return sha;
                }
            }
            catch
            {
                // Fall back to GitHub REST API below.
            }

            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(GitCommitApiUrl);
                req.Method = "GET";
                req.Timeout = 3500;
                req.ReadWriteTimeout = 3500;
                req.UserAgent = "KanjiAIStudioLauncher/1.0";
                req.Accept = "application/vnd.github.sha";
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader reader = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                {
                    return NormalizeSha(reader.ReadToEnd());
                }
            }
            catch
            {
                return null;
            }
        }

        internal static bool ApplyArchiveUpdate(
            string appDir,
            string remoteSha,
            string nodeExe,
            bool allowSelfExeReplace,
            Action<string> onLog,
            out bool scheduledExeRestart)
        {
            scheduledExeRestart = false;
            EnableModernTls();
            string parent = Path.GetDirectoryName(appDir) ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "KanjiAIStudio"
            );
            string staging = Path.Combine(parent, "update-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(staging);
            UpdateStatusWindow splash = UpdateStatusWindow.Open("Đang tải bản cập nhật mới từ GitHub...");

            try
            {
                string archivePath = Path.Combine(staging, "main.zip");
                DownloadFile(MainZipUrl, archivePath);

                splash.SetStatus("Đang giải nén mã nguồn mới...");
                string extracted = Path.Combine(staging, "src");
                ZipFile.ExtractToDirectory(archivePath, extracted);
                string sourceRoot = FindPackageRoot(extracted);
                if (sourceRoot == null)
                {
                    throw new InvalidOperationException("Gói cập nhật từ GitHub thiếu package.json.");
                }

                string oldPkgHash = FileSha256(Path.Combine(appDir, "package.json"));
                string oldLockHash = FileSha256(Path.Combine(appDir, "package-lock.json"));

                splash.SetStatus("Đang cập nhật mã nguồn (giữ nguyên cấu hình, API key và video đã tạo)...");
                SyncAppFiles(sourceRoot, appDir);

                string newPkgHash = FileSha256(Path.Combine(appDir, "package.json"));
                string newLockHash = FileSha256(Path.Combine(appDir, "package-lock.json"));
                bool hasNodeModules = Directory.Exists(Path.Combine(appDir, "node_modules"));
                bool needsNpmCi = !hasNodeModules
                    || !string.Equals(oldPkgHash, newPkgHash, StringComparison.OrdinalIgnoreCase)
                    || !string.Equals(oldLockHash, newLockHash, StringComparison.OrdinalIgnoreCase);

                if (needsNpmCi)
                {
                    splash.SetStatus("Đang cập nhật thư viện (npm ci)...");
                    RunNpmCommand(appDir, nodeExe, "ci", onLog);
                }

                string distDir = Path.Combine(appDir, "dist");
                if (Directory.Exists(distDir))
                {
                    Directory.Delete(distDir, true);
                }

                splash.SetStatus("Đang đóng gói bản chạy mới (npm run build)...");
                RunNpmCommand(appDir, nodeExe, "run build", onLog);

                File.WriteAllText(Path.Combine(appDir, SetupMarkerName), "ok", Encoding.UTF8);
                if (!string.IsNullOrEmpty(remoteSha))
                {
                    File.WriteAllText(Path.Combine(appDir, VersionFileName), remoteSha, Encoding.UTF8);
                }

                if (allowSelfExeReplace)
                {
                    string candidateExe = Path.Combine(sourceRoot, "downloads", "KanjiAIStudio.exe");
                    scheduledExeRestart = TryScheduleExeSelfUpdate(appDir, candidateExe);
                }
                return true;
            }
            finally
            {
                splash.CloseSafely();
                try
                {
                    if (Directory.Exists(staging)) Directory.Delete(staging, true);
                }
                catch
                {
                    // Ignore transient cleanup locks on temp folder.
                }
            }
        }

        internal static void RunNpmCommand(string appDir, string nodeExe, string npmArgs, Action<string> onLog)
        {
            string nodeDir = Path.GetDirectoryName(nodeExe) ?? "";
            string npmCmd = Path.Combine(nodeDir, "npm.cmd");
            if (!File.Exists(npmCmd)) npmCmd = "npm.cmd";

            ProcessStartInfo psi = new ProcessStartInfo(npmCmd, npmArgs);
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            if (!string.IsNullOrEmpty(nodeDir))
            {
                string currentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                psi.EnvironmentVariables["PATH"] = nodeDir + ";" + currentPath;
            }

            using (Process proc = Process.Start(psi))
            {
                string stdout = proc.StandardOutput.ReadToEnd();
                string stderr = proc.StandardError.ReadToEnd();
                proc.WaitForExit();
                if (onLog != null)
                {
                    onLog("[npm " + npmArgs + "]\r\n" + stdout + "\r\n" + stderr + "\r\n");
                }
                if (proc.ExitCode != 0)
                {
                    string detail = (stderr + "\n" + stdout).Trim();
                    if (detail.Length > 500) detail = detail.Substring(detail.Length - 500);
                    throw new InvalidOperationException("Lệnh npm " + npmArgs + " thất bại:\n" + detail);
                }
            }
        }

        private static void DownloadFile(string url, string destinationPath)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.AllowAutoRedirect = true;
            req.Timeout = 60000;
            req.ReadWriteTimeout = 60000;
            req.UserAgent = "KanjiAIStudioLauncher/1.0";
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            using (Stream input = res.GetResponseStream())
            using (FileStream output = File.Create(destinationPath))
            {
                input.CopyTo(output);
            }
        }

        private static string FindPackageRoot(string extractedDir)
        {
            if (File.Exists(Path.Combine(extractedDir, "package.json"))) return extractedDir;
            string[] dirs = Directory.GetDirectories(extractedDir);
            for (int i = 0; i < dirs.Length; i++)
            {
                if (File.Exists(Path.Combine(dirs[i], "package.json"))) return dirs[i];
            }
            return null;
        }

        private static void SyncAppFiles(string sourceRoot, string targetRoot)
        {
            Directory.CreateDirectory(targetRoot);

            for (int i = 0; i < ReplaceableCodeDirectories.Length; i++)
            {
                string dirName = ReplaceableCodeDirectories[i];
                string srcSub = Path.Combine(sourceRoot, dirName);
                if (!Directory.Exists(srcSub)) continue;

                string dstSub = Path.Combine(targetRoot, dirName);
                if (Directory.Exists(dstSub))
                {
                    Directory.Delete(dstSub, true);
                }
                CopyDirectoryRecursive(srcSub, dstSub);
            }

            foreach (string srcDir in Directory.GetDirectories(sourceRoot))
            {
                string name = Path.GetFileName(srcDir);
                if (SkippedArchiveDirs.Contains(name)) continue;
                bool isStandard = false;
                for (int i = 0; i < ReplaceableCodeDirectories.Length; i++)
                {
                    if (string.Equals(ReplaceableCodeDirectories[i], name, StringComparison.OrdinalIgnoreCase))
                    {
                        isStandard = true;
                        break;
                    }
                }
                if (!isStandard)
                {
                    CopyDirectoryRecursive(srcDir, Path.Combine(targetRoot, name));
                }
            }

            // Update tracked data seed while preserving all user data (gemini.dpapi, settings, audio, jobs).
            string srcSeed = Path.Combine(sourceRoot, "data", "kanji.seed.json");
            if (File.Exists(srcSeed))
            {
                string dstData = Path.Combine(targetRoot, "data");
                Directory.CreateDirectory(dstData);
                File.Copy(srcSeed, Path.Combine(dstData, "kanji.seed.json"), true);
            }

            foreach (string srcFile in Directory.GetFiles(sourceRoot))
            {
                string fileName = Path.GetFileName(srcFile);
                if (PreservedRootFiles.Contains(fileName)) continue;
                File.Copy(srcFile, Path.Combine(targetRoot, fileName), true);
            }
        }

        private static void CopyDirectoryRecursive(string sourceDir, string targetDir)
        {
            Directory.CreateDirectory(targetDir);
            foreach (string file in Directory.GetFiles(sourceDir))
            {
                File.Copy(file, Path.Combine(targetDir, Path.GetFileName(file)), true);
            }
            foreach (string dir in Directory.GetDirectories(sourceDir))
            {
                CopyDirectoryRecursive(dir, Path.Combine(targetDir, Path.GetFileName(dir)));
            }
        }

        private static string FileSha256(string path)
        {
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
            using (FileStream fs = File.OpenRead(path))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static bool CanWriteToDirectory(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return false;
            string probe = Path.Combine(dir, ".write-test-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                File.WriteAllText(probe, "1");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool TryScheduleExeSelfUpdate(string appDir, string candidateExe)
        {
            if (!File.Exists(candidateExe)) return false;
            string currentExe = Application.ExecutablePath;
            if (string.IsNullOrEmpty(currentExe) || !File.Exists(currentExe)) return false;

            string candidateHash = FileSha256(candidateExe);
            string currentHash = FileSha256(currentExe);
            if (string.IsNullOrEmpty(candidateHash) || string.Equals(candidateHash, currentHash, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string markerFile = Path.Combine(appDir, ExeUpdateMarkerName);
            try
            {
                if (File.Exists(markerFile) && string.Equals(File.ReadAllText(markerFile, Encoding.UTF8).Trim(), candidateHash, StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }
            catch
            {
                // Continue if marker cannot be read.
            }

            string exeDir = Path.GetDirectoryName(currentExe);
            if (!CanWriteToDirectory(exeDir)) return false;

            try
            {
                string dataRoot = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "KanjiAIStudio"
                );
                Directory.CreateDirectory(dataRoot);
                string stagedExe = Path.Combine(dataRoot, "KanjiAIStudio.update.exe");
                File.Copy(candidateExe, stagedExe, true);
                File.WriteAllText(markerFile, candidateHash, Encoding.UTF8);

                string updaterBat = Path.Combine(dataRoot, "apply-exe-update.bat");
                string script =
                    "@echo off\r\n" +
                    "chcp 65001 >nul\r\n" +
                    "for /L %%i in (1,1,40) do (\r\n" +
                    "  copy /y \"" + stagedExe + "\" \"" + currentExe + "\" >nul 2>nul\r\n" +
                    "  if not errorlevel 1 goto done\r\n" +
                    "  ping -n 2 127.0.0.1 >nul\r\n" +
                    ")\r\n" +
                    ":done\r\n" +
                    "del /f /q \"" + stagedExe + "\" >nul 2>nul\r\n" +
                    "start \"\" \"" + currentExe + "\"\r\n" +
                    "del /f /q \"%~f0\" >nul 2>nul\r\n";
                File.WriteAllText(updaterBat, script, new UTF8Encoding(false));

                ProcessStartInfo psi = new ProcessStartInfo(
                    Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                    "/d /c \"" + updaterBat + "\""
                );
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                Process.Start(psi);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

#if PORTABLE
    internal static class PortableInstall
    {
        internal static string Prepare(string nodeExe, out bool restartingForExeUpdate)
        {
            restartingForExeUpdate = false;
            string parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KanjiAIStudio");
            string app = Path.Combine(parent, "windows-app");
            Directory.CreateDirectory(parent);

            if (!Directory.Exists(app))
            {
                string staging = Path.Combine(parent, Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(staging);
                UpdateStatusWindow splash = UpdateStatusWindow.Open("Đang giải nén Kanji AI Studio lần đầu...");
                try
                {
                    string zip = Path.Combine(staging, "app.zip");
                    using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
                    using (Stream target = File.Create(zip))
                    {
                        source.CopyTo(target);
                    }
                    string extracted = Path.Combine(staging, "app");
                    ZipFile.ExtractToDirectory(zip, extracted);
                    Directory.Move(extracted, app);
                }
                finally
                {
                    splash.CloseSafely();
                    try { Directory.Delete(staging, true); } catch { }
                }

                string embeddedSha = GitHubUpdater.NormalizeSha(GitHubUpdater.EmbeddedCommit);
                if (!string.IsNullOrEmpty(embeddedSha))
                {
                    File.WriteAllText(Path.Combine(app, GitHubUpdater.VersionFileName), embeddedSha, Encoding.UTF8);
                }
            }

            string remoteSha = GitHubUpdater.FetchRemoteMainSha();
            string localSha = GitHubUpdater.ReadLocalVersion(app);
            if (!string.IsNullOrEmpty(remoteSha) && !string.Equals(remoteSha, localSha, StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    GitHubUpdater.ApplyArchiveUpdate(app, remoteSha, nodeExe, true, null, out restartingForExeUpdate);
                    if (restartingForExeUpdate) return null;
                }
                catch (Exception ex)
                {
                    if (!File.Exists(Path.Combine(app, GitHubUpdater.SetupMarkerName)))
                    {
                        throw new InvalidOperationException("Không thể cập nhật từ GitHub: " + ex.Message, ex);
                    }
                    // If already installed offline, warn briefly and still start existing local version.
                    MessageBox.Show(
                        "Có bản cập nhật mới nhưng cập nhật tự động tạm thời thất bại:\n" + ex.Message + "\n\nỨng dụng sẽ khởi chạy bản hiện có.",
                        "Kanji AI Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                }
            }

            if (!File.Exists(Path.Combine(app, GitHubUpdater.SetupMarkerName)))
            {
                UpdateStatusWindow setupSplash = UpdateStatusWindow.Open("Đang cài đặt thư viện và build giao diện lần đầu...");
                try
                {
                    string nodeDir = Path.GetDirectoryName(nodeExe) ?? "";
                    ProcessStartInfo setup = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), "/d /c setup.bat");
                    setup.WorkingDirectory = app;
                    setup.UseShellExecute = false;
                    setup.CreateNoWindow = true;
                    setup.RedirectStandardOutput = true;
                    setup.RedirectStandardError = true;
                    if (!string.IsNullOrEmpty(nodeDir))
                    {
                        string currentPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                        setup.EnvironmentVariables["PATH"] = nodeDir + ";" + currentPath;
                    }
                    using (Process process = Process.Start(setup))
                    {
                        process.StandardOutput.ReadToEnd();
                        process.StandardError.ReadToEnd();
                        process.WaitForExit();
                        if (process.ExitCode != 0)
                        {
                            throw new InvalidOperationException("Cài đặt chưa hoàn tất. Hãy kiểm tra kết nối Internet, cài Node.js 22.18 trở lên kèm npm rồi mở lại file EXE.");
                        }
                    }
                    File.WriteAllText(Path.Combine(app, GitHubUpdater.SetupMarkerName), "ok", Encoding.UTF8);
                }
                finally
                {
                    setupSplash.CloseSafely();
                }
            }
            return app;
        }
    }
#endif
}
