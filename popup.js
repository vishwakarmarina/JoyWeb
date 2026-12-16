/* Joy x JoyMind announcement popup
   Shows every time the website is opened. Not repeated while moving between tabs.
   Close with the X button, the Escape key, or by clicking outside the card. */
(function () {
  var SKIP_KEY = "joyPopupSkip";

  // Moving between Joy pages with a link: don't show it again
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    try { sessionStorage.setItem(SKIP_KEY, "1"); } catch (err) {}
  }, true);

  var skip = false;
  try {
    skip = sessionStorage.getItem(SKIP_KEY) === "1";
    sessionStorage.removeItem(SKIP_KEY);
  } catch (err) {}
  if (skip) return;

  function build() {
    var wrap = document.createElement("div");
    wrap.className = "joy-popup";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "joyPopupTitle");

    wrap.innerHTML =
      '<div class="joy-popup-card">' +
        '<button type="button" class="joy-popup-close" aria-label="Close">' +
          '<svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' +
        '</button>' +
        '<div class="joy-popup-badge">New</div>' +
        '<h2 class="joy-popup-title" id="joyPopupTitle">JoyFlow now works with JoyMind</h2>' +
        '<p class="joy-popup-text">JoyFlow is now integrated with JoyMind, so you can create clearer, better flowcharts. Every answer is powered by JoyMind, which is grounded in real project content, so you get accurate results you can trust.</p>' +
        '<div class="joy-popup-actions">' +
          '<a href="joymind.html" class="btn btn-primary joy-popup-cta">Try JoyMind</a>' +
          '<button type="button" class="joy-popup-later">Maybe later</button>' +
        '</div>' +
      '</div>';

    var lastFocus = document.activeElement;

    function close() {
      wrap.classList.remove("show");
      document.removeEventListener("keydown", onKey);
      setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 450);
      if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (err) {} }
    }
    function onKey(e) { if (e.key === "Escape") close(); }

    wrap.querySelector(".joy-popup-close").addEventListener("click", close);
    wrap.querySelector(".joy-popup-later").addEventListener("click", close);
    wrap.querySelector(".joy-popup-cta").addEventListener("click", function () {
      wrap.classList.remove("show");
      setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 450);
    });
    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    document.addEventListener("keydown", onKey);

    document.body.appendChild(wrap);
    void wrap.offsetWidth;
    wrap.classList.add("show");
    wrap.querySelector(".joy-popup-close").focus();
  }

  function start() { setTimeout(build, 800); }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
