// Cinema (videos) and Music (songs) pages. Hash: #/cinema, #/music. Files are found by /api/media and
// played from /api/download (Range requests). Resume position of videos is kept in localStorage.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;   // "dataset" is read-only in the DOM: copy its keys instead of assigning it
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const q = (o) => new URLSearchParams(o).toString();
// Cinema reads the Downloads folders with the film icon, Music the ones with the music icon (the server picks them
// from the folder registry, so a renamed folder keeps working). Change an icon by holding it on the home screen.
const CINEMA_STORE = "local";
const fileUrl = (it) => `/api/download?${q({ store: it.store || "local", path: it.path, inline: 1 })}`;
const thumbUrl = (it) => `/api/thumb?${q({ store: it.store || "local", path: it.path, v: it.mtime })}`;
const fmtSize = (n) => { const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return `${n.toFixed(i && n < 10 ? 1 : 0)} ${u[i]}`; };
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ":" + String(m).padStart(2, "0") : m}:${String(s % 60).padStart(2, "0")}`; };
const title = (name) => name.replace(/\.[^.]+$/, "").replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim();
const folderOf = (it) => (it.path.includes("/") ? it.path.slice(0, it.path.lastIndexOf("/")) : "");
const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const groupBy = (items) => {
  const m = new Map();
  items.forEach((it) => { const f = folderOf(it); (m.get(f) || m.set(f, []).get(f)).push(it); });
  return m;
};
const folderLabel = (f) => (f ? f.split("/").pop() : "Arquivos");

const cache = {};
async function library(kind) {
  const store = kind === "video" ? CINEMA_STORE : "local";
  const res = await fetch(`/api/media?${q({ store, kind })}`);
  if (!res.ok) throw new Error("Não consegui listar a biblioteca.");
  cache[kind] = (await res.json()).items.map((it) => ({ ...it, store }));
  return cache[kind];
}

// ---------------------------------------------------------------- page switching
const section = () => (/^#\/(cinema|music|sqlite|books|ai)/.exec(location.hash) || [, "files"])[1];
let filter = "";
const KIND = { cinema: "video", music: "audio", sqlite: "db", books: "book" };
const RENDER = { cinema: (i) => renderCinema(i), music: (i) => renderMusic(i), sqlite: (i) => renderSqlite(i), books: (i) => renderBooks(i) };
const isHomeHash = () => !location.hash || location.hash === "#" || location.hash === "#/";
async function route() {
  if ($("app").hidden) return;
  if (isHomeHash()) { $("media").hidden = true; document.body.classList.remove("media-mode"); return; }   // app.js draws home
  const sec = section();
  document.body.classList.toggle("media-mode", sec !== "files");
  document.querySelectorAll("#sections .tab").forEach((t) => t.classList.toggle("active", t.dataset.sec === sec));
  $("media").hidden = sec === "files";
  document.querySelector(".content").hidden = sec !== "files";
  if (sec === "files") return;
  $("media").className = `media ${sec}`;
  $("media").replaceChildren(el("div", { className: "state loading", textContent: "Carregando biblioteca…" }));
  try {
    if (sec === "ai") return renderAI();   // no library to load
    const items = await library(KIND[sec]);
    RENDER[sec](items);
  } catch (e) {
    $("media").replaceChildren(el("div", { className: "state error", textContent: e.message }));
  }
}
addEventListener("hashchange", route);
addEventListener("drive:ready", route);   // after login / reload (app.js)
document.addEventListener("drive:ready", route);
$("search").addEventListener("input", () => {
  if (section() === "files") return;
  filter = $("search").value.trim().toLowerCase();
  const sec = section();
  if (cache[KIND[sec]]) RENDER[sec](cache[KIND[sec]]);
});
const matches = (items) => (filter ? items.filter((i) => `${i.path} ${i.title || ""} ${i.author || ""}`.toLowerCase().includes(filter)) : items);

// ---------------------------------------------------------------- cinema
const resumeKey = (it) => `drive.resume:${it.path}`;
const resume = (it) => { try { return JSON.parse(localStorage.getItem(resumeKey(it))); } catch { return null; } };
let queue = [];   // videos in the order of the row that was clicked

function poster(it, list) {
  const r = resume(it);
  const pct = r?.dur ? Math.min(100, (r.t / r.dur) * 100) : 0;
  return el("button", { className: "poster", title: it.name, onclick: () => play(it, list) },
    el("img", { src: thumbUrl(it), alt: "", loading: "lazy", onerror: (e) => e.target.remove() }),
    el("span", { className: "poster-play", textContent: "▶" }),
    el("span", { className: "poster-name", textContent: title(it.name) }),
    el("span", { className: "poster-meta", textContent: fmtSize(it.size) }),
    pct > 2 && pct < 97 ? el("span", { className: "poster-bar" }, el("i", { style: `width:${pct}%` })) : null);
}
const row = (label, items, sub) => items.length
  ? el("section", { className: "row" },
      el("h2", {}, label, sub ? el("small", { textContent: ` ${sub}` }) : null),
      el("div", { className: "row-scroll" }, ...items.map((it) => poster(it, items))))
  : null;

// ---- video cards (16:9, title under the picture). Names are cleaned for display only: the file keeps its name.
const YT_TAG = /\s*\[([A-Za-z0-9_-]{11})\]$/;
const EP = /\b[Ss](\d{1,2})\s*[Ee](\d{1,3})\b|\b(\d{1,2})x(\d{2,3})\b/;
function videoInfo(it) {
  const base = it.name.replace(/\.[^.]+$/, "");
  const yt = YT_TAG.exec(base)?.[1] || null;
  let name = title(base.replace(YT_TAG, "")) || base;
  const m = EP.exec(name);
  let season = null, episode = null, show = "";
  if (m) {
    season = +(m[1] || m[3]); episode = +(m[2] || m[4]);
    show = name.slice(0, m.index).replace(/[\s\-–·:]+$/, "").trim();
    name = name.slice(m.index + m[0].length).replace(/^[\s\-–·:]+/, "").trim() || `Episódio ${episode}`;
  }
  return { name, yt, season, episode, show };
}
const fmtLeft = (r) => { const left = Math.max(0, r.dur - r.t); return left >= 60 ? `faltam ${Math.round(left / 60)} min` : `faltam ${Math.round(left)} s`; };
function vcard(it, list) {
  const v = videoInfo(it), r = resume(it);
  const pct = r?.dur ? Math.min(100, (r.t / r.dur) * 100) : 0;
  const started = pct > 2 && pct < 97;
  const meta = started ? `${fmtLeft(r)} · ${fmtTime(r.dur)}` : `${folderLabel(folderOf(it), CINEMA_STORE)} · ${fmtSize(it.size)}`;
  return el("button", { className: "vcard", title: it.name, onclick: () => play(it, list) },
    el("span", { className: "vcard-thumb" },
      el("img", { src: thumbUrl(it), alt: "", loading: "lazy", onerror: (e) => e.target.remove() }),
      el("span", { className: "vcard-play", textContent: "▶" }),
      el("span", { className: "vcard-badges" },
        v.episode != null ? el("span", { className: "vbadge", textContent: `T${v.season} · E${v.episode}` }) : null,
        v.yt ? el("span", { className: "vbadge yt", textContent: "YouTube" }) : null),
      r?.dur && pct >= 97 ? el("span", { className: "vbadge seen", textContent: "✓ Visto" }) : null,
      started ? el("span", { className: "vcard-bar" }, el("i", { style: `width:${pct}%` })) : null),
    el("span", { className: "vcard-name", textContent: v.name }),
    el("span", { className: "vcard-meta", textContent: meta }));
}
const vrow = (label, items, sub, action = null) => items.length
  ? el("section", { className: "row vrow" },
      el("h2", {}, label, sub ? el("small", { textContent: ` ${sub}` }) : null, action),
      el("div", { className: "row-scroll" }, ...items.map((it) => vcard(it, items))))
  : null;
// Folder rows: a folder whose videos are episodes (S01E02 / 1x02) becomes a series row in episode order;
// loose files at the top of Vídeos are split into "Do YouTube" (downloaded here) and "Outros vídeos".
// a folder per site (Vídeos/pornhub.com, made by the downloads from other sites): one button moves it all to Private
const privateBtn = (f, list) => /\.[a-z]{2,}$/i.test(f.split("/").pop())
  ? el("button", { className: "secondary small-btn row-private", textContent: "🔒 Mover para Private", onclick: () => {
      if (confirm(`Mover os ${list.length} vídeos de “${f.split("/").pop()}” para a pasta Private?`)) toPrivate(list);
    } })
  : null;
function videoRows(items) {
  const out = [];
  const groups = [...groupBy(items)].sort((a, b) => b[1][0].mtime - a[1][0].mtime);
  for (const [f, list] of groups) {
    const eps = list.filter((i) => videoInfo(i).episode != null);
    if (eps.length >= 2 && eps.length >= list.length / 2) {
      const sorted = [...list].sort((a, b) => { const x = videoInfo(a), y = videoInfo(b);
        return ((x.season ?? 99) - (y.season ?? 99)) || ((x.episode ?? 999) - (y.episode ?? 999)) || a.name.localeCompare(b.name); });
      const seasons = new Set(eps.map((i) => videoInfo(i).season)).size;
      out.push(vrow(videoInfo(eps[0]).show || folderLabel(f, CINEMA_STORE), sorted,
        `Série · ${seasons > 1 ? `${seasons} temporadas · ` : ""}${list.length} episódios`));
      continue;
    }
    if (!f.includes("/")) {   // the section folder itself
      const yt = list.filter((i) => videoInfo(i).yt), rest = list.filter((i) => !videoInfo(i).yt);
      out.push(vrow("Do YouTube", yt, `${yt.length} ${yt.length > 1 ? "vídeos" : "vídeo"}`));
      out.push(vrow(groups.length > 1 ? "Outros vídeos" : folderLabel(f, CINEMA_STORE), rest, `${rest.length} ${rest.length > 1 ? "vídeos" : "vídeo"}`));
      continue;
    }
    out.push(vrow(folderLabel(f, CINEMA_STORE), list, `${list.length} ${list.length > 1 ? "vídeos" : "vídeo"}`, privateBtn(f, list)));
  }
  return out;
}

// ---------------------------------------------------------------- YouTube: paste a link, watch it here
// Only the 11-character video id is taken from the link and put into a fixed youtube-nocookie.com URL, so nothing
// typed by the user ever becomes markup or another site's address. The iframe sends its origin as referrer because
// YouTube refuses embeds without one (the Drive's own pages use no-referrer).
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
function youtubeId(text) {
  const s = String(text || "").trim();
  if (YT_ID.test(s)) return { id: s, start: 0 };
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = u.searchParams.get("v") || (/^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname) || [])[1];
  }
  if (!id || !YT_ID.test(id)) return null;
  const t = u.searchParams.get("t") || u.searchParams.get("start") || "";
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
  const start = m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  return { id, start };
}
// Any other site (Pornhub, Vimeo, ...): the link is only sent to the phone, which downloads it with yt-dlp after
// checking it (public hosts only). It is never put in markup or in an iframe; the video is watched from Vídeos.
function siteLink(text) {
  let u;
  const t = String(text || "").trim();
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return null; }
  return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? { url: u.href, host: u.hostname.replace(/^www\./, "") } : null;
}
// Sites with an official embed player: the video id is taken from the link, checked, and put into that site's fixed
// embed address (like YouTube above), so the video plays here in the Drive. Other sites: download, then watch in Vídeos.
const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const EMBED = [
  [/(^|\.)pornhub\.com$/, (u) => u.searchParams.get("viewkey") || (/^\/embed\/([^/]+)/.exec(u.pathname) || [])[1], (id) => `https://www.pornhub.com/embed/${id}`],
  [/(^|\.)xvideos\.com$/, (u) => (/^\/(?:video\.?|embedframe\/)([a-z0-9]+)/i.exec(u.pathname) || [])[1], (id) => `https://www.xvideos.com/embedframe/${id}`],
  [/(^|\.)xhamster\.com$/, (u) => (/^\/videos\/(?:[^/]*-)?([A-Za-z0-9]+)\/?$/.exec(u.pathname) || [])[1], (id) => `https://xhamster.com/xembed.php?video=${id}`],
  [/(^|\.)redtube\.com(\.br)?$/, (u) => (/^\/(\d+)/.exec(u.pathname) || [])[1] || u.searchParams.get("id"), (id) => `https://embed.redtube.com/?id=${id}`],
  [/(^|\.)vimeo\.com$/, (u) => (/^\/(?:video\/)?(\d+)/.exec(u.pathname) || [])[1], (id) => `https://player.vimeo.com/video/${id}?autoplay=1`],
  [/(^|\.)dailymotion\.com$/, (u) => (/^\/(?:embed\/)?video\/([a-z0-9]+)/i.exec(u.pathname) || [])[1], (id) => `https://www.dailymotion.com/embed/video/${id}?autoplay=1`],
];
function embedUrl(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  for (const [host, idOf, make] of EMBED) {
    if (!host.test(u.hostname)) continue;
    const id = idOf(u);
    return id && SAFE_ID.test(id) ? make(id) : null;
  }
  return null;
}
let ytCurrent = null;   // { id, start } of the video on screen, kept while the page re-renders

// Download / transcribe the video on screen: one job at a time on the phone (ytdl.py), we only poll its status
const YT_OPS = { mp4: ["⬇ MP4", "Baixando o vídeo", "Vídeo salvo"], mp3: ["⬇ MP3", "Baixando o áudio", "Áudio salvo"],
                 text: ["📝 Transcrever", "Transcrevendo", "Transcrição salva"] };
const YT_QUALITY = {
  mp4: [["360", "360p"], ["480", "480p"], ["720", "720p"], ["1080", "1080p"], ["best", "Máxima"]],
  mp3: [["128", "128 kbps"], ["192", "192 kbps"], ["320", "320 kbps"]],
};
const ytQ = (op) => localStorage.getItem(`drive.yt.q.${op}`) || { mp4: "720", mp3: "192" }[op];
function ytTools(v, closeBtn) {
  const status = el("div", { className: "yt-status" });
  const out = el("div", { className: "yt-out" });
  const bar = el("i");
  // pick what to get (MP4 / MP3 / transcript) and the quality, then press the one "Iniciar download" button
  const ops = Object.keys(YT_OPS).filter((op) => !v.url || op !== "text");   // no captions outside YouTube
  const LABEL = { mp4: "Vídeo (MP4)", mp3: "Áudio (MP3)", text: "Transcrição (texto)" };
  let pick = localStorage.getItem("drive.yt.op");
  if (!ops.includes(pick)) pick = "mp4";
  const kind = el("select", { className: "yt-kind", "aria-label": "O que baixar",
    onchange: () => { pick = kind.value; localStorage.setItem("drive.yt.op", pick); paintQ(); } },
    ...ops.map((op) => el("option", { value: op, textContent: LABEL[op], selected: op === pick })));
  const qsel = el("select", { className: "yt-kind", "aria-label": "Qualidade",
    onchange: () => localStorage.setItem(`drive.yt.q.${pick}`, qsel.value) });
  const paintQ = () => {
    qfield.hidden = !YT_QUALITY[pick];
    qsel.replaceChildren(...(YT_QUALITY[pick] || []).map(([val, label]) => el("option", { value: val, textContent: label, selected: val === ytQ(pick) })));
    startBtn.textContent = pick === "text" ? "📝 Iniciar transcrição" : "⬇ Iniciar download";
  };
  const startBtn = el("button", { className: "small-btn yt-start", onclick: () => run(pick) });
  const qfield = el("label", { className: "yt-field" }, el("span", { className: "muted small", textContent: "Qualidade" }), qsel);
  paintQ();
  const groups = [el("label", { className: "yt-field" }, el("span", { className: "muted small", textContent: "Formato" }), kind), qfield, startBtn];
  const busy = (on) => [kind, qsel, startBtn].forEach((b) => (b.disabled = on));
  const fileHref = (rel) => `/api/download?${new URLSearchParams({ store: "local", path: rel })}`;
  async function run(op) {
    busy(true);
    out.replaceChildren();
    status.className = "yt-status busy";
    status.replaceChildren(el("span", { textContent: `${YT_OPS[op][1]}…` }), el("span", { className: "yt-bar-track" }, bar));
    bar.style.width = "0%";
    try {
      const qual = YT_QUALITY[op] ? qsel.value : "";
      let r = await fetch(`/api/youtube?${new URLSearchParams({ op, ...(v.url ? { url: v.url } : { id: v.id }), q: qual })}`, { method: "POST", credentials: "same-origin" });
      let st = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(["bad video id", "bad url"].includes(st.error) ? "Link inválido" : st.error || r.statusText);
      while (st.state === "running") {
        await new Promise((ok) => setTimeout(ok, 1500));
        r = await fetch("/api/youtube", { credentials: "same-origin" });
        st = await r.json();
        const pct = Math.round(st.progress || 0);
        bar.style.width = `${pct}%`;
        status.firstChild.textContent = `${YT_OPS[op][1]}${st.title ? ` · ${st.title}` : ""} · ${st.stage || (op === "text" ? "buscando legenda" : `${pct}%`)}`;
      }
      if (st.state === "error") throw new Error(st.error);
      status.className = "yt-status ok";
      status.replaceChildren(el("span", { textContent: `✓ ${YT_OPS[op][2]} em ${st.result.split("/").slice(0, -1).join("/") || "Downloads"}` }),
        el("a", { className: "button secondary small-btn", href: fileHref(st.result), download: "", textContent: "Baixar no aparelho" }));
      if (op === "text") {
        const txt = await (await fetch(fileHref(st.result) + "&inline=1", { credentials: "same-origin" })).text();
        const copy = el("button", { className: "secondary small-btn", textContent: "Copiar texto",
          onclick: async () => { try { await navigator.clipboard.writeText(txt); copy.textContent = "Copiado ✓"; } catch { copy.textContent = "Não deu para copiar"; } } });
        out.replaceChildren(el("div", { className: "yt-out-head" }, el("b", { textContent: "Transcrição" }), copy),
          el("pre", { className: "yt-transcript", textContent: txt }));
      }
    } catch (e) {
      status.className = "yt-status error";
      status.replaceChildren(el("span", { textContent: `✕ ${e.message}` }));
    } finally { busy(false); }
  }
  return el("div", { className: "yt-tools" }, el("div", { className: "yt-actions" }, ...groups, closeBtn), status, out);
}
function youtubeBox() {
  const input = el("input", { type: "url", placeholder: "Cole um link do YouTube ou de outro site", inputMode: "url", autocomplete: "off",
    spellcheck: false, "aria-label": "Link de vídeo" });
  const msg = el("p", { className: "yt-msg muted small" });
  const stage = el("div", { className: "yt-stage" });
  // One video at a time, in one of two separate modes: "watch" (the site's player here) or "download" (MP4 / MP3
  // into Vídeos / Música). The buttons on top switch between them; nothing is downloaded unless you ask.
  const show = (v, mode) => {
    ytCurrent = v;
    if (!v) { stage.replaceChildren(); return; }
    const embed = v.url ? embedUrl(v.url) : `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0&modestbranding=1&playsinline=1${v.start ? `&start=${v.start}` : ""}`;
    mode = mode || v.mode || (embed ? "watch" : "download");
    v.mode = mode;
    const tab = (m, label) => el("button", { className: `small-btn ${mode === m ? "" : "secondary"}`, textContent: label,
      "aria-pressed": String(mode === m), onclick: () => show(v, m) });
    const keep = v.url ? el("button", { className: "secondary small-btn", textContent: "🔖 Guardar link", onclick: async () => {
      keep.disabled = true;
      try {
        const r = await fetch(`/api/links?${q({ url: v.url })}`, { method: "POST", credentials: "same-origin" });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error === "bad url" ? "Link inválido" : r.statusText);
        keep.textContent = "✓ Link guardado";
        loadLinks();
      } catch (e) { keep.disabled = false; keep.textContent = `✕ ${e.message}`; }
    } }) : null;
    const bar = el("div", { className: "yt-actions yt-modes" },
      embed ? tab("watch", "▶ Assistir") : null, tab("download", "⬇ Baixar"), keep,
      el("button", { className: "secondary small-btn yt-close", textContent: "✕ Fechar", onclick: () => { show(null); msg.textContent = ""; } }));
    const body = mode === "watch" && embed
      ? el("div", { className: "yt-frame" }, el("iframe", { src: embed, title: v.url ? `Vídeo de ${v.host}` : "Vídeo do YouTube", allowFullscreen: true,
          referrerPolicy: "strict-origin-when-cross-origin", allow: "autoplay; encrypted-media; picture-in-picture; fullscreen" }))
      : ytTools(v, null);
    const note = !embed ? el("p", { className: "muted small", textContent: `${v.host} não tem player para abrir aqui: baixe em MP4 e assista em Vídeos.` }) : null;
    stage.replaceChildren(...[v.url ? el("div", { className: "yt-site" }, el("b", { textContent: v.host }), el("span", { className: "muted small", textContent: ` ${v.url}` })) : null,
      bar, note, body].filter(Boolean));
  };
  const go = () => {
    const v = youtubeId(input.value) || siteLink(input.value);
    if (!v) { msg.textContent = input.value.trim() ? "Isso não parece um link de vídeo." : ""; msg.classList.add("error"); return; }
    msg.classList.remove("error"); msg.textContent = "";
    input.value = "";
    show(v);
    stage.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  input.addEventListener("paste", () => setTimeout(go, 0));   // pasting is enough
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  // links kept with "Guardar link" (drive.db, saved_links): open on the site, download, or remove
  const saved = el("div", { className: "yt-saved" });
  async function loadLinks() {
    try {
      const r = await fetch("/api/links", { credentials: "same-origin" });
      const links = r.ok ? (await r.json()).links : [];
      const byDomain = new Map();
      links.forEach((l) => (byDomain.get(l.domain || l.host) || byDomain.set(l.domain || l.host, []).get(l.domain || l.host)).push(l));
      saved.replaceChildren(...(links.length ? [el("h3", { textContent: "Links guardados" }), ...[...byDomain].flatMap(([dom, group]) => [
        el("h4", { className: "yt-domain", textContent: `${dom} · ${group.length}` }), ...group.map((l) => {
        const v = siteLink(l.url);
        return el("div", { className: "yt-link" },
          el("span", { className: "yt-link-url", title: l.url, textContent: `${l.host} · ${l.url}` }),
          embedUrl(l.url) ? el("button", { className: "secondary small-btn", textContent: "▶ Assistir", onclick: () => { show({ ...v }, "watch"); stage.scrollIntoView({ behavior: "smooth", block: "nearest" }); } }) : null,
          el("button", { className: "secondary small-btn", textContent: "⬇ Baixar", onclick: () => { show({ ...v }, "download"); stage.scrollIntoView({ behavior: "smooth", block: "nearest" }); } }),
          el("button", { className: "secondary small-btn", textContent: "✕", title: "Remover", onclick: async () => {
            await fetch(`/api/links?${q({ id: l.id })}`, { method: "DELETE", credentials: "same-origin" });
            loadLinks();
          } }));
      })])] : []));
    } catch { saved.replaceChildren(); }
  }
  loadLinks();
  if (ytCurrent) show(ytCurrent);
  return el("section", { className: "yt-box" },
    el("div", { className: "yt-bar" }, el("span", { className: "yt-logo", textContent: "▶" }), input,
      el("button", { textContent: "Assistir", onclick: go })),
    msg, stage, saved);
}

function renderCinema(all) {
  const items = matches(all);
  const root = $("media");
  if (!all.length) return root.replaceChildren(youtubeBox(), empty("🎬", "Nenhum vídeo ainda", "Coloque .mp4, .mkv ou .webm na pasta com o ícone de filme (Vídeos). Ou cole um link do YouTube (ou de outro site) acima."));
  if (!items.length) return root.replaceChildren(youtubeBox(), empty("🔍", "Nada encontrado", `Nenhum vídeo com “${filter}”.`));
  const unfinished = items.filter((i) => { const r = resume(i); return r && r.dur && r.t > 5 && r.t < r.dur * 0.97; })
    .sort((a, b) => resume(b).at - resume(a).at);
  const featured = unfinished[0] || items[0];
  const r = resume(featured);
  const fv = videoInfo(featured);
  const hero = el("section", { className: "hero" },
    el("img", { className: "hero-bg", src: thumbUrl(featured), alt: "", onerror: (e) => e.target.remove() }),
    el("div", { className: "hero-text" },
      el("span", { className: "kicker", textContent: unfinished[0] ? "Continue assistindo" : "Adicionado recentemente" }),
      el("h1", { textContent: fv.show ? `${fv.show}` : fv.name }),
      el("p", { className: "muted", textContent: [fv.show ? `T${fv.season} · E${fv.episode} · ${fv.name}` : folderLabel(folderOf(featured), CINEMA_STORE),
        fmtSize(featured.size), r?.dur ? `parou em ${fmtTime(r.t)} de ${fmtTime(r.dur)}` : ""].filter(Boolean).join(" · ") }),
      r?.dur ? el("span", { className: "hero-bar" }, el("i", { style: `width:${Math.min(100, (r.t / r.dur) * 100)}%` })) : null,
      el("div", { className: "hero-actions" },
        el("button", { textContent: r?.t > 5 ? "▶ Continuar" : "▶ Assistir", onclick: () => play(featured, items) }))));
  root.replaceChildren(...[hero, youtubeBox(),
    vrow("Continuar assistindo", unfinished),
    items.length > 4 ? vrow("Adicionados recentemente", items.slice(0, 12)) : null,
    ...videoRows(items)].filter(Boolean));   // skip empty rows (null)
}

function empty(icon, head, text) {
  return el("div", { className: "state empty" }, el("div", { className: "empty-icon", textContent: icon }), el("b", { textContent: head }), el("div", { textContent: text }));
}

// theater (fullscreen video)
const theater = $("theater"), video = $("theater-video");
let current = null, lastSave = 0;
function play(it, list) {
  queue = list;
  current = it;
  $("theater-title").textContent = title(it.name);
  video.src = fileUrl(it);
  $("theater-download").href = `/api/download?${q({ store: it.store || "local", path: it.path })}`;   // no inline: saves the file
  $("theater-download").setAttribute("download", it.name);
  const r = resume(it);
  video.onloadedmetadata = () => { if (r && r.t > 5 && r.t < video.duration * 0.97) video.currentTime = r.t; };
  pauseMusic();
  if (!theater.open) theater.showModal();
  video.play().catch(() => {});
}
function save() {
  if (!current || !video.duration) return;
  localStorage.setItem(resumeKey(current), JSON.stringify({ t: video.currentTime, dur: video.duration, at: Date.now() }));
}
video.addEventListener("timeupdate", () => { if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); } });
video.addEventListener("pause", save);
video.addEventListener("ended", () => { save(); nextVideo(); });
function nextVideo() {
  const i = queue.indexOf(current);
  if (i >= 0 && i < queue.length - 1) play(queue[i + 1], queue);
}
function closeTheater() {
  save();
  video.pause();
  video.removeAttribute("src");
  video.load();
  if (theater.open) theater.close();
  if (section() === "cinema") renderCinema(cache.video);   // refresh "continue watching"
}
$("theater-close").onclick = closeTheater;
$("theater-next").onclick = nextVideo;
// Compress the video that is open (720p H.264 copy next to it; the original stays)
const compressBtn = $("theater-compress");
let compressing = false;
compressBtn.onclick = async () => {
  if (compressing || !current) return;
  if (!confirm(`Comprimir “${title(current.name)}” para 720p?\nUma cópia nova será criada; o original fica. Pode demorar bastante no celular.`)) return;
  compressing = true;
  compressBtn.disabled = true;
  try {
    let r = await fetch(`/api/compress?${q({ store: current.store || "local", path: current.path })}`, { method: "POST", credentials: "same-origin" });
    let st = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(st.error || r.statusText);
    while (st.state === "running") {
      compressBtn.textContent = `${Math.round(st.progress || 0)}%`;
      await new Promise((ok) => setTimeout(ok, 2000));
      st = await (await fetch("/api/compress", { credentials: "same-origin" })).json();
    }
    if (st.state === "error") throw new Error(st.error);
    toastMsg(`Comprimido: ${fmtSize(st.before)} → ${fmtSize(st.after)}`);
    await library("video");
  } catch (e) {
    toastMsg(`Não deu para comprimir: ${e.message}`);
  } finally {
    compressing = false;
    compressBtn.disabled = false;
    compressBtn.textContent = "🗜";
  }
};
// 🔒 Move videos into the private folder (Private): Vídeos/<domain>/x.mp4 -> Private/<domain>/x.mp4. They leave the
// Vídeos page (private folders are never listed there). Every move can be undone from the message.
async function toPrivate(items) {
  const moved = [], failed = [];
  for (const it of items) {
    try {
      const r = await fetch(`/api/private?${q({ store: it.store || "local", path: it.path })}`, { method: "POST", credentials: "same-origin" });
      const st = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(st.error || r.statusText);
      moved.push(st);
    } catch (e) { failed.push(e.message); }
  }
  const redraw = async () => { const list = await library("video"); if (section() === "cinema") renderCinema(list); };
  if (moved.length) {
    toastMsg(`${moved.length === 1 ? "Vídeo movido" : `${moved.length} vídeos movidos`} para Private`, async () => {
      for (const m of moved) await fetch(`/api/move?${q({ store: "local", path: m.path, to: m.from })}`, { method: "POST", credentials: "same-origin" });
      toastMsg("Movimento desfeito", null, true);
      redraw();
    }, true);
  }
  if (failed.length) toastMsg(`Não deu para mover: ${failed[0]}`);
  await redraw();
}
$("theater-private").onclick = () => {
  if (!current) return;
  const it = current;
  closeTheater();
  toPrivate([it]);
};
theater.addEventListener("cancel", (e) => { e.preventDefault(); closeTheater(); });

// ---------------------------------------------------------------- music
const audio = $("audio");
let tracks = [], idx = -1, shuffle = false, repeat = false;
const cover = (name, cls = "cover") => el("div", { className: cls, style: `--h:${hue(name)}`, textContent: "♫" });

// Spotify-style: #/music = header + folder cards + every song; #/music/<folder> = that folder as an album page
const artUrl = (it) => `/api/thumb?${q({ store: "local", path: it.path, v: it.mtime })}`;
function art(it, seed, cls = "art") {   // album art from the file, or a gradient square with a note
  const box = el("span", { className: cls, style: `--h:${hue(seed)}` }, el("i", { textContent: "♫" }));
  if (it) {
    const img = el("img", { src: artUrl(it), alt: "", loading: "lazy", decoding: "async" });
    img.onerror = () => img.remove();
    box.append(img);
  }
  return box;
}
const musicFolder = () => decodeURIComponent((/^#\/music\/(.+)$/.exec(location.hash) || [])[1] || "");
const playBtn = (fn, label = "Tocar") => el("button", { className: "sp-play", title: label, "aria-label": label, textContent: "▶",
                                                        onclick: (e) => { e.stopPropagation(); fn(); } });
const ago = (s) => new Date(s * 1000).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" });

function trackTable(list, { showFolder = true } = {}) {
  return el("div", { className: "sp-tracks", role: "table" },
    el("div", { className: "sp-row sp-headrow", role: "row" },
      el("span", { className: "n", textContent: "#" }), el("span", { textContent: "Título" }),
      showFolder ? el("span", { className: "c-folder", textContent: "Pasta" }) : el("span", { className: "c-folder" }),
      el("span", { className: "c-date", textContent: "Adicionada" }), el("span", { className: "c-size", textContent: "Tamanho" })),
    ...list.map((it, n) => {
      const on = tracks[idx]?.path === it.path;
      return el("div", { className: `sp-row track${on ? " playing" : ""}`, role: "row", dataset: { path: it.path, n: n + 1 },
                         onclick: () => start(list, n) },   // one click / tap plays
        el("span", { className: "n", textContent: on ? "♪" : n + 1 }),
        el("span", { className: "sp-title" }, art(it, folderOf(it) || it.name, "art sm"),
          el("span", { className: "sp-tt" }, el("b", { textContent: title(it.name) }), el("small", { textContent: folderLabel(folderOf(it)) }))),
        el("span", { className: "c-folder", textContent: showFolder ? folderLabel(folderOf(it)) : "" }),
        el("span", { className: "c-date", textContent: ago(it.mtime) }),
        el("span", { className: "c-size", textContent: fmtSize(it.size) }),
        el("button", { className: "sp-rowplay", textContent: "▶", title: "Tocar", onclick: (e) => { e.stopPropagation(); start(list, n); } }));
    }));
}

function renderMusic(all) {
  const root = $("media");
  if (!all.length) return root.replaceChildren(empty("♫", "Nenhuma música ainda", "Coloque .mp3, .m4a, .flac ou .ogg na pasta com o ícone de música (Música). Segure um ícone na tela inicial para trocar."));
  const sort = (l) => [...l].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const folder = musicFolder();
  if (folder) {   // album page
    const list = sort(matches(all.filter((i) => folderOf(i) === folder)));
    const total = list.reduce((s, i) => s + i.size, 0);
    root.replaceChildren(
      el("header", { className: "sp-hero", style: `--h:${hue(folder)}` },
        art(list[0], folder, "art xl"),
        el("div", {},
          el("span", { className: "sp-kicker", textContent: "Pasta" }),
          el("h1", { textContent: folderLabel(folder) }),
          el("p", { textContent: `${list.length} músicas · ${fmtSize(total)}` }))),
      el("div", { className: "sp-actions" },
        playBtn(() => { shuffle = false; start(list, 0); }),
        el("button", { className: `sp-icon${shuffle ? " on" : ""}`, title: "Aleatório", textContent: "🔀", onclick: () => { shuffle = true; start(list, Math.floor(Math.random() * list.length)); } }),
        el("a", { className: "sp-back", href: "#/music", textContent: "‹ Música" })),
      list.length ? trackTable(list, { showFolder: false }) : empty("🔍", "Nada encontrado", `Nenhuma música com “${filter}”.`));
    return;
  }
  const items = sort(matches(all));
  const groups = [...groupBy(items)].sort((a, b) => folderLabel(a[0]).localeCompare(folderLabel(b[0])));
  const h = new Date().getHours();
  root.replaceChildren(
    el("header", { className: "sp-hero home", style: "--h:141" },
      art(null, "música", "art xl liked"),
      el("div", {},
        el("span", { className: "sp-kicker", textContent: h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite" }),
        el("h1", { textContent: "Música" }),
        el("p", { textContent: `${items.length} músicas · ${groups.length} ${groups.length === 1 ? "pasta" : "pastas"}` }))),
    el("div", { className: "sp-actions" },
      playBtn(() => { shuffle = false; start(items, 0); }, "Tocar tudo"),
      el("button", { className: `sp-icon${shuffle ? " on" : ""}`, title: "Aleatório", textContent: "🔀", onclick: () => { shuffle = true; start(items, Math.floor(Math.random() * items.length)); } })),
    groups.length > 1 || groups[0]?.[0] ? el("section", { className: "sp-section" },
      el("h2", { textContent: "Suas pastas" }),
      el("div", { className: "sp-cards" }, ...groups.map(([f, list]) =>
        el("a", { className: "sp-card", href: `#/music/${encodeURIComponent(f)}` },
          el("span", { className: "sp-card-art" }, art(sort(list)[0], f, "art"), playBtn(() => { shuffle = false; start(sort(list), 0); })),
          el("b", { textContent: folderLabel(f) }),
          el("small", { textContent: `${list.length} ${list.length === 1 ? "música" : "músicas"}` }))))) : null,
    el("section", { className: "sp-section" }, el("h2", { textContent: "Todas as músicas" }),
      items.length ? trackTable(items) : empty("🔍", "Nada encontrado", `Nenhuma música com “${filter}”.`)));
}

function start(list, i) { tracks = list; load(i); }
function load(i) {
  if (!tracks.length) return;
  idx = (i + tracks.length) % tracks.length;
  const it = tracks[idx];
  audio.src = fileUrl(it);
  audio.play().catch((err) => { if (err.name !== "AbortError") toastMsg(`Não consegui tocar “${title(it.name)}”`); });
  $("player").hidden = false;
  document.body.classList.add("has-player");
  $("player-title").textContent = title(it.name);
  $("player-sub").textContent = folderLabel(folderOf(it));
  $("player-art").replaceWith(Object.assign(art(it, folderOf(it) || it.name, "art player-art"), { id: "player-art" }));
  document.querySelectorAll(".track").forEach((li) => {
    const on = li.dataset.path === it.path;
    li.classList.toggle("playing", on);
    const n = li.querySelector(".n");
    if (n) n.textContent = on ? "♪" : li.dataset.n || "";
  });
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: title(it.name), artist: folderLabel(folderOf(it)) });
  }
}
const nextTrack = (d = 1) => load(shuffle && d > 0 ? Math.floor(Math.random() * tracks.length) : idx + d);
function pauseMusic() { audio.pause(); }
function toastMsg(text, undo = null, ok = false) {   // same look as app.js toasts; undo: shows a "Desfazer" button
  const t = el("div", { className: `toast ${ok ? "ok" : "error"}` }, el("span", { textContent: text }));
  if (undo) t.append(el("button", { className: "undo", textContent: "Desfazer", onclick: () => { t.remove(); undo(); } }));
  $("toasts").append(t);
  setTimeout(() => t.remove(), undo ? 9000 : 4000);
}
audio.addEventListener("error", () => { if (audio.getAttribute("src")) toastMsg("Formato de áudio não suportado neste navegador."); });

$("p-play").onclick = () => (audio.paused ? audio.play() : audio.pause());
$("p-next").onclick = () => nextTrack(1);
$("p-prev").onclick = () => (audio.currentTime > 3 ? (audio.currentTime = 0) : nextTrack(-1));
$("p-shuffle").onclick = () => { shuffle = !shuffle; $("p-shuffle").classList.toggle("on", shuffle); };
$("p-repeat").onclick = () => { repeat = !repeat; $("p-repeat").classList.toggle("on", repeat); };
$("p-close").onclick = () => { audio.pause(); audio.removeAttribute("src"); audio.load(); $("player").hidden = true; document.body.classList.remove("has-player"); tracks = []; idx = -1; };
$("p-vol").value = Math.round((Number(localStorage.getItem("drive.volume") ?? 1)) * 100);
audio.volume = $("p-vol").value / 100;
$("p-vol").oninput = () => { audio.volume = $("p-vol").value / 100; localStorage.setItem("drive.volume", String(audio.volume)); };
$("p-seek").oninput = () => { if (audio.duration) audio.currentTime = ($("p-seek").value / 1000) * audio.duration; };
audio.addEventListener("play", () => ($("p-play").textContent = "⏸"));
audio.addEventListener("pause", () => ($("p-play").textContent = "▶"));
audio.addEventListener("timeupdate", () => {
  $("p-cur").textContent = fmtTime(audio.currentTime);
  $("p-dur").textContent = fmtTime(audio.duration);
  if (audio.duration && document.activeElement !== $("p-seek")) $("p-seek").value = (audio.currentTime / audio.duration) * 1000;
});
audio.addEventListener("ended", () => { if (repeat && tracks.length === 1) { audio.currentTime = 0; audio.play(); } else nextTrack(1); });
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("nexttrack", () => nextTrack(1));
  navigator.mediaSession.setActionHandler("previoustrack", () => nextTrack(-1));
}
addEventListener("keydown", (e) => {
  if ($("app").hidden || e.target.closest("input, textarea") || theater.open || $("player").hidden) return;
  if (e.key === " " && section() !== "files") { e.preventDefault(); $("p-play").click(); }
});

// ---------------------------------------------------------------- sqlite
const fmtDate = (s) => new Date(s * 1000).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
function renderSqlite(all) {
  const items = matches(all).sort((a, b) => a.name.localeCompare(b.name));
  const root = $("media");
  const open = (it) => document.dispatchEvent(new CustomEvent("drive:opendb", { detail: it }));
  const card = (it, sub) => el("button", { className: `db-card${it.store === "app" ? " app-db" : ""}`, onclick: () => open(it) },
    el("span", { className: "db-ico", textContent: it.store === "app" ? "⚙" : "🗄" }),
    el("span", { className: "db-info" }, el("b", { textContent: it.name }), el("small", { className: "muted", textContent: sub })),
    el("span", { className: "muted", textContent: "Abrir ›" }));
  const system = { store: "app", path: "drive.db", name: "drive.db · banco do sistema" };
  const showSystem = !filter || "drive.db sistema".includes(filter);
  root.replaceChildren(
    el("header", { className: "music-head" },
      el("div", {}, el("h1", { textContent: "SQLite" }),
        el("p", { className: "muted", textContent: `${all.length + 1} ${all.length ? "bancos" : "banco"} · somente leitura: tabelas, estrutura e consultas SQL` }))),
    el("div", { className: "db-list" },
      showSystem ? card(system, "Senha, sessões, bloqueios de login e links de QR code. Hashes e tokens aparecem como NULL.") : null,
      ...items.map((it) => card(it, `${folderLabel(folderOf(it))} · ${fmtSize(it.size)} · ${fmtDate(it.mtime)}`))),
    !all.length ? el("p", { className: "muted db-hint", textContent: "Outros .db, .sqlite ou .sqlite3 enviados ao Drive aparecem aqui." }) : null,
    filter && !items.length && !showSystem ? empty("🔍", "Nada encontrado", `Nenhum banco com “${filter}”.`) : null);
}

// ---------------------------------------------------------------- books (Netflix-style library)
// Source: the Downloads folder(s) with the book icon (BOOKS). Rows: continue reading, recently added, then one row
// per subfolder. Covers: /api/cover (PDF first page, EPUB cover); without one, a typographic cover is drawn.
const coverUrl = (it) => `/api/cover?${q({ store: "local", path: it.path, v: it.mtime })}`;
const READ = "drive.read:";
const lastRead = (it) => Number(localStorage.getItem(READ + it.path)) || 0;
const fmtExt = (it) => it.name.split(".").pop().toUpperCase();
const prettyShelf = (f) => {
  const name = f.split("/").pop().replace(/(_ds|_sd|_ipds)*_bk$/i, "").replace(/_ds$/i, "").replace(/[_-]+/g, " ").trim();
  return name ? name[0].toUpperCase() + name.slice(1) : "Outros";
};
function dedupe(items) {   // "Book (2).pdf" next to "Book.pdf": keep one
  const seen = new Set();
  return items.filter((it) => {
    const k = folderOf(it) + "/" + it.name.replace(/\s*\(\d{1,2}\)(?=\.[^.]+$)/, "").toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function bookCover(it) {   // typographic cover underneath; the real one covers it when it loads
  const box = el("span", { className: "book-cover", style: `--h:${hue(it.title || it.name)}` },
    el("span", { className: "bc-title", textContent: it.title || title(it.name) }),
    it.author ? el("span", { className: "bc-author", textContent: it.author }) : null,
    el("span", { className: "bc-ext", textContent: fmtExt(it) }));
  const img = el("img", { src: coverUrl(it), alt: "", loading: "lazy", decoding: "async" });
  img.onerror = () => img.remove();
  img.onload = () => box.classList.add("has-img");
  box.append(img);
  return box;
}
function bookPoster(it) {
  return el("button", { className: "poster book", title: `${it.title}${it.author ? " · " + it.author : ""}`, onclick: () => openBook(it) },
    bookCover(it),
    lastRead(it) ? el("span", { className: "poster-bar" }, el("i", { style: "width:100%" })) : null);
}
const shelf = (label, items, sub) => items.length
  ? el("section", { className: "row" },
      el("h2", {}, label, sub ? el("small", { textContent: ` ${sub}` }) : null),
      el("div", { className: "row-scroll" }, ...items.map(bookPoster)))
  : null;

function renderBooks(all) {
  const root = $("media");
  const books = dedupe(all);
  const items = matches(books);
  if (!all.length) return root.replaceChildren(empty("📚", "Nenhum livro ainda", "Coloque PDF ou EPUB na pasta com o ícone de livro (BOOKS)."));
  if (!items.length) return root.replaceChildren(empty("🔍", "Nada encontrado", `Nenhum livro com “${filter}”.`));
  const reading = items.filter(lastRead).sort((a, b) => lastRead(b) - lastRead(a));
  const featured = reading[0] || items[Math.floor((Date.now() / 864e5) % items.length)];   // a different pick each day
  const base = folderOf(items[0]).split("/")[0];
  const hero = el("section", { className: "hero book-hero" },
    el("img", { className: "hero-bg", src: coverUrl(featured), alt: "", onerror: (e) => e.target.remove() }),
    el("div", { className: "hero-cover" }, bookCover(featured)),
    el("div", { className: "hero-text" },
      el("span", { className: "kicker", textContent: reading[0] ? "Continue lendo" : "Sugestão do dia" }),
      el("h1", { textContent: featured.title }),
      el("p", { className: "muted", textContent: [featured.author, featured.year, prettyShelf(folderOf(featured)), fmtExt(featured), fmtSize(featured.size)].filter(Boolean).join(" · ") }),
      el("div", { className: "hero-actions" },
        el("button", { textContent: readable(featured) ? "📖 Ler" : "⬇ Baixar para ler", onclick: () => readBook(featured) }),
        readable(featured) ? downloadBtn(featured) : null,
        el("button", { className: "secondary", textContent: "ⓘ Detalhes", onclick: () => openBook(featured) }))));
  const groups = [...groupBy(items)].map(([f, list]) => [f, list.sort((a, b) => a.title.localeCompare(b.title))])
    .sort((a, b) => prettyShelf(a[0]).localeCompare(prettyShelf(b[0])));
  root.replaceChildren(hero,
    el("div", { className: "lib-bar" },
      el("span", { className: "muted", textContent: `${books.length} livros · ${groups.length} estantes` }),
      base ? el("a", { className: "button secondary small", href: `#/local/${encodeURIComponent(base)}`, textContent: "📁 Ver arquivos" }) : null),
    shelf("Continuar lendo", reading.slice(0, 20)),
    shelf("Adicionados recentemente", [...items].sort((a, b) => b.mtime - a.mtime).slice(0, 15)),
    ...groups.map(([f, list]) => shelf(f.includes("/") ? prettyShelf(f) : "Avulsos", list, `${list.length}`)));
}

// Save the book file itself (no inline), for every format the Drive can also read online (PDF, EPUB)
const readable = (it) => /\.(pdf|epub)$/i.test(it.name);
const downloadBtn = (it) => el("a", { className: "button secondary", href: `/api/download?${q({ store: "local", path: it.path })}`, download: it.name, textContent: "⬇ Baixar" });

function readBook(it) {
  localStorage.setItem(READ + it.path, String(Date.now()));
  const name = it.name.toLowerCase();
  if (name.endsWith(".epub")) return openEpub(it);
  const url = `/api/download?${q({ store: "local", path: it.path, inline: name.endsWith(".pdf") ? 1 : "" })}`;
  if (name.endsWith(".pdf")) window.open(url, "_blank", "noopener");
  else location.href = url;   // MOBI and the rest: download, then open in a reader app
}

// ---- online EPUB reader. /api/epub/<b64 path>/!toc lists the chapters; each chapter is a same-origin iframe
// (server CSP: no scripts). Font size, theme and position (chapter + scroll) live in localStorage.
let epubDlg = null;
async function openEpub(it) {
  const id = btoa(unescape(encodeURIComponent(it.path))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const base = `/api/epub/${id}/`;
  let book;
  try {
    const r = await fetch(base + "!toc", { credentials: "same-origin" });
    if (!r.ok) throw new Error();
    book = await r.json();
  } catch { alert("Não foi possível abrir este EPUB."); return; }
  if (!book.spine.length) { alert("Este EPUB não tem capítulos."); return; }
  const KEY = "drive.epub." + it.path, PREF = "drive.epub.prefs";
  const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
  const prefs = { size: 110, theme: "sepia", ...JSON.parse(localStorage.getItem(PREF) || "{}") };
  let idx = Math.min(saved.i || 0, book.spine.length - 1);
  const THEMES = { light: ["#ffffff", "#1a1a1a"], sepia: ["#f4ecd8", "#3b2f1e"], dark: ["#121212", "#d8d8d8"] };

  epubDlg?.remove();
  epubDlg = el("dialog", { className: "epub-reader" });
  const frame = el("iframe", { className: "epub-frame", title: it.title });
  const sel = el("select", { className: "epub-toc", "aria-label": "Capítulos", onchange: () => go(+sel.value) },
    ...book.spine.map((s, i) => el("option", { value: i, textContent: `${i + 1}. ${s.title || "Capítulo " + (i + 1)}` })));
  const pos = el("span", { className: "muted small" });
  const save = () => {
    const d = frame.contentDocument?.scrollingElement;
    const max = d ? d.scrollHeight - d.clientHeight : 0;
    localStorage.setItem(KEY, JSON.stringify({ i: idx, y: max > 0 ? d.scrollTop / max : 0 }));
  };
  const style = () => {
    const d = frame.contentDocument;
    if (!d?.documentElement) return;
    const [bg, fg] = THEMES[prefs.theme];
    const set = (e, p, v) => e.style.setProperty(p, v, "important");
    set(d.documentElement, "background", bg);
    for (const e of [d.documentElement, ...d.querySelectorAll("body, body *")]) {
      if (e.tagName === "IMG" || e.tagName === "svg" || e.tagName === "image") continue;
      set(e, "color", fg);
      if (e !== d.documentElement) set(e, "background-color", "transparent");
    }
    set(d.documentElement, "font-size", prefs.size + "%");
    set(d.body, "max-width", "42em"); set(d.body, "margin", "0 auto"); set(d.body, "padding", "1.2rem 1rem 4rem");
    set(d.body, "line-height", "1.6"); set(d.body, "overflow-wrap", "anywhere");
    for (const i of d.querySelectorAll("img, svg")) { set(i, "max-width", "100%"); set(i, "height", "auto"); }
    frame.style.background = bg;
  };
  async function go(i, y = 0) {
    idx = Math.max(0, Math.min(i, book.spine.length - 1));
    sel.value = idx;
    pos.textContent = `${idx + 1} / ${book.spine.length}`;
    frame.onload = () => {
      style();
      const d = frame.contentDocument.scrollingElement;
      d.scrollTop = y * Math.max(0, d.scrollHeight - d.clientHeight);
      frame.contentDocument.addEventListener("scroll", () => { clearTimeout(go.t); go.t = setTimeout(save, 400); }, { passive: true });
      // links between chapters stay inside the reader
      frame.contentDocument.addEventListener("click", (e) => {
        const a = e.target.closest?.("a[href]");
        if (!a) return;
        const u = new URL(a.href, frame.contentWindow.location.href);
        if (u.origin !== location.origin || !u.pathname.startsWith(base)) { e.preventDefault(); return; }
        const n = book.spine.findIndex((s) => base + s.href.split("/").map(encodeURIComponent).join("/") === u.pathname);
        if (n >= 0 && !u.hash) { e.preventDefault(); go(n); }
      });
    };
    frame.src = base + book.spine[idx].href.split("/").map(encodeURIComponent).join("/");
    localStorage.setItem(KEY, JSON.stringify({ i: idx, y }));
  }
  const pref = (patch) => { Object.assign(prefs, patch); localStorage.setItem(PREF, JSON.stringify(prefs)); style(); };
  const themeBtn = el("button", { className: "icon-btn", title: "Tema", textContent: "◐", onclick: () => {
    const order = Object.keys(THEMES); pref({ theme: order[(order.indexOf(prefs.theme) + 1) % order.length] }); } });
  const close = () => { save(); epubDlg.close(); epubDlg.remove(); epubDlg = null; };
  epubDlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  epubDlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") go(idx + 1); else if (e.key === "ArrowLeft") go(idx - 1);
  });
  epubDlg.append(
    el("div", { className: "epub-bar" },
      el("button", { className: "icon-btn", title: "Fechar", textContent: "✕", onclick: close }),
      el("strong", { className: "epub-title", textContent: book.title || it.title }),
      sel,
      el("button", { className: "icon-btn", title: "Diminuir letra", textContent: "A−", onclick: () => pref({ size: Math.max(70, prefs.size - 10) }) }),
      el("button", { className: "icon-btn", title: "Aumentar letra", textContent: "A+", onclick: () => pref({ size: Math.min(220, prefs.size + 10) }) }),
      themeBtn),
    frame,
    el("div", { className: "epub-nav" },
      el("button", { className: "secondary", textContent: "← Anterior", onclick: () => go(idx - 1) }),
      pos,
      el("button", { className: "secondary", textContent: "Próximo →", onclick: () => go(idx + 1) })));
  document.body.append(epubDlg);
  epubDlg.showModal();
  go(idx, saved.y || 0);
}

let bookDlg = null;
function openBook(it) {
  if (!bookDlg) {
    bookDlg = el("dialog", { className: "modal book-detail" });
    bookDlg.addEventListener("click", (e) => { if (e.target === bookDlg) bookDlg.close(); });
    document.body.append(bookDlg);
  }
  const related = dedupe(cache.book || []).filter((b) => folderOf(b) === folderOf(it) && b.path !== it.path).slice(0, 12);
  bookDlg.replaceChildren(
    el("button", { className: "icon-btn bd-close", textContent: "✕", title: "Fechar", onclick: () => bookDlg.close() }),
    el("div", { className: "bd-top" },
      bookCover(it),
      el("div", { className: "bd-info" },
        el("span", { className: "kicker", textContent: prettyShelf(folderOf(it)) }),
        el("h2", { textContent: it.title }),
        it.author ? el("p", { className: "bd-author", textContent: it.author }) : null,
        el("p", { className: "muted", textContent: [it.year, fmtExt(it), fmtSize(it.size), lastRead(it) ? "aberto em " + new Date(lastRead(it)).toLocaleDateString("pt-BR") : ""].filter(Boolean).join(" · ") }),
        el("p", { className: "muted small", textContent: it.name }),
        el("div", { className: "hero-actions" },
          el("button", { textContent: readable(it) ? "📖 Ler" : "⬇ Baixar para ler", onclick: () => { readBook(it); bookDlg.close(); } }),
          readable(it) ? downloadBtn(it) : null))),
    related.length ? el("h3", { textContent: "Na mesma estante" }) : null,
    related.length ? el("div", { className: "row-scroll bd-related" }, ...related.map((b) => {
      const p = bookPoster(b); p.onclick = () => openBook(b); return p;
    })) : null);
  if (!bookDlg.open) bookDlg.showModal();
}

// ---------------------------------------------------------------- AI (chat, Bedrock via /api/ai, server.py + bedrock.py)
const chat = JSON.parse(sessionStorage.getItem("drive.chat") || "[]");
function renderAI() {
  const root = $("media");
  const log = el("div", { className: "ai-log", role: "log", "aria-live": "polite" });
  const say = (who, text) => { const p = el("div", { className: `ai-msg ${who}` }, el("p", { textContent: text })); log.append(p); return p; };
  if (!chat.length) say("bot", "Oi! Sou o agente do Galaxy.ops (Claude Haiku, via Bedrock). Pergunte o que quiser sobre o servidor ou qualquer outra coisa.");
  chat.forEach((m) => say(m.who, m.text));
  const input = el("textarea", { className: "ai-input", rows: 1, placeholder: "Escreva uma mensagem…", "aria-label": "Mensagem" });
  const sendBtn = el("button", { textContent: "Enviar" });
  // model picker: the list comes from the server (only models the AI key is allowed to call)
  const modelPick = el("select", { className: "ai-model", "aria-label": "Modelo de IA", title: "Escolher o modelo" });
  fetch("/api/ai/models", { credentials: "same-origin" }).then((r) => r.json()).then((d) => {
    const saved = localStorage.getItem("drive.ai.model");
    modelPick.replaceChildren(...d.models.map((m) => el("option", { value: m.id, textContent: m.label })));
    modelPick.value = d.models.some((m) => m.id === saved) ? saved : d.default;
    modelPick.disabled = d.models.length < 2;
    modelPick.title = d.models.length < 2 ? "Só este modelo está liberado para a chave da AI" : "Escolher o modelo";
  }).catch(() => modelPick.replaceChildren(el("option", { value: "", textContent: "Modelo padrão" })));
  modelPick.addEventListener("change", () => localStorage.setItem("drive.ai.model", modelPick.value));
  let busy = false;
  const send = async () => {
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    chat.push({ who: "me", text });
    say("me", text);
    log.scrollTop = log.scrollHeight;
    busy = true; sendBtn.disabled = true;
    const thinking = say("bot", modelPick.value === "kb:livros" ? "📚 Procurando nos livros… (o Llama do PC leva 1-2 min)" : "…");
    thinking.classList.add("thinking");
    try {
      const kb = modelPick.value === "kb:livros";
      const res = await fetch("/api/ai", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ model: modelPick.value || undefined, stream: kb || undefined,
          messages: chat.map((m) => ({ role: m.who === "me" ? "user" : "assistant", content: m.text })) }),
      });
      if (kb && res.ok && (res.headers.get("Content-Type") || "").startsWith("text/event-stream")) {
        // librarian: text arrives while the PC's llama writes it (server-sent events relayed by server.py)
        const p = thinking.querySelector("p");
        let text = "", buf = "", error = "";
        const reader = res.body.getReader(), dec = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
            if (!line.startsWith("data:")) continue;
            let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
            if (ev.t) { if (!text) thinking.classList.remove("thinking"); text += ev.t; p.textContent = text; }
            else if (ev.sources?.length) text += "\n\nFontes: " + ev.sources.map((s) => `${s.title} (p. ${s.page})`).join("; ");
            else if (ev.error) error = ev.error;
            p.textContent = text || p.textContent;
            log.scrollTop = log.scrollHeight;
          }
        }
        if (!text) throw new Error(error || "o bibliotecário não respondeu");
        chat.push({ who: "bot", text });
        if (error) say("bot", `⚠ ${error}`).classList.add("err");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 401 ? "Sessão expirada, entre de novo" : data.error || `erro ${res.status}`);
      thinking.remove();
      chat.push({ who: "bot", text: data.reply });
      say("bot", data.reply);
    } catch (err) {
      thinking.remove();
      say("bot", `⚠ ${err.message}`).classList.add("err");
    } finally {
      busy = false; sendBtn.disabled = false;
      sessionStorage.setItem("drive.chat", JSON.stringify(chat.slice(-30)));
      log.scrollTop = log.scrollHeight;
      input.focus();
    }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  root.replaceChildren(el("div", { className: "ai-page" },
    el("header", { className: "ai-head" }, el("span", { className: "ai-badge", textContent: "✦" }),
      el("div", {}, el("h1", { textContent: "AI" }), el("p", { className: "muted", textContent: "Agente do Galaxy.ops · via Bedrock" })), modelPick),
    log,
    el("form", { className: "ai-form", onsubmit: (e) => { e.preventDefault(); send(); } }, input, sendBtn)));
  log.scrollTop = log.scrollHeight;
  setTimeout(() => input.focus(), 0);
}
