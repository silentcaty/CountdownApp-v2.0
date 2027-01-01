import Foundation
import Security

// Linked only into the loopback test program. Trust just this test CA for the exact test
// host and keep system hostname and expiry checks. No OS keychain trust changes.
extension WebDAV {
    @objc func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                          completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.host == "127.0.0.1",
              let trust = challenge.protectionSpace.serverTrust,
              let data = try? Data(contentsOf: URL(fileURLWithPath: "test.der")),
              let cert = SecCertificateCreateWithData(nil, data as CFData),
              SecTrustSetAnchorCertificates(trust, [cert] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }
}

@main
struct DavTest {
    static let file = String(repeating: "a", count: 32) + ".json"
    static func send(_ auth: Object, _ method: String, _ status: Int, _ body: String = "") async throws -> String {
        let args: Object = ["method": method, "body": body, "file": ["PUT", "GET"].contains(method) ? file : ""]
        return try await withCheckedThrowingContinuation { continuation in
            do {
                try WebDAV().request(args, auth: auth) { value, error in
                    guard let reply = value as? Object, let result = reply["status"] as? Int, result == status else {
                        continuation.resume(throwing: Problem(error ?? "Unexpected HTTP response for " + method))
                        return
                    }
                    print(method, result)
                    continuation.resume(returning: reply["body"] as? String ?? "")
                }
            } catch { continuation.resume(throwing: error) }
        }
    }

    static func main() async throws {
        let account = Storage(test: true)
        let credentials = ["user": "test", "password": "local-only", "url": "https://127.0.0.1:" + CommandLine.arguments[1] + "/dav/"]
        try account.login(credentials)
        defer { try? account.logout() }
        guard let auth = try account.credentials() else { throw Problem("Keychain read failed") }
        _ = try await send(auth, "MKCOL", 201)
        let payload = "{\"version\":3,\"records\":{}}"
        _ = try await send(auth, "PUT", 201, payload)
        let directory = try await send(auth, "PROPFIND", 207)
        let download = try await send(auth, "GET", 200)
        guard directory.contains(file), download == payload else { throw Problem("Roundtrip mismatch") }
        try account.logout()
        guard try account.credentials() == nil else { throw Problem("Keychain cleanup failed") }
        print("OK: macOS Keychain, HTTPS, WebDAV directory and document roundtrip")
    }
}
