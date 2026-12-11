using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;

namespace KanjiAIStudioLauncher
{
    internal static class PortableInstall
    {
        internal static string Prepare()
        {
            string parent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KanjiAIStudio");
            string app = Path.Combine(parent, "windows-app");
            Directory.CreateDirectory(parent);
            if (!Directory.Exists(app))
            {
                string staging = Path.Combine(parent, Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(staging);
                try
                {
                    string zip = Path.Combine(staging, "app.zip");
                    using (Stream source = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
                    using (Stream target = File.Create(zip)) source.CopyTo(target);
                    string extracted = Path.Combine(staging, "app");
                    ZipFile.ExtractToDirectory(zip, extracted);
                    Directory.Move(extracted, app);
                }
                finally { Directory.Delete(staging, true); }
            }
            if (!File.Exists(Path.Combine(app, ".setup-complete")))
            {
                var setup = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), "/d /c setup.bat");
                setup.WorkingDirectory = app;
                setup.UseShellExecute = false;
                using (Process process = Process.Start(setup))
                {
                    process.WaitForExit();
                    if (process.ExitCode != 0)
                        throw new InvalidOperationException("Cài đặt chưa hoàn tất. Hãy kiểm tra kết nối Internet, cài Node.js 22.18 trở lên kèm npm rồi mở lại file EXE.");
                }
                File.WriteAllText(Path.Combine(app, ".setup-complete"), "ok");
            }
            return app;
        }
    }
}
