"""Static server for the end-to-end tests: serves site/ on 127.0.0.1:<port> (argv[1]).

One thread per request and a long listen queue: the page fetches the whole dataset at once, and the default
http.server queue (5) reset connections under parallel test workers.
"""

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SITE = Path(__file__).resolve().parents[1] / "site"
HOST = "127.0.0.1"
REQUEST_QUEUE_SIZE = 128  # pending connections the listening socket holds


class Server(ThreadingHTTPServer):
    request_queue_size = REQUEST_QUEUE_SIZE
    daemon_threads = True

    def handle_error(self, request, client_address):
        # the browser closed the connection (page done or navigated): nothing to report
        if isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError)):
            return
        super().handle_error(request, client_address)


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002 - signature of the base class
        pass


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: python3 scripts/serve.py <port>")
    handler = partial(QuietHandler, directory=str(SITE))
    with Server((HOST, int(sys.argv[1])), handler) as server:
        server.serve_forever()


if __name__ == "__main__":
    main()
