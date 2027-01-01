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
        _ = try WebDAV.endpoint(obj)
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

final class WebDAV: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    var buffer = Data()
    var finish: ((Any?, String?) -> Void)?

    static func endpoint(_ login: Object) throws -> URL {
        guard let root = login["url"] as? String, let url = URL(string: root), url.scheme == "https",
              url.host != nil, url.query == nil, url.fragment == nil, url.user == nil, url.password == nil,
              root.hasSuffix("/"), login["user"] is String, login["password"] is String else {
            throw Problem("请重新连接 HTTPS WebDAV 账号")
        }
        return url
    }

    func request(_ args: Object, auth: Object, reply: @escaping (Any?, String?) -> Void) throws {
        let root = try Self.endpoint(auth)
        guard let file = args["file"] as? String, let method = args["method"] as? String,
              (file.isEmpty && ["MKCOL", "PROPFIND"].contains(method)) ||
              (file.range(of: "^[a-f0-9]{32}[.]json$", options: .regularExpression) != nil && ["GET","PUT"].contains(method))
        else { throw Problem("请求无效") }
        guard let url = URL(string: "Countdown-v3/" + file, relativeTo: root)?.absoluteURL else { throw Problem("网盘地址无效") }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 35)
        req.httpMethod = method
        let credential = (auth["user"] as! String) + ":" + (auth["password"] as! String)
        req.setValue("Basic " + Data(credential.utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        if method == "PUT" {
            req.httpBody = (args["body"] as? String)?.data(using: .utf8)
            req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        } else if method == "PROPFIND" {
            req.setValue("1", forHTTPHeaderField: "Depth")
            req.setValue("application/xml", forHTTPHeaderField: "Content-Type")
            req.httpBody = Data("<d:propfind xmlns:d='DAV:'><d:prop><d:resourcetype/></d:prop></d:propfind>".utf8)
        }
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
            else { self.finish?(nil, "无法连接 WebDAV，请检查网络、证书和服务地址") }
            self.finish = nil
        }
    }
}
