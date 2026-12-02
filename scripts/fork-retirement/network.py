"""Build-only HTTPS proxy. Run outside the macOS sandbox used by its clients."""

import http.client
import json
import re
import select
import socket
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

GIT_REPOSITORIES = (
    'openscad/openscad', 'peterisdev42/openscad-lsp', 'peterisdev42/vscode-openscad-preview',
    'peterisdev42/scad-ai-ide',
)
PACKAGE_HOSTS = {'registry.npmjs.org', 'index.crates.io', 'static.crates.io', 'crates.io'}
FORK = re.compile(r'^/peterisdev42/openscad(?:\.git)?(?:/|$)', re.I)
GIT_ROUTE = re.compile(r'^/([^/]+/[^/]+)\.git/(info/refs|git-upload-pack)$', re.I)
HOP_HEADERS = {'connection', 'proxy-connection', 'transfer-encoding', 'keep-alive', 'upgrade',
               'host', 'proxy-authorization', 'authorization', 'cookie', 'set-cookie', 'te', 'trailer'}


def audit(event, host, repository=None):
    print(json.dumps(dict(event=event, host=host, repository=repository)), flush=True)


class GitHubRequest(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def forward(self):
        parsed = urlsplit(self.path)
        path = unquote(parsed.path).replace('\\', '/')
        route = GIT_ROUTE.fullmatch(path)
        if FORK.match(path):
            audit('fork-denied', 'github.com', 'peterisdev42/openscad')
            self.send_error(403)
            return
        if (parsed.netloc or parsed.scheme or not route
                or route[1].lower() not in GIT_REPOSITORIES
                or (self.command, route[2], parsed.query) not in {
                    ('GET', 'info/refs', 'service=git-upload-pack'),
                    ('POST', 'git-upload-pack', ''),
                }):
            audit('github-route-denied', 'github.com')
            self.send_error(403)
            return

        length = int(self.headers.get('Content-Length', '0'))
        if not 0 <= length <= 16 * 1024 * 1024 or 'Transfer-Encoding' in self.headers:
            audit('proxy-error', 'github.com', route[1].lower())
            self.send_error(413)
            return
        upstream = http.client.HTTPSConnection('github.com', timeout=60)
        try:
            headers = {name: value for name, value in self.headers.items()
                       if name.lower() not in HOP_HEADERS}
            upstream.request(self.command, self.path, self.rfile.read(length) if length else None, headers)
            response = upstream.getresponse()
            audit('git-read', 'github.com', route[1].lower())
            self.send_response(response.status)
            for name, value in response.getheaders():
                if name.lower() not in HOP_HEADERS:
                    self.send_header(name, value)
            self.end_headers()
            while chunk := response.read(256 * 1024):
                self.wfile.write(chunk)
        except (OSError, http.client.HTTPException, ValueError):
            audit('proxy-error', 'github.com', route[1].lower())
        finally:
            upstream.close()

    do_GET = do_POST = forward


class Proxy(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_CONNECT(self):
        host, separator, port = self.path.lower().rpartition(':')
        if not separator or port != '443' or host not in PACKAGE_HOSTS | {'github.com'}:
            audit('connect-denied', host if re.fullmatch(r'[a-z0-9.-]+', host) else '<invalid>')
            self.send_error(403)
            return
        if host == 'github.com':
            self.send_response(200)
            self.end_headers()
            try:
                with self.server.tls.wrap_socket(self.connection, server_side=True) as stream:
                    GitHubRequest(stream, self.client_address, self.server)
            except OSError:
                audit('proxy-error', host)
            return

        try:
            with socket.create_connection((host, 443), timeout=30) as upstream:
                self.send_response(200)
                self.end_headers()
                audit('package-connect', host)
                while ready := select.select([self.connection, upstream], [], [], 120)[0]:
                    for source in ready:
                        packet = source.recv(64 * 1024)
                        if not packet:
                            return
                        destination = upstream if source is self.connection else self.connection
                        destination.sendall(packet)
        except OSError:
            audit('proxy-error', host)


if __name__ == '__main__':
    cert, key = sys.argv[1:]
    with ThreadingHTTPServer(('127.0.0.1', 0), Proxy) as server:
        server.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server.tls.load_cert_chain(cert, key)
        print(json.dumps({'port': server.server_port}), flush=True)
        server.serve_forever()
