import Foundation
import Security

// Linked only into the loopback test program. Trust just this test CA for the exact test
// host and keep system hostname and expiry checks. No OS keychain trust changes.
extension CountdownService {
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
struct GatewayTest {
    static func send(_ auth: Object, _ open: Bool) async throws -> String {
        let args: Object = ["url": auth["url"]!, "open": open,
                            "body": open ? "{\"op\":\"login\"}" : "{\"op\":\"sync\"}"]
        return try await withCheckedThrowingContinuation { continuation in
            do {
                try CountdownService().request(args, auth: auth) { value, error in
                    guard let reply = value as? Object, let result = reply["status"] as? Int, result == 200 else {
                        continuation.resume(throwing: Problem(error ?? "Unexpected HTTP response"))
                        return
                    }
                    print("HTTPS", result)
                    continuation.resume(returning: reply["body"] as? String ?? "")
                }
            } catch { continuation.resume(throwing: error) }
        }
    }

    static func main() async throws {
        let account = Storage(test: true)
        let credentials = ["user": "test", "password": "local-only", "url": "https://127.0.0.1:" + CommandLine.arguments[1] + "/service/", "uid": String(repeating: "c", count: 32)]
        try account.login(credentials)
        defer { try? account.logout() }
        guard let auth = try account.credentials() else { throw Problem("Keychain read failed") }
        let first = try await send(auth, true)
        let second = try await send(auth, false)
        guard first == "login", second == "sync" else { throw Problem("Roundtrip mismatch") }
        try account.logout()
        guard try account.credentials() == nil else { throw Problem("Keychain cleanup failed") }
        print("OK: macOS Keychain, HTTPS, isolated login and authenticated sync")
    }
}
