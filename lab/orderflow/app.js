import init, { FerroChart } from './wasm/ferrochart_wasm.js';
import { computeLevels } from './levels.js?v=9';
import {
  INTERVAL_MS,
  SYM_CFG,
  buildBootstrapData,
  buildDomData,
  pollBinanceFuturesLive,
  pollBinanceOiOnly,
  refreshLevelInputs,
} from './data.js?v=9';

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

function getStoredTheme() {
  try {
    const saved = localStorage.getItem('of_theme_v1');
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

let curTheme = getStoredTheme();
document.documentElement.dataset.theme = curTheme;

function getStoredPanes() {
  const defaults = { delta: true, cvd: true, oi: true, legend: true };
  try {
    const raw = localStorage.getItem('of_panes_v1');
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      delta: parsed.delta !== false,
      cvd: parsed.cvd !== false,
      oi: parsed.oi !== false,
      legend: parsed.legend !== false,
    };
  } catch {
    return defaults;
  }
}

const paneState = getStoredPanes();
function getPaneKey() {
  return `${paneState.delta ? 1 : 0}${paneState.cvd ? 1 : 0}${paneState.oi ? 1 : 0}`;
}

let wasmReady = false;
let wasmInitPromise = null;
let chart = null;
let chartInterval = '';
let chartTheme = '';
let chartPaneKey = '';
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
let bnFutWs = null;
let domTimer = null;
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
let lastMetricIntroKey = '';
let lastLevelsIntroKey = '';
let statusSwapTimer = null;
let lastStatusLabel = '';
let srPulseTimer = null;
let tabHibernated = false;

function getStoredTapeLive() {
  try {
    return localStorage.getItem('of_tape_live_v1') === '1';
  } catch {
    return false;
  }
}
let tapeLive = getStoredTapeLive();

let lastBootstrapData = null;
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
let bnFutWsOpen = false;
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
    txt.classList.remove('is-swapping');
  }, 180);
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

function prepareMetricCountUp(key, target, render, { delay = 0, duration = 1450, el = null } = {}) {
  const prev = metricAnims.get(key);
  if (prev?.rafId) cancelAnimationFrame(prev.rafId);
  metricAnims.delete(key);
  if (reduceMotion || !Number.isFinite(target) || Math.abs(target) < 1e-9) {
    el?.classList.remove('is-counting');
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
            metricAnims.delete(key);
          }
        };
        entry.rafId = requestAnimationFrame(step);
      }
    });
  });
}

function updateMetricValue(key, value, render) {
  const entry = metricAnims.get(key);
  if (entry) {
    entry.target = value;
    entry.render = render;
  } else {
    render(value);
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
  const dec = (liveFutLast > 0 && liveFutLast < 200) ? 3 : 2;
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
  el.title = period === '1h' ? 'Hyperliquid 1H Funding Rate' : 'Binance 8H Funding Rate';
}

function renderOiSpec(oiK) {
  const el = $('m-oi');
  if (el && Number.isFinite(oiK)) el.textContent = `${Number(oiK).toFixed(1)}k`;
}

let chartEnterTimer = null;

function setChartLoading(on, label = '') {
  const vp = document.querySelector('.chart-viewport');
  const loader = $('chart-loader');
  if (vp) vp.classList.toggle('is-loading', Boolean(on));
  if (loader) {
    if (on && label) loader.textContent = label;
    loader.classList.toggle('is-visible', Boolean(on));
  }
}

function triggerChartEnter() {
  const vp = document.querySelector('.chart-viewport');
  if (!vp || reduceMotion) return;
  if (chartEnterTimer) {
    clearTimeout(chartEnterTimer);
    chartEnterTimer = null;
  }
  vp.classList.remove('is-entering');
  void vp.offsetWidth;
  vp.classList.add('is-entering');
  chartEnterTimer = setTimeout(() => {
    chartEnterTimer = null;
    vp.classList.remove('is-entering');
  }, 500);
}

function updateBasisHeader() {
  if (liveFutLast > 0) updateMetricValue('fut', liveFutLast, renderFutSpec);
  if (liveSpotLast > 0) updateMetricValue('spot', liveSpotLast, renderSpotSpec);
  if (liveFutLast > 0 && liveSpotLast > 0) {
    const diff = liveFutLast - liveSpotLast;
    updateMetricValue('basis', diff, renderBasisSpec);
  }
}

function updatePaneLegend(bnActive) {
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
    el.className = '';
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
  if (animate) prepareMetricCountUp('regime', dist, render, { delay: 325, el });
  else updateMetricValue('regime', dist, render);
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
  return `${curTheme}::${resSig}::${supSig}::${lvnSig}::${taSig}`;
}

function renderLevels(levels) {
  updateRegimeHeader(levels);
  renderLevelsMatrix(levels);
  if (!chart || !candlesSeries || !showSR || !levels) {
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
      srLines.push(candlesSeries.createPriceLine({ ...opts, axisLabelVisible: true }));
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
  hlWsOpen = false;
  spotWsOpen = false;
  bnFutWsOpen = false;
  futLiveOk = false;
}

function closeSocketsAndTimers() {
  closeWebSocketsOnly();
  if (domTimer) { clearInterval(domTimer); domTimer = null; }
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
  $('dom-sub').textContent = data.spotDegraded
    ? `${srcName} DOM${snapInfo}`
    : `Spot / ${srcName}${snapInfo}`;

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
    if (r.wallState === 'SOLID') badgeHtml = '<span class="wall-badge wall-solid">SOLID</span>';
    else if (r.wallState === 'FLASH') badgeHtml = '<span class="wall-badge wall-flash">FLASH</span>';
    else if (r.wallState === 'NEW') badgeHtml = '<span class="wall-badge wall-new">NEW</span>';
    const persTip = `Bid persistence ${(Number(r.bidPersist || 0) * 100).toFixed(0)}% / Ask persistence ${(Number(r.askPersist || 0) * 100).toFixed(0)}% (${data.snapshotCount || 0} local snapshots; SOLID/FLASH activates at 3)`;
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
  if (typeof document !== 'undefined' && document.hidden) return;
  const sym = curSymbol;
  const mode = curMode;
  try {
    lastDomFetchTs = Date.now();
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
  const listEl = $('tape-list');
  if (btn) {
    btn.classList.toggle('is-on', tapeLive);
    btn.setAttribute('aria-pressed', String(tapeLive));
    btn.textContent = tapeLive ? 'Live ●' : 'Live';
  }
  if (!tapeLive) {
    if (countEl) countEl.textContent = 'Eco';
    if (listEl && !tapeRows.length) {
      listEl.innerHTML = '<div class="tape-empty">Eco mode pauses tick-by-tick trade streaming (~1.3 MB/min saved). Click Live to stream large prints.</div>';
    }
  } else {
    if (countEl) countEl.textContent = largePrintCount > 0 ? `${largePrintCount} prints` : 'Streaming...';
    if (listEl && !tapeRows.length) listEl.innerHTML = '';
  }
}

function pushTape(venue, isSell, price, qty, tsMs = Date.now()) {
  if (!tapeLive) return;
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
  $('tape-count').textContent = `${largePrintCount} prints`;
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
  updateMetricValue('oi', oiK, renderOiSpec);
  if (lastFutBarTime > 0) {
    upsertScalarBuffer(lastBootstrapData?.oi, lastFutBarTime, oiK);
    if (oiSeries) oiSeries.update({ time: lastFutBarTime, value: oiK });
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
        const curBar = { time: cur.time, open: cur.open, high: cur.high, low: cur.low, close: cur.close, volume: cur.volume };
        candlesSeries?.update(curBar);
        upsertCandleBuffer(lastBootstrapData?.candles, curBar);
        if (lastCandleTimes.length && cur.time > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(cur.time);
        }
        liveFutLast = cur.close;
        updateBasisHeader();
        maybeRefreshLevelsOnTick();
      }

      // Align Delta/CVD strictly with rendered candle timestamps <= lastFutBarTime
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
      updateMetricValue('fund', d.fundingPct, (v) => renderFundSpec(v, '8h'));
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
  const streams = [`${symLower}@kline_${myIv}`, `${symLower}@markPrice`];
  if (tapeLive) streams.push(`${symLower}@aggTrade`);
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

      if (stream.includes('@kline_')) {
        const k = d.k;
        if (!k || k.i !== myIv) return;
        const t = Number(k.t);
        if (!Number.isFinite(t) || (ivMs && t % ivMs !== 0)) return;

        const qv = parseFloat(k.q);
        const tqb = parseFloat(k.Q);
        const perpDeltaM = (2 * tqb - qv) / 1e6;
        const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;

        if (!hlWsOpen && t >= lastFutBarTime) {
          lastFutBarTime = t;
          const bnBar = {
            time: t,
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
          };
          candlesSeries?.update(bnBar);
          upsertCandleBuffer(lastBootstrapData?.candles, bnBar);
          if (lastCandleTimes.length && t > lastCandleTimes[lastCandleTimes.length - 1]) {
            lastCandleTimes.push(t);
          }
          liveFutLast = bnBar.close;
          updateBasisHeader();
          maybeRefreshLevelsOnTick();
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
          updateMetricValue('fund', fr * 100, (v) => renderFundSpec(v, '8h'));
        }
      } else if (stream.endsWith('@aggTrade')) {
        const aid = Number(d.a || 0);
        if (aid > 0 && aid <= lastFutAggId) return;
        if (aid > lastFutAggId) lastFutAggId = aid;
        pushTape('PERP', Boolean(d.m), parseFloat(d.p), parseFloat(d.q), Number(d.T || Date.now()));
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
      const subs = [{ type: 'candle', coin, interval: myIv }];
      if (tapeLive) subs.push({ type: 'trades', coin });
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

        const hlBar = { time: t, open: o, high: h, low: l, close: c, volume: v };
        candlesSeries?.update(hlBar);
        upsertCandleBuffer(lastBootstrapData?.candles, hlBar);
        if (lastCandleTimes.length && t > lastCandleTimes[lastCandleTimes.length - 1]) {
          lastCandleTimes.push(t);
        }
        liveFutLast = c;
        updateBasisHeader();
        maybeRefreshLevelsOnTick();

        if (!curBnFutActive) {
          const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
          const rng = Math.max(h - l, c * 1e-6);
          const proxyDelta = (v * c * ((c - o) / rng)) / 1e6;
          const barDelta = hlLiveTradeDeltaM !== 0 ? hlLiveTradeDeltaM : proxyDelta;
          lastFutBarDelta = barDelta;
          const curPerpCvd = basePerpCvd + barDelta;
          deltaSeries?.update({ time: t, value: barDelta, color: barDelta >= 0 ? pal.deltaUp : pal.deltaDown });
          perpCvdSeries?.update({ time: t, value: curPerpCvd });
          upsertScalarBuffer(lastBootstrapData?.perpDelta, t, barDelta);
          upsertScalarBuffer(lastBootstrapData?.perpCvd, t, curPerpCvd);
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
        updateOiValue(oiK);
        if (Number.isFinite(fund1h)) {
          updateMetricValue('fund', fund1h, (v) => renderFundSpec(v, '1h'));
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
  const myWsSeq = wsSeq;
  const mySym = curSymbol;
  const myIv = curInterval;
  const ivMs = INTERVAL_MS[myIv] || 0;
  const symLower = mySym.toLowerCase();
  const sStreams = tapeLive ? `${symLower}@kline_${myIv}/${symLower}@aggTrade` : `${symLower}@kline_${myIv}`;
  const sUrl = `wss://stream.binance.com:9443/stream?streams=${sStreams}`;

  const openSpot = () => {
    if (mySeq !== sessionSeq || myWsSeq !== wsSeq || tabHibernated) return;
    const sock = new WebSocket(sUrl);
    spotWs = sock;
    sock.onopen = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) {
        detachAndCloseWs(sock);
        return;
      }
      spotWsOpen = true;
      syncLiveBadge();
    };
    sock.onmessage = (ev) => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq || curSymbol !== mySym || curInterval !== myIv) return;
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
        if (t <= Math.max(lastFutBarTime, lastSpotBarTime)) {
          upsertScalarBuffer(lastBootstrapData?.spotCvd, t, curSpotCvd);
          if (spotCvdSeries) spotCvdSeries.update({ time: t, value: curSpotCvd });
          $('l-scvd').textContent = `${curSpotCvd >= 0 ? '+' : ''}${curSpotCvd.toFixed(1)}M`;
        }
      } else if (stream.endsWith('@aggTrade')) {
        pushTape('SPOT', Boolean(d.m), parseFloat(d.p), parseFloat(d.q), Number(d.T || Date.now()));
      }
    };
    sock.onclose = () => {
      if (mySeq !== sessionSeq || myWsSeq !== wsSeq) return;
      spotWsOpen = false;
      syncLiveBadge();
      if (!tabHibernated) setTimeout(() => openSpot(), 3500);
    };
    sock.onerror = () => {
      try { sock.close(); } catch {}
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
  const paneKey = getPaneKey();
  if (chart && chartInterval === interval && chartTheme === curTheme && chartPaneKey === paneKey) return chart;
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
    lastSrLineSig = '';
  }
  const pal = CHART_PALETTES[curTheme] || CHART_PALETTES.light;
  const canvas = $('chart-canvas');
  chart = await FerroChart.create(canvas, {
    theme: curTheme,
    attributionLogo: false,
    maxBarSpacing: 100,
  });
  chartInterval = interval;
  chartTheme = curTheme;
  chartPaneKey = paneKey;

  const themeTag = $('chart-theme-tag');
  if (themeTag) {
    themeTag.textContent = `( FerroChart 0.4.0 · ${curTheme === 'dark' ? 'Dark' : 'Light'} · WebAssembly )`;
  }

  srLayerId = chart.addLayer({ pane: 0, position: 'belowSeries', build: buildSrLayerCommands });
  candlesSeries = chart.addSeries('candlestick', {
    color: pal.candleUp,
    downColor: pal.candleDown,
  });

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
  if (!chart || !candlesSeries) return;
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
  const p = buildBootstrapData(symbol, interval, mode, { includeTrades: tapeLive })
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

function renderChartBuffers(data, restoreRange = null) {
  if (!chart || !data) return;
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

  syncOverlayIndicator(curInterval);
  renderLevels(lastLevels);

  if (restoreRange && Number.isFinite(restoreRange.from) && Number.isFinite(restoreRange.to)) {
    chart.setVisibleLogicalRange(restoreRange.from, restoreRange.to);
  } else {
    const dr = chart.dataRange();
    if (dr && Number.isFinite(dr.from) && Number.isFinite(dr.to)) {
      const visCount = Math.min(dr.to - dr.from + 1, lastInitialVisibleCount);
      chart.setVisibleLogicalRange(dr.to - visCount - 1, dr.to + 12);
    } else {
      chart.scrollToRealtime();
    }
  }
  setChartLoading(false);
  triggerChartEnter();
  scheduleChartHint();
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

  const metricKey = `${curSymbol}:${curMode}:${mySeq}`;
  const doIntro = metricKey !== lastMetricIntroKey;
  lastMetricIntroKey = metricKey;
  document.body.classList.add('is-entered');

  const fPct = Number(data.meta.fundingPct || 0);
  const fPer = data.meta.fundingPeriod || '8h';
  const oiVal = Number(data.meta.oiK || 0);

  if (doIntro) {
    if (liveFutLast > 0) prepareMetricCountUp('fut', liveFutLast, renderFutSpec, { delay: 0, el: $('m-fut') });
    if (liveSpotLast > 0) prepareMetricCountUp('spot', liveSpotLast, renderSpotSpec, { delay: 65, el: $('m-spot') });
    if (liveFutLast > 0 && liveSpotLast > 0) {
      prepareMetricCountUp('basis', liveFutLast - liveSpotLast, renderBasisSpec, { delay: 130, el: $('m-basis') });
    }
    prepareMetricCountUp('fund', fPct, (v) => renderFundSpec(v, fPer), { delay: 195, el: $('m-fund') });
    prepareMetricCountUp('oi', oiVal, renderOiSpec, { delay: 260, el: $('m-oi') });
    if (lastLevels) updateRegimeHeader(lastLevels, true);
  } else {
    updateBasisHeader();
    updateMetricValue('fund', fPct, (v) => renderFundSpec(v, fPer));
    updateMetricValue('oi', oiVal, renderOiSpec);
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

  tapeRows = [];
  largePrintCount = 0;
  lastFutAggId = 0;
  lastHlTid = 0;
  $('tape-list').innerHTML = '';
  syncTapeControl();
  if (tapeLive && Array.isArray(data.recentTrades) && data.recentTrades.length > 0) {
    for (const tr of data.recentTrades) {
      if (tr.venue === 'HL' && tr.id > lastHlTid) lastHlTid = tr.id;
      if (tr.venue === 'PERP' && tr.id > lastFutAggId) lastFutAggId = tr.id;
      pushTape(tr.venue || 'HL', Boolean(tr.isSell), tr.price, tr.qty, tr.ts);
    }
  }

  $('r-top-pos').textContent = data.ratios?.topPos ?? '--';
  $('r-top-acc').textContent = data.ratios?.topAcc ?? '--';
  $('r-glob-acc').textContent = data.ratios?.globAcc ?? '--';

  renderChartBuffers(lastBootstrapData);

  if (data.dom) {
    lastDomFetchTs = Date.now();
    renderDOM(data.dom);
  } else {
    refreshDOM(mySeq);
  }

  if (doIntro) startPreparedMetricCountUps();
}

async function bootSession() {
  const tClick = performance.now();
  sessionSeq += 1;
  const mySeq = sessionSeq;
  closeSocketsAndTimers();

  const threshK = ((SYM_CFG[curSymbol]?.tapeMin || 50_000) / 1000).toFixed(0);
  $('tape-title').textContent = `( Tape ≥ $${threshK}k )`;
  syncTapeControl();

  const key = `${curSymbol}:${curInterval}:${curMode}`;
  const hit = clientCache.get(key);

  if (hit) {
    await ensureChart(curInterval);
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

  setChartLoading(true, `Loading ${curSymbol} · ${curInterval}`);
  setWsStatus(false, 'LOADING...');
  let data = null;
  try {
    [, data] = await Promise.all([ensureWasm(), fetchBootstrapCached(curSymbol, curInterval, curMode)]);
  } catch (e) {
    if (mySeq !== sessionSeq) return;
    setChartLoading(false);
    setWsStatus(false, `RETRY (${e.message || 'err'})`);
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

function reconnectLiveSockets(mySeq) {
  if (mySeq !== sessionSeq || tabHibernated) return;
  closeWebSocketsOnly();
  connectHlStream(mySeq);
  connectSpotStream(mySeq);
  if (curMode === 'hybrid' && curBnFutActive) {
    connectBnFutStream(mySeq);
  }
}

function startLiveStreams(mySeq) {
  reconnectLiveSockets(mySeq);
  if (curMode === 'hybrid' && curBnFutActive) {
    liveTimer = setInterval(() => pollLiveBinance(mySeq), 30_000);
  }
  domTimer = setInterval(() => refreshDOM(mySeq), 30_000);
  levelsTimer = setInterval(() => {
    if (typeof document === 'undefined' || !document.hidden) refreshLevelsLocal();
  }, 30_000);
  levelInputsTimer = setInterval(() => refreshLevelInputsLive(mySeq), 900_000);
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
  try {
    localStorage.setItem('of_tape_live_v1', tapeLive ? '1' : '0');
  } catch {}
  tapeRows = [];
  largePrintCount = 0;
  syncTapeControl();
  if (!tabHibernated && lastBootstrapData) {
    reconnectLiveSockets(sessionSeq);
  }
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

function syncPaneControls() {
  document.querySelectorAll('#pane-group .btn[data-pane]').forEach((b) => {
    const on = Boolean(paneState[b.dataset.pane]);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $('pane-legend')?.classList.toggle('is-hidden', !paneState.legend);
  $('leg-item-delta')?.classList.toggle('is-hidden', !paneState.delta);
  $('leg-item-cvd')?.classList.toggle('is-hidden', !paneState.cvd);
  $('leg-item-oi')?.classList.toggle('is-hidden', !paneState.oi);
}

async function rebuildChartPreservingView() {
  rebuildSeq += 1;
  const mySeq = rebuildSeq;
  if (!wasmReady || !lastBootstrapData) return;

  let vr = null;
  try {
    vr = chart ? chart.visibleLogicalRange() : null;
  } catch {}
  await ensureChart(curInterval);
  if (mySeq !== rebuildSeq) return;

  renderChartBuffers(lastBootstrapData, vr);
  const activeTool = document.querySelector('#draw-group .btn.active[data-tool]')?.dataset.tool;
  if (activeTool && activeTool !== 'cursor') {
    try { chart.drawings.startTool(activeTool); } catch {}
  }
}

async function switchTheme(nextTheme) {
  if (nextTheme !== 'light' && nextTheme !== 'dark') return;
  curTheme = nextTheme;
  try {
    localStorage.setItem('of_theme_v1', curTheme);
  } catch {}
  syncThemeButtons();
  refreshHexTheme();
  await rebuildChartPreservingView();
}

async function togglePane(paneKey) {
  if (!(paneKey in paneState)) return;
  paneState[paneKey] = !paneState[paneKey];
  try {
    localStorage.setItem('of_panes_v1', JSON.stringify(paneState));
  } catch {}
  syncPaneControls();
  if (paneKey === 'legend') return;
  await rebuildChartPreservingView();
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
  const RADIUS = 240;
  const hoverSupported = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover)').matches;

  let w = 0;
  let h = 0;
  let dpr = 1;
  let dotColor = 'rgba(13, 14, 19, 0.24)';
  let ambientColor = 'rgba(13, 14, 19, 0.045)';
  let lineColor = 'rgba(27, 44, 242, 0.44)';
  let glowColor = 'rgba(27, 44, 242, 0.065)';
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
    lineColor = cs.getPropertyValue('--hex-line').trim() || lineColor;
    glowColor = cs.getPropertyValue('--hex-glow').trim() || glowColor;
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
    if (reduceMotion || energy <= 0.004) return { x: bx, y: by, f: 0 };
    const dx = bx - curX;
    const dy = by - curY;
    const dist = Math.hypot(dx, dy);
    if (dist >= RADIUS || dist < 1e-4) return { x: bx, y: by, f: 0 };
    const f = 1 - dist / RADIUS;
    const push = f * f * 13 * energy;
    return { x: bx + (dx / dist) * push, y: by + (dy / dist) * push, f };
  };

  const drawFrame = () => {
    ctx.clearRect(0, 0, w, h);
    const rows = Math.ceil(h / ROW_H) + 2;
    const cols = Math.ceil(w / STEP) + 2;

    if (!reduceMotion && hoverSupported && energy > 0.004) {
      const grad = ctx.createRadialGradient(curX, curY, 0, curX, curY, RADIUS);
      grad.addColorStop(0, glowColor);
      grad.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = energy;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(curX, curY, RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.strokeStyle = ambientColor;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let r = 0; r < rows; r++) {
      const shift = (r & 1) * (STEP * 0.5);
      const y0 = r * ROW_H;
      const nShift = ((r + 1) & 1) * (STEP * 0.5);
      const y1 = (r + 1) * ROW_H;
      for (let c = 0; c < cols; c++) {
        const x0 = c * STEP + shift;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + STEP, y0);
        if (r + 1 < rows) {
          const cR = c + (r & 1);
          const xR = cR * STEP + nShift;
          const xL = (cR - 1) * STEP + nShift;
          ctx.moveTo(x0, y0);
          ctx.lineTo(xR, y1);
          ctx.moveTo(x0, y0);
          ctx.lineTo(xL, y1);
        }
      }
    }
    ctx.stroke();

    if (!reduceMotion && hoverSupported && energy > 0.004) {
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.15;
      const r0 = Math.max(0, Math.floor((curY - RADIUS) / ROW_H) - 1);
      const r1 = Math.min(rows - 1, Math.ceil((curY + RADIUS) / ROW_H) + 1);
      const c0 = Math.max(0, Math.floor((curX - RADIUS) / STEP) - 1);
      const c1 = Math.min(cols - 1, Math.ceil((curX + RADIUS) / STEP) + 1);

      for (let r = r0; r <= r1; r++) {
        const shift = (r & 1) * (STEP * 0.5);
        for (let c = c0; c <= c1; c++) {
          const p = displace(c * STEP + shift, r * ROW_H);
          if (p.f <= 0) continue;
          const nbrs = [
            [r, c + 1],
            [r + 1, c + (r & 1)],
            [r + 1, c + (r & 1) - 1],
          ];
          for (const [nr, nc] of nbrs) {
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
            const nShift = (nr & 1) * (STEP * 0.5);
            const q = displace(nc * STEP + nShift, nr * ROW_H);
            const edgeAlpha = Math.max(p.f, q.f) * energy;
            if (edgeAlpha <= 0.02) continue;
            ctx.globalAlpha = Math.min(1, edgeAlpha);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = dotColor;
    for (let r = 0; r < rows; r++) {
      const shift = (r & 1) * (STEP * 0.5);
      const by = r * ROW_H;
      for (let c = 0; c < cols; c++) {
        const p = displace(c * STEP + shift, by);
        const rad = 1.5 + p.f * 1.2 * energy;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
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

let chartHintShownOnce = false;
let chartHintHideTimer = null;
let chartHintShowTimer = null;
let chartHintVisibleAt = 0;

function dismissChartHint() {
  const hint = $('chart-hint');
  if (chartHintHideTimer) { clearTimeout(chartHintHideTimer); chartHintHideTimer = null; }
  if (chartHintShowTimer) { clearTimeout(chartHintShowTimer); chartHintShowTimer = null; }
  if (!hint || hint.classList.contains('is-dismissed')) return;
  hint.classList.remove('is-visible');
  hint.classList.add('is-dismissed');
}

function scheduleChartHint() {
  if (chartHintShownOnce) return;
  chartHintShownOnce = true;
  const hint = $('chart-hint');
  if (!hint) return;
  chartHintShowTimer = setTimeout(() => {
    chartHintShowTimer = null;
    if (hint.classList.contains('is-dismissed')) return;
    hint.classList.add('is-visible');
    chartHintVisibleAt = performance.now();
    chartHintHideTimer = setTimeout(dismissChartHint, 5500);
  }, 480);
}

function initChartHint() {
  const vp = document.querySelector('.chart-viewport');
  if (!vp) return;
  vp.addEventListener('pointerdown', dismissChartHint, { passive: true, once: true });
  vp.addEventListener('wheel', dismissChartHint, { passive: true, once: true });
  vp.addEventListener('pointermove', () => {
    if (chartHintVisibleAt > 0 && performance.now() - chartHintVisibleAt >= 900) {
      dismissChartHint();
    }
  }, { passive: true });
}

function initLabChrome() {
  hexApi = initHexBackground();
  initChartHint();
  syncThemeButtons();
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
