import init, { FerroChart } from './wasm/ferrochart_wasm.js';
import { computeLevels } from './levels.js';
import {
  INTERVAL_MS,
  SYM_CFG,
  buildBootstrapData,
  buildDomData,
  pollBinanceFuturesLive,
} from './data.js';

let wasmReady = false;
let wasmInitPromise = null;
let chart = null;
let chartInterval = '';
let srLayerId = null;
let candlesSeries = null;
let deltaSeries = null;
let perpCvdSeries = null;
let spotCvdSeries = null;
let oiSeries = null;
let overlayIndicator = null;
let overlayKind = '';

let curSymbol = 'ETHUSDT';
let curInterval = '5m';
let curMode = 'hybrid';
let curBnFutActive = false;
let showSR = true;
let srLines = [];

let hlWs = null;
let spotWs = null;
let domTimer = null;
let liveTimer = null;
let levelsTimer = null;
let retryTimer = null;
let sessionSeq = 0;

let lastLevels = null;
let lastDom = null;
let cachedDailyBars = [];
let cachedBn1h = [];
let cachedSpot1h = [];
let lastCandleTimes = [];
let lastInitialVisibleCount = 160;

const clientCache = new Map();
const inflightBootstrap = new Map();

let basePerpCvd = 0;
let baseSpotCvd = 0;
let lastFutBarTime = 0;
let lastBnBarTime = 0;
let lastSpotBarTime = 0;
let lastFutBarDelta = 0;
let lastSpotBarDelta = 0;
let hlLiveTradeDeltaM = 0;
let lastFutAggId = 0;
let lastHlTid = 0;

let hlWsOpen = false;
let spotWsOpen = false;
let futLiveOk = false;

let liveFutLast = 0;
let liveSpotLast = 0;
let liveOiK = 0;
let tapeRows = [];
let largePrintCount = 0;

const $ = (id) => document.getElementById(id);

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ESC_MAP[c]);
}

function fmtPx(px) {
  if (!Number.isFinite(px)) return '--';
  if (px >= 1000) return `$${px.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (px >= 100) return `$${px.toFixed(2)}`;
  if (px >= 1) return `$${px.toFixed(3)}`;
  return `$${px.toFixed(4)}`;
}

function setWsStatus(live, label) {
  const el = $('ws-status');
  el.textContent = label || (live ? '● LIVE' : '○ 重連中');
  el.classList.toggle('reconnecting', !live);
}

function syncLiveBadge() {
  if (hlWsOpen && (futLiveOk || spotWsOpen)) {
    setWsStatus(true, curMode === 'hl' ? '● HL LIVE' : '● LIVE 雙源');
  } else if (hlWsOpen) {
    setWsStatus(true, curBnFutActive ? '● HL WS' : '● HL LIVE');
  } else if (futLiveOk || spotWsOpen) {
    setWsStatus(true, '● LIVE (REST)');
  } else {
    setWsStatus(false, '○ 重連中');
  }
}

function updateBasisHeader() {
  if (liveFutLast > 0) $('m-fut').textContent = fmtPx(liveFutLast);
  if (liveSpotLast > 0) $('m-spot').textContent = fmtPx(liveSpotLast);
  if (liveFutLast > 0 && liveSpotLast > 0) {
    const diff = liveFutLast - liveSpotLast;
    const bps = (diff / liveSpotLast) * 10000;
    const dec = liveFutLast < 200 ? 3 : 2;
    const el = $('m-basis');
    el.textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(dec)} (${bps >= 0 ? '+' : ''}${bps.toFixed(1)}bp)`;
    el.className = diff >= 0 ? 'pos' : 'neg';
  }
}

function updatePaneLegend(bnActive) {
  $('l-p1-lbl').textContent = bnActive ? '永續Delta($M)' : 'HL流量 proxy($M)';
  $('l-p2-lbl').textContent = bnActive ? 'BN永續CVD' : 'HL累積流量';
  $('l-p3-lbl').textContent = bnActive ? 'BN OI(k)' : 'HL OI(k)';
}

function clearSR() {
  if (!chart) return;
  for (const ln of srLines) {
    try { ln.remove(); } catch {}
  }
  srLines = [];
  if (srLayerId !== null) {
    try { chart.invalidateLayer(srLayerId); } catch {}
  }
}

function updateRegimeHeader(levels) {
  const el = $('m-regime');
  if (!el) return;
  if (!levels || !levels.regime) {
    el.textContent = '--';
    el.className = '';
    el.title = '';
    return;
  }
  const isUp = levels.regime === 'UPTREND';
  const dist = Number(levels.ema50DistPct || 0);
  const sign = dist >= 0 ? '+' : '';
  el.textContent = `${isUp ? '多頭' : '空頭'} ${sign}${dist.toFixed(1)}%`;
  el.className = isUp ? 'pos' : 'neg';
  el.title = `${levels.regimeNote || ''} | ${levels.vpvrSource || ''} | ATR1D ${fmtPx(levels.atr1d)} | EMA50 ${fmtPx(levels.ema50)}`;
}

const SUP_LAYER_STYLE = [
  ['rgba(56,189,248,0.78)', 'rgba(56,189,248,0.13)'],
  ['rgba(34,197,94,0.75)', 'rgba(34,197,94,0.12)'],
  ['rgba(16,185,129,0.85)', 'rgba(16,185,129,0.16)'],
];
const SUP_LINE_STYLE = [
  ['#38bdf8', 1.6],
  ['#22c55e', 1.4],
  ['#10b981', 1.6],
];
const RES_LAYER_STYLE = [
  ['rgba(249,115,22,0.68)', 'rgba(249,115,22,0.12)'],
  ['rgba(239,68,68,0.52)', 'rgba(239,68,68,0.10)'],
];
const RES_LINE_STYLE = [
  ['#fb923c', 1.5],
  ['#f87171', 1.2],
];

function buildSrLayerCommands(ctx) {
  if (!showSR || !lastLevels) return [];
  const r = ctx.rect;
  if (!r || r.width <= 0 || r.height <= 0) return [];
  const cmds = [];

  const pushBand = (lo, hi, lineColor, fillColor, dash) => {
    const yLo = ctx.priceToY(lo);
    const yHi = ctx.priceToY(hi);
    if (!Number.isFinite(yLo) || !Number.isFinite(yHi)) return;
    const yTop = Math.min(yLo, yHi);
    const yBot = Math.max(yLo, yHi);
    if (yBot < r.y || yTop > r.y + r.height) return;
    const cTop = Math.max(r.y, yTop);
    const cBot = Math.min(r.y + r.height, yBot);
    cmds.push({
      type: 'rect',
      x: r.x,
      y: cTop,
      width: r.width,
      height: Math.max(1, cBot - cTop),
      color: fillColor,
    });
    if (yTop >= r.y && yTop <= r.y + r.height) {
      cmds.push({ type: 'line', x1: r.x, y1: yTop, x2: r.x + r.width, y2: yTop, color: lineColor, width: 1, dash });
    }
    if (yBot >= r.y && yBot <= r.y + r.height) {
      cmds.push({ type: 'line', x1: r.x, y1: yBot, x2: r.x + r.width, y2: yBot, color: lineColor, width: 1, dash });
    }
  };

  if (lastLevels.lvn && Number.isFinite(lastLevels.lvn.lo) && Number.isFinite(lastLevels.lvn.hi)) {
    pushBand(lastLevels.lvn.lo, lastLevels.lvn.hi, 'rgba(245,158,11,0.70)', 'rgba(245,158,11,0.08)', 'dotted');
  }
  const ress = Array.isArray(lastLevels.resistances) ? lastLevels.resistances : [];
  ress.forEach((z, idx) => {
    const [line, fill] = RES_LAYER_STYLE[idx] || RES_LAYER_STYLE[RES_LAYER_STYLE.length - 1];
    pushBand(z.lo, z.hi, line, fill, 'dashed');
  });
  const sups = Array.isArray(lastLevels.supports) ? lastLevels.supports : [];
  sups.forEach((z, idx) => {
    const [line, fill] = SUP_LAYER_STYLE[idx] || SUP_LAYER_STYLE[SUP_LAYER_STYLE.length - 1];
    pushBand(z.lo, z.hi, line, fill, 'solid');
  });
  return cmds;
}

function renderLevelsMatrix(levels) {
  const noteEl = $('levels-regime-note');
  const metaEl = $('levels-vpvr-meta');
  const gridEl = $('levels-matrix');
  if (!gridEl) return;

  if (!levels) {
    if (noteEl) noteEl.textContent = '載入 730D 結構實量與即時波動結構中…';
    if (metaEl) metaEl.textContent = '--';
    gridEl.innerHTML = '';
    return;
  }

  if (noteEl) noteEl.textContent = levels.regimeNote || '--';
  if (metaEl) {
    const sign = Number(levels.ema50DistPct || 0) >= 0 ? '+' : '';
    metaEl.textContent = `${levels.vpvrSource || '--'} · ATR1D ${fmtPx(levels.atr1d)} · EMA50 ${fmtPx(levels.ema50)} (${sign}${Number(levels.ema50DistPct || 0).toFixed(2)}%)`;
  }

  const cards = [];
  const ress = Array.isArray(levels.resistances) ? [...levels.resistances].reverse() : [];
  for (const r of ress) {
    const dist = Number(r.distPct || 0);
    cards.push(`
      <article class="lvl-card">
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--res">${esc(r.label)} · 壓力</span>
          <span class="lvl-score">${Number(r.score || 0)}/100</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(r.mid))}</div>
        <div class="lvl-range">${esc(fmtPx(r.lo))} – ${esc(fmtPx(r.hi))} · <strong class="neg">${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags">${(r.tags || []).map((t) => `<span class="lvl-tag">${esc(t)}</span>`).join('')}</div>
      </article>
    `);
  }

  const sups = Array.isArray(levels.supports) ? levels.supports : [];
  for (const s of sups) {
    const dist = Number(s.distPct || 0);
    cards.push(`
      <article class="lvl-card">
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--sup">${esc(s.label)} · 支撐</span>
          <span class="lvl-score">${Number(s.score || 0)}/100</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(s.mid))}</div>
        <div class="lvl-range">${esc(fmtPx(s.lo))} – ${esc(fmtPx(s.hi))} · <strong class="pos">${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags">${(s.tags || []).map((t) => `<span class="lvl-tag ${t === '前低防掃針' ? 'lvl-tag--warn' : ''}">${esc(t)}</span>`).join('')}</div>
      </article>
    `);
  }

  if (levels.lvn && Number.isFinite(levels.lvn.lo)) {
    const l = levels.lvn;
    const dist = Number(l.distPct || 0);
    cards.push(`
      <article class="lvl-card">
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--lvn">LVN 真空帶</span>
          <span class="lvl-score">${Number(l.bins || 0)} bins</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(l.lo))} – ${esc(fmtPx(l.hi))}</div>
        <div class="lvl-range">中心 ${esc(fmtPx(l.mid))} · <strong>${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags"><span class="lvl-tag lvl-tag--warn">${esc(l.note || '低量加速區')}</span></div>
      </article>
    `);
  }

  if (levels.tacticalAbsorption && Number.isFinite(levels.tacticalAbsorption.price)) {
    const ta = levels.tacticalAbsorption;
    const dist = Number(ta.distPct || 0);
    cards.push(`
      <article class="lvl-card">
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--abs">1H 吸籌共振</span>
          <span class="lvl-score">強度 ${Number(ta.strength || 0).toFixed(2)}</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(ta.price))}</div>
        <div class="lvl-range">${ta.side === 'support' ? '下方承接' : '上方換手'} · <strong>${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags"><span class="lvl-tag">${esc(ta.note || '1H 被動買單吸籌共振點')}</span></div>
      </article>
    `);
  }

  gridEl.innerHTML = cards.join('');
}

function renderLevels(levels) {
  clearSR();
  updateRegimeHeader(levels);
  renderLevelsMatrix(levels);
  if (chart && srLayerId !== null) {
    try { chart.invalidateLayer(srLayerId); } catch {}
  }
  if (!chart || !candlesSeries || !showSR || !levels) return;

  const drawnPrices = [];
  const minGap = Math.max(Number(levels.atr1d || 0) * 0.28, Number(levels.curPx || 0) * 0.015);
  const isClear = (px) => drawnPrices.every((p) => Math.abs(px - p) >= minGap);

  const drawLine = (opts) => {
    try {
      srLines.push(candlesSeries.createPriceLine({ ...opts, axisLabelVisible: true }));
      drawnPrices.push(opts.price);
    } catch (e) {
      console.warn('SR line err:', e);
    }
  };

  const ress = Array.isArray(levels.resistances) ? levels.resistances : [];
  ress.forEach((r, idx) => {
    const [color, lineWidth] = RES_LINE_STYLE[idx] || RES_LINE_STYLE[RES_LINE_STYLE.length - 1];
    const tagStr = Array.isArray(r.tags) ? r.tags.slice(0, 2).join('·') : '';
    drawLine({
      price: r.mid,
      title: `${r.label} ${fmtPx(r.mid)}${tagStr ? ' ' + tagStr : ''}`,
      color,
      lineStyle: idx === 0 ? 'dashed' : 'dotted',
      lineWidth,
    });
  });

  const sups = Array.isArray(levels.supports) ? levels.supports : [];
  sups.forEach((s, idx) => {
    const [color, lineWidth] = SUP_LINE_STYLE[idx] || SUP_LINE_STYLE[SUP_LINE_STYLE.length - 1];
    const tags = Array.isArray(s.tags) ? s.tags : [];
    const mainTags = tags.filter((t) => t !== '前低防掃針').slice(0, 2).join('·');
    const warn = tags.includes('前低防掃針') ? ' ⚠前低' : '';
    drawLine({
      price: s.mid,
      title: `${s.label} ${fmtPx(s.mid)}${mainTags ? ' ' + mainTags : ''}${warn}`,
      color,
      lineStyle: 'solid',
      lineWidth,
    });
  });

  if (levels.lvn && Number.isFinite(levels.lvn.lo) && Number.isFinite(levels.lvn.hi)) {
    const lvnCands = [levels.lvn.mid, levels.lvn.lo, levels.lvn.hi];
    const lvnPx = lvnCands.find((px) => Number.isFinite(px) && isClear(px));
    if (lvnPx !== undefined) {
      drawLine({
        price: lvnPx,
        title: `LVN 真空 ${fmtPx(levels.lvn.lo)}–${fmtPx(levels.lvn.hi)}`,
        color: '#f59e0b',
        lineStyle: 'dotted',
        lineWidth: 1.1,
      });
    }
  }

  if (levels.tacticalAbsorption && Number.isFinite(levels.tacticalAbsorption.price)) {
    const ta = levels.tacticalAbsorption;
    if (isClear(ta.price)) {
      drawLine({
        price: ta.price,
        title: `1H吸收 ${fmtPx(ta.price)}`,
        color: '#7dd3fc',
        lineStyle: 'dotted',
        lineWidth: 1.1,
      });
    }
  }
}

function refreshLevelsLocal() {
  if (!cachedDailyBars.length || liveFutLast <= 0) return;
  try {
    const cfg = SYM_CFG[curSymbol] || { hl: curSymbol };
    lastLevels = computeLevels({
      symbol: curSymbol,
      curPx: liveFutLast,
      dailyBars: cachedDailyBars,
      vpvrSource: `HL:${cfg.hl} 1D (${cachedDailyBars.length}D)`,
      perp1hBars: curBnFutActive ? cachedBn1h : [],
      spot1hBars: cachedSpot1h,
      domData: lastDom,
    });
    renderLevels(lastLevels);
  } catch (e) {
    console.warn('local levels recompute err:', e);
  }
}

function closeSocketsAndTimers() {
  if (hlWs) {
    try { hlWs.close(); } catch {}
    hlWs = null;
  }
  if (spotWs) {
    try { spotWs.close(); } catch {}
    spotWs = null;
  }
  if (domTimer) { clearInterval(domTimer); domTimer = null; }
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  if (levelsTimer) { clearInterval(levelsTimer); levelsTimer = null; }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  hlWsOpen = false;
  spotWsOpen = false;
  futLiveOk = false;
}

function renderDOM(data) {
  if (!data || !data.rows) return;
  lastDom = data;
  const sImb = data.imbalance.spot5pct;
  const fImb = data.imbalance.fut02pct;
  const cov = data.spotCoverage;
  const lblEl = $('imb-spot-lbl');
  if (lblEl) {
    if (cov && cov.degraded) {
      lblEl.textContent = 'Spot 降級(限流)';
      lblEl.title = 'Binance Vision Spot 暫無資料';
    } else if (cov) {
      const ageTag = cov.deepBookAgeSec != null ? `深${Math.round(cov.deepBookAgeSec)}s` : '近檔';
      lblEl.textContent = `Spot -${Number(cov.downPct || 0).toFixed(1)}%/+${Number(cov.upPct || 0).toFixed(1)}% (${ageTag})`;
      lblEl.title = `現貨掛單覆蓋 [${fmtPx(cov.minBid)} ~ ${fmtPx(cov.maxAsk)}] · 瀏覽器本地快照數 ${data.snapshotCount || 0}`;
    } else {
      lblEl.textContent = 'Spot ±5% Imb';
    }
  }

  const fLblEl = $('imb-fut-lbl');
  if (fLblEl) {
    fLblEl.textContent = data.perpSource === 'HL' ? 'HL ±1% Imb' : 'Perp ±0.2% Imb';
  }

  const sEl = $('imb-spot');
  if (sImb) {
    sEl.textContent = `${sImb.imbPct >= 0 ? '+' : ''}${sImb.imbPct}% ($${sImb.bidM}M / $${sImb.askM}M)`;
    sEl.className = `v ${sImb.imbPct >= 0 ? 'pos' : 'neg'}`;
  } else {
    sEl.textContent = '現貨REST冷卻';
    sEl.className = 'v';
  }

  const fEl = $('imb-fut');
  if (fImb) {
    fEl.textContent = `${fImb.imbPct >= 0 ? '+' : ''}${fImb.imbPct}% ($${fImb.bidM}M / $${fImb.askM}M)`;
    fEl.className = `v ${fImb.imbPct >= 0 ? 'pos' : 'neg'}`;
  }

  const snapInfo = Number(data.snapshotCount || 0) > 0 ? ` · ${data.snapshotCount}快照` : '';
  const srcName = data.perpSource === 'HL' ? 'HL l2Book' : 'BN永續';
  $('dom-sub').textContent = data.spotDegraded
    ? `僅顯示 ${srcName} DOM${snapInfo}`
    : `深綠/橘=現貨 · 亮綠/紅=${srcName}${snapInfo}`;

  const maxVol = Math.max(1.0, ...data.rows.map((r) => Math.max(r.totBidM, r.totAskM)));
  const list = $('dom-list');
  list.innerHTML = data.rows.map((r) => {
    const sbW = (r.spotBidM / maxVol) * 100;
    const fbW = (r.futBidM / maxVol) * 100;
    const saW = (r.spotAskM / maxVol) * 100;
    const faW = (r.futAskM / maxVol) * 100;
    const valTxt = r.totBidM >= r.totAskM ? `+${r.totBidM.toFixed(1)}M` : `-${r.totAskM.toFixed(1)}M`;
    const cls = r.totBidM >= r.totAskM ? 'pos' : 'neg';
    let badgeHtml = '';
    if (r.wallState === 'SOLID') badgeHtml = '<span class="wall-badge wall-solid">實</span>';
    else if (r.wallState === 'FLASH') badgeHtml = '<span class="wall-badge wall-flash">閃</span>';
    else if (r.wallState === 'NEW') badgeHtml = '<span class="wall-badge wall-new">新</span>';
    const persTip = `Bid持續率 ${(Number(r.bidPersist || 0) * 100).toFixed(0)}% / Ask持續率 ${(Number(r.askPersist || 0) * 100).toFixed(0)}% (本地 ${data.snapshotCount || 0} 次快照，累積 3 次開始辨識實/閃)`;
    return `
      <div class="dom-row ${r.isCurrent ? 'cur' : ''}" title="${persTip}">
        <span class="dom-px">${r.label}</span>
        <div class="bar-track bid">
          <div class="seg-fb" style="width:${fbW.toFixed(1)}%"></div>
          <div class="seg-sb" style="width:${sbW.toFixed(1)}%"></div>
        </div>
        <div class="bar-track ask">
          <div class="seg-sa" style="width:${saW.toFixed(1)}%"></div>
          <div class="seg-fa" style="width:${faW.toFixed(1)}%"></div>
        </div>
        <span class="dom-val ${cls}">${(r.totBidM === 0 && r.totAskM === 0) ? '0' : valTxt}${badgeHtml}</span>
      </div>
    `;
  }).join('');
}

async function refreshDOM(mySeq) {
  const sym = curSymbol;
  const mode = curMode;
  try {
    const data = await buildDomData(sym, mode, true);
    if (!data || mySeq !== sessionSeq || curSymbol !== sym) return;
    renderDOM(data);
  } catch (e) {
    console.warn('dom poll err:', e);
  }
}

function pushTape(venue, isSell, price, qty, tsMs = Date.now()) {
  const notional = price * qty;
  const minThresh = SYM_CFG[curSymbol]?.tapeMin || 50_000;
  if (notional < minThresh) return;
  largePrintCount += 1;
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  tapeRows.unshift({
    ts: `${hh}:${mm}:${ss}`,
    venue,
    isSell,
    price,
    k: notional / 1000,
  });
  if (tapeRows.length > 40) tapeRows.length = 40;
  $('tape-count').textContent = `${largePrintCount} 筆大單`;
  $('tape-list').innerHTML = tapeRows.map((r) => {
    const badgeCls = r.venue === 'HL' ? 'badge-hl' : r.venue === 'PERP' ? 'badge-perp' : 'badge-spot';
    return `
      <div class="tape-row">
        <span style="color:var(--ink-2)">${r.ts}</span>
        <span class="badge ${badgeCls}">${r.venue}</span>
        <span class="${r.isSell ? 'neg' : 'pos'}" style="font-weight:700">${r.isSell ? 'SELL' : 'BUY'}</span>
        <span>${fmtPx(r.price)}</span>
        <span class="${r.isSell ? 'neg' : 'pos'}" style="text-align:right;font-weight:700">$${r.k.toFixed(1)}k</span>
      </div>
    `;
  }).join('');
}

async function pollLiveBinance(mySeq) {
  if (curMode !== 'hybrid' || !curBnFutActive) return;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  try {
    const d = await pollBinanceFuturesLive(mySym, myIv, lastFutAggId);
    if (!d || mySeq !== sessionSeq || curSymbol !== mySym || curInterval !== myIv) return;

    futLiveOk = true;
    syncLiveBadge();

    if (d.lastAggId > lastFutAggId) {
      lastFutAggId = d.lastAggId;
    }

    if (Array.isArray(d.klines) && d.klines.length > 0) {
      const cur = d.klines[d.klines.length - 1];
      const prev = d.klines.length >= 2 ? d.klines[d.klines.length - 2] : null;
      if (!hlWsOpen && cur.time >= lastFutBarTime) {
        if (cur.time > lastFutBarTime && lastFutBarTime > 0 && prev && prev.time === lastFutBarTime) {
          candlesSeries?.update({
            time: prev.time, open: prev.open, high: prev.high, low: prev.low, close: prev.close, volume: prev.volume,
          });
        }
        candlesSeries?.update({
          time: cur.time, open: cur.open, high: cur.high, low: cur.low, close: cur.close, volume: cur.volume,
        });
        if (lastCandleTimes.length && cur.time > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(cur.time);
        }
        liveFutLast = cur.close;
        updateBasisHeader();
      }

      // Align Delta/CVD strictly with rendered candle timestamps <= lastFutBarTime
      const targetBar = cur.time <= lastFutBarTime ? cur : (prev && prev.time <= lastFutBarTime ? prev : null);
      if (targetBar && Number.isFinite(targetBar.time) && (!ivMs || targetBar.time % ivMs === 0) && targetBar.time >= lastBnBarTime) {
        if (targetBar.time > lastBnBarTime && lastBnBarTime > 0) {
          if (prev && prev.time === lastBnBarTime) {
            deltaSeries?.update({ time: prev.time, value: prev.deltaM, color: prev.deltaM >= 0 ? '#22c55e' : '#ef4444' });
            perpCvdSeries?.update({ time: prev.time, value: basePerpCvd + prev.deltaM });
            basePerpCvd += prev.deltaM;
          } else {
            basePerpCvd += lastFutBarDelta;
          }
          lastBnBarTime = targetBar.time;
        } else if (lastBnBarTime === 0) {
          lastBnBarTime = targetBar.time;
        }
        lastFutBarDelta = targetBar.deltaM;
        const curPerpCvd = basePerpCvd + targetBar.deltaM;
        deltaSeries?.update({ time: targetBar.time, value: targetBar.deltaM, color: targetBar.deltaM >= 0 ? '#22c55e' : '#ef4444' });
        perpCvdSeries?.update({ time: targetBar.time, value: curPerpCvd });
        $('l-pcvd').textContent = `${curPerpCvd >= 0 ? '+' : ''}${curPerpCvd.toFixed(1)}M`;
      }
    }

    if (Number.isFinite(d.oiK) && d.oiK > 0) {
      liveOiK = d.oiK;
      $('m-oi').textContent = `${d.oiK.toFixed(1)}k`;
      if (oiSeries && lastFutBarTime > 0) {
        oiSeries.update({ time: lastFutBarTime, value: d.oiK });
      }
    }
    if (Number.isFinite(d.fundingPct)) {
      $('m-fund').textContent = `${d.fundingPct >= 0 ? '+' : ''}${d.fundingPct.toFixed(4)}%`;
      $('m-fund').title = 'Binance 8H Funding Rate';
    }
    if (Array.isArray(d.trades)) {
      for (const tr of d.trades) {
        pushTape('PERP', Boolean(tr.isSell), tr.price, tr.qty, tr.ts);
      }
    }
  } catch (e) {
    futLiveOk = false;
    syncLiveBadge();
    console.warn('live binance poll err:', e);
  }
}

function connectHlStream(mySeq) {
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const coin = SYM_CFG[mySym]?.hl || mySym.replace(/USDT$/, '');

  const openHl = () => {
    if (mySeq !== sessionSeq) return;
    hlWs = new WebSocket('wss://api.hyperliquid.xyz/ws');
    hlWs.onopen = () => {
      if (mySeq !== sessionSeq) {
        try { hlWs.close(); } catch {}
        return;
      }
      hlWsOpen = true;
      syncLiveBadge();
      const subs = [
        { type: 'candle', coin, interval: myIv },
        { type: 'trades', coin },
        { type: 'activeAssetCtx', coin },
      ];
      for (const subscription of subs) {
        hlWs.send(JSON.stringify({ method: 'subscribe', subscription }));
      }
    };
    hlWs.onmessage = (ev) => {
      if (mySeq !== sessionSeq || curSymbol !== mySym || curInterval !== myIv) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const ch = msg?.channel;
      const d = msg?.data;
      if (!ch || !d) return;

      if (ch === 'candle') {
        const t = Number(d.t);
        const o = Number(d.o);
        const h = Number(d.h);
        const l = Number(d.l);
        const c = Number(d.c);
        const v = Number(d.v);
        if (![t, o, h, l, c, v].every(Number.isFinite)) return;
        if ((ivMs && t % ivMs !== 0) || (lastFutBarTime > 0 && t < lastFutBarTime)) return;

        if (t > lastFutBarTime && lastFutBarTime > 0) {
          if (!curBnFutActive) {
            basePerpCvd += lastFutBarDelta;
            hlLiveTradeDeltaM = 0;
            lastBnBarTime = t;
          }
          lastFutBarTime = t;
        } else if (lastFutBarTime === 0) {
          lastFutBarTime = t;
        }

        candlesSeries?.update({ time: t, open: o, high: h, low: l, close: c, volume: v });
        if (lastCandleTimes.length && t > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(t);
        }
        liveFutLast = c;
        updateBasisHeader();

        if (!curBnFutActive) {
          const rng = Math.max(h - l, c * 1e-6);
          const proxyDelta = (v * c * ((c - o) / rng)) / 1e6;
          const barDelta = hlLiveTradeDeltaM !== 0 ? hlLiveTradeDeltaM : proxyDelta;
          lastFutBarDelta = barDelta;
          const curPerpCvd = basePerpCvd + barDelta;
          deltaSeries?.update({ time: t, value: barDelta, color: barDelta >= 0 ? '#22c55e' : '#ef4444' });
          perpCvdSeries?.update({ time: t, value: curPerpCvd });
          $('l-pcvd').textContent = `${curPerpCvd >= 0 ? '+' : ''}${curPerpCvd.toFixed(1)}M`;
        }
      } else if (ch === 'trades' && Array.isArray(d)) {
        for (const tr of d) {
          const tid = Number(tr.tid || 0);
          if (tid > 0 && tid <= lastHlTid) continue;
          if (tid > lastHlTid) lastHlTid = tid;
          const px = Number(tr.px);
          const sz = Number(tr.sz);
          const ts = Number(tr.time || Date.now());
          const isSell = tr.side === 'A';
          if (!Number.isFinite(px) || !Number.isFinite(sz)) continue;
          if (!curBnFutActive) {
            hlLiveTradeDeltaM += ((isSell ? -1 : 1) * px * sz) / 1e6;
          }
          pushTape('HL', isSell, px, sz, ts);
        }
      } else if (ch === 'activeAssetCtx' && d.ctx && !curBnFutActive) {
        const ctx = d.ctx;
        const oiK = Number(ctx.openInterest || 0) / 1000;
        const fund1h = Number(ctx.funding || 0) * 100;
        if (Number.isFinite(oiK) && oiK > 0) {
          liveOiK = oiK;
          $('m-oi').textContent = `${oiK.toFixed(1)}k`;
          if (oiSeries && lastFutBarTime > 0) {
            oiSeries.update({ time: lastFutBarTime, value: oiK });
          }
        }
        if (Number.isFinite(fund1h)) {
          $('m-fund').textContent = `${fund1h >= 0 ? '+' : ''}${fund1h.toFixed(4)}%/h`;
          $('m-fund').title = 'Hyperliquid 1H Funding Rate';
        }
      }
    };
    hlWs.onclose = () => {
      if (mySeq !== sessionSeq) return;
      hlWsOpen = false;
      syncLiveBadge();
      setTimeout(() => openHl(), 2500);
    };
    hlWs.onerror = () => {
      try { hlWs?.close(); } catch {}
    };
  };

  openHl();
}

function connectSpotStream(mySeq) {
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const symLower = mySym.toLowerCase();
  const sUrl = `wss://stream.binance.com:9443/stream?streams=${symLower}@kline_${myIv}/${symLower}@aggTrade`;

  const openSpot = () => {
    if (mySeq !== sessionSeq) return;
    spotWs = new WebSocket(sUrl);
    spotWs.onopen = () => {
      if (mySeq !== sessionSeq) {
        try { spotWs.close(); } catch {}
        return;
      }
      spotWsOpen = true;
      syncLiveBadge();
    };
    spotWs.onmessage = (ev) => {
      if (mySeq !== sessionSeq || curSymbol !== mySym || curInterval !== myIv) return;
      const msg = JSON.parse(ev.data);
      const stream = msg.stream || '';
      const d = msg.data;
      if (!d) return;

      if (stream.includes('@kline_')) {
        const k = d.k;
        if (!k || k.i !== myIv) return;
        const t = Number(k.t);
        if (!Number.isFinite(t) || (ivMs && t % ivMs !== 0) || (lastSpotBarTime > 0 && t < lastSpotBarTime)) return;
        const qv = parseFloat(k.q);
        const tqb = parseFloat(k.Q);
        const spotDeltaM = (2 * tqb - qv) / 1e6;
        liveSpotLast = parseFloat(k.c);
        updateBasisHeader();

        if (t > lastSpotBarTime && lastSpotBarTime > 0) {
          baseSpotCvd += lastSpotBarDelta;
          lastSpotBarTime = t;
        } else if (lastSpotBarTime === 0) {
          lastSpotBarTime = t;
        }
        lastSpotBarDelta = spotDeltaM;
        const curSpotCvd = baseSpotCvd + spotDeltaM;
        if (spotCvdSeries && t <= Math.max(lastFutBarTime, lastSpotBarTime)) {
          spotCvdSeries.update({ time: t, value: curSpotCvd });
          $('l-scvd').textContent = `${curSpotCvd >= 0 ? '+' : ''}${curSpotCvd.toFixed(1)}M`;
        }
      } else if (stream.endsWith('@aggTrade')) {
        pushTape('SPOT', Boolean(d.m), parseFloat(d.p), parseFloat(d.q), Number(d.T || Date.now()));
      }
    };
    spotWs.onclose = () => {
      if (mySeq !== sessionSeq) return;
      spotWsOpen = false;
      syncLiveBadge();
      setTimeout(() => openSpot(), 3500);
    };
    spotWs.onerror = () => {
      try { spotWs?.close(); } catch {}
    };
  };

  openSpot();
}

function ensureWasm() {
  if (wasmReady) return Promise.resolve();
  if (!wasmInitPromise) {
    const wasmUrl = new URL('./wasm/ferrochart_wasm_bg.wasm', import.meta.url);
    wasmInitPromise = init({ module_or_path: wasmUrl }).then(() => {
      wasmReady = true;
    });
  }
  return wasmInitPromise;
}

async function ensureChart(interval) {
  if (chart && chartInterval === interval) return chart;
  if (chart) {
    try { chart.destroy(); } catch {}
    chart = null;
    candlesSeries = null;
    deltaSeries = null;
    perpCvdSeries = null;
    spotCvdSeries = null;
    oiSeries = null;
    overlayIndicator = null;
    overlayKind = '';
    srLayerId = null;
    srLines = [];
  }
  const canvas = $('chart-canvas');
  chart = await FerroChart.create(canvas, {
    theme: 'dark',
    attributionLogo: false,
    maxBarSpacing: 100,
  });
  chartInterval = interval;
  srLayerId = chart.addLayer({ pane: 0, position: 'belowSeries', build: buildSrLayerCommands });
  candlesSeries = chart.addSeries('candlestick', {});

  const pDelta = chart.addPane(0.19);
  deltaSeries = chart.addSeries('histogram', { color: '#22c55e' }, pDelta);
  deltaSeries.createPriceLine({
    price: 0.0,
    title: 'Δ $0M',
    color: '#94a3b8',
    lineStyle: 'dashed',
    lineWidth: 1.0,
    axisLabelVisible: true,
  });

  const pCvd = chart.addPane(0.20);
  perpCvdSeries = chart.addSeries('line', { color: '#f59e0b', lineWidth: 2.0 }, pCvd);
  spotCvdSeries = chart.addSeries('line', { color: '#38bdf8', lineWidth: 2.0 }, pCvd);
  perpCvdSeries.createPriceLine({
    price: 0.0,
    title: 'CVD $0M',
    color: '#94a3b8',
    lineStyle: 'dashed',
    lineWidth: 1.0,
    axisLabelVisible: true,
  });

  const pOi = chart.addPane(0.18);
  oiSeries = chart.addSeries('area', { color: '#a78bfa', lineWidth: 2.0 }, pOi);
  return chart;
}

function syncOverlayIndicator(interval) {
  if (!chart || !candlesSeries) return;
  const desired = interval === '1m' || interval === '5m' || interval === '15m' ? 'vwap' : 'ema';
  if (overlayIndicator && overlayKind === desired) return;
  if (overlayIndicator) {
    try { overlayIndicator.remove(); } catch {}
    overlayIndicator = null;
  }
  overlayIndicator =
    desired === 'vwap'
      ? chart.addIndicator(candlesSeries, 'vwap', {})
      : chart.addIndicator(candlesSeries, 'ema', { n: 20 });
  overlayKind = desired;
}

function fetchBootstrapCached(symbol, interval, mode, forceNetwork = false) {
  const key = `${symbol}:${interval}:${mode}`;
  if (!forceNetwork && inflightBootstrap.has(key)) {
    return inflightBootstrap.get(key);
  }
  const p = buildBootstrapData(symbol, interval, mode)
    .then((data) => {
      clientCache.set(key, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      if (inflightBootstrap.get(key) === p) inflightBootstrap.delete(key);
    });
  inflightBootstrap.set(key, p);
  return p;
}

function schedulePrefetch(activeSym, activeIv, activeMode) {
  setTimeout(() => {
    const targets = [];
    for (const sym of ['ETHUSDT', 'BTCUSDT', 'HYPEUSDT']) {
      if (sym !== activeSym) targets.push([sym, activeIv, activeMode]);
    }
    for (const iv of ['15m', '1h', '4h', '1d']) {
      if (iv !== activeIv) targets.push([activeSym, iv, activeMode]);
    }
    for (const [sym, iv, md] of targets) {
      const k = `${sym}:${iv}:${md}`;
      const hit = clientCache.get(k);
      if (!hit || Date.now() - hit.ts > 30_000) {
        fetchBootstrapCached(sym, iv, md).catch(() => {});
      }
    }
  }, 300);
}

function applyBootstrapData(data, mySeq) {
  if (mySeq !== sessionSeq || !chart) return;
  clearSR();

  curBnFutActive = Boolean(data.bnFutActive);
  updatePaneLegend(curBnFutActive);

  const c = data.candles;
  const pd = data.perpDelta;
  const pc = data.perpCvd;
  const sc = data.spotCvd;
  const oi = data.oi;

  candlesSeries.setData({
    time: Float64Array.from(c.t),
    open: Float64Array.from(c.o),
    high: Float64Array.from(c.h),
    low: Float64Array.from(c.l),
    close: Float64Array.from(c.c),
    volume: Float64Array.from(c.v),
  });
  deltaSeries.setData({
    time: Float64Array.from(pd.t),
    value: Float64Array.from(pd.v),
    color: pd.v.map((v) => (v >= 0 ? '#22c55e' : '#ef4444')),
  });
  perpCvdSeries.setData({ time: Float64Array.from(pc.t), value: Float64Array.from(pc.v) });
  spotCvdSeries.setData({ time: Float64Array.from(sc.t), value: Float64Array.from(sc.v) });
  oiSeries.setData({ time: Float64Array.from(oi.t), value: Float64Array.from(oi.v) });

  lastCandleTimes = c.t.slice();
  const pdLast = pd.v.length ? pd.v[pd.v.length - 1] : 0;
  const scLen = sc.v.length;
  lastSpotBarDelta = scLen >= 2 ? sc.v[scLen - 1] - sc.v[scLen - 2] : (scLen ? sc.v[0] : 0);
  const lastP = pc.v.length ? pc.v[pc.v.length - 1] : 0;
  const lastS = scLen ? sc.v[scLen - 1] : 0;

  syncOverlayIndicator(curInterval);

  basePerpCvd = data.basePerpCvdBeforeLast;
  baseSpotCvd = data.baseSpotCvdBeforeLast;
  lastFutBarTime = data.lastBarTime;
  lastBnBarTime = data.lastBnBarTime || data.lastBarTime;
  lastSpotBarTime = data.lastSpotBarTime;
  lastFutBarDelta = pdLast;
  hlLiveTradeDeltaM = 0;

  liveFutLast = data.meta.futLast;
  liveSpotLast = data.meta.spotLast;
  liveOiK = data.meta.oiK;
  updateBasisHeader();

  const fundEl = $('m-fund');
  const fPct = Number(data.meta.fundingPct || 0);
  fundEl.textContent = `${fPct >= 0 ? '+' : ''}${fPct.toFixed(4)}%${data.meta.fundingPeriod === '1h' ? '/h' : ''}`;
  fundEl.title = data.meta.fundingPeriod === '1h' ? 'Hyperliquid 1H Funding Rate' : 'Binance 8H Funding Rate';
  $('m-oi').textContent = `${Number(data.meta.oiK || 0).toFixed(1)}k`;
  $('l-pcvd').textContent = `${lastP >= 0 ? '+' : ''}${lastP.toFixed(1)}M`;
  $('l-scvd').textContent = `${lastS >= 0 ? '+' : ''}${lastS.toFixed(1)}M`;

  const srcEl = $('m-src');
  const st = data.sourceStats || {};
  if (data.bnFutBlocked) {
    srcEl.textContent = 'HL+Vision(451降級)';
    srcEl.className = 'neg';
  } else if (data.bnFutActive) {
    srcEl.textContent = `${data.mainSource}+BN ${st.hlBars || 0}bar`;
    srcEl.className = 'pos';
  } else {
    srcEl.textContent = `純HL ${st.hlBars || 0}bar`;
    srcEl.className = '';
  }
  srcEl.title = `HL: ${st.hlBars || 0} | 1D: ${st.dailyBars || 0} | BN Perp: ${st.bnFutBars || 0} | Vision Spot: ${st.spotBars || 0} | OI: ${st.oiRows || 0}`;

  cachedDailyBars = data._cachedDailyBars || [];
  cachedBn1h = data._cachedBn1h || [];
  cachedSpot1h = data._cachedSpot1h || [];

  tapeRows = [];
  largePrintCount = 0;
  lastFutAggId = 0;
  lastHlTid = 0;
  $('tape-list').innerHTML = '';
  $('tape-count').textContent = '等待成交流...';
  if (Array.isArray(data.recentTrades) && data.recentTrades.length > 0) {
    for (const tr of data.recentTrades) {
      if (tr.venue === 'HL' && tr.id > lastHlTid) lastHlTid = tr.id;
      if (tr.venue === 'PERP' && tr.id > lastFutAggId) lastFutAggId = tr.id;
      pushTape(tr.venue || 'HL', Boolean(tr.isSell), tr.price, tr.qty, tr.ts);
    }
  }

  $('r-top-pos').textContent = data.ratios?.topPos ?? '--';
  $('r-top-acc').textContent = data.ratios?.topAcc ?? '--';
  $('r-glob-acc').textContent = data.ratios?.globAcc ?? '--';

  lastInitialVisibleCount = data.initialVisibleCount || 160;
  lastLevels = data.levels || null;
  renderLevels(lastLevels);

  if (data.dom) renderDOM(data.dom);
  else refreshDOM(mySeq);

  const dr = chart.dataRange();
  if (dr && Number.isFinite(dr.from) && Number.isFinite(dr.to)) {
    const visCount = Math.min(dr.to - dr.from + 1, lastInitialVisibleCount);
    chart.setVisibleLogicalRange(dr.to - visCount - 1, dr.to + 12);
  } else {
    chart.scrollToRealtime();
  }
}

async function bootSession() {
  const tClick = performance.now();
  sessionSeq += 1;
  const mySeq = sessionSeq;
  closeSocketsAndTimers();

  const threshK = ((SYM_CFG[curSymbol]?.tapeMin || 50_000) / 1000).toFixed(0);
  $('tape-title').textContent = `( Tape ≥ $${threshK}k )`;

  const key = `${curSymbol}:${curInterval}:${curMode}`;
  const hit = clientCache.get(key);

  if (hit) {
    await ensureChart(curInterval);
    if (mySeq !== sessionSeq) return;
    applyBootstrapData(hit.data, mySeq);
    window.__lastSwitchMs = Number((performance.now() - tClick).toFixed(2));
    startLiveStreams(mySeq);
    if (Date.now() - hit.ts > 10_000) {
      fetchBootstrapCached(curSymbol, curInterval, curMode, true)
        .then((fresh) => {
          if (mySeq === sessionSeq) applyBootstrapData(fresh, mySeq);
        })
        .catch(() => {});
    }
    return;
  }

  setWsStatus(false, '載入中...');
  let data = null;
  try {
    [, data] = await Promise.all([ensureWasm(), fetchBootstrapCached(curSymbol, curInterval, curMode)]);
  } catch (e) {
    if (mySeq !== sessionSeq) return;
    setWsStatus(false, `重試 (${e.message || 'err'})`);
    retryTimer = setTimeout(() => {
      if (mySeq === sessionSeq) bootSession();
    }, 3000);
    return;
  }
  if (mySeq !== sessionSeq) return;

  await ensureChart(curInterval);
  if (mySeq !== sessionSeq) return;

  applyBootstrapData(data, mySeq);
  window.__lastSwitchMs = Number((performance.now() - tClick).toFixed(2));
  startLiveStreams(mySeq);
}

function startLiveStreams(mySeq) {
  connectHlStream(mySeq);
  connectSpotStream(mySeq);
  if (curMode === 'hybrid' && curBnFutActive) {
    pollLiveBinance(mySeq);
    liveTimer = setInterval(() => pollLiveBinance(mySeq), 5000);
  }
  domTimer = setInterval(() => refreshDOM(mySeq), 15_000);
  levelsTimer = setInterval(() => refreshLevelsLocal(), 60_000);
  schedulePrefetch(curSymbol, curInterval, curMode);
}

// Preload WASM + initial ETHUSDT 5m data in parallel immediately
ensureWasm();
fetchBootstrapCached(curSymbol, curInterval, curMode).catch(() => {});

document.querySelectorAll('#sym-group .btn').forEach((btn) => {
  btn.addEventListener('pointerenter', () => {
    const sym = btn.dataset.sym;
    const k = `${sym}:${curInterval}:${curMode}`;
    const hit = clientCache.get(k);
    if (!hit || Date.now() - hit.ts > 20_000) {
      fetchBootstrapCached(sym, curInterval, curMode).catch(() => {});
    }
  });
  btn.addEventListener('click', () => {
    document.querySelectorAll('#sym-group .btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    curSymbol = btn.dataset.sym;
    bootSession();
  });
});

document.querySelectorAll('#tf-group .btn').forEach((btn) => {
  btn.addEventListener('pointerenter', () => {
    const tf = btn.dataset.tf;
    const k = `${curSymbol}:${tf}:${curMode}`;
    const hit = clientCache.get(k);
    if (!hit || Date.now() - hit.ts > 20_000) {
      fetchBootstrapCached(curSymbol, tf, curMode).catch(() => {});
    }
  });
  btn.addEventListener('click', () => {
    document.querySelectorAll('#tf-group .btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    curInterval = btn.dataset.tf;
    bootSession();
  });
});

document.querySelectorAll('#src-group .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#src-group .btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    curMode = btn.dataset.mode;
    bootSession();
  });
});

$('btn-sr').addEventListener('click', () => {
  showSR = !showSR;
  $('btn-sr').classList.toggle('toggle-on', showSR);
  if (showSR) {
    if (lastLevels) renderLevels(lastLevels);
    else refreshLevelsLocal();
  } else {
    clearSR();
  }
});

document.querySelectorAll('#draw-group .btn[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#draw-group .btn[data-tool]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (!chart) return;
    const tool = btn.dataset.tool;
    if (tool === 'cursor') chart.drawings.cancelTool();
    else chart.drawings.startTool(tool);
  });
});

$('btn-undo').addEventListener('click', () => {
  if (chart) chart.drawings.undo();
});

$('btn-fit').addEventListener('click', () => {
  if (chart) chart.fitContent();
});

function initLabChrome() {
  document.querySelectorAll('.roll').forEach((el) => {
    const text = el.textContent.trim();
    const host = el.closest('a, button');
    if (host && !host.getAttribute('aria-label') && host.textContent.trim() === text) {
      host.setAttribute('aria-label', text);
    }
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = [...text]
      .map((c, i) => {
        const ch = c === ' ' ? '\u00a0' : c;
        return `<span class="ch" data-c="${esc(ch)}" style="--i:${i}">${esc(ch)}</span>`;
      })
      .join('');
  });

  const menuBtn = document.querySelector('.js-menu');
  const menu = $('menu');
  if (menuBtn && menu) {
    const setMenu = (open) => {
      menu.classList.toggle('is-open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
    };
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMenu(!menu.classList.contains('is-open'));
    });
    document.addEventListener('click', (e) => {
      if (!menu.contains(e.target)) setMenu(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setMenu(false);
    });
  }

  const clockEl = document.querySelector('.js-clock');
  if (clockEl) {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const tick = () => {
      clockEl.textContent = `${fmt.format(new Date())} GMT+8`;
    };
    tick();
    setInterval(tick, 1000);
  }

  const topBtn = document.querySelector('.js-top');
  if (topBtn) {
    topBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
}

initLabChrome();

bootSession().catch((e) => {
  console.error('OrderFlow WASM boot failed:', e);
  setWsStatus(false, '啟動失敗');
});
