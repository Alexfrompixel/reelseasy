// Motion for the page. Inlined at the end of <body> as it is, so it runs before first paint settles.
(() => {
  const root = document.documentElement;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // One move failing must not stop the others.
  const safe = (fn) => { try { fn(); } catch (error) { console.error(error); } };

  // Without IntersectionObserver the page stays as written: everything visible, nothing moving on scroll.
  if (!("IntersectionObserver" in window) || !window.matchMedia) return;

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const small = matchMedia("(max-width: 900px)");

  // Arrival on scroll. The "js" class hides .rise elements, so it is only set once the observer that shows them exists.
  function reveal() {
    const seen = new IntersectionObserver((entries) => {
      let n = 0;
      for (const entry of entries) {
        const passed = entry.boundingClientRect.bottom < 0; // already above the screen: show it without waiting
        if (!entry.isIntersecting && !passed) continue;
        if (entry.isIntersecting) entry.target.style.setProperty("--d", Math.min(n++, 6) * 70 + "ms");
        entry.target.classList.add("in");
        seen.unobserve(entry.target);
      }
    }, { rootMargin: "0px 0px -10% 0px" });
    root.classList.add("js");
    $$(".rise").forEach((el) => seen.observe(el));
  }
  try { reveal(); } catch (error) { root.classList.remove("js"); console.error(error); return; }

  // Header: larger and lighter at the very top, tight once the page has moved. The link of the section in the
  // middle of the screen is lit. The button turns white once the hero button has scrolled away, and goes quiet
  // again while the waiting list (with its own white button) is on screen: one white button at a time.
  const nav = $(".nav");
  const go = nav && $(".go", nav);
  const heroCta = $("#hero-cta");
  const spyLinks = nav ? $$("[data-spy]", nav).map((a) => ({ a, section: document.getElementById(a.dataset.spy) })).filter((l) => l.section) : [];
  const waitlist = document.getElementById("waitlist");
  function header() {
    if (!nav) return;
    const vh = window.innerHeight, scrolled = window.scrollY > 24;
    nav.classList.toggle("scrolled", scrolled);
    for (const { a, section } of spyLinks) {
      const r = section.getBoundingClientRect();
      const here = scrolled && r.top < vh * 0.5 && r.bottom > vh * 0.45;
      a.classList.toggle("on", here);
      if (here) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
    }
    if (go) {
      const past = !!heroCta && heroCta.getBoundingClientRect().bottom < 70;
      const w = waitlist && waitlist.getBoundingClientRect();
      const atForm = !!w && w.top < vh && w.bottom > 0;
      go.classList.toggle("lit", past && !atForm);
    }
  }

  // The editor picture: tilted back and a little small below the fold, flat and full size by the middle of the screen.
  // Linked to the scroll position and computed on load too, so it never depends on a scroll event having happened.
  const stage = $(".hero .stage");
  const pageTop = (el) => { let y = 0; for (let n = el; n; n = n.offsetParent) y += n.offsetTop; return y; };
  function flatten() {
    if (!stage) return;
    const vh = window.innerHeight;
    let p = 1;
    if (!calm.matches && vh <= 2000) {
      const top = pageTop(stage) - window.scrollY;
      const end = Math.max(vh * 0.08, (vh - stage.offsetHeight) / 2); // where its top is when its middle reaches the middle of the screen
      p = clamp((vh - top) / Math.max(1, vh - end), 0, 1);
    }
    if (p >= 1) { if (stage.style.transform) stage.style.transform = ""; return; }
    const left = (1 - p) * (1 - p), light = small.matches; // lighter on phones
    stage.style.transform = `perspective(1600px) rotateX(${(left * (light ? 11 : 22)).toFixed(2)}deg) scale(${(1 - left * (light ? 0.06 : 0.1)).toFixed(4)})`;
  }

  // How it works: four steps that follow the scroll. The block sticks in the middle of the window for 1760px
  // (440px a step); scrolling through that distance moves through the steps, both ways. A click on a step scrolls
  // to 30% into it, so the next scroll does not jump back. In a window too low or too tall to stick, the section
  // is a plain block and a click switches the step directly.
  const track = $(".how-track");
  const block = track && $(".how", track);
  const items = track ? $$(".steps li", track) : [];
  const picks = track ? $$(".pick", track) : [];
  const panes = track ? $$(".pane", track) : [];
  const ROOM = 1760;
  let step = -1, pinned = false;
  function setStep(i) {
    if (i === step) return;
    step = i;
    items.forEach((li, k) => li.classList.toggle("on", k === i));
    picks.forEach((b, k) => b.setAttribute("aria-expanded", String(k === i)));
    panes.forEach((pane, k) => pane.classList.toggle("on", k === i));
  }
  function measure() {
    const box = block.offsetHeight, top = Math.max(84, (window.innerHeight - box) / 2);
    return { top, start: track.getBoundingClientRect().top + window.scrollY - top };
  }
  function follow() {
    if (!track) return;
    const vh = window.innerHeight;
    const pin = vh >= (small.matches ? 560 : 480) && vh <= 2000;
    if (pin !== pinned) { pinned = pin; track.classList.toggle("pin", pin); }
    if (!pin) return;
    const { top, start } = measure();
    track.style.setProperty("--top", top + "px");
    const p = clamp((window.scrollY - start) / ROOM, 0, 1);
    setStep(Math.min(3, Math.floor(p * 4)));
  }
  function howSetup() {
    if (!track) return;
    track.classList.add("live"); // descriptions fold away from here on; without this all four stay open
    setStep(0);
    picks.forEach((button, i) => button.addEventListener("click", () => {
      if (!pinned) { setStep(i); return; }
      const { start } = measure();
      window.scrollTo({ top: start + (ROOM * (i + 0.3)) / 4, behavior: calm.matches ? "auto" : "smooth" });
    }));
  }

  // All scroll work goes through one requestAnimationFrame.
  let queued = false;
  function frame() { queued = false; safe(follow); safe(header); safe(flatten); }
  function tick() { if (!queued) { queued = true; requestAnimationFrame(frame); } }

  // Loops rest while their block is off screen.
  function pauseOffscreen() {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.classList.toggle("is-off", !entry.isIntersecting);
    });
    $$(".hero, .halo, .cta, .screen, .chat").forEach((el) => io.observe(el));
  }

  safe(howSetup);
  frame(); // set the first state now, before the first paint
  safe(pauseOffscreen);
  window.addEventListener("scroll", tick, { passive: true });
  window.addEventListener("resize", tick, { passive: true });
  window.addEventListener("load", tick);
  window.addEventListener("pageshow", tick);
  calm.addEventListener("change", tick);
  small.addEventListener("change", tick);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(tick);
})();
