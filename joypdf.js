/* JoyPDF: image upload -> PDF, and JoyThink diagram -> PDF.
   Runs entirely in the browser. No libraries, nothing is uploaded anywhere. */
(function () {
  const MAX_FILES = 30;
  const MAX_FILE_MB = 25;
  const MAX_SIDE = 2000;      // longest side of each page image, in pixels
  const JPEG_QUALITY = 0.88;
  const A4 = [595.28, 841.89]; // points
  const MARGIN = 24;
  const enc = new TextEncoder();

  /* ============================ PDF writer ============================ */
  const f2 = (n) => Number(n).toFixed(2);

  function layout(p) {
    if (p.mode === "fit") {
      // page is exactly the picture (used for diagrams)
      const s = 842 / Math.max(p.w, p.h);
      const pw = p.w * s, ph = p.h * s;
      return { pw, ph, dw: pw, dh: ph, x: 0, y: 0 };
    }
    // A4 page, portrait or landscape to match the picture, centred with a margin
    const land = p.w > p.h;
    const pw = land ? A4[1] : A4[0];
    const ph = land ? A4[0] : A4[1];
    const s = Math.min((pw - 2 * MARGIN) / p.w, (ph - 2 * MARGIN) / p.h);
    const dw = p.w * s, dh = p.h * s;
    return { pw, ph, dw, dh, x: (pw - dw) / 2, y: (ph - dh) / 2 };
  }

  function buildPdf(pages) {
    const chunks = [];
    const offs = [];
    let pos = 0;
    const push = (d) => {
      if (typeof d === "string") d = enc.encode(d);
      chunks.push(d);
      pos += d.length;
    };

    push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const n = pages.length;
    const total = 2 + 3 * n;

    offs[1] = pos;
    push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    const kids = pages.map((_, i) => `${5 + 3 * i} 0 R`).join(" ");
    offs[2] = pos;
    push(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${n} >>\nendobj\n`);

    pages.forEach((p, i) => {
      const im = 3 + 3 * i, ct = 4 + 3 * i, pg = 5 + 3 * i;
      const g = layout(p);

      offs[im] = pos;
      push(`${im} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push("\nendstream\nendobj\n");

      const content = `q ${f2(g.dw)} 0 0 ${f2(g.dh)} ${f2(g.x)} ${f2(g.y)} cm /Im0 Do Q`;
      offs[ct] = pos;
      push(`${ct} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);

      offs[pg] = pos;
      push(`${pg} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(g.pw)} ${f2(g.ph)}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>\nendobj\n`);
    });

    const xref = pos;
    let x = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= total; i++) x += String(offs[i]).padStart(10, "0") + " 00000 n \n";
    push(x);
    push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    return new Blob(chunks, { type: "application/pdf" });
  }

  /* ======================== image -> JPEG helpers ======================== */
  async function loadSource(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file); } catch (e) { /* fall back below */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable image")); };
      img.src = url;
    });
  }

  function canvasToJpeg(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(async (blob) => {
        if (!blob) return reject(new Error("could not encode image"));
        resolve({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height });
      }, "image/jpeg", JPEG_QUALITY);
    });
  }

  async function fileToJpeg(file) {
    const src = await loadSource(file);
    const sw = src.width || src.naturalWidth;
    const sh = src.height || src.naturalHeight;
    const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * k));
    canvas.height = Math.max(1, Math.round(sh * k));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; // transparent PNGs get a white background
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    if (src.close) src.close();
    return canvasToJpeg(canvas);
  }

  async function svgToJpeg(svgEl, title) {
    const clone = svgEl.cloneNode(true);
    clone.querySelectorAll(".jt-dot").forEach((d) => d.remove());
    clone.querySelectorAll(".jt-edge[data-arrow]").forEach((p) => p.setAttribute("marker-end", "url(#jt-arrow)"));

    const vb = (svgEl.getAttribute("viewBox") || "").trim().split(/\s+/).map(Number);
    if (vb.length !== 4 || vb.some((v) => isNaN(v))) throw new Error("diagram has no size");
    const vw = vb[2], vh = vb[3];
    const scale = Math.min(2.5, 2400 / Math.max(vw, vh));
    const w = Math.round(vw * scale), h = Math.round(vh * scale);

    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", w);
    clone.setAttribute("height", h);

    const svgBlob = new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("could not draw diagram"));
      im.src = url;
    });
    URL.revokeObjectURL(url);

    const fs = Math.round(Math.max(26, w / 30));
    const headH = title ? Math.round(fs * 2.2) : 0;
    const footH = Math.round(fs * 1.7);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = headH + h + footH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0B0A12";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (title) {
      ctx.fillStyle = "#F3F2FA";
      ctx.font = `700 ${fs}px Inter, Arial, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText(title, Math.round(fs * 0.9), Math.round(headH * 0.6));
    }
    ctx.drawImage(img, 0, headH, w, h);
    ctx.fillStyle = "#8B7CF6";
    ctx.font = `600 ${Math.round(fs * 0.55)}px Inter, Arial, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText("Made with JoyThink", Math.round(fs * 0.9), headH + h + footH / 2);

    return canvasToJpeg(canvas);
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return url; // kept alive so a "download again" link keeps working
  }

  function safeName(text, fallback) {
    const s = String(text || "").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 50);
    return s || fallback;
  }

  /* ================================ UI ================================ */
  const form = document.getElementById("chatForm");
  const messages = document.getElementById("chatMessages");
  if (!form || !messages) return;
  const container = form.parentElement;

  const style = document.createElement("style");
  style.textContent = `
    .jp-attach { flex-shrink: 0; width: 46px; background: rgba(255,255,255,0.06); border: 1px solid var(--glass-border); border-radius: 8px; color: var(--text-secondary); font-size: 18px; cursor: pointer; transition: border-color .2s, color .2s, transform .15s; }
    .jp-attach:hover { border-color: var(--purple); color: var(--white); transform: translateY(-1px); }
    .jp-tray { margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--glass-border); border-radius: 10px; background: rgba(255,255,255,0.04); animation: jpIn .3s ease both; }
    .jp-tray[hidden] { display: none; }
    .jp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; font-family: 'Space Mono', monospace; font-size: 11px; color: var(--text-secondary); }
    .jp-actions { display: flex; gap: 8px; flex-shrink: 0; }
    .jp-btn { font-family: 'Space Mono', monospace; font-size: 11px; font-weight: 700; letter-spacing: .04em; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--glass-border); background: none; color: var(--text-secondary); cursor: pointer; transition: border-color .2s, color .2s; }
    .jp-btn:hover:not(:disabled) { border-color: var(--purple); color: var(--white); }
    .jp-btn:disabled { opacity: .5; cursor: not-allowed; }
    .jp-btn-primary { background: linear-gradient(135deg, var(--purple-light), var(--purple)); border: none; color: var(--white); }
    .jp-thumbs { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
    .jp-thumb { position: relative; flex: 0 0 auto; width: 64px; height: 64px; border-radius: 8px; overflow: hidden; border: 1px solid var(--glass-border); animation: jpPop .35s cubic-bezier(.2,1.5,.4,1) both; }
    .jp-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .jp-x { position: absolute; top: 2px; right: 2px; width: 18px; height: 18px; padding: 0; border: none; border-radius: 50%; background: rgba(0,0,0,.7); color: #fff; font-size: 12px; line-height: 18px; cursor: pointer; }
    .jp-num { position: absolute; top: 2px; left: 2px; min-width: 18px; padding: 0 4px; border-radius: 9px; background: rgba(109,93,246,.9); color: #fff; font-size: 10px; line-height: 18px; text-align: center; font-family: 'Space Mono', monospace; }
    .jp-mv { position: absolute; bottom: 2px; width: 18px; height: 18px; padding: 0; border: none; border-radius: 4px; background: rgba(0,0,0,.7); color: #fff; font-size: 12px; line-height: 18px; cursor: pointer; }
    .jp-mv.l { left: 2px; } .jp-mv.r { right: 2px; }
    .jp-drop { outline: 2px dashed var(--purple); outline-offset: -6px; }
    .jp-link { display: inline-block; margin-top: 8px; padding: 6px 12px; border: 1px solid var(--glass-border); border-radius: 6px; color: var(--white); text-decoration: none; font-family: 'Space Mono', monospace; font-size: 11px; }
    .jp-link:hover { border-color: var(--purple); }
    @keyframes jpIn  { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes jpPop { from { opacity: 0; transform: scale(.6); } to { opacity: 1; transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { .jp-tray, .jp-thumb { animation: none; } }
  `;
  document.head.appendChild(style);

  // attach button + hidden file picker
  const attach = document.createElement("button");
  attach.type = "button";
  attach.className = "jp-attach";
  attach.title = "Attach images to make a PDF";
  attach.setAttribute("aria-label", "Attach images to make a PDF");
  attach.textContent = "📎";
  form.insertBefore(attach, form.firstChild);

  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.multiple = true;
  picker.hidden = true;
  form.appendChild(picker);

  // tray that shows the chosen images
  const tray = document.createElement("div");
  tray.className = "jp-tray";
  tray.hidden = true;
  const head = document.createElement("div");
  head.className = "jp-head";
  const statusEl = document.createElement("span");
  const actions = document.createElement("div");
  actions.className = "jp-actions";
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "jp-btn";
  clearBtn.textContent = "Clear";
  const makeBtn = document.createElement("button");
  makeBtn.type = "button";
  makeBtn.className = "jp-btn jp-btn-primary";
  makeBtn.textContent = "Make PDF";
  actions.append(clearBtn, makeBtn);
  head.append(statusEl, actions);
  const thumbs = document.createElement("div");
  thumbs.className = "jp-thumbs";
  tray.append(head, thumbs);
  container.insertBefore(tray, form);

  let items = [];
  let busy = false;
  let statusText = "";

  function setStatus(t) {
    statusText = t;
    statusEl.textContent = t;
  }

  function render() {
    tray.hidden = items.length === 0;
    thumbs.textContent = "";
    items.forEach((it, i) => {
      const box = document.createElement("div");
      box.className = "jp-thumb";
      const img = document.createElement("img");
      img.src = it.url;
      img.alt = "Page " + (i + 1);
      const num = document.createElement("span");
      num.className = "jp-num";
      num.textContent = i + 1;
      const x = document.createElement("button");
      x.type = "button";
      x.className = "jp-x";
      x.textContent = "×";
      x.setAttribute("aria-label", "Remove image " + (i + 1));
      x.disabled = busy;
      x.addEventListener("click", () => { URL.revokeObjectURL(it.url); items.splice(i, 1); setStatus(""); render(); });
      box.append(img, num, x);
      if (i > 0) box.appendChild(mv("l", "‹", i, -1));
      if (i < items.length - 1) box.appendChild(mv("r", "›", i, 1));
      thumbs.appendChild(box);
    });
    if (!statusText) statusEl.textContent = items.length + (items.length === 1 ? " image" : " images") + " ready";
    else statusEl.textContent = statusText;
    makeBtn.disabled = busy || items.length === 0;
    clearBtn.disabled = busy;
  }

  function mv(cls, label, i, dir) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "jp-mv " + cls;
    b.textContent = label;
    b.disabled = busy;
    b.setAttribute("aria-label", dir < 0 ? "Move earlier" : "Move later");
    b.addEventListener("click", () => {
      const j = i + dir;
      [items[i], items[j]] = [items[j], items[i]];
      render();
    });
    return b;
  }

  function addFiles(list) {
    let skipped = 0;
    for (const file of Array.from(list)) {
      if (!file.type.startsWith("image/") || file.size > MAX_FILE_MB * 1048576 || items.length >= MAX_FILES) {
        skipped++;
        continue;
      }
      items.push({ file, url: URL.createObjectURL(file) });
    }
    setStatus(skipped ? `Skipped ${skipped} (not an image, over ${MAX_FILE_MB} MB, or more than ${MAX_FILES})` : "");
    render();
  }

  function clearAll() {
    items.forEach((it) => URL.revokeObjectURL(it.url));
    items = [];
    setStatus("");
    render();
  }

  function addBot(text, linkUrl, linkName) {
    const el = document.createElement("div");
    el.className = "chat-message chat-message-bot";
    messages.appendChild(el);
    if (typeof window.showAnswer === "function") window.showAnswer(el, text);
    else el.textContent = text;
    if (linkUrl) {
      const a = document.createElement("a");
      a.className = "jp-link";
      a.href = linkUrl;
      a.download = linkName;
      a.textContent = "Download again";
      el.appendChild(document.createElement("br"));
      el.appendChild(a);
    }
    messages.scrollTop = messages.scrollHeight;
  }

  async function makePdf() {
    if (busy || !items.length) return;
    busy = true;
    render();
    const pages = [];
    let failed = 0;
    for (let i = 0; i < items.length; i++) {
      setStatus(`Making your PDF... ${i + 1}/${items.length}`);
      try {
        const j = await fileToJpeg(items[i].file);
        pages.push({ jpeg: j.jpeg, w: j.w, h: j.h, mode: "a4" });
      } catch (e) {
        console.error(e);
        failed++;
      }
      await new Promise((r) => setTimeout(r, 0)); // let the page breathe
    }
    busy = false;
    if (!pages.length) {
      setStatus("Couldn't read those images. Try JPG, PNG or WebP.");
      render();
      return;
    }
    try {
      const name = "joymind-images.pdf";
      const url = saveBlob(buildPdf(pages), name);
      clearAll();
      addBot(
        `Your PDF is ready: ${pages.length} ${pages.length === 1 ? "page" : "pages"}.` +
          (failed ? ` (${failed} image${failed === 1 ? "" : "s"} couldn't be read and were skipped.)` : "") +
          " It was made on your device, nothing was uploaded.",
        url, name
      );
    } catch (e) {
      console.error(e);
      setStatus("Something went wrong making the PDF.");
      render();
    }
  }

  attach.addEventListener("click", () => picker.click());
  picker.addEventListener("change", () => { addFiles(picker.files); picker.value = ""; });
  clearBtn.addEventListener("click", clearAll);
  makeBtn.addEventListener("click", makePdf);

  // drag and drop images onto the chat
  ["dragenter", "dragover"].forEach((ev) =>
    container.addEventListener(ev, (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        e.preventDefault();
        container.classList.add("jp-drop");
      }
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    container.addEventListener(ev, () => container.classList.remove("jp-drop"))
  );
  container.addEventListener("drop", (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      e.preventDefault();
      addFiles(e.dataTransfer.files);
    }
  });

  /* ---- "Download PDF" button on every JoyThink diagram ---- */
  function enhanceFoot(foot) {
    if (foot.dataset.pdf) return;
    foot.dataset.pdf = "1";
    const svgBtn = foot.querySelector(".jt-btn");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jt-btn";
    btn.textContent = "Download PDF";
    if (svgBtn) {
      const group = document.createElement("div");
      group.style.cssText = "display:flex;gap:8px;";
      svgBtn.replaceWith(group);
      group.append(svgBtn, btn);
    } else {
      foot.appendChild(btn);
    }
    btn.addEventListener("click", async () => {
      const msg = foot.closest(".chat-message");
      const svgEl = msg && msg.querySelector(".jt-svg");
      if (!svgEl) return;
      const titleEl = msg.querySelector(".jt-title");
      const title = titleEl ? titleEl.textContent : "";
      const old = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Making PDF...";
      try {
        const j = await svgToJpeg(svgEl, title);
        saveBlob(buildPdf([{ jpeg: j.jpeg, w: j.w, h: j.h, mode: "fit" }]), safeName(title, "joythink") + ".pdf");
        btn.textContent = "Saved ✓";
      } catch (e) {
        console.error(e);
        btn.textContent = "Couldn't make PDF";
      }
      setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 1800);
    });
  }

  const scan = () => messages.querySelectorAll(".jt-foot:not([data-pdf])").forEach(enhanceFoot);
  new MutationObserver(scan).observe(messages, { childList: true, subtree: true });
  scan();
})();