#!/usr/bin/env python3
"""Local static server for YOLO Vision.

    python serve.py [port]        # default 8000, then open http://localhost:8000

Same job as `python -m http.server`, plus what the app needs:
  * Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy headers, so the page is cross-origin isolated
    (required for the experimental multi-threaded WebAssembly mode, ?threads=4).
  * Correct MIME types for .wasm and .mjs files.
  * No caching, so edits show up on reload.
Webcam access works on http://localhost without HTTPS.
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".onnx": "application/octet-stream",
    }

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    if not (ROOT / "models" / "yolov8n.onnx").exists():
        print("Note: models/yolov8n.onnx is missing. Run `python export_model.py` once to create it.")
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(ROOT)))
    print(f"YOLO Vision: http://localhost:{port}   (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
