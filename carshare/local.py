"""Entry point for the Windows launcher."""
import os
from pathlib import Path
import sys
import threading
import time
import webbrowser

# Embedded Python starts in isolated mode and may omit the project and
# vendored packages from sys.path. Resolve both from this file.
if not __package__:
    project = Path(__file__).resolve().parents[1]
    sys.path[0:0] = [str(project), str(project / ".runtime" / "packages")]

import uvicorn


def demo_port():
    port = int(os.environ.get("PARK_PORT", "8000"))
    if not 1 <= port <= 65535:
        raise ValueError("PARK_PORT must be between 1 and 65535.")
    return port


def open_when_ready(server, url):
    while not server.started and not server.should_exit:
        time.sleep(0.1)
    if server.started:
        print(f"Open {url}", flush=True)
        if os.environ.get("PARK_NO_BROWSER") != "1":
            webbrowser.open(url)


if __name__ == "__main__":
    port = demo_port()
    config = uvicorn.Config("carshare.app:app", host="127.0.0.1", port=port)
    server = uvicorn.Server(config)
    url = f"http://127.0.0.1:{port}/"
    threading.Thread(target=open_when_ready, args=(server, url), daemon=True).start()
    server.run()
    if not server.started:
        raise SystemExit(1)
