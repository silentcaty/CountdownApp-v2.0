import Foundation

/// Only started on explicit LAN enrollment or when reopening a device already enrolled
/// as host. Its stdin stays open for the lifetime of the desktop app.
final class LocalService: @unchecked Sendable {
    private var server: Process?
    private var hostInput: Pipe?
    private var hostEnded: DispatchSemaphore?
    private var info: Object?
    private let gate = NSLock()

    private func spawn(_ args: [String]) throws -> (Process, Pipe, Pipe, DispatchSemaphore) {
        let p = Process(), input = Pipe(), output = Pipe()
        let ended = DispatchSemaphore(value: 0)
        p.terminationHandler = { _ in ended.signal() }
        p.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("CountdownLocal")
        p.arguments = args
        p.standardInput = input
        p.standardOutput = output
        try p.run()
        return (p, input, output, ended)
    }
    private func result(_ pipe: Pipe) throws -> Object {
        var data = Data()
        while !data.contains(10) && data.count <= 2 * 1024 * 1024 {
            let block = pipe.fileHandleForReading.availableData
            if block.isEmpty { break }
            data.append(block)
        }
        if let response = try? JSONSerialization.jsonObject(with: data) as? Object {
            if response["error"] == nil { return response }
            switch response["error"] as? String {
            case "network": throw Problem("选定的网络不可用，请连接原来的 Wi-Fi")
            case "port": throw Problem("端口已占用，请检查是否已有其他 Countdown 服务")
            case "database": throw Problem("无法打开局域网数据，原文件已保留")
            default: break
            }
        }
        throw Problem("无法连接已确认的电脑，请检查网络与配对信息")
    }
    private func run(_ name: String, _ payload: Object? = nil) throws -> Object {
        let (p, input, output, ended) = try spawn([name])
        if let payload {
            try input.fileHandleForWriting.write(contentsOf: JSONSerialization.data(withJSONObject: payload))
        }
        try input.fileHandleForWriting.close()
        let value = try result(output)
        finish(p, ended)
        return value
    }
    // A Process can be launched on a worker and stopped from the UI thread.
    // Bound shutdown without spinning a nested AppKit event loop on that thread.
    private func finish(_ p: Process, _ ended: DispatchSemaphore) {
        if ended.wait(timeout: .now() + 2) == .timedOut && p.isRunning {
            p.terminate()
            _ = ended.wait(timeout: .now() + 0.5)
        }
    }
    private func halt() {
        try? hostInput?.fileHandleForWriting.close()
        if let server, let hostEnded { finish(server, hostEnded) }
        server = nil
        hostEnded = nil
        hostInput = nil
        info = nil
    }
    func stop() {
        gate.lock()
        defer { gate.unlock() }
        halt()
    }
    private func serve(_ ip: String, directory: URL, testing: Bool) throws -> Object {
        gate.lock()
        defer { gate.unlock() }
        if let info, info["ip"] as? String == ip, server?.isRunning == true { return info }
        halt()
        let (p, input, output, ended) = try spawn([testing ? "test-loopback" : "serve", directory.path, ip])
        server = p
        hostEnded = ended
        hostInput = input
        do {
            let value = try result(output)
            info = value
            return value
        } catch { halt(); throw error }
    }
    func perform(_ action: String, _ args: Object, auth: Object?, directory: URL, testing: Bool,
                 reply: @escaping (Any?,String?) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let value: Object
                if action == "cloud" {
                    let open = args["open"] as? Bool == true
                    let source: Object = open ? args : (auth ?? [:])
                    let cert = source["cert"] as? String
                    guard let cert, !cert.isEmpty, let url = args["url"] as? String,
                        let body = args["body"] as? String,
                        open || (url == auth?["url"] as? String && auth?["device"] as? String == args["device"] as? String)
                    else { throw Problem("请重新登录账号") }
                    value = try self.run("client", ["cert": cert, "url": url, "body": body,
                        "token": open ? "" : (auth?["password"] as? String ?? "")])
                } else {
                    switch args["op"] as? String {
                    case "start":
                        value = try self.serve(args["ip"] as? String ?? "", directory: directory, testing: testing)
                    case "stop": self.stop(); value = ["stopped": true]
                    case "interfaces":
                        if testing { value = ["interfaces": [["ip":"10.0.2.2","name":"Loopback test"]]] }
                        else { value = try self.run("interfaces") }
                    case "probe": value = try self.run("client", ["probe":true,"url":args["url"] as? String ?? ""])
                    default: throw Problem("不支持的局域网请求")
                    }
                }
                DispatchQueue.main.async { reply(value,nil) }
            } catch {
                DispatchQueue.main.async { reply(nil,error.localizedDescription) }
            }
        }
    }
}
