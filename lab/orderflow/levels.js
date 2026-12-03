// Evidence-based real-time Support/Resistance, LVN, and Order-Flow Confluence Engine.
// Pure ES module port of levels_engine.py for browser & Node.js verification.

export function roundPx(px, refPx) {
  const dec = refPx < 200 ? 3 : 2;
  return Number(Number(px).toFixed(dec));
}

function roundPct(v) {
  return Number(Number(v).toFixed(2));
}

function assetFamily(symbol) {
  const s = String(symbol || '').toUpperCase();
  if (s.startsWith('ETH')) return 'ETH';
  if (s.startsWith('BTC')) return 'BTC';
  if (s.startsWith('HYPE')) return 'HYPE';
  return 'OTHER';
}

export function roundStepsFor(symbol, curPx) {
  const fam = assetFamily(symbol);
  if (fam === 'ETH') return curPx >= 500 ? [100, 50] : [50, 25];
  if (fam === 'BTC') return curPx >= 5000 ? [2500, 1000] : [1000, 500];
  if (fam === 'HYPE') return curPx >= 10 ? [5, 2, 1] : [2, 1, 0.5];
  const mag = 10 ** Math.max(-2, Math.floor(Math.log10(Math.max(curPx, 1e-6))) - 1);
  return [mag * 5, mag * 2, mag];
}

export function quantile(values, q) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function mean(arr) {
  if (!arr.length) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

function median(arr) {
  if (!arr.length) return 0;
  return quantile(arr, 0.5);
}

function normalizeBar(b) {
  const o = Number(b.o ?? b.open);
  const h = Number(b.h ?? b.high);
  const l = Number(b.l ?? b.low);
  const c = Number(b.c ?? b.close);
  const v = Number(b.v ?? b.volume ?? 0);
  const qvRaw = Number(b.qv ?? b.quoteVolume ?? 0);
  const qv = qvRaw > 0 ? qvRaw : v * c;
  const t = Number(b.t ?? b.time ?? 0);
  let delta = Number.isFinite(Number(b.delta)) ? Number(b.delta) : null;
  if (delta === null && Number.isFinite(Number(b.takerBuyQuote))) {
    delta = 2 * Number(b.takerBuyQuote) - qv;
  }
  return { t, o, h, l, c, v, qv, delta };
}

export function computeWilderAtrEma(bars, atrN = 14, emaN = 50) {
  const n = bars.length;
  if (n === 0) return { atr: 0, ema: 0 };
  if (n === 1) {
    return {
      atr: Math.max(bars[0].h - bars[0].l, bars[0].c * 0.02),
      ema: bars[0].c,
    };
  }

  const trs = new Float64Array(n);
  trs[0] = Math.max(bars[0].h - bars[0].l, 0);
  for (let i = 1; i < n; i++) {
    const prevC = bars[i - 1].c;
    trs[i] = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - prevC),
      Math.abs(bars[i].l - prevC),
    );
  }

  const effAtrN = Math.min(atrN, n - 1);
  let atrSum = 0;
  for (let i = 1; i <= effAtrN; i++) atrSum += trs[i];
  let curAtr = atrSum / effAtrN;
  for (let i = effAtrN + 1; i < n; i++) {
    curAtr = (curAtr * (effAtrN - 1) + trs[i]) / effAtrN;
  }

  const effEmaN = Math.min(emaN, n);
  const k = 2 / (effEmaN + 1);
  let emaSum = 0;
  for (let i = 0; i < effEmaN; i++) emaSum += bars[i].c;
  let curEma = emaSum / effEmaN;
  for (let i = effEmaN; i < n; i++) {
    curEma = bars[i].c * k + curEma * (1 - k);
  }

  return {
    atr: Math.max(curAtr, bars[n - 1].c * 0.005),
    ema: curEma,
  };
}

export function allocateVpvrBodyDecay(
  bars,
  lookback,
  binW,
  { decayHl = 60, bodyWeight = 0.7 } = {},
) {
  const n = bars.length;
  const tEnd = n - 1;
  const i0 = Math.max(0, n - lookback);
  const bins = new Map();
  let minL = Infinity;
  let maxH = -Infinity;

  for (let i = i0; i < n; i++) {
    const b = bars[i];
    if (b.l < minL) minL = b.l;
    if (b.h > maxH) maxH = b.h;
    const w = decayHl > 0 ? 0.5 ** ((tEnd - i) / decayHl) : 1;
    const vol = Math.max(b.qv || 0, 0) * w;
    if (vol <= 0) continue;

    const rShare = vol * (1 - bodyWeight);
    const b0 = Math.floor(b.l / binW);
    const b1 = Math.floor(b.h / binW);
    const nb = Math.max(1, b1 - b0 + 1);
    const per = rShare / nb;
    for (let bi = b0; bi <= b1; bi++) {
      bins.set(bi, (bins.get(bi) || 0) + per);
    }

    if (bodyWeight > 0) {
      const blo = Math.min(b.o, b.c);
      const bhi = Math.max(b.o, b.c);
      const bb0 = Math.floor(blo / binW);
      const bb1 = Math.floor(bhi / binW);
      const bnb = Math.max(1, bb1 - bb0 + 1);
      const bper = (vol * bodyWeight) / bnb;
      for (let bi = bb0; bi <= bb1; bi++) {
        bins.set(bi, (bins.get(bi) || 0) + bper);
      }
    }
  }

  return { bins, minL, maxH };
}

export function findLocalHvnPeaks(
  bins,
  binW,
  loBound,
  hiBound,
  { minQuantile = 0.25, localWindowQuantile = false } = {},
) {
  const b0 = Math.floor(loBound / binW);
  const b1 = Math.floor(hiBound / binW);
  const posVals = [];
  if (localWindowQuantile) {
    for (let bi = b0; bi <= b1; bi++) {
      const v = bins.get(bi) || 0;
      if (v > 0) posVals.push(v);
    }
  } else {
    for (const v of bins.values()) {
      if (v > 0) posVals.push(v);
    }
  }
  if (!posVals.length) return [];

  const thresh = posVals.length >= 4 ? quantile(posVals, minQuantile) : 0;
  const p95 = Math.max(quantile(posVals, 0.95), 1e-12);

  const peaks = [];
  for (let bi = b0; bi <= b1; bi++) {
    const v = bins.get(bi) || 0;
    if (v <= 0 || v < thresh) continue;
    if (v >= (bins.get(bi - 1) || 0) && v >= (bins.get(bi + 1) || 0)) {
      const px = (bi + 0.5) * binW;
      if (px >= loBound && px <= hiBound) {
        peaks.push([px, Math.min(1.3, v / p95)]);
      }
    }
  }

  let bestBi = null;
  let bestV = -1;
  for (let bi = b0; bi <= b1; bi++) {
    const px = (bi + 0.5) * binW;
    const v = bins.get(bi) || 0;
    if (px >= loBound && px <= hiBound && v > bestV) {
      bestV = v;
      bestBi = bi;
    }
  }
  if (bestBi !== null && bestV > 0) {
    const topPx = (bestBi + 0.5) * binW;
    if (!peaks.some(([px]) => Math.abs(px - topPx) <= binW * 0.6)) {
      peaks.push([topPx, Math.min(1.0, bestV / p95)]);
    }
  }

  peaks.sort((a, b) => b[1] - a[1]);
  return peaks;
}

export function detectLvnZone(bars, curPx, atr1d) {
  if (!bars || bars.length < 30 || atr1d <= 0) return null;
  const binW = Math.max(0.22 * atr1d, 1e-6);
  const { bins, minL: min180, maxH: max180 } = allocateVpvrBodyDecay(bars, 180, binW, {
    decayHl: 60,
    bodyWeight: 0.7,
  });
  if (!Number.isFinite(min180) || !Number.isFinite(max180)) return null;

  const bMin = Math.floor(min180 / binW);
  const bMax = Math.floor(max180 / binW);
  const posVals = [];
  for (let bi = bMin; bi <= bMax; bi++) {
    const v = bins.get(bi) || 0;
    if (v > 0) posVals.push(v);
  }
  if (posVals.length < 8) return null;

  const q25 = quantile(posVals, 0.25);
  const meanV = Math.max(mean(posVals), 1e-12);

  const searchLo = Math.max(min180 + binW, curPx - 6 * atr1d);
  const searchHi = curPx - 0.35 * atr1d;
  if (searchHi <= searchLo) return null;

  const s0 = Math.floor(searchLo / binW);
  const s1 = Math.floor(searchHi / binW);

  const runs = [];
  let curRun = [];
  for (let bi = s0; bi <= s1; bi++) {
    const v = bins.get(bi) || 0;
    if (v <= q25) {
      curRun.push(bi);
    } else if (curRun.length) {
      runs.push(curRun);
      curRun = [];
    }
  }
  if (curRun.length) runs.push(curRun);

  const multi = runs.filter((r) => r.length >= 2);
  const chosenPool = multi.length ? multi : runs;
  if (!chosenPool.length) return null;

  const runScore = (run) => {
    const midPx = (run[0] + run[run.length - 1] + 1) * 0.5 * binW;
    const avgV = mean(run.map((b) => bins.get(b) || 0));
    const sparsity = Math.max(0.05, 1 - avgV / meanV);
    const widthBonus = Math.min(6, run.length);
    const distAtr = Math.abs(curPx - midPx) / Math.max(atr1d, 1e-9);
    const prox = 1 / (1 + 0.22 * distAtr);
    return widthBonus * sparsity * prox;
  };

  let bestRun = chosenPool[0];
  let bestScore = runScore(bestRun);
  for (let i = 1; i < chosenPool.length; i++) {
    const sc = runScore(chosenPool[i]);
    if (sc > bestScore) {
      bestScore = sc;
      bestRun = chosenPool[i];
    }
  }

  const lo = Math.max(1e-9, bestRun[0] * binW);
  const hi = Math.min(curPx - 0.15 * atr1d, (bestRun[bestRun.length - 1] + 1) * binW);
  if (hi <= lo) return null;
  const mid = 0.5 * (lo + hi);
  return {
    lo: roundPx(lo, curPx),
    hi: roundPx(hi, curPx),
    mid: roundPx(mid, curPx),
    distPct: roundPct(((mid - curPx) / curPx) * 100),
    bins: bestRun.length,
    tag: 'Q25 Volume Gap',
  };
}

export function findCausalPivots(bars, left = 5, right = 5) {
  const n = bars.length;
  const tEnd = n - 1;
  const out = [];
  const i0 = Math.max(left, n - 365);
  for (let i = i0; i < n - right; i++) {
    if (i + right > tEnd) continue;
    const val = bars[i].l;
    let isMin = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j !== i && bars[j].l < val) {
        isMin = false;
        break;
      }
    }
    if (isMin) out.push(val);
  }
  return out;
}

export function compute1hSignals(perp1hBars, spot1hBars, curPx, atr1d) {
  let absPeaks = [];
  let spotPeaks = [];
  let tactical = null;

  const pNorm = Array.isArray(perp1hBars) ? perp1hBars.map(normalizeBar) : [];
  if (pNorm.length >= 24) {
    const { atr: atr1h } = computeWilderAtrEma(pNorm, 14, 50);
    const binW1h = Math.max(0.35 * atr1h, 0.08 * atr1d, 1e-6);
    const binsAbs = new Map();
    const nP = pNorm.length;
    const tEnd = nP - 1;
    for (let i = 0; i < nP; i++) {
      const b = pNorm[i];
      const rng = b.h - b.l;
      if (rng <= 1e-12 || b.delta === null) continue;
      const closePos = (b.c - b.l) / rng;
      if (b.delta < 0 && closePos >= 0.5) {
        const w = Math.abs(b.delta) * closePos * 0.5 ** ((tEnd - i) / 48);
        const absHi = Math.max(b.o, b.c);
        const b0 = Math.floor(b.l / binW1h);
        const b1 = Math.floor(absHi / binW1h);
        const nb = Math.max(1, b1 - b0 + 1);
        const per = w / nb;
        for (let bi = b0; bi <= b1; bi++) {
          binsAbs.set(bi, (binsAbs.get(bi) || 0) + per);
        }
      }
    }

    const loScan = Math.max(1e-9, curPx - 5.5 * atr1d);
    const hiScan = curPx + 2.0 * atr1d;
    const rawAbs = findLocalHvnPeaks(binsAbs, binW1h, loScan, hiScan, { minQuantile: 0.45 });
    absPeaks = rawAbs.map(([px]) => px);

    const nearAbs = rawAbs.filter(([px]) => Math.abs(px - curPx) <= 1.2 * atr1d);
    if (nearAbs.length) {
      nearAbs.sort((a, b) => {
        const wa = a[1] * (a[0] <= curPx ? 1.15 : 0.9);
        const wb = b[1] * (b[0] <= curPx ? 1.15 : 0.9);
        if (wb !== wa) return wb - wa;
        return Math.abs(a[0] - curPx) - Math.abs(b[0] - curPx);
      });
      const [tPx, tSt] = nearAbs[0];
      tactical = {
        price: roundPx(tPx, curPx),
        strength: Number(tSt.toFixed(2)),
        distPct: roundPct(((tPx - curPx) / curPx) * 100),
        side: tPx <= curPx ? 'support' : 'overhead',
        tag: '1H Passive Bid',
      };
    }
  }

  const sNorm = Array.isArray(spot1hBars) ? spot1hBars.map(normalizeBar) : [];
  if (sNorm.length >= 24) {
    const { atr: atrS1h } = computeWilderAtrEma(sNorm, 14, 50);
    const binWs = Math.max(0.35 * atrS1h, 0.08 * atr1d, 1e-6);
    const { bins: sBins, minL: minS, maxH: maxS } = allocateVpvrBodyDecay(sNorm, 400, binWs, {
      decayHl: 48,
      bodyWeight: 0.7,
    });
    if (Number.isFinite(minS) && Number.isFinite(maxS)) {
      const rawSpot = findLocalHvnPeaks(
        sBins,
        binWs,
        Math.max(minS, curPx - 5.5 * atr1d),
        Math.min(maxS, curPx + 5.5 * atr1d),
        { minQuantile: 0.55 },
      );
      spotPeaks = rawSpot.map(([px]) => px);
    }
  }

  return { absPeaks, spotPeaks, tactical };
}

export function extractPersistentDomWalls(domData, curPx) {
  if (!domData || !Array.isArray(domData.rows)) return { bidWalls: [], askWalls: [] };
  const rows = domData.rows;
  const step = Number(domData.step || 0);
  const bidTotals = rows.map((r) => Number(r.spotBidM || 0) + Number(r.futBidM || 0)).filter((x) => x > 0);
  const askTotals = rows.map((r) => Number(r.spotAskM || 0) + Number(r.futAskM || 0)).filter((x) => x > 0);
  const medB = median(bidTotals);
  const medA = median(askTotals);

  const bidWalls = [];
  const askWalls = [];
  for (const r of rows) {
    const px = Number(r.price || 0);
    if (px <= 0) continue;
    const midPx = px + 0.5 * step;
    const totB = Number(r.spotBidM || 0) + Number(r.futBidM || 0);
    const totA = Number(r.spotAskM || 0) + Number(r.futAskM || 0);
    const bPers = Number(r.bidPersist || 0);
    const aPers = Number(r.askPersist || 0);
    if (bPers >= 0.5 && totB > Math.max(0.05, medB * 1.15) && midPx < curPx) {
      bidWalls.push(midPx);
    }
    if (aPers >= 0.5 && totA > Math.max(0.05, medA * 1.15) && midPx > curPx) {
      askWalls.push(midPx);
    }
  }
  return { bidWalls, askWalls };
}

function selectBandZones(candidates, { side, curPx, atr1d, maxCount }) {
  const minSep = Math.max(0.45 * atr1d, curPx * 0.008);
  const ranked = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Math.abs(a.mid - curPx) - Math.abs(b.mid - curPx);
  });

  const picked = [];
  for (const cand of ranked) {
    if (picked.some((p) => Math.abs(cand.mid - p.mid) < minSep)) continue;
    picked.push(cand);
    if (picked.length >= maxCount) break;
  }

  if (side === 'support') {
    picked.sort((a, b) => b.mid - a.mid); // S1 > S2 > S3
  } else {
    picked.sort((a, b) => a.mid - b.mid); // R1 < R2
  }
  const prefix = side === 'support' ? 'S' : 'R';

  return picked.map((item, idx) => ({
    label: `${prefix}${idx + 1}`,
    lo: roundPx(item.lo, curPx),
    hi: roundPx(item.hi, curPx),
    mid: roundPx(item.mid, curPx),
    distPct: roundPct(((item.mid - curPx) / curPx) * 100),
    score: Math.round(Math.min(100, item.score)),
    tags: [...item.tags],
    summary: item.tags.join(' + '),
  }));
}

export function computeLevels({
  symbol,
  curPx,
  dailyBars = [],
  vpvrSource = 'hl:1D',
  perp1hBars = [],
  spot1hBars = [],
  domData = null,
}) {
  const t0 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
  const sym = String(symbol || '').toUpperCase();
  if (!Number.isFinite(curPx) || curPx <= 0) {
    throw new Error(`Invalid current price curPx=${curPx} for ${sym}`);
  }

  const bars = (dailyBars || []).slice(-730).map(normalizeBar);
  if (bars.length > 0) {
    const last = { ...bars[bars.length - 1] };
    last.c = curPx;
    last.h = Math.max(last.h, curPx);
    last.l = Math.min(last.l, curPx);
    bars[bars.length - 1] = last;
  }

  let atr1d;
  let ema50;
  if (bars.length < 5) {
    atr1d = curPx * 0.04;
    ema50 = curPx;
  } else {
    const res = computeWilderAtrEma(bars, 14, 50);
    atr1d = res.atr;
    ema50 = res.ema;
  }

  const ema50DistPct = ((curPx - ema50) / Math.max(ema50, 1e-9)) * 100;
  const uptrend = curPx >= ema50;
  const regime = uptrend ? 'UPTREND' : 'DOWNTREND';
  const sign = ema50DistPct >= 0 ? '+' : '';
  const regimeNote = `${uptrend ? 'Bullish' : 'Bearish'} · Close ${sign}${ema50DistPct.toFixed(2)}% vs EMA50`;

  const binW = Math.max(0.22 * atr1d, 1e-6);
  let { bins: bins365, minL: min365, maxH: max365 } = allocateVpvrBodyDecay(bars, 365, binW, {
    decayHl: 60,
    bodyWeight: 0.7,
  });
  if (!bars.length) {
    min365 = curPx * 0.7;
    max365 = curPx * 1.3;
  }

  const roundSteps = roundStepsFor(sym, curPx);
  const majorStep = roundSteps[0];
  const minorStep = roundSteps[roundSteps.length - 1];

  const { absPeaks, spotPeaks, tactical: tacticalAbsorption } = compute1hSignals(
    perp1hBars,
    spot1hBars,
    curPx,
    atr1d,
  );
  const causalPivots = findCausalPivots(bars, 5, 5);
  const { bidWalls: domBidWalls, askWalls: domAskWalls } = extractPersistentDomWalls(domData, curPx);

  const halfBand = Math.max(0.2 * atr1d, curPx * 0.004);
  const roundTol = Math.max(0.3 * atr1d, minorStep * 0.25);
  const ofTol = Math.max(0.35 * atr1d, curPx * 0.006);
  const pivotTol = Math.max(0.35 * atr1d, curPx * 0.006);

  const enrichCandidate = (midPx, baseScore, baseTag, side) => {
    let score = baseScore;
    const tags = [baseTag];
    let lo = midPx - halfBand;
    let hi = midPx + halfBand;
    if (side === 'support') {
      hi = Math.min(hi, curPx - Math.max(0.02 * atr1d, curPx * 0.001));
      lo = Math.min(lo, hi - Math.max(0.1 * atr1d, curPx * 0.002));
    } else {
      lo = Math.max(lo, curPx + Math.max(0.02 * atr1d, curPx * 0.001));
      hi = Math.max(hi, lo + Math.max(0.1 * atr1d, curPx * 0.002));
    }

    let roundHit = false;
    for (const step of roundSteps) {
      const nearest = Math.round(midPx / step) * step;
      if (Math.abs(midPx - nearest) <= roundTol) {
        roundHit = true;
        break;
      }
    }
    if (roundHit && !tags.includes('Round Level')) {
      score += 15;
      tags.push('Round Level');
    }

    if (absPeaks.some((p) => Math.abs(midPx - p) <= ofTol)) {
      score += 15;
      tags.push('1H Absorption');
    }
    if (spotPeaks.some((p) => Math.abs(midPx - p) <= ofTol)) {
      score += 15;
      tags.push('Spot HVN');
    }

    if (side === 'support' && domBidWalls.some((p) => Math.abs(midPx - p) <= ofTol)) {
      score += 15;
      tags.push('Bid Wall');
    }
    if (side === 'resistance' && domAskWalls.some((p) => Math.abs(midPx - p) <= ofTol)) {
      score += 15;
      tags.push('Ask Wall');
    }

    if (side === 'support' && causalPivots.some((p) => Math.abs(midPx - p) <= pivotTol)) {
      tags.push('Sweep Risk');
      if (!uptrend) score -= 3;
    }

    const distAtr = Math.abs(midPx - curPx) / Math.max(atr1d, 1e-9);
    score += Math.max(0, 6 - 1.2 * distAtr);

    return {
      lo: Math.max(1e-9, lo),
      hi: Math.max(1e-9, hi),
      mid: midPx,
      score,
      tags,
    };
  };

  const { bins: bins730, minL: min730, maxH: max730 } = allocateVpvrBodyDecay(bars, 730, binW, {
    decayHl: 180,
    bodyWeight: 0.7,
  });

  // Support candidates below current price
  const supMinHist = Number.isFinite(min730) ? Math.min(min365, min730) : min365;
  const supLo = Math.max(1e-9, Math.max(supMinHist * 0.96, curPx - 6.5 * atr1d));
  const supHi = Math.max(supLo + binW, curPx - 0.16 * atr1d);
  const supPeaks365 = findLocalHvnPeaks(bins365, binW, supLo, supHi, {
    minQuantile: 0.2,
    localWindowQuantile: true,
  });
  const supPeaks730 = findLocalHvnPeaks(bins730, binW, supLo, supHi, {
    minQuantile: 0.2,
    localWindowQuantile: true,
  });

  const supCands = supPeaks365.slice(0, 12).map(([px, st]) => enrichCandidate(px, 48 + 30 * st, 'VPVR HVN', 'support'));
  for (const [px, st] of supPeaks730.slice(0, 10)) {
    if (!supCands.some((c) => Math.abs(px - c.mid) < 0.35 * atr1d)) {
      supCands.push(enrichCandidate(px, 42 + 24 * st, 'VPVR HVN', 'support'));
    }
  }

  const rSupLo = Math.max(1e-9, curPx - 5 * atr1d);
  const rSupHi = curPx - 0.2 * atr1d;
  if (rSupHi > rSupLo) {
    const kStart = Math.floor(rSupHi / minorStep);
    const kEnd = Math.max(1, Math.ceil(rSupLo / minorStep));
    for (let k = kStart; k >= kEnd; k--) {
      const lvl = k * minorStep;
      if (lvl >= rSupLo && lvl <= rSupHi) {
        const isMajor = Math.abs(lvl / majorStep - Math.round(lvl / majorStep)) < 1e-6;
        supCands.push(enrichCandidate(lvl, isMajor ? 40 : 35, 'Round Level', 'support'));
      }
    }
  }

  // Resistance candidates above current price
  const resMaxHist = Number.isFinite(max730) ? Math.max(max365, max730) : max365;
  const resLo = curPx + 0.16 * atr1d;
  const resHi = Math.max(resLo + binW, Math.min(resMaxHist * 1.05, curPx + 6.5 * atr1d));
  const resPeaks365 = findLocalHvnPeaks(bins365, binW, resLo, resHi, {
    minQuantile: 0.2,
    localWindowQuantile: true,
  });
  const resPeaks730 = findLocalHvnPeaks(bins730, binW, resLo, resHi, {
    minQuantile: 0.2,
    localWindowQuantile: true,
  });

  const resCands = resPeaks365.slice(0, 10).map(([px, st]) => enrichCandidate(px, 48 + 30 * st, 'VPVR HVN', 'resistance'));
  for (const [px, st] of resPeaks730.slice(0, 8)) {
    if (!resCands.some((c) => Math.abs(px - c.mid) < 0.35 * atr1d)) {
      resCands.push(enrichCandidate(px, 42 + 24 * st, 'VPVR HVN', 'resistance'));
    }
  }

  const rResLo = curPx + 0.25 * atr1d;
  const rResHi = curPx + 5 * atr1d;
  const kResStart = Math.ceil(rResLo / minorStep);
  const kResEnd = Math.floor(rResHi / minorStep);
  for (let k = kResStart; k <= kResEnd; k++) {
    const lvl = k * minorStep;
    if (lvl >= rResLo && lvl <= rResHi) {
      const isMajor = Math.abs(lvl / majorStep - Math.round(lvl / majorStep)) < 1e-6;
      resCands.push(enrichCandidate(lvl, isMajor ? 40 : 35, 'Round Level', 'resistance'));
    }
  }

  const supports = selectBandZones(supCands, { side: 'support', curPx, atr1d, maxCount: 3 });
  const resistances = selectBandZones(resCands, { side: 'resistance', curPx, atr1d, maxCount: 2 });
  const lvn = detectLvnZone(bars, curPx, atr1d);
  const t1 = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();

  return {
    symbol: sym,
    curPx: roundPx(curPx, curPx),
    atr1d: roundPx(atr1d, curPx),
    ema50: roundPx(ema50, curPx),
    ema50DistPct: roundPct(ema50DistPct),
    regime,
    regimeNote,
    vpvrSource,
    supports,
    resistances,
    lvn,
    tacticalAbsorption,
    computeMs: Number(Math.max(0, t1 - t0).toFixed(2)),
    computedAtMs: Date.now(),
  };
}
