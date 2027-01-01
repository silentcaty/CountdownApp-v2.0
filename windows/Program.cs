using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly: AssemblyTitle("Countdown")]
[assembly: AssemblyDescription("Countdown 专注计时与休息提醒")]
[assembly: AssemblyCompany("silentcaty")]
[assembly: AssemblyProduct("Countdown")]
[assembly: AssemblyVersion("3.1.0.0")]
[assembly: AssemblyFileVersion("3.1.0.0")]

namespace Countdown {
    static class Program {
        internal static readonly string Home = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "silentcaty", "Countdown");
        internal static readonly bool Testing = Environment.GetCommandLineArgs().Contains("--smoke-test");
        internal static readonly string Data = Testing ? Path.Combine(Path.GetTempPath(), "Countdown-test-" + Guid.NewGuid().ToString("N")) : Home;
        internal static string Runtime;
        internal static EventWaitHandle Wake;

        [STAThread]
        static int Main() {
            bool first;
            string key = "Local\\silentcaty.Countdown.v3" + (Testing ? ".test" : "");
            using (var mutex = new Mutex(true, key, out first))
            using (Wake = new EventWaitHandle(false, EventResetMode.AutoReset, key + ".show")) {
                if (!first) { Wake.Set(); return 0; }
                try {
                    Directory.CreateDirectory(Data);
                    Runtime = Unpack();
                    AppDomain.CurrentDomain.AssemblyResolve += (sender, args) => {
                        string name = new AssemblyName(args.Name).Name;
                        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
                        return Assembly.LoadFrom(Path.Combine(Runtime, name + ".dll"));
                    };
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    return RunApp();
                } catch (Exception e) { return Failure(e); }
            }
        }
        private static int RunApp() {
            using (var form = new MainWindow()) {
                Application.Run(form);
                return form.Result;
            }
        }
        internal static int Failure(Exception e) {
            if (Testing) File.WriteAllText("windows-test-error.txt", e.ToString());
            else MessageBox.Show("启动失败。请确认已安装 Microsoft Edge WebView2 运行时。\n\n" + e.Message,
                "Countdown", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        // Keep every revision in its own directory. Only load files identical to the embedded package.
        static string Unpack() {
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
            using (var sha = SHA256.Create()) {
                string build = BitConverter.ToString(sha.ComputeHash(resource)).Replace("-", "").Substring(0, 20);
                resource.Position = 0;
                string root = Path.Combine(Data, "runtime", build);
                using (var zip = new ZipArchive(resource, ZipArchiveMode.Read)) {
                    foreach (var item in zip.Entries) {
                        if (item.Name.Length == 0) continue;
                        var path = Path.GetFullPath(Path.Combine(root, item.FullName));
                        if (!path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        using (var mem = new MemoryStream()) {
                            using (Stream source = item.Open()) source.CopyTo(mem);
                            var bytes = mem.ToArray();
                            if (File.Exists(path) && new FileInfo(path).Length == bytes.Length &&
                                File.ReadAllBytes(path).SequenceEqual(bytes)) continue;
                            Storage.Atomic(path, bytes);
                        }
                    }
                }
                return root;
            }
        }
    }
}
