// Hybrid Dual-Source (Hyperliquid + Binance Futures/Vision) data engine & DOM persistence.
// Pure ES module safe for both browser execution and Node.js testing.

import { computeLevels, roundPx } from './levels.js?v=12';

export const INTERVAL_MS = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export const SYM_CFG = {
  ETHUSDT: { hl: 'ETH', bn: 'ETHUSDT', tapeMin: 50_000 },
  BTCUSDT: { hl: 'BTC', bn: 'BTCUSDT', tapeMin: 50_000 },
  SOLUSDT: { hl: 'SOL', bn: 'SOLUSDT', tapeMin: 25_000 },
  HYPEUSDT: { hl: 'HYPE', bn: 'HYPEUSDT', tapeMin: 20_000 },
};

const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';
const BN_FUT_BASES = ['https://fapi.binance.com'];
const BN_SPOT_BASES = ['https://data-api.binance.vision', 'https://api.binance.com'];

let bnFutBlocked = false;

const _hlDailyCache = new Map(); // coin -> { ts, bars }
const _hlCtxCache = new Map();   // 'all' -> { ts, byCoin }
const _bn1hCache = new Map();    // key -> { ts, bars }
const _domCache = new Map();     // `${sym}:${mode}` -> { ts, data }
const _deepDomCache = new Map(); // `${sym}:${mode}` -> { checkedAt, futOb, spotOb, futTs, spotTs, spotOk }
const _fpTradesCache = new Map(); // `${sym}:${mode}` -> { ts, trades }
const _tpoCache = new Map();      // `${sym}:${sessions}` -> { ts, bars }

export function isBnFutBlocked() {
  return bnFutBlocked;
}

export function resetBnFutBlockedForTest(val = false) {
  bnFutBlocked = val;
}

function roundSig(val, dec) {
  return Number(Number(val).toFixed(dec));
}

function getStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readCompactCache(key, ttlMs) {
  const st = getStorage();
  if (!st) return null;
  try {
    const raw = st.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.rows) || !parsed.rows.length) return null;
    if (Date.now() - Number(parsed.ts || 0) > ttlMs) return null;
    return parsed.rows;
  } catch {
    return null;
  }
}

function writeCompactCache(key, rows) {
  const st = getStorage();
  if (!st || !Array.isArray(rows) || !rows.length) return;
  try {
    st.setItem(key, JSON.stringify({ ts: Date.now(), rows }));
  } catch {
    // ignore storage quota errors
  }
}

export function parseHlCandles(raw) {
  if (!Array.isArray(raw)) return [];
  const byTs = new Map();
  for (const r of raw) {
    const time = Number(r.t);
    const open = Number(r.o);
    const high = Number(r.h);
    const low = Number(r.l);
    const close = Number(r.c);
    const volume = Number(r.v);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) continue;
    byTs.set(time, {
      time,
      open,
      high,
      low,
      close,
      volume,
      quoteVolume: volume * close,
    });
  }
  return [...byTs.values()].sort((a, b) => a.time - b.time);
}

export function parseBnKlines(raw) {
  if (!Array.isArray(raw)) return [];
  const byTs = new Map();
  for (const r of raw) {
    if (!Array.isArray(r) || r.length < 11) continue;
    const time = Number(r[0]);
    const open = Number(r[1]);
    const high = Number(r[2]);
    const low = Number(r[3]);
    const close = Number(r[4]);
    const volume = Number(r[5]);
    const quoteVolume = Number(r[7]);
    const takerBuyQuote = Number(r[10]);
    if (![time, open, high, low, close, volume, quoteVolume, takerBuyQuote].every(Number.isFinite)) {
      continue;
    }
    byTs.set(time, {
      time,
      open,
      high,
      low,
      close,
      volume,
      quoteVolume,
      takerBuyQuote,
      deltaM: roundSig((2 * takerBuyQuote - quoteVolume) / 1e6, 4),
    });
  }
  return [...byTs.values()].sort((a, b) => a.time - b.time);
}

export function nearestOiValue(oiSorted, targetTs, oiTol, fallback) {
  if (!oiSorted || !oiSorted.length) return fallback;
  let lo = 0;
  let hi = oiSorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (oiSorted[mid][0] < targetTs) lo = mid + 1;
    else hi = mid;
  }
  let bestTs = -1;
  let bestVal = fallback;
  let bestDiff = oiTol + 1;
  for (const idx of [lo - 1, lo]) {
    if (idx >= 0 && idx < oiSorted.length) {
      const [ts, val] = oiSorted[idx];
      const diff = Math.abs(ts - targetTs);
      if (diff < bestDiff || (diff === bestDiff && (bestTs < 0 || ts < bestTs))) {
        bestDiff = diff;
        bestTs = ts;
        bestVal = val;
      }
    }
  }
  return bestDiff <= oiTol ? bestVal : fallback;
}

export function mergeDualTierBook(nearOb, deepOb) {
  const near = nearOb || { bids: [], asks: [] };
  const deep = deepOb || { bids: [], asks: [] };
  const nearBids = Array.isArray(near.bids) ? [...near.bids] : [];
  const nearAsks = Array.isArray(near.asks) ? [...near.asks] : [];
  const deepBids = Array.isArray(deep.bids) ? deep.bids : [];
  const deepAsks = Array.isArray(deep.asks) ? deep.asks : [];

  let mergedBids;
  if (nearBids.length) {
    let minNearBid = Infinity;
    for (const lvl of nearBids) {
      const p = Number(lvl[0]);
      if (p < minNearBid) minNearBid = p;
    }
    const tailBids = deepBids.filter((lvl) => Number(lvl[0]) < minNearBid - 1e-12);
    mergedBids = nearBids.concat(tailBids);
  } else {
    mergedBids = deepBids;
  }

  let mergedAsks;
  if (nearAsks.length) {
    let maxNearAsk = -Infinity;
    for (const lvl of nearAsks) {
      const p = Number(lvl[0]);
      if (p > maxNearAsk) maxNearAsk = p;
    }
    const tailAsks = deepAsks.filter((lvl) => Number(lvl[0]) > maxNearAsk + 1e-12);
    mergedAsks = nearAsks.concat(tailAsks);
  } else {
    mergedAsks = deepAsks;
  }

  return { bids: mergedBids, asks: mergedAsks };
}

export function mergeHlMultiTierBook(nearOb, midOb, farOb) {
  return mergeDualTierBook(mergeDualTierBook(nearOb, midOb), farOb);
}

export function computeWallPersistence(rows, snapshots, minHistory = 3) {
  if (!rows || !rows.length) return rows || [];
  const nonZeroWalls = [];
  for (const r of rows) {
    const mx = Math.max(Number(r.totBidM || 0), Number(r.totAskM || 0));
    if (mx > 0) nonZeroWalls.push(mx);
  }
  const meanWall = nonZeroWalls.length
    ? nonZeroWalls.reduce((a, b) => a + b, 0) / nonZeroWalls.length
    : 0;
  const wallCutoff = Math.max(0.05, meanWall * 0.35);
  const nSnap = Array.isArray(snapshots) ? snapshots.length : 0;

  for (const row of rows) {
    const lbl = String(row.label || '');
    const totB = Number(row.totBidM || 0);
    const totA = Number(row.totAskM || 0);
    let bHits = 0;
    let aHits = 0;

    if (nSnap > 0) {
      for (const snap of snapshots) {
        const prev = snap?.rowsByLabel?.[lbl];
        if (!prev) continue;
        if (totB >= 0.05 && Number(prev.totBidM || 0) >= Math.max(0.05, totB * 0.45)) {
          bHits += 1;
        }
        if (totA >= 0.05 && Number(prev.totAskM || 0) >= Math.max(0.05, totA * 0.45)) {
          aHits += 1;
        }
      }
    }

    const bidPersist = nSnap > 0 && totB >= 0.05 ? roundSig(bHits / nSnap, 2) : 0;
    const askPersist = nSnap > 0 && totA >= 0.05 ? roundSig(aHits / nSnap, 2) : 0;
    row.bidPersist = bidPersist;
    row.askPersist = askPersist;

    const domSz = Math.max(totB, totA);
    if (domSz < wallCutoff) {
      row.wallState = '';
      continue;
    }
    if (nSnap < minHistory) {
      row.wallState = 'NEW';
      continue;
    }

    const domPers = totB >= totA ? bidPersist : askPersist;
    if (domPers >= 0.7) row.wallState = 'SOLID';
    else if (domPers < 0.4) row.wallState = 'FLASH';
    else row.wallState = '';
  }

  return rows;
}

async function fetchJsonWithTimeout(url, init = {}, timeoutMs = 8000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  return { res, status: res.status };
}

export async function postHlInfo(payload, timeoutMs = 8000) {
  try {
    const { res } = await fetchJsonWithTimeout(
      HL_INFO_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      timeoutMs,
    );
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchHlCandles(coin, interval, count, force = false) {
  const isDailyFull = interval === '1d' && count >= 700;
  if (!force && isDailyFull) {
    const hit = _hlDailyCache.get(coin);
    if (hit && Date.now() - hit.ts < 900_000) {
      return hit.bars;
    }
    const stored = readCompactCache(`of_hl1d_v1:${coin}`, 1_800_000);
    if (stored) {
      const bars = stored.map(([time, open, high, low, close, volume]) => ({
        time,
        open,
        high,
        low,
        close,
        volume,
        quoteVolume: volume * close,
      }));
      _hlDailyCache.set(coin, { ts: Date.now(), bars });
      return bars;
    }
  }
  const stepMs = INTERVAL_MS[interval] || 300_000;
  const endTime = Date.now();
  const startTime = endTime - count * stepMs;
  const raw = await postHlInfo({
    type: 'candleSnapshot',
    req: { coin, interval, startTime, endTime },
  });
  const bars = parseHlCandles(raw);
  if (isDailyFull && bars.length >= 30) {
    _hlDailyCache.set(coin, { ts: Date.now(), bars });
    writeCompactCache(
      `of_hl1d_v1:${coin}`,
      bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]),
    );
  }
  return bars;
}

export async function fetchHlAssetCtx(coin) {
  const hit = _hlCtxCache.get('all');
  let byCoin = hit && Date.now() - hit.ts < 8000 ? hit.byCoin : null;
  if (!byCoin) {
    const raw = await postHlInfo({ type: 'metaAndAssetCtxs' });
    if (Array.isArray(raw) && raw.length >= 2 && Array.isArray(raw[0]?.universe)) {
      byCoin = new Map();
      const universe = raw[0].universe;
      const ctxs = raw[1];
      for (let i = 0; i < universe.length; i++) {
        const name = universe[i]?.name;
        const c = ctxs[i];
        if (name && c) {
          byCoin.set(name, {
            markPx: Number(c.markPx || c.midPx || 0),
            oraclePx: Number(c.oraclePx || 0),
            midPx: Number(c.midPx || c.markPx || 0),
            fundingHourlyPct: roundSig(Number(c.funding || 0) * 100, 4),
            oiK: roundSig(Number(c.openInterest || 0) / 1000, 3),
            premiumBps: roundSig(Number(c.premium || 0) * 10_000, 2),
          });
        }
      }
      _hlCtxCache.set('all', { ts: Date.now(), byCoin });
    }
  }
  return byCoin?.get(coin) || null;
}

export async function fetchHlL2Book(coin, nSigFigs = null) {
  const payload = { type: 'l2Book', coin };
  if (nSigFigs !== null && nSigFigs !== undefined) payload.nSigFigs = nSigFigs;
  const raw = await postHlInfo(payload);
  const levels = raw?.levels;
  if (!Array.isArray(levels) || levels.length < 2) return null;
  return {
    bids: (levels[0] || []).map((x) => [x.px, x.sz]),
    asks: (levels[1] || []).map((x) => [x.px, x.sz]),
  };
}

export async function fetchHlRecentTrades(coin) {
  const raw = await postHlInfo({ type: 'recentTrades', coin });
  if (!Array.isArray(raw)) return [];
  return raw
    .map((tr) => ({
      id: Number(tr.tid || 0),
      venue: 'HL',
      isSell: tr.side === 'A',
      price: Number(tr.px),
      qty: Number(tr.sz),
      ts: Number(tr.time || Date.now()),
    }))
    .filter((tr) => Number.isFinite(tr.price) && Number.isFinite(tr.qty) && tr.price > 0)
    .sort((a, b) => a.ts - b.ts);
}

export async function fetchBnFutJson(path, timeoutMs = 6000) {
  if (bnFutBlocked) return null;
  for (const base of BN_FUT_BASES) {
    try {
      const { res, status } = await fetchJsonWithTimeout(`${base}${path}`, {}, timeoutMs);
      if (status === 451 || status === 403) {
        bnFutBlocked = true;
        return null;
      }
      if (res.ok) return await res.json();
    } catch {
      // network error or CORS failure -> fallback cleanly
    }
  }
  return null;
}

export async function fetchBnSpotJson(path, timeoutMs = 6000) {
  for (const base of BN_SPOT_BASES) {
    try {
      const { res, status } = await fetchJsonWithTimeout(`${base}${path}`, {}, timeoutMs);
      if (status === 451 || status === 403 || !res.ok) continue;
      return await res.json();
    } catch {
      // try next mirror
    }
  }
  return null;
}

const DEEP_DOM_TTL_MS = 600_000;

async function getDeepBooks(symbol, useBnFut) {
  const key = `${symbol}:${useBnFut ? 'bn' : 'hl'}`;
  const now = Date.now();
  const cached = _deepDomCache.get(key);
  if (cached && now - cached.checkedAt < DEEP_DOM_TTL_MS) {
    return cached;
  }

  const coin = SYM_CFG[symbol]?.hl || symbol.replace(/USDT$/, '');
  const [futDeep, spotDeep] = await Promise.all([
    useBnFut
      ? fetchBnFutJson(`/fapi/v1/depth?symbol=${symbol}&limit=1000`)
      : Promise.all([fetchHlL2Book(coin, 4), fetchHlL2Book(coin, 3)]).then(([m, f]) =>
          mergeDualTierBook(m, f),
        ),
    fetchBnSpotJson(`/api/v3/depth?symbol=${symbol}&limit=5000`),
  ]);

  const futOk = Boolean(futDeep && Array.isArray(futDeep.bids) && futDeep.bids.length);
  const spotOk = Boolean(spotDeep && Array.isArray(spotDeep.bids) && spotDeep.bids.length);

  const entry = {
    futOb: futOk ? futDeep : cached?.futOb || { bids: [], asks: [] },
    spotOb: spotOk ? spotDeep : cached?.spotOb || { bids: [], asks: [] },
    futTs: futOk ? now : cached?.futTs || null,
    spotTs: spotOk ? now : cached?.spotTs || null,
    spotOk: spotOk || Boolean(cached?.spotOk),
    checkedAt: now,
  };
  _deepDomCache.set(key, entry);
  return entry;
}

export function readDomSnapshots(symbol) {
  const st = getStorage();
  if (!st) return [];
  try {
    const raw = st.getItem(`of_dom_snaps_v1:${symbol}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordDomSnapshot(symbol, rows) {
  const prev = readDomSnapshots(symbol);
  const now = Date.now();
  const lastTs = prev.length ? Number(prev[prev.length - 1].ts || 0) : 0;
  if (now - lastTs < 30_000) return prev;

  const rowsByLabel = {};
  for (const r of rows) {
    rowsByLabel[r.label] = { totBidM: r.totBidM, totAskM: r.totAskM };
  }
  const next = [...prev, { ts: now, rowsByLabel }].slice(-10);
  const st = getStorage();
  if (st) {
    try {
      st.setItem(`of_dom_snaps_v1:${symbol}`, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }
  return prev; // compare current rows against prior historical snapshots
}

function coverageInfo(ob, midPx, deepTs, nowMs, degraded) {
  const bids = ob.bids || [];
  const asks = ob.asks || [];
  let minBid = midPx;
  for (const lvl of bids) {
    const p = Number(lvl[0]);
    if (p < minBid) minBid = p;
  }
  let maxAsk = midPx;
  for (const lvl of asks) {
    const p = Number(lvl[0]);
    if (p > maxAsk) maxAsk = p;
  }
  const prec = midPx < 200 ? 3 : 2;
  return {
    minBid: roundSig(minBid, prec),
    maxAsk: roundSig(maxAsk, prec),
    downPct: bids.length ? roundSig(((midPx - minBid) / Math.max(midPx, 1e-9)) * 100, 2) : 0,
    upPct: asks.length ? roundSig(((maxAsk - midPx) / Math.max(midPx, 1e-9)) * 100, 2) : 0,
    deepBookAgeSec: deepTs ? roundSig(Math.max(0, (nowMs - deepTs) / 1000), 1) : null,
    degraded,
  };
}

export async function buildDomData(symbol, mode = 'hybrid', forceFresh = false) {
  const key = `${symbol}:${mode}`;
  const now = Date.now();
  const cached = _domCache.get(key);
  if (!forceFresh && cached && now - cached.ts < 25_000) {
    return cached.data;
  }

  const coin = SYM_CFG[symbol]?.hl || symbol.replace(/USDT$/, '');
  const wantBnFut = mode === 'hybrid' && !bnFutBlocked;
  const deepKey = `${symbol}:${wantBnFut ? 'bn' : 'hl'}`;
  const deepCached = _deepDomCache.get(deepKey);
  const needDeep = !deepCached || now - deepCached.checkedAt >= DEEP_DOM_TTL_MS;

  let futNearRaw;
  let spotNearRaw;
  let deep;

  if (needDeep) {
    if (wantBnFut) {
      deep = await getDeepBooks(symbol, true);
      futNearRaw = deep.futOb;
      spotNearRaw = deep.spotOb;
    } else {
      [futNearRaw, deep] = await Promise.all([fetchHlL2Book(coin, null), getDeepBooks(symbol, false)]);
      spotNearRaw = deep.spotOb;
    }
  } else {
    deep = deepCached;
    [futNearRaw, spotNearRaw] = await Promise.all([
      wantBnFut ? fetchBnFutJson(`/fapi/v1/depth?symbol=${symbol}&limit=500`) : fetchHlL2Book(coin, null),
      fetchBnSpotJson(`/api/v3/depth?symbol=${symbol}&limit=500`),
    ]);
  }

  let perpSource = wantBnFut ? 'BN' : 'HL';
  let futNear = futNearRaw;
  let deepForPerp = deep;

  if (wantBnFut && (!futNear || !Array.isArray(futNear.bids) || !futNear.bids.length)) {
    // Fallback cleanly to Hyperliquid multi-tier l2Book
    perpSource = 'HL';
    const [n, m, f] = await Promise.all([
      fetchHlL2Book(coin, null),
      fetchHlL2Book(coin, 4),
      fetchHlL2Book(coin, 3),
    ]);
    futNear = n;
    deepForPerp = { ...deep, futOb: mergeDualTierBook(m, f), futTs: now };
  }

  const futOb = mergeDualTierBook(futNear, deepForPerp.futOb);
  const spotOb = mergeDualTierBook(spotNearRaw, deep.spotOb);
  const spotDegraded = !(spotNearRaw?.bids?.length || spotOb.bids.length || spotOb.asks.length);

  if (!futOb.bids.length || !futOb.asks.length) {
    return cached?.data || null;
  }

  const curF = (Number(futOb.bids[0][0]) + Number(futOb.asks[0][0])) / 2;
  const curS =
    spotOb.bids.length && spotOb.asks.length
      ? (Number(spotOb.bids[0][0]) + Number(spotOb.asks[0][0])) / 2
      : curF;

  const step = curF > 20_000 ? 100 : curF > 400 ? 10 : curF > 20 ? 0.5 : 0.05;
  const center = Math.floor(curF / step) * step;
  const loB = roundSig(center - 9 * step, 4);
  const hiB = roundSig(center + 7 * step, 4);
  const buckets = [];
  for (let b = loB; b < hiB - 1e-9; b += step) {
    buckets.push(roundSig(b, 4));
  }

  const aggBook = (ob) => {
    const bids = new Map();
    const asks = new Map();
    for (const lvl of ob.bids) {
      const p = Number(lvl[0]);
      const q = Number(lvl[1]);
      const bk = roundSig(Math.floor(p / step) * step, 4);
      if (bk >= loB && bk < hiB) bids.set(bk, (bids.get(bk) || 0) + (p * q) / 1e6);
    }
    for (const lvl of ob.asks) {
      const p = Number(lvl[0]);
      const q = Number(lvl[1]);
      const bk = roundSig(Math.floor(p / step) * step, 4);
      if (bk >= loB && bk < hiB) asks.set(bk, (asks.get(bk) || 0) + (p * q) / 1e6);
    }
    return { bids, asks };
  };

  const spotAgg = aggBook(spotOb);
  const futAgg = aggBook(futOb);

  const imb = (ob, mid, pct) => {
    if (!ob.bids.length && !ob.asks.length) return null;
    let bid = 0;
    let ask = 0;
    const minP = mid * (1 - pct);
    const maxP = mid * (1 + pct);
    for (const lvl of ob.bids) {
      const p = Number(lvl[0]);
      if (p >= minP) bid += p * Number(lvl[1]);
    }
    for (const lvl of ob.asks) {
      const p = Number(lvl[0]);
      if (p <= maxP) ask += p * Number(lvl[1]);
    }
    return {
      bidM: roundSig(bid / 1e6, 2),
      askM: roundSig(ask / 1e6, 2),
      imbPct: roundSig(((bid - ask) / Math.max(bid + ask, 1)) * 100, 1),
    };
  };

  const rows = [];
  for (let i = buckets.length - 1; i >= 0; i--) {
    const bk = buckets[i];
    const sBid = roundSig(spotAgg.bids.get(bk) || 0, 2);
    const fBid = roundSig(futAgg.bids.get(bk) || 0, 2);
    const sAsk = roundSig(spotAgg.asks.get(bk) || 0, 2);
    const fAsk = roundSig(futAgg.asks.get(bk) || 0, 2);
    const lbl = step < 1 ? `$${bk.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}` : `$${bk.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
    rows.push({
      price: bk,
      label: lbl,
      spotBidM: sBid,
      futBidM: fBid,
      totBidM: roundSig(sBid + fBid, 2),
      spotAskM: sAsk,
      futAskM: fAsk,
      totAskM: roundSig(sAsk + fAsk, 2),
      isCurrent: curF >= bk && curF < bk + step,
    });
  }

  const prevSnaps = recordDomSnapshot(symbol, rows);
  const allSnapsForScore = prevSnaps.length ? prevSnaps : readDomSnapshots(symbol);
  computeWallPersistence(rows, allSnapsForScore);

  const result = {
    symbol,
    perpSource,
    spotDegraded,
    curFut: roundPx(curF, curF),
    curSpot: roundPx(curS, curS),
    step,
    spotCoverage: coverageInfo(spotOb, curS, deep.spotTs, now, spotDegraded),
    futCoverage: coverageInfo(futOb, curF, deepForPerp.futTs, now, false),
    snapshotCount: allSnapsForScore.length,
    rows,
    imbalance: {
      spot5pct: imb(spotOb, curS, 0.05),
      spot05pct: imb(spotOb, curS, 0.005),
      fut02pct: imb(futOb, curF, perpSource === 'HL' ? 0.01 : 0.002),
      fut05pct: imb(futOb, curF, 0.005),
    },
  };

  _domCache.set(key, { ts: now, data: result });
  return result;
}

function seedBn1hCache(kind, symbol, bars) {
  if (!bars || !bars.length) return;
  const key = `${kind}:${symbol}`;
  const tail = bars.slice(-400);
  _bn1hCache.set(key, { ts: Date.now(), bars: tail });
  if (tail.length >= 24) {
    writeCompactCache(
      `of_1h_v1:${kind}:${symbol}`,
      tail.map((b) => [b.time, b.open, b.high, b.low, b.close, b.volume, b.quoteVolume, b.takerBuyQuote]),
    );
  }
}

async function fetchCachedBn1h(kind, symbol, force = false) {
  const key = `${kind}:${symbol}`;
  if (!force) {
    const hit = _bn1hCache.get(key);
    if (hit && Date.now() - hit.ts < 600_000) return hit.bars;
    const stored = readCompactCache(`of_1h_v1:${kind}:${symbol}`, 600_000);
    if (stored) {
      const bars = stored.map(([time, open, high, low, close, volume, quoteVolume, takerBuyQuote]) => ({
        time,
        open,
        high,
        low,
        close,
        volume,
        quoteVolume,
        takerBuyQuote,
        deltaM: roundSig((2 * takerBuyQuote - quoteVolume) / 1e6, 4),
      }));
      _bn1hCache.set(key, { ts: Date.now(), bars });
      return bars;
    }
  }
  const raw =
    kind === 'perp'
      ? await fetchBnFutJson(`/fapi/v1/klines?symbol=${symbol}&interval=1h&limit=400`)
      : await fetchBnSpotJson(`/api/v3/klines?symbol=${symbol}&interval=1h&limit=400`);
  const bars = parseBnKlines(raw);
  seedBn1hCache(kind, symbol, bars);
  return bars;
}

export async function buildBootstrapData(symbol, interval, mode = 'hybrid', { includeTrades = false } = {}) {
  const cfg = SYM_CFG[symbol] || { hl: symbol.replace(/USDT$/, ''), bn: symbol, tapeMin: 50_000 };
  const barCount = interval === '1d' ? 730 : interval === '4h' ? 360 : 480;
  const spotCap = Math.min(480, barCount);
  const wantBn = mode === 'hybrid' && !bnFutBlocked;
  const oiPeriod = interval === '1m' ? '5m' : interval;
  const oiLim = interval === '1d' ? 30 : Math.min(480, barCount);
  const is1h = interval === '1h';

  const [
    hlMainRes,
    hlDailyRes,
    hlCtxRes,
    hlTradesRes,
    spotKRes,
    spot1hRes,
    bnFutKRes,
    bnFut1hRes,
    bnOiHistRes,
    bnOiCurRes,
    bnPremRes,
    bnTradesRes,
    rTopPosRes,
    rTopAccRes,
    rGlobAccRes,
  ] = await Promise.all([
    fetchHlCandles(cfg.hl, interval, barCount),
    interval === '1d' ? Promise.resolve(null) : fetchHlCandles(cfg.hl, '1d', 730),
    fetchHlAssetCtx(cfg.hl),
    includeTrades ? fetchHlRecentTrades(cfg.hl) : Promise.resolve([]),
    fetchBnSpotJson(`/api/v3/klines?symbol=${cfg.bn}&interval=${interval}&limit=${spotCap}`),
    is1h ? Promise.resolve(null) : fetchCachedBn1h('spot', cfg.bn),
    wantBn ? fetchBnFutJson(`/fapi/v1/klines?symbol=${cfg.bn}&interval=${interval}&limit=${spotCap}`) : Promise.resolve(null),
    wantBn && !is1h ? fetchCachedBn1h('perp', cfg.bn) : Promise.resolve([]),
    wantBn ? fetchBnFutJson(`/futures/data/openInterestHist?symbol=${cfg.bn}&period=${oiPeriod}&limit=${oiLim}`) : Promise.resolve(null),
    wantBn ? fetchBnFutJson(`/fapi/v1/openInterest?symbol=${cfg.bn}`) : Promise.resolve(null),
    wantBn ? fetchBnFutJson(`/fapi/v1/premiumIndex?symbol=${cfg.bn}`) : Promise.resolve(null),
    wantBn && includeTrades ? fetchBnFutJson(`/fapi/v1/aggTrades?symbol=${cfg.bn}&limit=80`) : Promise.resolve(null),
    wantBn ? fetchBnFutJson(`/futures/data/topLongShortPositionRatio?symbol=${cfg.bn}&period=1h&limit=2`) : Promise.resolve(null),
    wantBn ? fetchBnFutJson(`/futures/data/topLongShortAccountRatio?symbol=${cfg.bn}&period=1h&limit=2`) : Promise.resolve(null),
    wantBn ? fetchBnFutJson(`/futures/data/globalLongShortAccountRatio?symbol=${cfg.bn}&period=1h&limit=2`) : Promise.resolve(null),
  ]);

  const bnFutBars = parseBnKlines(bnFutKRes);
  const spotBars = parseBnKlines(spotKRes);
  const hlBars = hlMainRes && hlMainRes.length ? hlMainRes : [];

  let mainSource = 'HL';
  let candles = hlBars;
  if (!candles.length && bnFutBars.length) {
    candles = bnFutBars.map((b) => ({
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      quoteVolume: b.quoteVolume,
    }));
    mainSource = 'BN';
  }
  if (!candles.length) {
    throw new Error(`Unable to load ${symbol} ${interval} candles`);
  }

  const dailyBars = interval === '1d' && hlBars.length ? hlBars : hlDailyRes && hlDailyRes.length ? hlDailyRes : candles;
  const bnFutActive = wantBn && bnFutBars.length > 0 && !bnFutBlocked;

  let effectiveSpot1h = spot1hRes || [];
  let effectiveBn1h = bnFut1hRes || [];
  if (is1h) {
    effectiveSpot1h = spotBars.slice(-400);
    seedBn1hCache('spot', cfg.bn, effectiveSpot1h);
    if (bnFutActive) {
      effectiveBn1h = bnFutBars.slice(-400);
      seedBn1hCache('perp', cfg.bn, effectiveBn1h);
    }
  }

  const bnFutMap = new Map(bnFutBars.map((b) => [b.time, b]));
  const spotMap = new Map(spotBars.map((b) => [b.time, b]));

  const liveBnOiK = bnOiCurRes?.openInterest ? roundSig(Number(bnOiCurRes.openInterest) / 1000, 3) : null;
  const liveHlOiK = hlCtxRes?.oiK ?? null;
  const liveOiK = bnFutActive && liveBnOiK !== null ? liveBnOiK : (liveHlOiK ?? 0);

  const oiSorted = bnFutActive && Array.isArray(bnOiHistRes)
    ? bnOiHistRes
        .map((x) => [Number(x.timestamp), Number(x.sumOpenInterest) / 1000])
        .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v))
        .sort((a, b) => a[0] - b[0])
    : [];

  const stepMs = INTERVAL_MS[interval] || 300_000;
  const oiTol = Math.max(stepMs, 300_000);
  let lastOi = oiSorted.length ? oiSorted[0][1] : liveOiK;

  const cT = [];
  const cO = [];
  const cH = [];
  const cL = [];
  const cC = [];
  const cV = [];
  const pdT = [];
  const pdV = [];
  const pcV = [];
  const scV = [];
  const oiV = [];

  let cPerp = 0;
  let cSpot = 0;
  let lastPerpDelta = 0;
  let lastSpotDelta = 0;

  for (let idx = 0; idx < candles.length; idx++) {
    const bar = candles[idx];
    const t = bar.time;
    cT.push(t);
    cO.push(bar.open);
    cH.push(bar.high);
    cL.push(bar.low);
    cC.push(bar.close);
    cV.push(bar.volume);

    let fd = 0;
    if (bnFutActive) {
      const fb = bnFutMap.get(t);
      fd = fb ? fb.deltaM : 0;
    } else {
      const rng = Math.max(bar.high - bar.low, bar.close * 1e-6);
      const ratio = Math.max(-1, Math.min(1, (bar.close - bar.open) / rng));
      fd = roundSig((bar.quoteVolume * ratio) / 1e6, 4);
    }

    const sb = spotMap.get(t);
    const sd = sb ? sb.deltaM : 0;

    cPerp += fd;
    cSpot += sd;

    pdT.push(t);
    pdV.push(roundSig(fd, 4));
    pcV.push(roundSig(cPerp, 4));
    scV.push(roundSig(cSpot, 4));

    let oiVal;
    if (!bnFutActive) {
      oiVal = liveHlOiK ?? liveOiK;
    } else if (idx === candles.length - 1) {
      oiVal = liveOiK;
    } else {
      oiVal = nearestOiValue(oiSorted, t, oiTol, lastOi);
    }
    lastOi = oiVal;
    oiV.push(roundSig(oiVal, 3));

    lastPerpDelta = fd;
    lastSpotDelta = sd;
  }

  let domData = null;
  try {
    domData = await buildDomData(symbol, mode);
  } catch {
    domData = null;
  }

  const curHlPx = candles[candles.length - 1].close;
  const levels = computeLevels({
    symbol,
    curPx: curHlPx,
    dailyBars,
    vpvrSource: `${mainSource}:${cfg.hl} 1D (${dailyBars.length}D)`,
    perp1hBars: bnFutActive ? effectiveBn1h : [],
    spot1hBars: effectiveSpot1h,
    domData,
  });

  const curSpotPx = spotBars.length ? spotBars[spotBars.length - 1].close : (domData?.curSpot || curHlPx);
  const basisUsd = curHlPx - curSpotPx;
  const basisBps = curSpotPx > 0 ? (basisUsd / curSpotPx) * 10_000 : 0;

  let fundingPct = 0;
  let fundingPeriod = '1h';
  if (bnFutActive && bnPremRes?.lastFundingRate !== undefined) {
    fundingPct = roundSig(Number(bnPremRes.lastFundingRate) * 100, 4);
    fundingPeriod = '8h';
  } else if (hlCtxRes) {
    fundingPct = hlCtxRes.fundingHourlyPct;
    fundingPeriod = '1h';
  }

  const parseRatio = (arr) =>
    Array.isArray(arr) && arr.length ? roundSig(Number(arr[arr.length - 1].longShortRatio), 3) : null;

  const bnRecent = Array.isArray(bnTradesRes)
    ? bnTradesRes.map((tr) => ({
        id: Number(tr.a),
        venue: 'PERP',
        isSell: Boolean(tr.m),
        price: Number(tr.p),
        qty: Number(tr.q),
        ts: Number(tr.T),
      }))
    : [];

  const mergedTrades = [...(hlTradesRes || []), ...bnRecent]
    .filter((t) => Number.isFinite(t.price) && Number.isFinite(t.qty))
    .sort((a, b) => a.ts - b.ts);

  const visCap = interval === '1d' ? 90 : interval === '4h' ? 120 : 160;
  const initialVisibleCount = Math.min(candles.length, visCap);

  return {
    format: 'col',
    symbol,
    interval,
    mode,
    mainSource,
    bnFutActive,
    bnFutBlocked,
    spotDegraded: !spotBars.length,
    initialVisibleCount,
    sourceStats: {
      hlBars: hlBars.length,
      dailyBars: dailyBars.length,
      bnFutBars: bnFutBars.length,
      spotBars: spotBars.length,
      oiRows: oiSorted.length,
    },
    candles: { t: cT, o: cO, h: cH, l: cL, c: cC, v: cV },
    perpDelta: { t: pdT, v: pdV },
    perpCvd: { t: pdT, v: pcV },
    spotCvd: { t: pdT, v: scV },
    oi: { t: pdT, v: oiV },
    recentTrades: mergedTrades,
    basePerpCvdBeforeLast: roundSig(cPerp - lastPerpDelta, 4),
    baseSpotCvdBeforeLast: roundSig(cSpot - lastSpotDelta, 4),
    lastBarTime: candles[candles.length - 1].time,
    lastBnBarTime: bnFutBars.length ? bnFutBars[bnFutBars.length - 1].time : candles[candles.length - 1].time,
    lastSpotBarTime: spotBars.length ? spotBars[spotBars.length - 1].time : 0,
    meta: {
      futLast: curHlPx,
      spotLast: curSpotPx,
      basisUsd: roundPx(basisUsd, curHlPx),
      basisBps: roundSig(basisBps, 2),
      fundingPct,
      fundingPeriod,
      oiK: roundSig(liveOiK, 2),
    },
    ratios: {
      topPos: parseRatio(rTopPosRes),
      topAcc: parseRatio(rTopAccRes),
      globAcc: parseRatio(rGlobAccRes),
    },
    levels,
    dom: domData,
    _cachedDailyBars: dailyBars,
    _cachedBn1h: effectiveBn1h,
    _cachedSpot1h: effectiveSpot1h,
  };
}

export async function pollBinanceOiOnly(symbol) {
  if (bnFutBlocked) return null;
  const oiRes = await fetchBnFutJson(`/fapi/v1/openInterest?symbol=${symbol}`);
  if (bnFutBlocked || !oiRes?.openInterest) return null;
  const oiK = roundSig(Number(oiRes.openInterest) / 1000, 3);
  return Number.isFinite(oiK) && oiK > 0 ? { oiK } : null;
}

export async function pollBinanceFuturesLive(symbol, interval) {
  if (bnFutBlocked) return null;
  const [klRes, oiRes, premRes] = await Promise.all([
    fetchBnFutJson(`/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=2`),
    fetchBnFutJson(`/fapi/v1/openInterest?symbol=${symbol}`),
    fetchBnFutJson(`/fapi/v1/premiumIndex?symbol=${symbol}`),
  ]);
  if (bnFutBlocked || (!klRes && !oiRes && !premRes)) return null;

  const klines = parseBnKlines(klRes);
  const oiK = oiRes?.openInterest ? roundSig(Number(oiRes.openInterest) / 1000, 3) : null;
  const fundingPct = premRes?.lastFundingRate !== undefined
    ? roundSig(Number(premRes.lastFundingRate) * 100, 4)
    : null;

  return { klines, oiK, fundingPct };
}

export async function refreshLevelInputs(symbol, mode = 'hybrid') {
  const cfg = SYM_CFG[symbol] || { hl: symbol.replace(/USDT$/, ''), bn: symbol };
  const wantBn = mode === 'hybrid' && !bnFutBlocked;
  const [dailyRes, spotRes, perpRes] = await Promise.all([
    fetchHlCandles(cfg.hl, '1d', 730, true),
    fetchCachedBn1h('spot', cfg.bn, true),
    wantBn ? fetchCachedBn1h('perp', cfg.bn, true) : Promise.resolve([]),
  ]);
  return {
    dailyBars: Array.isArray(dailyRes) && dailyRes.length ? dailyRes : null,
    spot1h: Array.isArray(spotRes) && spotRes.length ? spotRes : null,
    perp1h: Array.isArray(perpRes) && perpRes.length ? perpRes : null,
  };
}

/**
 * Fetch an order book REST snapshot with `lastUpdateId` for WebSocket `BookSync`.
 */
export async function fetchBookSnapshotForSync(symbol, venue = 'bn-perp') {
  const cfg = SYM_CFG[symbol] || { hl: symbol.replace(/USDT$/, ''), bn: symbol };
  const raw =
    venue === 'bn-spot'
      ? await fetchBnSpotJson(`/api/v3/depth?symbol=${cfg.bn}&limit=500`)
      : await fetchBnFutJson(`/fapi/v1/depth?symbol=${cfg.bn}&limit=500`);
  if (!raw || !Array.isArray(raw.bids) || !Array.isArray(raw.asks)) return null;
  const lastUpdateId = Number(raw.lastUpdateId);
  if (!Number.isFinite(lastUpdateId)) return null;
  return {
    lastUpdateId,
    bids: raw.bids.map(([p, q]) => [Number(p), Number(q)]),
    asks: raw.asks.map(([p, q]) => [Number(p), Number(q)]),
  };
}

/**
 * Expose the 10-minute cached deep REST books so live WebSocket order books
 * can merge deeper tails seamlessly without redundant REST weight.
 */
export async function fetchDeepBooksForSync(symbol, mode = 'hybrid') {
  const wantBnFut = mode === 'hybrid' && !bnFutBlocked;
  return getDeepBooks(symbol, wantBnFut);
}

/**
 * Fetch recent historical trades (up to `pages` x 1,000 aggTrades backwards)
 * to populate the client-side Footprint series immediately on switch.
 */
export async function fetchRecentTradesForFootprint(
  symbol,
  mode = 'hybrid',
  { pages = 3, maxAgeMs = 3_600_000 } = {},
) {
  const cacheKey = `${symbol}:${mode}`;
  const hit = _fpTradesCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < 30_000) {
    return hit.trades;
  }

  const cfg = SYM_CFG[symbol] || { hl: symbol.replace(/USDT$/, ''), bn: symbol };
  const wantBnFut = mode === 'hybrid' && !bnFutBlocked;
  const cutoffTs = Date.now() - maxAgeMs;
  const byId = new Map();

  const ingestBnPage = (raw, venue) => {
    if (!Array.isArray(raw) || !raw.length) return { firstId: null, oldestTs: null };
    let firstId = Infinity;
    let oldestTs = Infinity;
    for (const tr of raw) {
      const id = Number(tr.a);
      const time = Math.trunc(Number(tr.T));
      const price = Number(tr.p);
      const qty = Number(tr.q);
      if (!Number.isFinite(id) || !Number.isFinite(time) || !Number.isFinite(price) || !Number.isFinite(qty)) {
        continue;
      }
      if (id < firstId) firstId = id;
      if (time < oldestTs) oldestTs = time;
      if (price > 0 && qty > 0) {
        byId.set(id, { id, time, price, qty, isSell: Boolean(tr.m), venue });
      }
    }
    return {
      firstId: Number.isFinite(firstId) ? firstId : null,
      oldestTs: Number.isFinite(oldestTs) ? oldestTs : null,
    };
  };

  if (mode === 'hl') {
    const hlTrades = await fetchHlRecentTrades(cfg.hl);
    const out = hlTrades.map((tr) => ({
      id: tr.id,
      time: Math.trunc(tr.ts),
      price: tr.price,
      qty: tr.qty,
      isSell: Boolean(tr.isSell),
      venue: 'HL',
    }));
    _fpTradesCache.set(cacheKey, { ts: Date.now(), trades: out });
    return out;
  }

  const fetchPage = (fromId) => {
    const q = fromId !== null ? `&fromId=${fromId}` : '';
    if (wantBnFut) {
      return fetchBnFutJson(`/fapi/v1/aggTrades?symbol=${cfg.bn}&limit=1000${q}`).then((r) => ({
        raw: r,
        venue: 'PERP',
      }));
    }
    return fetchBnSpotJson(`/api/v3/aggTrades?symbol=${cfg.bn}&limit=1000${q}`).then((r) => ({
      raw: r,
      venue: 'SPOT',
    }));
  };

  let nextFromId = null;
  for (let p = 0; p < pages; p++) {
    const res = await fetchPage(nextFromId);
    const { firstId, oldestTs } = ingestBnPage(res.raw, res.venue);
    if (firstId === null || firstId <= 0 || (oldestTs !== null && oldestTs < cutoffTs)) {
      break;
    }
    nextFromId = Math.max(0, firstId - 1000);
    if (nextFromId === 0 && p > 0) break;
  }

  // Fallback to HL recent trades if both Binance Futures & Vision Spot returned nothing
  if (byId.size === 0) {
    const hlTrades = await fetchHlRecentTrades(cfg.hl);
    const out = hlTrades.map((tr) => ({
      id: tr.id,
      time: Math.trunc(tr.ts),
      price: tr.price,
      qty: tr.qty,
      isSell: Boolean(tr.isSell),
      venue: 'HL',
    }));
    _fpTradesCache.set(cacheKey, { ts: Date.now(), trades: out });
    return out;
  }

  const trades = [...byId.values()].sort((a, b) => a.time - b.time || a.id - b.id);
  _fpTradesCache.set(cacheKey, { ts: Date.now(), trades });
  return trades;
}

/**
 * Fetch 30m OHLC bars covering `sessions + 1` UTC days for FerroChart `addTpo`.
 */
export async function fetchTpoBars(symbol, sessions = 5) {
  const cacheKey = `${symbol}:${sessions}`;
  const hit = _tpoCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < 60_000) {
    return hit.bars;
  }

  const cfg = SYM_CFG[symbol] || { hl: symbol.replace(/USDT$/, ''), bn: symbol };
  const count = Math.min(350, (sessions + 1) * 48);
  let rawBars = await fetchHlCandles(cfg.hl, '30m', count);

  if (!rawBars || rawBars.length < 16) {
    const bnRaw = !bnFutBlocked
      ? await fetchBnFutJson(`/fapi/v1/klines?symbol=${cfg.bn}&interval=30m&limit=${count}`)
      : null;
    const bnBars = parseBnKlines(bnRaw);
    if (bnBars.length) rawBars = bnBars;
    else {
      const spotRaw = await fetchBnSpotJson(`/api/v3/klines?symbol=${cfg.bn}&interval=30m&limit=${count}`);
      const spotBars = parseBnKlines(spotRaw);
      if (spotBars.length) rawBars = spotBars;
    }
  }

  const sorted = (rawBars || [])
    .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.high) && Number.isFinite(b.low))
    .sort((a, b) => a.time - b.time);

  const out = {
    time: Float64Array.from(sorted.map((b) => Math.trunc(b.time))),
    open: Float64Array.from(sorted.map((b) => b.open)),
    high: Float64Array.from(sorted.map((b) => b.high)),
    low: Float64Array.from(sorted.map((b) => b.low)),
    close: Float64Array.from(sorted.map((b) => b.close)),
  };

  if (sorted.length) {
    _tpoCache.set(cacheKey, { ts: Date.now(), bars: out });
  }
  return out;
}
