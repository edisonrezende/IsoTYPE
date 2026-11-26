/* IsoTYPE UI — talks to the local engine over /api (see app/server.py). */
"use strict";
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const T = new URLSearchParams(location.search).get("t") || "";
const REPO = "https://github.com/edisonrezende/IsoTYPE";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(method, args = {}) {
  const r = await fetch("/api/" + method, { method: "POST", headers: { "X-Iso-Token": T, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "erro");
  return j.data;
}

/* ------------------------------------------------------------------ state */
const DEFAULT_SAMPLE = "A tipografia dá forma, ritmo e voz às ideias.";
const S = {
  fams: [], byName: new Map(), folders: [], collections: {}, server: {},
  view: "all", filter: "all", layout: "list", mode: "sentence", size: 42, align: "left", invert: false, q: "",
  sel: null, inspTab: "info", sample: DEFAULT_SAMPLE,
  queue: [], profile: "otf", opts: { autohint: true, overlaps: false, byFamily: true }, axes: {},
  gm: { fam: null, face: null, data: null, sel: null, enc: "all", q: "", block: null, size: 64, cmp: [] },
  dataDir: "", defaultOut: "", profiles: {},
};

/* ------------------------------------------------------------------ fonts */
const loaded = new Map();
function alias(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return "iso" + (h >>> 0).toString(36); }
function loadFont(id) {
  if (!id) return Promise.resolve(null);
  if (!loaded.has(id)) {
    const a = alias(id);
    const ff = new FontFace(a, `url("/font/${encodeURIComponent(id)}?t=${T}")`);
    loaded.set(id, ff.load().then(f => { document.fonts.add(f); return a; }).catch(() => null));
  }
  return loaded.get(id);
}
const io = new IntersectionObserver(entries => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    const el = e.target; io.unobserve(el);
    loadFont(el.dataset.face).then(a => { if (a) el.style.fontFamily = `"${a}", var(--ui)`; el.classList.remove("loading"); });
  }
}, { rootMargin: "500px" });
function watchFonts(root) { root.querySelectorAll("[data-face]").forEach(el => { const a = loaded.has(el.dataset.face); el.classList.add("loading"); io.observe(el); if (a) io.observe(el); }); }

/* ------------------------------------------------------------------ boot */
async function boot() {
  const b = await api("boot");
  S.server = b.state; S.profiles = b.profiles; S.dataDir = b.dataDir; S.defaultOut = b.defaultOut;
  $("#aboutVer").textContent = "versão " + b.version;
  setTheme(S.server.theme || "dark", false);
  if (S.server.sample) { S.sample = S.server.sample; $("#sampleIn").value = S.sample; }
  renderProfiles(); renderOut();
  await refresh();
  pollScan();
}
async function refresh() {
  const r = await api("families");
  S.fams = r.families; S.folders = r.folders; S.byName = new Map(S.fams.map(f => [f.family, f]));
  S.collections = S.server.collections = r.collections;
  if (!S.sel || !S.byName.has(S.sel)) S.sel = S.fams[0]?.family || null;
  renderSide(); renderList(); renderInsp(); fillFamilyList();
  scanUI(r.scan);
}
let scanTimer;
async function pollScan() {
  clearTimeout(scanTimer);
  const s = await api("scan_status").catch(() => null);
  if (!s) return;
  scanUI(s);
  if (s.running) { scanTimer = setTimeout(pollScan, 600); S._wasScanning = true; }
  else if (S._wasScanning) { S._wasScanning = false; await refresh(); S._afterScan?.(); S._afterScan = null; }
}
function scanUI(s) {
  const bar = $("#scanbar");
  bar.classList.toggle("on", !!s.running);
  if (s.running) {
    bar.querySelector("i").style.setProperty("--p", (s.total ? s.done / s.total * 100 : 5) + "%");
    bar.querySelector("span").textContent = `Lendo fontes… ${s.done}/${s.total}  ${s.current || ""}`;
  }
}

/* ------------------------------------------------------------------ sidebar */
const chev = '<svg width="9" height="9" viewBox="0 0 10 10"><path d="M1 3l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const X = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const CATS = ["Serif", "Sans-serif", "Display", "Script", "Mono"];
const CAT_PT = { "Serif": "Serifada", "Sans-serif": "Sem serifa", "Display": "Display", "Script": "Manuscrita", "Mono": "Monoespaçada" };
function count(fn) { return S.fams.filter(fn).length; }
function folderLabel(p) {
  if (S.dataDir && p.toLowerCase() === (S.dataDir + "\\Fonts").toLowerCase()) return "Biblioteca IsoTYPE";
  return p.split(/[\\/]/).filter(Boolean).pop() || p;
}
function renderSide() {
  const closed = new Set($$("#side .sec.closed").map(e => e.dataset.k));
  const item = (key, label, n, dot = "", extra = "") => `<div class="nav-item ${S.view === key ? "on" : ""}" data-v="${esc(key)}" title="${esc(label)}">${dot}<span>${esc(label)}</span>${extra}<span class="n">${n}</span></div>`;
  const sec = (k, t) => `<div class="sec ${closed.has(k) ? "closed" : ""}" data-k="${k}">${chev}${t}</div>`;
  const cols = Object.keys(S.collections).sort().map(c => item("col:" + c, c, (S.collections[c] || []).filter(n => S.byName.has(n)).length, '<span class="dot acc"></span>', `<span class="x" data-delcol="${esc(c)}" title="Excluir coleção">${X}</span>`)).join("");
  const folders = S.folders.map(p => item("root:" + p, folderLabel(p), count(f => f.roots.includes(p)), '<span class="dot ring"></span>',
    folderLabel(p) === "Biblioteca IsoTYPE" ? "" : `<span class="x" data-delfolder="${esc(p)}" title="Remover pasta da biblioteca">${X}</span>`)).join("");
  $("#side").innerHTML = `
    ${item("all", "Todas", S.fams.length)}
    ${item("recent", "Recentes", count(f => f.recent >= 0))}
    ${item("fav", "Favoritas", count(f => f.fav), '<span class="dot"></span>')}
    ${item("active", "Ativas", count(f => f.active), '<span class="dot on"></span>')}
    ${item("inactive", "Inativas", count(f => !f.active), '<span class="dot"></span>')}
    ${sec("col", "Coleções")}
    <div class="group">${cols}<div class="nav-item ghost-item" id="newColl">Nova coleção</div></div>
    ${sec("cat", "Classificação")}
    <div class="group">${CATS.map(c => item("cat:" + c, CAT_PT[c], count(f => f.category === c), '<span class="dot ring"></span>')).join("")}</div>
    ${sec("src", "Fontes")}
    <div class="group">${S.server.includeSystem !== false ? item("src:system", "Windows", count(f => f.system), '<span class="dot on"></span>') : ""}${folders}
      <div class="nav-item ghost-item" id="addFolder2">Adicionar pasta…</div></div>`;
  $$("#side .nav-item[data-v]").forEach(el => {
    el.onclick = e => {
      if (e.target.closest("[data-delcol]")) { const c = e.target.closest("[data-delcol]").dataset.delcol; if (confirm(`Excluir a coleção "${c}"? As fontes não são apagadas.`)) api("collection", { name: c, delete: true }).then(cs => { S.collections = cs; if (S.view === "col:" + c) S.view = "all"; renderSide(); renderList(); }); return; }
      if (e.target.closest("[data-delfolder]")) { const p = e.target.closest("[data-delfolder]").dataset.delfolder; api("remove_folder", { path: p }).then(() => { if (S.view === "root:" + p) S.view = "all"; pollScan(); toast("Pasta removida da biblioteca"); }); return; }
      S.view = el.dataset.v; setView("library"); renderSide(); renderList();
    };
    if (el.dataset.v.startsWith("col:")) {
      el.ondragover = e => { if (e.dataTransfer.types.includes("text/iso-family")) { e.preventDefault(); el.classList.add("drop-target"); } };
      el.ondragleave = () => el.classList.remove("drop-target");
      el.ondrop = e => { e.preventDefault(); e.stopPropagation(); el.classList.remove("drop-target"); const fam = e.dataTransfer.getData("text/iso-family"); addToCollection(el.dataset.v.slice(4), fam, true); };
    }
  });
  $$("#side .sec").forEach(el => el.onclick = () => el.classList.toggle("closed"));
  $("#newColl").onclick = () => newCollection();
  $("#addFolder2").onclick = addFolder;
}
function newCollection(fam) {
  const el = $("#newColl");
  el.innerHTML = '<input placeholder="Nome da coleção" maxlength="40">';
  const inp = el.querySelector("input"); inp.focus();
  const done = ok => { const n = inp.value.trim(); el.onclick = null; if (ok && n) addToCollection(n, fam || null, true); else renderSide(); };
  inp.onkeydown = e => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); };
  inp.onblur = () => done(true);
  el.onclick = e => e.stopPropagation();
}
async function addToCollection(name, fam, on) {
  S.collections = await api("collection", { name, family: fam, on });
  const f = fam && S.byName.get(fam);
  if (f) { f.collections = Object.keys(S.collections).filter(c => S.collections[c].includes(fam)); toast(on ? `${fam} → ${name}` : `${fam} removida de ${name}`); }
  renderSide(); if (S.view.startsWith("col:")) renderList();
}

/* ------------------------------------------------------------------ list */
const TITLES = { all: "Todas as fontes", recent: "Recentes", fav: "Favoritas", active: "Ativas", inactive: "Inativas" };
function visible() {
  const v = S.view, q = S.q.trim().toLowerCase();
  let L = S.fams.filter(f => {
    if (v === "recent" && f.recent < 0) return false;
    if (v === "fav" && !f.fav) return false;
    if (v === "active" && !f.active) return false;
    if (v === "inactive" && f.active) return false;
    if (v.startsWith("col:") && !(S.collections[v.slice(4)] || []).includes(f.family)) return false;
    if (v.startsWith("cat:") && f.category !== v.slice(4)) return false;
    if (v === "src:system" && !f.system) return false;
    if (v.startsWith("root:") && !f.roots.includes(v.slice(5))) return false;
    if (S.filter === "var" && !f.variable) return false;
    if ((S.filter === "OTF" || S.filter === "TTF") && !f.formats.includes(S.filter)) return false;
    if (q && !f.family.toLowerCase().includes(q) && !(CAT_PT[f.category] || "").toLowerCase().includes(q)) return false;
    return true;
  });
  if (v === "recent") L.sort((a, b) => a.recent - b.recent);
  return L;
}
function viewTitle() {
  const v = S.view;
  if (TITLES[v]) return TITLES[v];
  if (v.startsWith("col:")) return v.slice(4);
  if (v.startsWith("cat:")) return CAT_PT[v.slice(4)];
  if (v === "src:system") return "Fontes do Windows";
  if (v.startsWith("root:")) return folderLabel(v.slice(5));
  return "";
}
const I = {
  heart: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.5-9.3C1 8 3.3 4.5 7 4.5c2 0 3.5 1.2 5 3 1.5-1.8 3-3 5-3 3.7 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  heartO: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7.5-4.6-9.5-9.3C1 8 3.3 4.5 7 4.5c2 0 3.5 1.2 5 3 1.5-1.8 3-3 5-3 3.7 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  conv: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>',
  exp: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>',
  glyph: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  more: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
};
function sampleHTML(f) {
  const st = `font-size:${S.size}px;text-align:${S.align};` + (S.invert ? "background:var(--ink);color:var(--bg);padding:4px 10px;border-radius:6px;" : "");
  const t = esc(S.sample);
  if (S.layout === "grid") return `<div class="sample" data-face="${esc(f.rep)}">Aa</div>`;
  if (S.mode === "para") return `<div class="sample para" data-face="${esc(f.rep)}" style="${st.replace(S.size + "px", Math.min(S.size, 22) + "px")}">${t} A tipografia é a voz visual da linguagem: ritmo, contraste e espaço trabalhando juntos para que a leitura aconteça sem esforço. Cada forma carrega uma intenção, e cada intenção muda o modo como o texto é percebido.</div>`;
  if (S.mode === "waterfall") return `<div class="wf">${[1, .72, .52, .36, .26].map(k => `<div class="sample" data-face="${esc(f.rep)}" style="font-size:${Math.max(10, Math.round(S.size * k))}px;text-align:${S.align}">${t}</div>`).join("")}</div>`;
  if (S.mode === "alpha") return `<div class="sample" data-face="${esc(f.rep)}" style="${st}">AaBbCcDdEeFfGgHhIiJjKkLlMm 0123456789 &amp;@?!</div>`;
  return `<div class="sample" data-face="${esc(f.rep)}" style="${st}" contenteditable spellcheck="false">${t}</div>`;
}
let listLimit = 150;
function renderList() {
  const L = visible();
  $("#viewTitle").textContent = viewTitle();
  $("#viewMeta").textContent = `${L.length} famílias · ${L.reduce((a, f) => a + f.count, 0)} estilos`;
  const list = $("#list");
  list.className = "list" + (S.layout === "grid" ? " grid" : "");
  if (!L.length) {
    list.innerHTML = S.fams.length ? `<div class="empty">Nada por aqui.<br>${S.view.startsWith("col:") ? "Arraste fontes da lista para esta coleção na barra lateral." : "Tente outro filtro ou busca."}</div>`
      : `<div class="empty">Nenhuma fonte encontrada ainda.<br>Arraste arquivos .ttf / .otf para a janela ou adicione uma pasta.</div>`;
    return;
  }
  const shown = L.slice(0, listLimit);
  list.innerHTML = shown.map(f => `
   <div class="row ${S.sel === f.family ? "sel" : ""}" data-fam="${esc(f.family)}" draggable="true">
     <div class="row-meta">
       <span class="dot ${f.active ? "on" : ""} ${f.system ? "lock" : ""}" data-act title="${f.system ? "Fonte do Windows — sempre ativa" : f.active ? "Desativar" : "Ativar"}"></span>
       <span class="name ${f.collections.length ? "tag" : ""}">${esc(f.family)}</span>
       <span class="fmt">${f.formats.join(" ")}</span><span class="cnt">${f.count}</span>
       ${f.variable ? '<span class="var">VAR</span>' : ""}
       <span class="acts">
         <button class="icon-btn" data-a="expand" title="Ver estilos">${I.exp}</button>
         <button class="icon-btn" data-a="glyphs" title="Mapa de glifos">${I.glyph}</button>
         <button class="icon-btn" data-a="conv" title="Enviar para conversão">${I.conv}</button>
         <button class="icon-btn" data-a="more" title="Mais">${I.more}</button>
         <button class="icon-btn heart ${f.fav ? "on" : ""}" data-a="fav" title="Favoritar">${f.fav ? I.heart : I.heartO}</button>
       </span>
     </div>
     ${f.fav && S.layout === "list" ? `<span class="fav-mark">${I.heart}</span>` : ""}
     ${sampleHTML(f)}
     <div class="styles"></div>
   </div>`).join("") + (L.length > listLimit ? `<div class="empty"><button class="btn" id="more">Mostrar mais ${Math.min(150, L.length - listLimit)} de ${L.length - listLimit}</button></div>` : "");
  watchFonts(list);
  $("#more")?.addEventListener("click", () => { listLimit += 150; renderList(); });
}
function expand(row, f) {
  const box = row.querySelector(".styles");
  if (!row.classList.toggle("open")) return;
  box.innerHTML = f.faces.map(x => `<div class="style-line"><span>${esc(x.style)}${x.axes.length ? " · VAR" : ""}</span><div data-face="${esc(x.id)}">${esc(S.sample)}</div></div>`).join("");
  watchFonts(box);
}
$("#list").addEventListener("click", e => {
  const row = e.target.closest(".row"); if (!row) return;
  const f = S.byName.get(row.dataset.fam); if (!f) return;
  const a = e.target.closest("[data-a]")?.dataset.a;
  if (e.target.closest("[data-act]")) return toggleActive(f);
  if (a === "expand") return expand(row, f);
  if (a === "fav") return toggleFav(f);
  if (a === "conv") { enqueueFamily(f); return toast(`${f.family} na fila de conversão`); }
  if (a === "glyphs") return openGlyphs(f.family);
  if (a === "more") return ctxMenu(e, f);
  select(f.family);
});
$("#list").addEventListener("dblclick", e => { const row = e.target.closest(".row"); if (row && !e.target.isContentEditable) expand(row, S.byName.get(row.dataset.fam)); });
$("#list").addEventListener("contextmenu", e => { const row = e.target.closest(".row"); if (!row) return; e.preventDefault(); select(row.dataset.fam); ctxMenu(e, S.byName.get(row.dataset.fam)); });
$("#list").addEventListener("dragstart", e => { const row = e.target.closest(".row"); if (row) { e.dataTransfer.setData("text/iso-family", row.dataset.fam); e.dataTransfer.effectAllowed = "copy"; } });
$("#list").addEventListener("input", e => {
  const s = e.target.closest(".sample[contenteditable]"); if (!s) return;
  S.sample = s.textContent; $("#sampleIn").value = S.sample;
  $$(".row .sample[contenteditable]").forEach(o => { if (o !== s) o.textContent = S.sample; });
  savePrefSoon();
});
function select(fam) {
  S.sel = fam; $$(".row").forEach(r => r.classList.toggle("sel", r.dataset.fam === fam)); renderInsp();
  api("recent", { family: fam }).catch(() => {});
  const f = S.byName.get(fam); if (f && f.recent !== 0) { S.fams.forEach(x => { if (x.recent >= 0) x.recent++; }); f.recent = 0; }
}
async function toggleFav(f) { f.fav = await api("toggle", { key: "favorites", family: f.family }); renderList(); renderSide(); }
async function toggleActive(f) {
  if (f.system) return toast("Fontes do Windows estão sempre ativas");
  f.active = await api("toggle", { key: "active", family: f.family });
  renderList(); renderSide(); renderInsp();
  toast(`${f.family} ${f.active ? "ativada — disponível nos outros apps" : "desativada"}`);
}

/* ------------------------------------------------------------------ context menu */
function ctxMenu(e, f) {
  const m = $("#ctx");
  const cols = Object.keys(S.collections).sort();
  m.innerHTML = `
    <button data-c="glyphs">${I.glyph} Mapa de glifos</button>
    <button data-c="conv">${I.conv} Converter família</button>
    <button data-c="fav">${f.fav ? I.heart : I.heartO} ${f.fav ? "Remover dos favoritos" : "Favoritar"}</button>
    <button data-c="act"><span class="dot ${f.active ? "on" : ""}"></span> ${f.system ? "Fonte do sistema" : f.active ? "Desativar" : "Ativar"}</button>
    <button data-c="open">📂 Mostrar na pasta</button>
    <hr><div class="lbl">Coleções</div>
    ${cols.map(c => `<button data-col="${esc(c)}"><span class="ck">${(S.collections[c] || []).includes(f.family) ? "✓" : ""}</span>${esc(c)}</button>`).join("")}
    <button data-c="newcol"><span class="ck">+</span>Nova coleção…</button>`;
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + "px";
  m.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + "px";
  m.onclick = ev => {
    const b = ev.target.closest("button"); if (!b) return;
    m.hidden = true;
    if (b.dataset.col) return addToCollection(b.dataset.col, f.family, !(S.collections[b.dataset.col] || []).includes(f.family));
    ({ glyphs: () => openGlyphs(f.family), conv: () => { enqueueFamily(f); toast(`${f.family} na fila`); }, fav: () => toggleFav(f), act: () => toggleActive(f),
      open: () => api("open_path", { path: f.faces[0].path.replace(/[\\/][^\\/]+$/, "") }),
      newcol: () => { $("#side .sec[data-k=col]")?.classList.remove("closed"); newCollection(f.family); } })[b.dataset.c]?.();
  };
}
document.addEventListener("click", e => { if (!e.target.closest("#ctx") && !e.target.closest("[data-a=more]")) $("#ctx").hidden = true; });

/* ------------------------------------------------------------------ inspector */
const faceCache = new Map();
async function faceInfo(id) { if (!faceCache.has(id)) faceCache.set(id, api("face", { id })); return faceCache.get(id); }
async function renderInsp() {
  const f = S.byName.get(S.sel), b = $("#inspBody");
  $$("#inspTabs button").forEach(x => x.classList.toggle("on", x.dataset.t === S.inspTab));
  $("#activateBtn").textContent = f?.system ? "Sistema" : f?.active ? "Desativar" : "Ativar";
  $("#activateBtn").disabled = !f || f.system;
  if (!f) { b.innerHTML = '<div class="empty">Selecione uma fonte</div>'; return; }
  const info = await faceInfo(f.rep); if (S.sel !== f.family) return;
  const a = await loadFont(f.rep);
  const ff = a ? `font-family:"${a}"` : "";
  if (S.inspTab === "info") {
    b.innerHTML = `<div class="hero" style="${ff}">Ag</div>
     <div class="hero-name">${esc(f.family)}</div><div class="hero-sub">${f.count} ${f.count > 1 ? "estilos" : "estilo"} · ${CAT_PT[f.category]}</div>
     <dl class="kv">
      ${info.designer ? `<dt>Designer</dt><dd>${esc(info.designer)}</dd>` : ""}
      ${info.vendor ? `<dt>Fundição</dt><dd>${esc(info.vendor)}</dd>` : ""}
      <dt>Formato</dt><dd>${esc(info.format)} · contornos ${esc(info.outline)}</dd>
      <dt>Tipo</dt><dd>${info.axes.length ? "Variável · " + info.axes.map(x => x.tag).join(", ") : "Estática"}</dd>
      <dt>Glifos</dt><dd>${info.glyphs.toLocaleString("pt-BR")}</dd>
      <dt>Versão</dt><dd>${esc(info.version || "—")}</dd>
      <dt>Recursos</dt><dd>${esc(info.features.join(", ") || "—")}</dd>
      <dt>Arquivo</dt><dd class="path">${esc(info.path)}</dd>
     </dl>
     <div class="lic ${info.restricted ? "bad" : ""}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex:none"><path d="M12 2 4 6v6c0 5 3.5 9 8 10 4.5-1 8-5 8-10V6z"/></svg>
      <div><b>fsType: ${esc(info.fsType)}</b><br>${esc((info.license || "Sem texto de licença na fonte. Confira a licença com a fundição antes de converter.").slice(0, 260))}${info.licenseUrl ? `<br><span style="color:var(--ink-3)">${esc(info.licenseUrl)}</span>` : ""}</div></div>`;
  } else {
    if (!info.axes.length) { b.innerHTML = `<div class="empty">${esc(f.family)} é uma fonte estática.<br>Sem eixos de variação.</div>`; return; }
    b.innerHTML = `<div class="hero" id="axHero" style="${ff};font-size:60px;padding:20px 0" contenteditable spellcheck="false">Rafgè</div>` +
      info.axes.map(x => `<div class="axis"><label><span>${esc(x.name)} · ${x.tag}</span><span data-v="${x.tag}">${x.default}</span></label>
       <input type="range" min="${x.min}" max="${x.max}" step="${x.max - x.min > 20 ? 1 : .1}" value="${x.default}" data-ax="${x.tag}"></div>`).join("") +
      (info.instances.length ? `<div class="axis"><label><span>Instâncias nomeadas</span><span>${info.instances.length}</span></label><select class="sel-in" id="instSel" style="width:100%;max-width:none">${info.instances.map((x, i) => `<option value="${i}">${esc(x.name)}</option>`).join("")}</select></div>` : "") +
      `<button class="btn" style="width:100%;margin-top:18px" id="addInst">Adicionar esta instância à fila</button>`;
    const upd = () => { $("#axHero").style.fontVariationSettings = $$("[data-ax]").map(i => `'${i.dataset.ax}' ${i.value}`).join(","); $$("[data-ax]").forEach(i => { $(`[data-v="${i.dataset.ax}"]`).textContent = (+i.value).toFixed(i.step < 1 ? 1 : 0); paint(i); }); };
    $$("[data-ax]").forEach(i => i.oninput = upd); upd();
    $("#instSel")?.addEventListener("change", e => { const c = info.instances[e.target.value].coords; $$("[data-ax]").forEach(i => { if (c[i.dataset.ax] != null) i.value = c[i.dataset.ax]; }); upd(); });
    $("#addInst").onclick = () => {
      const axes = Object.fromEntries($$("[data-ax]").map(i => [i.dataset.ax, +i.value]));
      enqueue(f.rep, f.family, "Instância " + Object.entries(axes).map(([k, v]) => `${k} ${Math.round(v)}`).join(" · "), axes);
      S.axes = axes; $("#optVar").value = "custom"; renderAxes(); toast("Instância adicionada à fila — modo personalizado");
    };
  }
}
$$("#inspTabs button").forEach(b => b.onclick = () => { S.inspTab = b.dataset.t; renderInsp(); });
$("#toGlyphs").onclick = () => S.sel && openGlyphs(S.sel);
$("#toConvert").onclick = () => { const f = S.byName.get(S.sel); if (f) { enqueueFamily(f); setView("convert"); } };
$("#activateBtn").onclick = () => { const f = S.byName.get(S.sel); if (f) toggleActive(f); };

/* ------------------------------------------------------------------ glyph map */
const BLOCKS = [
  [0x0000, 0x007F, "Latin básico"], [0x0080, 0x00FF, "Latin-1"], [0x0100, 0x017F, "Latin estendido A"], [0x0180, 0x024F, "Latin estendido B"],
  [0x0250, 0x02AF, "IPA"], [0x02B0, 0x02FF, "Modificadores"], [0x0300, 0x036F, "Diacríticos combinantes"], [0x0370, 0x03FF, "Grego"],
  [0x0400, 0x052F, "Cirílico"], [0x0590, 0x05FF, "Hebraico"], [0x0600, 0x06FF, "Árabe"], [0x0E00, 0x0E7F, "Tailandês"],
  [0x1E00, 0x1EFF, "Latin estendido adicional"], [0x1F00, 0x1FFF, "Grego estendido"], [0x2000, 0x206F, "Pontuação"],
  [0x2070, 0x209F, "Sobrescritos e subscritos"], [0x20A0, 0x20CF, "Moedas"], [0x2100, 0x214F, "Símbolos de letras"], [0x2150, 0x218F, "Números e frações"],
  [0x2190, 0x21FF, "Setas"], [0x2200, 0x22FF, "Matemática"], [0x2300, 0x23FF, "Técnicos"], [0x2460, 0x24FF, "Alfanuméricos"],
  [0x2500, 0x259F, "Caixas e blocos"], [0x25A0, 0x25FF, "Formas geométricas"], [0x2600, 0x27BF, "Símbolos e dingbats"],
  [0x3000, 0x9FFF, "CJK"], [0xAC00, 0xD7AF, "Hangul"], [0xE000, 0xF8FF, "Uso privado"], [0xFB00, 0xFB4F, "Ligaduras"], [0xFE00, 0xFFFF, "Formas especiais"],
  [0x10000, 0x10FFFF, "Planos suplementares"],
];
const PT = [..."ÁÂÃÀÉÊÍÓÔÕÚÜÇáâãàéêíóôõúüçªº"];
function blockOf(cp) { if (cp == null) return "Sem Unicode"; for (const [a, z, n] of BLOCKS) if (cp >= a && cp <= z) return n; return "Outros"; }
const hex = cp => cp.toString(16).toUpperCase().padStart(4, "0");
function fillFamilyList() { $("#gmFamilies").innerHTML = S.fams.map(f => `<option value="${esc(f.family)}">`).join(""); }
async function openGlyphs(fam, faceId) {
  const f = S.byName.get(fam); if (!f) return;
  const g = S.gm;
  g.fam = fam; g.face = faceId || f.rep; g.sel = null; g.block = null;
  setView("glyphs");
  const want = g.face;
  $("#gmFamily").value = fam;
  $("#gmStyle").innerHTML = f.faces.map(x => `<option value="${esc(x.id)}" ${x.id === g.face ? "selected" : ""}>${esc(x.style)}</option>`).join("");
  if (!g.cmp.length) g.cmp = S.fams.filter(x => x.family !== fam && (x.fav || x.category === f.category)).slice(0, 4).map(x => x.family);
  $("#gmGrid").innerHTML = '<div class="empty">Carregando glifos…</div>';
  const [data, a] = await Promise.all([api("glyph_map", { id: g.face }), loadFont(g.face)]);
  if (g.face !== want) return;
  g.data = data; g.alias = a;
  data.glyphs.forEach(x => { x.b = blockOf(x.u); x.s = (x.n + " " + (x.un || "")).toLowerCase(); });
  $("#gmTitle").textContent = fam;
  $("#gmMeta").textContent = `${f.faces.find(x => x.id === g.face)?.style || ""} · ${data.glyphs.length.toLocaleString("pt-BR")} glifos · ${data.encoded.toLocaleString("pt-BR")} com Unicode · ${data.metrics.upm} UPM`;
  const cps = new Set(data.glyphs.map(x => x.u));
  const miss = PT.filter(c => !cps.has(c.codePointAt(0)));
  let basic = 0; for (let c = 0x20; c < 0x7F; c++) if (cps.has(c)) basic++;
  $("#gmCov").innerHTML = `<b>${miss.length ? "" : '<span class="ok">✓</span>'} Português ${miss.length ? `— faltam ${miss.length}` : "completo"}</b>${miss.length ? `<span class="miss">${esc(miss.join(" "))}</span>` : ""}<span>Latin básico ${basic}/95</span>`;
  renderGlyphGrid();
  const first = data.glyphs.find(x => x.u === 0x41) || data.glyphs.find(x => x.u) || data.glyphs[0];
  if (first) selectGlyph(first.n);
}
function glyphFilter() {
  const g = S.gm, q = g.q.trim();
  let L = g.data.glyphs;
  if (g.enc === "enc") L = L.filter(x => x.u != null);
  if (q) {
    const m = q.match(/^(?:u\+|0x)?([0-9a-f]{4,6})$/i);
    if ([...q].length === 1) L = L.filter(x => x.u === q.codePointAt(0));
    else if (m) L = L.filter(x => x.u === parseInt(m[1], 16) || x.s.includes(q.toLowerCase()));
    else L = L.filter(x => x.s.includes(q.toLowerCase()));
  }
  return L;
}
function renderGlyphGrid() {
  const g = S.gm; if (!g.data) return;
  const L = glyphFilter();
  const groups = new Map();
  for (const x of L) { if (!groups.has(x.b)) groups.set(x.b, []); groups.get(x.b).push(x); }
  const minCp = a => a[0].u == null ? Infinity : Math.min(...a.map(x => x.u ?? Infinity));
  const sorted = [...groups].sort((a, b) => minCp(a[1]) - minCp(b[1]));
  groups.clear(); sorted.forEach(([k, v]) => { if (k !== "Sem Unicode") v.sort((p, q) => p.u - q.u); groups.set(k, v); });
  $("#gmBlocks").innerHTML = `<button class="chipf ${!g.block ? "on" : ""}" data-b="">Todos<b>${L.length}</b></button>` + [...groups].map(([n, a]) => `<button class="chipf ${g.block === n ? "on" : ""}" data-b="${esc(n)}">${esc(n)}<b>${a.length}</b></button>`).join("");
  const ff = g.alias ? `font-family:"${g.alias}"` : "";
  const secs = [...groups].filter(([n]) => !g.block || g.block === n);
  $("#gmGrid").innerHTML = secs.length ? secs.map(([n, a]) => `<section class="gm-sec"><h4>${esc(n)} <span>${a.length}</span></h4><div class="cells" style="--cell:${g.size}px">${a.map(x =>
    x.u != null ? `<div class="cell ${g.sel === x.n ? "on" : ""}" data-n="${esc(x.n)}" style="${ff}" title="${esc(x.n)} · U+${hex(x.u)}">${esc(String.fromCodePoint(x.u))}<small>${hex(x.u)}</small></div>`
      : `<div class="cell noenc ${g.sel === x.n ? "on" : ""}" data-n="${esc(x.n)}" title="${esc(x.n)}">${esc(x.n)}</div>`).join("")}</div></section>`).join("")
    : '<div class="empty">Nenhum glifo encontrado.</div>';
}
$("#gmGrid").addEventListener("click", e => { const c = e.target.closest(".cell"); if (c) selectGlyph(c.dataset.n); });
$("#gmBlocks").addEventListener("click", e => { const b = e.target.closest("[data-b]"); if (!b) return; S.gm.block = b.dataset.b || null; renderGlyphGrid(); $(".gm-main").scrollTop = 0; });
async function selectGlyph(name) {
  const g = S.gm; g.sel = name;
  $$(".cell.on").forEach(c => c.classList.remove("on"));
  $(`.cell[data-n="${CSS.escape(name)}"]`)?.classList.add("on");
  const x = g.data.glyphs.find(y => y.n === name);
  const d = await api("glyph", { id: g.face, name });
  if (g.sel !== name || !d) return;
  const m = g.data.metrics, b = d.bounds;
  const top = Math.max(m.asc, m.cap, b[3]) + m.upm * .08, bot = Math.min(m.desc, b[1]) - m.upm * .08;
  const left = Math.min(0, b[0]) - m.upm * .12, right = Math.max(d.w, b[2]) + m.upm * .12;
  const W = right - left, H = top - bot, side = Math.max(W, H / 1.1);
  const cx = (left + right) / 2, vx = cx - side / 2, vh = side * 1.1, vy = -top - (vh - H) / 2;
  const line = (y, label, cls = "") => y ? `<line class="ml ${cls}" x1="${vx}" x2="${vx + side}" y1="${-y}" y2="${-y}"/><text class="mlt" x="${vx + side * .02}" y="${-y - side * .012}" font-size="${side * .028}">${label}</text>` : "";
  const ch = x?.u != null ? String.fromCodePoint(x.u) : "";
  $("#gmDetail").innerHTML = `
    <div class="gd-canvas"><svg viewBox="${vx} ${vy} ${side} ${vh}" preserveAspectRatio="xMidYMid meet">
      ${line(m.asc, "ascendente")}${line(m.cap, "versal")}${line(m.xh, "altura-x")}${line(m.desc, "descendente")}
      <line class="ml base" x1="${vx}" x2="${vx + side}" y1="0" y2="0"/><text class="mlt" x="${vx + side * .02}" y="${-side * .012}" font-size="${side * .028}">linha de base</text>
      <line class="adv" x1="0" x2="0" y1="${vy}" y2="${vy + vh}"/><line class="adv" x1="${d.w}" x2="${d.w}" y1="${vy}" y2="${vy + vh}"/>
      <path class="g" transform="scale(1,-1)" d="${d.d}"/>
    </svg></div>
    <div class="gd-title"><b>${esc(name)}</b>${x?.u != null ? `<code>U+${hex(x.u)}</code>` : ""}</div>
    <div class="gd-uname">${esc(x?.un || (x?.u == null ? "glifo sem Unicode (alternativa, ligadura ou componente)" : ""))}</div>
    <div class="gd-metrics"><div><span>Largura</span><b>${Math.round(d.w)}</b></div><div><span>Esq.</span><b>${Math.round(d.lsb)}</b></div><div><span>Dir.</span><b>${Math.round(d.rsb)}</b></div></div>
    ${ch ? `<div class="gd-actions"><button class="btn full" id="gdCopy">Copiar caractere</button><button class="btn full" id="gdCode">Copiar U+${hex(x.u)}</button></div>
    <div class="gd-cmp"><h5>Comparar<button id="gdCmpEdit">alterar</button></h5>
      <input id="gdCmpIn" list="gmFamilies" placeholder="Adicionar família…" class="sel-in" style="width:100%;max-width:none;margin-bottom:8px" hidden>
      <div class="cmp">${g.cmp.filter(n => S.byName.has(n)).map(n => `<div data-cmp="${esc(n)}" data-face="${esc(S.byName.get(n).rep)}" title="Clique para remover">${esc(ch)}<small>${esc(n)}</small></div>`).join("")}</div></div>` : ""}`;
  watchFonts($("#gmDetail"));
  $("#gdCopy")?.addEventListener("click", () => { navigator.clipboard.writeText(ch); toast(`"${ch}" copiado`); });
  $("#gdCode")?.addEventListener("click", () => { navigator.clipboard.writeText("U+" + hex(x.u)); toast("Código copiado"); });
  $("#gdCmpEdit")?.addEventListener("click", () => { const i = $("#gdCmpIn"); i.hidden = !i.hidden; i.focus(); });
  $("#gdCmpIn")?.addEventListener("change", e => { const n = e.target.value; if (S.byName.has(n) && !g.cmp.includes(n)) { g.cmp = [n, ...g.cmp].slice(0, 4); selectGlyph(name); } });
  $$("[data-cmp]").forEach(el => el.onclick = () => { g.cmp = g.cmp.filter(n => n !== el.dataset.cmp); selectGlyph(name); });
}
$("#gmFamily").addEventListener("change", e => { if (S.byName.has(e.target.value)) openGlyphs(e.target.value); });
$("#gmStyle").addEventListener("change", e => openGlyphs(S.gm.fam, e.target.value));
$("#gmQ").addEventListener("input", e => { S.gm.q = e.target.value; S.gm.block = null; renderGlyphGrid(); });
$$("#gmEnc button").forEach(b => b.onclick = () => { S.gm.enc = b.dataset.e; $$("#gmEnc button").forEach(x => x.classList.toggle("on", x === b)); renderGlyphGrid(); });
$("#gmSize").addEventListener("input", e => { S.gm.size = +e.target.value; paint(e.target); $$(".cells").forEach(c => c.style.setProperty("--cell", S.gm.size + "px")); });
$("#gmPrint").onclick = () => { if (!S.gm.data) return toast("Escolha uma família primeiro"); window.print(); };

/* ------------------------------------------------------------------ convert */
const PROF_DESC = {
  otf: ["OpenType PS", ".otf — contornos CFF, menor e ótimo para impressão"],
  ttf: ["OpenType TT", ".ttf — TrueType com autohint, máxima compatibilidade"],
  web: ["Webfont kit", ".woff2 + .woff + CSS + página de teste"],
  static: ["Variável → estáticas", "Gera um arquivo por instância"],
  ufo: ["UFO 3", ".ufo — fonte editável para Glyphs, FontLab, RoboFont"],
};
function renderProfiles() {
  $("#profiles").innerHTML = Object.keys(PROF_DESC).map(k => `<button class="prof ${k === S.profile ? "on" : ""}" data-p="${k}"><b>${PROF_DESC[k][0]}</b><span>${PROF_DESC[k][1]}</span></button>`).join("");
}
$("#profiles").addEventListener("click", e => { const p = e.target.closest("[data-p]"); if (p) { S.profile = p.dataset.p; renderProfiles(); } });
function enqueue(id, fam, sub, axes) { S.queue.push({ id, fam, sub, axes, status: "queued" }); renderQueue(); }
function enqueueFamily(f) { f.faces.forEach(x => { if (!S.queue.some(q => q.id === x.id && !q.axes)) enqueue(x.id, f.family, `${x.style} · ${x.format}${x.axes.length ? " · VAR" : ""}`); }); }
const ST = { queued: "Na fila", running: "Convertendo…", done: "✓ Pronto", error: "✗ Erro" };
function renderQueue() {
  $("#queue").innerHTML = S.queue.map((q, i) => `<div class="qi ${q.status}" data-i="${i}" title="${esc(q.err || "")}">
    <div class="ag" data-face="${esc(q.id)}">Aa</div><div><b>${esc(q.fam)}</b><span>${esc(q.sub)}</span></div>
    <div class="st">${q.status === "done" ? `✓ ${q.files} arquivo${q.files > 1 ? "s" : ""}` : q.status === "error" ? "✗ " + esc((q.err || "Erro").slice(0, 40)) : ST[q.status]}</div>
    <button class="icon-btn rm" data-rm="${i}" title="Remover">${X}</button></div>`).join("");
  watchFonts($("#queue"));
  $("#qCount").textContent = S.queue.length ? `${S.queue.length} ${S.queue.length > 1 ? "itens" : "item"}` : "";
  $("#qBadge").textContent = S.queue.length; $("#qBadge").classList.toggle("on", S.queue.length > 0);
  renderAxes();
}
$("#queue").addEventListener("click", e => { const r = e.target.closest("[data-rm]"); if (r) { S.queue.splice(+r.dataset.rm, 1); renderQueue(); } });
$("#qClear").onclick = () => { S.queue = []; renderQueue(); $("#log").hidden = true; };
$$(".sw[data-opt]").forEach(sw => sw.onclick = () => { sw.classList.toggle("on"); S.opts[sw.dataset.opt] = sw.classList.contains("on"); });
$("#optVar").onchange = renderAxes;
async function renderAxes() {
  const box = $("#axesBox");
  const varItem = S.queue.find(q => S.fams.some(f => f.faces.some(x => x.id === q.id && x.axes.length)));
  if ($("#optVar").value !== "custom") { box.innerHTML = varItem ? `<p class="hint" style="margin-top:10px">${$("#optVar").value === "named" ? "Cada instância nomeada vira um arquivo estático." : "Fontes variáveis são mantidas variáveis em TTF e Webfont. OTF e UFO geram instâncias nomeadas."}</p>` : '<p class="hint" style="margin-top:10px">Adicione uma fonte variável à fila para editar os eixos.</p>'; return; }
  if (!varItem) { box.innerHTML = '<p class="hint" style="margin-top:10px">Nenhuma fonte variável na fila.</p>'; return; }
  const info = await faceInfo(varItem.id);
  box.innerHTML = info.axes.map(a => { const v = S.axes[a.tag] ?? a.default; return `<div class="axis"><label><span>${esc(a.name)} · ${a.tag}</span><span data-cv="${a.tag}">${v}</span></label><input type="range" min="${a.min}" max="${a.max}" value="${v}" data-cax="${a.tag}"></div>`; }).join("");
  $$("[data-cax]").forEach(i => { paint(i); i.oninput = () => { S.axes[i.dataset.cax] = +i.value; $(`[data-cv="${i.dataset.cax}"]`).textContent = i.value; paint(i); }; S.axes[i.dataset.cax] = +i.value; });
}
function renderOut() { $("#outDir").textContent = S.server.outDir || S.defaultOut || "Área de trabalho\\IsoTYPE"; }
$("#outPick").onclick = async () => { const p = await api("pick_outdir"); if (p) { S.server.outDir = p; renderOut(); } else if (!S.native) toast("Seletor de pasta disponível no app"); };
$("#outOpen").onclick = () => api("open_path", { path: S.server.outDir || S.defaultOut });
$("#runBtn").onclick = async () => {
  const todo = S.queue.filter(q => q.status !== "done");
  if (!todo.length) return toast(S.queue.length ? "Tudo já foi convertido" : "Adicione fontes à fila primeiro");
  const btn = $("#runBtn"); btn.disabled = true; btn.textContent = "Convertendo…";
  const log = $("#log"); log.hidden = false; log.textContent = "";
  const groups = {};
  for (const q of todo) { const k = q.axes ? JSON.stringify(q.axes) : ""; (groups[k] ||= []).push(q); }
  for (const [k, items] of Object.entries(groups)) {
    const options = { ...S.opts, family: $("#optFamily").value.trim() || null, subset: $("#optSubset").value, varMode: k ? "custom" : $("#optVar").value, axes: k ? JSON.parse(k) : S.axes };
    items.forEach(q => q.status = "queued");
    const jid = await api("convert", { items: items.map(q => q.id), profile: S.profile, options });
    await new Promise(res => {
      const tick = async () => {
        const j = await api("job", { id: jid });
        j.items.forEach((it, i) => { const q = items[i]; q.status = it.status; q.files = it.files.length; q.err = it.error; });
        log.textContent = j.log.join("\n"); log.scrollTop = log.scrollHeight;
        renderQueue();
        if (j.done) res(); else setTimeout(tick, 450);
      };
      tick();
    });
  }
  btn.disabled = false; btn.textContent = "Converter tudo";
  const ok = todo.filter(q => q.status === "done").length, bad = todo.length - ok;
  toast(bad ? `${ok} convertida(s), ${bad} com erro — veja o log` : `${ok} fonte(s) convertida(s)`);
  if (ok) api("open_path", { path: S.server.outDir || S.defaultOut });
};

/* ------------------------------------------------------------------ import (drag & drop / dialogs) */
const readB64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(file); });
async function importFiles(files, toQueue) {
  const fonts = [...files].filter(f => /\.(ttf|otf|ttc|otc|woff2?)$/i.test(f.name));
  if (!fonts.length) return toast("Nenhum arquivo de fonte (.ttf .otf .ttc .woff .woff2)");
  toast(`Importando ${fonts.length} arquivo(s)…`);
  const payload = await Promise.all(fonts.map(async f => ({ name: f.name, data: await readB64(f) })));
  await api("import_files", { files: payload });
  const names = new Set(fonts.map(f => f.name.toLowerCase()));
  S._afterScan = () => {
    const hits = S.fams.filter(f => f.faces.some(x => names.has(x.path.split(/[\\/]/).pop().toLowerCase())));
    if (toQueue) { hits.forEach(f => f.faces.forEach(x => { if (names.has(x.path.split(/[\\/]/).pop().toLowerCase())) enqueue(x.id, f.family, `${x.style} · ${x.format}`); })); }
    else if (hits[0]) { S.view = "root:" + S.dataDir + "\\Fonts"; renderSide(); renderList(); select(hits[0].family); }
    toast(`${hits.length} família(s) adicionada(s)`);
  };
  S._wasScanning = true; setTimeout(pollScan, 300);
}
let dragDepth = 0;
const isFileDrag = e => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
addEventListener("dragenter", e => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth++; if ($("#convertView").hidden) $("#dropOv").classList.add("show"); else $("#drop").classList.add("over"); });
addEventListener("dragleave", e => { if (!isFileDrag(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $("#dropOv").classList.remove("show"); $("#drop").classList.remove("over"); } });
addEventListener("dragover", e => { if (isFileDrag(e)) e.preventDefault(); });
addEventListener("drop", e => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth = 0; $("#dropOv").classList.remove("show"); $("#drop").classList.remove("over"); importFiles(e.dataTransfer.files, !$("#convertView").hidden); });
async function addFolder() { const p = await api("add_folder"); if (p) { toast("Pasta adicionada — lendo fontes…"); S._wasScanning = true; setTimeout(pollScan, 300); } else if (!S.native) toast("Seletor de pasta disponível no app"); }
$("#addFolder").onclick = addFolder;
$("#addFiles").onclick = async () => {
  if (!S.native) { const i = document.createElement("input"); i.type = "file"; i.multiple = true; i.accept = ".ttf,.otf,.ttc,.otc,.woff,.woff2"; i.onchange = () => importFiles(i.files, false); i.click(); return; }
  const n = await api("add_files"); if (n) { toast(`${n} arquivo(s) copiados para a biblioteca`); S._wasScanning = true; setTimeout(pollScan, 300); }
};

/* ------------------------------------------------------------------ controls */
function paint(r) { r.style.setProperty("--p", ((r.value - r.min) / (r.max - r.min) * 100) + "%"); }
$$('input[type=range]').forEach(paint);
let prefT; function savePrefSoon() { clearTimeout(prefT); prefT = setTimeout(() => api("pref", { sample: S.sample }).catch(() => {}), 800); }
$("#size").oninput = e => {
  S.size = +e.target.value; $("#pxLbl").textContent = S.size + "px"; paint(e.target);
  if (S.layout === "grid") return;
  if (S.mode === "sentence" || S.mode === "alpha") $$("#list .sample").forEach(s => s.style.fontSize = S.size + "px"); else renderList();
};
$("#resetBtn").onclick = () => { S.size = 42; $("#size").value = 42; paint($("#size")); $("#pxLbl").textContent = "42px"; S.sample = DEFAULT_SAMPLE; $("#sampleIn").value = S.sample; savePrefSoon(); renderList(); };
$("#sampleIn").oninput = e => { S.sample = e.target.value || " "; $$("#list .sample:not(.para), #list .style-line div").forEach(s => s.textContent = S.sample); savePrefSoon(); };
$$("[data-preset]").forEach(b => b.onclick = () => { S.sample = b.dataset.preset; $("#sampleIn").value = S.sample; savePrefSoon(); renderList(); });
$$("#layoutSeg button").forEach(b => b.onclick = () => { S.layout = b.dataset.layout; $$("#layoutSeg button").forEach(x => x.classList.toggle("on", x === b)); renderList(); });
$$("#modeSeg button").forEach(b => b.onclick = () => { S.mode = b.dataset.mode; $$("#modeSeg button").forEach(x => x.classList.toggle("on", x === b)); renderList(); });
$$("#filters .chipf").forEach(b => b.onclick = () => { S.filter = b.dataset.f; $$("#filters .chipf").forEach(x => x.classList.toggle("on", x === b)); listLimit = 150; renderList(); });
$("#alignBtn").onclick = () => { S.align = { left: "center", center: "right", right: "left" }[S.align]; renderList(); };
$("#invertBtn").onclick = e => { S.invert = !S.invert; e.currentTarget.classList.toggle("on", S.invert); renderList(); };
let qT; $("#q").oninput = e => { S.q = e.target.value; if ($("#libraryView").hidden) setView("library"); clearTimeout(qT); qT = setTimeout(() => { listLimit = 150; renderList(); }, 120); };
$("#inspBtn").onclick = () => { const c = $("#insp").classList.toggle("closed"); $("#inspBtn").classList.toggle("on", !c); };
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#q").focus(); $("#q").select(); }
  if (e.key === "Escape") { $("#ctx").hidden = true; closeAbout(); }
  if (e.target.matches("input,select,[contenteditable]")) return;
  if (!$("#libraryView").hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    const L = visible(); const i = L.findIndex(f => f.family === S.sel);
    const n = L[e.key === "ArrowDown" ? Math.min(L.length - 1, i + 1) : Math.max(0, i - 1)];
    if (n) { e.preventDefault(); select(n.family); $(".row.sel")?.scrollIntoView({ block: "nearest" }); }
  }
  if (!$("#glyphsView").hidden && S.gm.data && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const L = glyphFilter(); const i = L.findIndex(x => x.n === S.gm.sel);
    const n = L[e.key === "ArrowRight" ? Math.min(L.length - 1, i + 1) : Math.max(0, i - 1)];
    if (n) { selectGlyph(n.n); $(".cell.on")?.scrollIntoView({ block: "nearest" }); }
  }
});

/* theme */
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
const MOON = '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
function setTheme(t, save = true) { document.documentElement.dataset.theme = t; $("#themeIco").innerHTML = t === "dark" ? SUN : MOON; if (save) api("pref", { theme: t }).catch(() => {}); }
$("#themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

/* views */
function setView(v) {
  $$(".rail button[data-view]").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  $("#libraryView").hidden = v !== "library"; $("#glyphsView").hidden = v !== "glyphs"; $("#convertView").hidden = v !== "convert";
  $("#insp").style.display = v === "library" ? "" : "none";
  if (v === "glyphs" && !S.gm.fam && S.sel) openGlyphs(S.sel);
  if (v === "convert") renderAxes();
}
$$(".rail button[data-view]").forEach(b => b.onclick = () => setView(b.dataset.view));

/* toast */
let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2600); }

/* ------------------------------------------------------------------ about + glyph hack */
/* Each letter of the credits is "hacked": it keeps flickering through glyphs from many scripts,
   each drawn in a different typeface from the user's own library, before settling back. */
const HACK = [..."ÆßØÞðþŁłŒœƒ§¶†‡※⁂❦☙&@#%¤¥€£ΔΣΩλπψЖЯЮфџՃԱאבשعجھथकअ漢字永ᚠᚱᛟᛞ∂∑∫√∞≈≠◊⌘⌥⍟⎔⏣░▒▓█▚▞〄〠ヲ"];
let hackFonts = ["Georgia", "Consolas", "Times New Roman", "Segoe UI Symbol", "Impact", "Courier New"];
function pickFonts() {
  const fams = S.fams.filter(f => f.system).map(f => f.family);
  if (fams.length) hackFonts = fams.sort(() => Math.random() - .5).slice(0, 60);
}
function buildHack(el) {
  if (el._letters) return;
  const text = el.dataset.text;
  el.textContent = "";
  el._letters = [...text].map(ch => {
    const s = document.createElement("span");
    s.className = "hk"; s.textContent = ch;
    if (ch === " ") s.classList.add("sp");
    el.appendChild(s);
    return { s, ch, until: 0 };
  });
}
function hackLetters(el, from, to, dur, stagger = 0) {
  buildHack(el);
  const now = performance.now();
  el._letters.slice(from, to).forEach((L, i) => { if (L.ch !== " ") L.until = Math.max(L.until, now + dur + i * stagger + Math.random() * 120); });
}
let hackRAF, hackLast = 0;
function hackLoop(t) {
  hackRAF = requestAnimationFrame(hackLoop);
  if (t - hackLast < 55) return;
  hackLast = t;
  for (const el of $$(".glitch")) {
    if (!el._letters) continue;
    for (const L of el._letters) {
      if (L.until > t) {
        L.s.textContent = HACK[Math.random() * HACK.length | 0];
        L.s.style.fontFamily = `"${hackFonts[Math.random() * hackFonts.length | 0]}"`;
        L.s.classList.add("on");
      } else if (L.s.classList.contains("on")) {
        L.s.textContent = L.ch; L.s.style.fontFamily = ""; L.s.classList.remove("on");
      }
    }
  }
}
let glitchT;
function openAbout() {
  $("#about").hidden = false;
  pickFonts();
  $$(".glitch").forEach((g, i) => { buildHack(g); hackLetters(g, 0, g._letters.length, 650 + i * 200, 55); });
  cancelAnimationFrame(hackRAF); hackRAF = requestAnimationFrame(hackLoop);
  clearInterval(glitchT);
  glitchT = setInterval(() => {
    const gs = $$(".glitch"), g = gs[Math.random() * gs.length | 0], n = g._letters.length;
    const len = 1 + (Math.random() * 4 | 0), at = Math.random() * (n - len) | 0;
    hackLetters(g, at, at + len, 260 + Math.random() * 380, 40);
  }, 1100);
}
function closeAbout() { $("#about").hidden = true; clearInterval(glitchT); cancelAnimationFrame(hackRAF); }
$("#aboutBtn").onclick = openAbout; $("#brandBtn").onclick = openAbout;
$("#about").addEventListener("click", e => { if (e.target.id === "about" || e.target.closest("[data-close]")) closeAbout(); });
$$(".glitch").forEach(g => {
  g.addEventListener("mouseenter", () => hackLetters(g, 0, 99, 500, 35));
  g.addEventListener("mousemove", e => { const s = e.target.closest(".hk"); if (s && g._letters) { const i = g._letters.findIndex(L => L.s === s); hackLetters(g, Math.max(0, i - 1), i + 2, 280); } });
});
$$("[data-ext]").forEach(a => a.onclick = e => { e.preventDefault(); api("open_url", { url: a.dataset.ext === "license" ? REPO + "/blob/main/LICENSE" : REPO }).catch(() => window.open(REPO, "_blank")); });

boot().then(async () => { S.native = (await api("boot")).native; }).catch(e => { $("#list").innerHTML = `<div class="empty">Não foi possível conectar ao motor do IsoTYPE.<br><small>${esc(e.message)}</small></div>`; });
