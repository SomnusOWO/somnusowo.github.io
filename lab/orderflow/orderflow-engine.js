// Pure ES module order-flow data structures & live state machines.
// Clean-room client-side architecture inspired by tradoor-terminal/tradoor:
// columnar PrintsRing, SweepTape order coalescing, LiveBook + BookSync with
// trade-explained Pull/Stack tracking, no-rewind LiveCandleFeed, fair-reach
// Heatmap sampling, and multi-venue Liquidation parsers. Zero DOM dependencies.

import { roundPx } from './levels.js?v=12';
import { computeWallPersistence, mergeDualTierBook } from './data.js?v=12';

export const PULL_HALF_LIFE_MS = 30_000;
export const MATCH_MS = 1_500;
export const PULL_REACH = 0.03;
export const HELD_MAX = 400;

export const VENUE_HL = 0;
export const VENUE_PERP = 1;
export const VENUE_SPOT = 2;

const PRINTS_INIT = 4_096;
const PRINTS_MAX = 65_536;

const TAPE_CAP = 1_024;
const BIG_USD = 10_000;
const BIG_CAP = 512;
const SWEEP_WINDOW_MS = 60;
const STALE_MS = 10_000;

function roundSig(val, dec) {
  return Number(Number(val).toFixed(dec));
}

function fadePull(val, fromMs, toMs) {
  if (toMs <= fromMs) return val;
  return val * Math.pow(2, -(toMs - fromMs) / PULL_HALF_LIFE_MS);
}

function niceGrid(want) {
  const safe = Math.max(want, 1e-8);
  const pow = Math.pow(10, Math.floor(Math.log10(safe)));
  const mults = [1, 2, 2.5, 5, 10];
  for (const m of mults) {
    const cand = m * pow;
    if (cand >= safe * 0.999) return Number(cand.toPrecision(6));
  }
  return Number((10 * pow).toPrecision(6));
}

/**
 * Columnar TypedArray ring buffer for tick-level trades.
 * Doubles capacity lazily up to `max`, keeping GC pressure near zero.
 */
export class PrintsRing {
  constructor(max = PRINTS_MAX, first = Math.min(max, PRINTS_INIT)) {
    this.max = max;
    this.initialSize = first;
    this.size = first;
    this.time = new Float64Array(first);
    this.price = new Float64Array(first);
    this.qty = new Float64Array(first);
    this.buy = new Uint8Array(first);
    this.venue = new Uint8Array(first);
    this.count = 0;
    this.version = 0;
  }

  _grow(nextSize) {
    const time = new Float64Array(nextSize);
    const price = new Float64Array(nextSize);
    const qty = new Float64Array(nextSize);
    const buy = new Uint8Array(nextSize);
    const venue = new Uint8Array(nextSize);
    time.set(this.time);
    price.set(this.price);
    qty.set(this.qty);
    buy.set(this.buy);
    venue.set(this.venue);
    this.time = time;
    this.price = price;
    this.qty = qty;
    this.buy = buy;
    this.venue = venue;
    this.size = nextSize;
  }

  push(time, price, qty, buy, venueCode = VENUE_HL) {
    const t = Math.trunc(Number(time));
    const p = Number(price);
    const q = Number(qty);
    if (!Number.isFinite(t) || !Number.isFinite(p) || !Number.isFinite(q) || p <= 0 || q <= 0) {
      return false;
    }
    if (this.count === this.size && this.size < this.max) {
      this._grow(Math.min(this.max, this.size * 2));
    }
    const idx = this.count % this.size;
    this.time[idx] = t;
    this.price[idx] = p;
    this.qty[idx] = q;
    this.buy[idx] = buy ? 1 : 0;
    this.venue[idx] = venueCode & 0xff;
    this.count += 1;
    this.version += 1;
    return true;
  }

  get first() {
    return Math.max(0, this.count - this.size);
  }

  get length() {
    return Math.min(this.count, this.size);
  }

  clear() {
    this.size = this.initialSize;
    this.time = new Float64Array(this.initialSize);
    this.price = new Float64Array(this.initialSize);
    this.qty = new Float64Array(this.initialSize);
    this.buy = new Uint8Array(this.initialSize);
    this.venue = new Uint8Array(this.initialSize);
    this.count = 0;
    this.version += 1;
  }

  /**
   * Export trades >= sinceMs as strictly non-decreasing columnar TypedArrays
   * compatible with FerroChart `Series.appendTrades`.
   */
  toFootprintColumns(sinceMs = 0, venueFilter = null, minTimeMs = 0) {
    const start = this.first;
    const end = this.count;
    if (start >= end) {
      return {
        time: new Float64Array(0),
        price: new Float64Array(0),
        size: new Float64Array(0),
        side: new Int8Array(0),
      };
    }

    const times = [];
    const prices = [];
    const sizes = [];
    const sides = [];
    let lastT = Math.trunc(Number(minTimeMs) || 0);

    for (let i = start; i < end; i++) {
      const slot = i % this.size;
      const rawT = this.time[slot];
      if (rawT < sinceMs) continue;
      if (venueFilter !== null && venueFilter !== undefined && this.venue[slot] !== venueFilter) {
        continue;
      }
      const monoT = rawT < lastT ? lastT : rawT;
      lastT = monoT;
      times.push(monoT);
      prices.push(this.price[slot]);
      sizes.push(this.qty[slot]);
      sides.push(this.buy[slot] ? 1 : -1);
    }

    return {
      time: Float64Array.from(times),
      price: Float64Array.from(prices),
      size: Float64Array.from(sizes),
      side: Int8Array.from(sides),
    };
  }
}

/**
 * Coalesces rapid same-venue, same-side fills within 60ms into single sweep
 * orders and preserves large orders (>= $10k) in a dedicated ring so UI
 * filter changes never blank the tape.
 */
export class SweepTape {
  constructor() {
    this._ring = new Array(TAPE_CAP);
    this._head = 0;
    this._len = 0;
    this._big = new Array(BIG_CAP);
    this._bigHead = 0;
    this._bigLen = 0;
    this._last = null;
    this.version = 0;
    this.totalSweeps = 0;
  }

  _pushBig(entry) {
    this._big[this._bigHead] = entry;
    this._bigHead = (this._bigHead + 1) % BIG_CAP;
    if (this._bigLen < BIG_CAP) this._bigLen += 1;
  }

  push(venue, isSell, price, qty, tsMs = Date.now(), { allowHistorical = false } = {}) {
    const p = Number(price);
    const q = Number(qty);
    const t = Math.trunc(Number(tsMs));
    if (!Number.isFinite(p) || !Number.isFinite(q) || !Number.isFinite(t) || p <= 0 || q <= 0) {
      return null;
    }
    if (!allowHistorical && t < Date.now() - STALE_MS) {
      return null;
    }

    const sell = Boolean(isSell);
    const usd = p * q;
    const cur = this._last;

    if (
      cur &&
      cur.venue === venue &&
      cur.isSell === sell &&
      Math.abs(t - cur.ts) <= SWEEP_WINDOW_MS
    ) {
      cur.qty += q;
      cur.usd += usd;
      cur.vwap = cur.usd / cur.qty;
      cur.price = cur.vwap;
      cur.lastPx = p;
      cur.count += 1;
      if (t > cur.ts) cur.ts = t;
      if (!cur._inBig && cur.usd >= BIG_USD) {
        cur._inBig = true;
        this._pushBig(cur);
      }
      this.version += 1;
      return cur;
    }

    const entry = {
      ts: t,
      venue,
      isSell: sell,
      price: p,
      firstPx: p,
      lastPx: p,
      vwap: p,
      qty: q,
      usd,
      count: 1,
      _inBig: false,
    };

    this._ring[this._head] = entry;
    this._head = (this._head + 1) % TAPE_CAP;
    if (this._len < TAPE_CAP) this._len += 1;
    this._last = entry;
    this.totalSweeps += 1;

    if (usd >= BIG_USD) {
      entry._inBig = true;
      this._pushBig(entry);
    }
    this.version += 1;
    return entry;
  }

  query({ minUsd = 50_000, limit = 40 } = {}) {
    const out = [];
    const thresh = Number(minUsd) || 0;
    const cap = Math.max(1, Number(limit) || 40);

    if (thresh >= BIG_USD) {
      for (let i = 0; i < this._bigLen && out.length < cap; i++) {
        const idx = (this._bigHead - 1 - i + BIG_CAP) % BIG_CAP;
        const item = this._big[idx];
        if (item && item.usd >= thresh) out.push(item);
      }
      return out;
    }

    for (let i = 0; i < this._len && out.length < cap; i++) {
      const idx = (this._head - 1 - i + TAPE_CAP) % TAPE_CAP;
      const item = this._ring[idx];
      if (item && item.usd >= thresh) out.push(item);
    }
    return out;
  }

  clear() {
    this._ring = new Array(TAPE_CAP);
    this._head = 0;
    this._len = 0;
    this._big = new Array(BIG_CAP);
    this._bigHead = 0;
    this._bigLen = 0;
    this._last = null;
    this.totalSweeps = 0;
    this.version += 1;
  }
}

function bestBidIn(bids) {
  let best = Number.NEGATIVE_INFINITY;
  for (const p of bids.keys()) if (p > best) best = p;
  return best;
}

function bestAskIn(asks) {
  let best = Number.POSITIVE_INFINITY;
  for (const p of asks.keys()) if (p < best) best = p;
  return best;
}

function trimSide(side, keep, isBids) {
  if (side.size <= keep) return;
  const sorted = [...side.keys()].sort((a, b) => (isBids ? b - a : a - b));
  for (let i = keep; i < sorted.length; i++) {
    side.delete(sorted[i]);
  }
}

/**
 * Live WebSocket order book with O(1) lazy best-bid/ask cache, trade-explained
 * Pull/Stack tracking (30s half-life exponential decay), and session volume-at-price.
 */
export class LiveBook {
  constructor(keep = 2_000) {
    this.keep = keep;
    this.bids = new Map();
    this.asks = new Map();
    this.pulls = new Map();
    this.tradedBuy = new Map();
    this.tradedSell = new Map();
    this.synced = false;
    this.seq = undefined;
    this.version = 0;
    this._hits = { bids: new Map(), asks: new Map() };
    this._drops = { bids: new Map(), asks: new Map() };
    this._changes = 0;
    this._cachedTick = 0;
    this._mid = 0;
    this._top = {
      bid: Number.NEGATIVE_INFINITY,
      ask: Number.POSITIVE_INFINITY,
      staleBid: true,
      staleAsk: true,
    };
  }

  reset({ bids = [], asks = [], last = undefined }) {
    this.bids.clear();
    this.asks.clear();
    for (const [rp, rq] of bids) {
      const p = Number(rp);
      const q = Number(rq);
      if (Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0) this.bids.set(p, q);
    }
    for (const [rp, rq] of asks) {
      const p = Number(rp);
      const q = Number(rq);
      if (Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0) this.asks.set(p, q);
    }
    this.seq = last;
    this.synced = true;
    this._cachedTick = 0;
    this._top.staleBid = true;
    this._top.staleAsk = true;
    this._uncross(true);
    this.version += 1;
  }

  /**
   * Full-book replacement (e.g. Hyperliquid l2Book): levels missing inside the
   * new book's span become 0-size changes; levels beyond its reach are silently
   * dropped without counting as pulled liquidity.
   */
  replace({ bids = [], asks = [] }, now = Date.now()) {
    const gone = (side, levels, isBids) => {
      if (!levels.length) return [];
      let edge = isBids ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      const kept = new Set();
      for (const [rp] of levels) {
        const p = Number(rp);
        if (!Number.isFinite(p)) continue;
        kept.add(p);
        if (isBids ? p < edge : p > edge) edge = p;
      }
      const out = [];
      for (const p of side.keys()) {
        if (kept.has(p)) continue;
        if (isBids ? p >= edge : p <= edge) out.push([p, 0]);
        else side.delete(p);
      }
      return out;
    };

    const nextBids = [...bids, ...gone(this.bids, bids, true)];
    const nextAsks = [...asks, ...gone(this.asks, asks, false)];
    this.apply({ bids: nextBids, asks: nextAsks, last: undefined }, now);
    this._top.staleBid = true;
    this._top.staleAsk = true;
  }

  apply({ bids = [], asks = [], last = undefined }, now = Date.now()) {
    this._side(this.bids, bids, 'bids', now);
    this._side(this.asks, asks, 'asks', now);
    if (last !== undefined) this.seq = last;
    if (Number.isFinite(this.keep)) {
      if (this.bids.size > this.keep * 1.25) trimSide(this.bids, this.keep, true);
      if (this.asks.size > this.keep * 1.25) trimSide(this.asks, this.keep, false);
    }
    this._uncross(bids.length >= asks.length);
    this.version += 1;
  }

  _side(side, levels, name, now) {
    const hits = this._hits[name];
    for (const [rp, rq] of levels) {
      const p = Number(rp);
      const q = Number(rq);
      if (!Number.isFinite(p) || !Number.isFinite(q) || p <= 0 || q < 0) continue;
      const before = side.get(p) ?? 0;
      if (q > 0) side.set(p, q);
      else side.delete(p);
      this._noteTop(name, p, q > 0);

      let change = q - before;
      if (change < 0) {
        // Subtract matched executions so genuine fills aren't counted as liquidity pulls.
        const hit = hits.get(p);
        if (hit && now - hit[0] <= MATCH_MS) {
          const used = Math.min(hit[1], -change);
          change += used;
          hit[1] -= used;
          if (hit[1] <= 1e-12) hits.delete(p);
        }
        if (change < 0) {
          this._drops[name].set(p, [now, -change]);
        }
      }

      if (change !== 0 && !(this._mid > 0 && Math.abs(p - this._mid) > this._mid * PULL_REACH)) {
        this._pull(p, change, now);
      }
    }
  }

  _pull(price, change, now) {
    const held = this.pulls.get(price);
    const prev = held ? fadePull(held[0], held[1], now) : 0;
    this.pulls.set(price, [prev + change, now]);
    if (++this._changes % 5_000 === 0) {
      for (const [p, [, at]] of this.pulls) {
        if (now - at > PULL_HALF_LIFE_MS * 12) this.pulls.delete(p);
      }
    }
  }

  pulled(price, now = Date.now()) {
    const held = this.pulls.get(price);
    return held ? fadePull(held[0], held[1], now) : 0;
  }

  tradedAt(price, qty, buy) {
    const p = Number(price);
    const q = Number(qty);
    if (!Number.isFinite(p) || !Number.isFinite(q) || p <= 0 || q <= 0) return;
    const target = buy ? this.tradedBuy : this.tradedSell;
    target.set(p, (target.get(p) || 0) + q);
  }

  /**
   * Record a trade execution against the book (both volume-at-price and
   * reverse matching against book drops that arrived slightly earlier).
   */
  traded(price, qty, buy, now = Date.now()) {
    const p = Number(price);
    let q = Number(qty);
    if (!Number.isFinite(p) || !Number.isFinite(q) || p <= 0 || q <= 0) return;

    this.tradedAt(p, q, buy);
    const name = buy ? 'asks' : 'bids';
    const drop = this._drops[name].get(p);
    if (drop && now - drop[0] <= MATCH_MS) {
      const used = Math.min(drop[1], q);
      this._pull(p, used, now);
      drop[1] -= used;
      if (drop[1] <= 1e-12) this._drops[name].delete(p);
      q -= used;
    }

    if (q <= 1e-12) {
      this.version += 1;
      return;
    }

    const hits = this._hits[name];
    const held = hits.get(p);
    hits.set(p, held && now - held[0] <= MATCH_MS ? [now, held[1] + q] : [now, q]);

    if (hits.size > 256) {
      for (const [hp, [ht]] of hits) {
        if (now - ht > MATCH_MS) hits.delete(hp);
      }
    }
    if (this._drops[name].size > 256) {
      for (const [dp, [dt]] of this._drops[name]) {
        if (now - dt > MATCH_MS) this._drops[name].delete(dp);
      }
    }
    this.version += 1;
  }

  resetSessionStats() {
    this.pulls.clear();
    this.tradedBuy.clear();
    this.tradedSell.clear();
    this._hits.bids.clear();
    this._hits.asks.clear();
    this._drops.bids.clear();
    this._drops.asks.clear();
    this.version += 1;
  }

  _noteTop(name, price, held) {
    const t = this._top;
    if (name === 'bids') {
      if (held && price > t.bid) t.bid = price;
      else if (!held && price === t.bid) t.staleBid = true;
    } else {
      if (held && price < t.ask) t.ask = price;
      else if (!held && price === t.ask) t.staleAsk = true;
    }
  }

  _best() {
    const t = this._top;
    if (t.staleBid) {
      t.bid = bestBidIn(this.bids);
      t.staleBid = false;
    }
    if (t.staleAsk) {
      t.ask = bestAskIn(this.asks);
      t.staleAsk = false;
    }
    return [t.bid, t.ask];
  }

  _uncross(bidsRight) {
    for (let guard = 0; guard < 10_000; guard++) {
      const [bid, ask] = this._best();
      if (!(bid >= ask)) {
        if (Number.isFinite(bid) && Number.isFinite(ask)) this._mid = (bid + ask) / 2;
        return;
      }
      if (bidsRight) {
        this.asks.delete(ask);
        this._top.staleAsk = true;
      } else {
        this.bids.delete(bid);
        this._top.staleBid = true;
      }
    }
  }

  bestBid() {
    return this._best()[0];
  }

  bestAsk() {
    return this._best()[1];
  }

  mid() {
    const [b, a] = this._best();
    if (Number.isFinite(b) && Number.isFinite(a) && b > 0 && a > 0) return (b + a) / 2;
    if (Number.isFinite(b) && b > 0) return b;
    if (Number.isFinite(a) && a > 0) return a;
    return this._mid || 0;
  }

  tick() {
    if (this._cachedTick > 0) return this._cachedTick;
    const near = (side, desc) =>
      [...side.keys()].sort((a, b) => (desc ? b - a : a - b)).slice(0, 200);
    let minGap = Number.POSITIVE_INFINITY;
    for (const list of [near(this.bids, true), near(this.asks, false)]) {
      for (let i = 1; i < list.length; i++) {
        const gap = Math.abs(list[i] - list[i - 1]);
        if (gap > 0 && gap < minGap) minGap = gap;
      }
    }
    this._cachedTick = Number.isFinite(minGap) ? Number(minGap.toPrecision(6)) : 0;
    return this._cachedTick;
  }

  toOb() {
    const bids = [...this.bids.entries()].sort((a, b) => b[0] - a[0]);
    const asks = [...this.asks.entries()].sort((a, b) => a[0] - b[0]);
    return { bids, asks };
  }
}

/**
 * Buffers delta updates while a REST snapshot is in flight and detects sequence
 * gaps so the order book remains provably consistent with the exchange.
 */
export class BookSync {
  constructor(book, whole = false) {
    this.book = book;
    this.whole = whole;
    this._held = null;
    this._floor = undefined;
  }

  awaitSnapshot() {
    this.book.synced = false;
    this._held = this._held ?? [];
    this._floor = undefined;
  }

  get waiting() {
    return this._held !== null;
  }

  message(m, now = Date.now()) {
    if (this._held) {
      if (this._held.push(m) > HELD_MAX) this._held.shift();
      return 'skip';
    }
    if (m.reset) {
      if (this.whole && this.book.synced) this.book.replace(m, now);
      else this.book.reset(m);
      return 'ok';
    }
    if (!this.book.synced) return 'skip';
    if (this._floor !== undefined) {
      if ((m.last ?? 0) <= this._floor) return 'skip';
      if ((m.first ?? 0) > this._floor + 1) return this._lost();
      this._floor = undefined;
    } else if (
      m.prev !== undefined &&
      this.book.seq !== undefined &&
      m.prev !== this.book.seq
    ) {
      return this._lost();
    }
    this.book.apply(m, now);
    return 'ok';
  }

  snapshot(lastUpdateId, bids, asks, now = Date.now()) {
    const held = this._held ?? [];
    this._held = null;
    this.book.reset({ bids, asks, last: undefined });
    this._floor = lastUpdateId;
    for (const m of held) {
      if (this.message(m, now) === 'gap') return 'gap';
    }
    return 'ok';
  }

  _lost() {
    this.book.synced = false;
    this._floor = undefined;
    return 'gap';
  }
}

export function heatStep(price, tick = 0) {
  if (!(price > 0)) return 0;
  return niceGrid(Math.max(price * 0.0005, tick));
}

export function footprintStep(price) {
  if (!(price > 0)) return 0;
  return niceGrid(price * 0.00025);
}

export function tpoStep(price) {
  if (!(price > 0)) return 0;
  return niceGrid(price * 0.0005);
}

/**
 * Fair-reach depth sampler: secondary books are clipped to the tightest shared
 * [lo, hi] span across all active books so shallow books never cause artificial
 * luminance bands near mid-price.
 */
export function sampleDepthSnapshot(books, step, mid, rows = 160, time = Math.trunc(Date.now()), quoteUsd = true) {
  if (!Array.isArray(books) || !books.length || !(step > 0) || !(mid > 0)) {
    return { time: Math.trunc(time), prices: new Float64Array(0), sizes: new Float64Array(0) };
  }

  let loReach = Number.NEGATIVE_INFINITY;
  let hiReach = Number.POSITIVE_INFINITY;
  if (books.length > 1) {
    for (const bk of books) {
      let minBid = Number.POSITIVE_INFINITY;
      let maxAsk = Number.NEGATIVE_INFINITY;
      for (const [p] of bk.bids || []) {
        const px = Number(p);
        if (px < minBid) minBid = px;
      }
      for (const [p] of bk.asks || []) {
        const px = Number(p);
        if (px > maxAsk) maxAsk = px;
      }
      if (Number.isFinite(minBid)) loReach = Math.max(loReach, minBid);
      if (Number.isFinite(maxAsk)) hiReach = Math.min(hiReach, maxAsk);
    }
  }

  const baseIdx = Math.floor(mid / step) - Math.floor(rows / 2);
  const buckets = new Float64Array(rows);

  books.forEach((bk, idx) => {
    for (const side of [bk.bids || [], bk.asks || []]) {
      for (const [rp, rq] of side) {
        const p = Number(rp);
        const q = Number(rq);
        if (!Number.isFinite(p) || !Number.isFinite(q) || p <= 0 || q <= 0) continue;
        if (idx > 0 && (p < loReach || p > hiReach)) continue;
        const r = Math.floor(p / step) - baseIdx;
        if (r >= 0 && r < rows) {
          buckets[r] += quoteUsd ? p * q : q;
        }
      }
    }
  });

  const prices = [];
  const sizes = [];
  for (let r = 0; r < rows; r++) {
    const val = buckets[r];
    if (val > 0) {
      prices.push(Number(((baseIdx + r + 0.5) * step).toPrecision(10)));
      sizes.push(val);
    }
  }

  return {
    time: Math.trunc(time),
    prices: Float64Array.from(prices),
    sizes: Float64Array.from(sizes),
  };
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

function fmtBucketLabel(px, step) {
  if (step >= 1) {
    return `$${px.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
  const dec = step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return `$${px.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
}

/**
 * Build both Macro Depth buckets (compatible with levels.js extractPersistentDomWalls
 * & SOLID/FLASH/NEW wall persistence) and Microstructure Ladder rows (Bid/Ask/Sold/Bought/Pull-Stack).
 */
export function buildLiveDomRows({
  symbol,
  futBook,
  spotBook = null,
  deepFutOb = null,
  deepSpotOb = null,
  deepFutTs = null,
  deepSpotTs = null,
  step = 0,
  ladderStep = 0,
  now = Date.now(),
  snapshots = [],
  perpSource = 'BN',
  spotDegraded = false,
  computeWallPersistenceFn = computeWallPersistence,
  mergeBooksFn = mergeDualTierBook,
}) {
  const futLiveOb = futBook?.synced ? futBook.toOb() : { bids: [], asks: [] };
  const spotLiveOb = spotBook?.synced ? spotBook.toOb() : { bids: [], asks: [] };

  const futOb = mergeBooksFn(futLiveOb, deepFutOb || { bids: [], asks: [] });
  const spotOb = mergeBooksFn(spotLiveOb, deepSpotOb || { bids: [], asks: [] });

  if (!futOb.bids.length || !futOb.asks.length) return null;

  const curF = (Number(futOb.bids[0][0]) + Number(futOb.asks[0][0])) / 2;
  const curS =
    spotOb.bids.length && spotOb.asks.length
      ? (Number(spotOb.bids[0][0]) + Number(spotOb.asks[0][0])) / 2
      : curF;

  const macroStep = step > 0 ? step : curF > 20_000 ? 100 : curF > 400 ? 10 : curF > 20 ? 0.5 : 0.05;
  const center = Math.floor(curF / macroStep) * macroStep;
  const loB = roundSig(center - 9 * macroStep, 4);
  const hiB = roundSig(center + 7 * macroStep, 4);

  const buckets = [];
  for (let b = loB; b < hiB - 1e-9; b += macroStep) {
    buckets.push(roundSig(b, 4));
  }

  const aggBook = (ob) => {
    const bids = new Map();
    const asks = new Map();
    for (const lvl of ob.bids) {
      const p = Number(lvl[0]);
      const q = Number(lvl[1]);
      const bk = roundSig(Math.floor(p / macroStep) * macroStep, 4);
      if (bk >= loB && bk < hiB) bids.set(bk, (bids.get(bk) || 0) + (p * q) / 1e6);
    }
    for (const lvl of ob.asks) {
      const p = Number(lvl[0]);
      const q = Number(lvl[1]);
      const bk = roundSig(Math.floor(p / macroStep) * macroStep, 4);
      if (bk >= loB && bk < hiB) asks.set(bk, (asks.get(bk) || 0) + (p * q) / 1e6);
    }
    return { bids, asks };
  };

  const spotAgg = aggBook(spotOb);
  const futAgg = aggBook(futOb);

  const pullByMacro = new Map();
  const addPulls = (bkObj) => {
    if (!bkObj?.pulls) return;
    for (const [p] of bkObj.pulls) {
      if (p < loB || p >= hiB) continue;
      const val = bkObj.pulled(p, now);
      if (Math.abs(val) < 1e-9) continue;
      const bk = roundSig(Math.floor(p / macroStep) * macroStep, 4);
      pullByMacro.set(bk, (pullByMacro.get(bk) || 0) + (p * val) / 1e6);
    }
  };
  addPulls(futBook);
  addPulls(spotBook);

  const rows = [];
  for (let i = buckets.length - 1; i >= 0; i--) {
    const bk = buckets[i];
    const sBid = roundSig(spotAgg.bids.get(bk) || 0, 2);
    const fBid = roundSig(futAgg.bids.get(bk) || 0, 2);
    const sAsk = roundSig(spotAgg.asks.get(bk) || 0, 2);
    const fAsk = roundSig(futAgg.asks.get(bk) || 0, 2);
    rows.push({
      price: bk,
      label: fmtBucketLabel(bk, macroStep),
      spotBidM: sBid,
      futBidM: fBid,
      totBidM: roundSig(sBid + fBid, 2),
      spotAskM: sAsk,
      futAskM: fAsk,
      totAskM: roundSig(sAsk + fAsk, 2),
      pullStackM: roundSig(pullByMacro.get(bk) || 0, 3),
      isCurrent: curF >= bk && curF < bk + macroStep,
    });
  }

  computeWallPersistenceFn(rows, snapshots);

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

  // Microstructure 21-row Ladder around curF
  const lStep = ladderStep > 0 ? ladderStep : niceGrid(Math.max(curF * 0.00018, macroStep * 0.1));
  const lCenter = Math.floor(curF / lStep) * lStep;
  const lHalf = 10;
  const lLo = lCenter - lHalf * lStep;
  const lHi = lCenter + (lHalf + 1) * lStep;

  const lBid = new Map();
  const lAsk = new Map();
  const lSold = new Map();
  const lBought = new Map();
  const lPull = new Map();

  const bucketSum = (iter, targetMap, mulPrice = true) => {
    for (const [rp, rq] of iter) {
      const p = Number(rp);
      const q = Number(rq);
      if (p < lLo || p >= lHi || q <= 0) continue;
      const k = Math.floor(p / lStep);
      targetMap.set(k, (targetMap.get(k) || 0) + (mulPrice ? p * q : q) / 1e6);
    }
  };

  bucketSum(futOb.bids, lBid);
  bucketSum(spotOb.bids, lBid);
  bucketSum(futOb.asks, lAsk);
  bucketSum(spotOb.asks, lAsk);

  if (futBook) {
    bucketSum(futBook.tradedSell.entries(), lSold);
    bucketSum(futBook.tradedBuy.entries(), lBought);
    for (const [p] of futBook.pulls) {
      if (p < lLo || p >= lHi) continue;
      const v = futBook.pulled(p, now);
      if (Math.abs(v) < 1e-9) continue;
      const k = Math.floor(p / lStep);
      lPull.set(k, (lPull.get(k) || 0) + (p * v) / 1e6);
    }
  }
  if (spotBook) {
    bucketSum(spotBook.tradedSell.entries(), lSold);
    bucketSum(spotBook.tradedBuy.entries(), lBought);
    for (const [p] of spotBook.pulls) {
      if (p < lLo || p >= lHi) continue;
      const v = spotBook.pulled(p, now);
      if (Math.abs(v) < 1e-9) continue;
      const k = Math.floor(p / lStep);
      lPull.set(k, (lPull.get(k) || 0) + (p * v) / 1e6);
    }
  }

  const ladderRows = [];
  const centerK = Math.floor(curF / lStep);
  for (let offset = lHalf; offset >= -lHalf; offset--) {
    const k = centerK + offset;
    const px = roundSig(k * lStep, 5);
    const bidM = roundSig(lBid.get(k) || 0, 3);
    const askM = roundSig(lAsk.get(k) || 0, 3);
    const soldM = roundSig(lSold.get(k) || 0, 3);
    const boughtM = roundSig(lBought.get(k) || 0, 3);
    const volM = roundSig(soldM + boughtM, 3);
    ladderRows.push({
      price: px,
      label: fmtBucketLabel(px, lStep),
      isMid: offset === 0,
      bidM,
      askM,
      soldM,
      boughtM,
      volM,
      buyShare: volM > 0 ? boughtM / volM : 0.5,
      pullM: roundSig(lPull.get(k) || 0, 3),
    });
  }

  return {
    symbol,
    perpSource,
    spotDegraded,
    curFut: roundPx(curF, curF),
    curSpot: roundPx(curS, curS),
    step: macroStep,
    ladderStep: lStep,
    spotCoverage: coverageInfo(spotOb, curS, deepSpotTs, now, spotDegraded),
    futCoverage: coverageInfo(futOb, curF, deepFutTs, now, false),
    snapshotCount: snapshots.length,
    rows,
    ladderRows,
    imbalance: {
      spot5pct: imb(spotOb, curS, 0.05),
      spot05pct: imb(spotOb, curS, 0.005),
      fut02pct: imb(futOb, curF, perpSource === 'HL' ? 0.01 : 0.002),
      fut05pct: imb(futOb, curF, 0.005),
    },
  };
}

/**
 * Clean-room port of Tradoor's LiveFeed (`crates/core/src/live.rs`).
 * Folds trades into the forming bar between kline snapshots while guaranteeing
 * a stale kline snapshot never rewinds close or volume past trades already seen.
 */
export class LiveCandleFeed {
  constructor(intervalMs) {
    this.intervalMs = Number(intervalMs) || 300_000;
    this.bar = null;
    this.lastTradeId = -1;
  }

  seed(bar) {
    if (!bar || !Number.isFinite(bar.time) || !Number.isFinite(bar.close)) return null;
    this.bar = {
      time: Math.trunc(bar.time),
      open: Number(bar.open),
      high: Number(bar.high),
      low: Number(bar.low),
      close: Number(bar.close),
      volume: Number(bar.volume || 0),
      closed: Boolean(bar.closed),
    };
    this.lastTradeId = -1;
    return this.bar;
  }

  applyKline({ time, open, high, low, close, volume, lastTradeId = -1, closed = false }) {
    const t = Math.trunc(Number(time));
    const o = Number(open);
    const h = Number(high);
    const l = Number(low);
    const c = Number(close);
    const v = Number(volume || 0);
    if (![t, o, h, l, c].every(Number.isFinite)) return null;

    const tid = Number.isFinite(lastTradeId) ? lastTradeId : -1;
    const prev = this.bar;
    if (prev && t < prev.time) return null;

    if (prev && t === prev.time && tid >= 0 && tid < this.lastTradeId) {
      // Stale snapshot from before trades we already folded: widen H/L and fix open,
      // never rewind close or volume.
      this.bar = {
        time: t,
        open: o,
        high: Math.max(h, prev.high),
        low: Math.min(l, prev.low),
        close: prev.close,
        volume: Math.max(v, prev.volume),
        closed: Boolean(closed),
      };
    } else {
      this.bar = {
        time: t,
        open: o,
        high: h,
        low: l,
        close: c,
        volume: v,
        closed: Boolean(closed),
      };
      if (tid > this.lastTradeId) this.lastTradeId = tid;
    }
    return this.bar;
  }

  applyTrade(time, price, qty = 0, tradeId = -1) {
    const prev = this.bar;
    if (!prev) return null;
    const t = Math.trunc(Number(time));
    const px = Number(price);
    const sz = Number.isFinite(Number(qty)) ? Number(qty) : 0;
    if (!Number.isFinite(t) || !Number.isFinite(px) || px <= 0) return null;

    const end = prev.time + this.intervalMs;
    if (t < prev.time) return null;
    if (t >= end) {
      // Never invent an open across a multi-bar gap.
      if (t >= end + this.intervalMs) return null;
      this.bar = {
        time: end,
        open: px,
        high: px,
        low: px,
        close: px,
        volume: sz,
        closed: false,
      };
    } else {
      if (prev.closed) return null;
      this.bar = {
        time: prev.time,
        open: prev.open,
        high: Math.max(prev.high, px),
        low: Math.min(prev.low, px),
        close: px,
        volume: prev.volume + sz,
        closed: false,
      };
    }

    const tid = Number(tradeId);
    if (Number.isFinite(tid) && tid > this.lastTradeId) this.lastTradeId = tid;
    return this.bar;
  }
}

/**
 * Parse Binance Futures `forceOrder` event (`S === 'SELL'` closes a long).
 */
export function parseBinanceForceOrder(msg, targetSymbol = null) {
  if (!msg || msg.e !== 'forceOrder' || !msg.o) return null;
  const o = msg.o;
  const symbol = String(o.s || '').toUpperCase();
  if (!symbol || (targetSymbol && symbol !== String(targetSymbol).toUpperCase())) return null;
  const ap = Number(o.ap);
  const p = Number(o.p);
  const price = Number.isFinite(ap) && ap > 0 ? ap : p;
  const qty = Number(o.q);
  const ts = Math.trunc(Number(o.T || msg.E || Date.now()));
  if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return null;
  return {
    venue: 'BN',
    symbol,
    isLongLiq: o.S === 'SELL',
    price,
    qty,
    usd: price * qty,
    ts,
  };
}

/**
 * Parse Bybit V5 `allLiquidation.<SYM>` batch (`S === 'Buy'` is the closed long position).
 */
export function parseBybitLiquidation(msg, targetSymbol = null) {
  if (!msg || typeof msg.topic !== 'string' || !msg.topic.startsWith('allLiquidation.')) {
    return [];
  }
  if (!Array.isArray(msg.data)) return [];
  const want = targetSymbol ? String(targetSymbol).toUpperCase() : null;
  const out = [];
  for (const row of msg.data) {
    const symbol = String(row.s || '').toUpperCase();
    if (!symbol || (want && symbol !== want)) continue;
    const price = Number(row.p);
    const qty = Number(row.v);
    const ts = Math.trunc(Number(row.T || msg.ts || Date.now()));
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) continue;
    out.push({
      venue: 'BYB',
      symbol,
      isLongLiq: row.S === 'Buy',
      price,
      qty,
      usd: price * qty,
      ts,
    });
  }
  return out;
}

/**
 * Rolling forced-liquidation aggregator for the active symbol.
 */
export class LiqTracker {
  constructor(cap = 60) {
    this.cap = cap;
    this.longUsd = 0;
    this.shortUsd = 0;
    this.count = 0;
    this.events = [];
    this.version = 0;
  }

  push(ev) {
    if (!ev || !Number.isFinite(ev.usd) || ev.usd <= 0) return;
    if (ev.isLongLiq) this.longUsd += ev.usd;
    else this.shortUsd += ev.usd;
    this.count += 1;
    this.events.unshift(ev);
    if (this.events.length > this.cap) this.events.length = this.cap;
    this.version += 1;
  }

  reset() {
    this.longUsd = 0;
    this.shortUsd = 0;
    this.count = 0;
    this.events = [];
    this.version += 1;
  }
}
