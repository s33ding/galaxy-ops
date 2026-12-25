// Drive frontend: login, two storages (Downloads / SeaweedFS), browse, search, sort, preview,
// upload with progress, download, rename, delete. Location lives in the URL hash: #/<store>/<path>
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const { dataset, ...rest } = props;            // dataset is read-only: copy its keys instead
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...children.filter((c) => c != null));
  return n;
};

const state = {
  store: "local",
  path: "",
  items: [],
  stores: [],
  sort: JSON.parse(localStorage.getItem("drive.sort") || '{"key":"name","dir":1}'),
  filter: "",
  view: "list",        // "grid" (gallery) or "list"
  shown: [],           // items in the order they are displayed (used by the viewer)
  selecting: false,    // selection mode (delete several at once)
  selected: new Set(), // names selected in the current folder
};

// ---------------------------------------------------------------- formatting
const fmtSize = (n) => {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`;
};
const fmtDate = (s) => {   // "Hoje, 14:35" · "Ontem, 09:10" · "12 de dez." · "12 de dez. de 2025"
  if (!s) return "";
  const d = new Date(s * 1000), now = new Date();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return `Hoje, ${time}`;
  if (days === 1) return `Ontem, ${time}`;
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
};
const join = (a, b) => (a ? `${a}/${b}` : b);
const q = (params) => new URLSearchParams(params).toString();
const ext = (name) => (name.includes(".") ? name.split(".").pop().toLowerCase() : "");

const TYPES = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "avif", "heic"],
  video: ["mp4", "webm", "mkv", "mov", "m4v", "3gp"],
  audio: ["mp3", "ogg", "wav", "m4a", "flac", "opus", "aac"],
  pdf: ["pdf"],
  text: ["txt", "md", "log", "json", "yaml", "yml", "csv", "xml", "ini", "conf", "sh", "py", "js", "ts", "css",
         "html", "sql", "toml", "env", "go", "rs", "c", "h", "java", "svg"],
  archive: ["zip", "tar", "gz", "tgz", "xz", "7z", "rar", "bz2", "zst"],
  apk: ["apk", "xapk"],
  sheet: ["xls", "xlsx", "ods"],
  doc: ["doc", "docx", "odt", "rtf", "epub"],
  db: ["db", "sqlite", "sqlite3", "db3"],
};
const kind = (item) => {
  if (item.dir) return "dir";
  const e = ext(item.name);
  return Object.keys(TYPES).find((k) => TYPES[k].includes(e)) || "file";
};
const ICONS = { dir: "DIR", bucket: "S3", image: "IMG", video: "VID", audio: "AUD", pdf: "PDF", text: "TXT",
                archive: "ZIP", apk: "APK", sheet: "XLS", doc: "DOC", db: "SQL", file: "BIN" };
const iconFor = (item) =>
  item.dir && state.store === "seaweed" && (state.path === "buckets" || item.name === "buckets") ? ICONS.bucket : ICONS[kind(item)];
const previewable = (item) => ["image", "video", "audio", "pdf", "text"].includes(kind(item));
const isMedia = (item) => ["image", "video"].includes(kind(item));
const thumbUrl = (item) =>
  `/api/thumb?${q({ store: state.store, path: join(state.path, item.name), v: item.mtime })}`;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

// Gallery by default in folders that are mostly photos/videos; a manual choice is remembered per folder
const viewKey = () => `drive.view:${state.store}:${state.path}`;
const storeInfo = () => state.stores.find((s) => s.id === state.store) || {};
const folderMeta = new Map();   // sub-folder name -> {icon, hue, ...} from the SQLite folder registry (/api/folders)

// The icon at the start of a row / folder button: your chosen icon for folders, a preview for photos and videos,
// a coloured icon per file type for everything else. (window.DriveIcons comes from folders.js)
function leadIcon(item) {
  const D = window.DriveIcons;
  if (!D) return el("span", { className: `icon tag-${kind(item)}`, textContent: iconFor(item) });
  if (item.dir) {
    const meta = folderMeta.get(item.name);
    const t = D.tile(meta?.icon || "folder", meta?.hue || "orange");
    if (storeInfo().id !== "seaweed") {   // click the icon to change it (and the name)
      t.classList.add("editable");
      t.title = "Mudar ícone, cor e nome";
      t.onclick = (e) => {
        if (state.selecting) return;
        e.preventDefault();
        e.stopPropagation();
        D.edit({ store: state.store, path: join(state.path, item.name), name: item.name, icon: meta?.icon || "folder", hue: meta?.hue || "orange", hidden: !!meta?.hidden });
      };
    }
    return t;
  }
  if (isMedia(item) && storeInfo().id !== "seaweed") {
    const holder = el("span", { className: "fi thumb" });
    holder.append(el("img", { src: thumbUrl(item), alt: "", loading: "lazy", decoding: "async",
                              onerror: () => holder.replaceWith(D.fileTile(kind(item))) }));
    return holder;
  }
  return D.fileTile(kind(item));
}
addEventListener("drive:folders-changed", () => { if (!isHome()) load(); });
function pickView() {
  const saved = localStorage.getItem(viewKey());
  if (saved) return saved;
  if (storeInfo().view === "gallery") return "grid";   // gallery tabs always open as a gallery
  const files = state.items.filter((i) => !i.dir);
  const media = files.filter(isMedia).length;
  return media >= 4 && media / Math.max(files.length, 1) >= 0.6 ? "grid" : "list";
}
const fileUrl = (path, inline = false) =>
  `/api/download?${q({ store: state.store, path, ...(inline ? { inline: 1 } : {}) })}`;

// ---------------------------------------------------------------- api
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 401 && !url.endsWith("/login")) { show("login"); throw new Error("Sessão expirada, entre de novo"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(translate(data.error || res.statusText)), { data });
  return data;
}
const translate = (msg) => ({
  "wrong password": "Senha incorreta",
  "not found": "Não encontrado",
  "forbidden": "Sem permissão para isso",
  "a file or folder with that name already exists": "Já existe um item com esse nome",
  "storage unavailable, try again later": "Armazenamento indisponível agora, tente de novo",
  "folder is not empty (delete its files first)": "A pasta não está vazia (apague os arquivos dela primeiro)",
  "too many attempts, wait 5 minutes": "Muitas tentativas, espere 5 minutos",
  "not enough free space": "Sem espaço livre suficiente",
}[msg] || msg);

// ---------------------------------------------------------------- ui helpers
function toast(msg, type = "info") {
  const t = el("div", { className: `toast ${type}`, textContent: msg });
  $("toasts").append(t);
  setTimeout(() => t.classList.add("hide"), 3500);
  setTimeout(() => t.remove(), 4000);
}

function ask({ title, text = "", value = null, ok = "OK", danger = false }) {
  const d = $("dialog");
  $("dialog-title").textContent = title;
  $("dialog-text").textContent = text;
  $("dialog-text").hidden = !text;
  const input = $("dialog-input");
  input.hidden = value === null;
  input.required = value !== null;
  input.value = value ?? "";
  $("dialog-ok").textContent = ok;
  $("dialog-ok").classList.toggle("danger", danger);
  d.returnValue = "";
  // Enter in the box = OK. Without this the browser submits with the form's first button, which is "Cancelar"
  input.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    if (input.value.trim()) d.close("ok");
  };
  d.showModal();
  if (value !== null) {
    input.focus();
    const dot = input.value.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : input.value.length);   // select the name, not the extension
  }
  return new Promise((resolve) => {
    d.addEventListener("close", () => {
      if (d.returnValue !== "ok") return resolve(null);
      resolve(value === null ? true : input.value.trim() || null);
    }, { once: true });
  });
}

function show(view) {
  document.body.classList.toggle("logged-in", view === "app");   // bg.js stops the 3D background
  $("login").hidden = view !== "login";
  $("app").hidden = view !== "app";
  if (view === "login" && loginMode === "password") setTimeout(() => $("password").focus(), 0);
}

// ---------------------------------------------------------------- login
// The server says which form to show: password, or a drawn pattern (galaxy-ops-login, checked in AWS).
let loginMode = "password";
$("toggle-password").addEventListener("click", () => {
  const p = $("password");
  p.type = p.type === "password" ? "text" : "password";
  $("toggle-password").textContent = p.type === "password" ? "👁" : "🙈";
  p.focus();
});

let lockTimer = null;
function showLock(seconds) {
  clearInterval(lockTimer);
  const until = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const d = Math.floor(left / 86400), h = Math.floor(left % 86400 / 3600), m = Math.floor(left % 3600 / 60), sec = left % 60;
    const when = d ? `${d} d ${h} h` : h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m}:${String(sec).padStart(2, "0")}`;
    $("login-lock").hidden = left === 0;
    $("login-lock").innerHTML = `Muitas tentativas. Tente de novo em <b>${when}</b>. O próximo erro bloqueia por mais tempo (até 1 mês).`;
    $("login-btn").disabled = left > 0;
    $("password").disabled = left > 0;
    $("pattern-login").classList.toggle("locked", left > 0);
    if (!left) { clearInterval(lockTimer); if (loginMode === "password") $("password").focus(); }
  };
  tick();
  lockTimer = setInterval(tick, 1000);
}

async function sendLogin(body) {
  $("login-error").textContent = "";
  $("login-btn").disabled = true;
  $("login-btn").textContent = "Entrando…";
  const wrong = loginMode === "pattern" ? "Padrão incorreto" : "Senha incorreta";
  try {
    const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
                                            body: JSON.stringify(body), credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      $("password").value = "";
      showLock(data.retry_after || 30);
      throw new Error("");
    }
    if (!res.ok) {
      const left = data.remaining;
      throw new Error(left > 0 && left <= 3 ? `${wrong}. Mais ${left} tentativa${left > 1 ? "s" : ""} antes do bloqueio.` : wrong);
    }
    $("password").value = "";
    await start();
  } catch (err) {
    $("login-error").textContent = err.message;
    if (!err.message) return;
    $("login").classList.remove("shake");
    void $("login").offsetWidth;
    $("login").classList.add("shake");
  } finally {
    $("login-btn").textContent = "Entrar";
    if ($("login-lock").hidden) $("login-btn").disabled = false;
  }
}
$("login-form").addEventListener("submit", (e) => { e.preventDefault(); sendLogin({ password: $("password").value }); });

function patternPad(n, cv = $("pattern-pad"), onSubmit = (p) => sendLogin({ pattern: p }), errEl = $("login-error")) {
  const g = cv.getContext("2d");
  let path = [], drawing = false, cursor = null, timer = null;
  const IDLE_MS = 2000;   // send when the drawing has been still for 2 s (you may lift and continue meanwhile)
  const arm = () => { clearTimeout(timer); timer = setTimeout(submit, IDLE_MS); };
  const size = () => { const r = devicePixelRatio || 1, w = cv.clientWidth; cv.width = cv.height = Math.round(w * r); draw(); };
  const center = (p) => { const r = Math.floor((p - 1) / n), c = (p - 1) % n; return [(c + .5) / n, (r + .5) / n]; };
  const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ff7a1a";
  function draw() {
    const W = cv.width; g.clearRect(0, 0, W, W);
    g.lineCap = g.lineJoin = "round"; g.strokeStyle = accent(); g.lineWidth = W * .022;
    if (path.length) {
      g.beginPath(); path.forEach((p, i) => { const [x, y] = center(p); i ? g.lineTo(x * W, y * W) : g.moveTo(x * W, y * W); });
      if (drawing && cursor) g.lineTo(cursor[0] * W, cursor[1] * W);
      g.stroke();
    }
    for (let p = 1; p <= n * n; p++) {
      const [x, y] = center(p), on = path.includes(p);
      g.beginPath(); g.arc(x * W, y * W, W * (on ? .045 : .028), 0, 7);
      g.fillStyle = on ? accent() : "rgba(205,220,210,.45)"; g.fill();
    }
  }
  const at = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  function touch(e) {
    cursor = at(e);
    for (let p = 1; p <= n * n; p++) {
      const [x, y] = center(p);
      if (Math.hypot(cursor[0] - x, cursor[1] - y) <= .35 / n && path.at(-1) !== p) { path.push(p); break; }
    }
    if (path.length) arm();
    draw();
  }
  cv.addEventListener("pointerdown", (e) => {
    cv.setPointerCapture(e.pointerId);
    if (!timer) path = [];   // a new drawing; while the 2 s timer runs, a new stroke continues the same one
    drawing = true; errEl.textContent = ""; touch(e);
  });
  cv.addEventListener("pointermove", (e) => { if (drawing) touch(e); });
  async function submit() {
    clearTimeout(timer); timer = null;
    drawing = false; draw();
    const p = path;
    if (p.length >= 4) await onSubmit(p);
    else if (p.length) errEl.textContent = "Ligue pelo menos 4 pontos";
    path = []; draw();
  }
  const end = () => { if (!drawing) return; drawing = false; draw(); if (path.length) arm(); };
  cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
  addEventListener("resize", size); size();
}

fetch("/api/login/mode").then((r) => (r.ok ? r.json() : null)).then((m) => {
  if (!m || m.mode !== "pattern") return;
  loginMode = "pattern";
  $("login-form").hidden = true;
  $("pattern-login").hidden = false;
  patternPad(m.grid || 3);
}).catch(() => {});

$("logout").addEventListener("click", async () => {
  await api("POST", "/api/logout").catch(() => {});
  show("login");
});

// ---------------------------------------------------------------- navigation (URL hash)
const isHome = () => !location.hash || location.hash === "#" || location.hash === "#/";
function readHash() {
  const [, store = "local", ...rest] = decodeURIComponent(location.hash.slice(1)).split("/");
  return { store: state.stores.some((s) => s.id === store) ? store : "local", path: rest.filter(Boolean).join("/") };
}
function go(store, path) {
  const target = `#/${store}/${path.split("/").map(encodeURIComponent).join("/")}`;
  if (location.hash !== target) location.hash = target;   // hashchange -> load()
  else load();
}
addEventListener("hashchange", () => { if (!$("app").hidden) load(); });

function renderStores() {
  $("stores").hidden = state.stores.length < 2;   // no tabs when only Downloads is available
  $("stores").replaceChildren(...state.stores.map((s) =>
    el("button", {
      className: `tab${!isHome() && s.id === state.store ? " active" : ""}`,
      textContent: s.label,
      onclick: () => go(s.id, ""),
    })));
}

function renderCrumbs() {
  const nav = $("crumbs");
  // The served folder (Downloads) is not shown: the top level is called "Arquivos" and inside a folder the path
  // starts at that folder (⬆ / Backspace still go up to the top level).
  const root = state.store === "local" ? "Arquivos" : state.stores.find((s) => s.id === state.store)?.label || "";
  const parts = state.path ? state.path.split("/") : [];
  const crumb = (label, target, last) =>
    last ? el("span", { className: "crumb current", textContent: label })
         : el("a", { className: "crumb", textContent: label, href: "#", onclick: (e) => { e.preventDefault(); go(state.store, target); } });
  if (!parts.length) nav.replaceChildren(crumb(root, "", true));
  else nav.replaceChildren(...parts.flatMap((p, i) => [i ? el("span", { className: "sep", textContent: "›" }) : null,
                                                        crumb(p, parts.slice(0, i + 1).join("/"), i === parts.length - 1)]).filter(Boolean));
  $("up").disabled = parts.length === 0;
  $("drop-target").textContent = parts.length ? parts[parts.length - 1] : root;
}

function setState(kindOf, text, retry) {
  const s = $("state");
  s.hidden = !kindOf;
  $("table").classList.toggle("dim", kindOf === "loading");
  if (!kindOf) return;
  s.className = `state ${kindOf}`;
  s.replaceChildren(...[kindOf === "empty" ? el("img", { src: "assets/mascot.webp", alt: "", width: 72, height: 72, className: "state-mascot" }) : null,
                    el("div", { textContent: text }),
                    retry ? el("button", { className: "secondary", textContent: "Tentar de novo", onclick: retry }) : null].filter(Boolean));
}

// ---------------------------------------------------------------- listing
const inMedia = () => /^#\/(cinema|music|sqlite|books|ai)/.test(location.hash);
async function load() {
  const home = isHome();
  $("home").hidden = !home;
  document.body.classList.toggle("home-mode", home);
  document.querySelectorAll("#sections .tab").forEach((t) => { if (t.dataset.sec === "home") t.classList.toggle("active", home); });
  if (home) {
    $("files-view").hidden = true;
    document.body.classList.remove("elegant");
    renderStores();
    return renderHome();
  }
  if (inMedia()) return;   // Cinema / Music / SQLite pages are drawn by media.js
  $("files-view").hidden = false;
  const prev = `${state.store}/${state.path}`;
  ({ store: state.store, path: state.path } = readHash());
  if (`${state.store}/${state.path}` !== prev && state.selecting) { state.selecting = false; state.selected.clear(); document.body.classList.remove("selecting"); $("selbar").hidden = true; $("select-toggle").textContent = "Selecionar"; }
  document.body.classList.toggle("elegant", storeInfo().view === "gallery");
  renderStores();
  renderCrumbs();
  setState("loading", "Carregando…");
  try {
    const [data, meta] = await Promise.all([
      api("GET", `/api/files?${q({ store: state.store, path: state.path })}`),
      storeInfo().id === "seaweed" ? null : api("GET", `/api/folders?${q({ store: state.store, path: state.path })}`).catch(() => null),   // icons chosen for the sub-folders
    ]);
    folderMeta.clear();
    (meta?.folders || []).forEach((f) => folderMeta.set(f.name, f));
    state.items = data.items;
    state.view = pickView();
    renderDisk(data.disk);
    setState(null);
    render();
  } catch (err) {
    state.items = [];
    render();
    setState("error", err.message, load);
  }
}

function renderDisk(disk) {
  $("disk").hidden = !disk;
  if (!disk) return;
  const used = disk.total - disk.free;
  $("disk-used").style.width = `${(used / disk.total) * 100}%`;
  $("disk-used").classList.toggle("warn", disk.free / disk.total < 0.1);
  $("disk-text").textContent = `${fmtSize(disk.free)} livres de ${fmtSize(disk.total)}`;
}

function visibleItems() {
  const f = state.filter.toLowerCase();
  const { key, dir } = state.sort;
  return state.items
    .filter((i) => !f || i.name.toLowerCase().includes(f))
    .sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;                       // folders first
      const va = key === "name" ? a.name.toLowerCase() : a[key];
      const vb = key === "name" ? b.name.toLowerCase() : b[key];
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir;
    });
}

function render() {
  const items = visibleItems();
  document.querySelectorAll("th.sortable").forEach((th) => {
    const active = th.dataset.sort === state.sort.key;
    th.classList.toggle("active", active);
    th.querySelector(".arrow").textContent = active ? (state.sort.dir === 1 ? "▲" : "▼") : "";
    th.setAttribute("aria-sort", active ? (state.sort.dir === 1 ? "ascending" : "descending") : "none");
  });

  const files = items.filter((i) => !i.dir);
  const total = files.reduce((s, i) => s + i.size, 0);
  $("status-store").textContent = `/${state.path}`;
  $("status-count").textContent = `${state.items.length} obj`;
  $("count").textContent = state.items.length
    ? `${items.length}${state.filter ? ` de ${state.items.length}` : ""} itens${files.length ? ` · ${fmtSize(total)}` : ""}`
    : "";

  const grid = state.view === "grid";
  $("table").hidden = grid;
  $("gallery").hidden = !grid;
  $("view-toggle").textContent = grid ? "☰" : "▦";
  $("view-toggle").title = grid ? "Ver como lista (G)" : "Ver como galeria (G)";
  if (grid) renderGallery(items);
  else {
    state.shown = items;
    $("files").replaceChildren(...items.map(row));
  }
  if (!$("state").hidden && $("state").classList.contains("error")) return;
  if (!state.items.length) setState("empty", storeInfo().view === "gallery"
    ? "Nada por aqui ainda. Arraste fotos e vídeos para cá ou toque em Enviar."
    : "Esta pasta está vazia. Arraste arquivos para cá ou toque em Enviar.");
  else if (!items.length) setState("empty", `Não encontrei nada com “${state.filter}” nesta pasta.`);
  else setState(null);
}

function row(item) {
  const full = join(state.path, item.name);
  const open = (e) => {
    e?.preventDefault();
    if (state.selecting) return toggleSelected(item);
    if (item.dir) go(state.store, full);
    else if (kind(item) === "db") openDb(item);
    else if (previewable(item)) preview(item);
    else location.href = fileUrl(full);
  };
  const name = el("a", { className: "name", href: item.dir ? "#" : fileUrl(full), onclick: open, title: item.name },
                  leadIcon(item),
                  el("span", { className: "text" },
                     el("span", { className: "label", textContent: item.name }),
                     el("span", { className: "meta", textContent: item.dir ? fmtDate(item.mtime) : `${fmtSize(item.size)} · ${fmtDate(item.mtime)}` })));
  const btn = (icon, title, fn, cls = "") =>
    el("button", { className: `icon-btn ${cls}`, textContent: icon, title, "aria-label": title, onclick: (e) => { e.stopPropagation(); fn(); } });
  const actions = el("div", { className: "row-actions" },
    item.dir ? null : btn("⤴", "Compartilhar por QR code", () => shareItem(item)),
    item.dir ? null : el("a", { className: "icon-btn", textContent: "▼", title: "Baixar", href: fileUrl(full), download: item.name }),
    state.store === "local" ? (item.name.endsWith(".gpg")
      ? btn("🔓", "Abrir do cofre", () => lockerItem(item, "unlock"))
      : btn("🔒", "Trancar no cofre", () => lockerItem(item, "lock"))) : null,
    btn("✎", "Renomear", () => rename(item)),
    btn("✕", "Apagar", () => remove(item), "danger"));

  const tr = el("tr", { className: (item.dir ? "dir" : "") + (state.selected.has(item.name) ? " selected" : ""), ondblclick: open, dataset: { name: item.name } },
    el("td", { className: "col-name" }, name),
    el("td", { className: "num muted", textContent: item.dir ? "—" : fmtSize(item.size) }),
    el("td", { className: "num muted col-date", textContent: fmtDate(item.mtime), title: item.mtime ? new Date(item.mtime * 1000).toLocaleString("pt-BR") : "" }),
    el("td", { className: "col-actions" }, actions));
  longPress(tr, item);
  return tr;
}

// ---------------------------------------------------------------- gallery
function renderGallery(items) {
  const dirs = items.filter((i) => i.dir);
  const files = items.filter((i) => !i.dir).sort((a, b) => b.mtime - a.mtime);   // newest first
  state.shown = files;
  const out = [];
  if (dirs.length) {
    out.push(el("div", { className: "folder-chips" }, ...dirs.map((d) =>
      el("button", { className: "chip" + (state.selected.has(d.name) ? " selected" : ""), dataset: { name: d.name },
                     onclick: () => (state.selecting ? toggleSelected(d) : go(state.store, join(state.path, d.name))) },
         leadIcon(d), el("span", { textContent: d.name }),
         el("span", { className: "chip-rename", textContent: "✎", title: "Renomear", role: "button", tabIndex: 0,
                      onclick: (e) => { e.stopPropagation(); e.preventDefault(); rename(d); },
                      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); rename(d); } } })))));
  }
  let month = null, grid = null;
  for (const item of files) {
    const d = new Date(item.mtime * 1000);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key !== month) {
      month = key;
      const count = files.filter((f) => { const x = new Date(f.mtime * 1000); return `${x.getFullYear()}-${x.getMonth()}` === key; }).length;
      out.push(el("h3", { className: "month" }, `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, el("span", { className: "muted", textContent: ` · ${count}` })));
      grid = el("div", { className: "tiles" });
      out.push(grid);
    }
    grid.append(tile(item));
  }
  $("gallery").replaceChildren(...out);
}

function tile(item) {
  const k = kind(item);
  const t = el("button", { className: `tile tile-${k}${state.selected.has(item.name) ? " selected" : ""}`, title: `${item.name} · ${fmtSize(item.size)}`, dataset: { name: item.name } });
  t.onclick = (e) => {
    if (state.selecting) { e.preventDefault(); return toggleSelected(item); }
    kind(item) === "db" ? openDb(item) : previewable(item) ? preview(item) : (location.href = fileUrl(join(state.path, item.name)));
  };
  longPress(t, item);
  if (isMedia(item) && storeInfo().id !== "seaweed") {
    const img = el("img", { src: thumbUrl(item), alt: item.name, loading: "lazy", decoding: "async" });
    img.onerror = () => img.replaceWith(el("span", { className: "tile-tag", textContent: iconFor(item) }));
    t.append(img);
  } else {
    t.append(el("span", { className: "tile-tag", textContent: iconFor(item) }),
             el("span", { className: "tile-name", textContent: item.name }));
  }
  if (k === "video") t.append(el("span", { className: "play", textContent: "▶" }));
  t.append(el("span", { className: "check", textContent: "✓" }));
  t.append(el("span", { className: "tile-rename", textContent: "✎", title: "Renomear", role: "button", tabIndex: 0,
                        onclick: (e) => { e.stopPropagation(); e.preventDefault(); rename(item); } }));
  return t;
}

$("view-toggle").addEventListener("click", () => {
  state.view = state.view === "grid" ? "list" : "grid";
  localStorage.setItem(viewKey(), state.view);
  render();
});

document.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
  const key = th.dataset.sort;
  state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : key === "name" ? 1 : -1 };
  localStorage.setItem("drive.sort", JSON.stringify(state.sort));
  render();
}));
$("search").addEventListener("input", (e) => { state.filter = e.target.value.trim(); render(); });
$("up").addEventListener("click", () => go(state.store, state.path.split("/").slice(0, -1).join("/")));

// ---------------------------------------------------------------- actions
$("mkdir").addEventListener("click", async () => {
  const name = await ask({ title: "Nova pasta", value: "", ok: "Criar" });
  if (!name) return;
  try {
    await api("POST", `/api/mkdir?${q({ store: state.store, path: state.path, name })}`);
    toast(`Pasta “${name}” criada`, "ok");
    load();
  } catch (err) { toast(err.message, "error"); }
});

// Cofre: lock a file/folder into .gpg, or open it, after drawing the galaxy-ops-gpg pattern (checked by the Lambda).
// path = store-relative path (default: the item in the folder being shown); after() runs when it worked.
function lockerItem(item, op, path = join(state.path, item.name), after = load) {
  const L = op === "lock"
    ? { icon: "🔒", verb: "Trancar", doing: "Trancando", done: "Trancado", none: "nada foi trancado",
        what: item.dir ? "pasta" : "arquivo",
        info: `${item.dir ? "A pasta vira" : "O arquivo vira"} um .gpg (AES-256). O original só é apagado depois de conferido.` }
    : { icon: "🔓", verb: "Abrir", doing: "Abrindo", done: "Aberto", none: "nada foi aberto", what: "cofre",
        info: "Volta ao original. O .gpg é apagado depois que tudo foi extraído." };
  const dlg = el("dialog", { className: `modal locker locker-${op}` });
  const err = el("p", { className: "locker-msg", role: "status" });
  const say = (t, kind = "") => { err.textContent = t; err.className = `locker-msg ${kind}`; };
  const cv = el("canvas", { className: "locker-pad", "aria-label": `Desenhe o padrão do cofre para ${L.verb.toLowerCase()}` });
  dlg.append(
    el("div", { className: "locker-head" }, el("span", { className: "locker-badge", textContent: L.icon }),
      el("div", {}, el("h2", { textContent: `${L.verb} ${L.what}` }), el("p", { className: "locker-item", textContent: item.name }))),
    el("p", { className: "muted small", textContent: L.info }),
    cv,
    el("p", { className: "muted small locker-hint", textContent: `Desenhe o padrão do cofre para ${L.verb.toUpperCase()} · envia 2 s depois de parar` }),
    err,
    el("div", { className: "dialog-actions" }, el("button", { className: "secondary", textContent: "Cancelar", onclick: () => dlg.close() })));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  let busy = false;
  patternPad(3, cv, async (pattern) => {
    if (busy) return;
    busy = true; say(`${L.icon} Conferindo o padrão…`, "busy");
    try {
      const r = await fetch(`/api/locker?${q({ store: "local", path, op })}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pattern }), credentials: "same-origin" });
      const data = await r.json().catch(() => ({}));
      if (r.status === 429) throw new Error(`Cofre bloqueado por ${fmtWait(data.retry_after)} (muitos erros): ${L.none}.`);
      if (r.status === 401 && data.error === "wrong pattern")
        throw new Error(`Padrão incorreto: ${L.none}.` + (data.remaining > 0 ? ` Mais ${data.remaining} tentativa${data.remaining > 1 ? "s" : ""} antes do bloqueio.` : ""));
      if (!r.ok) throw new Error(`${translate(data.error || r.statusText)}: ${L.none}.`);
      const mb = Math.max(1, Math.round((data.size || 0) / 2 ** 20));
      let st = data;
      while (st.state === "running") {   // big folders take minutes: the job runs on the phone, we only watch
        say(`${L.icon} ${L.doing} ${mb} MB… ${Math.round(Date.now() / 1000 - st.started)} s`, "busy");
        await new Promise((ok) => setTimeout(ok, 2000));
        st = await api("GET", "/api/locker");
      }
      if (st.state === "error") throw new Error(`${translate(st.error)}: ${L.none}.`);
      dlg.close();
      toast(`${L.icon} ${L.done}: ${st.result}`, "ok");
      after();
    } catch (e) { say(e.message, "error"); }
    finally { busy = false; }
  }, err);
}
const fmtWait = (s) => { s = Number(s) || 0; return s >= 86400 ? `${Math.round(s / 86400)} d` : s >= 3600 ? `${Math.round(s / 3600)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`; };
window.DriveLocker = (path, name, dir, op, after) => lockerItem({ name, dir }, op, path, after);   // home screen (folders.js)

async function rename(item) {
  let value = item.name;
  for (;;) {   // ask again (with what was typed) until it works or the user cancels
    const name = await ask({ title: item.dir ? "Renomear pasta" : "Renomear arquivo", value, ok: "Renomear" });
    if (!name || name === item.name) return;
    try {
      await api("POST", `/api/rename?${q({ store: state.store, path: join(state.path, item.name), name })}`);
      toast("Renomeado", "ok");
      load();
      return;
    } catch (err) {
      toast(err.message, "error");
      value = name;
    }
  }
}

async function deleteItems(items) {
  if (!items.length) return false;
  const one = items.length === 1 ? items[0] : null;
  const dirs = items.filter((i) => i.dir).length;
  const ok = await ask({
    title: one ? `Apagar “${one.name}”?` : `Apagar ${items.length} itens?`,
    text: (dirs && storeInfo().id !== "seaweed" ? "Pastas só são apagadas se estiverem vazias. " : "") + "Não dá para desfazer.",
    ok: "Apagar", danger: true,
  });
  if (!ok) return false;
  let done = 0;
  const failed = [];
  for (const it of items) {
    try { await api("DELETE", `/api/files?${q({ store: state.store, path: join(state.path, it.name) })}`); done++; }
    catch (err) { failed.push(`${it.name}: ${err.message}`); }
  }
  toast(failed.length ? `${done} apagado(s), ${failed.length} com erro: ${failed[0]}` : one ? `“${one.name}” apagado` : `${done} itens apagados`,
        failed.length ? "error" : "ok");
  exitSelect();
  await load();
  return done > 0;
}

// ---------- selection mode ----------
function setSelecting(on) {
  state.selecting = on;
  if (!on) state.selected.clear();
  document.body.classList.toggle("selecting", on);
  $("selbar").hidden = !on;
  $("select-toggle").textContent = on ? "Concluído" : "Selecionar";
  updateSelbar();
  render();
}
const exitSelect = () => { if (state.selecting) setSelecting(false); };
function toggleSelected(item) {
  state.selected.has(item.name) ? state.selected.delete(item.name) : state.selected.add(item.name);
  updateSelbar();
  document.querySelectorAll(`[data-name="${CSS.escape(item.name)}"]`).forEach((n) => n.classList.toggle("selected", state.selected.has(item.name)));
}
function updateSelbar() {
  const n = state.selected.size;
  $("sel-count").textContent = n === 1 ? "1 selecionado" : `${n} selecionados`;
  $("sel-delete").disabled = n === 0;
  $("sel-rename").hidden = n !== 1;
}
$("sel-rename").onclick = () => {
  const item = state.items.find((i) => state.selected.has(i.name));
  if (!item) return;
  setSelecting(false);
  rename(item);
};
$("select-toggle").onclick = () => setSelecting(!state.selecting);
$("sel-cancel").onclick = () => setSelecting(false);
$("sel-all").onclick = () => { state.shown.concat(state.items.filter((i) => i.dir)).forEach((i) => state.selected.add(i.name)); updateSelbar(); render(); };
$("sel-delete").onclick = () => deleteItems(state.items.filter((i) => state.selected.has(i.name)));
// long press (phones) starts selection mode on that item
function longPress(node, item) {
  let t = null;
  node.addEventListener("touchstart", () => { t = setTimeout(() => { t = "fired"; if (!state.selecting) setSelecting(true); toggleSelected(item); navigator.vibrate?.(15); }, 450); }, { passive: true });
  const cancel = () => { if (t && t !== "fired") clearTimeout(t); };
  node.addEventListener("touchend", (e) => { if (t === "fired") e.preventDefault(); cancel(); t = null; });
  node.addEventListener("touchmove", cancel, { passive: true });
}

async function remove(item) {
  return deleteItems([item]);
}

// ---------------------------------------------------------------- upload
function upload(file) {
  const store = state.store, path = state.path;
  const bar = el("progress", { max: 100, value: 0 });
  const info = el("span", { className: "muted", textContent: "0%" });
  const cancel = el("button", { className: "icon-btn", textContent: "✕", title: "Cancelar" });
  const li = el("li", {}, el("span", { className: "label", textContent: file.name, title: file.name }), bar, info, cancel);
  $("uploads").append(li);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const t0 = performance.now();
    xhr.open("PUT", `/api/upload?${q({ store, path, name: file.name })}`);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      bar.value = (e.loaded / e.total) * 100;
      const speed = e.loaded / ((performance.now() - t0) / 1000);
      info.textContent = `${Math.round(bar.value)}% · ${fmtSize(speed)}/s`;
    };
    const done = (ok, msg) => {
      li.classList.add(ok ? "ok" : "fail");
      info.textContent = msg;
      cancel.remove();
      setTimeout(() => li.remove(), ok ? 2500 : 6000);
      resolve(ok);
    };
    xhr.onload = () => {
      if (xhr.status === 401) { show("login"); return done(false, "sessão expirada"); }
      let err = "";
      try { err = JSON.parse(xhr.responseText).error || ""; } catch {}
      xhr.status < 300 ? done(true, "✓ enviado") : done(false, translate(err) || `erro ${xhr.status}`);
    };
    xhr.onerror = () => done(false, "falha de rede");
    xhr.onabort = () => done(false, "cancelado");
    cancel.onclick = () => xhr.abort();
    xhr.send(file);
  });
}

async function uploadAll(files) {
  if (!files.length) return;
  if (isHome()) { state.store = "local"; state.path = ""; }
  let ok = 0;
  for (const f of files) ok += (await upload(f)) ? 1 : 0;
  toast(`${ok} de ${files.length} arquivo(s) enviados`, ok === files.length ? "ok" : "error");
  load();
}

for (const id of ["file-input", "file-input-fab"])
  $(id).addEventListener("change", (e) => { uploadAll([...e.target.files]); e.target.value = ""; });

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (!hasFiles(e) || $("app").hidden) return; e.preventDefault(); dragDepth++; $("drop").hidden = false; });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("drop").hidden = true; } });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("drop").hidden = true;
  if (!$("app").hidden) uploadAll([...e.dataTransfer.files]);
});
addEventListener("paste", (e) => {   // paste a screenshot / copied file to upload it
  if ($("app").hidden || e.target.closest("input")) return;
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) uploadAll(files);
});

// ---------------------------------------------------------------- preview
let previewList = [], previewIndex = 0, previewDir = 0;   // previewDir: -1/1 = came from the previous/next file (slide), 0 = opened
// Single tap after 250 ms (unless a second tap comes), double tap = toggle fullscreen
function onTaps(node, single) {
  let t = null;
  node.onclick = () => {
    if (t) { clearTimeout(t); t = null; return toggleFull(); }
    t = setTimeout(() => { t = null; single(); }, 250);
  };
}
// Entry animation for the new photo/video: slide in from the side we came from, or grow in when the viewer opens
function animateIn(node) {
  if (node.tagName === "IMG" && !node.complete) { node.style.opacity = "0"; node.addEventListener("load", () => { node.style.opacity = ""; animateIn(node); }, { once: true }); return node; }
  node.classList.add(previewDir > 0 ? "in-next" : previewDir < 0 ? "in-prev" : "in-open");
  node.addEventListener("animationend", () => node.classList.remove("in-next", "in-prev", "in-open"), { once: true });
  return node;
}

function preview(item) {
  previewList = state.shown.filter(previewable);
  previewIndex = Math.max(0, previewList.findIndex((i) => i.name === item.name));
  previewDir = 0;
  renderPreview();
  if (!$("preview").open) $("preview").showModal();
  if (isMedia(item) && !document.fullscreenElement) toggleFull();   // photos and videos open in fullscreen (needs this click)
}
// Fullscreen is the preview stage (body + side arrows), not the video, so swiping to the next file stays in fullscreen
const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : $("preview-stage").requestFullscreen?.())?.catch?.(() => {});

async function renderPreview() {
  const item = previewList[previewIndex];
  if (!item) return;
  const full = join(state.path, item.name);
  const body = $("preview-body");
  $("preview-name").textContent = item.name;
  $("preview-meta").textContent = ` ${previewIndex + 1} / ${previewList.length} · ${fmtDate(item.mtime)} · ${fmtSize(item.size)}`;
  for (const n of [previewList[previewIndex + 1], previewList[previewIndex - 1]]) {   // preload neighbours
    if (n && kind(n) === "image") new Image().src = fileUrl(join(state.path, n.name), true);
  }
  $("preview-download").href = fileUrl(full);
  $("preview-download").download = item.name;
  $("preview-prev").disabled = previewIndex === 0;
  $("preview-next").disabled = previewIndex >= previewList.length - 1;
  $("preview-crop").hidden = kind(item) !== "image";
  $("preview-wall").hidden = kind(item) !== "image" || state.store !== "local" || !/\.(jpe?g|png|webp)$/i.test(item.name);
  $("preview-side-prev").disabled = $("preview-prev").disabled;
  $("preview-side-next").disabled = $("preview-next").disabled;
  body.querySelectorAll("video, audio").forEach((m) => m.pause());

  const src = `${fileUrl(full, true)}&v=${item.mtime}`;   // new URL when the file changes (e.g. after a crop)
  const k = kind(item);
  if (k === "image") {   // tap/click to zoom to full size, again to fit
    const img = el("img", { src, alt: item.name, decoding: "async" });
    onTaps(img, () => img.classList.toggle("zoomed"));   // tap = zoom, double tap = fullscreen
    body.replaceChildren(animateIn(img));
  }
  else if (k === "video") body.replaceChildren(animateIn(videoPlayer(src, storeInfo().id !== "seaweed" ? thumbUrl(item) : "")));
  else if (k === "audio") body.replaceChildren(el("div", { className: "audio" }, el("div", { className: "big-icon", textContent: "Áudio" }),
                                                  el("audio", { src, controls: true, autoplay: true })));
  else if (k === "pdf") body.replaceChildren(el("div", { className: "pdf" }, el("div", { className: "big-icon", textContent: "PDF" }),
                                                el("a", { className: "button", href: src, target: "_blank", rel: "noopener", textContent: "Abrir PDF em nova aba" })));
  else if (k === "text") {
    body.replaceChildren(el("pre", { className: "muted", textContent: "Carregando…" }));
    const limit = 512 * 1024;
    try {
      const res = await fetch(src, { headers: { Range: `bytes=0-${limit - 1}` } });
      if (!res.ok) throw new Error(res.status === 401 ? "Sessão expirada" : `erro ${res.status}`);
      let text = await res.text();
      if (item.size > limit) text += `\n\n… (mostrando os primeiros ${fmtSize(limit)} de ${fmtSize(item.size)})`;
      body.replaceChildren(el("pre", { textContent: text }));
    } catch (err) {
      body.replaceChildren(el("pre", { className: "error", textContent: err.message }));
    }
  }
}

// Gallery video: tap/click the picture to play or pause, double tap/click to leave (or enter) fullscreen. A thin bar (time, seek, fullscreen) shows on tap or
// mouse move and hides after 2.5 s while playing; it stays while paused. No native controls.
const clock = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? h + ":" + String(m).padStart(2, "0") : m}:${String(s % 60).padStart(2, "0")}`; };
function videoPlayer(src, poster) {
  const v = el("video", { src, poster, autoplay: true, playsInline: true, preload: "metadata" });
  const flash = el("span", { className: "vp-flash" });
  const seek = el("input", { type: "range", className: "vp-seek", min: 0, max: 1000, value: 0, ariaLabel: "Posição" });
  const time = el("span", { className: "vp-time", textContent: "0:00 / 0:00" });
  const full = el("button", { className: "vp-btn", textContent: "⛶", title: "Tela cheia", ariaLabel: "Tela cheia" });
  const bar = el("div", { className: "vp-bar" }, time, seek, full);
  const box = el("div", { className: "vp" }, v, flash, bar);
  let hideT = null, seeking = false;
  const show = () => {
    box.classList.add("vp-ui");
    clearTimeout(hideT);
    if (!v.paused) hideT = setTimeout(() => box.classList.remove("vp-ui"), 2500);
  };
  const toggle = () => {
    v.paused ? v.play().catch(() => {}) : v.pause();
    flash.textContent = v.paused ? "❚❚" : "▶";
    flash.classList.remove("on"); void flash.offsetWidth; flash.classList.add("on");   // restart the fade
  };
  onTaps(v, () => { toggle(); show(); });
  box.onmousemove = show;
  v.onplay = show;
  v.onpause = show;
  v.ontimeupdate = v.onloadedmetadata = () => {
    if (!seeking && v.duration) seek.value = Math.round((v.currentTime / v.duration) * 1000);
    time.textContent = `${clock(v.currentTime)} / ${clock(v.duration)}`;
  };
  seek.oninput = () => { seeking = true; if (v.duration) v.currentTime = (seek.value / 1000) * v.duration; show(); };
  seek.onchange = () => { seeking = false; };
  full.onclick = toggleFull;
  bar.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });   // dragging the bar is not a swipe
  bar.addEventListener("touchend", (e) => e.stopPropagation(), { passive: true });
  return box;
}

function closePreview() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $("preview-body").querySelectorAll("video, audio").forEach((m) => m.pause());
  $("preview-body").replaceChildren();
  if ($("preview").open) $("preview").close();
}
async function deleteCurrent() {
  const item = previewList[previewIndex];
  if (!item) return;
  const ok = await ask({ title: `Apagar “${item.name}”?`, text: "Não dá para desfazer.", ok: "Apagar", danger: true });
  if (!ok) return;
  try {
    await api("DELETE", `/api/files?${q({ store: state.store, path: join(state.path, item.name) })}`);
    toast(`“${item.name}” apagado`, "ok");
    previewList.splice(previewIndex, 1);
    state.items = state.items.filter((i) => i.name !== item.name);
    render();
    if (!previewList.length) return closePreview();
    previewIndex = Math.min(previewIndex, previewList.length - 1);   // show the next one
    renderPreview();
  } catch (err) { toast(err.message, "error"); }
}
async function renameCurrent() {
  const item = previewList[previewIndex];
  if (!item) return;
  const name = await ask({ title: "Renomear", value: item.name, ok: "Renomear" });
  if (!name || name === item.name) return;
  try {
    const r = await api("POST", `/api/rename?${q({ store: state.store, path: join(state.path, item.name), name })}`);
    toast("Renomeado", "ok");
    item.name = r.name;        // same object as in state.items
    render();
    renderPreview();
  } catch (err) { toast(err.message, "error"); }
}
$("preview-rename").onclick = renameCurrent;
$("preview-wall").onclick = () => { const it = previewList[previewIndex]; if (it) setWallpaper(join(state.path, it.name)).catch((e) => toast(e.message, "error")); };
$("preview-crop").onclick = () => { const it = previewList[previewIndex]; if (it && kind(it) === "image") openCrop(it, join(state.path, it.name)); };
$("preview-delete").onclick = deleteCurrent;
const step = (d) => { const n = previewIndex + d; if (n >= 0 && n < previewList.length) { previewIndex = n; previewDir = d; renderPreview(); } };
$("preview-prev").onclick = () => step(-1);
$("preview-next").onclick = () => step(1);
$("preview-side-prev").onclick = () => step(-1);   // big side arrows (mouse); hidden on touch screens, which swipe
$("preview-side-next").onclick = () => step(1);
$("preview-close").onclick = closePreview;
$("preview").addEventListener("close", closePreview);
$("preview").addEventListener("click", (e) => { if (e.target === $("preview")) closePreview(); });   // click outside
let touchX = null, touchY = null;
$("preview-body").addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
$("preview-body").addEventListener("touchend", (e) => {   // swipe left/right = next/previous
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
}, { passive: true });

// ---------------------------------------------------------------- home screen: big icons in the centre
const ICON = {   // simple line icons (24x24, stroke = currentColor), constant markup
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.3-7.5 9.5-4.4-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8"/>',
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 9"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.4"/>',
  db: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  upload: '<path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5"/><path d="M4 15v2.5A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
  ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  logout: '<path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14"/><path d="M10 16.5 5.5 12 10 7.5M5.5 12H15"/>',
  flow: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.5 6.5 15.5 11M8.5 17.5 15.5 13"/>',
};
const svgIcon = (name) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICON[name];
  return s;
};

async function renderHome() {
  const h = new Date().getHours();
  $("home-greet").textContent = h < 5 ? "Boa noite" : h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  let root = null;
  try { root = await api("GET", `/api/files?${q({ store: "local", path: "" })}`); } catch { /* basic icons only */ }
  const has = (n) => root?.items.some((i) => i.dir && i.name === n);
  const dbs = root ? root.items.filter((i) => !i.dir && kind(i) === "db") : [];
  const apps = [
    { icon: "folder", label: "Arquivos", hue: "orange", href: "#/local/" },
    has("MY SPACE") && { icon: "photos", label: "Fotos", hue: "sky", href: "#/local/MY%20SPACE" },
    ...state.stores.filter((s) => s.id !== "local").map((s) => ({ icon: s.view === "gallery" ? "lock" : "folder", label: s.label, hue: "violet", href: `#/${s.id}/` })),
    { icon: "db", label: "SQLite", hue: "green", href: "#/sqlite" },
    // Airflow on the A32: Caddy serves it at /airflow/ only on galaxy.ops (port 443), not on the phone's :8090
    location.port === "" && { icon: "flow", label: "Airflow", hue: "sky", href: "/airflow/" },
    { icon: "gear", label: "Config", hue: "slate", go: () => openSettings() },
    { icon: "ai", label: "AI", hue: "violet", href: "#/ai" },   // upload stays in the top bar (▲) and the FAB
  ].filter(Boolean);
  $("home-grid").replaceChildren(...apps.map((a) => {
    const kids = [el("span", { className: `app-icon hue-${a.hue}` }, svgIcon(a.icon)), el("span", { className: "app-label", textContent: a.label })];
    return a.href ? el("a", { className: "app", href: a.href }, ...kids) : el("button", { className: "app", onclick: a.go }, ...kids);
  }));
  try {
    const s = await api("GET", "/api/system");
    const mem = Math.round((s.memory.used_mb / s.memory.total_mb) * 100);
    const charging = /charg/i.test(s.battery.status) && !/dis/i.test(s.battery.status);
    const parts = [s.battery.pct >= 0 ? `Bateria ${s.battery.pct}%${charging ? " ⚡" : ""}` : "", `memória ${mem}%`,
                   root?.disk ? `${fmtSize(root.disk.free)} livres` : ""];
    $("home-status").textContent = parts.filter(Boolean).join(" · ");
  } catch { $("home-status").textContent = "Seu servidor de casa."; }
}

// ---------------------------------------------------------------- share by QR code
let shareTarget = null;
// The Drive's own address as a QR code (status bar button): reuses the share dialog without expiry choices
async function showAddress() {
  shareTarget = null;
  $("share").classList.add("address");
  $("share-title").textContent = "Abrir o Drive em outro celular";
  $("share-qr").replaceChildren(el("div", { className: "muted", textContent: "Gerando QR code…" }));
  if (!$("share").open) $("share").showModal();
  try {
    const r = await api("GET", "/api/address");
    const box = el("div", { className: "qr-box" });
    if (r.qr) box.innerHTML = r.qr;
    else box.append(el("div", { className: "muted", textContent: "QR indisponível no servidor. Use o link." }));
    $("share-qr").replaceChildren(box);
    $("share-url").value = r.url;
    $("share-native").hidden = !navigator.share;
  } catch (err) {
    $("share-qr").replaceChildren(el("div", { className: "error", textContent: err.message }));
  }
}
$("qr-open").addEventListener("click", (e) => { e.stopPropagation(); showAddress(); });
$("share").addEventListener("close", () => $("share").classList.remove("address"));

async function shareItem(item, hours = 24) {
  $("share").classList.remove("address");
  shareTarget = item;
  $("share-title").textContent = `Compartilhar “${item.name}”`;
  document.querySelectorAll("#share-hours .tab").forEach((b) => b.classList.toggle("active", Number(b.dataset.h) === hours));
  $("share-qr").replaceChildren(el("div", { className: "muted", textContent: "Gerando QR code…" }));
  if (!$("share").open) $("share").showModal();
  try {
    const r = await api("POST", `/api/share?${q({ store: state.store, path: join(state.path, item.name), hours })}`);
    const box = el("div", { className: "qr-box" });
    if (r.qr) box.innerHTML = r.qr;                       // SVG made by the server (segno), no user text inside
    else box.append(el("div", { className: "muted", textContent: "QR indisponível no servidor. Use o link." }));
    $("share-qr").replaceChildren(box);
    $("share-url").value = r.url;
    $("share-exp").textContent = `Vale até ${new Date(r.expires * 1000).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}. Funciona só com o link.`;
    $("share-native").hidden = !navigator.share;
  } catch (err) {
    $("share-qr").replaceChildren(el("div", { className: "error", textContent: err.message }));
  }
}
document.querySelectorAll("#share-hours .tab").forEach((b) => b.addEventListener("click", () => shareTarget && shareItem(shareTarget, Number(b.dataset.h))));
$("share-copy").onclick = async () => {
  try { await navigator.clipboard.writeText($("share-url").value); toast("Link copiado", "ok"); }
  catch { $("share-url").select(); document.execCommand("copy"); toast("Link copiado", "ok"); }
};
$("share-native").onclick = () => navigator.share({ title: shareTarget?.name, url: $("share-url").value }).catch(() => {});
$("share-close").onclick = () => $("share").close();
$("share-url").addEventListener("focus", (e) => e.target.select());
$("preview-share").onclick = () => { const it = previewList[previewIndex]; if (it) shareItem(it); };

// ---------------------------------------------------------------- SQLite viewer (read-only)
const db = { path: "", tables: [], table: "", offset: 0, limit: 100, order: "", desc: false, total: 0 };
const dbq = (extra = {}) => q({ store: state.store, path: db.path, ...extra });

function grid(columns, rows, { sortable = false } = {}) {
  if (!columns.length) return el("div", { className: "db-empty", textContent: "Sem colunas para mostrar." });
  const head = el("tr", {}, ...columns.map((c) => el("th", {
    textContent: c + (sortable && db.order === c ? (db.desc ? " ▼" : " ▲") : ""),
    onclick: sortable ? () => { db.desc = db.order === c ? !db.desc : false; db.order = c; db.offset = 0; loadRows(); } : null,
  })));
  const body = rows.map((r) => el("tr", {}, ...r.map((v) => {
    const isNull = v === null, isNum = typeof v === "number";
    const text = isNull ? "NULL" : String(v);
    return el("td", { className: isNull ? "null" : isNum ? "n" : "", textContent: text, title: text.length > 40 ? text : "" });
  })));
  const t = el("table", { className: "dbgrid" }, el("thead", {}, head), el("tbody", {}, ...body));
  return rows.length ? t : el("div", {}, t, el("div", { className: "db-empty", textContent: "Nenhuma linha." }));
}

async function openDb(item) {
  Object.assign(db, { path: item.path ?? join(state.path, item.name), table: "", offset: 0, order: "", desc: false });
  $("db-file").textContent = item.name;
  $("db-tables").replaceChildren(el("div", { className: "db-empty", textContent: "Abrindo…" }));
  $("db-data").replaceChildren();
  $("dbview").showModal();
  $("db-tables").focus({ preventScroll: true });   // not the close button: no focus ring on open
  try {
    db.tables = await api("GET", `/api/db/tables?${dbq()}`);
  } catch (err) {
    $("db-tables").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
    return;
  }
  $("db-tables").replaceChildren(...db.tables.map((t) => el("button", {
    className: "db-table-btn", dataset: { name: t.name }, onclick: () => selectTable(t.name),
  }, el("span", { textContent: (t.type === "view" ? "◇ " : "") + t.name }),
     el("small", { textContent: t.rows == null ? "" : t.rows.toLocaleString("pt-BR") }))));
  if (db.tables.length) selectTable(db.tables[0].name);
  else $("db-data").replaceChildren(el("div", { className: "db-empty", textContent: "Este banco não tem tabelas." }));
}

document.addEventListener("drive:opendb", (e) => { state.store = e.detail.store || "local"; openDb(e.detail); });   // from the SQLite page (media.js)

function selectTable(name) {
  Object.assign(db, { table: name, offset: 0, order: "", desc: false });
  document.querySelectorAll(".db-table-btn").forEach((b) => b.classList.toggle("active", b.dataset.name === name));
  $("db-query").value = `SELECT *\nFROM "${name.replace(/"/g, '""')}"\nLIMIT 50;`;
  renderSchema();
  loadRows();
}

async function loadRows() {
  $("db-data").classList.add("dim");
  try {
    const r = await api("GET", `/api/db/rows?${dbq({ table: db.table, offset: db.offset, limit: db.limit, order: db.order, desc: db.desc ? 1 : 0 })}`);
    db.total = r.total;
    $("db-data").replaceChildren(grid(r.columns, r.rows, { sortable: true }));
    const end = Math.min(db.offset + r.rows.length, r.total);
    $("db-range").textContent = r.total ? `${(db.offset + 1).toLocaleString("pt-BR")}–${end.toLocaleString("pt-BR")} de ${r.total.toLocaleString("pt-BR")}` : "0 linhas";
    $("db-prev").disabled = db.offset === 0;
    $("db-next").disabled = end >= r.total;
  } catch (err) {
    $("db-data").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
  } finally {
    $("db-data").classList.remove("dim");
  }
}

function renderSchema() {
  const t = db.tables.find((x) => x.name === db.table);
  if (!t) return;
  const cols = t.columns.map((c) => [c.name, c.type, c.pk ? "sim" : "", c.notnull ? "sim" : "", c.default]);
  $("db-schema").replaceChildren(el("div", { className: "db-schema" },
    grid(["Coluna", "Tipo", "Chave", "Obrigatória", "Padrão"], cols),
    el("pre", { textContent: t.sql || "(sem SQL)" })));
}

async function runQuery() {
  $("db-sql-meta").textContent = "Executando…";
  try {
    const r = await api("POST", `/api/db/query?${dbq()}`, { sql: $("db-query").value });
    $("db-sql-out").replaceChildren(grid(r.columns, r.rows));
    $("db-sql-meta").textContent = `${r.rows.length.toLocaleString("pt-BR")} linha(s)${r.truncated ? " (limite de 500)" : ""} · ${r.ms} ms`;
  } catch (err) {
    $("db-sql-out").replaceChildren(el("div", { className: "db-empty error", textContent: err.message }));
    $("db-sql-meta").textContent = "";
  }
}

document.querySelectorAll("#db-tabs .tab").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("#db-tabs .tab").forEach((x) => x.classList.toggle("active", x === b));
  for (const p of ["data", "schema", "sql"]) $(`db-${p}`).hidden = b.dataset.panel !== p;
  $("db-pager").hidden = b.dataset.panel !== "data";
  if (b.dataset.panel === "sql") $("db-query").focus();
}));
$("db-prev").onclick = () => { db.offset = Math.max(0, db.offset - db.limit); loadRows(); };
$("db-next").onclick = () => { db.offset += db.limit; loadRows(); };
$("db-run").onclick = runQuery;
$("db-query").addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runQuery(); } });
$("db-close").onclick = () => $("dbview").close();

// ---------------------------------------------------------------- keyboard
addEventListener("keydown", (e) => {
  if (cropDlg?.open) return;   // arrows / Delete must not reach the viewer behind the crop dialog
  if ($("app").hidden || inMedia()) return;
  const typing = e.target.closest("input, textarea");
  if ($("preview").open) {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
    if (e.key === "Delete") { e.preventDefault(); deleteCurrent(); }
    const v = $("preview-body").querySelector(".vp video");
    if (v && e.key === " " && !e.target.closest("button, input")) { e.preventDefault(); v.click(); }
    return;
  }
  if ($("dialog").open || $("sitrep").open || $("dbview").open || $("share").open || typing) {
    if (e.key === "Escape" && e.target === $("search")) { $("search").value = ""; state.filter = ""; render(); $("search").blur(); }
    return;
  }
  if ($("sitrep").open || $("dbview").open) return;
  if (e.key === "/") { e.preventDefault(); $("search").focus(); }
  if (e.key === "s" || e.key === "S") { e.preventDefault(); openSitrep(); }
  if (e.key === "g" || e.key === "G") { e.preventDefault(); $("view-toggle").click(); }
  if (e.key === "Escape" && state.selecting) setSelecting(false);
  if (e.key === "Delete" && state.selecting && state.selected.size) $("sel-delete").click();
  if (e.key === "Backspace" && state.path) { e.preventDefault(); $("up").click(); }
});

// ---------------------------------------------------------------- zulu clock
const tick = () => { $("zulu").textContent = new Date().toISOString().slice(11, 19) + "Z"; };
tick();
setInterval(tick, 1000);

// ---------------------------------------------------------------- telemetry (SITREP)
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const level = (p, warn = 75, crit = 90) => (p >= crit ? "crit" : p >= warn ? "warn" : "ok");
const fmtUp = (s) => {
  if (s == null) return "—";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d${String(h).padStart(2, "0")}h` : h ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m${String(s % 60).padStart(2, "0")}s`;
};
function gauge(id, text, lvl, title) {
  const g = $(id);
  g.querySelector("b").textContent = text;
  g.classList.remove("ok", "warn", "crit");   // keep other classes (hide-sm)
  g.classList.add(lvl);
  g.title = title;
}
function meter(id, p, lvl) { $(id).style.width = `${Math.min(100, p)}%`; $(id).className = lvl; }

function renderSystem(s) {
  const memP = pct(s.memory.used_mb, s.memory.total_mb);
  const t = s.temperature.cpu_c;
  const b = s.battery;
  const charging = /charg/i.test(b.status) && !/dis/i.test(b.status);
  gauge("g-cpu", `${Math.round(s.cpu.load_pct)}%`, level(s.cpu.load_pct, 80, 95), "Clock médio dos núcleos (Android bloqueia /proc/stat)");
  gauge("g-mem", `${memP}%`, level(memP, 85, 95), `${s.memory.used_mb} / ${s.memory.total_mb} MB`);
  gauge("g-tmp", t == null ? "--" : `${Math.round(t)}°C`, t == null ? "ok" : level(t, 55, 70), "Temperatura da CPU");
  gauge("g-bat", b.pct < 0 ? "--" : `${b.pct}%${charging ? "⚡" : ""}`, b.pct >= 0 && b.pct < 20 && !charging ? "crit" : "ok", b.status);

  if (!$("sitrep").open) return;
  $("sitrep-time").textContent = new Date(s.time * 1000).toISOString().slice(11, 19) + "Z";
  $("s-cpu").textContent = `${Math.round(s.cpu.load_pct)}%`;
  $("s-cpu").className = `big ${level(s.cpu.load_pct, 80, 95)}`;
  $("s-cores").replaceChildren(...s.cpu.cores.map((c, i) => {
    const p = c.online ? pct(c.cur_mhz, c.max_mhz) : 0;
    return el("div", { className: "core", title: c.online ? `${c.cur_mhz} / ${c.max_mhz} MHz` : "offline" },
      el("span", { textContent: `C${i}` }),
      el("div", { className: "meter thin" }, el("div", { className: c.online ? level(p, 80, 95) : "off", style: `width:${p}%` })),
      el("b", { textContent: c.online ? `${c.cur_mhz}` : "Off" }));
  }));
  $("s-server").textContent = `${s.cpu.server_pct}%`;
  $("s-mem").textContent = `${memP}%`;
  $("s-mem").className = `big ${level(memP, 85, 95)}`;
  meter("s-mem-bar", memP, level(memP, 85, 95));
  $("s-mem-text").textContent = `${s.memory.used_mb} / ${s.memory.total_mb} MB`;
  const swapP = pct(s.memory.swap_used_mb, s.memory.swap_total_mb);
  meter("s-swap-bar", swapP, level(swapP, 60, 85));
  $("s-swap-text").textContent = `${s.memory.swap_used_mb} / ${s.memory.swap_total_mb} MB`;
  $("s-bat").textContent = b.pct < 0 ? "--" : `${b.pct}% · ${b.status}`;
  meter("s-bat-bar", Math.max(0, b.pct), b.pct < 20 ? "crit" : b.pct < 40 ? "warn" : "ok");
  const deg = (v) => (v == null ? "--" : `${v.toFixed(1)} °C`);
  $("s-tcpu").textContent = deg(t);
  $("s-tboard").textContent = deg(s.temperature.board_c);
  $("s-tbat").textContent = deg(b.temp_c);
  $("s-services").replaceChildren(...s.services.map((v) =>
    el("li", { className: v.up ? "up" : "down" }, el("i"), el("span", { textContent: v.name.charAt(0).toUpperCase() + v.name.slice(1) }),
       el("b", { textContent: v.up ? fmtUp(v.uptime_s) : "Down" }))));
  $("s-procs").replaceChildren(...s.top.map((p) =>
    el("tr", {}, el("td", { className: "muted", textContent: p.pid }), el("td", { textContent: p.name }),
       el("td", { className: "num", textContent: `${p.cpu_pct}%` }), el("td", { className: "num", textContent: `${p.rss_mb} MB` }))));
}

let sysTimer = null;
async function pollSystem() {
  clearTimeout(sysTimer);
  if ($("app").hidden) return;
  if (document.visibilityState === "visible") {
    try { renderSystem(await api("GET", "/api/system")); } catch { /* keep last values */ }
  }
  sysTimer = setTimeout(pollSystem, $("sitrep").open ? 2000 : 5000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollSystem(); });
const openSitrep = () => { $("sitrep").showModal(); pollSystem(); };
$("sitrep-open").addEventListener("click", openSitrep);
$("statusbar").addEventListener("click", openSitrep);
$("sitrep-close").addEventListener("click", () => $("sitrep").close());
$("sitrep").addEventListener("click", (e) => { if (e.target === $("sitrep")) $("sitrep").close(); });

// ---------------------------------------------------------------- start
async function start() {
  state.stores = await api("GET", "/api/stores");
  show("app");
  document.dispatchEvent(new Event("drive:ready"));
  api("GET", "/api/address").then((r) => { $("status-ip").textContent = r.host; }).catch(() => { $("status-ip").textContent = location.host; });
  pollSystem();
  await load();   // no hash = home screen with big icons
  dispatchEvent(new Event("drive:ready"));
}

start().catch(() => show("login"));

// ---------------------------------------------------------------- settings (SQLite: drive.db, table settings)
// The theme is applied from localStorage before the first paint of the app (no flash), then confirmed by the server.
const THEME_COLOR = { galaxy: "#1c2321", midnight: "#0f1624", amoled: "#000000", forest: "#14201a", violet: "#1a1626", light: "#f4f5f2", redteam: "#0b0708" };
function applyTheme(t) {
  const changed = document.documentElement.dataset.theme !== t;
  document.documentElement.dataset.theme = t;
  if (changed) dispatchEvent(new Event("drive:theme"));   // bg.js recolours the 3D login background
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[t] || THEME_COLOR.galaxy);
  localStorage.setItem("drive.theme", t);
}
applyTheme(localStorage.getItem("drive.theme") || "galaxy");
fetch("/api/theme").then((r) => (r.ok ? r.json() : null)).then((r) => r && applyTheme(r.theme)).catch(() => {});   // public, works on the login screen
// Profile picture (SQLite, table profile): replaces the mascot in the top bar and on the home screen after login.
// The login screen keeps the mascot, so the picture is never shown to someone without the password.
function applyAvatar(updated) {
  const src = updated ? `/api/avatar?v=${updated}` : "assets/mascot.webp";
  document.querySelectorAll(".brand img, .home-hello > img").forEach((img) => {
    img.src = src;
    img.classList.toggle("profile-pic", !!updated);
  });
}
document.addEventListener("drive:ready", () => api("GET", "/api/settings").then((s) => { applyTheme(s.theme); applyAvatar(s.avatar); applyHomeBg(s); }).catch(() => {}));

// Profile picture upload, shared by the home screen (tap the picture) and Configurações
async function uploadAvatar(file) {
  if (file.size > 15 * 1024 * 1024) throw new Error("Imagem grande demais (máximo 15 MB)");
  const res = await fetch("/api/avatar", { method: "PUT", body: file, credentials: "same-origin" });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error === "not an image" ? "Esse arquivo não é uma imagem" : r.error || `erro ${res.status}`);
  applyAvatar(r.avatar);
  return r.avatar;
}
const homePic = document.querySelector(".home-hello > img");
if (homePic) {
  const pick = el("input", { type: "file", accept: "image/*", hidden: true });
  homePic.after(pick);
  Object.assign(homePic, { title: "Trocar foto de perfil", tabIndex: 0, role: "button" });
  homePic.classList.add("pic-edit");
  homePic.onclick = () => pick.click();
  homePic.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick.click(); } };
  pick.onchange = async () => {
    const file = pick.files[0];
    pick.value = "";
    if (!file) return;
    try { await uploadAvatar(file); toast("Foto de perfil atualizada", "ok"); } catch (err) { toast(err.message, "error"); }
  };
}

// Home background, two independent layers:
//   wallpaper  a photo of the local store, served resized by /api/wallpaper (?v = when it was chosen), or none
//   home_anim  a three.js animation from static/backgrounds, or "off"
// Only one is on: the server turns the animation off when a wallpaper is chosen, and removes the wallpaper when an
// animation is chosen.
// bg.js draws the animation: it watches body.home-anim + data-home-anim (the id).
const homeBg = { home_anim: "radar", wallpaper: null, list: null };
async function backgroundsList() {
  homeBg.list ??= api("GET", "/api/backgrounds").then((r) => r.backgrounds).catch(() => []);
  return homeBg.list;
}
async function applyHomeBg(s) {
  if (s.home_anim) homeBg.home_anim = s.home_anim;
  if (s.wallpaper !== undefined) { homeBg.wallpaper = s.wallpaper; homeBg.wallpaperPath = s.wallpaper_path || ""; }
  const b = document.body, wall = homeBg.wallpaper, anim = homeBg.home_anim !== "off" ? homeBg.home_anim : null;
  b.classList.toggle("has-wallpaper", !!wall);
  b.style.setProperty("--wallpaper", wall ? `url("/api/wallpaper?v=${wall}")` : "none");
  if (anim) { b.dataset.homeAnimV = (await backgroundsList()).find((x) => x.id === anim)?.v || ""; b.dataset.homeAnim = anim; }
  else delete b.dataset.homeAnim;
  b.classList.toggle("home-anim", !!anim);
}
async function setHomeBg(params, msg) {
  const r = await api("POST", `/api/settings?${q(params)}`);
  await applyHomeBg(r);
  if (msg) toast(msg, "ok");
  return r;
}
const setWallpaper = (path) => setHomeBg({ wallpaper: path }, path ? "Papel de parede definido" : "Papel de parede removido");
// Picker for Configurações: Animação (files of static/backgrounds, or Desligada) and Papel de parede (photos of
// "Wallpapers", or Nenhum). Picking one switches the other off (both rows are repainted).
function homeBgBox() {
  const DIR = "Wallpapers";
  const animPane = el("div", { className: "anim-grid" }), wallPane = el("div", { className: "wp-grid" });
  const box = el("div", { className: "homebg" },
    el("h4", { textContent: "Animação" }), animPane,
    el("h4", { textContent: "Papel de parede" }), wallPane,
    el("p", { className: "muted small", textContent: "Um de cada vez: escolher uma animação tira o papel de parede, e escolher uma foto desliga a animação. Animações: pasta Scripts/termux-proj/drive/static/backgrounds (uma por arquivo). Outra foto: abra ela e toque em 🖼." }));
  const paintAnim = () => animPane.querySelectorAll(".anim-card").forEach((b) => b.classList.toggle("active", homeBg.home_anim === b.dataset.id));
  const paintWall = () => wallPane.querySelectorAll(".wp-card").forEach((b) => b.classList.toggle("active", b.dataset.path === (homeBg.wallpaperPath || "") || (!homeBg.wallpaper && !b.dataset.path)));
  const fail = (e) => toast(e.message, "error");
  const paint = () => { paintAnim(); paintWall(); };
  backgroundsList().then((list) => {
    const card = (id, label) => el("button", { type: "button", className: `anim-card anim-${id}`, dataset: { id },
      onclick: () => setHomeBg({ home_anim: id }, id === "off" ? "Animação desligada" : `Animação: ${label}`).then(paint).catch(fail) },
      el("span", { className: "anim-thumb" }), el("span", { textContent: label }));
    animPane.replaceChildren(card("off", "Desligada"), ...list.map((a) => card(a.id, a.label)));
    paintAnim();
  });
  api("GET", `/api/files?${q({ store: "local", path: DIR })}`).catch(() => ({ items: [] })).then((r) => {
    const photos = r.items.filter((i) => !i.dir && /\.(jpe?g|png|webp)$/i.test(i.name)).sort((a, b) => b.mtime - a.mtime);
    const pick = (path) => () => setWallpaper(path).then(paint).catch(fail);
    wallPane.replaceChildren(
      el("button", { type: "button", className: "wp-card wp-none", textContent: "Nenhum", dataset: { path: "" }, onclick: pick("") }),
      ...photos.map((p) => el("button", { type: "button", className: "wp-card", title: p.name, dataset: { path: `${DIR}/${p.name}` }, onclick: pick(`${DIR}/${p.name}`) },
        el("img", { src: `/api/thumb?${q({ store: "local", path: `${DIR}/${p.name}`, v: p.mtime })}`, alt: p.name, loading: "lazy" }))));
    if (!photos.length) wallPane.append(el("p", { className: "muted small", textContent: `Coloque fotos na pasta “${DIR}” em Arquivos.` }));
    paintWall();
  });
  return box;
}

// Allow list: any number of devices, each with a name, an IP and Navegador / SSH toggles. The server writes the nginx and sshd rules.
// Shown in Rede > Acesso. Devices can be added from the scanner inventory (/api/net/hosts) instead of typing the IP.
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
function accessBox() {
  const box = el("div", { className: "access" }, el("p", { className: "muted small", textContent: "Carregando…" }));
  Promise.all([api("GET", "/api/access"), api("GET", "/api/net/hosts").catch(() => ({ hosts: [] }))]).then(([a, net]) => {
    const hosts = net.hosts || [];
    const you = a.you || "";
    let saved = "";
    const list = el("div", { className: "access-list" });
    const rows = () => [...list.children].filter((r) => r.dev);
    const snapshot = () => JSON.stringify({ on: on.checked, d: rows().map((r) => r.dev) });

    // --- master switch card
    const on = el("input", { type: "checkbox", checked: a.on, role: "switch", "aria-label": "Lista de acesso ligada" });
    const headState = el("span", { className: "access-state" });
    const head = el("label", { className: "access-head" },
      el("span", { className: "access-head-text" }, el("b", { textContent: "Lista de acesso" }), headState),
      el("span", { className: "switch" }, on, el("i")));

    // --- footer: add + save
    const saveBtn = el("button", { textContent: "Salvar" });
    const dirtyNote = el("span", { className: "muted small access-dirty", textContent: "Alterações não salvas" });
    const pick = el("select", { className: "access-pick", "aria-label": "Adicionar aparelho da rede" });
    const refresh = () => {
      const devs = rows().map((r) => r.dev);
      const allowed = devs.filter((d) => d.browser || d.ssh).length;
      head.classList.toggle("on", on.checked);
      headState.textContent = on.checked
        ? `Ligada · só ${allowed} aparelho${allowed === 1 ? "" : "s"} liberado${allowed === 1 ? "" : "s"} entra${allowed === 1 ? "" : "m"}`
        : "Desligada · qualquer aparelho da rede entra";
      const bad = rows().some((r) => !IPV4.test(r.dev.ip));
      const dirty = snapshot() !== saved;
      saveBtn.disabled = !dirty || bad;
      dirtyNote.hidden = !dirty;
      dirtyNote.textContent = bad ? "Corrija os IPs marcados" : "Alterações não salvas";
      const taken = new Set(devs.map((d) => d.ip));
      pick.replaceChildren(el("option", { value: "", textContent: "+ Adicionar aparelho…" }),
        el("option", { value: "manual", textContent: "Digitar IP" }),
        ...hosts.filter((h) => !taken.has(h.ip)).map((h) => el("option", { value: h.ip,
          textContent: `${h.label || h.hostname || h.vendor || "Sem nome"} · ${h.ip}${h.online ? "" : " (offline)"}` })));
      if (!list.children.length) list.append(el("p", { className: "muted small access-empty", textContent: "Nenhum aparelho na lista ainda." }));
    };

    const chip = (label, title, key, row) => {
      const b = el("button", { type: "button", className: "access-chip", textContent: label, title });
      const paint = () => { b.setAttribute("aria-pressed", String(row.dev[key])); };
      b.onclick = () => { row.dev[key] = !row.dev[key]; paint(); row.paint(); refresh(); };
      paint();
      return b;
    };

    const addRow = (d, focus = false) => {
      list.querySelector(".access-empty")?.remove();
      const row = el("div", { className: "access-card" });
      row.dev = { name: d.name || "", ip: d.ip || "", browser: !!d.browser, ssh: !!d.ssh };
      const icon = el("span", { className: "access-avatar" });
      const tags = el("span", { className: "access-tags" });
      const name = el("input", { type: "text", value: row.dev.name, placeholder: "Nome (ex.: Galaxy S21)", maxLength: 40, "aria-label": "Nome" });
      const ip = el("input", { type: "text", className: "access-ip", value: row.dev.ip, placeholder: "192.168.15.x",
        inputMode: "decimal", maxLength: 15, "aria-label": "IP" });
      name.oninput = () => { row.dev.name = name.value; row.paint(); refresh(); };
      ip.oninput = () => { row.dev.ip = ip.value.trim(); row.paint(); refresh(); };
      row.paint = () => {
        const blocked = !row.dev.browser && !row.dev.ssh;
        row.classList.toggle("blocked", blocked);
        ip.classList.toggle("invalid", !!row.dev.ip && !IPV4.test(row.dev.ip) || !row.dev.ip);
        const n = row.dev.name;
        icon.textContent = blocked ? "⛔" : /\btv\b|televis|chromecast|roku/i.test(n) ? "📺"
          : /\bpc\b|desktop|notebook|laptop|fedora|linux|ubuntu|windows|mac\b|macbook|servidor|server/i.test(n) ? "💻"
          : /ipad|tablet|tab\b/i.test(n) ? "📲" : "📱";
        tags.replaceChildren(
          row.dev.ip && row.dev.ip === you ? el("span", { className: "tag you", textContent: "Você" }) : "",
          blocked ? el("span", { className: "tag bad", textContent: "Bloqueado" })
            : !row.dev.browser ? el("span", { className: "tag", textContent: "Só SSH" })
            : !row.dev.ssh ? el("span", { className: "tag", textContent: "Só navegador" }) : el("span", { className: "tag ok", textContent: "Liberado" }));
      };
      row.append(icon,
        el("div", { className: "access-main" }, el("div", { className: "access-line" }, name, tags), ip),
        el("div", { className: "access-side" },
          chip("🌐 Navegador", "Pode abrir o Drive (portas 8080 e 8090)", "browser", row),
          chip("⌨ SSH", "Pode entrar por SSH (porta 8022)", "ssh", row),
          el("button", { type: "button", className: "icon-btn danger", textContent: "✕", title: "Remover da lista", "aria-label": "Remover",
            onclick: () => { row.remove(); refresh(); } })));
      row.paint();
      list.append(row);
      if (focus) (row.dev.ip ? name : ip).focus();
    };

    pick.onchange = () => {
      const v = pick.value;
      pick.value = "";
      if (!v) return;
      const h = hosts.find((x) => x.ip === v);
      addRow(v === "manual" ? { browser: true, ssh: false } : { name: h ? (h.label || h.hostname || h.vendor || "") : "", ip: v, browser: true, ssh: false }, true);
      refresh();
    };

    const save = async (force = false) => {
      saveBtn.disabled = true;
      try {
        await api("POST", "/api/access", { on: on.checked, devices: rows().map((r) => r.dev), force });
        saved = snapshot();
        toast(on.checked ? "Lista ativa: só os aparelhos liberados entram" : "Lista desligada: todos na rede entram", "ok");
      } catch (err) {
        if (err.data?.lockout && await ask({ title: "Bloquear este aparelho?", text: err.message, ok: "Salvar mesmo assim", danger: true })) return save(true);
        if (!err.data?.lockout) toast(err.message, "error");
      } finally { refresh(); }
    };
    saveBtn.onclick = () => save();
    on.onchange = refresh;

    a.devices.forEach((d) => addRow(d));
    saved = snapshot();
    box.replaceChildren(head, list,
      el("div", { className: "access-actions" }, pick, el("span", { className: "spacer" }), dirtyNote, saveBtn),
      el("p", { className: "muted small", textContent: "Navegador libera o Drive; SSH libera o terminal. Sem nenhum dos dois, o aparelho fica bloqueado. O próprio celular (127.0.0.1) sempre entra. Reserve o IP de cada aparelho no roteador." }));
    refresh();
  }).catch((err) => box.replaceChildren(el("p", { className: "error", textContent: err.message })));
  return box;
}

// ---------------------------------------------------------------- crop (photos)
// Drag a box over the photo (move it, resize it by the corners/edges, or draw a new one), pick a ratio, save.
// Overwrites the photo (same name, same format; upload replace=1 swaps the file atomically). GIF, BMP, HEIC and
// AVIF cannot be written back by the browser, so those get a new "<name>-recorte.jpg" next to the original.
const CROP_RATIOS = [["Livre", 0], ["1:1", 1], ["4:3", 4 / 3], ["3:4", 3 / 4], ["16:9", 16 / 9], ["9:16", 9 / 16]];
let cropDlg = null, crop = null;
function buildCrop() {
  cropDlg = el("dialog", { className: "modal cropper" });
  cropDlg.innerHTML = `
    <header><h2>Recortar</h2><div class="crop-ratios"></div>
      <div class="crop-actions"><span class="crop-size muted"></span>
        <button class="secondary crop-cancel">Cancelar</button><button class="crop-save">Salvar</button></div></header>
    <div class="crop-stage"><div class="crop-wrap"><img alt=""><div class="crop-box">
      <i class="g"></i>${["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((h) => `<b data-h="${h}"></b>`).join("")}</div></div></div>`;
  document.body.append(cropDlg);
  const ratios = cropDlg.querySelector(".crop-ratios");
  CROP_RATIOS.forEach(([label, r]) => ratios.append(el("button", { className: "chip", type: "button", textContent: label, dataset: { r },
    onclick: () => setRatio(r) })));
  cropDlg.querySelector(".crop-cancel").onclick = () => cropDlg.close();
  cropDlg.querySelector(".crop-save").onclick = saveCrop;
  const wrap = cropDlg.querySelector(".crop-wrap");
  wrap.addEventListener("pointerdown", cropDown);
  wrap.addEventListener("pointermove", cropMove);
  wrap.addEventListener("pointerup", () => { if (crop) crop.drag = null; });
  wrap.addEventListener("pointercancel", () => { if (crop) crop.drag = null; });
  addEventListener("resize", () => cropDlg.open && fitCrop());
}
function openCrop(item, path) {
  if (!cropDlg) buildCrop();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const img = cropDlg.querySelector(".crop-wrap img");
  crop = { item, path, ratio: 0, box: null, drag: null, img };
  cropDlg.querySelector(".crop-save").disabled = false;
  cropDlg.showModal();   // before measuring: the stage has no size while the dialog is closed
  const url = fileUrl(path, true), ready = () => { fitCrop(); setRatio(0); };
  if (img.getAttribute("src") === url && img.complete) ready();   // same photo again: no new load event
  else { img.onload = ready; img.src = url; }
}
// The photo is drawn at a scale that fits the stage; the box is kept in displayed pixels, converted on save
function fitCrop() {
  const { img } = crop, stage = cropDlg.querySelector(".crop-stage");
  if (!img.naturalWidth) return;
  const old = crop.w ? crop.box && { x: crop.box.x / crop.w, y: crop.box.y / crop.h, w: crop.box.w / crop.w, h: crop.box.h / crop.h } : null;
  const s = Math.min((stage.clientWidth - 32) / img.naturalWidth, (stage.clientHeight - 32) / img.naturalHeight, 1);
  crop.w = Math.round(img.naturalWidth * s); crop.h = Math.round(img.naturalHeight * s);
  img.style.width = `${crop.w}px`; img.style.height = `${crop.h}px`;
  if (old) { crop.box = { x: old.x * crop.w, y: old.y * crop.h, w: old.w * crop.w, h: old.h * crop.h }; paintCrop(); }
}
function setRatio(r) {
  crop.ratio = r;
  cropDlg.querySelectorAll(".crop-ratios .chip").forEach((c) => c.classList.toggle("active", Number(c.dataset.r) === r));
  const { w: W, h: H } = crop;   // biggest centred box with that ratio, 90% of the photo
  let w = W * 0.9, h = H * 0.9;
  if (r) { if (w / h > r) w = h * r; else h = w / r; }
  crop.box = { x: (W - w) / 2, y: (H - h) / 2, w, h };
  paintCrop();
}
function paintCrop() {
  const b = crop.box, box = cropDlg.querySelector(".crop-box");
  Object.assign(box.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
  const k = crop.img.naturalWidth / crop.w;
  cropDlg.querySelector(".crop-size").textContent = `${Math.round(b.w * k)} × ${Math.round(b.h * k)}`;
}
const cropPt = (e) => { const r = cropDlg.querySelector(".crop-wrap img").getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
function cropDown(e) {
  if (!crop?.box) return;
  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
  const p = cropPt(e), h = e.target.dataset?.h;
  const inBox = e.target.closest(".crop-box");
  crop.drag = { mode: h || (inBox ? "move" : "new"), p0: p, b0: { ...crop.box } };
  if (!h && !inBox) crop.box = { x: p.x, y: p.y, w: 0, h: 0 };
}
function cropMove(e) {
  const d = crop?.drag;
  if (!d) return;
  const p = cropPt(e), W = crop.w, H = crop.h, r = crop.ratio, MIN = 24;
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  let { x, y, w, h } = d.b0;
  if (d.mode === "move") {
    x = clamp(x + p.x - d.p0.x, 0, W - w); y = clamp(y + p.y - d.p0.y, 0, H - h);
  } else {
    // edges that move: "new" drags the corner opposite to where the press started
    let x1 = x, y1 = y, x2 = x + w, y2 = y + h;
    const m = d.mode === "new" ? (p.x >= d.p0.x ? "e" : "w") + (p.y >= d.p0.y ? "s" : "n") : d.mode;
    if (d.mode === "new") { x1 = x2 = d.p0.x; y1 = y2 = d.p0.y; }
    const px = clamp(p.x, 0, W), py = clamp(p.y, 0, H);
    if (m.includes("e")) x2 = Math.max(px, x1 + MIN); if (m.includes("w")) x1 = Math.min(px, x2 - MIN);
    if (m.includes("s")) y2 = Math.max(py, y1 + MIN); if (m.includes("n")) y1 = Math.min(py, y2 - MIN);
    x = x1; y = y1; w = x2 - x1; h = y2 - y1;
    if (r) {   // keep the ratio: the dragged side leads, the other follows, anchored on the opposite edge
      if (m === "n" || m === "s") w = h * r; else if (m === "e" || m === "w") h = w / r; else if (w / h > r) h = w / r; else w = h * r;
      if (m.includes("w")) x = x2 - w;
      if (m.includes("n")) y = y2 - h;
      if (m === "n" || m === "s") x = d.b0.x + (d.b0.w - w) / 2;
      if (m === "e" || m === "w") y = d.b0.y + (d.b0.h - h) / 2;
      if (x < 0 || y < 0 || x + w > W || y + h > H) return;   // would leave the photo: stop at the edge
    }
    x = clamp(x, 0, W); y = clamp(y, 0, H); w = Math.min(w, W - x); h = Math.min(h, H - y);
  }
  crop.box = { x, y, w, h };
  paintCrop();
}
async function saveCrop() {
  const { item, img, box: b } = crop, k = img.naturalWidth / crop.w;
  const sx = Math.round(b.x * k), sy = Math.round(b.y * k), sw = Math.round(b.w * k), sh = Math.round(b.h * k);
  if (sw < 2 || sh < 2) return toast("Recorte pequeno demais", "error");
  const btn = cropDlg.querySelector(".crop-save");
  btn.disabled = true;
  const canvas = el("canvas", { width: sw, height: sh });
  canvas.getContext("2d").drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  const ext = item.name.match(/\.(jpe?g|png|webp)$/i)?.[1].toLowerCase();
  const type = { png: "image/png", webp: "image/webp" }[ext] || "image/jpeg";
  const blob = await new Promise((res) => canvas.toBlob(res, type, 0.92));
  const replace = !!ext;
  const name = replace ? item.name : `${item.name.replace(/\.[^.]+$/, "")}-recorte.jpg`;
  const folder = crop.path.split("/").slice(0, -1).join("/");
  try {
    const res = await fetch(`/api/upload?${q({ store: state.store, path: folder, name, ...(replace ? { replace: 1 } : {}) })}`,
                            { method: "PUT", body: blob, credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(translate(data.error || res.statusText));
    toast(replace ? "Foto recortada" : `Salvo como “${data.name || name}”`, "ok");
    cropDlg.close();
    await load();
    if ($("preview").open) {   // show the cropped photo in the viewer
      previewList = state.shown.filter(previewable);
      previewIndex = Math.max(0, previewList.findIndex((i) => i.name === (data.name || name)));
      previewDir = 0;
      renderPreview();
    }
  } catch (err) { toast(err.message, "error"); btn.disabled = false; }
}

window.DriveAccess = accessBox;   // shown in the "Rede" panel (network.js)

let settingsDlg = null;
async function openSettings() {
  if (!settingsDlg) {
    settingsDlg = el("dialog", { className: "modal settings" });
    settingsDlg.addEventListener("click", (e) => { if (e.target === settingsDlg) settingsDlg.close(); });
    document.body.append(settingsDlg);
  }
  settingsDlg.replaceChildren(el("h2", { textContent: "Configurações" }), el("p", { className: "muted", textContent: "Carregando…" }));
  if (!settingsDlg.open) settingsDlg.showModal();
  let s;
  try { s = await api("GET", "/api/settings"); } catch (err) { return settingsDlg.replaceChildren(el("p", { className: "error", textContent: err.message })); }
  const grid = el("div", { className: "theme-grid", role: "radiogroup", "aria-label": "Tema" });
  const paint = (cur) => grid.querySelectorAll(".theme-card").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.t === cur)));
  Object.entries(s.themes).forEach(([id, label]) => grid.append(el("button", {
    className: "theme-card", role: "radio", dataset: { t: id },
    onclick: async () => {
      const prev = document.documentElement.dataset.theme;
      applyTheme(id); paint(id);
      try { await api("POST", `/api/settings?${q({ theme: id })}`); toast(`Tema: ${label}`, "ok"); }
      catch (err) { applyTheme(prev); paint(prev); toast(err.message, "error"); }
    },
  }, el("span", { className: "theme-swatch", dataset: { t: id } }, el("i"), el("i"), el("i")), el("span", { textContent: label }))));
  paint(s.theme);
  const preview = el("img", { className: "pf-preview", alt: "Foto de perfil", src: s.avatar ? `/api/avatar?v=${s.avatar}` : "assets/mascot.webp" });
  const pick = el("input", { type: "file", accept: "image/*", hidden: true });
  const remove = el("button", { className: "secondary", textContent: "Remover", hidden: !s.avatar });
  const setPic = (updated) => {
    preview.src = updated ? `/api/avatar?v=${updated}` : "assets/mascot.webp";
    remove.hidden = !updated;
    applyAvatar(updated);
  };
  pick.onchange = async () => {
    const file = pick.files[0];
    pick.value = "";
    if (!file) return;
    try {
      setPic(await uploadAvatar(file));
      toast("Foto de perfil atualizada", "ok");
    } catch (err) { toast(err.message, "error"); }
  };
  remove.onclick = async () => {
    try { await api("DELETE", "/api/avatar"); setPic(null); toast("Foto removida", "ok"); }
    catch (err) { toast(err.message, "error"); }
  };
  const LOGIN = { pattern: "Padrão desenhado", password: "Senha" };
  const login = s.login || { mode: "password", patterns: {} };
  const loginSel = el("select", { "aria-label": "Modo de login" },
    ...Object.entries(LOGIN).map(([id, label]) => el("option", { value: id, textContent: label, selected: id === login.mode })));
  loginSel.onchange = async () => {
    const mode = loginSel.value;
    if (mode === "password" && !(await ask({ title: "Voltar para senha?", text: "O login passa a usar a senha antiga do Drive em vez do padrão.", ok: "Usar senha", danger: true }))) {
      loginSel.value = login.mode; return;
    }
    try { await api("POST", `/api/settings?${q({ login_mode: mode })}`); login.mode = mode; toast(`Login: ${LOGIN[mode]}`, "ok"); }
    catch (err) { loginSel.value = login.mode; toast(err.message, "error"); }
  };
  const pw1 = el("input", { type: "password", placeholder: "Nova senha (mín. 8)", autocomplete: "new-password", minLength: 8 });
  const pw2 = el("input", { type: "password", placeholder: "Repita a senha", autocomplete: "new-password", minLength: 8 });
  const pwBtn = el("button", { className: "secondary", textContent: "Salvar senha" });
  pwBtn.onclick = async () => {
    if (pw1.value.length < 8) return toast("A senha precisa de pelo menos 8 caracteres", "error");
    if (pw1.value !== pw2.value) return toast("As senhas não conferem", "error");
    pwBtn.disabled = true;
    try { await api("POST", "/api/password", { password: pw1.value }); pw1.value = pw2.value = ""; toast("Senha salva", "ok"); }
    catch (err) { toast(err.message, "error"); }
    finally { pwBtn.disabled = false; }
  };
  const pwBox = el("div", { className: "pw-box" }, pw1, pw2, pwBtn,
    el("span", { className: "muted small", textContent: "Usada quando o login está em Senha. Só o hash é guardado; você recebe um alerta no Telegram." }));
  const loginNote = `Padrão "${login.patterns.login || "galaxy-ops-login"}", conferido pela Lambda galaxy-ops-login (AWS). ` +
    "Para trocar o desenho, use o draw_cipher no PC: a versão antiga fica guardada.";
  settingsDlg.replaceChildren(
    el("h2", { textContent: "Configurações" }),
    el("h3", { textContent: "Foto de perfil" }),
    el("div", { className: "pf-row" }, preview,
      el("div", { className: "pf-actions" },
        el("button", { textContent: "Escolher foto", onclick: () => pick.click() }), remove, pick,
        el("span", { className: "muted small", textContent: "Recortada em quadrado. Aparece no topo e na tela inicial, nunca na tela de login. Também dá para trocar tocando nela na tela inicial." }))),
    el("h3", { textContent: "Fundo da tela inicial" }),
    (Object.assign(homeBg, { home_anim: s.home_anim || "radar", wallpaper: s.wallpaper, wallpaperPath: s.wallpaper_path || "" }), homeBgBox()),
    el("h3", { textContent: "Login" }),
    loginSel,
    el("p", { className: "muted small", textContent: loginNote }),
    pwBox,
    el("h3", { textContent: "Tema" }),
    grid,
    el("p", { className: "muted small", textContent: "Salvo no SQLite do Drive (drive.db, tabela settings): vale para todos os aparelhos." }),
    el("div", { className: "dialog-actions" }, el("button", { textContent: "Pronto", onclick: () => settingsDlg.close() })));
}
