from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
from threading import Thread

import pytest


@pytest.fixture(scope="session")
def demo_url():
    root = Path(__file__).resolve().parents[2]
    subprocess.run(["pnpm", "build"], cwd=root, check=True)
    handler = partial(SimpleHTTPRequestHandler, directory=root / "dist")
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/"
        finally:
            server.shutdown()
            thread.join()
