"""Upload a few made-up documents to a local Docs server, to try the page.

Every name, number and date here is fictional. Never point this at the real server.

    python3 tools/seed_test.py http://localhost:4185 <token>
"""

import io
import json
import sys
import urllib.request
import uuid

from PIL import Image, ImageDraw

BASE, TOKEN = sys.argv[1].rstrip("/"), sys.argv[2]
if not BASE.startswith(("http://localhost", "http://127.0.0.1")):
    sys.exit("Test data goes to a local server only.")


def call(method, path, data=None, ctype="application/json"):
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": ctype})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read() or b"{}")


def page(title, lines, size, colour):
    im = Image.new("RGB", size, "white")
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, size[0], size[1] // 7], fill=colour)
    d.text((30, 20), title, fill="white", font_size=size[1] // 14)
    for i, line in enumerate(lines):
        d.text((30, size[1] // 5 + i * size[1] // 11), line, fill="#222", font_size=size[1] // 18)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=85)
    return buf.getvalue()


SAMPLES = [
    ("ID card – Jane Example", "card", (856, 540), "#1e40af",
     [["SURNAME  EXAMPLE", "GIVEN NAMES  JANE", "BORN  01.02.1990", "NO.  X1234567"],
      ["BACK SIDE", "ADDRESS  1 SAMPLE STREET", "IDXEXAMPLE<<JANE<<<<<<<<"]],
     [("Surname", "EXAMPLE"), ("Given names", "JANE"), ("Document no.", "X1234567"), ("Expiry", "2027-02-01")],
     "2027-02-01T00:00:00Z", ["identity"]),
    ("Passport – John Sample", "passport", (1250, 880), "#7f1d1d",
     [["PASSPORT", "SAMPLE, JOHN", "NO. P0000000", "EXPIRES 15 MAR 2031"]],
     [("Surname", "SAMPLE"), ("Given names", "JOHN"), ("Passport no.", "P0000000")],
     "2031-03-15T00:00:00Z", ["travel"]),
    ("Electricity bill – March", "document", (1240, 1754), "#065f46",
     [["Fictional Power Co.", "Invoice 2026-0042", "Amount due: 42.00", "Due date: 30 March"],
      ["Page 2", "Consumption details", "Meter 000-111", "Thank you"]],
     [("Invoice no.", "2026-0042"), ("Amount", "42.00")], None, ["bills", "home"]),
]

for title, kind, size, colour, pages, fields, expiry, tags in SAMPLES:
    doc_id = str(uuid.uuid4())
    page_ids = [str(uuid.uuid4()) for _ in pages]
    doc = {"title": title, "kind": kind, "tags": tags, "expiry": expiry,
           "fields": [{"label": a, "value": b} for a, b in fields],
           "pages": [{"id": pid, "text": "\n".join(lines)} for pid, lines in zip(page_ids, pages)]}
    call("PUT", f"/api/v1/docs/{doc_id}", json.dumps(doc).encode())
    for pid, lines in zip(page_ids, pages):
        call("PUT", f"/api/v1/docs/{doc_id}/pages/{pid}.jpg", page(title, lines, size, colour), "image/jpeg")
    print("uploaded", title)
print(call("GET", "/api/v1/ping"))
