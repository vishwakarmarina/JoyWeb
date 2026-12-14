/* JoyThink: renders a diagram JSON ({type,title,nodes,edges}) as an animated SVG. */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const COLORS = ["#6D5DF6", "#4F8EF7", "#8B7CF6", "#4C3FD1", "#7AB0FF"];
  const BG = "#0B0A12";
  const REDUCED = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const VISUAL_WORDS = /\b(diagram|flow ?chart|mind ?map|draw|visuali[sz]e|sketch|chart of|map of|steps? of|cycle|illustrate)\b/i;

  const style = document.createElement("style");
  style.textContent = `
    .chat-message-diagram { max-width: 100%; width: 100%; white-space: normal; padding: 12px; }
    .jt-title { font-family: 'Bebas Neue', sans-serif; font-size: 20px; letter-spacing: .03em; margin: 0 4px 8px; color: var(--white); animation: jtFade .5s ease both; }
    .jt-svg { width: 100%; height: auto; display: block; border-radius: 8px; background: rgba(255,255,255,0.03); animation: jtFade .4s ease both; }
    .jt-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-family: 'Space Mono', monospace; font-size: 11px; color: var(--text-tertiary); animation: jtFade .6s ease both; }
    .jt-btn { background: none; border: 1px solid var(--glass-border); color: var(--text-secondary); font: inherit; padding: 4px 10px; border-radius: 6px; cursor: pointer; transition: border-color .2s, color .2s, transform .15s; }
    .jt-btn:hover { border-color: var(--purple); color: var(--white); transform: translateY(-1px); }
    .jt-label { color: var(--purple-light); }

    /* nodes pop in, edges draw themselves, labels fade in */
    .jt-node { transform-box: fill-box; transform-origin: center; animation: jtPop .5s cubic-bezier(.2,1.5,.4,1) both; }
    .jt-inner { transform-box: fill-box; transform-origin: center; transition: transform .2s ease, filter .2s ease; }
    .jt-node:hover .jt-inner { transform: scale(1.06); filter: brightness(1.2); }
    .jt-edge { stroke-dasharray: 1; stroke-dashoffset: 1; animation: jtDraw .6s ease forwards; }
    .jt-elabel { animation: jtFade .4s ease both; }
    .jt-root .jt-box { animation: jtGlow 2.6s ease-in-out infinite; }

    @keyframes jtPop  { 0% { opacity: 0; transform: scale(.4); } 100% { opacity: 1; transform: scale(1); } }
    @keyframes jtDraw { to { stroke-dashoffset: 0; } }
    @keyframes jtFade { from { opacity: 0; } to { opacity: 1; } }
    @keyframes jtGlow {
      0%, 100% { filter: drop-shadow(0 0 0 rgba(139,124,246,0)); }
      50%      { filter: drop-shadow(0 0 10px rgba(139,124,246,.9)); }
    }

    /* reduced motion: show everything instantly */
    .jt-static .jt-node, .jt-static .jt-elabel, .jt-static .jt-root .jt-box { animation: none; }
    .jt-static .jt-edge { animation: none; stroke-dasharray: none; stroke-dashoffset: 0; }

    /* loading animation */
    .jt-loader { display: flex; align-items: center; gap: 12px; }
    .jt-loader svg { width: 56px; height: 36px; flex-shrink: 0; }
    .jt-ld-line { stroke: #8B7CF6; stroke-width: 2; stroke-dasharray: 4 4; animation: jtDash .8s linear infinite; }
    .jt-ld-dot { fill: #8B7CF6; transform-box: fill-box; transform-origin: center; animation: jtBeat 1.2s ease-in-out infinite; }
    @keyframes jtDash { to { stroke-dashoffset: -8; } }
    @keyframes jtBeat { 0%, 100% { transform: scale(.7); opacity: .6; } 50% { transform: scale(1.2); opacity: 1; } }
  `;
  document.head.appendChild(style);

  function svg(tag, attrs, parent) {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  }

  function wrap(text, max) {
    const words = text.split(" ");
    const lines = [];
    let line = "";
    for (const w of words) {
      if ((line + " " + w).trim().length > max && line) { lines.push(line); line = w; }
      else line = (line + " " + w).trim();
    }
    if (line) lines.push(line);
    return lines.slice(0, 3);
  }

  function sizeNodes(nodes, maxChars) {
    nodes.forEach((n) => {
      n.lines = wrap(n.label, maxChars);
      const longest = Math.max(...n.lines.map((l) => l.length));
      n.w = Math.max(90, longest * 8 + 28);
      n.h = 20 + n.lines.length * 17;
    });
  }

  function layered(nodes, edges) {
    sizeNodes(nodes, 18);
    const out = {}, indeg = {};
    nodes.forEach((n) => { out[n.id] = []; indeg[n.id] = 0; });
    edges.forEach((e) => { out[e.from].push(e.to); indeg[e.to]++; });

    let roots = nodes.filter((n) => indeg[n.id] === 0).map((n) => n.id);
    if (!roots.length) roots = [nodes[0].id];

    const depth = {};
    const queue = [...roots];
    roots.forEach((r) => (depth[r] = 0));
    while (queue.length) {
      const id = queue.shift();
      out[id].forEach((t) => {
        if (depth[t] === undefined) { depth[t] = depth[id] + 1; queue.push(t); }
      });
    }
    nodes.forEach((n) => { if (depth[n.id] === undefined) depth[n.id] = 0; });

    const layers = [];
    nodes.forEach((n) => (layers[depth[n.id]] = layers[depth[n.id]] || []).push(n));

    const GAP_X = 28, GAP_Y = 64;
    const widths = layers.map((l) => (l || []).reduce((s, n) => s + n.w + GAP_X, -GAP_X));
    const maxW = Math.max(...widths.filter((w) => w !== undefined));
    let y = 0;
    layers.forEach((layer, i) => {
      if (!layer) return;
      const layerH = Math.max(...layer.map((n) => n.h));
      let x = (maxW - widths[i]) / 2;
      layer.forEach((n) => { n.x = x + n.w / 2; n.y = y + layerH / 2; x += n.w + GAP_X; });
      y += layerH + GAP_Y;
    });
    nodes.forEach((n) => (n.depth = depth[n.id]));
    return { directed: true, curve: "vertical" };
  }

  function radial(nodes, edges) {
    sizeNodes(nodes, 14);
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const adj = {};
    nodes.forEach((n) => (adj[n.id] = []));
    edges.forEach((e) => { adj[e.from].push(e.to); adj[e.to].push(e.from); });

    const rootId = nodes[0].id;
    const children = {};
    nodes.forEach((n) => (children[n.id] = []));
    const seen = new Set([rootId]);
    const queue = [rootId];
    while (queue.length) {
      const id = queue.shift();
      adj[id].forEach((t) => { if (!seen.has(t)) { seen.add(t); children[id].push(t); queue.push(t); } });
    }
    nodes.forEach((n) => { if (!seen.has(n.id)) { seen.add(n.id); children[rootId].push(n.id); } });

    const leaves = {};
    (function count(id) {
      leaves[id] = children[id].length ? children[id].reduce((s, c) => s + count(c), 0) : 1;
      return leaves[id];
    })(rootId);

    const R = 200;
    (function place(id, a0, a1, d) {
      const n = byId[id];
      const a = (a0 + a1) / 2;
      n.x = d ? Math.cos(a) * R * d : 0;
      n.y = d ? Math.sin(a) * R * d * 0.8 : 0;
      n.depth = d;
      let cur = a0;
      children[id].forEach((c) => {
        const span = ((a1 - a0) * leaves[c]) / leaves[id];
        place(c, cur, cur + span, d + 1);
        cur += span;
      });
    })(rootId, -Math.PI / 2, (3 * Math.PI) / 2, 0);

    return { directed: false, curve: "straight" };
  }

  function edgePath(a, b, mode) {
    if (mode === "straight") return `M${a.x},${a.y} L${b.x},${b.y}`;
    if (b.y > a.y + 1) {
      const sy = a.y + a.h / 2, ty = b.y - b.h / 2, m = (sy + ty) / 2;
      return `M${a.x},${sy} C${a.x},${m} ${b.x},${m} ${b.x},${ty}`;
    }
    const sx = a.x + a.w / 2, tx = b.x + b.w / 2;
    const out = Math.max(sx, tx) + 50;
    return `M${sx},${a.y} C${out},${a.y} ${out},${b.y} ${tx},${b.y}`;
  }

  function draw(diagram) {
    const nodes = diagram.nodes.map((n) => ({ ...n }));
    const edges = diagram.edges;
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const opts = diagram.type === "mindmap" ? radial(nodes, edges) : layered(nodes, edges);

    const pad = 50;
    const minX = Math.min(...nodes.map((n) => n.x - n.w / 2)) - pad;
    const maxX = Math.max(...nodes.map((n) => n.x + n.w / 2)) + pad + (opts.directed ? 40 : 0);
    const minY = Math.min(...nodes.map((n) => n.y - n.h / 2)) - pad;
    const maxY = Math.max(...nodes.map((n) => n.y + n.h / 2)) + pad;

    const root = svg("svg", {
      class: "jt-svg" + (REDUCED ? " jt-static" : ""),
      xmlns: NS, role: "img",
      "aria-label": diagram.title || "JoyThink diagram",
      viewBox: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
    });

    const defs = svg("defs", {}, root);
    const marker = svg("marker", { id: "jt-arrow", viewBox: "0 0 10 10", refX: "9", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" }, defs);
    svg("path", { d: "M0,0 L10,5 L0,10 z", fill: "#8B7CF6" }, marker);

    // ---- reveal timing: layer by layer ----
    const maxDepth = Math.max(...nodes.map((n) => n.depth || 0));
    const step = Math.min(0.5, 3 / (maxDepth + 1));
    const seenAtDepth = {};
    const nodeDelay = {};
    nodes.forEach((n) => {
      const d = n.depth || 0;
      seenAtDepth[d] = (seenAtDepth[d] || 0);
      nodeDelay[n.id] = d * step + Math.min(seenAtDepth[d], 6) * 0.06;
      seenAtDepth[d]++;
    });
    let revealSec = 0.6;

    // ---- edges (draw themselves) ----
    const edgeLayer = svg("g", {}, root);
    const dotLayer = svg("g", {}, root);
    const flowPaths = [];

    edges.forEach((e) => {
      const a = byId[e.from], b = byId[e.to];
      const d = nodeDelay[a.id] + 0.25;
      const path = svg("path", {
        class: "jt-edge", d: edgePath(a, b, opts.curve), pathLength: "1",
        fill: "none", stroke: "#8B7CF6", "stroke-width": "2", "stroke-opacity": "0.8",
      }, edgeLayer);

      if (opts.directed) {
        path.setAttribute("data-arrow", "1");
        if (REDUCED) path.setAttribute("marker-end", "url(#jt-arrow)");
        else setTimeout(() => path.setAttribute("marker-end", "url(#jt-arrow)"), (d + 0.6) * 1000);
      }
      if (!REDUCED) path.style.animationDelay = d + "s";
      revealSec = Math.max(revealSec, d + 0.6);
      flowPaths.push(path);

      if (e.label) {
        const t = svg("text", {
          class: "jt-elabel",
          x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 4, "text-anchor": "middle",
          "font-size": "11", fill: "#F3F2FA", stroke: BG, "stroke-width": "4", "paint-order": "stroke",
          "font-family": "Inter, sans-serif",
        }, edgeLayer);
        t.textContent = e.label;
        if (!REDUCED) t.style.animationDelay = d + 0.45 + "s";
        revealSec = Math.max(revealSec, d + 0.85);
      }
    });

    // glowing dots that travel along edges once everything is drawn
    const dots = flowPaths.map((p) => svg("circle", { class: "jt-dot", r: "3", fill: "#F3F2FA", opacity: "0", cx: "0", cy: "0" }, dotLayer));

    // ---- nodes (pop in) ----
    nodes.forEach((n) => {
      const g = svg("g", { class: "jt-node" + ((n.depth || 0) === 0 ? " jt-root" : "") }, root);
      if (!REDUCED) g.style.animationDelay = nodeDelay[n.id] + "s";
      revealSec = Math.max(revealSec, nodeDelay[n.id] + 0.5);

      const inner = svg("g", { class: "jt-inner" }, g);
      const color = COLORS[(n.depth || 0) % COLORS.length];
      const rect = svg("rect", {
        class: "jt-box",
        x: n.x - n.w / 2, y: n.y - n.h / 2, width: n.w, height: n.h,
        rx: n.depth === 0 && !opts.directed ? n.h / 2 : 10,
        fill: color, "fill-opacity": "0.9", stroke: "#F3F2FA", "stroke-opacity": "0.25",
      }, inner);
      if (!REDUCED) rect.style.animationDelay = nodeDelay[n.id] + 0.6 + "s";

      const t = svg("text", { x: n.x, "text-anchor": "middle", fill: "#fff", "font-size": "13", "font-weight": "600", "font-family": "Inter, sans-serif" }, inner);
      n.lines.forEach((line, i) => {
        const ts = svg("tspan", { x: n.x, y: n.y - ((n.lines.length - 1) * 17) / 2 + i * 17 + 4.5 }, t);
        ts.textContent = line;
      });
    });

    return { root, revealMs: revealSec * 1000, flowPaths, dots };
  }

  // little glowing dots flowing along the edges (the "living" effect)
  function startFlow(root, flowPaths, dots) {
    const items = flowPaths.map((p, i) => ({ p, c: dots[i], len: p.getTotalLength(), off: (i * 0.37) % 1 }));
    const period = 2600;
    let t0 = null;
    function frame(now) {
      if (!root.isConnected) return;
      if (t0 === null) t0 = now;
      items.forEach((it) => {
        const k = ((now - t0) / period + it.off) % 1;
        const pt = it.p.getPointAtLength(k * it.len);
        it.c.setAttribute("cx", pt.x);
        it.c.setAttribute("cy", pt.y);
        it.c.setAttribute("opacity", (Math.sin(k * Math.PI) * 0.9).toFixed(2));
      });
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function downloadSvg(el, name) {
    // export a clean static copy: no travelling dots, arrowheads on every edge
    const clone = el.cloneNode(true);
    clone.querySelectorAll(".jt-dot").forEach((d) => d.remove());
    clone.querySelectorAll(".jt-edge[data-arrow]").forEach((p) => p.setAttribute("marker-end", "url(#jt-arrow)"));
    const data = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([data], { type: "image/svg+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (name || "joythink") + ".svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  window.JoyThink = {
    wants(text) { return VISUAL_WORDS.test(text); },

    // animated "JoyThink is working" indicator
    loading(el) {
      el.className = "chat-message chat-message-bot";
      el.textContent = "";
      const box = document.createElement("div");
      box.className = "jt-loader";

      const mini = svg("svg", { viewBox: "0 0 56 36" });
      svg("line", { class: "jt-ld-line", x1: "8", y1: "18", x2: "28", y2: "8" }, mini);
      svg("line", { class: "jt-ld-line", x1: "28", y1: "8", x2: "48", y2: "28" }, mini);
      [[8, 18], [28, 8], [48, 28]].forEach(([cx, cy], i) => {
        const dot = svg("circle", { class: "jt-ld-dot", cx, cy, r: "4.5" }, mini);
        dot.style.animationDelay = i * 0.25 + "s";
      });

      const text = document.createElement("span");
      const steps = ["JoyThink is thinking...", "Connecting the ideas...", "JoyThink is drawing...", "Almost there..."];
      let i = 0;
      text.textContent = steps[0];
      box.append(mini, text);
      el.appendChild(box);

      const timer = setInterval(() => {
        if (!box.isConnected) { clearInterval(timer); return; }
        i++;
        text.textContent = steps[i % steps.length];
      }, 1600);
    },

    async request(url, prompt) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!res.ok) throw new Error("JoyThink request failed: " + res.status);
      const data = await res.json();
      if (!data.diagram) throw new Error("No diagram returned");
      return data.diagram;
    },

    show(el, diagram) {
      el.className = "chat-message chat-message-bot chat-message-diagram";
      el.textContent = "";
      if (diagram.title) {
        const h = document.createElement("div");
        h.className = "jt-title";
        h.textContent = diagram.title;
        el.appendChild(h);
      }
      const { root, revealMs, flowPaths, dots } = draw(diagram);
      el.appendChild(root);

      const foot = document.createElement("div");
      foot.className = "jt-foot";
      if (!REDUCED) foot.style.animationDelay = revealMs / 1000 + "s";
      const tag = document.createElement("span");
      tag.className = "jt-label";
      tag.textContent = "Made with JoyThink";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "jt-btn";
      btn.textContent = "Download SVG";
      btn.addEventListener("click", () => downloadSvg(root, diagram.title));
      foot.append(tag, btn);
      el.appendChild(foot);

      if (!REDUCED && flowPaths.length) setTimeout(() => startFlow(root, flowPaths, dots), revealMs);
    },
  };
})();