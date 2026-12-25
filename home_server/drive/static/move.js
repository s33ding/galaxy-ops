// Move things around in Arquivos:
//   - drag a file / folder (row, gallery photo or folder button) and drop it on a folder, on a breadcrumb or on the ↑ button
//   - drag several: select them first (Selecionar), then drag any selected one
//   - "Mover…" in the selection bar opens a folder picker (works on phones, where drag and drop is not available)
// Every move can be undone from the message that appears. The server does the move (/api/move) and refuses nonsense.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const q = (o) => new URLSearchParams(o).toString();
const join = (a, b) => (a ? `${a}/${b}` : b);
const MIME = "application/x-drive-move";

function here() {   // current store and folder, from the URL (#/<store>/<path>)
  const h = location.hash;
  if (!h || h === "#" || h === "#/" || /^#\/(cinema|music|sqlite|books|ai)/.test(h)) return null;
  const [, store = "local", ...rest] = decodeURIComponent(h.slice(1)).split("/");
  return { store, path: rest.filter(Boolean).join("/") };
}

async function post(url) {
  const res = await fetch(url, { method: "POST", credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(({ "a file or folder with that name already exists": "Já existe um item com esse nome na pasta de destino",
                                  forbidden: "Sem permissão para isso", "not found": "Item não encontrado" })[data.error] || data.error || res.statusText);
  return data;
}

// ---------------------------------------------------------------- message with "Desfazer"
function say(text, { error = false, undo = null } = {}) {
  const box = $("toasts");
  if (!box) return;
  const t = el("div", { className: `toast ${error ? "error" : "ok"}` }, el("span", { textContent: text }));
  if (undo) t.append(el("button", { className: "undo", textContent: "Desfazer", onclick: async () => { t.remove(); await undo(); } }));
  box.append(t);
  setTimeout(() => t.classList.add("hide"), undo ? 9000 : 4000);
  setTimeout(() => t.remove(), undo ? 9500 : 4500);
}

// ---------------------------------------------------------------- the move itself
async function moveItems(store, fromPath, names, destPath) {
  if (!names.length || fromPath === destPath) return;
  const done = [], failed = [];
  for (const name of names) {
    try { await post(`/api/move?${q({ store, path: join(fromPath, name), to: destPath })}`); done.push(name); }
    catch (e) { failed.push(`${name}: ${e.message}`); }
  }
  const where = destPath ? destPath.split("/").pop() : "início";
  if (done.length) {
    say(`${done.length === 1 ? `“${done[0]}”` : `${done.length} itens`} movido${done.length > 1 ? "s" : ""} para “${where}”`, {
      undo: async () => {
        const back = [];
        for (const n of done) { try { await post(`/api/move?${q({ store, path: join(destPath, n), to: fromPath })}`); } catch (e) { back.push(e.message); } }
        say(back.length ? `Não deu para desfazer tudo: ${back[0]}` : "Movimento desfeito", { error: back.length > 0 });
        dispatchEvent(new Event("drive:folders-changed"));
      },
    });
  }
  if (failed.length) say(failed[0] + (failed.length > 1 ? ` (+${failed.length - 1})` : ""), { error: true });
  dispatchEvent(new Event("drive:folders-changed"));   // app.js reloads the list
}

// ---------------------------------------------------------------- drag and drop
let drag = null;   // {store, path, names}
const itemOf = (node) => node?.closest?.("#files-view [data-name]");
const isFolderTarget = (node) => node?.closest?.("#files-view tr.dir[data-name], #files-view .chip[data-name]");

function markDraggable() {
  document.querySelectorAll("#files-view tr[data-name], #files-view .tile[data-name], #files-view .chip[data-name]").forEach((n) => { if (!n.draggable) n.draggable = true; });
}
function targetFor(node) {   // -> {el, path} or null
  const loc = here();
  if (!loc) return null;
  const f = isFolderTarget(node);
  if (f) return { el: f, path: join(loc.path, f.dataset.name) };
  const up = node?.closest?.("#up");
  if (up && loc.path) return { el: up, path: loc.path.split("/").slice(0, -1).join("/") };
  const crumb = node?.closest?.("#crumbs a.crumb");   // the last crumb (current folder, a span) is not a target
  if (crumb) {   // inside a folder the breadcrumb starts at that folder: crumb i = first i+1 parts of the path
    const idx = [...document.querySelectorAll("#crumbs .crumb")].indexOf(crumb);
    return { el: crumb, path: loc.path.split("/").filter(Boolean).slice(0, idx + 1).join("/") };
  }
  const top = node?.closest?.('#sections .tab[data-sec="files"]');   // the "Arquivos" tab = the top level of this store
  if (top && loc.path) return { el: top, path: "" };
  return null;
}
const clearMarks = () => document.querySelectorAll(".drop-target").forEach((n) => n.classList.remove("drop-target"));

document.addEventListener("dragstart", (e) => {
  const item = itemOf(e.target), loc = here();
  if (!item || !loc) return;
  const selected = [...document.querySelectorAll("#files-view [data-name].selected")].map((n) => n.dataset.name);
  const names = selected.includes(item.dataset.name) ? [...new Set(selected)] : [item.dataset.name];
  drag = { ...loc, names };
  e.dataTransfer.setData(MIME, JSON.stringify(drag));
  e.dataTransfer.effectAllowed = "move";
  if (names.length > 1) {   // a small badge instead of a ghost of one row
    const badge = el("div", { className: "drag-badge", textContent: `${names.length} itens` });
    document.body.append(badge);
    e.dataTransfer.setDragImage(badge, 20, 14);
    setTimeout(() => badge.remove(), 0);
  }
  requestAnimationFrame(() => document.querySelectorAll("#files-view [data-name]").forEach((n) => n.classList.toggle("dragging", names.includes(n.dataset.name))));
});
document.addEventListener("dragend", () => {
  drag = null;
  clearMarks();
  document.querySelectorAll(".dragging").forEach((n) => n.classList.remove("dragging"));
});
document.addEventListener("dragover", (e) => {
  if (!drag || ![...(e.dataTransfer?.types || [])].includes(MIME)) return;
  const t = targetFor(e.target);
  clearMarks();
  if (!t || (t.el.dataset?.name && drag.names.includes(t.el.dataset.name))) return;   // not on itself
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  t.el.classList.add("drop-target");
});
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget || !document.contains(e.relatedTarget)) clearMarks(); });
document.addEventListener("drop", (e) => {
  if (!drag) return;
  const t = targetFor(e.target);
  clearMarks();
  if (!t || (t.el.dataset?.name && drag.names.includes(t.el.dataset.name))) return;
  e.preventDefault();
  const { store, path, names } = drag;
  drag = null;
  moveItems(store, path, names, t.path);
});

// ---------------------------------------------------------------- "Mover…" (phones): folder picker
let dlg;
function selectedNames() { return [...new Set([...document.querySelectorAll("#files-view [data-name].selected")].map((n) => n.dataset.name))]; }

async function openPicker() {
  const loc = here(), names = selectedNames();
  if (!loc || !names.length) return;
  if (!dlg) {
    dlg = el("dialog", { className: "modal mover" });
    document.body.append(dlg);
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  }
  let at = "";   // folder being browsed in the picker
  const render = async () => {
    let dirs = [];
    try {
      const r = await (await fetch(`/api/files?${q({ store: loc.store, path: at })}`, { credentials: "same-origin" })).json();
      dirs = (r.items || []).filter((i) => i.dir).map((i) => i.name);
    } catch { /* empty list */ }
    const blocked = (name) => names.includes(name) && at === loc.path;           // the folders being moved
    const inside = (p) => names.some((n) => { const moving = join(loc.path, n); return p === moving || p.startsWith(moving + "/"); });
    const canDrop = at !== loc.path && !inside(at);
    dlg.replaceChildren(
      el("h2", { textContent: names.length === 1 ? `Mover “${names[0]}” para…` : `Mover ${names.length} itens para…` }),
      el("div", { className: "mv-path muted", textContent: at ? `Início / ${at.split("/").join(" / ")}` : "Início" }),
      el("div", { className: "mv-list" },
        at ? el("button", { className: "mv-row secondary", textContent: "↑ Pasta acima", onclick: () => { at = at.split("/").slice(0, -1).join("/"); render(); } }) : null,
        ...dirs.filter((d) => !blocked(d) && !inside(join(at, d))).map((d) => el("button", { className: "mv-row secondary", textContent: "📁  " + d, onclick: () => { at = join(at, d); render(); } })),
        !dirs.length ? el("p", { className: "muted", textContent: "Nenhuma pasta aqui." }) : null),
      el("div", { className: "dialog-actions" },
        el("button", { className: "secondary", textContent: "Cancelar", onclick: () => dlg.close() }),
        el("button", { textContent: at === loc.path ? "Já está aqui" : "Mover para aqui", disabled: !canDrop,
                       onclick: async () => { dlg.close(); await moveItems(loc.store, loc.path, names, at); } })));
  };
  await render();
  dlg.showModal();
}

function addMoveButton() {
  const bar = $("selbar");
  if (!bar || $("sel-move")) return;
  const btn = el("button", { id: "sel-move", className: "secondary", textContent: "Mover…", hidden: true, onclick: openPicker });
  ($("sel-delete") || bar.lastElementChild).before(btn);
  const count = $("sel-count");
  if (count) new MutationObserver(() => { btn.hidden = selectedNames().length === 0; }).observe(count, { childList: true, characterData: true, subtree: true });
}

// ---------------------------------------------------------------- start
const view = $("files-view");
if (view) {
  new MutationObserver(markDraggable).observe(view, { childList: true, subtree: true });
  markDraggable();
  addMoveButton();
}
