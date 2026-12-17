"""Docs: a small home server that keeps scanned documents and shows them in a browser.

Two doors:
  /api/v1/...  for the phone app; needs the token (Authorization: Bearer <token>).
  everything else: the web page and its data; Umbrel's login protects it.

Storage (DATA_DIR, default /data):
  token                 the API token, made on first start
  docs/<id>/doc.json    the document's details
  docs/<id>/<page>.jpg  one image per page
  trash/<id>-<time>/    documents deleted from the phone (kept, never shown)

Python standard library only.
"""

import hmac
import json
import os
import re
import secrets
import shutil
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

DATA = Path(os.environ.get("DATA_DIR", "/data"))
DOCS = DATA / "docs"
TRASH = DATA / "trash"
STATIC = Path(__file__).with_name("static")
PORT = int(os.environ.get("PORT", "8000"))
MAX_BODY = 40 * 1024 * 1024  # one page image or one doc.json

ID = r"[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
ID_RE = re.compile(rf"^{ID}$")


def load_token() -> str:
    DATA.mkdir(parents=True, exist_ok=True)
    f = DATA / "token"
    if not f.exists():
        f.write_text(secrets.token_urlsafe(32))
        f.chmod(0o600)
    return f.read_text().strip()


TOKEN = ""


def doc_dir(doc_id: str) -> Path:
    return DOCS / doc_id.lower()


def read_doc(d: Path):
    try:
        doc = json.loads((d / "doc.json").read_text())
    except (OSError, ValueError):
        return None
    doc["id"] = d.name
    have = {p.stem.lower() for p in d.glob("*.jpg")}
    for p in doc.get("pages", []):
        p["hasImage"] = str(p.get("id", "")).lower() in have
    return doc


def all_docs():
    out = []
    if DOCS.exists():
        for d in DOCS.iterdir():
            if d.is_dir() and ID_RE.match(d.name):
                doc = read_doc(d)
                if doc:
                    out.append(doc)
    out.sort(key=lambda x: x.get("created", ""), reverse=True)
    return out


def write_atomic(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def clean_doc(raw: dict) -> dict:
    """Keep only the fields the viewer understands, with sane types."""
    def s(v, n=2000):
        return str(v)[:n] if v is not None else None

    pages = []
    for p in raw.get("pages") or []:
        pid = str(p.get("id", ""))
        if ID_RE.match(pid):
            pages.append({"id": pid.lower(), "text": s(p.get("text"), 100_000)})
    fields = []
    for f in raw.get("fields") or []:
        if isinstance(f, dict) and f.get("label"):
            fields.append({"label": s(f.get("label"), 200), "value": s(f.get("value"), 2000) or ""})
    return {
        "title": s(raw.get("title"), 300) or "Untitled",
        "kind": s(raw.get("kind"), 50) or "document",
        "created": s(raw.get("created"), 40) or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "tags": [s(t, 60) for t in (raw.get("tags") or []) if t][:50],
        "fields": fields[:200],
        "expiry": s(raw.get("expiry"), 40),
        "pages": pages[:200],
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "Docs/1.0"
    protocol_version = "HTTP/1.1"

    # ---------- helpers ----------
    def log_message(self, fmt, *args):  # keep logs short, never log bodies
        print(f"{self.command} {urlparse(self.path).path} -> {args[1] if len(args) > 1 else ''}", flush=True)

    def send(self, code, body=b"", ctype="application/json", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def error(self, code, msg):
        self.send(code, {"error": msg})

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("too large")
        return self.rfile.read(n) if n else b""

    def authorized(self):
        h = self.headers.get("Authorization", "")
        given = h[7:].strip() if h.lower().startswith("bearer ") else ""
        return bool(given) and hmac.compare_digest(given.encode(), TOKEN.encode())

    def send_file(self, path: Path, ctype: str):
        try:
            data = path.read_bytes()
        except OSError:
            return self.error(404, "not found")
        self.send(200, data, ctype)

    # ---------- routing ----------
    def route(self):
        path = unquote(urlparse(self.path).path).rstrip("/") or "/"
        if path.startswith("/api/"):
            if not self.authorized():
                return self.error(401, "missing or wrong token")
            return self.api(path)
        return self.ui(path)

    do_GET = do_HEAD = do_PUT = do_DELETE = do_POST = lambda self: self.safe()

    def safe(self):
        try:
            self.route()
        except ValueError as e:
            self.error(413 if "large" in str(e) else 400, str(e))
        except Exception as e:  # noqa: BLE001
            print("error:", repr(e), flush=True)
            self.error(500, "server error")

    # ---------- phone API ----------
    def api(self, path):
        m = self.command
        if path == "/api/v1/ping" and m == "GET":
            return self.send(200, {"ok": True, "docs": len(all_docs())})

        if path == "/api/v1/docs" and m == "GET":
            # What the server already has, so the phone only sends what changed.
            return self.send(200, [
                {"id": d["id"], "updated": d.get("updated"),
                 "pages": [p["id"] for p in d.get("pages", []) if p.get("hasImage")]}
                for d in all_docs()
            ])

        mm = re.match(rf"^/api/v1/docs/({ID})$", path)
        if mm:
            d = doc_dir(mm.group(1))
            if m == "PUT":
                raw = json.loads(self.body() or b"{}")
                doc = clean_doc(raw)
                write_atomic(d / "doc.json", json.dumps(doc, ensure_ascii=False, indent=1).encode())
                # drop images of pages that no longer exist
                keep = {p["id"] for p in doc["pages"]}
                for img in d.glob("*.jpg"):
                    if img.stem.lower() not in keep:
                        img.unlink()
                return self.send(200, {"ok": True})
            if m == "DELETE":
                if d.exists():
                    TRASH.mkdir(parents=True, exist_ok=True)
                    shutil.move(str(d), str(TRASH / f"{d.name}-{int(time.time())}"))
                return self.send(200, {"ok": True})
            if m == "GET":
                doc = read_doc(d)
                return self.send(200, doc) if doc else self.error(404, "not found")

        mm = re.match(rf"^/api/v1/docs/({ID})/pages/({ID})\.jpg$", path)
        if mm and m == "PUT":
            data = self.body()
            if not data.startswith(b"\xff\xd8"):
                return self.error(400, "expected a JPEG")
            write_atomic(doc_dir(mm.group(1)) / f"{mm.group(2).lower()}.jpg", data)
            return self.send(200, {"ok": True})
        if mm and m in ("GET", "HEAD"):
            # Used by the phone to restore its documents after a reinstall.
            return self.send_file(doc_dir(mm.group(1)) / f"{mm.group(2).lower()}.jpg", "image/jpeg")

        return self.error(404, "unknown API path")

    # ---------- web page (behind Umbrel login) ----------
    def ui(self, path):
        if self.command not in ("GET", "HEAD"):
            return self.error(405, "read only")
        if path == "/":
            return self.send_file(STATIC / "index.html", "text/html; charset=utf-8")
        if path in ("/app.js", "/style.css", "/icon.svg"):
            types = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}
            return self.send_file(STATIC / path[1:], types[Path(path).suffix] + "; charset=utf-8")
        if path == "/ui/docs":
            return self.send(200, all_docs())
        if path == "/ui/setup":
            # Shown on the page so the phone app can be set up; only reachable after Umbrel login.
            return self.send(200, {"token": TOKEN})
        mm = re.match(rf"^/ui/docs/({ID})/pages/({ID})\.jpg$", path)
        if mm:
            return self.send_file(doc_dir(mm.group(1)) / f"{mm.group(2).lower()}.jpg", "image/jpeg")
        return self.error(404, "not found")


def main():
    global TOKEN
    TOKEN = load_token()
    DOCS.mkdir(parents=True, exist_ok=True)
    print(f"Docs listening on :{PORT}, data in {DATA}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
