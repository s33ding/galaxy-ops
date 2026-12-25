// Top bar as a carousel: the tabs, folders and action buttons live in ONE horizontal row that scrolls
// (swipe, mouse wheel, drag, ‹ › arrows) with snapping and faded edges, instead of wrapping onto a second line.
// It only moves existing nodes into a wrapper, so every id and listener of app.js keeps working.
const bar = document.querySelector(".topbar");
if (bar) {
  const actions = bar.querySelector(".actions");
  const parts = ["#sections", "#stores"].map((s) => bar.querySelector(s)).filter(Boolean);
  const search = bar.querySelector(".search");
  const rail = document.createElement("div");
  rail.className = "rail";
  rail.setAttribute("role", "toolbar");
  rail.setAttribute("aria-label", "Menu");
  parts.forEach((p) => rail.append(p));
  const wrap = document.createElement("div");
  wrap.className = "rail-wrap";
  const mk = (cls, label, text) => Object.assign(document.createElement("button"), { type: "button", className: `rail-arrow ${cls}`, textContent: text, title: label, ariaLabel: label });
  const prev = mk("prev", "Para trás", "‹"), next = mk("next", "Para frente", "›");
  wrap.append(prev, rail, next);
  (search || bar.lastElementChild).before(wrap);

  // desktop: action buttons ride at the end of the carousel; phones: they stay fixed at the top right
  const phone = matchMedia("(max-width: 700px), (pointer: coarse) and (max-width: 900px)");
  const place = () => {
    if (!actions) return;
    if (phone.matches) wrap.before(actions);
    else rail.append(actions);
    requestAnimationFrame(update);
  };
  phone.addEventListener("change", place);

  const update = () => {
    const max = rail.scrollWidth - rail.clientWidth;
    wrap.classList.toggle("can-prev", rail.scrollLeft > 4);
    wrap.classList.toggle("can-next", rail.scrollLeft < max - 4);
  };
  const by = (dir) => rail.scrollBy({ left: dir * Math.max(160, rail.clientWidth * 0.7), behavior: "smooth" });
  prev.onclick = () => by(-1);
  next.onclick = () => by(1);
  rail.addEventListener("scroll", update, { passive: true });
  new ResizeObserver(update).observe(rail);
  new MutationObserver(() => { update(); reveal(); }).observe(rail, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });

  // mouse wheel (vertical) scrolls the row sideways when it overflows
  rail.addEventListener("wheel", (e) => {
    if (rail.scrollWidth <= rail.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    rail.scrollLeft += e.deltaY;
  }, { passive: false });

  // drag with the mouse (touch already scrolls natively)
  let drag = null;
  rail.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || rail.scrollWidth <= rail.clientWidth) return;
    drag = { x: e.clientX, left: rail.scrollLeft, moved: false };
  });
  addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 5) { drag.moved = true; rail.classList.add("dragging"); }
    if (drag.moved) rail.scrollLeft = drag.left - dx;
  });
  addEventListener("pointerup", () => {
    if (drag?.moved) addEventListener("click", (e) => e.stopPropagation(), { capture: true, once: true });   // not a click
    drag = null;
    rail.classList.remove("dragging");
  });

  // keep the active tab in view
  function reveal() {
    const a = rail.querySelector(".tab.active");
    if (!a) return;
    const r = rail.getBoundingClientRect(), t = a.getBoundingClientRect();
    if (t.left < r.left + 40 || t.right > r.right - 40) rail.scrollBy({ left: t.left - r.left - r.width / 2 + t.width / 2, behavior: "smooth" });
  }
  // arrow keys inside the row move focus between buttons
  rail.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const items = [...rail.querySelectorAll("a[href], button")].filter((n) => !n.hidden && n.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length].focus();
  });
  rail.addEventListener("focusin", (e) => e.target.scrollIntoView?.({ inline: "nearest", block: "nearest", behavior: "smooth" }));

  place();
  update();
  setTimeout(() => { update(); reveal(); }, 400);
}
