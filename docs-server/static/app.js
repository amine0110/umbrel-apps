const $ = (s) => document.querySelector(s);
const KIND_NAMES = { card: "ID card", passport: "Passport", document: "Document",
                     receipt: "Receipt", letter: "Letter", other: "Other" };
let docs = [], kind = "all";

const kindName = (k) => KIND_NAMES[k] || (k ? k[0].toUpperCase() + k.slice(1).replace(/([A-Z])/g, " $1") : "Document");
const fmtDate = (s) => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
const img = (d, p) => `ui/docs/${d.id}/pages/${p.id}.jpg`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function expiryBadge(d) {
  if (!d.expiry) return "";
  const days = (new Date(d.expiry) - Date.now()) / 864e5;
  if (isNaN(days)) return "";
  if (days < 0) return `<span class="badge warn">Expired</span>`;
  if (days < 90) return `<span class="badge warn">Expires ${fmtDate(d.expiry)}</span>`;
  return "";
}

function haystack(d) {
  return [d.title, kindName(d.kind), ...(d.tags || []),
          ...(d.fields || []).flatMap((f) => [f.label, f.value]),
          ...(d.pages || []).map((p) => p.text || "")].join(" ").toLowerCase();
}

function render() {
  const q = $("#q").value.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const shown = docs.filter((d) => (kind === "all" || d.kind === kind) && words.every((w) => d._hay.includes(w)));
  $("#grid").innerHTML = shown.map((d) => {
    const first = (d.pages || []).find((p) => p.hasImage);
    const bg = first ? `style="background-image:url('${img(d, first)}')"` : "";
    const n = (d.pages || []).length;
    return `<button class="card" data-id="${d.id}">
      <div class="thumb" ${bg}>${n > 1 ? `<span class="n">${n} pages</span>` : ""}</div>
      <div class="info"><h3>${esc(d.title)}</h3>
        <p><span class="badge">${esc(kindName(d.kind))}</span>${expiryBadge(d)}${fmtDate(d.created)}</p></div>
    </button>`;
  }).join("");
  $("#count").textContent = docs.length ? `${shown.length} of ${docs.length} documents` : "";
  $("#empty").hidden = docs.length > 0;
}

function renderKinds() {
  const kinds = [...new Set(docs.map((d) => d.kind))].sort();
  $("#kinds").innerHTML = kinds.length < 2 ? "" : ["all", ...kinds].map((k) =>
    `<button data-kind="${esc(k)}" class="${k === kind ? "on" : ""}">${k === "all" ? "All" : esc(kindName(k))}</button>`).join("");
}

// Cards and passports are shown and printed like the phone app does it:
// every side at its real size, several on one A4 sheet.
const PAPER = { w: 210, h: 297 };
const REAL = { card: { w: 85.6, h: 53.98, r: 3.18, per: 4, gap: 12 },
               passport: { w: 125, h: 88, r: 3, per: 2, gap: 16 } };
const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

function layoutSheet(spec, kind, imgs) {
  const slots = imgs.map((i) => i.naturalWidth >= i.naturalHeight ? { w: spec.w, h: spec.h } : { w: spec.h, h: spec.w });
  const cols = kind === "card" && imgs.length > 2 ? 2 : 1;
  const rows = [];
  for (let i = 0; i < imgs.length; i += cols) rows.push([...Array(Math.min(cols, imgs.length - i)).keys()].map((k) => i + k));
  const rowH = rows.map((r) => Math.max(...r.map((i) => slots[i].h)));
  let y = (PAPER.h - (rowH.reduce((a, b) => a + b, 0) + spec.gap * (rows.length - 1))) / 2;
  const out = [];
  rows.forEach((r, ri) => {
    let x = (PAPER.w - (r.reduce((a, i) => a + slots[i].w, 0) + spec.gap * (r.length - 1))) / 2;
    for (const i of r) {
      out.push({ img: imgs[i], x, y: y + (rowH[ri] - slots[i].h) / 2, w: slots[i].w, h: slots[i].h });
      x += slots[i].w + spec.gap;
    }
    y += rowH[ri] + spec.gap;
  });
  return out;
}

function sheetsFor(d, imgs) {
  const spec = REAL[d.kind];
  const sheets = [];
  for (let i = 0; i < imgs.length; i += spec.per) sheets.push(layoutSheet(spec, d.kind, imgs.slice(i, i + spec.per)));
  return sheets;
}

function sheetJpeg(spec, items) {
  const dpmm = 300 / 25.4, c = document.createElement("canvas");
  c.width = Math.round(PAPER.w * dpmm); c.height = Math.round(PAPER.h * dpmm);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  for (const it of items) {
    const [x, y, w, h, r] = [it.x, it.y, it.w, it.h, spec.r].map((v) => v * dpmm);
    g.save(); g.beginPath(); g.roundRect(x, y, w, h, r); g.clip();
    g.drawImage(it.img, x, y, w, h); g.restore();
    g.save(); g.setLineDash([3 * dpmm * 25.4 / 72, 2 * dpmm * 25.4 / 72]); g.lineWidth = 0.35 * dpmm * 25.4 / 72;
    g.strokeStyle = "#8c8c8c"; g.beginPath(); g.roundRect(x, y, w, h, r); g.stroke(); g.restore();
  }
  return c.toDataURL("image/jpeg", 0.92);
}

// A clean page with only the A4 sheets, so the browser prints them at real size.
function sheetPrintHtml(spec, sheets, title) {
  const side = (it) => `<div style="position:absolute;left:${it.x}mm;top:${it.y}mm;width:${it.w}mm;height:${it.h}mm;border-radius:${spec.r}mm;overflow:hidden;outline:0.12mm dashed #8c8c8c"><img src="${it.img.src}" style="width:100%;height:100%;display:block"></div>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: 210mm 297mm; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; }
    .sheet { position: relative; width: 210mm; height: 297mm; overflow: hidden; break-after: page; }
    .sheet:last-child { break-after: auto; }</style></head><body>${sheets.map((items) =>
    `<div class="sheet">${items.map(side).join("")}</div>`).join("")}</body></html>`;
}

function printSheets(spec, sheets, title) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  document.body.append(f);
  const w = f.contentWindow;
  w.document.open(); w.document.write(sheetPrintHtml(spec, sheets, title)); w.document.close();
  Promise.all([...w.document.images].map((i) => i.decode().catch(() => {}))).then(() => {
    w.focus(); w.print(); setTimeout(() => f.remove(), 1000);
  });
}

async function renderPages(d) {
  const pages = d.pages || [];
  const box = $("#dPages");
  const missing = pages.filter((p) => !p.hasImage).length;
  const sides = pages.filter((p) => p.hasImage).map((p, i) =>
    `<a href="${img(d, p)}" download="${esc(d.title)} - ${i + 1}.jpg">${pages.length === 2 && d.kind === "card" ? (i ? "back" : "front") : `side ${i + 1}`}</a>`).join(" · ");
  const note = missing ? `<div class="missing">${missing} side${missing > 1 ? "s are" : " is"} still uploading from the phone</div>` : "";
  const spec = REAL[d.kind];
  if (spec && pages.some((p) => p.hasImage)) {
    box.innerHTML = `<div class="missing">Laying out…</div>`;
    const imgs = (await Promise.all(pages.filter((p) => p.hasImage).map((p) => loadImg(img(d, p))))).filter(Boolean);
    if ($("#doc").dataset.id !== d.id) return;
    const sheets = sheetsFor(d, imgs);
    const pct = (v, of) => `${(v / of * 100).toFixed(4)}%`;
    box.innerHTML = sheets.map((items, si) => `<figure>
        <div class="sheet">${items.map((it) => `<div class="side" style="left:${pct(it.x, PAPER.w)};top:${pct(it.y, PAPER.h)};width:${pct(it.w, PAPER.w)};height:${pct(it.h, PAPER.h)};border-radius:${pct(spec.r, it.w)} / ${pct(spec.r, it.h)}"><img src="${it.img.src}" alt=""></div>`).join("")}</div>
        <figcaption><span>${sheets.length > 1 ? `Sheet ${si + 1} · ` : ""}A4, real size</span><a href="#" data-sheet="${si}">Download page</a></figcaption></figure>`).join("") +
      note + `<p class="sidelinks muted">Single sides: ${sides}</p><button class="ghost" id="printSheets">Print</button>`;
    $("#printSheets").addEventListener("click", () => printSheets(spec, sheets, d.title));
    box.querySelectorAll("[data-sheet]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const l = document.createElement("a");
      l.href = sheetJpeg(spec, sheets[+a.dataset.sheet]);
      l.download = `${d.title}${sheets.length > 1 ? ` - ${+a.dataset.sheet + 1}` : ""}.jpg`;
      l.click();
    }));
    return;
  }
  box.innerHTML = pages.map((p, i) => p.hasImage
    ? `<figure><img src="${img(d, p)}" alt="Page ${i + 1}" loading="lazy">
        <figcaption><span>Page ${i + 1}</span><a href="${img(d, p)}" download="${esc(d.title)} - ${i + 1}.jpg">Download</a></figcaption></figure>`
    : `<div class="missing">Page ${i + 1} is still uploading from the phone</div>`).join("") +
    `<button class="ghost" onclick="window.print()">Print</button>`;
}

function openDoc(id) {
  const d = docs.find((x) => x.id === id);
  if (!d) return;
  $("#doc").dataset.id = d.id;
  $("#dTitle").textContent = d.title;
  $("#dMeta").innerHTML = `${esc(kindName(d.kind))} · added ${fmtDate(d.created)}${d.expiry ? ` · expires ${fmtDate(d.expiry)}` : ""}`;
  renderPages(d);
  $("#dTags").innerHTML = (d.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join("");
  $("#dFields").innerHTML = (d.fields || []).map((f) => `<tr><td>${esc(f.label)}</td><td>${esc(f.value)}</td></tr>`).join("");
  const text = (d.pages || []).map((p) => p.text).filter(Boolean).join("\n\n———\n\n");
  $("#dTextBox").hidden = !text;
  $("#dText").textContent = text;
  $("#doc").showModal();
  $("#doc").scrollTop = 0;
}

async function load() {
  const r = await fetch("ui/docs", { cache: "no-store" });
  docs = (await r.json()).map((d) => ({ ...d, _hay: haystack(d) }));
  if (kind !== "all" && !docs.some((d) => d.kind === kind)) kind = "all";
  renderKinds();
  render();
}

$("#q").addEventListener("input", render);
$("#kinds").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; kind = b.dataset.kind; renderKinds(); render(); });
$("#grid").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) openDoc(c.dataset.id); });
document.addEventListener("click", (e) => { if (e.target.matches("[data-close]")) e.target.closest("dialog").close(); });
for (const dlg of document.querySelectorAll("dialog"))
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

$("#setupBtn").addEventListener("click", async () => {
  const s = await (await fetch("ui/setup", { cache: "no-store" })).json();
  $("#sUrl").value = location.origin;
  $("#sToken").value = s.token;
  $("#sToken").type = "password";
  $("#showTok").textContent = "Show";
  $("#setup").showModal();
});
$("#showTok").addEventListener("click", () => {
  const t = $("#sToken"); const show = t.type === "password";
  t.type = show ? "text" : "password"; $("#showTok").textContent = show ? "Hide" : "Show";
});
$("#copyTok").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("#sToken").value);
  $("#copyTok").textContent = "Copied"; setTimeout(() => ($("#copyTok").textContent = "Copy"), 1500);
});

load();
setInterval(() => { if (!document.querySelector("dialog[open]")) load(); }, 30000);
