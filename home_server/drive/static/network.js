// "Rede": who is on the home network (nmap on the phone, /api/net/*, inventory in SQLite).
// A "Rede" icon on the home screen opens this panel: devices with name, IP, MAC, manufacturer and open ports,
// a scan button, and a label you can set per device. Only the home network can be scanned (enforced by the server).
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const { dataset, ...rest } = props;           // dataset is read-only in the DOM: copy its keys
  const n = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(n.dataset, dataset);
  n.append(...kids.filter((k) => k != null));
  return n;
};
const q = (o) => new URLSearchParams(o).toString();

async function api(method, url) {
  const res = await fetch(url, { method, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const GLOBE = '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>';
const svg = (inner) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = inner;   // constant markup only
  return s;
};

const st = { hosts: [], net: "", nmap: true, scans: [], busy: false, timer: null, error: "" };
let dlg;

function ago(ts) {
  if (!ts) return "nunca";
  const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}

function displayName(h) { return h.label || h.hostname || (h.vendor && !h.vendor.startsWith("MAC privado") ? h.vendor : "") || "Dispositivo sem nome"; }

function guessKind(h) {
  const ports = h.ports.map((p) => p.port);
  if (ports.includes(53) || (ports.includes(80) && h.ip.endsWith(".1"))) return "📡";   // router
  if (ports.includes(22) || ports.includes(3389) || ports.includes(8022)) return "🖥️";   // computer / server
  if (h.vendor.startsWith("MAC privado")) return "📱";   // phones and tablets randomize their MAC
  if (/amazon|google|apple|samsung|lg |sony|roku/i.test(h.vendor)) return "📺";
  return "🔌";
}

function build() {
  if (dlg) return;
  dlg = el("dialog", { className: "modal netview", id: "netview" });
  dlg.innerHTML = `
    <header>
      <div><h2>Rede</h2><span id="net-sub" class="muted"></span></div>
      <div class="net-actions">
        <button id="net-alerts" class="secondary" title="Mensagens que o Telegram recebeu (só leitura)">Alertas</button>
        <button id="net-access" class="secondary" title="Quem pode usar o Drive e o SSH">Acesso</button>
        <button id="net-scan">Escanear agora</button>
        <button id="net-ports" class="secondary" title="Também procura portas abertas nos dispositivos (mais lento)">Com portas</button>
        <button id="net-close" class="icon-btn" title="Fechar (Esc)" aria-label="Fechar">✕</button>
      </div>
    </header>
    <div id="net-status" class="net-status" hidden></div>
    <div id="net-list" class="net-list"></div>
    <div id="net-acl" class="net-list" hidden></div>
    <div id="net-log" class="net-list" hidden></div>`;
  document.body.append(dlg);
  $("net-scan").onclick = () => scan("discover");
  $("net-ports").onclick = () => scan("quick");
  $("net-close").onclick = () => dlg.close();
  $("net-access").onclick = () => show($("net-acl").hidden ? "access" : "devices");
  $("net-alerts").onclick = () => show($("net-log").hidden ? "alerts" : "devices");
  dlg.addEventListener("close", () => clearTimeout(st.timer));
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

function setStatus(text, kind = "") {
  const s = $("net-status");
  s.hidden = !text;
  s.className = `net-status ${kind}`;
  s.textContent = text || "";
}

async function refresh() {
  try {
    const r = await api("GET", "/api/net/hosts");
    Object.assign(st, { hosts: r.hosts, net: r.network, nmap: r.nmap, scans: r.scans });
    if (!r.nmap) setStatus("nmap não está instalado no celular (pkg install nmap).", "error");
    else if (!r.network) setStatus("Não achei a rede: o celular está no Wi-Fi?", "error");
    else if (!st.busy) setStatus("");
  } catch (e) { setStatus(e.message, "error"); }
  render();
}

function render() {
  const online = st.hosts.filter((h) => h.online).length;
  const last = st.scans.find((s) => s.status === "done");
  $("net-sub").textContent = st.net ? `${st.net} · ${online} online · ${st.hosts.length} conhecidos · último scan ${ago(last?.finished)}` : "";
  $("net-scan").disabled = $("net-ports").disabled = st.busy || !st.nmap;
  $("net-scan").textContent = st.busy ? "Escaneando…" : "Escanear agora";
  const sorted = [...st.hosts].sort((a, b) => b.online - a.online || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  $("net-list").replaceChildren(...(sorted.length ? sorted.map(card)
    : [el("div", { className: "net-empty" }, el("div", { className: "net-empty-icon" }, svg(GLOBE)),
         el("p", { textContent: "Nenhum dispositivo ainda." }), el("p", { className: "muted", textContent: "Toque em “Escanear agora” para ver quem está na sua rede." }))]));
}

function card(h) {
  const name = el("button", { className: "net-name", title: "Dar um nome a este dispositivo", textContent: displayName(h) });
  name.onclick = () => editLabel(h, name);
  const chips = h.ports.slice(0, 8).map((p) => el("span", { className: "net-port", title: p.product || "", textContent: `${p.port}${p.service ? " " + p.service : ""}` }));
  return el("article", { className: `net-card${h.online ? "" : " offline"}` },
    el("span", { className: "net-avatar", textContent: guessKind(h) }),
    el("div", { className: "net-main" },
      el("div", { className: "net-top" }, el("i", { className: `net-dot ${h.online ? "on" : "off"}`, title: h.online ? "Online" : "Offline" }), name),
      el("div", { className: "net-meta" },
        el("span", { className: "net-ip", textContent: h.ip }),
        el("span", { className: "net-mac", textContent: h.mac || "MAC desconhecido" }),
        h.vendor ? el("span", { className: "muted", textContent: h.vendor }) : null,
        h.hostname && h.label ? el("span", { className: "muted", textContent: h.hostname }) : null),
      chips.length ? el("div", { className: "net-ports" }, ...chips) : null),
    el("div", { className: "net-side" },
      el("span", { className: "muted", textContent: h.online ? "online" : `visto ${ago(h.last_seen)}` }),
      h.online ? el("button", { className: "secondary small-btn", textContent: "Portas", title: "Identificar os serviços deste dispositivo", onclick: () => scan("services", h.ip) }) : null));
}

function editLabel(h, btn) {
  const input = el("input", { className: "net-edit", value: h.label || "", placeholder: displayName(h), maxLength: 60, ariaLabel: "Nome do dispositivo" });
  btn.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save && input.value.trim() !== (h.label || "")) {
      try { await api("POST", `/api/net/label?${q({ ip: h.ip, label: input.value.trim() })}`); } catch (e) { setStatus(e.message, "error"); }
      await refresh();
    } else render();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") finish(true); else if (e.key === "Escape") { e.stopPropagation(); finish(false); } });
  input.addEventListener("blur", () => finish(true));
}

async function scan(profile, target = "") {
  if (st.busy) return;
  st.busy = true;
  render();
  setStatus(profile === "discover" ? "Procurando dispositivos na rede… (uns 5 segundos)"
          : profile === "quick" ? "Procurando dispositivos e portas abertas… (até 1 minuto)" : `Identificando serviços em ${target}…`, "busy");
  try {
    const job = await api("POST", `/api/net/scan?${q({ profile, ...(target ? { target } : {}) })}`);
    await new Promise((resolve) => {
      const tick = async () => {
        try {
          const s = await api("GET", `/api/net/scan?${q({ id: job.id })}`);
          if (s.status === "running") return void (st.timer = setTimeout(tick, 1000));
          if (s.status === "error") setStatus(`O scan falhou: ${s.error || "erro"}`, "error");
          else if (s.new?.length) setStatus(`Novo dispositivo na rede: ${s.new.join(", ")}`, "warn");
          resolve();
        } catch (e) { setStatus(e.message, "error"); resolve(); }
      };
      tick();
    });
  } catch (e) {
    setStatus(e.message === "a scan is already running" ? "Já tem um scan em andamento." : e.message.startsWith("wait ") ? "Espere uns segundos e tente de novo." : e.message, "error");
  } finally {
    st.busy = false;
    await refresh();
  }
}

// One view at a time: devices (default), Acesso (accessBox from app.js) or Alertas (Telegram log, read-only)
function show(view) {
  $("net-list").hidden = view !== "devices";
  $("net-acl").hidden = view !== "access";
  $("net-log").hidden = view !== "alerts";
  $("net-access").textContent = view === "access" ? "Dispositivos" : "Acesso";
  $("net-access").title = view === "access" ? "Voltar para a lista de dispositivos" : "Quem pode usar o Drive e o SSH";
  $("net-alerts").textContent = view === "alerts" ? "Dispositivos" : "Alertas";
  $("net-alerts").title = view === "alerts" ? "Voltar para a lista de dispositivos" : "Mensagens que o Telegram recebeu (só leitura)";
  if (view === "access") $("net-acl").replaceChildren(window.DriveAccess ? window.DriveAccess() : el("p", { className: "error", textContent: "Acesso indisponível" }));
  if (view === "alerts") loadAlerts();
}
const showAccess = (on) => show(on ? "access" : "devices");

// Telegram log: what the Lambda sent (wrong patterns, lockouts, cofre, new devices). Text only, never HTML.
const ALERT_KIND = [["🔒", "lock"], ["⚠", "warn"], ["🔐", "vault"], ["📡", "net"], ["🔑", "key"], ["✅", "ok"]];
async function loadAlerts() {
  const box = $("net-log");
  box.replaceChildren(el("p", { className: "muted small", textContent: "Carregando alertas…" }));
  let data;
  try {
    const r = await fetch("/api/alerts?limit=100", { credentials: "same-origin" });
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 503 ? "Não deu para falar com a AWS agora. Tente de novo." : data.error || r.statusText);
  } catch (e) { return box.replaceChildren(el("p", { className: "error", textContent: e.message })); }
  const list = data.alerts || [];
  const head = el("div", { className: "log-head" },
    el("span", { className: "muted small", textContent: list.length ? `${list.length} mensage${list.length === 1 ? "m" : "ns"} · últimos 90 dias · só leitura` : "" }),
    el("button", { className: "secondary small-btn", textContent: "Atualizar", onclick: loadAlerts }));
  if (!list.length) return box.replaceChildren(head, el("div", { className: "net-empty", textContent: "Nenhum alerta enviado ainda." }));
  let day = "";
  const rows = [];
  for (const a of list) {
    const d = new Date(a.ts * 1000);
    const label = d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
    if (label !== day) { day = label; rows.push(el("h3", { className: "log-day", textContent: label })); }
    const [title, ...rest] = a.text.split("\n");
    const kind = (ALERT_KIND.find(([e]) => title.startsWith(e)) || [, "info"])[1];
    rows.push(el("article", { className: `log-item log-${kind}` },
      el("div", { className: "log-top" },
        el("b", { textContent: title.replace(/^Galaxy\.ops:\s*/, "").replace(/(\S+)\s+Galaxy\.ops:\s*/, "$1 ") }),
        el("time", { className: "muted small", dateTime: d.toISOString(), textContent: d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) })),
      rest.length ? el("p", { className: "log-text", textContent: rest.join("\n") }) : null,
      a.sent ? null : el("span", { className: "tag bad", textContent: "não entregue no Telegram" })));
  }
  box.replaceChildren(head, ...rows);
}

async function open() {
  build();
  show("devices");
  if (!dlg.open) dlg.showModal();
  $("net-list").tabIndex = -1;
  $("net-list").focus({ preventScroll: true });   // no focus ring on the scan button when the panel opens
  await refresh();
  if (!st.hosts.length && st.nmap && st.net) scan("discover");   // first time: look right away
}

// ---------------------------------------------------------------- home screen icon
function addIcon() {
  const grid = $("home-grid");
  if (!grid || grid.querySelector("[data-net]")) return;
  const tile = el("button", { className: "app", dataset: { net: "1" }, onclick: open },
    el("span", { className: "app-icon hue-sky" }, svg(GLOBE)), el("span", { className: "app-label", textContent: "Rede" }));
  const last = grid.lastElementChild;   // keep "Sair" last
  last ? last.before(tile) : grid.append(tile);
}
const grid = $("home-grid");
if (grid) {
  new MutationObserver(addIcon).observe(grid, { childList: true });
  addIcon();
}
