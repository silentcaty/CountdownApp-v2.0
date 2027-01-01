"""Loopback-only HTTPS fixture. Rejects incorrect methods, paths and credentials."""
import base64
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import ssl

TOKEN = "Basic " + base64.b64encode(b"test:local-only").decode()
DOCUMENTS = {}
ROOT = "/dav/Countdown-v3/"


class Handler(BaseHTTPRequestHandler):
    def do_REQUEST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.headers.get("Authorization") != TOKEN:
            return self.send_error(401)
        if not self.path.startswith(ROOT):
            return self.send_error(404)
        out = b""
        if self.command == "MKCOL" and self.path == ROOT:
            code = 201
        elif self.command == "PROPFIND" and self.headers.get("Depth") == "1" and b"propfind" in body:
            code = 207
            files = "".join(f"<d:response><d:href>{key}</d:href></d:response>" for key in DOCUMENTS)
            out = f'<d:multistatus xmlns:d="DAV:">{files}</d:multistatus>'.encode()
        elif self.command == "PUT":
            DOCUMENTS[self.path] = body
            code = 201
        elif self.command == "GET" and self.path in DOCUMENTS:
            out = DOCUMENTS[self.path]
            code = 200
        else:
            return self.send_error(400)
        self.send_response(code)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    do_GET = do_MKCOL = do_PROPFIND = do_PUT = do_REQUEST


context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("test.pem", "test.key")
with HTTPServer(("127.0.0.1", 0), Handler) as server:
    server.socket = context.wrap_socket(server.socket, server_side=True)
    Path("port").write_text(str(server.server_port))
    server.serve_forever()
