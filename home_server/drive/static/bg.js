// three.js backgrounds (one module per animation in ./backgrounds/, see its README.md).
//   Login screen: "radar", desktop only (phones and low-power devices get the plain CSS gradient, three.js is not
//   even downloaded there).
//   Home screen: the animation chosen in Configurações (app.js sets body.home-anim + data-home-anim="<id>").
//   With a wallpaper too (body.has-wallpaper) it is drawn over the photo: transparent clear colour, no fog.
//   This one also runs on phones, lighter (fewer objects, pixel ratio 1), because the user asked for it.
// Stops when nothing needs it (other pages, hidden tab). Colours follow the theme ("drive:theme" event).
const phone = matchMedia("(pointer: coarse), (max-width: 800px)").matches;
const lowPower = (navigator.hardwareConcurrency || 8) <= 2 || navigator.connection?.saveData;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = document.getElementById("bg");
const body = document.body;

let THREE = null, renderer = null, current = null, currentId = null, loading = null;
const mouse = { x: 0, y: 0 };
let last = 0, t0 = 0;

// which animation the page wants right now (null = none)
function wanted() {
  if (!canvas || document.hidden) return null;
  const b = body.classList;
  if (!b.contains("logged-in")) return phone || lowPower ? null : "radar";
  if (b.contains("home-mode") && b.contains("home-anim")) return /^[a-z0-9-]{1,40}$/.test(body.dataset.homeAnim || "") ? body.dataset.homeAnim : null;
  return null;
}

function palette() {
  const css = getComputedStyle(document.documentElement);
  const c = (name, fallback) => new THREE.Color((css.getPropertyValue(name) || fallback).trim() || fallback);
  return { SAGE: c("--muted", "#86938c"), SAGE_DIM: c("--surface-3", "#3a4542"), ORANGE: c("--accent", "#ff7a1a"),
           BG: c("--bg", "#1c2321"), GRID2: c("--surface-2", "#313b38"), EMBER: c("--accent-2", "#ff9447") };
}

function dispose(scene) {
  scene.traverse((o) => {
    o.geometry?.dispose();
    [].concat(o.material || []).forEach((m) => m.dispose());
  });
}

function resize() {
  if (!renderer) return;
  renderer.setSize(innerWidth, innerHeight, false);
  if (current) { current.camera.aspect = innerWidth / innerHeight; current.camera.updateProjectionMatrix(); }
}

function frame(now) {
  const t = (now - t0) / 1000, dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  current.update(t, dt, mouse);
  renderer.render(current.scene, current.camera);
}

async function load(id) {
  THREE ??= await import("three");
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !phone, powerPreference: "low-power" });
    renderer.setPixelRatio(phone ? 1 : Math.min(devicePixelRatio, 1.5));
    addEventListener("resize", resize);
  }
  const v = body.dataset.homeAnimV ? `?v=${encodeURIComponent(body.dataset.homeAnimV)}` : "";
  const mod = await import(`./backgrounds/${id}.js${id === body.dataset.homeAnim ? v : ""}`);
  const P = palette();
  const next = mod.create(THREE, P, { light: phone || lowPower });
  if (current) dispose(current.scene);
  current = next;
  currentId = id;
  current.fog = current.scene.fog;   // kept to restore it after an overlay
  overlay = null;
  resize();
}

// over a wallpaper: see-through background and no fog (fog would paint the far half in the theme colour)
let overlay = null;
function setOverlay(on) {
  if (!current || overlay === on) return;
  overlay = on;
  current.scene.fog = on ? null : current.fog;
  renderer.setClearColor(palette().BG, on ? 0 : 1);
  current.scene.traverse((o) => [].concat(o.material || []).forEach((m) => { m.needsUpdate = true; }));   // fog on/off = new shader
}

async function update() {
  const id = wanted();
  if (!id) { renderer?.setAnimationLoop(null); return; }
  if (id !== currentId) {
    renderer?.setAnimationLoop(null);
    const job = (loading = load(id).catch((e) => { console.warn("background", id, e); currentId = null; }));
    await job;
    if (job !== loading || wanted() !== id || currentId !== id) return;   // something changed while loading
  }
  setOverlay(body.classList.contains("logged-in") && body.classList.contains("has-wallpaper"));
  if (!body.classList.contains("has-3d")) body.classList.add("has-3d");   // add() rewrites the attribute even when present: the observer would loop
  if (reduceMotion) { last = t0 = performance.now(); frame(t0); renderer.setAnimationLoop(null); }
  else { last = t0 = t0 || performance.now(); renderer.setAnimationLoop(frame); }
}

if (canvas) {
  addEventListener("pointermove", (e) => { mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; });
  addEventListener("drive:theme", () => {
    if (!current) return;
    const P = palette();
    current.retheme?.(P);
    current.fog = current.scene.fog || current.fog;
    if (overlay) current.scene.fog = null;
    renderer.setClearColor(P.BG, overlay ? 0 : 1);
  });
  new MutationObserver(update).observe(body, { attributes: true, attributeFilter: ["class", "data-home-anim"] });
  document.addEventListener("visibilitychange", update);
  update();
}
