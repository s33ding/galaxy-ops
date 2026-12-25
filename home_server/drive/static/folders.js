// Home screen: the real folders of Downloads as big icons, kept in SQLite (/api/folders, folders.py).
// Hold an icon or tap "Editar" to turn on edit mode: tap a folder to rename it (on disk too), pick an icon / colour / emoji, hide it,
// move it, or drag to reorder. Outside edit mode, dragging a folder onto another moves it inside (on disk). Folders created, renamed or removed outside the Drive show up on the next visit.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const q = (o) => new URLSearchParams(o).toString();

const HUES = ["orange", "sky", "green", "violet", "amber", "sage", "red", "pink", "slate"];
const ICON = {   // line icons, 24x24, constant markup (never user data)
  folder: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>',
  book: '<path d="M4 19V5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5 2.5 2.5 0 0 0 6.5 23H20"/>',
  photos: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 9"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/>',
  music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  game: '<rect x="2.5" y="7" width="19" height="11" rx="5.5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><circle cx="15.5" cy="11.5" r=".8"/><circle cx="18" cy="13.5" r=".8"/>',
  code: '<path d="m8 8-4.5 4L8 16M16 8l4.5 4L16 16M13.5 6l-3 12"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m7 9.5 3 2.5-3 2.5M12.5 15h4.5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.4"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5V6z"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  house: '<path d="M4 11 12 4l8 7v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5z"/><path d="M9.5 21v-6h5v6"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5z"/>',
  file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
  camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  briefcase: '<rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3 13h18"/>',
  cart: '<path d="M3 4h2.5l2 11h10.5l2-8H6.5"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="m4 8 8 5.5L20 8"/>',
  gift: '<rect x="3.5" y="9" width="17" height="11" rx="1.5"/><path d="M12 9v11M3.5 13h17M12 9S10.5 4 8.5 4.8C7 5.4 7.5 8 12 9zM12 9s1.5-5 3.5-4.2C17 5.4 16.5 8 12 9z"/>',
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 19h16"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  db: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6"/><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  pdf: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  text: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 12h6M9 15h6M9 18h4"/>',
  archive: '<path d="M4 8h16v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5z"/><path d="M3 4.5h18V8H3zM10 12.5h4"/>',
  apk: '<rect x="5" y="9" width="14" height="10" rx="3"/><path d="M8 9a4 4 0 0 1 8 0M9.5 5.5 8.5 4M14.5 5.5l1-1.5"/><circle cx="10" cy="13.5" r=".7"/><circle cx="14" cy="13.5" r=".7"/>',
  sheet: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 10h16M4 15h16M10 4v16"/>',
};
// how each kind of file looks in the Arquivos list: [icon, colour]
const FILE_STYLE = { dir: ["folder", "orange"], image: ["photos", "sky"], video: ["film", "red"], audio: ["music", "pink"], pdf: ["pdf", "red"],
                     text: ["text", "sage"], archive: ["archive", "amber"], apk: ["apk", "green"], sheet: ["sheet", "green"],
                     doc: ["file", "sky"], db: ["db", "green"], file: ["file", "slate"] };
const svgIcon = (name) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICON[name] || ICON.folder;
  return s;
};
const iconNode = (icon) => (icon.startsWith("emoji:") ? el("span", { className: "emoji", textContent: icon.slice(6) }) : svgIcon(icon));
const tile = (icon, hue) => el("span", { className: `fi hue-${hue}` }, iconNode(icon));
// shared with app.js (Arquivos list and gallery): window.DriveIcons
window.DriveIcons = {
  tile,
  fileTile: (kind) => tile(...(FILE_STYLE[kind] || FILE_STYLE.file)),
  edit: (f) => openEditor(f),
};

async function api(method, url, body) {
  const res = await fetch(url, { method, credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error({ "a file or folder with that name already exists": "Já existe uma pasta com esse nome",
                                  forbidden: "Sem permissão", "not found": "Pasta não encontrada" }[data.error] || data.error || res.statusText);
  return data;
}

const st = { folders: [], locked: [], editing: false, locking: false };
const LOCKED = ".tar.gpg";   // folders locked in the Cofre (locker.py)
let section, grid, editBtn, lockBtn;

function ensureSection() {
  const home = $("home");
  if (!home || section?.isConnected) return;
  editBtn = el("button", { className: "secondary small-btn", textContent: "Editar", onclick: () => setEditing(!st.editing) });
  lockBtn = el("button", { className: "secondary small-btn", textContent: "🔒 Trancar", title: "Trancar uma pasta no cofre (GPG)",
    onclick: () => setLocking(!st.locking) });
  grid = el("nav", { className: "home-grid folders-grid", ariaLabel: "Pastas" });
  section = el("section", { id: "my-folders", className: "my-folders", hidden: true },
    el("header", {}, el("h2", { textContent: "Pastas" }), el("div", { className: "folders-tools" }, lockBtn, editBtn)), grid);
  home.append(section);
}

async function refresh() {
  ensureSection();
  try {
    st.folders = (await api("GET", `/api/folders?${q({ store: "local", path: "" })}`)).folders;
  } catch { return; }   // not logged in yet: the home screen asks again when it opens
  try {   // locked folders at the root show as 🔒 tiles; tap = open with the drawing
    const root = await api("GET", `/api/files?${q({ store: "local", path: "" })}`);
    st.locked = (root.items || root.entries || root.files || []).filter((x) => !x.dir && x.name.endsWith(LOCKED)).map((x) => x.name);
  } catch { st.locked = []; }
  render();
}

function setLocking(on) {   // pick a folder to lock: tiles get a 🔒 badge, a tap opens the drawing
  if (on && st.editing) setEditing(false);
  st.locking = on;
  section.classList.toggle("locking", on);
  lockBtn.textContent = on ? "Cancelar" : "🔒 Trancar";
  render();
}

function setEditing(on) {
  if (on && st.locking) setLocking(false);
  st.editing = on;
  section.classList.toggle("editing", on);
  editBtn.textContent = on ? "Concluído" : "Editar";
  render();
}

// Hold an icon (~0.5 s, finger or mouse) to edit that folder: name, icon, colour, hide, order
function holdToEdit(node, f) {
  let timer = null, x = 0, y = 0, fired = false;
  const cancel = () => { clearTimeout(timer); timer = null; node.classList.remove("holding"); };
  node.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    fired = false; x = e.clientX; y = e.clientY;
    node.classList.add("holding");
    timer = setTimeout(() => {
      timer = null; fired = true;
      node.classList.remove("holding");
      navigator.vibrate?.(30);
      setEditing(true);
      openEditor(st.folders.find((g) => g.path === f.path) || f);
    }, 500);
  });
  node.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); });
  ["pointerup", "pointerleave", "pointercancel"].forEach((t) => node.addEventListener(t, cancel));
  node.addEventListener("click", (e) => { if (fired) { e.preventDefault(); fired = false; } });   // no navigation after a hold
  node.addEventListener("contextmenu", (e) => e.preventDefault());                               // no browser menu on phones
  node.style.webkitTouchCallout = "none";
  node.draggable = false;
}

function render() {
  const list = st.folders.filter((f) => st.editing || !f.hidden);
  section.hidden = !list.length && !st.locked.length && !st.editing;
  const lockedTiles = st.editing || st.locking ? [] : st.locked.map((n) => el("button", { className: "app app-locked", title: `Abrir “${n}” do cofre`,
      onclick: () => window.DriveLocker?.(n, n, false, "unlock", () => { refresh(); dispatchEvent(new Event("drive:folders-changed")); }) },
    el("span", { className: "app-icon hue-slate" }, el("span", { className: "emoji", textContent: "🔒" })),
    el("span", { className: "app-label", textContent: n.slice(0, -LOCKED.length) })));
  grid.replaceChildren(...list.map((f, i) => {
    const kids = [el("span", { className: `app-icon hue-${f.hue}` }, iconNode(f.icon)), el("span", { className: "app-label", textContent: f.name })];
    if (st.locking) {   // tap a folder = lock it into <name>.tar.gpg
      return el("button", { className: "app lock-pick", title: `Trancar “${f.name}” no cofre`,
        onclick: () => { setLocking(false);
          window.DriveLocker?.(f.path, f.name, true, "lock", () => { refresh(); dispatchEvent(new Event("drive:folders-changed")); }); } },
        ...kids, el("span", { className: "lock-badge", textContent: "🔒" }));
    }
    if (!st.editing) {
      // book / film / music folders open as Library / Cinema / Music (the files are one tap away there)
      const page = { book: "#/books", film: "#/cinema", music: "#/music" }[f.icon];
      const a = el("a", { className: "app", href: page || `#/local/${f.path.split("/").map(encodeURIComponent).join("/")}`, title: f.name }, ...kids);
      holdToEdit(a, f);
      if (matchMedia("(pointer: fine)").matches) { a.draggable = true; attachDnd(a, i, list, true); }   // drag onto another folder = move inside it
      return a;
    }
    const b = el("button", { className: `app wiggle${f.hidden ? " is-hidden" : ""}`, draggable: true, title: "Editar " + f.name,
                              onclick: () => openEditor(f) }, ...kids);
    attachDnd(b, i, list, false);   // edit mode: drag = reorder
    return b;
  }), ...lockedTiles);
}

// Drag a folder icon onto another one:
//   - normal home screen: moves it INSIDE that folder, on disk too (/api/move), with "Desfazer" in the message
//   - edit mode (icons wobbling): puts it in that place instead (order saved in SQLite)
// Mouse only: on a touchscreen, hold the icon to open the editor, which has the ◀ ▶ buttons.
const DND = "application/x-drive-home-folder";
function attachDnd(node, i, list, into) {
  node.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DND, String(i)); e.dataTransfer.effectAllowed = "move"; node.classList.add("dragging"); });
  node.addEventListener("dragend", () => node.classList.remove("dragging"));
  node.addEventListener("dragover", (e) => {
    if (!e.dataTransfer.types.includes(DND)) return;   // files dragged from the PC are handled by the upload area
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    node.classList.add("over");
  });
  node.addEventListener("dragleave", (e) => { if (!node.contains(e.relatedTarget)) node.classList.remove("over"); });
  node.addEventListener("drop", async (e) => {
    if (!e.dataTransfer.types.includes(DND)) return;
    e.preventDefault();
    e.stopPropagation();
    node.classList.remove("over");
    const from = Number(e.dataTransfer.getData(DND));
    if (Number.isNaN(from) || from === i || !list[from]) return;
    if (into) return moveInto(list[from], list[i]);
    const [moved] = list.splice(from, 1);
    list.splice(i, 0, moved);
    st.folders = list.concat(st.folders.filter((f2) => !list.includes(f2)));
    saveOrder();
    render();
  });
}
async function moveInto(src, dest) {
  const store = src.store || "local";
  const changed = async () => { await refresh(); dispatchEvent(new Event("drive:folders-changed")); };
  try {
    const r = await api("POST", `/api/move?${q({ store, path: src.path, to: dest.path })}`);
    await changed();
    toast(`“${src.name}” movida para dentro de “${dest.name}”`, async () => {
      try { await api("POST", `/api/move?${q({ store, path: r.path, to: src.path.includes("/") ? src.path.slice(0, src.path.lastIndexOf("/")) : "" })}`); toast("Movimento desfeito"); }
      catch (err) { toast(err.message, null, true); }
      await changed();
    });
  } catch (err) { toast(err.message, null, true); }
}
function toast(msg, undo = null, error = false) {   // same look as the Drive's other messages
  const box = $("toasts");
  if (!box) return;
  const t = el("div", { className: `toast ${error ? "error" : "ok"}` }, el("span", { textContent: msg }));
  if (undo) t.append(el("button", { className: "undo", textContent: "Desfazer", onclick: () => { t.remove(); undo(); } }));
  box.append(t);
  setTimeout(() => t.classList.add("hide"), undo ? 9000 : 4000);
  setTimeout(() => t.remove(), undo ? 9500 : 4500);
}

const saveOrder = () => api("POST", "/api/folders/order", { parent: "", paths: st.folders.map((f) => f.path) }).catch(() => {});

// ---------------------------------------------------------------- editor dialog
let dlg, cur = null, draft = null;
function buildDialog() {
  if (dlg) return;
  dlg = el("dialog", { className: "modal folder-editor" });
  dlg.innerHTML = `
    <form id="fe-form" autocomplete="off">
      <h2>Editar pasta</h2>
      <div class="fe-top"><span id="fe-preview" class="app-icon"></span>
        <label class="fe-name">Nome<input id="fe-name" maxlength="120" required></label></div>
      <div class="fe-label">Ícone</div><div id="fe-icons" class="fe-icons"></div>
      <label class="fe-emoji">ou um emoji<input id="fe-emoji" maxlength="8" placeholder="🎬" aria-label="Emoji"></label>
      <div class="fe-label">Cor</div><div id="fe-hues" class="fe-hues"></div>
      <label class="fe-check"><input type="checkbox" id="fe-hidden"> Ocultar da tela inicial</label>
      <div class="fe-move"><button type="button" id="fe-left" class="secondary small-btn">◀ Mover</button>
        <button type="button" id="fe-right" class="secondary small-btn">Mover ▶</button></div>
      <button type="button" id="fe-lock" class="secondary fe-lock">🔒 Trancar no cofre</button>
      <p id="fe-error" class="error" role="alert"></p>
      <div class="dialog-actions"><button type="button" id="fe-cancel" class="secondary">Cancelar</button><button type="submit" id="fe-save">Salvar</button></div>
    </form>`;
  document.body.append(dlg);
  dlg.querySelector("#fe-icons").replaceChildren(...Object.keys(ICON).map((n) =>
    el("button", { type: "button", className: "fe-icon", title: n, dataset: { icon: n }, onclick: () => { draft.icon = n; $("fe-emoji").value = ""; paint(); } }, svgIcon(n))));
  dlg.querySelector("#fe-hues").replaceChildren(...HUES.map((h) =>
    el("button", { type: "button", className: `fe-hue hue-${h}`, title: h, dataset: { hue: h }, onclick: () => { draft.hue = h; paint(); } })));
  $("fe-emoji").addEventListener("input", (e) => {
    const seg = typeof Intl !== "undefined" && Intl.Segmenter ? [...new Intl.Segmenter().segment(e.target.value)].map((s) => s.segment) : Array.from(e.target.value);
    const first = seg[0] || "";
    e.target.value = first;
    draft.icon = first ? `emoji:${first}` : (draft.icon.startsWith("emoji:") ? "folder" : draft.icon);
    paint();
  });
  $("fe-cancel").onclick = () => dlg.close();
  $("fe-lock").onclick = () => {   // Cofre: the folder becomes <name>.tar.gpg; it stays on the home screen as a 🔒 tile
    const f = cur;
    dlg.close();
    window.DriveLocker?.(f.path, f.name, true, "lock", () => { refresh(); dispatchEvent(new Event("drive:folders-changed")); });
  };
  $("fe-left").onclick = () => move(-1);
  $("fe-right").onclick = () => move(1);
  $("fe-form").addEventListener("submit", (e) => { e.preventDefault(); save(); });
}

function paint() {
  $("fe-preview").className = `app-icon hue-${draft.hue}`;
  $("fe-preview").replaceChildren(iconNode(draft.icon));
  dlg.querySelectorAll(".fe-icon").forEach((b) => b.classList.toggle("on", b.dataset.icon === draft.icon));
  dlg.querySelectorAll(".fe-hue").forEach((b) => b.classList.toggle("on", b.dataset.hue === draft.hue));
}

function openEditor(f) {
  buildDialog();
  cur = f;
  draft = { icon: f.icon, hue: f.hue };
  $("fe-name").value = f.name;
  $("fe-emoji").value = f.icon.startsWith("emoji:") ? f.icon.slice(6) : "";
  $("fe-hidden").checked = !!f.hidden;
  $("fe-error").textContent = "";
  const top = st.folders.includes(f) || st.folders.some((x) => x.path === f.path);
  $("fe-left").hidden = $("fe-right").hidden = !top;   // reordering only makes sense for the home screen
  paint();
  dlg.showModal();
  $("fe-name").focus();
}

function move(dir) {
  const i = st.folders.indexOf(cur), j = i + dir;
  if (i < 0 || j < 0 || j >= st.folders.length) return;
  [st.folders[i], st.folders[j]] = [st.folders[j], st.folders[i]];
  saveOrder();
  render();
}

async function save() {
  const name = $("fe-name").value.trim();
  if (!name || /[\\/]/.test(name) || name === "." || name === "..") { $("fe-error").textContent = "Nome inválido (não use / nem \\)."; return; }
  $("fe-save").disabled = true;
  try {
    const store = cur.store || "local";
    let path = cur.path;
    if (name !== cur.name) {   // renames the real folder on the phone; the SQLite row follows it
      await api("POST", `/api/rename?${q({ store, path: cur.path, name })}`);
      const parent = cur.path.includes("/") ? cur.path.slice(0, cur.path.lastIndexOf("/")) : "";
      path = parent ? `${parent}/${name}` : name;
    }
    await api("POST", `/api/folders/style?${q({ store, path, icon: draft.icon, hue: draft.hue, hidden: $("fe-hidden").checked ? 1 : 0 })}`);
    dlg.close();
    await refresh();
    dispatchEvent(new Event("drive:folders-changed"));   // Arquivos redraws with the new name / icon
  } catch (err) {
    $("fe-error").textContent = err.message;
  } finally {
    $("fe-save").disabled = false;
  }
}

// ---------------------------------------------------------------- wiring: refresh whenever the home screen opens
const home = $("home");
if (home) {
  ensureSection();
  const onShow = () => { if (!home.hidden) refresh(); else { if (st.editing) setEditing(false); if (st.locking) setLocking(false); } };
  new MutationObserver(onShow).observe(home, { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(() => { if (!section.isConnected) { section = null; ensureSection(); render(); } }).observe(home, { childList: true });
  addEventListener("drive:ready", onShow);
  onShow();
}
