using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Values = System.Collections.Generic.Dictionary<string, object>;

namespace Countdown {
    // The helper is part of the verified application payload. Pipe data, including the
    // device token, must never be passed through the command line or an environment file.
    internal static class LocalService {
        static readonly object Gate = new object();
        static Process host;
        static Values running;

        static Process Launch(string options) {
            return Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(Program.Runtime, "CountdownLocal.exe"),
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardInput = true,
                StandardOutputEncoding = Encoding.UTF8, Arguments = options
            });
        }
        static Values Read(Process child, int seconds) {
            var read = child.StandardOutput.ReadLineAsync();
            if (!read.Wait(seconds * 1000)) {
                if (!child.HasExited) child.Kill();
                throw new IOException("局域网连接超时");
            }
            var r = Storage.Json().Deserialize<Values>(read.Result ?? "{}");
            string error = Storage.Get(r,"error");
            if (r.Count == 0 || error != "") {
                if (error == "port") throw new IOException("本机端口已占用，请检查是否开启了其他 Countdown 服务");
                if (error == "network") throw new IOException("选定的网络不可用，请连接原来的 Wi-Fi");
                if (error == "database") throw new IOException("无法打开局域网数据，原文件已保留");
                throw new IOException("无法连接已确认的电脑，请检查网络与配对信息");
            }
            return r;
        }
        static Values Run(string name, object data) {
            using (var child = Launch(name)) {
                if (data != null) {
                    byte[] body = Encoding.UTF8.GetBytes(Storage.Json().Serialize(data));
                    child.StandardInput.BaseStream.Write(body,0,body.Length);
                }
                child.StandardInput.Close();
                return Read(child,25);
            }
        }
        internal static void Stop() {
            lock (Gate) {
                if (host == null) return;
                using (host) {
                    try {
                        host.StandardInput.Close();
                        if (!host.WaitForExit(2300)) host.Kill();
                    } catch (InvalidOperationException) { }
                }
                host = null;
                running = null;
            }
        }
        static Values Start(string ip) {
            IPAddress address;
            if (!IPAddress.TryParse(ip, out address) || address.ToString() != ip ||
                !Regex.IsMatch(ip, @"^[0-9.]{7,15}$")) throw new IOException("请选择电脑连接的 Wi-Fi 或以太网");
            lock (Gate) {
                if (host != null && !host.HasExited && Storage.Get(running,"ip") == ip) return running;
                Stop();
                var dir = Path.Combine(Program.Data,"Local");
                var command = Program.Testing ? "test-loopback" : "serve";
                host = Launch(command + " \"" + dir + "\" " + ip);
                try { running = Read(host,8); return running; }
                catch { Stop(); throw; }
            }
        }
        internal static Task<object> Control(Values args) {
            return Task.Run<object>(() => {
                switch (Storage.Get(args,"op")) {
                    case "interfaces":
                        if (Program.Testing) return new { interfaces = new[] { new {ip="10.0.2.2", name="Loopback test"} } };
                        return Run("interfaces", null);
                    case "start": return Start(Storage.Get(args,"ip"));
                    case "stop": Stop(); return new { stopped = true };
                    case "probe": return Run("client", new { url=Storage.Get(args,"url"), probe=true });
                    default: throw new InvalidDataException("不支持的局域网请求");
                }
            });
        }
        internal static Task<object> Send(string url, string cert, string token, string body) {
            return Task.Run<object>(() => Run("client", new { url, cert, token, body }));
        }
    }
}
