"""Verify account transport and keep credentials inside the loopback test."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import ssl


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/service/api/v1":
            return self.send_error(404)
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        token = self.headers.get("X-Countdown-Session")
        if body["op"] not in ("login", "sync") or token != (None if body["op"] == "login" else "local-only"):
            return self.send_error(401)
        out = body["op"].encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("test.pem", "test.key")
with HTTPServer(("127.0.0.1", 0), Handler) as server:
    server.socket = context.wrap_socket(server.socket, server_side=True)
    Path("port").write_text(str(server.server_port))
    server.serve_forever()
