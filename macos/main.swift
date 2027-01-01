import AppKit
import WebKit

private func testStep(_ stage: String) {
    if CommandLine.arguments.contains("--smoke-test") {
        FileHandle.standardError.write(Data(("Countdown test · " + stage + "\n").utf8))
    }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    let testing = CommandLine.arguments.contains("--smoke-test")
    let localService = LocalService()
    lazy var storage = Storage(test: testing)
    let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    var window: NSWindow!
    var web: WKWebView!
    let pause = NSMenuItem(title: "暂停计时", action: #selector(toggle), keyEquivalent: "")
    var active = false
    var ready = false
    var previousFrame: NSRect?
    var previousStyle: NSWindow.StyleMask = []
    var previousVisibility = false
    var compactFrame: NSRect?
    var compactStyle: NSWindow.StyleMask = []
    var hold: NSObjectProtocol?
    var pulse: Timer?
    var lastTestStep = "launch" {
        didSet { testStep(lastTestStep) }
    }
    let url = Bundle.main.resourceURL!.appendingPathComponent("web/index.html")

    func applicationDidFinishLaunching(_ notification: Notification) {
        lastTestStep = "create application directory"
        do { try FileManager.default.createDirectory(at: storage.base, withIntermediateDirectories: true) }
        catch { fail(error.localizedDescription); return }
        lastTestStep = "create native window"
        installMenu()
        let configuration = WKWebViewConfiguration()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(self, name: "countdown")
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        let size = NSRect(x: 0, y: 0, width: 1050, height: 730)
        window = NSWindow(contentRect: size, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Countdown"
        window.minSize = NSSize(width: 690, height: 550)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = web
        window.center()
        show()
        lastTestStep = "load local page"
        web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        pulse = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self, self.active, self.ready else { return }
            if !self.window.isVisible || self.window.isMiniaturized { self.command("tick") }
        }
        if testing {
            DispatchQueue.main.asyncAfter(deadline: .now() + 40) { self.fail("timeout at " + self.lastTestStep) }
        }
    }
    func installMenu() {
        let main = NSMenu()
        let appMenu = NSMenu()
        let appItem = NSMenuItem()
        appItem.submenu = appMenu
        main.addItem(appItem)
        appMenu.addItem(withTitle: "显示 Countdown", action: #selector(show), keyEquivalent: "0").target = self
        appMenu.addItem(withTitle: "隐藏 Countdown", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 Countdown", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "编辑")
        editItem.submenu = edit
        main.addItem(editItem)
        for (title, action, key) in [("撤销", "undo:", "z"), ("剪切", "cut:", "x"), ("拷贝", "copy:", "c"),
                                     ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        NSApp.mainMenu = main
        let menu = NSMenu()
        menu.autoenablesItems = false
        menu.addItem(withTitle: "显示 Countdown", action: #selector(show), keyEquivalent: "").target = self
        pause.target = self
        pause.isEnabled = false
        menu.addItem(pause)
        menu.addItem(.separator())
        menu.addItem(withTitle: "退出", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q").target = NSApp
        status.button?.image = NSImage(systemSymbolName: "timer", accessibilityDescription: "Countdown")
        status.menu = menu
    }
    @objc func show() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        window.makeFirstResponder(web)
    }
    @objc func toggle() { command("toggle") }
    func command(_ command: String) {
        web.callAsyncJavaScript("window.command(cmd)", arguments: ["cmd": command], in: nil, in: .page)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if previousFrame != nil { command("back") }
        else { sender.orderOut(nil) }
        return false
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return true
    }
    func applicationWillTerminate(_ notification: Notification) {
        testStep("closing window")
        localService.stop()
        if let hold { ProcessInfo.processInfo.endActivity(hold) }
        pulse?.invalidate()
        testStep("shutdown complete")
    }
    func compact(_ enabled: Bool) {
        if enabled == (compactFrame != nil) || previousFrame != nil { return }
        if enabled {
            if window.styleMask.contains(.fullScreen) {
                window.toggleFullScreen(nil)
                return
            }
            compactFrame = window.frame
            compactStyle = window.styleMask
            window.minSize = NSSize(width: 250, height: 80)
            window.styleMask = [.titled, .closable, .miniaturizable]
            window.level = .floating
            window.setContentSize(NSSize(width: 324, height: 104))
            if let area = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame {
                window.setFrameTopLeftPoint(NSPoint(x: area.maxX - window.frame.width - 20, y: area.maxY - 20))
            }
        } else if let old = compactFrame {
            window.level = .normal
            window.styleMask = compactStyle
            window.minSize = NSSize(width: 690, height: 550)
            window.setFrame(old, display: true)
            compactFrame = nil
        }
        window.makeFirstResponder(web)
    }
    func windowDidExitFullScreen(_ notification: Notification) {
        web.evaluateJavaScript("document.documentElement.classList.contains('mini')") { result, _ in
            if result as? Bool == true { self.compact(true) }
        }
    }
    func fullscreen(_ enabled: Bool) {
        if enabled == (previousFrame != nil) { return }
        if enabled {
            previousFrame = window.frame
            previousStyle = window.styleMask
            previousVisibility = window.isVisible && !window.isMiniaturized
            if !previousStyle.contains(.fullScreen) {
                window.styleMask = [.borderless, .resizable]
                window.level = .floating
                if let screen = window.screen ?? NSScreen.main { window.setFrame(screen.frame, display: true) }
            }
            show()
        } else if let rect = previousFrame {
            if !previousStyle.contains(.fullScreen) {
                window.level = compactFrame == nil ? .normal : .floating
                window.styleMask = previousStyle
                window.setFrame(rect, display: true)
                window.makeFirstResponder(web)
            }
            if !previousVisibility { window.orderOut(nil) }
            previousFrame = nil
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.targetFrame?.isMainFrame == true, let dest = action.request.url,
              dest.isFileURL, dest.standardizedFileURL.path == url.standardizedFileURL.path else {
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error.localizedDescription)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let body = message.body as? String, let req = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? Object,
              let name = req["action"] as? String, let id = req["id"] as? Int, let args = req["args"] as? Object else { return }
        func reply(_ value: Any?, _ error: String? = nil) {
            let result: Object = ["id": id, "value": value ?? NSNull(), "error": (error as Any?) ?? NSNull()]
            self.web.callAsyncJavaScript("window.receive(id, value, error)", arguments: result, in: nil, in: .page)
        }
        if testing && ["read","ready","account","login","lan","cloud","logout"].contains(name) {
            lastTestStep = "bridge " + name
        }
        do {
            var result: Any? = true
            switch name {
            case "read": result = try storage.read()
            case "store": try storage.save(args["data"] as! String)
            case "account":
                if let login = try storage.credentials(), let user = login["user"] as? String, let url = login["url"] as? String {
                    result = ["user": user, "url": url, "uid": login["uid"] as? String ?? "", "device": login["device"] as? String ?? "",
                              "host": login["host"] as? String ?? "", "cert": login["cert"] as? String ?? ""]
                }
                else { result = nil }
            case "login": try storage.login(args)
            case "logout": try storage.logout(); localService.stop()
            case "lan":
                localService.perform(name, args, auth: nil, directory: storage.file("Local"), testing: testing, reply: reply)
                return
            case "cloud":
                let auth: Object? = args["open"] as? Bool == true ? nil : try storage.credentials()
                if let auth, auth["device"] as? String != args["device"] as? String {
                    throw Problem("请重新登录账号")
                }
                if !((auth ?? args)["cert"] as? String ?? "").isEmpty {
                    localService.perform(name, args, auth: auth, directory: storage.file("Local"), testing: testing, reply: reply)
                } else { try CountdownService().request(args, auth: auth, reply: reply) }
                return
            case "pickSound", "import": result = try storage.pick(audio: name == "pickSound")
            case "audio": result = try storage.sound()
            case "export": result = try storage.export(args["data"] as! String)
            case "tray": window.orderOut(nil)
            case "screen": fullscreen(args["active"] as? Bool == true)
            case "mini": compact(args["active"] as? Bool == true)
            case "timer":
                let phase = args["phase"] as? String ?? "idle"
                active = phase != "idle" && phase != "done"
                let paused = args["paused"] as? Bool == true
                pause.isEnabled = active
                pause.title = paused ? "继续计时" : "暂停计时"
                status.button?.toolTip = active ? args["title"] as? String : "Countdown"
                if active && !paused && hold == nil {
                    hold = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep], reason: "Countdown")
                } else if (!active || paused), let token = hold {
                    ProcessInfo.processInfo.endActivity(token)
                    hold = nil
                }
            case "notify": NSApp.requestUserAttention(.informationalRequest)
            case "ready":
                ready = true
                if testing { smokeTest() }
            default: throw Problem("未知操作")
            }
            reply(result)
        } catch { reply(nil, error.localizedDescription) }
    }

    func fail(_ message: String) {
        if testing { print("Countdown smoke failure: " + message); exit(1) }
        let alert = NSAlert()
        alert.messageText = "Countdown 无法启动"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
    func verifyAccount() {
        lastTestStep = "local registration and session"
        let script = """
            const waitFor = async (selector) => {
                for (let i = 0; i < 70; i++) {
                    const el = document.querySelector(selector)
                    if (el) return el
                    const err = document.querySelector('#error:not([hidden])')
                    if (err) return null
                    await new Promise(resolve => setTimeout(resolve, 100))
                }
                return null
            }
            if (!globalThis.crypto?.subtle) return 'secure login unavailable'
            window.command('sync')
            window.command('lan')
            const host = await waitFor('#host-lan')
            if (!host) return 'network selection'
            host.requestSubmit()
            if (!await waitFor('#connect [name=confirm]')) return 'account registration'
            const f = document.querySelector('#connect')
            f.elements.user.value = 'countdown_mac'
            f.elements.password.value = f.elements.confirm.value = password
            f.requestSubmit()
            if (!await waitFor('#rescue')) return 'credential persistence'
            window.command('saved-code')
            window.command('sync')
            window.command('sync-now')
            if (!await waitFor('[data-a=sync-now]:enabled') || document.querySelector('#live-status.warn')) return 'authenticated sync'
            document.querySelector('[data-a=auth][data-val=delete]').click()
            const remove = await waitFor('#connect[data-mode=delete]')
            if (!remove) return 'account settings'
            remove.elements.password.value = password
            remove.requestSubmit()
            if (!await waitFor('dialog:not([open])')) return 'account removal'
            return 'ok'
            """
        web.callAsyncJavaScript(script, arguments: ["password": UUID().uuidString], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                guard let status = value as? String, status == "ok" else {
                    self.fail("account " + (value as? String ?? "unexpected response")); return
                }
                print("OK: native WKWebView, start, pause, disk persistence, restore, local TLS, registration, sync and deletion")
                NSApp.terminate(nil)
            case .failure(let error): self.fail("account " + error.localizedDescription)
            }
        }
    }
    func smokeTest() {
        lastTestStep = "timer rendering"
        web.evaluateJavaScript("document.querySelector('#time').textContent") { value, error in
            guard value as? String == "90:00", error == nil else { self.fail("initial screen"); return }
            self.lastTestStep = "start and pause"
            self.command("toggle")
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                self.command("toggle")
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    guard self.active, let saved = try? self.storage.read(), saved.contains("\"paused\":true") else {
                        self.fail("timer persistence"); return
                    }
                    self.window.orderOut(nil)
                    self.show()
                    self.compact(true)
                    guard self.window.level == .floating else { self.fail("mini clock"); return }
                    self.compact(false)
                    self.command("reset")
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                        guard !self.active else { self.fail("reset"); return }
                        self.verifyAccount()
                    }
                }
            }
        }
    }
}
if CommandLine.arguments.contains("--smoke-test") {
    testStep("initializing AppKit")
    // This deadline also covers synchronous AppKit or Keychain calls on the main thread.
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 65) {
        testStep("native test exceeded 65 seconds")
        _exit(1)
    }
}
let application = NSApplication.shared
let delegate = App()
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
