// Project data + procedural 2D canvas thumbnails (no image files).
// Every draw function is draw(ctx, w, h, t, state) in CSS pixels.

const TAU = Math.PI * 2;
const FONT = '"Inter Tight", system-ui, sans-serif';
const INK = '#0d0e13', BLUE = '#1b2cf2';

function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (x) => 1 - Math.pow(1 - x, 3);

function label(ctx, text, x, y, color, size = 11, align = 'left') {
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text.toUpperCase(), x, y);
}

function walk(seed, n, vol = 1, drift = 0) {
  const r = rng(seed); const out = [0];
  for (let i = 1; i < n; i++) out.push(out[i - 1] + (r() - 0.5) * vol + drift);
  return out;
}

/* ---------------- 1. Alpha Factory: GP expression tree ---------------- */
const OPS = ['ts_rank', 'cs_zscore', 'ts_delta', 'rank', '×', '÷', '+', 'ts_corr', 'decay'];
const LEAVES = ['close', 'vwap', 'volume', 'returns', 'hl_basis', 'amihud', 'clv'];
function buildTree() {
  const r = rng(7);
  const make = (depth, force) => {
    if (depth === 0 || (!force && depth < 3 && r() < 0.28)) return { label: LEAVES[(r() * LEAVES.length) | 0], kids: [] };
    const n = force || r() < 0.62 ? 2 : 1;
    return { label: OPS[(r() * OPS.length) | 0], kids: Array.from({ length: n }, () => make(depth - 1, false)) };
  };
  const root = make(4, true);
  let leaf = 0; const nodes = []; const edges = [];
  const place = (node, depth) => {
    node.depth = depth;
    if (!node.kids.length) node.x = leaf++;
    else { node.kids.forEach((k) => place(k, depth + 1)); node.x = node.kids.reduce((s, k) => s + k.x, 0) / node.kids.length; }
    nodes.push(node);
    node.kids.forEach((k) => edges.push([node, k]));
  };
  place(root, 0);
  const maxD = Math.max(...nodes.map((n) => n.depth));
  nodes.forEach((n) => { n.u = (n.x + 0.5) / leaf; n.v = n.depth / maxD; });
  return { nodes, edges, root };
}
const TREE = buildTree();

function drawAlpha(ctx, w, h, t) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#0e1022'); g.addColorStop(1, '#17207a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let x = 12; x < w; x += 22) for (let y = 12; y < h; y += 22) ctx.fillRect(x, y, 1.2, 1.2);

  const px = w * 0.07, py = h * 0.14;
  const P = (n) => [px + n.u * (w - px * 2), py + n.v * (h - py * 2.1)];
  const fs = clamp(w / 44, 9, 13);

  TREE.edges.forEach(([a, b], i) => {
    const [x1, y1] = P(a), [x2, y2] = P(b);
    const my = (y1 + y2) / 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.bezierCurveTo(x1, my, x2, my, x2, y2); ctx.stroke();
    // data pulse travelling up towards the root
    const s = 1 - ((t * 0.45 + i * 0.137) % 1);
    const bx = (1 - s) ** 3 * x1 + 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s * s * x2 + s ** 3 * x2;
    const by = (1 - s) ** 3 * y1 + 3 * (1 - s) ** 2 * s * my + 3 * (1 - s) * s * s * my + s ** 3 * y2;
    ctx.fillStyle = '#8f9aff'; ctx.beginPath(); ctx.arc(bx, by, 2.2, 0, TAU); ctx.fill();
  });

  ctx.font = `600 ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  TREE.nodes.forEach((n) => {
    const [x, y] = P(n);
    const tw = ctx.measureText(n.label).width + fs * 1.4, th = fs * 2;
    ctx.beginPath(); ctx.roundRect(x - tw / 2, y - th / 2, tw, th, th / 2);
    const leaf = !n.kids.length;
    if (n === TREE.root) { ctx.fillStyle = BLUE; ctx.fill(); ctx.fillStyle = '#fff'; }
    else if (leaf) { ctx.fillStyle = '#0e1022'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.stroke(); ctx.fillStyle = '#fff'; }
    else { ctx.fillStyle = '#fff'; ctx.fill(); ctx.fillStyle = INK; }
    ctx.fillText(n.label, x, y + 0.5);
  });
  label(ctx, 'IS  →  OOS  →  AUDIT', px, h - 18, 'rgba(255,255,255,0.65)');
  label(ctx, 'gen ' + String((Math.floor(t * 2) % 99) + 1).padStart(2, '0'), w - px, h - 18, 'rgba(255,255,255,0.65)', 11, 'right');
}

/* ---------------- 2. Flappy Bill: parallax skyline ---------------- */
function skylineLayer(seed, minH, maxH, landmarks) {
  const r = rng(seed); const b = []; let x = 0;
  while (x < 1) { const wd = 0.02 + r() * 0.05; b.push({ x, wd, ht: minH + r() * (maxH - minH) }); x += wd + r() * 0.012; }
  return { b, landmarks };
}
const SKY = [
  skylineLayer(3, 0.12, 0.26, true),
  skylineLayer(11, 0.1, 0.22, false),
  skylineLayer(19, 0.05, 0.14, false),
];
function drawSkylineTile(ctx, L, ox, tw, base, h, color) {
  ctx.fillStyle = color;
  for (const b of L.b) ctx.fillRect(ox + b.x * tw, base - b.ht * h, b.wd * tw + 0.5, b.ht * h + 1);
  if (L.landmarks) {
    // Capitol dome
    const cx = ox + tw * 0.28, cw = tw * 0.12;
    ctx.fillRect(cx - cw / 2, base - h * 0.16, cw, h * 0.16);
    ctx.beginPath(); ctx.ellipse(cx, base - h * 0.16, cw * 0.28, h * 0.1, 0, Math.PI, 0); ctx.fill();
    ctx.fillRect(cx - 1.5, base - h * 0.3, 3, h * 0.05);
    // Monument
    const mx = ox + tw * 0.68;
    ctx.beginPath(); ctx.moveTo(mx - tw * 0.009, base); ctx.lineTo(mx - tw * 0.006, base - h * 0.42);
    ctx.lineTo(mx, base - h * 0.46); ctx.lineTo(mx + tw * 0.006, base - h * 0.42); ctx.lineTo(mx + tw * 0.009, base); ctx.fill();
  }
}
function drawFlappy(ctx, w, h, t) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#1b2cf2'); g.addColorStop(0.55, '#8a74f2'); g.addColorStop(1, '#f7bfd6');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255,240,245,0.85)';
  ctx.beginPath(); ctx.arc(w * 0.72, h * 0.62, h * 0.16, 0, TAU); ctx.fill();

  const base = h * 0.84, tw = w * 1.4;
  const cols = ['#b9a9f5', '#5d4bd6', '#14122b'];
  SKY.forEach((L, i) => {
    const speed = [8, 22, 48][i];
    const off = -((t * speed) % tw);
    for (let k = 0; k < 3; k++) drawSkylineTile(ctx, L, off + k * tw, tw, base + i * h * 0.03, h, cols[i]);
  });

  // pipes
  const gap = h * 0.32, spacing = w * 0.42, pw = w * 0.07;
  const scroll = (t * 70) % spacing;
  for (let k = -1; k < 4; k++) {
    const x = w * 0.55 + k * spacing - scroll;
    const idx = Math.floor((t * 70) / spacing) + k;
    const cy = h * (0.38 + 0.16 * Math.sin(idx * 2.3));
    ctx.fillStyle = INK;
    ctx.fillRect(x, 0, pw, cy - gap / 2); ctx.fillRect(x, cy + gap / 2, pw, base - cy - gap / 2 + h * 0.06);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 4, cy - gap / 2 - 12, pw + 8, 12); ctx.fillRect(x - 4, cy + gap / 2, pw + 8, 12);
  }
  ctx.fillStyle = '#14122b'; ctx.fillRect(0, base + h * 0.06, w, h);

  // bird
  const bx = w * 0.3, by = h * 0.45 + Math.sin(t * 3.2) * h * 0.06, s = h * 0.045;
  ctx.save(); ctx.translate(bx, by); ctx.rotate(Math.cos(t * 3.2) * 0.35);
  ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.ellipse(0, 0, s * 1.25, s, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s * 0.55, -s * 0.3, s * 0.38, 0, TAU); ctx.fill();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(s * 0.68, -s * 0.3, s * 0.16, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ff7a3d'; ctx.beginPath(); ctx.moveTo(s * 1.1, 0); ctx.lineTo(s * 1.75, s * 0.15); ctx.lineTo(s * 1.1, s * 0.4); ctx.fill();
  ctx.fillStyle = '#f2b400'; ctx.beginPath(); ctx.ellipse(-s * 0.4, s * 0.1 + Math.sin(t * 16) * s * 0.3, s * 0.6, s * 0.3, 0, 0, TAU); ctx.fill();
  ctx.restore();
  label(ctx, 'score ' + String(Math.floor(t * 70 / spacing)).padStart(3, '0'), w - 18, 28, '#fff', 12, 'right');
}

/* ---------------- 3. Copy trading: lead / follow price lines ---------------- */
const PRICE = (() => {
  let cur = walk(5, 4000, 1.8, 0.008);
  for (let pass = 0; pass < 3; pass++) {
    const next = cur.slice();
    for (let i = 1; i < cur.length - 1; i++) {
      next[i] = 0.25 * cur[i - 1] + 0.5 * cur[i] + 0.25 * cur[i + 1];
    }
    cur = next;
  }
  return cur;
})();

function drawCopy(ctx, w, h, t, state) {
  ctx.fillStyle = '#e9ebf7';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(13,14,19,0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += w / 12) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += h / 8) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

  const N = 68, LAG = 3, baseIdx = 2;
  const maxSpan = PRICE.length - N - LAG - baseIdx - 3;
  const startF = baseIdx + ((t * 3.2) % maxSpan);
  const start = Math.floor(startF), frac = startF - start;

  let tLo = Infinity, tHi = -Infinity;
  for (let i = 0; i <= N + LAG; i++) {
    const v = PRICE[start + i];
    if (v < tLo) tLo = v;
    if (v > tHi) tHi = v;
  }
  if (state.lo === undefined || Math.abs(tLo - state.lo) > (state.hi - state.lo + 1) * 2.5) {
    state.lo = tLo;
    state.hi = tHi;
  } else {
    state.lo += (tLo - state.lo) * 0.06;
    state.hi += (tHi - state.hi) * 0.06;
  }

  const span = state.hi - state.lo;
  const pad = span * 0.24 + 0.8;
  const pillW = Math.max(30, Math.min(44, w * 0.095)), pillH = 18;
  const plotL = w * 0.04, plotR = w - pillW - w * 0.055;
  const plotW = Math.max(80, plotR - plotL), step = plotW / (N - 1);
  const X = (u) => plotL + (u - frac) * step;
  const Y = (v) => h * 0.14 + (1 - (v - state.lo + pad) / (span + pad * 2)) * h * 0.72;

  ctx.save();
  ctx.beginPath();
  ctx.rect(plotL, 0, plotW, h);
  ctx.clip();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const line = (lag, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    let px = X(-1), py = Y(PRICE[start - 1 + LAG - lag]);
    ctx.moveTo(px, py);
    for (let i = 0; i <= N + 1; i++) {
      const cx = X(i), cy = Y(PRICE[start + i + LAG - lag]);
      ctx.quadraticCurveTo(px, py, (px + cx) * 0.5, (py + cy) * 0.5);
      px = cx;
      py = cy;
    }
    ctx.stroke();
  };
  line(LAG, INK, 1.6);
  line(0, BLUE, 2.2);

  // signal / fill markers anchored cleanly to source ticks
  for (let k = start - LAG; k <= start + N; k++) {
    if (k < baseIdx || k % 24 !== 0) continue;
    const x1 = X(k - start), x2 = X(k - start + LAG);
    if (x2 < plotL - 8 || x1 > plotR - 14) continue;
    const y = Y(PRICE[k + LAG]);
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(27,44,242,0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x1, h * 0.9); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = BLUE; ctx.beginPath(); ctx.arc(x1, y, 4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x2, y, 3.6, 0, TAU); ctx.fill(); ctx.stroke();
    if (x2 <= plotR - 26) {
      label(ctx, 'fill', x2 + 7, y < h * 0.28 ? y + 14 : y - 8, INK, 9.5);
    }
  }
  ctx.restore();

  // non-overlapping right-edge HL / BN price tags
  const atEdge = (offset) => {
    const idx = start + N - 1 + offset;
    return PRICE[idx] + (PRICE[idx + 1] - PRICE[idx]) * frac;
  };
  let yHL = clamp(Y(atEdge(LAG)), h * 0.16, h * 0.84);
  let yBN = clamp(Y(atEdge(0)), h * 0.16, h * 0.84);
  const minSep = pillH + 4;
  if (Math.abs(yHL - yBN) < minSep) {
    const mid = clamp((yHL + yBN) * 0.5, h * 0.16 + minSep * 0.5, h * 0.84 - minSep * 0.5);
    const hlAbove = yHL <= yBN;
    yHL = mid + (hlAbove ? -minSep * 0.5 : minSep * 0.5);
    yBN = mid + (hlAbove ? minSep * 0.5 : -minSep * 0.5);
  }
  const pillX = plotR + w * 0.02;
  [[yHL, BLUE, 'HL'], [yBN, INK, 'BN']].forEach(([py, c, name]) => {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.roundRect(pillX, py - pillH * 0.5, pillW, pillH, pillH * 0.5); ctx.fill();
    label(ctx, name, pillX + pillW * 0.5, py + 3.5, '#fff', 9.5, 'center');
  });
  label(ctx, 'hyperliquid → binance  ·  live', plotL, 26, INK);
}

/* ---------------- 4. Ray tracer: spheres + bucket render ---------------- */
function sphere(ctx, x, y, r, stops, spec) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  if (spec) {
    const s = ctx.createRadialGradient(x - r * 0.38, y - r * 0.45, 0, x - r * 0.38, y - r * 0.45, r * 0.32);
    s.addColorStop(0, 'rgba(255,255,255,0.95)'); s.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = s; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
}
function drawRay(ctx, w, h, t) {
  const horizon = h * 0.66;
  let g = ctx.createLinearGradient(0, 0, 0, horizon);
  g.addColorStop(0, '#2a2d3d'); g.addColorStop(1, '#0d0e14');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, horizon);
  g = ctx.createLinearGradient(0, horizon, 0, h);
  g.addColorStop(0, '#22242f'); g.addColorStop(1, '#0a0b0f');
  ctx.fillStyle = g; ctx.fillRect(0, horizon, w, h - horizon);

  const S = [
    { x: 0.5, r: 0.25, stops: [[0, '#aab3ff'], [0.3, '#2b3dff'], [0.85, '#0a148f'], [1, '#040839']], spec: true },
    { x: 0.2, r: 0.15, stops: [[0, '#ffffff'], [0.5, '#d6d7df'], [1, '#6f7180']], spec: false },
    { x: 0.79, r: 0.18, stops: [[0, '#6b6e7a'], [0.35, '#1a1b22'], [1, '#000']], spec: true },
    { x: 0.36, r: 0.07, stops: [[0, '#fff2f7'], [0.5, '#f4a6cf'], [1, '#7a3c63']], spec: true },
  ];
  for (const s of S) {
    const r = s.r * h, x = s.x * w, y = horizon + h * 0.12 - r;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.beginPath(); ctx.ellipse(x, horizon + h * 0.12, r * 1.05, r * 0.18, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.16; ctx.translate(0, (horizon + h * 0.12) * 2); ctx.scale(1, -1);
    sphere(ctx, x, y, r, s.stops, false); ctx.restore();
    sphere(ctx, x, y, r, s.stops, s.spec);
  }

  // bucket rendering overlay, 12 threads
  const cols = 16, rows = 10, tw = w / cols, th = h / rows, total = cols * rows;
  const p = (t * 0.22) % 1.35;
  const done = Math.floor(clamp(p, 0, 1) * total);
  for (let k = done; k < total; k++) {
    const cx = (k % cols) * tw, cy = Math.floor(k / cols) * th;
    ctx.fillStyle = '#0d0e13'; ctx.fillRect(cx, cy, tw + 0.5, th + 0.5);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.strokeRect(cx + 0.5, cy + 0.5, tw - 1, th - 1);
    if (k < done + 12) {
      const L = Math.min(tw, th) * 0.3;
      ctx.strokeStyle = '#8f9aff'; ctx.lineWidth = 1.5; ctx.beginPath();
      ctx.moveTo(cx + 3, cy + 3 + L); ctx.lineTo(cx + 3, cy + 3); ctx.lineTo(cx + 3 + L, cy + 3);
      ctx.moveTo(cx + tw - 3 - L, cy + th - 3); ctx.lineTo(cx + tw - 3, cy + th - 3); ctx.lineTo(cx + tw - 3, cy + th - 3 - L);
      ctx.stroke(); ctx.lineWidth = 1;
    }
  }
  const pct = Math.round(clamp(p, 0, 1) * 100);
  label(ctx, `12 threads  ·  500 spp  ·  ${pct}%`, 18, h - 18, 'rgba(255,255,255,0.75)');
}

/* ---------------- 5. Backtest: candles + equity band ---------------- */
const OHLC = (() => {
  const r = rng(23); const out = []; let p = 100;
  for (let i = 0; i < 3000; i++) {
    const o = p, c = p + (r() - 0.48) * 3; const hi = Math.max(o, c) + r() * 1.6, lo = Math.min(o, c) - r() * 1.6;
    out.push({ o, c, hi, lo }); p = c;
  }
  return out;
})();
const EQUITY = walk(31, 3000, 1.1, 0.12);
function drawBacktest(ctx, w, h, t) {
  ctx.fillStyle = BLUE; ctx.fillRect(0, 0, w, h);
  const N = 46, sF = (t * 2.2) % (OHLC.length - N - 2), s = Math.floor(sF), fr = sF - s;
  const cw = (w * 0.92) / N, x0 = w * 0.04 - fr * cw;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= N; i++) { lo = Math.min(lo, OHLC[s + i].lo); hi = Math.max(hi, OHLC[s + i].hi); }
  const Y = (v) => h * 0.5 + (1 - (v - lo) / (hi - lo)) * h * 0.4;
  ctx.save(); ctx.beginPath(); ctx.rect(w * 0.03, 0, w * 0.94, h); ctx.clip();
  for (let i = 0; i <= N; i++) {
    const k = OHLC[s + i], x = x0 + i * cw + cw / 2, up = k.c >= k.o;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, Y(k.hi)); ctx.lineTo(x, Y(k.lo)); ctx.stroke();
    const y1 = Y(Math.max(k.o, k.c)), bh = Math.max(1.5, Math.abs(Y(k.o) - Y(k.c)));
    if (up) { ctx.fillStyle = '#fff'; ctx.fillRect(x - cw * 0.3, y1, cw * 0.6, bh); }
    else { ctx.fillStyle = BLUE; ctx.fillRect(x - cw * 0.3, y1, cw * 0.6, bh); ctx.strokeRect(x - cw * 0.3 + 0.5, y1 + 0.5, cw * 0.6 - 1, bh - 1); }
  }
  // equity curve with bootstrap band
  let elo = Infinity, ehi = -Infinity;
  for (let i = 0; i <= N; i++) { elo = Math.min(elo, EQUITY[s + i]); ehi = Math.max(ehi, EQUITY[s + i]); }
  const EY = (v) => h * 0.12 + (1 - (v - elo) / (ehi - elo + 1e-6)) * h * 0.28;
  ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.beginPath();
  for (let i = 0; i <= N; i++) { const x = x0 + i * cw + cw / 2, y = EY(EQUITY[s + i]) - 6 - i * 0.25; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  for (let i = N; i >= 0; i--) ctx.lineTo(x0 + i * cw + cw / 2, EY(EQUITY[s + i]) + 6 + i * 0.25);
  ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.2; ctx.beginPath();
  for (let i = 0; i <= N; i++) { const x = x0 + i * cw + cw / 2, y = EY(EQUITY[s + i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke(); ctx.restore();
  label(ctx, 'equity  ±  95% bootstrap ci', w * 0.04, 28, '#fff');
  label(ctx, '13 risk gates', w * 0.96, 28, 'rgba(255,255,255,0.7)', 11, 'right');
}

/* ---------------- 6. QuantMomentumXS: cross-sectional ranks ---------------- */
const ASSETS = (() => { const r = rng(41); return Array.from({ length: 20 }, () => ({ ph: r() * TAU, sp: 0.2 + r() * 0.5, base: (r() - 0.5) * 0.8 })); })();
function drawMomentum(ctx, w, h, t, state) {
  ctx.fillStyle = '#f7f7fb'; ctx.fillRect(0, 0, w, h);
  const vals = ASSETS.map((a) => a.base + Math.sin(t * a.sp + a.ph) * 0.7);
  const order = vals.map((v, i) => i).sort((a, b) => vals[b] - vals[a]);
  if (!state.pos) state.pos = order.map((_, i) => i);
  const rank = []; order.forEach((idx, r) => { rank[idx] = r; });
  const n = ASSETS.length, gap = w * 0.008, bw = (w * 0.9 - gap * (n - 1)) / n, mid = h * 0.52;
  ctx.strokeStyle = 'rgba(13,14,19,0.2)'; ctx.beginPath(); ctx.moveTo(w * 0.05, mid); ctx.lineTo(w * 0.95, mid); ctx.stroke();
  ASSETS.forEach((a, i) => {
    state.pos[i] += (rank[i] - state.pos[i]) * 0.08;
    const x = w * 0.05 + state.pos[i] * (bw + gap), v = vals[i], bh = v * h * 0.34;
    ctx.fillStyle = rank[i] < 5 ? BLUE : rank[i] >= n - 5 ? INK : '#c9cbd8';
    ctx.beginPath();
    if (bh >= 0) ctx.roundRect(x, mid - bh, bw, bh, [4, 4, 0, 0]); else ctx.roundRect(x, mid, bw, -bh, [0, 0, 4, 4]);
    ctx.fill();
  });
  label(ctx, 'long top 5', w * 0.05, 30, BLUE);
  label(ctx, 'short bottom 5', w * 0.95, h - 20, INK, 11, 'right');
  label(ctx, 'vol-adjusted momentum · 20 perps', w * 0.95, 30, 'rgba(13,14,19,0.55)', 11, 'right');
}

/* ---------------- 7. WorldQuant GA: population on a fitness landscape ---------------- */
const POP = (() => { const r = rng(57); return Array.from({ length: 80 }, () => ({ x: r(), y: r(), peak: r() < 0.6 ? 0 : 1, ox: (r() - 0.5) * 0.12, oy: (r() - 0.5) * 0.12, ph: r() * TAU })); })();
const PEAKS = [{ x: 0.36, y: 0.46 }, { x: 0.72, y: 0.6 }];
function drawWQ(ctx, w, h, t) {
  ctx.fillStyle = INK; ctx.fillRect(0, 0, w, h);
  PEAKS.forEach((p, i) => {
    for (let k = 9; k >= 1; k--) {
      ctx.strokeStyle = `rgba(143,154,255,${0.05 + (9 - k) * 0.025})`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(p.x * w, p.y * h, k * w * (i ? 0.028 : 0.04), k * h * (i ? 0.035 : 0.05), 0.4, 0, TAU); ctx.stroke();
    }
  });
  const period = 7, g = (t % period) / period, e = ease(clamp(g * 1.25, 0, 1));
  POP.forEach((d, i) => {
    const p = PEAKS[d.peak];
    const tx = p.x + d.ox * (1.3 - e), ty = p.y + d.oy * (1.3 - e);
    const x = (d.x + (tx - d.x) * e) * w + Math.sin(t * 2 + d.ph) * 2;
    const y = (d.y + (ty - d.y) * e) * h + Math.cos(t * 2 + d.ph) * 2;
    const best = i < 6;
    if (best) { ctx.fillStyle = 'rgba(27,44,242,0.35)'; ctx.beginPath(); ctx.arc(x, y, 9, 0, TAU); ctx.fill(); }
    ctx.fillStyle = best ? '#8f9aff' : 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(x, y, best ? 3.6 : 2.2, 0, TAU); ctx.fill();
  });
  label(ctx, 'generation ' + String(Math.floor(g * 40) + 1).padStart(2, '0') + ' / 40', 18, 28, '#fff');
  label(ctx, 'genes × sim settings', w - 18, h - 18, 'rgba(255,255,255,0.6)', 11, 'right');
}

/* ---------------- 8. Vulpes Racing: lap around a circuit ---------------- */
function trackPoint(u, w, h) {
  const x = 0.5 + 0.36 * Math.cos(u) + 0.06 * Math.cos(2 * u + 0.8) + 0.03 * Math.sin(3 * u);
  const y = 0.5 + 0.3 * Math.sin(u) + 0.08 * Math.sin(2 * u) - 0.04 * Math.cos(3 * u + 0.4);
  return [x * w, y * h];
}
function drawRacing(ctx, w, h, t) {
  ctx.fillStyle = '#e3e5f0'; ctx.fillRect(0, 0, w, h);
  const path = new Path2D();
  for (let i = 0; i <= 200; i++) { const [x, y] = trackPoint((i / 200) * TAU, w, h); i ? path.lineTo(x, y) : path.moveTo(x, y); }
  path.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK; ctx.lineWidth = h * 0.13; ctx.stroke(path);
  ctx.strokeStyle = '#2a2c37'; ctx.lineWidth = h * 0.11; ctx.stroke(path);
  ctx.setLineDash([8, 10]); ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1.5; ctx.stroke(path); ctx.setLineDash([]);

  const [sx, sy] = trackPoint(0, w, h);
  ctx.fillStyle = '#fff'; ctx.fillRect(sx - h * 0.055, sy - 2, h * 0.11, 4);

  const lap = 6, u = ((t % lap) / lap) * TAU;
  // trail
  for (let k = 0; k < 40; k++) {
    const [x, y] = trackPoint(u - k * 0.02, w, h);
    ctx.fillStyle = `rgba(27,44,242,${0.5 * (1 - k / 40)})`; ctx.beginPath(); ctx.arc(x, y, 3.2 * (1 - k / 50), 0, TAU); ctx.fill();
  }
  const [x, y] = trackPoint(u, w, h), [x2, y2] = trackPoint(u + 0.01, w, h);
  const a = Math.atan2(y2 - y, x2 - x), L = h * 0.07;
  ctx.save(); ctx.translate(x, y); ctx.rotate(a);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.roundRect(-L / 2, -L * 0.18, L, L * 0.36, L * 0.12); ctx.fill();
  ctx.fillStyle = BLUE; ctx.fillRect(L * 0.38, -L * 0.3, L * 0.12, L * 0.6); ctx.fillRect(-L * 0.55, -L * 0.28, L * 0.1, L * 0.56);
  ctx.fillStyle = INK; [[-0.3, -0.26], [-0.3, 0.26], [0.25, -0.26], [0.25, 0.26]].forEach(([px, py]) => ctx.fillRect(px * L - L * 0.07, py * L - L * 0.06, L * 0.14, L * 0.12));
  ctx.restore();

  const lt = (t % lap) / lap * 72.4;
  label(ctx, `lap  01:${lt.toFixed(1).padStart(4, '0')}`, 18, 28, INK);
  label(ctx, 'formula student', w - 18, h - 18, 'rgba(13,14,19,0.55)', 11, 'right');
}

/* ---------------- 0. OrderFlow WASM: candles + S/R bands + DOM ---------------- */
const OF_OHLC = (() => {
  const r = rng(13); const out = []; let p = 100;
  for (let i = 0; i < 1200; i++) {
    const o = p, c = p + (r() - 0.49) * 2.4;
    const hi = Math.max(o, c) + r() * 1.3, lo = Math.min(o, c) - r() * 1.3;
    out.push({ o, c, hi, lo }); p = c;
  }
  return out;
})();

function drawOrderflow(ctx, w, h, t) {
  ctx.fillStyle = INK; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1;
  for (let x = 0; x < w; x += w / 10) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += h / 6) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

  const plotW = w * 0.78;
  // Translucent R1 / S1 / LVN bands spanning chart area
  ctx.fillStyle = 'rgba(249,115,22,0.14)'; ctx.fillRect(0, h * 0.19, plotW, h * 0.08);
  ctx.strokeStyle = 'rgba(251,146,60,0.65)'; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, h * 0.23); ctx.lineTo(plotW, h * 0.23); ctx.stroke();

  ctx.fillStyle = 'rgba(56,189,248,0.13)'; ctx.fillRect(0, h * 0.56, plotW, h * 0.09);
  ctx.strokeStyle = 'rgba(56,189,248,0.75)'; ctx.setLineDash([]);
  ctx.beginPath(); ctx.moveTo(0, h * 0.605); ctx.lineTo(plotW, h * 0.605); ctx.stroke();

  ctx.fillStyle = 'rgba(245,158,11,0.10)'; ctx.fillRect(0, h * 0.71, plotW, h * 0.07);

  const N = 34, sF = (t * 2.5) % (OF_OHLC.length - N - 2), s = Math.floor(sF), fr = sF - s;
  const cw = (plotW * 0.92) / N, x0 = plotW * 0.03 - fr * cw;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= N; i++) { lo = Math.min(lo, OF_OHLC[s + i].lo); hi = Math.max(hi, OF_OHLC[s + i].hi); }
  const Y = (v) => h * 0.16 + (1 - (v - lo) / (hi - lo + 1e-6)) * h * 0.62;

  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, plotW, h * 0.84); ctx.clip();
  for (let i = 0; i <= N; i++) {
    const k = OF_OHLC[s + i], x = x0 + i * cw + cw / 2, up = k.c >= k.o;
    ctx.strokeStyle = up ? '#22c55e' : '#ef4444'; ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(x, Y(k.hi)); ctx.lineTo(x, Y(k.lo)); ctx.stroke();
    const y1 = Y(Math.max(k.o, k.c)), bh = Math.max(2, Math.abs(Y(k.o) - Y(k.c)));
    ctx.fillStyle = up ? '#22c55e' : '#ef4444';
    ctx.fillRect(x - cw * 0.28, y1, cw * 0.56, bh);
  }
  ctx.restore();

  // DOM sidebar bars on right edge
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.moveTo(plotW, 0); ctx.lineTo(plotW, h); ctx.stroke();
  const rows = 11, rh = (h * 0.72) / rows, ry0 = h * 0.14;
  for (let r = 0; r < rows; r++) {
    const bw = (0.25 + 0.65 * Math.abs(Math.sin(t * 0.9 + r * 0.85))) * (w - plotW - 18);
    ctx.fillStyle = r < 5 ? '#f97316' : '#22c55e';
    ctx.fillRect(plotW + 8, ry0 + r * rh, bw, Math.max(4, rh * 0.6));
  }

  label(ctx, 'hyperliquid + binance  ·  wasm', 18, 28, 'rgba(255,255,255,0.82)');
  label(ctx, 'live terminal', w - 18, h - 18, '#8f9aff', 11, 'right');
}

/* ---------------- Data ---------------- */
export const projects = [
  { title: 'OrderFlow WASM Terminal', tags: 'Rust WASM • Hyperliquid • Binance • Order Flow', meta: 'Real-time multi-pane candlestick, CVD/OI, dual-tier DOM persistence and empirical VPVR/LVN support bands running in-browser.', href: '/lab/orderflow/', draw: drawOrderflow },
  { title: 'Alpha Factory', tags: 'Python • NumPy • DSL / AST • Statistics', meta: 'Automated factor mining: a safe Fast-Expression DSL, GP evolution and a locked out-of-sample statistical audit.', href: '/cv/', draw: drawAlpha },
  { title: 'Flappy Bill', tags: 'Kotlin • Jetpack Compose • Android', meta: 'Procedural Android arcade game with a Canvas-drawn skyline and real-time synthesized PCM audio. Zero image or audio assets.', href: 'https://github.com/SomnusOWO/kotlinfinal', draw: drawFlappy },
  { title: 'Copy-Trading Monorepo', tags: 'Python • WebSockets • SQLite • Ops', meta: 'Hyperliquid signal monitoring, Binance Futures execution and a 16-task verification suite that runs in about 2 seconds.', href: '/portfolio/copy-trading/', draw: drawCopy },
  { title: 'Ray Tracer, 10× Faster', tags: 'C++17 • OpenMP • BVH • Profiling', meta: 'Row-level OpenMP scheduling, thread-local RNG and an out-of-bounds fix that restored a 19.41× BVH speedup.', href: '/cv/', draw: drawRay },
  { title: 'Risk-Gated Paper Trading', tags: 'Python • Property Testing • mypy', meta: 'A 13-gate entry state machine, gap-honest fills, bootstrap confidence intervals and 90+ tests.', href: '/cv/', draw: drawBacktest },
  { title: 'QuantMomentumXS', tags: 'Python • pandas • Quant Research', meta: 'Cross-sectional vol-adjusted momentum with a causality harness that matched 1,054 trades exactly.', href: '/cv/', draw: drawMomentum },
  { title: 'WorldQuant BRAIN Runner', tags: 'Python • Genetic Algorithms • YAML', meta: 'Simulation runner and genetic optimizer that evolves gene pools and simulation settings together.', href: 'https://github.com/SomnusOWO/WorldQuant_Simulation', draw: drawWQ },
  { title: 'NYCU Vulpes Racing', tags: 'Formula Student • Team', meta: 'Team member on NYCU\u2019s student Formula team, 2025 to Aug 2026.', href: '/cv/', draw: drawRacing },
];
