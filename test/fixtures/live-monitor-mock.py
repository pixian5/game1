#!/usr/bin/env python3
"""持续监控恢复演练的本地假站 + 假 Bark。

- 站点端口/Bark 端口都由系统分配，启动后打印 `MOCK READY site=... bark=...`。
- 存在 --fail-file 时，站点所有路径返回 503。
- 传 --version-file 时每次请求重读版本号，用于演练“线上版本切换”；不传则固定 --version。
- Bark 只把请求写入 --bark-log，不访问外网。
"""
import argparse
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse


class SiteHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    version = "0.9.93"
    version_file = ""
    fail_file = ""

    def log_message(self, fmt, *args):
        return

    def _send(self, code, body=b"", content_type="text/plain; charset=utf-8", head=False):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def _current_version(self):
        """每次请求重读版本文件；文件缺失/格式非法时回退到启动参数。"""
        if self.version_file:
            try:
                value = open(self.version_file, encoding="utf-8").read().strip()
                parts = value.split(".")
                if len(parts) == 3 and all(part.isdigit() for part in parts):
                    return value
            except OSError:
                pass
        return self.version

    def _index_body(self, version):
        return (
            "<!doctype html><html><head>"
            f"<meta name=\"version\" content=\"v{version}\">"
            "<link rel=\"stylesheet\" href=\"style.css\">"
            "</head><body><div id=\"app\"></div>"
            "<script src=\"bundle.deadbeef.js\"></script></body></html>"
        ).encode()

    def _serve(self, head=False):
        path = urlparse(self.path).path
        if self.fail_file and os.path.exists(self.fail_file):
            self._send(503, b"mock outage", head=head)
            return
        version = self._current_version()
        if path in ("/", "/index.html"):
            self._send(200, self._index_body(version), "text/html; charset=utf-8", head)
        elif path == "/VERSION":
            self._send(200, (version + "\n").encode(), head=head)
        elif path == "/api/health":
            body = json.dumps({
                "ok": True,
                "service": "mock",
                "version": version,
                "database": "ok",
            }).encode()
            self._send(200, body, "application/json", head)
        elif path == "/bundle.deadbeef.js":
            self._send(200, b"console.log('mock ok');\n", "application/javascript", head)
        elif path == "/style.css":
            self._send(200, b"body{margin:0}\n", "text/css", head)
        else:
            self._send(404, b"not found", head=head)

    def do_GET(self):
        self._serve(head=False)

    def do_HEAD(self):
        self._serve(head=True)


class BarkHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    bark_log = ""

    def log_message(self, fmt, *args):
        return

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path != "/bark":
            self.send_error(404)
            return
        qs = parse_qs(parsed.query)
        record = {
            "time": time.strftime("%F %T"),
            "title": qs.get("title", [""])[0],
            "body": qs.get("body", [""])[0],
        }
        with open(self.bark_log, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
        payload = b'{"code":200,"message":"success"}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fail-file", required=True)
    parser.add_argument("--bark-log", required=True)
    parser.add_argument("--version", default="0.9.93")
    parser.add_argument("--version-file", default="")
    args = parser.parse_args()

    SiteHandler.version = args.version
    SiteHandler.version_file = args.version_file
    SiteHandler.fail_file = args.fail_file
    BarkHandler.bark_log = args.bark_log

    site = ThreadingHTTPServer(("127.0.0.1", 0), SiteHandler)
    bark = ThreadingHTTPServer(("127.0.0.1", 0), BarkHandler)
    threading.Thread(target=site.serve_forever, daemon=True).start()
    threading.Thread(target=bark.serve_forever, daemon=True).start()
    print(f"MOCK READY site={site.server_address[1]} bark={bark.server_address[1]}", flush=True)
    while True:
        time.sleep(60)


if __name__ == "__main__":
    main()
