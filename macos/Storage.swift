import AppKit
import Security
import UniformTypeIdentifiers

typealias Object = [String: Any]
struct Problem: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

final class Storage {
    static let limit = 8 * 1024 * 1024
    let base: URL
    let test: Bool
    init(test: Bool) {
        self.test = test
        base = test ? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString) :
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Countdown")
    }
    func file(_ name: String) -> URL { base.appendingPathComponent(name) }
    func read() throws -> String {
        let url = file("state.json")
        return FileManager.default.fileExists(atPath: url.path) ? try String(contentsOf: url, encoding: .utf8) : ""
    }
    func save(_ data: String) throws {
        guard data.utf8.count <= Self.limit + 524288 else { throw Problem("本机记录过大") }
        try data.write(to: file("state.json"), atomically: true, encoding: .utf8)
    }
    func pick(audio: Bool) throws -> String {
        let picker = NSOpenPanel()
        picker.allowsMultipleSelection = false
        picker.allowedContentTypes = audio ? ["wav","mp3","ogg"].compactMap { UTType(filenameExtension: $0) } : [.json]
        guard picker.runModal() == .OK, let url = picker.url else { return "" }
        guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0, size <= Self.limit else {
            throw Problem("请选择不超过 8 MB 的非空文件")
        }
        if !audio { return try String(contentsOf: url, encoding: .utf8) }
        guard let mime = ["wav":"wav","mp3":"mpeg","ogg":"ogg"][url.pathExtension.lowercased()] else {
            throw Problem("请选择 WAV、MP3 或 OGG")
        }
        try Data(contentsOf: url).write(to: file("custom.audio"), options: .atomic)
        try mime.write(to: file("custom.type"), atomically: true, encoding: .utf8)
        return url.lastPathComponent
    }
    func sound() throws -> String {
        let mime = try String(contentsOf: file("custom.type"), encoding: .utf8)
        let data = try Data(contentsOf: file("custom.audio"))
        return "data:audio/" + mime + ";base64," + data.base64EncodedString()
    }
    func export(_ data: String) throws -> Bool {
        let picker = NSSavePanel()
        picker.nameFieldStringValue = "Countdown-backup.json"
        picker.allowedContentTypes = [.json]
        guard picker.runModal() == .OK, let url = picker.url else { return false }
        try data.write(to: url, atomically: true, encoding: .utf8)
        return true
    }
    private lazy var key: Object = [kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: test ? "Countdown.test." + UUID().uuidString : "io.github.silentcaty.countdown.webdav",
        // Keep the 3.0 keychain lookup so the UI can retire the old credential.
        kSecAttrAccount as String: "WebDAV"]
    func credentials() throws -> Object? {
        var query = key
        query[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data,
              let login = try JSONSerialization.jsonObject(with: data) as? Object else {
            throw Problem("请解锁钥匙串后重新连接")
        }
        return login
    }
    func login(_ obj: Object) throws {
        _ = try CountdownService.endpoint(obj)
        let value = try JSONSerialization.data(withJSONObject: obj)
        var entry = key
        entry[kSecValueData as String] = value
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        var status = SecItemAdd(entry as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(key as CFDictionary, [kSecValueData as String: value] as CFDictionary)
        }
        guard status == errSecSuccess else { throw Problem("无法保存到系统钥匙串") }
    }
    func logout() throws {
        let status = SecItemDelete(key as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Problem("无法移除凭据") }
    }
}

final class CountdownService: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    var buffer = Data()
    var finish: ((Any?, String?) -> Void)?

    static func endpoint(_ login: Object) throws -> URL {
        guard let root = login["url"] as? String, let url = URL(string: root), url.scheme == "https",
              url.host != nil, url.query == nil, url.fragment == nil, url.user == nil, url.password == nil,
              root.hasSuffix("/"), login["user"] is String, login["password"] is String else {
            throw Problem("请输入 HTTPS 同步服务地址")
        }
        return url
    }

    func request(_ args: Object, auth: Object?, reply: @escaping (Any?, String?) -> Void) throws {
        guard let address = args["url"] as? String, let open = args["open"] as? Bool,
              let payload = args["body"] as? String else { throw Problem("请求无效") }
        let root = try Self.endpoint(["url": address, "user": "", "password": ""])
        guard let url = URL(string: "api/v1", relativeTo: root)?.absoluteURL else { throw Problem("服务地址无效") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 32)
        req.httpMethod = "POST"
        if !open {
            guard let account = auth, account["url"] as? String == address,
                  let uid = account["uid"] as? String, uid.count == 32,
                  let token = account["password"] as? String else { throw Problem("请重新登录账号") }
            req.setValue(token, forHTTPHeaderField: "X-Countdown-Session")
        }
        req.setValue("Countdown/3.1", forHTTPHeaderField: "User-Agent")
        req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data(payload.utf8)
        finish = reply
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForResource = 45
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        session.dataTask(with: req).resume()
        session.finishTasksAndInvalidate()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if buffer.count + data.count > Storage.limit { dataTask.cancel(); return }
        buffer.append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let body = String(data: buffer, encoding: .utf8) ?? ""
        let code = (task.response as? HTTPURLResponse)?.statusCode
        DispatchQueue.main.async {
            if let code = code, error == nil { self.finish?(["status": code, "body": body], nil) }
            else { self.finish?(nil, "同步服务暂时无法连接，修改已保存在本机") }
            self.finish = nil
        }
    }
}
