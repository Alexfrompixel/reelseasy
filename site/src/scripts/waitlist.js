// The waiting list form, and every "notify me" link that leads to it. Inlined into Waitlist.astro as it is.
// The address goes to our own /api/waitlist (site/api/waitlist.ts), never straight to an outside service:
// the Content-Security-Policy in vercel.json only allows requests to this site.
(() => {
  const form = document.getElementById("join");
  if (!form) return;
  const input = form.querySelector("#email");
  const trap = form.querySelector("#website");
  const field = form.querySelector(".field");
  const button = form.querySelector("button[type=submit]");
  const plain = form.querySelector(".join-note .plain");
  const error = form.querySelector(".join-note .error");
  const joined = document.getElementById("joined");
  const joinedEmail = document.getElementById("joined-email");
  const again = document.getElementById("join-again");
  const title = document.getElementById("waitlist-title");
  const calm = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: true };

  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const MESSAGES = {
    empty: "Type your email first.",
    invalid: "This email looks incomplete. Check the part after the @.",
    failed: "That didn't work. Your email is still here, so please try again.",
  };
  let sending = false;
  let showing = "";

  form.hidden = false;

  // Errors show only after sending; typing again clears them.
  function show(kind) {
    showing = kind;
    const bad = kind === "empty" || kind === "invalid";
    error.textContent = kind ? MESSAGES[kind] : "";
    error.hidden = !kind;
    plain.hidden = !!kind;
    field.classList.toggle("bad", !!kind);
    if (bad) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
  function fail(kind) {
    show(kind);
    input.focus();
  }

  input.addEventListener("input", () => { if (showing) show(""); });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    const email = input.value.trim();
    if (!email) return fail("empty");
    if (email.length > 254 || !EMAIL.test(email)) return fail("invalid");

    sending = true;
    show("");
    button.textContent = "Sending…";
    button.setAttribute("aria-disabled", "true");
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 10000);
    let result = "failed";
    try {
      const answer = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website: trap.value }),
        signal: stop.signal,
      });
      const data = await answer.json().catch(() => null);
      if (data && data.ok === true) result = "ok";
      else if (data && data.error === "invalid") result = "invalid";
    } catch {
      result = "failed";
    } finally {
      clearTimeout(timer);
      sending = false;
      button.textContent = "Notify me";
      button.removeAttribute("aria-disabled");
    }

    if (result !== "ok") return fail(result);
    joinedEmail.textContent = email;
    form.hidden = true;
    joined.hidden = false;
    joined.focus();
  });

  again.addEventListener("click", () => {
    joined.hidden = true;
    form.hidden = false;
    input.focus();
    input.select();
  });

  // Every "notify me" control: glide to the heading, then put the cursor in the field without a second jump.
  // They are real links to #waitlist, so without script they still land here.
  document.addEventListener("click", (event) => {
    const link = event.target.closest && event.target.closest("a[data-notify]");
    if (!link || !link.hash || link.pathname !== location.pathname) return;
    event.preventDefault();
    title.scrollIntoView({ block: "start", behavior: calm.matches ? "auto" : "smooth" });
    (joined.hidden ? input : joined).focus({ preventScroll: true });
  });
})();
