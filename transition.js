/* Joy glass page transitions
   - Clicking a tab shows a frosted-glass loader for ~2 seconds, then opens the page.
   - The next page fades in from frosted glass with a soft blur-to-sharp reveal. */
(function () {
  var HOLD_MS = 2000;
  var KEY = "joyGlassArrive";
  var root = document.documentElement;
  var reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // Arriving from another Joy page: start behind frosted glass, then reveal
  var arriving = false;
  try {
    arriving = sessionStorage.getItem(KEY) === "1";
    sessionStorage.removeItem(KEY);
  } catch (e) {}
  if (arriving && !reduced) {
    root.classList.add("joy-arriving");
    setTimeout(function () { root.classList.remove("joy-arriving"); }, 1800);
  }

  // Back/forward cache: never leave a stuck overlay behind
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) {
      var old = document.querySelector(".joy-glass-overlay");
      if (old) old.remove();
      root.classList.remove("joy-leaving");
    }
  });

  function labelFor(link) {
    var t = (link.textContent || "").trim();
    return t ? "Opening " + t : "Loading";
  }

  function buildOverlay(label) {
    var o = document.createElement("div");
    o.className = "joy-glass-overlay";
    o.setAttribute("role", "status");
    o.setAttribute("aria-live", "polite");

    ["a", "b", "c"].forEach(function (k) {
      var orb = document.createElement("span");
      orb.className = "joy-orb joy-orb-" + k;
      o.appendChild(orb);
    });

    var card = document.createElement("div");
    card.className = "joy-glass-card";

    var ring = document.createElement("div");
    ring.className = "joy-ring";
    ring.appendChild(document.createElement("span"));
    card.appendChild(ring);

    var text = document.createElement("p");
    text.className = "joy-glass-label";
    text.textContent = label;
    card.appendChild(text);

    var bar = document.createElement("div");
    bar.className = "joy-glass-bar";
    bar.appendChild(document.createElement("span"));
    card.appendChild(bar);

    o.appendChild(card);
    return o;
  }

  var busy = false;

  document.addEventListener("click", function (e) {
    var link = e.target.closest && e.target.closest("a[href]");
    if (!link || busy) return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (link.target && link.target !== "_self") return;
    if (link.hasAttribute("download")) return;

    var url;
    try { url = new URL(link.href, location.href); } catch (err) { return; }
    if (url.origin !== location.origin) return;

    // Same page (including in-page #anchors): normal behaviour, no loader
    var samePath = url.pathname === location.pathname;
    if (samePath) return;

    if (reduced) return;

    e.preventDefault();
    busy = true;

    var overlay = buildOverlay(labelFor(link));
    document.body.appendChild(overlay);
    root.classList.add("joy-leaving");
    // force a frame so the fade-in transition runs
    void overlay.offsetWidth;
    overlay.classList.add("show");

    try { sessionStorage.setItem(KEY, "1"); } catch (err) {}

    setTimeout(function () { location.href = url.href; }, HOLD_MS);
  });
})();
