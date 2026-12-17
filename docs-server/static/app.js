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

function openDoc(id) {
  const d = docs.find((x) => x.id === id);
  if (!d) return;
  $("#dTitle").textContent = d.title;
  $("#dMeta").innerHTML = `${esc(kindName(d.kind))} · added ${fmtDate(d.created)}${d.expiry ? ` · expires ${fmtDate(d.expiry)}` : ""}`;
  $("#dPages").innerHTML = (d.pages || []).map((p, i) => p.hasImage
    ? `<figure><img src="${img(d, p)}" alt="Page ${i + 1}" loading="lazy">
        <figcaption><span>Page ${i + 1}</span><a href="${img(d, p)}" download="${esc(d.title)} - ${i + 1}.jpg">Download</a></figcaption></figure>`
    : `<div class="missing">Page ${i + 1} is still uploading from the phone</div>`).join("") +
    `<button class="ghost" onclick="window.print()">Print</button>`;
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
