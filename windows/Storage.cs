using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Values = System.Collections.Generic.Dictionary<string, object>;

namespace Countdown {
    internal static class Storage {
        const int Limit = 8 * 1024 * 1024;
        internal static JavaScriptSerializer Json() {
            return new JavaScriptSerializer { MaxJsonLength = 40 * 1024 * 1024, RecursionLimit = 32 };
        }
        static string DataFile(string file) { return Path.Combine(Program.Data, file); }
        internal static string Get(Values obj, string name) {
            object v;
            return obj.TryGetValue(name, out v) && v != null ? v.ToString() : "";
        }
        internal static void Atomic(string path, byte[] data) {
            string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try {
                File.WriteAllBytes(tmp, data);
                if (File.Exists(path)) File.Replace(tmp, path, null);
                else File.Move(tmp, path);
            } finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }
        internal static void Save(string json) {
            byte[] bytes = Encoding.UTF8.GetBytes(json);
            if (bytes.Length > Limit + 512 * 1024) throw new IOException("本机记录过大");
            Atomic(DataFile("state.json"), bytes);
        }
        internal static string Read() {
            string path = DataFile("state.json");
            return File.Exists(path) ? File.ReadAllText(path, Encoding.UTF8) : "";
        }
        internal static string ReadBackup(string path) {
            CheckFile(path);
            return File.ReadAllText(path, Encoding.UTF8);
        }
        static void CheckFile(string path) {
            var file = new FileInfo(path);
            if (file.Length <= 0 || file.Length > Limit) throw new IOException("请选择不超过 8 MB 的非空文件");
        }
        internal static string Sound(string path) {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext != ".mp3" && ext != ".ogg" && ext != ".wav") throw new IOException("请选择 MP3、OGG 或 WAV");
            CheckFile(path);
            var bytes = File.ReadAllBytes(path);
            Atomic(DataFile("custom.audio"), bytes);
            Atomic(DataFile("custom.type"), Encoding.ASCII.GetBytes(ext == ".mp3" ? "mpeg" : ext.Substring(1)));
            return Path.GetFileName(path);
        }
        internal static string GetAudio() {
            return "data:audio/" + File.ReadAllText(DataFile("custom.type")) + ";base64," +
                Convert.ToBase64String(File.ReadAllBytes(DataFile("custom.audio")));
        }
        internal static string Legacy() {
            try {
                string file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "settings.ini");
                if (!File.Exists(file) || new FileInfo(file).Length > 65536) return "";
                // Python v2 used the active Windows code page unless UTF-8 mode was enabled.
                foreach (var encoding in new[] { Encoding.UTF8, Encoding.Default, Encoding.GetEncoding(936) }) {
                    foreach (var line in File.ReadAllLines(file, encoding)) {
                        int i = line.IndexOf('=');
                        if (i < 0 || !line.Substring(0, i).Trim().Equals("custom_audio_path", StringComparison.OrdinalIgnoreCase)) continue;
                        string path = line.Substring(i + 1).Trim().Replace('/', '\\');
                        if (!Regex.IsMatch(path, @"^[A-Za-z]:\\") || new DriveInfo(path.Substring(0, 1)).DriveType != DriveType.Fixed) return "";
                        if (File.Exists(path)) return Sound(path);
                    }
                }
            } catch (Exception) { /* A missing or damaged v2 preference should never block first run. */ }
            return "";
        }

        internal static void Login(Values login) {
            Endpoint(login);
            byte[] secret = Encoding.UTF8.GetBytes(Json().Serialize(login));
            Atomic(DataFile("webdav.dpapi"), ProtectedData.Protect(secret, null, DataProtectionScope.CurrentUser));
        }
        static Values Credentials() {
            string path = DataFile("webdav.dpapi");
            if (!File.Exists(path)) return null;
            var secret = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            return Json().Deserialize<Values>(Encoding.UTF8.GetString(secret));
        }
        internal static object Account() {
            Values account = Credentials();
            if (account == null) return null;
            return new { user = Get(account, "user"), url = Get(account, "url"),
                uid = Get(account, "uid"), device = Get(account, "device"),
                cert = Get(account, "cert"), host = Get(account, "host") };
        }
        internal static void Logout() { File.Delete(DataFile("webdav.dpapi")); }

        static Uri Endpoint(Values login) {
            Uri uri;
            if (login == null || !Uri.TryCreate(Get(login, "url"), UriKind.Absolute, out uri) ||
                uri.Scheme != "https" || uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "" ||
                !uri.AbsolutePath.EndsWith("/") || Get(login, "password") == "" || Get(login, "user") == "")
                throw new ArgumentException("同步服务地址无效，请重新登录");
            return uri;
        }
        static readonly HttpClient Client = new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false, AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
        }) { Timeout = TimeSpan.FromSeconds(35), MaxResponseContentBufferSize = Limit };
        // The origin is bound to the credential. The local page cannot send a stored
        // session token to a different address, even after switching accounts.
        internal static async Task<object> Cloud(Values args) {
            bool open = args.ContainsKey("open") && args["open"] is bool && (bool)args["open"];
            string url = Get(args, "url");
            Values auth = open ? new Values { {"url", url}, {"user", "public"}, {"password", "public"} } : Credentials();
            if (!open && (auth == null || Get(auth, "url") != url || Get(auth,"device") != Get(args,"device") ||
                !Regex.IsMatch(Get(auth, "uid"), "^[0-9a-f]{32}$")))
                throw new InvalidDataException();
            var uri = new Uri(Endpoint(auth), "api/v1");
            string certificate = Get(open ? args : auth, "cert");
            if (certificate != "") return await LocalService.Send(url,certificate, open ? "" : Get(auth,"password"), Get(args,"body"));
            // Two pending polls must never delay a pause, sign-out or resume.
            ServicePointManager.FindServicePoint(uri).ConnectionLimit = 8;
            using (var req = new HttpRequestMessage(HttpMethod.Post, uri)) {
                if (!open) req.Headers.Add("X-Countdown-Session", Get(auth, "password"));
                req.Headers.UserAgent.ParseAdd("Countdown/3.1");
                req.Headers.ExpectContinue = false;
                req.Content = new StringContent(Get(args, "body"), Encoding.UTF8, "application/json");
                using (var res = await Client.SendAsync(req).ConfigureAwait(false)) {
                    var text = res.Content == null ? "" : await res.Content.ReadAsStringAsync().ConfigureAwait(false);
                    return new { status = (int)res.StatusCode, body = text };
                }
            }
        }
    }
}
