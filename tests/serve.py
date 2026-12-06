"""Serve the app locally: python tests/serve.py [port], then open http://localhost:8123"""
import functools, http.server, pathlib, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    # Windows sometimes registers .js as text/plain, which browsers refuse
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2'}

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

http.server.ThreadingHTTPServer.request_queue_size = 128  # the app asks for many files at once
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
root = pathlib.Path(__file__).resolve().parent.parent
http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=str(root))).serve_forever()
