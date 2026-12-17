# Amine's Apps: an Umbrel community app store

Small self-hosted apps for [umbrelOS](https://umbrel.com).

To add the store: Umbrel → App Store → ⋯ → **Community App Stores** → paste
`https://github.com/amine0110/umbrel-apps` → Add.

## Docs (`amine-docs`)

A home copy of the documents scanned with the RealSize iPhone app, shown in the
browser: search (title, details, text read from the pages), filter by kind, open
a document to see its pages and details, download or print. ID cards and passports
are laid out like in the phone app: all sides on one A4 page, at real size.

- Python standard library only. Image `ghcr.io/amine0110/umbrel-docs` (built from
  `docs-server/` by GitHub Actions on every push to `main`).
- The web page sits behind the Umbrel login. The phone talks to `/api/*`, which
  Umbrel lets through, protected by a key made on first start
  (shown in the app under **Phone setup**).
- Data lives in the app's `data/` folder on Umbrel. Deleting from the phone moves a
  document to `data/trash/`; nothing is erased.

### Phone API

All calls need `Authorization: Bearer <key>`. IDs are UUIDs.

| Call | What it does |
|---|---|
| `GET /api/v1/ping` | `{"ok": true, "docs": <count>}`, to test the address and key |
| `GET /api/v1/docs` | `[{"id", "updated", "pages": [page ids that have an image]}]` |
| `PUT /api/v1/docs/<id>` | Create or replace a document (JSON below). Images of pages no longer listed are removed. |
| `PUT /api/v1/docs/<id>/pages/<pageId>.jpg` | Page image, JPEG body, max 40 MB |
| `DELETE /api/v1/docs/<id>` | Move the document to the trash |
| `GET /api/v1/docs/<id>` | The stored document (pages carry `hasImage`) |
| `GET /api/v1/docs/<id>/pages/<pageId>.jpg` | A page image, to restore the phone after a reinstall |

Document JSON (unknown fields are ignored):

```json
{
  "title": "Passport – John Sample",
  "kind": "passport",
  "created": "2026-12-17T10:00:00Z",
  "tags": ["travel"],
  "expiry": "2031-03-15T00:00:00Z",
  "fields": [{"label": "Passport no.", "value": "P0000000"}],
  "pages": [{"id": "<uuid>", "text": "text read from the page"}]
}
```

Send the JSON first, then each page image (the finished page as shown in the
app: cropped, straightened, enhanced).

### Try it locally

```bash
DATA_DIR=/tmp/docs-test PORT=4185 python3 docs-server/server.py
python3 tools/seed_test.py http://localhost:4185 "$(cat /tmp/docs-test/token)"
```

`seed_test.py` uploads made-up documents only and refuses any non-local address.

### Releasing a new version

Umbrel's app update replaces only `umbrel-app.yml` and `docker-compose.yml`, so the
code ships in the image:

1. Change `docs-server/`, put the new version in `docs-server/VERSION`, push to `main`.
2. Wait for the "Docs image" action to publish `ghcr.io/amine0110/umbrel-docs:<version>`.
3. Set that tag in `amine-docs/docker-compose.yml`, bump `version` in
   `amine-docs/umbrel-app.yml`, push, then press Update in Umbrel.
