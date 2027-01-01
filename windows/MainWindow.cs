using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;
using Values = System.Collections.Generic.Dictionary<string, object>;

namespace Countdown {
    internal sealed class MainWindow : Form {
        const string Origin = "https://countdown.example/index.html";
        readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
        readonly NotifyIcon tray = new NotifyIcon();
        readonly ToolStripMenuItem toggle = new ToolStripMenuItem("暂停");
        readonly Timer pulse = new Timer { Interval = 500 };
        bool exit, active, screen, wasHidden, ready;
        Rectangle saved;
        FormWindowState savedState;
        bool mini;
        Rectangle previousBounds;
        FormWindowState previousState;
        Size previousMin;
        int elapsed;
        internal int Result;

        public MainWindow() {
            Text = "Countdown";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(202, 236, 222);
            AutoScaleMode = AutoScaleMode.None;
            float scale;
            using (Graphics g = CreateGraphics()) scale = g.DpiX / 96f;
            Rectangle area = Screen.FromControl(this).WorkingArea;
            MinimumSize = new Size(Math.Min(area.Width, (int)(690 * scale)), Math.Min(area.Height, (int)(560 * scale)));
            Size = new Size(Math.Min((int)(1066 * scale), (int)(area.Width * .92)),
                Math.Min((int)(769 * scale), (int)(area.Height * .94)));
            if (Program.Testing) { ShowInTaskbar = false; Opacity = 0; Result = 1; }
            Controls.Add(web);
            var menu = new ContextMenuStrip();
            menu.Items.Add("显示 Countdown", null, (s, e) => RestoreApp());
            menu.Items.Add(toggle);
            toggle.Click += (s, e) => Command("toggle");
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, (s, e) => { exit = true; Close(); });
            tray.Icon = Icon; tray.Text = Text; tray.ContextMenuStrip = menu;
            tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) RestoreApp(); };
            tray.BalloonTipClicked += (s, e) => RestoreApp();
            pulse.Tick += (s, e) => {
                if (Program.Wake.WaitOne(0)) RestoreApp();
                if (ready && active && (!Visible || WindowState == FormWindowState.Minimized)) Command("tick");
                if (Program.Testing && ++elapsed > 75) Fail(new TimeoutException("Timed out waiting for WebView2."));
            };
            Shown += Initialize;
        }
        void Fail(Exception error) {
            exit = true; pulse.Stop();
            Result = Program.Failure(error); Close();
        }
        async void Initialize(object sender, EventArgs e) {
            try {
                pulse.Start();
                CoreWebView2Environment.SetLoaderDllFolderPath(Program.Runtime);
                string flags = "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling";
                if (Program.Testing) flags += " --mute-audio";
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Data, "WebView"),
                    new CoreWebView2EnvironmentOptions(flags));
                await web.EnsureCoreWebView2Async(env);
                var core = web.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsPasswordAutosaveEnabled = false;
                core.Settings.IsGeneralAutofillEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;
                core.SetVirtualHostNameToFolderMapping("countdown.example", Path.Combine(Program.Runtime, "web"),
                    CoreWebView2HostResourceAccessKind.Deny);
                core.NavigationStarting += (s, ev) => { if (ev.Uri != Origin) ev.Cancel = true; };
                core.FrameNavigationStarting += (s, ev) => ev.Cancel = true;
                core.NewWindowRequested += (s, ev) => ev.Handled = true;
                core.DownloadStarting += (s, ev) => ev.Cancel = true;
                core.PermissionRequested += (s, ev) => ev.State = CoreWebView2PermissionState.Deny;
                core.DocumentTitleChanged += (s, ev) => {
                    Text = core.DocumentTitle;
                    tray.Text = Text.Substring(0, Math.Min(63, Text.Length));
                };
                core.WebMessageReceived += (s, ev) => {
                    if (ev.Source != Origin) return;
                    string message = ev.TryGetWebMessageAsString();
                    // Native file pickers need their own message loop outside the WebView event.
                    BeginInvoke(new Action(() => HandleMessage(message)));
                };
                core.Navigate(Origin);
            } catch (Exception error) { Fail(error); }
        }
        async void Command(string command) {
            if (!ready || web.IsDisposed) return;
            try { await web.ExecuteScriptAsync("window.command(" + Storage.Json().Serialize(command) + ")"); }
            catch (InvalidOperationException) { }
        }
        async void HandleMessage(string message) {
            if (IsDisposed) return;
            int id = 0;
            object result = null;
            string error = null, name = "";
            var json = Storage.Json();
            try {
                var req = json.Deserialize<Values>(message);
                id = Convert.ToInt32(req["id"]);
                name = Storage.Get(req, "action");
                var args = (Values)req["args"];
                result = await InvokeAction(name, args);
            } catch (Exception ex) {
                error = name == "cloud" ? "同步服务暂时无法连接，修改已保存在本机" : ex.Message;
            }
            if (IsDisposed || web.IsDisposed) return;
            try {
                await web.ExecuteScriptAsync("window.receive(" + id + "," + json.Serialize(result) + "," + json.Serialize(error) + ");");
            } catch (InvalidOperationException) { }
        }
        async Task<object> InvokeAction(string name, Values args) {
            switch (name) {
                case "read": return Storage.Read();
                case "store":
                    Storage.Save(Storage.Get(args, "data")); break;
                case "legacy": return Storage.Legacy();
                case "account": return Storage.Account();
                case "login": Storage.Login(args); break;
                case "logout": Storage.Logout(); LocalService.Stop(); break;
                case "lan": return await LocalService.Control(args);
                case "cloud": return await Storage.Cloud(args);
                case "audio": return Storage.GetAudio();
                case "pickSound": case "import":
                    using (var picker = new OpenFileDialog()) {
                        bool audio = name == "pickSound";
                        picker.Filter = audio ? "音频|*.wav;*.mp3;*.ogg" : "Countdown 备份|*.json";
                        if (picker.ShowDialog(this) != DialogResult.OK) return "";
                        return audio ? Storage.Sound(picker.FileName) : Storage.ReadBackup(picker.FileName);
                    }
                case "export":
                    using (var picker = new SaveFileDialog()) {
                        picker.FileName = "Countdown-" + DateTime.Now.ToString("yyyyMMdd-HHmm") + ".json";
                        picker.Filter = "Countdown 备份|*.json";
                        if (picker.ShowDialog(this) != DialogResult.OK) return false;
                        File.WriteAllText(picker.FileName, Storage.Get(args, "data"), new UTF8Encoding(false));
                    }
                    break;
                case "tray": ToTray(); break;
                case "screen": Fullscreen((bool)args["active"]); break;
                case "mini": Compact((bool)args["active"]); break;
                case "timer":
                    string phase = Storage.Get(args, "phase");
                    active = phase != "idle" && phase != "done";
                    toggle.Enabled = active;
                    toggle.Text = (bool)args["paused"] ? "继续计时" : "暂停计时";
                    break;
                case "notify":
                    if (!Program.Testing) {
                        tray.Visible = true;
                        tray.ShowBalloonTip(4000, Storage.Get(args, "title"), Storage.Get(args, "message"), ToolTipIcon.Info);
                    }
                    break;
                case "ready":
                    ready = true;
                    if (Program.Testing) SmokeTest();
                    break;
                default: throw new ArgumentException("未知操作");
            }
            return true;
        }
        void ToTray() { tray.Visible = !Program.Testing; Hide(); }
        void RestoreApp() {
            wasHidden = false;
            Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            if (!Program.Testing) { Activate(); web.Focus(); }
        }
        void Compact(bool value) {
            if (mini == value || screen) return;
            mini = value;
            if (value) {
                previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                previousState = WindowState;
                previousMin = MinimumSize;
                Rectangle area = Screen.FromControl(this).WorkingArea;
                WindowState = FormWindowState.Normal;
                MinimumSize = Size.Empty;
                FormBorderStyle = FormBorderStyle.FixedToolWindow;
                float scale;
                using (Graphics g = CreateGraphics()) scale = g.DpiX / 96f;
                ClientSize = new Size((int)(324 * scale), (int)(104 * scale));
                Location = new Point(area.Right - Width - 24, area.Top + 24);
            } else {
                FormBorderStyle = FormBorderStyle.Sizable;
                MinimumSize = previousMin;
                Bounds = previousBounds;
                WindowState = previousState;
            }
            if (!Program.Testing) TopMost = value;
            web.Focus();
        }
        void Fullscreen(bool value) {
            if (screen == value) return;
            screen = value;
            if (value) {
                wasHidden = !Visible;
                savedState = WindowState;
                saved = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                var monitor = Screen.FromControl(this);
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = monitor.Bounds;
                if (!Program.Testing) { TopMost = true; Show(); Activate(); web.Focus(); }
            } else {
                TopMost = mini && !Program.Testing;
                FormBorderStyle = mini ? FormBorderStyle.FixedToolWindow : FormBorderStyle.Sizable;
                Bounds = saved;
                WindowState = savedState;
                if (wasHidden) ToTray();
            }
        }
        protected override void OnFormClosing(FormClosingEventArgs e) {
            if (!exit && active && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel = true;
                if (screen) Command("back");
                else ToTray();
                return;
            }
            base.OnFormClosing(e);
        }
        protected override void Dispose(bool disposing) {
            if (disposing) { LocalService.Stop(); pulse.Dispose(); tray.Visible = false; tray.Dispose(); }
            base.Dispose(disposing);
        }

        async Task VerifyPage(string expression, string step) {
            for (int i=0; i<60; i++) {
                if (await web.CoreWebView2.ExecuteScriptAsync("!!(" + expression + ")") == "true") return;
                await Task.Delay(120);
            }
            string error = await web.CoreWebView2.ExecuteScriptAsync("document.querySelector('#error')?.textContent");
            throw new Exception("Account self-test " + step + " " + error);
        }
        async Task VerifyLocal() {
            // The diagnostic profile can only create loopback listeners. Credentials and
            // account files belong to its unique temporary directory.
            elapsed = 0;
            var core = web.CoreWebView2;
            string pass = Guid.NewGuid().ToString("N");
            await VerifyPage("crypto.subtle", "secure login unavailable");
            await core.ExecuteScriptAsync("window.command('sync')");
            await VerifyPage("document.querySelector('[data-a=lan]')", "login");
            await core.ExecuteScriptAsync("window.command('lan')");
            await VerifyPage("document.querySelector('#host-lan')","network selection");
            await core.ExecuteScriptAsync("document.querySelector('#host-lan').requestSubmit()");
            await VerifyPage("document.querySelector('#connect [name=confirm]')", "registration");
            await core.ExecuteScriptAsync("(()=>{const f=document.querySelector('#connect');" +
                "f.elements.user.value='countdown_test';f.elements.password.value=f.elements.confirm.value='" + pass + "';f.requestSubmit()})()");
            await VerifyPage("document.querySelector('#rescue')","enrollment");
            await core.ExecuteScriptAsync("window.command('saved-code');window.command('sync');window.command('sync-now')");
            await VerifyPage("document.querySelector('[data-a=sync-now]:enabled') && !document.querySelector('#live-status.warn')","authenticated sync");
            if (Storage.Read().Contains(pass)) throw new Exception("Password leaked into state");
            await core.ExecuteScriptAsync("window.command('close')");
            await core.ExecuteScriptAsync("window.command('sync');document.querySelector('[data-a=auth][data-val=delete]').click()");
            await VerifyPage("document.querySelector('#connect[data-mode=delete]')","account settings");
            await core.ExecuteScriptAsync("(()=>{const f=document.querySelector('#connect');f.elements.password.value='" + pass + "';f.requestSubmit()})()");
            await VerifyPage("!document.querySelector('dialog[open]')","account deletion");
            await Task.Delay(300);
            if (Storage.Account()!=null) throw new Exception("Session was not removed");
        }
        async void SmokeTest() {
            try {
                await Task.Delay(850);
                var core = web.CoreWebView2;
                var text = await core.ExecuteScriptAsync("document.querySelector('#time').textContent");
                if (text != "\"90:00\"") throw new Exception("Unexpected initial time: " + text);
                using (var file = File.Create("windows-smoke.png"))
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
                string testJson = "{\"user\":\"test\",\"url\":\"https://example.org/\",\"password\":\"demo\"}";
                Storage.Login(Storage.Json().Deserialize<Values>(testJson));
                if (Storage.Account() == null) throw new Exception("Credential roundtrip failed");
                Storage.Logout();
                await core.ExecuteScriptAsync("window.command('toggle')");
                await Task.Delay(1250);
                await core.ExecuteScriptAsync("window.command('toggle')");
                await Task.Delay(400);
                if (!active || !Storage.Read().Contains("\"paused\":true")) throw new Exception("Timer or persistence failure");
                await core.ExecuteScriptAsync("window.command('mini')");
                await Task.Delay(500);
                if (!mini || await core.ExecuteScriptAsync("!!document.querySelector('#mini-progress')") != "true")
                    throw new Exception("Compact mode failure");
                using (var file = File.Create("windows-mini.png"))
                    await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
                Fullscreen(true); Fullscreen(false);
                await core.ExecuteScriptAsync("window.command('mini')");
                await Task.Delay(400);
                if (mini) throw new Exception("Failed to restore mini clock");
                ToTray(); RestoreApp();
                await core.ExecuteScriptAsync("window.command('reset')");
                await Task.Delay(250);
                if (active) throw new Exception("Timer did not reset");
                await VerifyLocal();
                Result = 0; exit = true; Close();
            } catch (Exception e) { Fail(e); }
        }
    }
}
