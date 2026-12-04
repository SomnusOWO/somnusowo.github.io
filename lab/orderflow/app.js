import init, { FerroChart } from './wasm/ferrochart_wasm.js';
import { computeLevels } from './levels.js?v=12';
import {
  INTERVAL_MS,
  SYM_CFG,
  buildBootstrapData,
  buildDomData,
  fetchBookSnapshotForSync,
  fetchDeepBooksForSync,
  fetchRecentTradesForFootprint,
  fetchTpoBars,
  isBnFutBlocked,
  pollBinanceFuturesLive,
  pollBinanceOiOnly,
  readDomSnapshots,
  recordDomSnapshot,
  refreshLevelInputs,
} from './data.js?v=12';
import {
  BookSync,
  LiqTracker,
  LiveBook,
  LiveCandleFeed,
  PrintsRing,
  SweepTape,
  VENUE_HL,
  VENUE_PERP,
  VENUE_SPOT,
  buildLiveDomRows,
  footprintStep,
  heatStep,
  parseBinanceForceOrder,
  parseBybitLiquidation,
  sampleDepthSnapshot,
  tpoStep,
} from './orderflow-engine.js?v=12';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const CHART_PALETTES = {
  light: {
    candleUp: '#059669',
    candleDown: '#dc2626',
    overlay: '#1b2cf2',
    deltaUp: '#059669',
    deltaDown: '#dc2626',
    zeroLine: '#94a3b8',
    perpCvd: '#d97706',
    spotCvd: '#0284c7',
    oiLine: '#1b2cf2',
    oiTop: 'rgba(27,44,242,0.16)',
    oiBottom: 'rgba(27,44,242,0.01)',
    vpPoc: 'rgba(27,44,242,0.52)',
    vpVa: 'rgba(27,44,242,0.18)',
    vpOut: 'rgba(13,14,19,0.08)',
    vpPocLine: '#1b2cf2',
    heatmap: [
      'rgba(240,241,250,0.0)',
      'rgba(27,44,242,0.16)',
      'rgba(2,132,199,0.34)',
      'rgba(217,119,6,0.56)',
      'rgba(220,38,38,0.78)',
    ],
    footprint: {
      buy: '#059669',
      sell: '#dc2626',
      volume: '#1b2cf2',
      text: '#0d0e13',
      poc: '#1b2cf2',
    },
    tpo: {
      letters: '#1b2cf2',
      profile: '#6b6e7a',
      poc: '#d97706',
      initialBalance: '#059669',
    },
    supLayer: [
      ['rgba(27,44,242,0.50)', 'rgba(27,44,242,0.065)'],
      ['rgba(5,150,105,0.52)', 'rgba(5,150,105,0.07)'],
      ['rgba(4,120,87,0.58)', 'rgba(4,120,87,0.08)'],
    ],
    supLine: [['#1b2cf2', 1.4], ['#059669', 1.3], ['#047857', 1.4]],
    resLayer: [
      ['rgba(234,88,12,0.52)', 'rgba(234,88,12,0.07)'],
      ['rgba(220,38,38,0.46)', 'rgba(220,38,38,0.06)'],
    ],
    resLine: [['#ea580c', 1.4], ['#dc2626', 1.2]],
    lvnLayer: ['rgba(217,119,6,0.55)', 'rgba(217,119,6,0.065)'],
    lvnLine: '#d97706',
    absLine: '#0284c7',
  },
  dark: {
    candleUp: '#22c55e',
    candleDown: '#ef4444',
    overlay: '#60a5fa',
    deltaUp: '#22c55e',
    deltaDown: '#ef4444',
    zeroLine: '#64748b',
    perpCvd: '#f59e0b',
    spotCvd: '#38bdf8',
    oiLine: '#a78bfa',
    oiTop: 'rgba(167,139,250,0.22)',
    oiBottom: 'rgba(167,139,250,0.02)',
    vpPoc: 'rgba(96,165,250,0.58)',
    vpVa: 'rgba(82,102,255,0.22)',
    vpOut: 'rgba(241,243,250,0.10)',
    vpPocLine: '#60a5fa',
    heatmap: [
      'rgba(19,23,34,0.0)',
      'rgba(30,58,138,0.24)',
      'rgba(56,189,248,0.44)',
      'rgba(245,158,11,0.66)',
      'rgba(248,113,113,0.85)',
    ],
    footprint: {
      buy: '#22c55e',
      sell: '#ef4444',
      volume: '#60a5fa',
      text: '#f1f3fa',
      poc: '#fbbf24',
    },
    tpo: {
      letters: '#60a5fa',
      profile: '#9499ad',
      poc: '#fbbf24',
      initialBalance: '#22c55e',
    },
    supLayer: [
      ['rgba(56,189,248,0.62)', 'rgba(56,189,248,0.09)'],
      ['rgba(34,197,94,0.58)', 'rgba(34,197,94,0.08)'],
      ['rgba(16,185,129,0.65)', 'rgba(16,185,129,0.10)'],
    ],
    supLine: [['#38bdf8', 1.4], ['#22c55e', 1.3], ['#10b981', 1.4]],
    resLayer: [
      ['rgba(249,115,22,0.58)', 'rgba(249,115,22,0.09)'],
      ['rgba(239,68,68,0.48)', 'rgba(239,68,68,0.07)'],
    ],
    resLine: [['#fb923c', 1.4], ['#f87171', 1.2]],
    lvnLayer: ['rgba(245,158,11,0.58)', 'rgba(245,158,11,0.07)'],
    lvnLine: '#f59e0b',
    absLine: '#7dd3fc',
  },
};

function readStorage(key, fallback = null) {
  try {
    const v = localStorage.getItem(key);
    return v !== null ? v : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore storage quota errors
  }
}

let curTheme = readStorage('of_theme_v1') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.theme = curTheme;

function getStoredPanes() {
  const defaults = { delta: true, cvd: true, oi: true, heatmap: false, vp: true, legend: true };
  try {
    const raw = localStorage.getItem('of_panes_v1');
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      delta: parsed.delta !== false,
      cvd: parsed.cvd !== false,
      oi: parsed.oi !== false,
      heatmap: parsed.heatmap === true,
      vp: parsed.vp !== false,
      legend: parsed.legend !== false,
    };
  } catch {
    return defaults;
  }
}

const paneState = getStoredPanes();

const storedMode = readStorage('of_chart_mode_v1', 'candles');
let chartMode = storedMode === 'footprint' || storedMode === 'tpo' ? storedMode : 'candles';
let fpSubMode = readStorage('of_fp_submode_v1', 'bidAsk') === 'delta' ? 'delta' : 'bidAsk';
let domView = readStorage('of_dom_view_v1', 'depth') === 'ladder' ? 'ladder' : 'depth';
const storedFilt = readStorage('of_tape_filt_v1', '50000');
let tapeFilter = ['10000', '50000', '100000', 'liqs'].includes(storedFilt) ? storedFilt : '50000';
let tapeLive = readStorage('of_tape_live_v1') === '1';

function getPaneKey(refPx = 0) {
  const stepTag =
    chartMode !== 'candles' || paneState.heatmap
      ? `${curSymbol}:${Math.round(refPx > 0 ? heatStep(refPx) * 1e6 : 0)}`
      : '';
  return `${chartMode}:${fpSubMode}:${paneState.heatmap ? 1 : 0}:${paneState.delta ? 1 : 0}${paneState.cvd ? 1 : 0}${paneState.oi ? 1 : 0}:${stepTag}`;
}

let wasmReady = false;
let wasmInitPromise = null;
let chart = null;
let chartInterval = '';
let chartTheme = '';
let chartPaneKey = '';
let srLayerId = null;
let candlesSeries = null;
let heatmapSeries = null;
let footprintSeries = null;
let tpoSeries = null;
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
let bnFutWs = null;
let bnLiqWs = null;
let bybLiqWs = null;

let domTimer = null;
let domFlushTimer = null;
let heatSampleTimer = null;
let fpFlushTimer = null;
let liveTimer = null;
let levelsTimer = null;
let levelInputsTimer = null;
let hideWsTimer = null;
let retryTimer = null;

let sessionSeq = 0;
let wsSeq = 0;
let lastLevelsComputeTs = 0;
let lastDomFetchTs = 0;
let lastOiFetchTs = 0;
let lastSrLineSig = '';
let lastLevelsIntroKey = '';
let statusSwapTimer = null;
let lastStatusLabel = '';
let srPulseTimer = null;
let tabHibernated = false;

let lastBootstrapData = null;
let lastLevels = null;
let lastDom = null;
let cachedDailyBars = [];
let cachedBn1h = [];
let cachedSpot1h = [];
let cachedDeepBooks = null;
let lastCandleTimes = [];
let lastInitialVisibleCount = 160;

const clientCache = new Map();
const inflightBootstrap = new Map();
const depthHistoryBySym = new Map();

// Live order-flow engines
let futBook = new LiveBook(2_000);
let hlFallbackBook = new LiveBook(500);
let spotBook = new LiveBook(2_000);
let futBookSync = new BookSync(futBook, false);
let hlFallbackSync = new BookSync(hlFallbackBook, true);
let spotBookSync = new BookSync(spotBook, false);
let printsRing = new PrintsRing();
const sweepTape = new SweepTape();
const liqTracker = new LiqTracker(60);
let liveFeed = new LiveCandleFeed(INTERVAL_MS[curInterval] || 300_000);

let lastFutSnapAt = 0;
let lastSpotSnapAt = 0;
let futSnapInFlight = false;
let spotSnapInFlight = false;
let lastRenderedDomVer = -1;
let lastRenderedTapeVer = -1;
let lastRenderedLiqVer = -1;
let lastHeatAppendMs = 0;
let lastFpAppendMs = 0;
let lastFpRingCount = 0;
let fpHydrated = false;
let lastTpoBarTime = 0;
let tpoHydrated = false;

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
let bnFutWsOpen = false;
let futLiveOk = false;

let liveFutLast = 0;
let liveSpotLast = 0;
let liveOiK = 0;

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

function fmtCompactUsd(usd) {
  if (!Number.isFinite(usd) || usd <= 0) return '$0';
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(2)}M`;
  if (usd >= 1e3) return `$${(usd / 1e3).toFixed(1)}k`;
  return `$${usd.toFixed(0)}`;
}

function wantsTradeStream() {
  return tapeLive || chartMode === 'footprint' || domView === 'ladder';
}

function activePerpBook() {
  if (curMode === 'hybrid' && curBnFutActive && futBook.synced) return futBook;
  if (hlFallbackBook.synced) return hlFallbackBook;
  return futBook.synced ? futBook : hlFallbackBook;
}

function setWsStatus(live, label, { paused = false } = {}) {
  const pill = $('ws-status');
  const txt = $('ws-status-text');
  if (!pill) return;
  const clean = String(label || (live ? 'LIVE' : 'RECONNECTING')).replace(/^[●○]\s*/, '').trim();
  pill.classList.toggle('reconnecting', !live);
  pill.classList.toggle('is-paused', Boolean(paused));
  if (!txt) {
    pill.textContent = clean;
    return;
  }
  if (clean === lastStatusLabel) return;
  if (statusSwapTimer) {
    clearTimeout(statusSwapTimer);
    statusSwapTimer = null;
  }
  if (!lastStatusLabel || reduceMotion) {
    txt.textContent = clean;
    txt.classList.remove('is-swapping');
    lastStatusLabel = clean;
    return;
  }
  lastStatusLabel = clean;
  txt.classList.add('is-swapping');
  statusSwapTimer = setTimeout(() => {
    statusSwapTimer = null;
    txt.textContent = clean;
    requestAnimationFrame(() => txt.classList.remove('is-swapping'));
  }, 150);
}

function syncLiveBadge() {
  if (tabHibernated) {
    setWsStatus(false, 'PAUSED (BG)', { paused: true });
    return;
  }
  const bnOk = bnFutWsOpen || futLiveOk;
  if (hlWsOpen && (bnOk || spotWsOpen)) {
    setWsStatus(true, curMode === 'hl' ? 'HL LIVE' : 'LIVE DUAL');
  } else if (hlWsOpen) {
    setWsStatus(true, curBnFutActive ? 'HL WS' : 'HL LIVE');
  } else if (bnOk || spotWsOpen) {
    setWsStatus(true, bnFutWsOpen || spotWsOpen ? 'BN WS' : 'LIVE (REST)');
  } else {
    setWsStatus(false, 'RECONNECTING');
  }
}

const metricAnims = new Map();
const tickTimers = new WeakMap();

function pulseMetricUpdate(el, prevText) {
  if (reduceMotion || !el || el.dataset.animated !== 'true' || el.textContent === prevText) return;
  const prevTimer = tickTimers.get(el);
  if (prevTimer) clearTimeout(prevTimer);
  el.classList.add('is-ticking');
  tickTimers.set(
    el,
    setTimeout(() => {
      tickTimers.delete(el);
      el.classList.remove('is-ticking');
    }, 150),
  );
}

function prepareMetricCountUp(key, target, render, { delay = 0, duration = 1000, el = null } = {}) {
  if (el?.dataset.animated === 'true') {
    updateMetricValue(key, target, render, el);
    return;
  }
  const prev = metricAnims.get(key);
  if (prev?.rafId) cancelAnimationFrame(prev.rafId);
  metricAnims.delete(key);
  if (reduceMotion || !Number.isFinite(target) || Math.abs(target) < 1e-9) {
    el?.classList.remove('is-counting');
    if (el) el.dataset.animated = 'true';
    render(target);
    return;
  }
  const entry = { target, render, el, delay, duration, rafId: 0 };
  metricAnims.set(key, entry);
  el?.classList.add('is-counting');
  render(0);
}

function startPreparedMetricCountUps() {
  if (reduceMotion || metricAnims.size === 0) return;
  const entries = [...metricAnims.entries()];
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const origin = performance.now();
      for (const [key, entry] of entries) {
        if (metricAnims.get(key) !== entry) continue;
        const startAt = origin + entry.delay;
        const step = (now) => {
          if (metricAnims.get(key) !== entry) return;
          if (now < startAt) {
            entry.rafId = requestAnimationFrame(step);
            return;
          }
          const k = Math.min(1, (now - startAt) / entry.duration);
          const eased = 1 - Math.pow(1 - k, 3);
          entry.render(k >= 1 ? entry.target : entry.target * eased);
          if (k < 1) {
            entry.rafId = requestAnimationFrame(step);
          } else {
            entry.el?.classList.remove('is-counting');
            if (entry.el) entry.el.dataset.animated = 'true';
            metricAnims.delete(key);
          }
        };
        entry.rafId = requestAnimationFrame(step);
      }
    });
  });
}

function updateMetricValue(key, value, render, el = null) {
  const entry = metricAnims.get(key);
  if (entry) {
    entry.target = value;
    entry.render = render;
  } else {
    const prevText = el ? el.textContent : '';
    render(value);
    pulseMetricUpdate(el, prevText);
  }
}

function fmtPxRef(val, ref) {
  if (!Number.isFinite(val)) return '--';
  const r = Number.isFinite(ref) && ref > 0 ? ref : val;
  const dec = r >= 100 ? 2 : r >= 1 ? 3 : 4;
  return r >= 1000
    ? `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `$${val.toFixed(dec)}`;
}

function renderFutSpec(val) {
  if (val >= 0 && liveFutLast > 0) $('m-fut').textContent = fmtPxRef(val, liveFutLast);
}

function renderSpotSpec(val) {
  if (val >= 0 && liveSpotLast > 0) $('m-spot').textContent = fmtPxRef(val, liveSpotLast);
}

function renderBasisSpec(diff) {
  const ref = liveSpotLast > 0 ? liveSpotLast : (liveFutLast > 0 ? liveFutLast : 1);
  const bps = (diff / ref) * 10000;
  const dec = liveFutLast > 0 && liveFutLast < 200 ? 3 : 2;
  const el = $('m-basis');
  if (!el) return;
  el.textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(dec)} (${bps >= 0 ? '+' : ''}${bps.toFixed(1)}bp)`;
  const isPos = liveFutLast - liveSpotLast >= 0;
  el.classList.toggle('pos', isPos);
  el.classList.toggle('neg', !isPos);
}

function renderFundSpec(pct, period = '8h') {
  const el = $('m-fund');
  if (!el || !Number.isFinite(pct)) return;
  el.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(4)}%${period === '1h' ? '/h' : ''}`;
  el.classList.toggle('pos', pct > 0);
  el.classList.toggle('neg', pct < 0);
  el.title = period === '1h' ? 'Hyperliquid 1H Funding Rate' : 'Binance 8H Funding Rate';
}

function renderOiSpec(oiK) {
  const el = $('m-oi');
  if (el && Number.isFinite(oiK)) el.textContent = `${Number(oiK).toFixed(1)}k`;
}

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setChartFading(on, label = '') {
  const vp = document.querySelector('.chart-viewport');
  const loader = $('chart-loader');
  if (vp) vp.classList.toggle('is-fading', Boolean(on));
  if (loader) {
    if (on && label) loader.textContent = label;
    loader.classList.toggle('is-visible', Boolean(on && label));
  }
}

function updateBasisHeader() {
  if (liveFutLast > 0) updateMetricValue('fut', liveFutLast, renderFutSpec, $('m-fut'));
  if (liveSpotLast > 0) updateMetricValue('spot', liveSpotLast, renderSpotSpec, $('m-spot'));
  if (liveFutLast > 0 && liveSpotLast > 0) {
    const diff = liveFutLast - liveSpotLast;
    updateMetricValue('basis', diff, renderBasisSpec, $('m-basis'));
  }
}

function updatePaneLegend(bnActive) {
  const p0El = $('l-p0-lbl');
  if (p0El) {
    if (chartMode === 'tpo') p0El.textContent = 'Market Profile (TPO)';
    else if (chartMode === 'footprint') p0El.textContent = 'HL Candles + Footprint';
    else p0El.textContent = 'HL Candles + VWAP/EMA';
  }
  $('l-p1-lbl').textContent = bnActive ? 'Perp Delta ($M)' : 'HL Flow Proxy ($M)';
  $('l-p2-lbl').textContent = bnActive ? 'BN Perp CVD' : 'HL Cumul. Flow';
  $('l-p3-lbl').textContent = bnActive ? 'BN OI (k)' : 'HL OI (k)';
}

function clearSR() {
  lastSrLineSig = '';
  if (!chart) return;
  for (const ln of srLines) {
    try { ln.remove(); } catch {}
  }
  srLines = [];
  if (srLayerId !== null) {
    try { chart.invalidateLayer(srLayerId); } catch {}
  }
}

function updateRegimeHeader(levels, animate = false) {
  const el = $('m-regime');
  if (!el) return;
  if (!levels || !levels.regime) {
    el.textContent = '--';
    el.classList.remove('pos', 'neg', 'is-counting', 'is-ticking');
    el.title = '';
    return;
  }
  const isUp = levels.regime === 'UPTREND';
  const dist = Number(levels.ema50DistPct || 0);
  const render = (v) => {
    const s = v >= 0 ? '+' : '';
    el.textContent = `${isUp ? 'Bull' : 'Bear'} ${s}${v.toFixed(1)}%`;
  };
  el.classList.toggle('pos', isUp);
  el.classList.toggle('neg', !isUp);
  el.title = `${levels.regimeNote || ''} | ${levels.vpvrSource || ''} | ATR1D ${fmtPx(levels.atr1d)} | EMA50 ${fmtPx(levels.ema50)}`;
  if (animate) prepareMetricCountUp('regime', dist, render, { delay: 250, el });
  else updateMetricValue('regime', dist, render, el);
}

function lowerBoundTime(arr, target) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function buildSrLayerCommands(ctx) {
  if (!showSR || !lastLevels) return [];
  const r = ctx.rect;
  if (!r || r.width <= 0 || r.height <= 0) return [];
  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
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
    pushBand(lastLevels.lvn.lo, lastLevels.lvn.hi, pal.lvnLayer[0], pal.lvnLayer[1], 'dotted');
  }
  const ress = Array.isArray(lastLevels.resistances) ? lastLevels.resistances : [];
  ress.forEach((z, idx) => {
    const [line, fill] = pal.resLayer[idx] || pal.resLayer[pal.resLayer.length - 1];
    pushBand(z.lo, z.hi, line, fill, 'dashed');
  });
  const sups = Array.isArray(lastLevels.supports) ? lastLevels.supports : [];
  sups.forEach((z, idx) => {
    const [line, fill] = pal.supLayer[idx] || pal.supLayer[pal.supLayer.length - 1];
    pushBand(z.lo, z.hi, line, fill, 'solid');
  });
  return cmds;
}

function buildVpLayerCommands(ctx) {
  if (!paneState.vp || chartMode === 'tpo' || !lastBootstrapData?.candles?.t?.length) return [];
  const r = ctx.rect;
  if (!r || r.width <= 40 || r.height <= 40) return [];
  const c = lastBootstrapData.candles;
  const n = c.t.length;

  let iFrom = Math.max(0, n - lastInitialVisibleCount);
  let iTo = n;
  const tFrom = ctx.xToTime(r.x);
  const tTo = ctx.xToTime(r.x + r.width);
  if (Number.isFinite(tFrom) && Number.isFinite(tTo) && tTo > tFrom) {
    iFrom = Math.max(0, lowerBoundTime(c.t, tFrom));
    iTo = Math.min(n, lowerBoundTime(c.t, tTo) + 1);
  }
  if (iTo - iFrom < 2) return [];

  let minL = Number.POSITIVE_INFINITY;
  let maxH = Number.NEGATIVE_INFINITY;
  for (let i = iFrom; i < iTo; i++) {
    if (c.l[i] < minL) minL = c.l[i];
    if (c.h[i] > maxH) maxH = c.h[i];
  }
  if (!Number.isFinite(minL) || !Number.isFinite(maxH) || maxH <= minL) return [];

  const bins = 44;
  const rowH = (maxH - minL) / bins;
  const vol = new Float64Array(bins);
  let total = 0;

  for (let i = iFrom; i < iTo; i++) {
    const qv = (c.v[i] || 0) * (c.c[i] || 1);
    if (qv <= 0) continue;
    const b0 = Math.max(0, Math.min(bins - 1, Math.floor((c.l[i] - minL) / rowH)));
    const b1 = Math.max(0, Math.min(bins - 1, Math.floor((c.h[i] - minL) / rowH)));
    const span = Math.max(1, b1 - b0 + 1);
    const share = qv / span;
    for (let k = b0; k <= b1; k++) {
      vol[k] += share;
    }
    total += qv;
  }
  if (total <= 0) return [];

  let pocIdx = 0;
  let maxVol = 0;
  for (let k = 0; k < bins; k++) {
    if (vol[k] > maxVol) {
      maxVol = vol[k];
      pocIdx = k;
    }
  }
  if (maxVol <= 0) return [];

  let dn = pocIdx;
  let up = pocIdx;
  let vaSum = vol[pocIdx];
  const target = total * 0.7;
  while (vaSum < target && (dn > 0 || up < bins - 1)) {
    const upV = up + 1 < bins ? vol[up + 1] : -1;
    const dnV = dn - 1 >= 0 ? vol[dn - 1] : -1;
    if (upV >= dnV && up + 1 < bins) {
      up += 1;
      vaSum += upV;
    } else if (dn - 1 >= 0) {
      dn -= 1;
      vaSum += dnV;
    } else {
      break;
    }
  }

  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
  const cmds = [];
  const maxW = Math.min(r.width * 0.14, 96);
  const xRight = r.x + r.width;

  for (let k = 0; k < bins; k++) {
    if (vol[k] <= 0) continue;
    const yTop = ctx.priceToY(minL + (k + 1) * rowH);
    const yBot = ctx.priceToY(minL + k * rowH);
    if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
    const top = Math.min(yTop, yBot);
    const bot = Math.max(yTop, yBot);
    if (bot < r.y || top > r.y + r.height) continue;
    const barW = Math.max(1, (vol[k] / maxVol) * maxW);
    const color = k === pocIdx ? pal.vpPoc : (k >= dn && k <= up ? pal.vpVa : pal.vpOut);
    cmds.push({
      type: 'rect',
      x: xRight - barW,
      y: top,
      width: barW,
      height: Math.max(1, bot - top - 0.6),
      color,
    });
  }

  const pocPx = minL + (pocIdx + 0.5) * rowH;
  const yPoc = ctx.priceToY(pocPx);
  if (Number.isFinite(yPoc) && yPoc >= r.y && yPoc <= r.y + r.height) {
    cmds.push({
      type: 'line',
      x1: xRight - maxW * 1.12,
      y1: yPoc,
      x2: xRight,
      y2: yPoc,
      color: pal.vpPocLine,
      width: 1,
      dash: 'dotted',
    });
  }

  return cmds;
}

function buildOverlayLayerCommands(ctx) {
  const cmds = buildSrLayerCommands(ctx);
  if (paneState.vp && chartMode !== 'tpo') {
    const vp = buildVpLayerCommands(ctx);
    for (let i = 0; i < vp.length; i++) cmds.push(vp[i]);
  }
  return cmds;
}

let levelsSectionVisible = false;
let pendingLevelsEnter = false;

function triggerLevelsEnter() {
  const gridEl = $('levels-matrix');
  if (!gridEl) return;
  pendingLevelsEnter = false;
  gridEl.querySelectorAll('.lvl-card').forEach((card, idx) => {
    card.style.setProperty('--i', String(idx));
    card.classList.add('is-enter');
  });
}

if (typeof IntersectionObserver !== 'undefined') {
  const sec = $('levels');
  if (sec) {
    const lio = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          levelsSectionVisible = true;
          lio.disconnect();
          if (pendingLevelsEnter) triggerLevelsEnter();
        }
      },
      { threshold: 0.06 },
    );
    lio.observe(sec);
  }
}

function renderLevelsMatrix(levels) {
  const noteEl = $('levels-regime-note');
  const metaEl = $('levels-vpvr-meta');
  const gridEl = $('levels-matrix');
  if (!gridEl) return;

  if (!levels) {
    if (noteEl) noteEl.textContent = 'Computing live levels…';
    if (metaEl) metaEl.textContent = '--';
    gridEl.innerHTML = '';
    return;
  }

  const levelsKey = `${curSymbol}:${curMode}:${sessionSeq}`;
  const isNewSessionLevels = levelsKey !== lastLevelsIntroKey;
  if (isNewSessionLevels) {
    lastLevelsIntroKey = levelsKey;
    const rect = gridEl.getBoundingClientRect();
    if (rect.top < (typeof innerHeight !== 'undefined' ? innerHeight : 900)) {
      levelsSectionVisible = true;
    }
    pendingLevelsEnter = !levelsSectionVisible;
  }
  const enterCls = isNewSessionLevels && levelsSectionVisible ? ' is-enter' : '';

  if (noteEl) noteEl.textContent = levels.regimeNote || '--';
  if (metaEl) {
    const sign = Number(levels.ema50DistPct || 0) >= 0 ? '+' : '';
    const tsDate = new Date(Number(levels.computedAtMs || Date.now()));
    const liveClock = [tsDate.getHours(), tsDate.getMinutes(), tsDate.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    const msPart = Number.isFinite(Number(levels.computeMs)) ? ` · ${Number(levels.computeMs).toFixed(1)}ms` : '';
    metaEl.textContent = `${levels.vpvrSource || '--'} · ATR1D ${fmtPx(levels.atr1d)} · EMA50 ${fmtPx(levels.ema50)} (${sign}${Number(levels.ema50DistPct || 0).toFixed(2)}%) · Live ${liveClock}${msPart}`;
  }

  const cards = [];
  let cardIdx = 0;
  const cardAttr = () => {
    const i = cardIdx++;
    return `${enterCls ? ` class="lvl-card is-enter" style="--i:${i}"` : ' class="lvl-card"'}`;
  };

  const ress = Array.isArray(levels.resistances) ? [...levels.resistances].reverse() : [];
  for (const r of ress) {
    const dist = Number(r.distPct || 0);
    cards.push(`
      <article${cardAttr()}>
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--res">${esc(r.label)} · Resistance</span>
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
      <article${cardAttr()}>
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--sup">${esc(s.label)} · Support</span>
          <span class="lvl-score">${Number(s.score || 0)}/100</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(s.mid))}</div>
        <div class="lvl-range">${esc(fmtPx(s.lo))} – ${esc(fmtPx(s.hi))} · <strong class="pos">${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags">${(s.tags || []).map((t) => `<span class="lvl-tag ${t === 'Sweep Risk' ? 'lvl-tag--warn' : ''}">${esc(t)}</span>`).join('')}</div>
      </article>
    `);
  }

  if (levels.lvn && Number.isFinite(levels.lvn.lo)) {
    const l = levels.lvn;
    const dist = Number(l.distPct || 0);
    cards.push(`
      <article${cardAttr()}>
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--lvn">LVN Vacuum</span>
          <span class="lvl-score">${Number(l.bins || 0)} bins</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(l.lo))} – ${esc(fmtPx(l.hi))}</div>
        <div class="lvl-range">Mid ${esc(fmtPx(l.mid))} · <strong>${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags"><span class="lvl-tag lvl-tag--warn">${esc(l.tag || 'Q25 Volume Gap')}</span></div>
      </article>
    `);
  }

  if (levels.tacticalAbsorption && Number.isFinite(levels.tacticalAbsorption.price)) {
    const ta = levels.tacticalAbsorption;
    const dist = Number(ta.distPct || 0);
    cards.push(`
      <article${cardAttr()}>
        <div class="lvl-top">
          <span class="lvl-kind lvl-kind--abs">1H Absorption</span>
          <span class="lvl-score">Strength ${Number(ta.strength || 0).toFixed(2)}</span>
        </div>
        <div class="lvl-mid">${esc(fmtPx(ta.price))}</div>
        <div class="lvl-range">${ta.side === 'support' ? 'Bid Support' : 'Overhead Supply'} · <strong>${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%</strong></div>
        <div class="lvl-tags"><span class="lvl-tag">${esc(ta.tag || '1H Passive Bid')}</span></div>
      </article>
    `);
  }

  gridEl.innerHTML = cards.join('');
}

function buildSrSignature(levels) {
  if (!levels) return '';
  const fmtZ = (z) => `${z.label}:${z.lo}:${z.hi}:${z.mid}:${(z.tags || []).join(',')}`;
  const resSig = (levels.resistances || []).map(fmtZ).join('|');
  const supSig = (levels.supports || []).map(fmtZ).join('|');
  const lvnSig = levels.lvn ? `${levels.lvn.lo}:${levels.lvn.hi}:${levels.lvn.mid}` : '';
  const taSig = levels.tacticalAbsorption ? `${levels.tacticalAbsorption.price}` : '';
  return `${curTheme}:${chartMode}::${resSig}::${supSig}::${lvnSig}::${taSig}`;
}

function renderLevels(levels) {
  updateRegimeHeader(levels);
  renderLevelsMatrix(levels);
  const priceLineTarget = candlesSeries || tpoSeries;
  if (!chart || !priceLineTarget || !showSR || !levels) {
    clearSR();
    return;
  }

  const srSig = buildSrSignature(levels);
  if (srSig === lastSrLineSig && srLines.length > 0) return;

  clearSR();
  lastSrLineSig = srSig;
  if (srLayerId !== null) {
    try { chart.invalidateLayer(srLayerId); } catch {}
  }

  const drawnPrices = [];
  const minGap = Math.max(Number(levels.atr1d || 0) * 0.28, Number(levels.curPx || 0) * 0.015);
  const isClear = (px) => drawnPrices.every((p) => Math.abs(px - p) >= minGap);

  const drawLine = (opts) => {
    try {
      srLines.push(priceLineTarget.createPriceLine({ ...opts, axisLabelVisible: true }));
      drawnPrices.push(opts.price);
    } catch (e) {
      console.warn('SR line err:', e);
    }
  };

  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
  const ress = Array.isArray(levels.resistances) ? levels.resistances : [];
  ress.forEach((r, idx) => {
    const [color, lineWidth] = pal.resLine[idx] || pal.resLine[pal.resLine.length - 1];
    const tagStr = Array.isArray(r.tags) ? r.tags.slice(0, 2).join(' · ') : '';
    drawLine({
      price: r.mid,
      title: `${r.label}${tagStr ? ' · ' + tagStr : ''}`,
      color,
      lineStyle: idx === 0 ? 'dashed' : 'dotted',
      lineWidth,
    });
  });

  const sups = Array.isArray(levels.supports) ? levels.supports : [];
  sups.forEach((s, idx) => {
    const [color, lineWidth] = pal.supLine[idx] || pal.supLine[pal.supLine.length - 1];
    const tags = Array.isArray(s.tags) ? s.tags : [];
    const mainTags = tags.filter((t) => t !== 'Sweep Risk').slice(0, 2).join(' · ');
    const warn = tags.includes('Sweep Risk') ? ' ⚠ Sweep' : '';
    drawLine({
      price: s.mid,
      title: `${s.label}${mainTags ? ' · ' + mainTags : ''}${warn}`,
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
        title: `LVN ${fmtPx(levels.lvn.lo)}–${fmtPx(levels.lvn.hi)}`,
        color: pal.lvnLine,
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
        title: '1H Abs',
        color: pal.absLine,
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
    lastLevelsComputeTs = Date.now();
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

function maybeRefreshLevelsOnTick() {
  if (!cachedDailyBars.length || liveFutLast <= 0) return;
  if (Date.now() - lastLevelsComputeTs >= 5000) {
    refreshLevelsLocal();
  }
}

async function refreshLevelInputsLive(mySeq) {
  if (typeof document !== 'undefined' && document.hidden) return;
  const sym = curSymbol;
  const mode = curMode;
  try {
    const res = await refreshLevelInputs(sym, mode);
    if (!res || mySeq !== sessionSeq || curSymbol !== sym || curMode !== mode) return;
    if (res.dailyBars) cachedDailyBars = res.dailyBars;
    if (res.spot1h) cachedSpot1h = res.spot1h;
    if (res.perp1h) cachedBn1h = res.perp1h;
    refreshLevelsLocal();
  } catch (e) {
    console.warn('live level inputs refresh err:', e);
  }
}

function detachAndCloseWs(ws) {
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onclose = null;
  ws.onerror = null;
  try { ws.close(); } catch {}
}

function closeWebSocketsOnly() {
  wsSeq += 1;
  detachAndCloseWs(hlWs);
  hlWs = null;
  detachAndCloseWs(spotWs);
  spotWs = null;
  detachAndCloseWs(bnFutWs);
  bnFutWs = null;
  detachAndCloseWs(bnLiqWs);
  bnLiqWs = null;
  detachAndCloseWs(bybLiqWs);
  bybLiqWs = null;
  hlWsOpen = false;
  spotWsOpen = false;
  bnFutWsOpen = false;
  futLiveOk = false;
}

function closeSocketsAndTimers() {
  closeWebSocketsOnly();
  if (domTimer) { clearInterval(domTimer); domTimer = null; }
  if (domFlushTimer) { clearInterval(domFlushTimer); domFlushTimer = null; }
  if (heatSampleTimer) { clearInterval(heatSampleTimer); heatSampleTimer = null; }
  if (fpFlushTimer) { clearInterval(fpFlushTimer); fpFlushTimer = null; }
  if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
  if (levelsTimer) { clearInterval(levelsTimer); levelsTimer = null; }
  if (levelInputsTimer) { clearInterval(levelInputsTimer); levelInputsTimer = null; }
  if (hideWsTimer) { clearTimeout(hideWsTimer); hideWsTimer = null; }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  tabHibernated = false;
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
      lblEl.textContent = 'Spot Degraded (Rate Limit)';
      lblEl.title = 'Binance Vision Spot unavailable';
    } else if (cov) {
      const ageTag = cov.deepBookAgeSec != null ? `D${Math.round(cov.deepBookAgeSec)}s` : 'Near';
      lblEl.textContent = `Spot -${Number(cov.downPct || 0).toFixed(1)}%/+${Number(cov.upPct || 0).toFixed(1)}% (${ageTag})`;
      lblEl.title = `Spot book coverage [${fmtPx(cov.minBid)} ~ ${fmtPx(cov.maxAsk)}] · ${data.snapshotCount || 0} local snapshots`;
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
    sEl.textContent = 'Spot REST Cooldown';
    sEl.className = 'v';
  }

  const fEl = $('imb-fut');
  if (fImb) {
    fEl.textContent = `${fImb.imbPct >= 0 ? '+' : ''}${fImb.imbPct}% ($${fImb.bidM}M / $${fImb.askM}M)`;
    fEl.className = `v ${fImb.imbPct >= 0 ? 'pos' : 'neg'}`;
  }

  const snapInfo = Number(data.snapshotCount || 0) > 0 ? ` · ${data.snapshotCount} snaps` : '';
  const srcName = data.perpSource === 'HL' ? 'HL l2Book' : 'BN Perp';
  const liveTag = futBook.synced || hlFallbackBook.synced ? ' · WS' : '';
  $('dom-sub').textContent = data.spotDegraded
    ? `${srcName}${liveTag}${snapInfo}`
    : `Spot / ${srcName}${liveTag}${snapInfo}`;

  const list = $('dom-list');
  const ladHdr = $('dom-ladder-hdr');
  const resetBtn = $('btn-dom-reset');
  if (ladHdr) ladHdr.classList.toggle('is-hidden', domView !== 'ladder');
  if (resetBtn) resetBtn.classList.toggle('is-hidden', domView !== 'ladder');

  if (domView === 'ladder' && Array.isArray(data.ladderRows) && data.ladderRows.length) {
    const maxBook = Math.max(0.25, ...data.ladderRows.map((r) => Math.max(r.bidM, r.askM)));
    const maxVol = Math.max(0.05, ...data.ladderRows.map((r) => r.volM));
    list.innerHTML = data.ladderRows.map((r) => {
      const bW = Math.min(100, (r.bidM / maxBook) * 100);
      const aW = Math.min(100, (r.askM / maxBook) * 100);
      const vW = Math.min(100, (r.volM / maxVol) * 100);
      const vColor = r.buyShare >= 0.5 ? 'var(--pos)' : 'var(--neg)';
      const vTxt = r.volM >= 1 ? `${r.volM.toFixed(1)}M` : r.volM >= 0.01 ? `${(r.volM * 1000).toFixed(0)}k` : '';
      const sTxt = r.soldM >= 0.01 ? (r.soldM >= 1 ? `${r.soldM.toFixed(1)}M` : `${(r.soldM * 1000).toFixed(0)}k`) : '';
      const btTxt = r.boughtM >= 0.01 ? (r.boughtM >= 1 ? `${r.boughtM.toFixed(1)}M` : `${(r.boughtM * 1000).toFixed(0)}k`) : '';
      let psTxt = '';
      let psCls = '';
      if (Math.abs(r.pullM) >= 0.02) {
        psCls = r.pullM > 0 ? 'is-stack' : 'is-pull';
        psTxt = `${r.pullM > 0 ? '+' : ''}${Math.abs(r.pullM) >= 1 ? r.pullM.toFixed(1) + 'M' : Math.round(r.pullM * 1000) + 'k'}`;
      }
      return `
        <div class="dom-ladder-row ${r.isMid ? 'cur' : ''}">
          <div class="lad-vol">
            <div class="lad-vol-fill" style="width:${vW.toFixed(1)}%;background:${vColor}"></div>
            <span class="lad-vol-txt">${vTxt}</span>
          </div>
          <div class="bar-track bid"><div class="seg-fb" style="width:${bW.toFixed(1)}%"></div></div>
          <span class="lad-trd neg">${sTxt}</span>
          <span class="dom-px" style="text-align:center">${r.label}</span>
          <span class="lad-trd pos">${btTxt}</span>
          <div class="bar-track ask"><div class="seg-fa" style="width:${aW.toFixed(1)}%"></div></div>
          <span class="lad-ps ${psCls}">${psTxt}</span>
        </div>
      `;
    }).join('');
    return;
  }

  const maxVol = Math.max(1.0, ...data.rows.map((r) => Math.max(r.totBidM, r.totAskM)));
  list.innerHTML = data.rows.map((r) => {
    const sbW = (r.spotBidM / maxVol) * 100;
    const fbW = (r.futBidM / maxVol) * 100;
    const saW = (r.spotAskM / maxVol) * 100;
    const faW = (r.futAskM / maxVol) * 100;
    const valTxt = r.totBidM >= r.totAskM ? `+${r.totBidM.toFixed(1)}M` : `-${r.totAskM.toFixed(1)}M`;
    const cls = r.totBidM >= r.totAskM ? 'pos' : 'neg';
    let badgeHtml = '';
    if (r.wallState === 'SOLID') badgeHtml = '<span class="wall-badge wall-solid">SOLID</span>';
    else if (r.wallState === 'FLASH') badgeHtml = '<span class="wall-badge wall-flash">FLASH</span>';
    else if (r.wallState === 'NEW') badgeHtml = '<span class="wall-badge wall-new">NEW</span>';
    const psVal = Number(r.pullStackM || 0);
    let psHtml = '';
    if (Math.abs(psVal) >= 0.05) {
      const pCls = psVal > 0 ? 'is-stack' : 'is-pull';
      psHtml = `<span class="ps-tag ${pCls}">${psVal > 0 ? '+' : ''}${psVal.toFixed(1)}</span>`;
    }
    const persTip = `Bid persistence ${(Number(r.bidPersist || 0) * 100).toFixed(0)}% / Ask persistence ${(Number(r.askPersist || 0) * 100).toFixed(0)}% · Pull/Stack ${psVal >= 0 ? '+' : ''}${psVal.toFixed(2)}M (${data.snapshotCount || 0} local snapshots)`;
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
        <span class="dom-val ${cls}">${(r.totBidM === 0 && r.totAskM === 0) ? '0' : valTxt}${psHtml}${badgeHtml}</span>
      </div>
    `;
  }).join('');
}

function flushLiveDomUi(force = false) {
  const fBook = activePerpBook();
  const ver = fBook.version + spotBook.version;
  if (!force && ver === lastRenderedDomVer) return;
  if (!fBook.synced) return;
  lastRenderedDomVer = ver;

  const deep = cachedDeepBooks || { futOb: { bids: [], asks: [] }, spotOb: { bids: [], asks: [] }, futTs: null, spotTs: null, spotOk: false };
  const perpSource = curMode === 'hybrid' && curBnFutActive && futBook.synced ? 'BN' : 'HL';
  const spotDegraded = curMode === 'hl' || (!spotBook.synced && !deep.spotOb?.bids?.length);
  const snaps = readDomSnapshots(curSymbol);

  const liveDom = buildLiveDomRows({
    symbol: curSymbol,
    futBook: fBook,
    spotBook: curMode === 'hybrid' ? spotBook : null,
    deepFutOb: perpSource === 'BN' ? deep.futOb : null,
    deepSpotOb: curMode === 'hybrid' ? deep.spotOb : null,
    deepFutTs: deep.futTs,
    deepSpotTs: deep.spotTs,
    snapshots: snaps,
    perpSource,
    spotDegraded,
  });

  if (!liveDom) return;
  recordDomSnapshot(curSymbol, liveDom.rows);
  renderDOM(liveDom);
}

async function refreshDOM(mySeq) {
  if (typeof document !== 'undefined' && document.hidden) return;
  const sym = curSymbol;
  const mode = curMode;
  try {
    lastDomFetchTs = Date.now();
    const deep = await fetchDeepBooksForSync(sym, mode);
    if (mySeq !== sessionSeq || curSymbol !== sym) return;
    if (deep) cachedDeepBooks = deep;

    if (activePerpBook().synced) {
      flushLiveDomUi(true);
      refreshLevelsLocal();
      return;
    }

    const data = await buildDomData(sym, mode, true);
    if (!data || mySeq !== sessionSeq || curSymbol !== sym) return;
    renderDOM(data);
    refreshLevelsLocal();
  } catch (e) {
    console.warn('dom poll err:', e);
  }
}

function syncTapeControl() {
  const btn = $('btn-tape-live');
  const countEl = $('tape-count');
  const titleEl = $('tape-title');
  const threshK = tapeFilter === 'liqs' ? 'LIQS' : `$${(Number(tapeFilter) / 1000).toFixed(0)}k`;
  if (titleEl) {
    titleEl.textContent = tapeFilter === 'liqs' ? '( Liquidations )' : `( Sweeps ≥ ${threshK} )`;
  }

  document.querySelectorAll('#tape-filt .tape-filt-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.filt === tapeFilter);
  });

  if (btn) {
    btn.classList.toggle('is-on', tapeLive);
    btn.setAttribute('aria-pressed', String(tapeLive));
    btn.textContent = tapeLive ? 'Live ●' : 'Live';
  }
  if (!tapeLive && tapeFilter !== 'liqs') {
    if (countEl) countEl.textContent = 'Eco';
  }
}

function renderLiqStatsUi(force = false) {
  if (!force && liqTracker.version === lastRenderedLiqVer) return;
  lastRenderedLiqVer = liqTracker.version;
  const lEl = $('liq-long');
  const sEl = $('liq-short');
  const stEl = $('liq-status');
  if (lEl) lEl.textContent = fmtCompactUsd(liqTracker.longUsd);
  if (sEl) sEl.textContent = fmtCompactUsd(liqTracker.shortUsd);
  if (stEl) {
    stEl.textContent = liqTracker.count > 0 ? `${liqTracker.count} liqs` : (curMode === 'hl' ? 'BYB' : 'BN + BYB');
  }
}

function renderTapeUi(force = false) {
  const listEl = $('tape-list');
  const countEl = $('tape-count');
  if (!listEl) return;

  if (tapeFilter === 'liqs') {
    if (!force && liqTracker.version === lastRenderedTapeVer) return;
    lastRenderedTapeVer = liqTracker.version;
    if (countEl) countEl.textContent = `${liqTracker.count} liqs`;
    if (!liqTracker.events.length) {
      listEl.innerHTML = '<div class="tape-empty">Listening to Binance &amp; Bybit forced liquidations for this market…</div>';
      return;
    }
    listEl.innerHTML = liqTracker.events.slice(0, 40).map((ev) => {
      const d = new Date(ev.ts);
      const ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
      const badgeCls = ev.isLongLiq ? 'badge-liq-l' : 'badge-liq-s';
      const sideCls = ev.isLongLiq ? 'neg' : 'pos';
      const sideTxt = ev.isLongLiq ? 'LIQ L' : 'LIQ S';
      return `
        <div class="tape-row">
          <span style="color:var(--ink-2)">${ts}</span>
          <span class="badge ${badgeCls}">${esc(ev.venue)}</span>
          <span class="${sideCls}" style="font-weight:700">${sideTxt}</span>
          <span>${fmtPx(ev.price)}</span>
          <span class="${sideCls}" style="text-align:right;font-weight:700">${fmtCompactUsd(ev.usd)}</span>
        </div>
      `;
    }).join('');
    return;
  }

  if (!force && sweepTape.version === lastRenderedTapeVer) return;
  lastRenderedTapeVer = sweepTape.version;

  const minUsd = Number(tapeFilter) || 50_000;
  const rows = sweepTape.query({ minUsd, limit: 40 });

  if (!tapeLive && rows.length === 0) {
    if (countEl) countEl.textContent = 'Eco';
    listEl.innerHTML = '<div class="tape-empty">Eco mode pauses tick-by-tick trade streaming (~1.3 MB/min saved). Click Live to stream sweep orders.</div>';
    return;
  }

  if (countEl) {
    countEl.textContent = rows.length > 0 ? `${rows.length} sweeps` : (tapeLive ? 'Streaming...' : 'Eco');
  }

  listEl.innerHTML = rows.map((r) => {
    const d = new Date(r.ts);
    const ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    const badgeCls = r.venue === 'HL' ? 'badge-hl' : r.venue === 'PERP' ? 'badge-perp' : 'badge-spot';
    const k = r.usd / 1000;
    const cntHtml = r.count > 1 ? `<span class="sweep-cnt">×${r.count}</span>` : '';
    return `
      <div class="tape-row">
        <span style="color:var(--ink-2)">${ts}</span>
        <span class="badge ${badgeCls}">${esc(r.venue)}</span>
        <span class="${r.isSell ? 'neg' : 'pos'}" style="font-weight:700">${r.isSell ? 'SELL' : 'BUY'}</span>
        <span>${fmtPx(r.price)}</span>
        <span class="${r.isSell ? 'neg' : 'pos'}" style="text-align:right;font-weight:700">$${k.toFixed(1)}k${cntHtml}</span>
      </div>
    `;
  }).join('');
}

function handleIncomingTrade(venueCode, venueTag, isSell, price, qty, tsMs, allowHistorical = false) {
  if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return;
  const now = Date.now();
  const t = Math.trunc(tsMs || now);

  printsRing.push(t, price, qty, !isSell, venueCode);
  sweepTape.push(venueTag, isSell, price, qty, t, { allowHistorical });

  if (venueCode === VENUE_PERP) {
    futBook.traded(price, qty, !isSell, now);
  } else if (venueCode === VENUE_SPOT) {
    spotBook.traded(price, qty, !isSell, now);
  } else if (venueCode === VENUE_HL) {
    hlFallbackBook.traded(price, qty, !isSell, now);
    if (!curBnFutActive) futBook.traded(price, qty, !isSell, now);
  }
}

function upsertCandleBuffer(buf, bar) {
  if (!buf || !Array.isArray(buf.t)) return;
  const n = buf.t.length;
  if (n > 0 && buf.t[n - 1] === bar.time) {
    buf.o[n - 1] = bar.open;
    buf.h[n - 1] = bar.high;
    buf.l[n - 1] = bar.low;
    buf.c[n - 1] = bar.close;
    buf.v[n - 1] = bar.volume;
  } else if (n === 0 || bar.time > buf.t[n - 1]) {
    buf.t.push(bar.time);
    buf.o.push(bar.open);
    buf.h.push(bar.high);
    buf.l.push(bar.low);
    buf.c.push(bar.close);
    buf.v.push(bar.volume);
  }
}

function upsertScalarBuffer(buf, t, v) {
  if (!buf || !Array.isArray(buf.t)) return;
  const n = buf.t.length;
  if (n > 0 && buf.t[n - 1] === t) {
    buf.v[n - 1] = v;
  } else if (n === 0 || t > buf.t[n - 1]) {
    buf.t.push(t);
    buf.v.push(v);
  }
}

function updateOiValue(oiK) {
  if (!Number.isFinite(oiK) || oiK <= 0) return;
  liveOiK = oiK;
  lastOiFetchTs = Date.now();
  updateMetricValue('oi', oiK, renderOiSpec, $('m-oi'));
  if (lastFutBarTime > 0) {
    upsertScalarBuffer(lastBootstrapData?.oi, lastFutBarTime, oiK);
    if (oiSeries) oiSeries.update({ time: lastFutBarTime, value: oiK });
  }
}

async function resyncBookSnapshot(mySeq, myWsSeq, venue) {
  const mySym = curSymbol;
  const now = Date.now();
  if (venue === 'bn-perp') {
    if (futSnapInFlight || now - lastFutSnapAt < 4_000) return;
    futSnapInFlight = true;
    lastFutSnapAt = now;
    futBookSync.awaitSnapshot();
  } else {
    if (spotSnapInFlight || now - lastSpotSnapAt < 4_000) return;
    spotSnapInFlight = true;
    lastSpotSnapAt = now;
    spotBookSync.awaitSnapshot();
  }

  try {
    const snap = await fetchBookSnapshotForSync(mySym, venue);
    if (!snap || mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym) return;
    const sync = venue === 'bn-perp' ? futBookSync : spotBookSync;
    const res = sync.snapshot(snap.lastUpdateId, snap.bids, snap.asks, Date.now());
    if (res === 'gap') {
      sync.awaitSnapshot();
    }
  } finally {
    if (venue === 'bn-perp') futSnapInFlight = false;
    else spotSnapInFlight = false;
  }
}

async function pollLiveBinance(mySeq) {
  if (curMode !== 'hybrid' || !curBnFutActive) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  try {
    if (bnFutWsOpen) {
      const oi = await pollBinanceOiOnly(mySym);
      if (!oi || mySeq !== sessionSeq || curSymbol !== mySym || curInterval !== myIv) return;
      futLiveOk = true;
      updateOiValue(oi.oiK);
      syncLiveBadge();
      return;
    }

    const d = await pollBinanceFuturesLive(mySym, myIv);
    if (!d || mySeq !== sessionSeq || curSymbol !== mySym || curInterval !== myIv) return;

    futLiveOk = true;
    syncLiveBadge();

    const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
    if (Array.isArray(d.klines) && d.klines.length > 0) {
      const cur = d.klines[d.klines.length - 1];
      const prev = d.klines.length >= 2 ? d.klines[d.klines.length - 2] : null;
      if (!hlWsOpen && cur.time >= lastFutBarTime) {
        if (cur.time > lastFutBarTime && lastFutBarTime > 0 && prev && prev.time === lastFutBarTime) {
          const prevBar = { time: prev.time, open: prev.open, high: prev.high, low: prev.low, close: prev.close, volume: prev.volume };
          candlesSeries?.update(prevBar);
          upsertCandleBuffer(lastBootstrapData?.candles, prevBar);
        }
        const applied = liveFeed.applyKline({
          time: cur.time,
          open: cur.open,
          high: cur.high,
          low: cur.low,
          close: cur.close,
          volume: cur.volume,
        });
        const curBar = applied || { time: cur.time, open: cur.open, high: cur.high, low: cur.low, close: cur.close, volume: cur.volume };
        lastFutBarTime = curBar.time;
        candlesSeries?.update(curBar);
        upsertCandleBuffer(lastBootstrapData?.candles, curBar);
        if (lastCandleTimes.length && curBar.time > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(curBar.time);
        }
        liveFutLast = curBar.close;
        updateBasisHeader();
        maybeRefreshLevelsOnTick();
      }

      const targetBar = cur.time <= lastFutBarTime ? cur : (prev && prev.time <= lastFutBarTime ? prev : null);
      if (targetBar && Number.isFinite(targetBar.time) && (!ivMs || targetBar.time % ivMs === 0) && targetBar.time >= lastBnBarTime) {
        if (targetBar.time > lastBnBarTime && lastBnBarTime > 0) {
          if (prev && prev.time === lastBnBarTime) {
            deltaSeries?.update({ time: prev.time, value: prev.deltaM, color: prev.deltaM >= 0 ? pal.deltaUp : pal.deltaDown });
            perpCvdSeries?.update({ time: prev.time, value: basePerpCvd + prev.deltaM });
            upsertScalarBuffer(lastBootstrapData?.perpDelta, prev.time, prev.deltaM);
            upsertScalarBuffer(lastBootstrapData?.perpCvd, prev.time, basePerpCvd + prev.deltaM);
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
        deltaSeries?.update({ time: targetBar.time, value: targetBar.deltaM, color: targetBar.deltaM >= 0 ? pal.deltaUp : pal.deltaDown });
        perpCvdSeries?.update({ time: targetBar.time, value: curPerpCvd });
        upsertScalarBuffer(lastBootstrapData?.perpDelta, targetBar.time, targetBar.deltaM);
        upsertScalarBuffer(lastBootstrapData?.perpCvd, targetBar.time, curPerpCvd);
        $('l-pcvd').textContent = `${curPerpCvd >= 0 ? '+' : ''}${curPerpCvd.toFixed(1)}M`;
      }
    }

    updateOiValue(d.oiK);
    if (Number.isFinite(d.fundingPct)) {
      updateMetricValue('fund', d.fundingPct, (v) => renderFundSpec(v, '8h'), $('m-fund'));
    }
  } catch (e) {
    futLiveOk = false;
    syncLiveBadge();
    console.warn('live binance poll err:', e);
  }
}

function connectBnFutStream(mySeq) {
  if (curMode !== 'hybrid' || !curBnFutActive) return;
  const myWsSeq = wsSeq;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const symLower = mySym.toLowerCase();
  const streams = [`${symLower}@kline_${myIv}`, `${symLower}@markPrice`, `${symLower}@depth@100ms`];
  if (wantsTradeStream()) streams.push(`${symLower}@aggTrade`);
  const fUrl = `wss://fstream.binance.com/market/stream?streams=${streams.join('/')}`;

  const openBnFut = () => {
    if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated || curMode !== 'hybrid' || !curBnFutActive) return;
    const sock = new WebSocket(fUrl);
    bnFutWs = sock;
    sock.onopen = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) {
        detachAndCloseWs(sock);
        return;
      }
      bnFutWsOpen = true;
      futLiveOk = true;
      syncLiveBadge();
      resyncBookSnapshot(mySeq, myWsSeq, 'bn-perp');
    };
    sock.onmessage = (ev) => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym || curInterval !== myIv || curMode !== 'hybrid') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const stream = msg?.stream || '';
      const d = msg?.data;
      if (!d) return;

      if (stream.includes('@depth')) {
        const res = futBookSync.message(
          {
            reset: false,
            bids: d.b || [],
            asks: d.a || [],
            first: Number(d.U),
            last: Number(d.u),
            prev: d.pu !== undefined ? Number(d.pu) : undefined,
          },
          Date.now(),
        );
        if (res === 'gap') resyncBookSnapshot(mySeq, myWsSeq, 'bn-perp');
      } else if (stream.includes('@kline_')) {
        const k = d.k;
        if (!k || k.i !== myIv) return;
        const t = Number(k.t);
        if (!Number.isFinite(t) || (ivMs && t % ivMs !== 0)) return;

        const qv = parseFloat(k.q);
        const tqb = parseFloat(k.Q);
        const perpDeltaM = (2 * tqb - qv) / 1e6;
        const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;

        if (!hlWsOpen && t >= lastFutBarTime) {
          const applied = liveFeed.applyKline({
            time: t,
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
            closed: Boolean(k.x),
          });
          if (applied) {
            lastFutBarTime = applied.time;
            candlesSeries?.update(applied);
            upsertCandleBuffer(lastBootstrapData?.candles, applied);
            if (lastCandleTimes.length && applied.time > lastCandleTimes[lastCandleTimes.length - 1]) {
              lastCandleTimes.push(applied.time);
            }
            liveFutLast = applied.close;
            updateBasisHeader();
            maybeRefreshLevelsOnTick();
          }
        }

        if ((t <= lastFutBarTime || !hlWsOpen) && t >= lastBnBarTime) {
          if (t > lastBnBarTime && lastBnBarTime > 0) {
            basePerpCvd += lastFutBarDelta;
            lastBnBarTime = t;
          } else if (lastBnBarTime === 0) {
            lastBnBarTime = t;
          }
          lastFutBarDelta = perpDeltaM;
          const curPerpCvd = basePerpCvd + perpDeltaM;
          deltaSeries?.update({ time: t, value: perpDeltaM, color: perpDeltaM >= 0 ? pal.deltaUp : pal.deltaDown });
          perpCvdSeries?.update({ time: t, value: curPerpCvd });
          upsertScalarBuffer(lastBootstrapData?.perpDelta, t, perpDeltaM);
          upsertScalarBuffer(lastBootstrapData?.perpCvd, t, curPerpCvd);
          $('l-pcvd').textContent = `${curPerpCvd >= 0 ? '+' : ''}${curPerpCvd.toFixed(1)}M`;
        }
      } else if (stream.endsWith('@markPrice')) {
        const fr = parseFloat(d.r);
        if (Number.isFinite(fr)) {
          updateMetricValue('fund', fr * 100, (v) => renderFundSpec(v, '8h'), $('m-fund'));
        }
      } else if (stream.endsWith('@aggTrade')) {
        const aid = Number(d.a || 0);
        if (aid > 0 && aid <= lastFutAggId) return;
        if (aid > lastFutAggId) lastFutAggId = aid;
        const px = parseFloat(d.p);
        const qty = parseFloat(d.q);
        const ts = Number(d.T || Date.now());
        handleIncomingTrade(VENUE_PERP, 'PERP', Boolean(d.m), px, qty, ts);
      }
    };
    sock.onclose = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
      bnFutWsOpen = false;
      syncLiveBadge();
      if (!tabHibernated && curMode === 'hybrid' && curBnFutActive) {
        setTimeout(() => openBnFut(), 3500);
      }
    };
    sock.onerror = () => {
      try { sock.close(); } catch {}
    };
  };

  openBnFut();
}

function connectHlStream(mySeq) {
  const myWsSeq = wsSeq;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const coin = SYM_CFG[mySym]?.hl || mySym.replace(/USDT$/, '');

  const openHl = () => {
    if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated) return;
    const sock = new WebSocket('wss://api.hyperliquid.xyz/ws');
    hlWs = sock;
    sock.onopen = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) {
        detachAndCloseWs(sock);
        return;
      }
      hlWsOpen = true;
      syncLiveBadge();
      const subs = [
        { type: 'candle', coin, interval: myIv },
        { type: 'l2Book', coin },
      ];
      if (wantsTradeStream()) subs.push({ type: 'trades', coin });
      if (!curBnFutActive) subs.push({ type: 'activeAssetCtx', coin });
      for (const subscription of subs) {
        sock.send(JSON.stringify({ method: 'subscribe', subscription }));
      }
    };
    sock.onmessage = (ev) => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym || curInterval !== myIv) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const ch = msg?.channel;
      const d = msg?.data;
      if (!ch || !d) return;

      if (ch === 'l2Book' && Array.isArray(d.levels) && d.levels.length >= 2) {
        const bids = (d.levels[0] || []).map((x) => [Number(x.px), Number(x.sz)]);
        const asks = (d.levels[1] || []).map((x) => [Number(x.px), Number(x.sz)]);
        hlFallbackSync.message({ reset: true, bids, asks }, Date.now());
      } else if (ch === 'candle') {
        const t = Number(d.t);
        const o = Number(d.o);
        const h = Number(d.h);
        const l = Number(d.l);
        const c = Number(d.c);
        const v = Number(d.v);
        if (![t, o, h, l, c, v].every(Number.isFinite)) return;
        if ((ivMs && t % ivMs !== 0) || (lastFutBarTime > 0 && t < lastFutBarTime)) return;

        if (t > lastFutBarTime && lastFutBarTime > 0 && !curBnFutActive) {
          basePerpCvd += lastFutBarDelta;
          hlLiveTradeDeltaM = 0;
          lastBnBarTime = t;
        }

        const applied = liveFeed.applyKline({
          time: t,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: v,
        });
        if (!applied) return;

        lastFutBarTime = applied.time;
        candlesSeries?.update(applied);
        upsertCandleBuffer(lastBootstrapData?.candles, applied);
        if (lastCandleTimes.length && applied.time > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(applied.time);
        }

        if (chartMode === 'tpo' && tpoSeries && tpoHydrated && (INTERVAL_MS[curInterval] || 0) <= 1_800_000 && applied.time >= lastTpoBarTime) {
          try {
            tpoSeries.appendBars({
              time: Float64Array.from([Math.trunc(applied.time)]),
              open: Float64Array.from([applied.open]),
              high: Float64Array.from([applied.high]),
              low: Float64Array.from([applied.low]),
              close: Float64Array.from([applied.close]),
            });
            lastTpoBarTime = Math.trunc(applied.time);
          } catch {}
        }

        liveFutLast = applied.close;
        updateBasisHeader();
        maybeRefreshLevelsOnTick();

        if (!curBnFutActive) {
          const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
          const rng = Math.max(applied.high - applied.low, applied.close * 1e-6);
          const proxyDelta = (applied.volume * applied.close * ((applied.close - applied.open) / rng)) / 1e6;
          const barDelta = hlLiveTradeDeltaM !== 0 ? hlLiveTradeDeltaM : proxyDelta;
          lastFutBarDelta = barDelta;
          const curPerpCvd = basePerpCvd + barDelta;
          deltaSeries?.update({ time: applied.time, value: barDelta, color: barDelta >= 0 ? pal.deltaUp : pal.deltaDown });
          perpCvdSeries?.update({ time: applied.time, value: curPerpCvd });
          upsertScalarBuffer(lastBootstrapData?.perpDelta, applied.time, barDelta);
          upsertScalarBuffer(lastBootstrapData?.perpCvd, applied.time, curPerpCvd);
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

          // Fold into forming candle between kline ticks for sub-second smoothness
          const folded = liveFeed.applyTrade(ts, px, sz, tid);
          if (folded) {
            if (folded.time > lastFutBarTime && lastFutBarTime > 0 && !curBnFutActive) {
              basePerpCvd += lastFutBarDelta;
              hlLiveTradeDeltaM = 0;
              lastBnBarTime = folded.time;
            }
            lastFutBarTime = folded.time;
            candlesSeries?.update(folded);
            upsertCandleBuffer(lastBootstrapData?.candles, folded);
            liveFutLast = folded.close;
            updateBasisHeader();
          }

          handleIncomingTrade(VENUE_HL, 'HL', isSell, px, sz, ts);
        }
      } else if (ch === 'activeAssetCtx' && d.ctx && !curBnFutActive) {
        const ctx = d.ctx;
        const oiK = Number(ctx.openInterest || 0) / 1000;
        const fund1h = Number(ctx.funding || 0) * 100;
        updateOiValue(oiK);
        if (Number.isFinite(fund1h)) {
          updateMetricValue('fund', fund1h, (v) => renderFundSpec(v, '1h'), $('m-fund'));
        }
      }
    };
    sock.onclose = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
      hlWsOpen = false;
      syncLiveBadge();
      if (!tabHibernated) setTimeout(() => openHl(), 2500);
    };
    sock.onerror = () => {
      try { sock.close(); } catch {}
    };
  };

  openHl();
}

function connectSpotStream(mySeq) {
  if (curMode !== 'hybrid') return;
  const myWsSeq = wsSeq;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const symLower = mySym.toLowerCase();
  const sStreams = [`${symLower}@kline_${myIv}`, `${symLower}@depth@100ms`];
  if (wantsTradeStream()) sStreams.push(`${symLower}@aggTrade`);
  const sUrl = `wss://stream.binance.com:9443/stream?streams=${sStreams.join('/')}`;

  const openSpot = () => {
    if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated || curMode !== 'hybrid') return;
    const sock = new WebSocket(sUrl);
    spotWs = sock;
    sock.onopen = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) {
        detachAndCloseWs(sock);
        return;
      }
      spotWsOpen = true;
      syncLiveBadge();
      resyncBookSnapshot(mySeq, myWsSeq, 'bn-spot');
    };
    sock.onmessage = (ev) => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym || curInterval !== myIv) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const stream = msg.stream || '';
      const d = msg.data;
      if (!d) return;

      if (stream.includes('@depth')) {
        const res = spotBookSync.message(
          {
            reset: false,
            bids: d.b || [],
            asks: d.a || [],
            first: Number(d.U),
            last: Number(d.u),
          },
          Date.now(),
        );
        if (res === 'gap') resyncBookSnapshot(mySeq, myWsSeq, 'bn-spot');
      } else if (stream.includes('@kline_')) {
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
        if (t <= Math.max(lastFutBarTime, lastSpotBarTime)) {
          upsertScalarBuffer(lastBootstrapData?.spotCvd, t, curSpotCvd);
          if (spotCvdSeries) spotCvdSeries.update({ time: t, value: curSpotCvd });
          $('l-scvd').textContent = `${curSpotCvd >= 0 ? '+' : ''}${curSpotCvd.toFixed(1)}M`;
        }
      } else if (stream.endsWith('@aggTrade')) {
        handleIncomingTrade(VENUE_SPOT, 'SPOT', Boolean(d.m), parseFloat(d.p), parseFloat(d.q), Number(d.T || Date.now()));
      }
    };
    sock.onclose = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
      spotWsOpen = false;
      syncLiveBadge();
      if (!tabHibernated && curMode === 'hybrid') setTimeout(() => openSpot(), 3500);
    };
    sock.onerror = () => {
      try { sock.close(); } catch {}
    };
  };

  openSpot();
}

function connectLiqStreams(mySeq) {
  const myWsSeq = wsSeq;
  const mySym = curSymbol;

  if (curMode === 'hybrid' && !isBnFutBlocked()) {
    const openBnLiq = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated || isBnFutBlocked()) return;
      const sock = new WebSocket('wss://fstream.binance.com/ws/!forceOrder@arr');
      bnLiqWs = sock;
      sock.onmessage = (ev) => {
        if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym) return;
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        const evLiq = parseBinanceForceOrder(msg, mySym);
        if (evLiq) liqTracker.push(evLiq);
      };
      sock.onclose = () => {
        if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
        if (!tabHibernated && curMode === 'hybrid' && !isBnFutBlocked()) {
          setTimeout(() => openBnLiq(), 5000);
        }
      };
      sock.onerror = () => {
        try { sock.close(); } catch {}
      };
    };
    openBnLiq();
  }

  const openBybLiq = () => {
    if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated) return;
    const sock = new WebSocket('wss://stream.bybit.com/v5/public/linear');
    bybLiqWs = sock;
    sock.onopen = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) {
        detachAndCloseWs(sock);
        return;
      }
      try {
        sock.send(JSON.stringify({ op: 'subscribe', args: [`allLiquidation.${mySym}`] }));
      } catch {}
    };
    sock.onmessage = (ev) => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      const hits = parseBybitLiquidation(msg, mySym);
      for (const h of hits) liqTracker.push(h);
    };
    sock.onclose = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
      if (!tabHibernated) setTimeout(() => openBybLiq(), 5000);
    };
    sock.onerror = () => {
      try { sock.close(); } catch {}
    };
  };
  openBybLiq();
}

function sampleAndPushHeatmap() {
  if (typeof document !== 'undefined' && document.hidden) return;
  const fBook = activePerpBook();
  if (!fBook.synced) return;
  const mid = fBook.mid();
  if (!(mid > 0)) return;
  const step = heatStep(mid);
  if (!(step > 0)) return;

  const books = curMode === 'hybrid' && spotBook.synced ? [fBook, spotBook] : [fBook];
  const now = Math.max(lastHeatAppendMs + 1, Math.trunc(Date.now()));
  const snap = sampleDepthSnapshot(books, step, mid, 160, now, true);
  if (!snap.prices.length) return;

  lastHeatAppendMs = snap.time;
  let hist = depthHistoryBySym.get(curSymbol);
  if (!hist) {
    hist = [];
    depthHistoryBySym.set(curSymbol, hist);
  }
  hist.push(snap);
  if (hist.length > 400) hist.shift();

  if (heatmapSeries && chartMode !== 'tpo') {
    try {
      heatmapSeries.appendDepth(snap);
    } catch (e) {
      console.warn('heatmap appendDepth err:', e);
    }
  }
}

function flushFootprintLive() {
  if (chartMode !== 'footprint' || !footprintSeries || !fpHydrated) return;
  if (printsRing.count <= lastFpRingCount) return;

  const start = Math.max(printsRing.first, lastFpRingCount);
  const end = printsRing.count;
  const wantVenue = curMode === 'hybrid' && curBnFutActive ? VENUE_PERP : VENUE_HL;

  const times = [];
  const prices = [];
  const sizes = [];
  const sides = [];
  let monoT = lastFpAppendMs;

  for (let i = start; i < end; i++) {
    const slot = i % printsRing.size;
    if (printsRing.venue[slot] !== wantVenue) continue;
    const t = Math.max(monoT, Math.trunc(printsRing.time[slot]));
    monoT = t;
    times.push(t);
    prices.push(printsRing.price[slot]);
    sizes.push(printsRing.qty[slot]);
    sides.push(printsRing.buy[slot] ? 1 : -1);
  }
  lastFpRingCount = end;
  if (!times.length) return;

  lastFpAppendMs = monoT;
  try {
    footprintSeries.appendTrades({
      time: Float64Array.from(times),
      price: Float64Array.from(prices),
      size: Float64Array.from(sizes),
      side: Int8Array.from(sides),
    });
  } catch (e) {
    console.warn('footprint live append err:', e);
  }
}

async function hydrateFootprint(mySeq, restoreRange = null) {
  if (chartMode !== 'footprint' || !footprintSeries) return;
  const sym = curSymbol;
  const mode = curMode;
  fpHydrated = false;
  lastFpAppendMs = 0;
  const ringSnapCount = printsRing.count;

  try {
    const hist = await fetchRecentTradesForFootprint(sym, mode, { pages: 3 });
    if (mySeq !== sessionSeq || curSymbol !== sym || curMode !== mode || chartMode !== 'footprint' || !footprintSeries) {
      return;
    }

    const wantVenue = mode === 'hybrid' && curBnFutActive ? VENUE_PERP : VENUE_HL;
    const combined = [];
    for (const tr of hist) {
      combined.push({
        time: Math.trunc(tr.time),
        price: tr.price,
        qty: tr.qty,
        side: tr.isSell ? -1 : 1,
      });
    }
    const maxHistT = combined.length ? combined[combined.length - 1].time : 0;

    for (let i = Math.max(printsRing.first, ringSnapCount); i < printsRing.count; i++) {
      const slot = i % printsRing.size;
      if (printsRing.venue[slot] !== wantVenue) continue;
      const t = Math.trunc(printsRing.time[slot]);
      if (t >= maxHistT) {
        combined.push({
          time: t,
          price: printsRing.price[slot],
          qty: printsRing.qty[slot],
          side: printsRing.buy[slot] ? 1 : -1,
        });
      }
    }

    combined.sort((a, b) => a.time - b.time);
    const len = combined.length;
    if (len > 0) {
      const time = new Float64Array(len);
      const price = new Float64Array(len);
      const size = new Float64Array(len);
      const side = new Int8Array(len);
      let monoT = 0;
      for (let i = 0; i < len; i++) {
        const t = Math.max(monoT, combined[i].time);
        monoT = t;
        time[i] = t;
        price[i] = combined[i].price;
        size[i] = combined[i].qty;
        side[i] = combined[i].side;
      }
      lastFpAppendMs = monoT;
      footprintSeries.appendTrades({ time, price, size, side });
    }
    lastFpRingCount = printsRing.count;
    fpHydrated = true;

    if (!restoreRange && chart) {
      try {
        chart.setBarSpacing(72);
        chart.setRightOffset(0.5);
      } catch {}
    }
  } catch (e) {
    fpHydrated = true;
    console.warn('footprint hydrate err:', e);
  }
}

async function hydrateTpo(mySeq, restoreRange = null) {
  if (chartMode !== 'tpo' || !tpoSeries) return;
  const sym = curSymbol;
  tpoHydrated = false;
  lastTpoBarTime = 0;

  try {
    const bars = await fetchTpoBars(sym, 5);
    if (mySeq !== sessionSeq || curSymbol !== sym || chartMode !== 'tpo' || !tpoSeries) return;
    if (bars && bars.time.length) {
      tpoSeries.appendBars(bars);
      lastTpoBarTime = bars.time[bars.time.length - 1];
    }
    tpoHydrated = true;
    renderLevels(lastLevels);
    if (!restoreRange && chart) {
      try {
        chart.setBarSpacing(180);
        chart.setRightOffset(0.5);
      } catch {}
    }
  } catch (e) {
    tpoHydrated = true;
    console.warn('tpo hydrate err:', e);
  }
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

function updateThemeTag() {
  const themeTag = $('chart-theme-tag');
  if (!themeTag) return;
  const tLbl = curTheme === 'dark' ? 'Dark' : 'Light';
  const mLbl =
    chartMode === 'tpo'
      ? 'TPO Profile'
      : chartMode === 'footprint'
        ? `Footprint (${fpSubMode === 'delta' ? 'Delta' : 'Bid×Ask'})`
        : 'Candles';
  const overlays = [];
  if (chartMode !== 'tpo' && paneState.heatmap) overlays.push('Heat');
  if (chartMode !== 'tpo' && paneState.vp) overlays.push('VP');
  const ovStr = overlays.length ? ` + ${overlays.join('/')}` : '';
  themeTag.textContent = `( FerroChart 0.4.0 · ${tLbl} · ${mLbl}${ovStr} · WebAssembly )`;
}

async function ensureChart(interval, refPx = 0) {
  const paneKey = getPaneKey(refPx);
  if (chart && chartInterval === interval && chartTheme === curTheme && chartPaneKey === paneKey) {
    updateThemeTag();
    return chart;
  }
  if (chart) {
    try { chart.destroy(); } catch {}
    chart = null;
    candlesSeries = null;
    heatmapSeries = null;
    footprintSeries = null;
    tpoSeries = null;
    deltaSeries = null;
    perpCvdSeries = null;
    spotCvdSeries = null;
    oiSeries = null;
    overlayIndicator = null;
    overlayKind = '';
    srLayerId = null;
    srLines = [];
    lastSrLineSig = '';
    fpHydrated = false;
    tpoHydrated = false;
  }

  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
  const canvas = $('chart-canvas');
  const maxSpacing = chartMode === 'tpo' ? 520 : chartMode === 'footprint' ? 220 : 120;

  chart = await FerroChart.create(canvas, {
    theme: curTheme,
    attributionLogo: false,
    maxBarSpacing: maxSpacing,
  });

  chartInterval = interval;
  chartTheme = curTheme;
  chartPaneKey = paneKey;
  updateThemeTag();

  srLayerId = chart.addLayer({ pane: 0, position: 'belowSeries', build: buildOverlayLayerCommands });

  const safeRefPx = refPx > 0 ? refPx : liveFutLast > 0 ? liveFutLast : 3000;

  if (chartMode === 'tpo') {
    try {
      tpoSeries = chart.addTpo({
        tickSize: tpoStep(safeRefPx),
        rowSize: 1,
        periodMs: 30 * 60_000,
        sessionMs: 24 * 3_600_000,
        sessionOffsetMs: 0,
        valueArea: 0.7,
        colors: pal.tpo,
      });
    } catch (e) {
      console.warn('addTpo err:', e);
    }
    return chart;
  }

  if (paneState.heatmap) {
    try {
      heatmapSeries = chart.addHeatmap({
        source: 'depth',
        tickSize: heatStep(safeRefPx),
        rowSize: 1,
        columnMs: 3_000,
        scale: 'log',
        range: { percentile: 0.99 },
        autoScale: false,
        colors: pal.heatmap,
      });
    } catch (e) {
      console.warn('addHeatmap err:', e);
      heatmapSeries = null;
    }
  }

  candlesSeries = chart.addSeries('candlestick', {
    color: pal.candleUp,
    downColor: pal.candleDown,
  });

  if (chartMode === 'footprint') {
    try {
      footprintSeries = chart.addFootprint({
        tickSize: footprintStep(safeRefPx),
        timeframeMs: Math.trunc(INTERVAL_MS[interval] || 300_000),
        rowSize: 1,
        mode: fpSubMode,
        imbalanceRatio: 3,
        showPoc: true,
        colors: pal.footprint,
      });
    } catch (e) {
      console.warn('addFootprint err:', e);
      footprintSeries = null;
    }
  }

  if (paneState.delta) {
    const pDelta = chart.addPane(0.19);
    deltaSeries = chart.addSeries('histogram', { color: pal.deltaUp }, pDelta);
    deltaSeries.createPriceLine({
      price: 0.0,
      title: 'Δ $0M',
      color: pal.zeroLine,
      lineStyle: 'dashed',
      lineWidth: 1.0,
      axisLabelVisible: true,
    });
  }

  if (paneState.cvd) {
    const pCvd = chart.addPane(0.20);
    perpCvdSeries = chart.addSeries('line', { color: pal.perpCvd, lineWidth: 2.0 }, pCvd);
    spotCvdSeries = chart.addSeries('line', { color: pal.spotCvd, lineWidth: 2.0 }, pCvd);
    perpCvdSeries.createPriceLine({
      price: 0.0,
      title: 'CVD $0M',
      color: pal.zeroLine,
      lineStyle: 'dashed',
      lineWidth: 1.0,
      axisLabelVisible: true,
    });
  }

  if (paneState.oi) {
    const pOi = chart.addPane(0.18);
    oiSeries = chart.addSeries(
      'area',
      {
        color: pal.oiLine,
        topFill: pal.oiTop,
        bottomFill: pal.oiBottom,
        lineWidth: 2.0,
      },
      pOi,
    );
  }
  return chart;
}

function syncOverlayIndicator(interval) {
  if (!chart || !candlesSeries || chartMode === 'tpo') return;
  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
  const desired = interval === '1m' || interval === '5m' || interval === '15m' ? 'vwap' : 'ema';
  if (overlayIndicator && overlayKind === desired) {
    try {
      const outs = overlayIndicator.outputs();
      if (outs && outs[0]) outs[0].applyOptions({ color: pal.overlay, lineWidth: 1.8 });
    } catch {}
    return;
  }
  if (overlayIndicator) {
    try { overlayIndicator.remove(); } catch {}
    overlayIndicator = null;
  }
  overlayIndicator =
    desired === 'vwap'
      ? chart.addIndicator(candlesSeries, 'vwap', {})
      : chart.addIndicator(candlesSeries, 'ema', { n: 20 });
  try {
    const outs = overlayIndicator.outputs();
    if (outs && outs[0]) outs[0].applyOptions({ color: pal.overlay, lineWidth: 1.8 });
  } catch (e) {
    console.warn('indicator style err:', e);
  }
  overlayKind = desired;
}

function fetchBootstrapCached(symbol, interval, mode, forceNetwork = false) {
  const key = `${symbol}:${interval}:${mode}`;
  if (!forceNetwork && inflightBootstrap.has(key)) {
    return inflightBootstrap.get(key);
  }
  const p = buildBootstrapData(symbol, interval, mode, { includeTrades: wantsTradeStream() })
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

function replayHeatmapHistory() {
  if (!heatmapSeries || chartMode === 'tpo') return;
  const hist = depthHistoryBySym.get(curSymbol);
  if (!hist || !hist.length) return;
  for (const snap of hist) {
    try {
      heatmapSeries.appendDepth(snap);
    } catch {}
  }
}

function renderChartBuffers(data, restoreRange = null, mySeq = sessionSeq) {
  if (!chart || !data) return;

  if (chartMode === 'tpo') {
    updateRegimeHeader(lastLevels);
    renderLevelsMatrix(lastLevels);
    void hydrateTpo(mySeq, restoreRange);
    requestAnimationFrame(() => setChartFading(false));
    return;
  }

  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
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
  if (deltaSeries) {
    deltaSeries.setData({
      time: Float64Array.from(pd.t),
      value: Float64Array.from(pd.v),
      color: pd.v.map((v) => (v >= 0 ? pal.deltaUp : pal.deltaDown)),
    });
  }
  if (perpCvdSeries) {
    perpCvdSeries.setData({ time: Float64Array.from(pc.t), value: Float64Array.from(pc.v) });
  }
  if (spotCvdSeries) {
    spotCvdSeries.setData({ time: Float64Array.from(sc.t), value: Float64Array.from(sc.v) });
  }
  if (oiSeries) {
    oiSeries.setData({ time: Float64Array.from(oi.t), value: Float64Array.from(oi.v) });
  }

  replayHeatmapHistory();
  syncOverlayIndicator(curInterval);
  renderLevels(lastLevels);

  const dr = chart.dataRange();
  const canRestore =
    restoreRange &&
    Number.isFinite(restoreRange.from) &&
    Number.isFinite(restoreRange.to) &&
    (!dr ||
      !Number.isFinite(dr.from) ||
      !Number.isFinite(dr.to) ||
      (restoreRange.to >= dr.from + 5 && restoreRange.from <= dr.to - 5));

  if (canRestore) {
    chart.setVisibleLogicalRange(restoreRange.from, restoreRange.to);
  } else if (dr && Number.isFinite(dr.from) && Number.isFinite(dr.to)) {
    const visCount = Math.min(dr.to - dr.from + 1, lastInitialVisibleCount);
    chart.setVisibleLogicalRange(dr.to - visCount - 1, dr.to + 12);
  } else {
    chart.scrollToRealtime();
  }

  if (chartMode === 'footprint') {
    void hydrateFootprint(mySeq, restoreRange);
  }

  requestAnimationFrame(() => setChartFading(false));
}

function applyBootstrapData(data, mySeq) {
  if (mySeq !== sessionSeq || !chart) return;
  clearSR();

  lastBootstrapData = {
    ...data,
    candles: {
      t: data.candles.t.slice(),
      o: data.candles.o.slice(),
      h: data.candles.h.slice(),
      l: data.candles.l.slice(),
      c: data.candles.c.slice(),
      v: data.candles.v.slice(),
    },
    perpDelta: { t: data.perpDelta.t.slice(), v: data.perpDelta.v.slice() },
    perpCvd: { t: data.perpCvd.t.slice(), v: data.perpCvd.v.slice() },
    spotCvd: { t: data.spotCvd.t.slice(), v: data.spotCvd.v.slice() },
    oi: { t: data.oi.t.slice(), v: data.oi.v.slice() },
  };

  curBnFutActive = Boolean(data.bnFutActive);
  updatePaneLegend(curBnFutActive);

  const c = lastBootstrapData.candles;
  const pd = lastBootstrapData.perpDelta;
  const pc = lastBootstrapData.perpCvd;
  const sc = lastBootstrapData.spotCvd;

  if (c.t.length > 0) {
    const idx = c.t.length - 1;
    liveFeed = new LiveCandleFeed(INTERVAL_MS[curInterval] || 300_000);
    liveFeed.seed({
      time: c.t[idx],
      open: c.o[idx],
      high: c.h[idx],
      low: c.l[idx],
      close: c.c[idx],
      volume: c.v[idx],
      closed: false,
    });
  }

  lastCandleTimes = c.t.slice();
  const pdLast = pd.v.length ? pd.v[pd.v.length - 1] : 0;
  const scLen = sc.v.length;
  lastSpotBarDelta = scLen >= 2 ? sc.v[scLen - 1] - sc.v[scLen - 2] : (scLen ? sc.v[0] : 0);
  const lastP = pc.v.length ? pc.v[pc.v.length - 1] : 0;
  const lastS = scLen ? sc.v[scLen - 1] : 0;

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
  lastInitialVisibleCount = data.initialVisibleCount || 160;
  lastLevels = data.levels || null;
  lastLevelsComputeTs = Number(lastLevels?.computedAtMs || Date.now());
  lastSrLineSig = '';

  document.body.classList.add('is-entered');

  const fPct = Number(data.meta.fundingPct || 0);
  const fPer = data.meta.fundingPeriod || '8h';
  const oiVal = Number(data.meta.oiK || 0);

  if (liveFutLast > 0) prepareMetricCountUp('fut', liveFutLast, renderFutSpec, { delay: 0, el: $('m-fut') });
  if (liveSpotLast > 0) prepareMetricCountUp('spot', liveSpotLast, renderSpotSpec, { delay: 50, el: $('m-spot') });
  if (liveFutLast > 0 && liveSpotLast > 0) {
    prepareMetricCountUp('basis', liveFutLast - liveSpotLast, renderBasisSpec, { delay: 100, el: $('m-basis') });
  }
  prepareMetricCountUp('fund', fPct, (v) => renderFundSpec(v, fPer), { delay: 150, el: $('m-fund') });
  prepareMetricCountUp('oi', oiVal, renderOiSpec, { delay: 200, el: $('m-oi') });
  if (lastLevels) {
    updateRegimeHeader(lastLevels, $('m-regime')?.dataset.animated !== 'true');
  }

  $('l-pcvd').textContent = `${lastP >= 0 ? '+' : ''}${lastP.toFixed(1)}M`;
  $('l-scvd').textContent = `${lastS >= 0 ? '+' : ''}${lastS.toFixed(1)}M`;

  const srcEl = $('m-src');
  const st = data.sourceStats || {};
  if (data.bnFutBlocked) {
    srcEl.textContent = 'HL+Vision (451 fallback)';
    srcEl.className = 'neg';
  } else if (data.bnFutActive) {
    srcEl.textContent = `${data.mainSource}+BN ${st.hlBars || 0} bars`;
    srcEl.className = 'pos';
  } else {
    srcEl.textContent = `HL Only ${st.hlBars || 0} bars`;
    srcEl.className = '';
  }
  srcEl.title = `HL: ${st.hlBars || 0} | 1D: ${st.dailyBars || 0} | BN Perp: ${st.bnFutBars || 0} | Vision Spot: ${st.spotBars || 0} | OI: ${st.oiRows || 0}`;

  cachedDailyBars = data._cachedDailyBars || [];
  cachedBn1h = data._cachedBn1h || [];
  cachedSpot1h = data._cachedSpot1h || [];

  lastFutAggId = 0;
  lastHlTid = 0;
  syncTapeControl();
  if (wantsTradeStream() && Array.isArray(data.recentTrades) && data.recentTrades.length > 0) {
    for (const tr of data.recentTrades) {
      if (tr.venue === 'HL' && tr.id > lastHlTid) lastHlTid = tr.id;
      if (tr.venue === 'PERP' && tr.id > lastFutAggId) lastFutAggId = tr.id;
      handleIncomingTrade(
        tr.venue === 'PERP' ? VENUE_PERP : tr.venue === 'SPOT' ? VENUE_SPOT : VENUE_HL,
        tr.venue || 'HL',
        Boolean(tr.isSell),
        tr.price,
        tr.qty,
        tr.ts,
        true,
      );
    }
  }
  renderTapeUi(true);
  renderLiqStatsUi(true);

  $('r-top-pos').textContent = data.ratios?.topPos ?? '--';
  $('r-top-acc').textContent = data.ratios?.topAcc ?? '--';
  $('r-glob-acc').textContent = data.ratios?.globAcc ?? '--';

  renderChartBuffers(lastBootstrapData, null, mySeq);

  if (data.dom) {
    lastDomFetchTs = Date.now();
    renderDOM(data.dom);
  } else {
    refreshDOM(mySeq);
  }

  startPreparedMetricCountUps();
}

function resetSessionOrderflowState(resetSymbolFeeds = true) {
  futBook = new LiveBook(2_000);
  hlFallbackBook = new LiveBook(500);
  spotBook = new LiveBook(2_000);
  futBookSync = new BookSync(futBook, false);
  hlFallbackSync = new BookSync(hlFallbackBook, true);
  spotBookSync = new BookSync(spotBook, false);
  lastFutSnapAt = 0;
  lastSpotSnapAt = 0;
  futSnapInFlight = false;
  spotSnapInFlight = false;
  lastRenderedDomVer = -1;
  lastRenderedTapeVer = -1;
  lastRenderedLiqVer = -1;
  lastFpAppendMs = 0;
  lastFpRingCount = 0;
  fpHydrated = false;
  lastTpoBarTime = 0;
  tpoHydrated = false;
  if (resetSymbolFeeds) {
    printsRing.clear();
    sweepTape.clear();
    liqTracker.reset();
    cachedDeepBooks = null;
    lastHeatAppendMs = 0;
  }
}

let prevSessionSymMode = `${curSymbol}:${curMode}`;

async function bootSession() {
  const tClick = performance.now();
  sessionSeq += 1;
  const mySeq = sessionSeq;
  closeSocketsAndTimers();

  const curSymMode = `${curSymbol}:${curMode}`;
  resetSessionOrderflowState(curSymMode !== prevSessionSymMode);
  prevSessionSymMode = curSymMode;

  syncTapeControl();
  renderTapeUi(true);
  renderLiqStatsUi(true);

  const key = `${curSymbol}:${curInterval}:${curMode}`;
  const hit = clientCache.get(key);

  if (hit) {
    setChartFading(true);
    if (!reduceMotion) await waitMs(160);
    if (mySeq !== sessionSeq) return;
    await ensureChart(curInterval, hit.data.meta.futLast);
    if (mySeq !== sessionSeq) return;
    applyBootstrapData(hit.data, mySeq);
    window.__lastSwitchMs = Number((performance.now() - tClick).toFixed(2));
    startLiveStreams(mySeq);
    if (Date.now() - hit.ts > 45_000) {
      fetchBootstrapCached(curSymbol, curInterval, curMode, true)
        .then((fresh) => {
          if (mySeq === sessionSeq) applyBootstrapData(fresh, mySeq);
        })
        .catch(() => {});
    }
    return;
  }

  setChartFading(true, `Loading ${curSymbol} · ${curInterval}`);
  setWsStatus(false, 'LOADING...');
  let data = null;
  try {
    [, data] = await Promise.all([ensureWasm(), fetchBootstrapCached(curSymbol, curInterval, curMode)]);
  } catch (e) {
    if (mySeq !== sessionSeq) return;
    setChartFading(false);
    setWsStatus(false, `RETRY (${e.message || 'err'})`);
    retryTimer = setTimeout(() => {
      if (mySeq === sessionSeq) bootSession();
    }, 3000);
    return;
  }
  if (mySeq !== sessionSeq) return;

  await ensureChart(curInterval, data.meta.futLast);
  if (mySeq !== sessionSeq) return;

  applyBootstrapData(data, mySeq);
  window.__lastSwitchMs = Number((performance.now() - tClick).toFixed(2));
  startLiveStreams(mySeq);
}

function reconnectLiveSockets(mySeq) {
  if (mySeq !== sessionSeq || tabHibernated) return;
  closeWebSocketsOnly();
  connectHlStream(mySeq);
  if (curMode === 'hybrid') {
    connectSpotStream(mySeq);
    if (curBnFutActive) connectBnFutStream(mySeq);
  }
  connectLiqStreams(mySeq);
}

function startLiveStreams(mySeq) {
  reconnectLiveSockets(mySeq);
  if (curMode === 'hybrid' && curBnFutActive) {
    liveTimer = setInterval(() => pollLiveBinance(mySeq), 30_000);
  }
  domTimer = setInterval(() => refreshDOM(mySeq), 30_000);
  domFlushTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    flushLiveDomUi(false);
    renderTapeUi(false);
    renderLiqStatsUi(false);
  }, 150);
  heatSampleTimer = setInterval(() => sampleAndPushHeatmap(), 3_000);
  fpFlushTimer = setInterval(() => flushFootprintLive(), 250);
  levelsTimer = setInterval(() => {
    if (typeof document === 'undefined' || !document.hidden) refreshLevelsLocal();
  }, 30_000);
  levelInputsTimer = setInterval(() => refreshLevelInputsLive(mySeq), 900_000);
  void fetchDeepBooksForSync(curSymbol, curMode)
    .then((d) => {
      if (mySeq === sessionSeq && d) cachedDeepBooks = d;
    })
    .catch(() => {});
}

// Preload WASM + initial ETHUSDT 5m data in parallel immediately
ensureWasm();
fetchBootstrapCached(curSymbol, curInterval, curMode).catch(() => {});

document.querySelectorAll('#sym-group .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#sym-group .btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    curSymbol = btn.dataset.sym;
    bootSession();
  });
});

document.querySelectorAll('#tf-group .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#tf-group .btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    curInterval = btn.dataset.tf;
    bootSession();
  });
});

$('btn-tape-live')?.addEventListener('click', () => {
  tapeLive = !tapeLive;
  writeStorage('of_tape_live_v1', tapeLive ? '1' : '0');
  syncTapeControl();
  renderTapeUi(true);
  if (!tabHibernated && lastBootstrapData) {
    reconnectLiveSockets(sessionSeq);
  }
});

document.querySelectorAll('#tape-filt .tape-filt-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    tapeFilter = btn.dataset.filt || '50000';
    writeStorage('of_tape_filt_v1', tapeFilter);
    syncTapeControl();
    renderTapeUi(true);
  });
});

document.querySelectorAll('#dom-view-group .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const next = btn.dataset.domView === 'ladder' ? 'ladder' : 'depth';
    if (next === domView) return;
    const prevWants = wantsTradeStream();
    domView = next;
    writeStorage('of_dom_view_v1', domView);
    syncDomViewButtons();
    if (lastDom) renderDOM(lastDom);
    else flushLiveDomUi(true);
    if (!prevWants && wantsTradeStream() && !tabHibernated && lastBootstrapData) {
      reconnectLiveSockets(sessionSeq);
    }
  });
});

$('btn-dom-reset')?.addEventListener('click', () => {
  futBook.resetSessionStats();
  hlFallbackBook.resetSessionStats();
  spotBook.resetSessionStats();
  flushLiveDomUi(true);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (!hideWsTimer) {
      hideWsTimer = setTimeout(() => {
        hideWsTimer = null;
        if (document.hidden) {
          tabHibernated = true;
          closeWebSocketsOnly();
          syncLiveBadge();
        }
      }, 60_000);
    }
    return;
  }

  if (hideWsTimer) {
    clearTimeout(hideWsTimer);
    hideWsTimer = null;
  }
  const mySeq = sessionSeq;
  if (tabHibernated) {
    tabHibernated = false;
    syncLiveBadge();
    reconnectLiveSockets(mySeq);
    if (curMode === 'hybrid' && curBnFutActive) pollLiveBinance(mySeq);
    refreshDOM(mySeq);
  } else {
    if (Date.now() - lastDomFetchTs >= 30_000) refreshDOM(mySeq);
    if (curMode === 'hybrid' && curBnFutActive && Date.now() - lastOiFetchTs >= 30_000) {
      pollLiveBinance(mySeq);
    }
  }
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
    const card = document.querySelector('.chart-card');
    if (card) {
      if (srPulseTimer) clearTimeout(srPulseTimer);
      card.classList.add('is-sr-pulse');
      srPulseTimer = setTimeout(() => {
        srPulseTimer = null;
        card.classList.remove('is-sr-pulse');
      }, 380);
    }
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

let rebuildSeq = 0;

function syncThemeButtons() {
  document.documentElement.dataset.theme = curTheme;
  document.querySelectorAll('#theme-group .btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === curTheme);
  });
}

function syncDomViewButtons() {
  document.querySelectorAll('#dom-view-group .btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.domView === domView);
  });
}

function syncModeControls() {
  document.querySelectorAll('#mode-group .btn[data-chart-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.chartMode === chartMode);
  });
  const fpBtn = $('leg-fp-mode');
  if (fpBtn) {
    fpBtn.classList.toggle('is-hidden', chartMode !== 'footprint');
    fpBtn.textContent = fpSubMode === 'delta' ? 'FP: Delta' : 'FP: Bid×Ask';
  }
  $('leg-tpo-info')?.classList.toggle('is-hidden', chartMode !== 'tpo');
  $('leg-heat-info')?.classList.toggle('is-hidden', chartMode === 'tpo' || !paneState.heatmap);
  $('leg-vp-info')?.classList.toggle('is-hidden', chartMode === 'tpo' || !paneState.vp);
  updatePaneLegend(curBnFutActive);
}

function syncPaneControls() {
  document.querySelectorAll('#pane-group .btn[data-pane]').forEach((b) => {
    const on = Boolean(paneState[b.dataset.pane]);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $('pane-legend')?.classList.toggle('is-hidden', !paneState.legend);
  $('leg-item-delta')?.classList.toggle('is-hidden', chartMode === 'tpo' || !paneState.delta);
  $('leg-item-cvd')?.classList.toggle('is-hidden', chartMode === 'tpo' || !paneState.cvd);
  $('leg-item-oi')?.classList.toggle('is-hidden', chartMode === 'tpo' || !paneState.oi);
  syncModeControls();
}

async function rebuildChartPreservingView(keepRange = true) {
  rebuildSeq += 1;
  const mySeq = rebuildSeq;
  if (!wasmReady || !lastBootstrapData) return;

  let vr = null;
  if (keepRange) {
    try {
      vr = chart ? chart.visibleLogicalRange() : null;
    } catch {}
  }
  setChartFading(true);
  if (!reduceMotion) await waitMs(160);
  if (mySeq !== rebuildSeq) return;
  await ensureChart(curInterval, lastBootstrapData.meta.futLast);
  if (mySeq !== rebuildSeq) return;

  renderChartBuffers(lastBootstrapData, vr, sessionSeq);
  const activeTool = document.querySelector('#draw-group .btn.active[data-tool]')?.dataset.tool;
  if (activeTool && activeTool !== 'cursor') {
    try { chart.drawings.startTool(activeTool); } catch {}
  }
}

async function switchTheme(nextTheme) {
  if (nextTheme !== 'light' && nextTheme !== 'dark') return;
  curTheme = nextTheme;
  writeStorage('of_theme_v1', curTheme);
  syncThemeButtons();
  refreshHexTheme();
  await rebuildChartPreservingView(true);
}

async function togglePane(paneKey) {
  if (!(paneKey in paneState)) return;
  paneState[paneKey] = !paneState[paneKey];
  writeStorage('of_panes_v1', JSON.stringify(paneState));
  syncPaneControls();
  if (paneKey === 'legend') return;
  if (paneKey === 'vp') {
    if (srLayerId !== null && chart) {
      try { chart.invalidateLayer(srLayerId); } catch {}
    }
    return;
  }
  await rebuildChartPreservingView(true);
}

async function switchChartMode(nextMode) {
  if (nextMode !== 'candles' && nextMode !== 'footprint' && nextMode !== 'tpo') return;
  if (nextMode === chartMode) return;
  const prevWants = wantsTradeStream();
  const prevMode = chartMode;
  chartMode = nextMode;
  writeStorage('of_chart_mode_v1', chartMode);
  syncPaneControls();

  if (!prevWants && wantsTradeStream() && !tabHibernated && lastBootstrapData) {
    reconnectLiveSockets(sessionSeq);
  }
  const keepRange = prevMode !== 'tpo' && nextMode !== 'tpo';
  await rebuildChartPreservingView(keepRange);
}

document.querySelectorAll('#theme-group .btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchTheme(btn.dataset.theme).catch((e) => console.warn('theme switch err:', e));
  });
});

document.querySelectorAll('#pane-group .btn[data-pane]').forEach((btn) => {
  btn.addEventListener('click', () => {
    togglePane(btn.dataset.pane).catch((e) => console.warn('pane toggle err:', e));
  });
});

document.querySelectorAll('#mode-group .btn[data-chart-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchChartMode(btn.dataset.chartMode).catch((e) => console.warn('mode switch err:', e));
  });
});

$('leg-fp-mode')?.addEventListener('click', () => {
  fpSubMode = fpSubMode === 'bidAsk' ? 'delta' : 'bidAsk';
  writeStorage('of_fp_submode_v1', fpSubMode);
  syncModeControls();
  if (chartMode === 'footprint') {
    rebuildChartPreservingView(true).catch((e) => console.warn('fp submode err:', e));
  }
});

let hexApi = null;
function refreshHexTheme() {
  if (hexApi) hexApi.refreshTheme();
}

function initHexBackground() {
  const canvas = $('bg-hex');
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const STEP = 56;
  const ROW_H = (STEP * Math.sqrt(3)) / 2;
  const RADIUS = 170;
  const hoverSupported = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover)').matches;

  let w = 0;
  let h = 0;
  let dpr = 1;
  let dotColor = '#0d0e13';
  let ambientColor = 'rgba(13, 14, 19, 0.34)';
  let curX = 0;
  let curY = 0;
  let targetX = 0;
  let targetY = 0;
  let energy = 0;
  let targetEnergy = 0;
  let rafId = 0;

  const readColors = () => {
    const cs = getComputedStyle(document.documentElement);
    dotColor = cs.getPropertyValue('--hex-dot').trim() || dotColor;
    ambientColor = cs.getPropertyValue('--hex-ambient').trim() || ambientColor;
  };

  const size = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const displace = (bx, by) => {
    if (reduceMotion || energy <= 0.004) return { x: bx, y: by };
    const dx = bx - curX;
    const dy = by - curY;
    const dist = Math.hypot(dx, dy);
    if (dist >= RADIUS || dist < 1e-4) return { x: bx, y: by };
    const f = 1 - dist / RADIUS;
    const push = f * f * 3.2 * energy;
    return { x: bx + (dx / dist) * push, y: by + (dy / dist) * push };
  };

  const drawFrame = () => {
    ctx.clearRect(0, 0, w, h);
    const rows = Math.ceil(h / ROW_H) + 2;
    const cols = Math.ceil(w / STEP) + 2;
    const pts = Array.from({ length: rows }, (_, r) => {
      const shift = (r & 1) * (STEP * 0.5);
      const by = r * ROW_H;
      return Array.from({ length: cols }, (_, c) => displace(c * STEP + shift, by));
    });

    ctx.strokeStyle = ambientColor;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = pts[r][c];
        if (c + 1 < cols) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(pts[r][c + 1].x, pts[r][c + 1].y);
        }
        if (r + 1 < rows) {
          const cR = c + (r & 1);
          const cL = cR - 1;
          if (cR < cols) {
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(pts[r + 1][cR].x, pts[r + 1][cR].y);
          }
          if (cL >= 0) {
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(pts[r + 1][cL].x, pts[r + 1][cL].y);
          }
        }
      }
    }
    ctx.stroke();

    ctx.fillStyle = dotColor;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = pts[r][c];
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  const tick = () => {
    if (document.hidden) {
      rafId = 0;
      return;
    }
    curX += (targetX - curX) * 0.18;
    curY += (targetY - curY) * 0.18;
    energy += (targetEnergy - energy) * 0.12;
    drawFrame();
    const moved = Math.hypot(targetX - curX, targetY - curY);
    const eDiff = Math.abs(targetEnergy - energy);
    if (moved < 0.25 && eDiff < 0.008) {
      curX = targetX;
      curY = targetY;
      energy = targetEnergy;
      drawFrame();
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  const kick = () => {
    if (reduceMotion || !hoverSupported || document.hidden) return;
    if (!rafId) rafId = requestAnimationFrame(tick);
  };

  readColors();
  size();
  drawFrame();

  if (hoverSupported && !reduceMotion) {
    window.addEventListener('pointermove', (e) => {
      if (energy <= 0.01) {
        curX = e.clientX;
        curY = e.clientY;
      }
      targetX = e.clientX;
      targetY = e.clientY;
      targetEnergy = 1;
      kick();
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      targetEnergy = 0;
      kick();
    });
  }
  window.addEventListener('resize', () => {
    size();
    drawFrame();
  }, { passive: true });

  return {
    refreshTheme() {
      readColors();
      drawFrame();
    },
  };
}

function initChartHint() {
  const hint = $('chart-hint');
  if (!hint) return;
  let idleTimer = null;
  let lastMoveTs = 0;

  const markActive = () => {
    hint.classList.remove('is-idle');
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!document.hidden) hint.classList.add('is-idle');
    }, 3000);
  };

  markActive();
  window.addEventListener('pointermove', () => {
    const now = performance.now();
    if (!hint.classList.contains('is-idle') && now - lastMoveTs < 120) return;
    lastMoveTs = now;
    markActive();
  }, { passive: true });
  for (const evName of ['pointerdown', 'wheel', 'keydown', 'touchstart', 'scroll']) {
    window.addEventListener(evName, markActive, { passive: true });
  }
}

function initLabChrome() {
  hexApi = initHexBackground();
  initChartHint();
  syncThemeButtons();
  syncDomViewButtons();
  syncPaneControls();
  syncTapeControl();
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
  setWsStatus(false, 'BOOT FAILED');
});
