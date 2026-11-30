"""Local server for the planner that tells the browser to revalidate every file.

The plain `python -m http.server` sends no cache headers, so a browser may keep
an old index.html (and with it old scripts) after the app is updated.

    python tools/serve.py [port]        (default 8767)
"""
import functools
import http.server
import os
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8767
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    handler = functools.partial(NoCache, directory=root)
    with http.server.ThreadingHTTPServer(("", port), handler) as httpd:
        print("Parametric Planner on http://localhost:%d/" % port)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
