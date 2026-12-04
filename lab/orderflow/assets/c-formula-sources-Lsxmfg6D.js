var e=`// Average True Range
// How far price travels in a bar, counting a gap from the close before it,
// averaged Wilder's way over \`length\` bars.
pane own
input length = 14 min 2 max 1000 "Length"
range = bar == 0 ? high - low : max(high - low, abs(high - close[1]), abs(low - close[1]))
plot(rma(range, length), "ATR", red)
`,t=`// Anchored VWAP: since the session, the week, the month and the year opened
// The average price paid since each began: each bar's typical price (high + low
// + close) / 3, weighted by its volume. The session line only where bars are
// shorter than a day.

// The average since \`fresh\` was last true: its sums kept by each call, bar to bar.
fn vwapSince(fresh) {
  state volumeSum = 0
  state priceSum = 0
  if fresh {
    volumeSum = 0
    priceSum = 0
  }
  volumeSum = volumeSum + volume
  priceSum = priceSum + hlc3 * volume
  return volumeSum > 0 ? priceSum / volumeSum : na
}

session = vwapSince(changed(day))
plot(interval < 86400000 ? session : na, "Session", #2962ff, 1)
plot(vwapSince(changed(week)), "Weekly", #ffa726, 2)
plot(vwapSince(changed(month)), "Monthly", #e040fb, 2)
plot(vwapSince(changed(year)), "Yearly", #e8e8e8, 2)
`,n=`// Bollinger Bands
// A simple average, with a band on each side as far as \`mult\` standard
// deviations of the closes around it. Narrow bands are the quiet before a move.
input length = 20 min 2 max 1000 "Length"
input mult = 2 min 0.1 max 10 step 0.1 "Multiplier"
basis = sma(close, length)
spread = mult * stdev(close, length)
plot(basis + spread, "Upper", blue)
plot(basis, "Basis", orange)
plot(basis - spread, "Lower", blue)
fill("Upper", "Lower", blue)
`,r=`// Cumulative Volume Delta
// What market buyers took less what market sellers did, added up bar by bar.
// Exact where the exchange reports its buyers, as Binance does; elsewhere each
// bar is estimated from where it closed in its range. It starts again from zero
// as the chosen period turns over: a session is a UTC day.
pane own
input reset = "None" from "None", "Session", "Week", "Month", "Year", "Quarter" "Reset"
input smoothing = false "EMA of it"
input length = 14 min 1 max 1000 "EMA length"
period = reset == "Session" ? day : reset == "Week" ? week : reset == "Month" ? month : reset == "Year" ? year : reset == "Quarter" ? floor(month / 3) : 0
total = cvd(changed(period))
average = ema(total, length)
hline(0, "Zero", gray)
plot(total, "CVD", blue)
plot(smoothing ? average : na, "EMA", orange)
`,i=`// Exponential Moving Average
// It starts at the simple average of the first \`length\` closes. From then on,
// each close pulls it part of the way: 2 / (length + 1) of the way there.
input length = 50 min 2 max 1000 "Length"
weight = 2 / (length + 1)
start = sma(close, length)
average = isna(average[1]) ? start : weight * close + (1 - weight) * average[1]
plot(average, "EMA", blue)
`,a=`// Net Taker Flow Marks
// Bars whose net taker flow, what market buyers took less what market sellers
// did in dollars, ran past a size, marked where the bar closed: green bought,
// red sold, the dot a size larger each time the flow doubles the size. The
// native marks read the minutes the server records of the markets it follows,
// two days of them; this reads each bar's own delta, so it reaches as far back
// as the chart does, on any market. Exact where the exchange reports its
// buyers, as Binance does; elsewhere estimated from where the bar closed.
// To add another exchange's flow: delta("bybit-perp") * close("bybit-perp").
input size = 5000000 min 1000 max 10000000000 "Size of a minute, USD"
input grow = true "Grow it with the bar's minutes"
input bought = true "Bought"
input sold = true "Sold"
input buyColor = #26a69a "Bought colour"
input sellColor = #ef5350 "Sold colour"

title("Net Taker Flow Marks · " + str(size / 1000000) + "M")
minutes = max(interval / 60000, 1)
least = grow ? size * sqrt(minutes) : size
usd = delta() * close
times = abs(usd) / least
up = bought and usd > 0
down = sold and usd < 0

// One plot a size of dot: a plot's width is the same on every bar.
plot(up and times >= 1 and times < 2 ? close : na, "Bought", alpha(buyColor, 0.6), 3.5, circles)
plot(up and times >= 2 and times < 4 ? close : na, "Bought 2x", alpha(buyColor, 0.6), 5.5, circles)
plot(up and times >= 4 and times < 8 ? close : na, "Bought 4x", alpha(buyColor, 0.6), 7.5, circles)
plot(up and times >= 8 ? close : na, "Bought 8x", alpha(buyColor, 0.6), 9.5, circles)
plot(down and times >= 1 and times < 2 ? close : na, "Sold", alpha(sellColor, 0.6), 3.5, circles)
plot(down and times >= 2 and times < 4 ? close : na, "Sold 2x", alpha(sellColor, 0.6), 5.5, circles)
plot(down and times >= 4 and times < 8 ? close : na, "Sold 4x", alpha(sellColor, 0.6), 7.5, circles)
plot(down and times >= 8 ? close : na, "Sold 8x", alpha(sellColor, 0.6), 9.5, circles)
`,o=`// CVD Aggregated
// One coin's cumulative volume delta on each exchange you tick, a line each,
// and all of them added up: who is buying where. Drawn under the candles, the
// candles kept a gap above it, or in a pane of its own. Perpetuals, spot or both; the
// chart's coin or another; counted in coins or in dollars. Exact where the
// exchange reports its buyers, as Binance does; elsewhere each bar is estimated
// from where it closed in its range. An exchange that does not list the coin
// draws nothing. Each one is cvd("bybit-perp") and the like: copy this to read
// any market there is.
pane own
input kind = "Perp" from "Perp", "Spot", "Both" "Markets"
input coin = "Chart" from "Chart", "BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "HYPE", "SUI", "ADA", "LINK", "AVAX" "Coin"
input unit = "Coin" from "Coin", "USD" "Counted in"
input show = "Each" from "Each", "Total", "Both" "Show"
input reset = "None" from "None", "Session", "Week", "Month" "Reset"
input binance = true "Binance"
input bybit = true "Bybit"
input okx = true "OKX"
input bitget = true "Bitget"
input coinbase = true "Coinbase"
input hyperliquid = true "Hyperliquid"
input kraken = false "Kraken"
input gate = false "Gate"
input htx = false "HTX"
input bitfinex = false "Bitfinex"
input bitstamp = false "Bitstamp"
input bingx = false "BingX"
input blofin = false "BloFin"
input aster = false "Aster"
input deribit = false "Deribit"
input lighter = false "Lighter"
input place = "Under the candles" from "Under the candles", "Own pane" "Place"
input height = 30 min 10 max 80 "Height %"
input gap = 5 min 0 max 50 "Gap above it %"

overlay(place == "Own pane" ? na : height, gap)
// Which markets, which coin and in what, in the legend: CVD Aggregated · Spot · ETH · USD.
title("CVD Aggregated · " + kind + (coin == "Chart" ? "" : " · " + coin) + " · " + unit)

period = reset == "Session" ? day : reset == "Week" ? week : reset == "Month" ? month : 0
restart = changed(period)

// One market's delta on this bar, in coins or dollars; na where it had no bar.
fn flow(market) {
  d = delta(market)
  return unit == "USD" ? d * close(market) : d
}

// An exchange's CVD since the last reset: its perpetual's flow, its spot's or
// both; na until either has had a bar. Each market's name is written out whole,
// from the settings alone, so it is worked out once rather than on every bar,
// and an exchange not ticked costs next to nothing.
fn exchange(on, name) {
  perp = on and kind != "Spot" ? flow(name + "-perp" + (coin == "Chart" ? "" : ":" + coin)) : na
  spot = on and kind != "Perp" ? flow(name + "-spot" + (coin == "Chart" ? "" : ":" + coin)) : na
  return cum(kind == "Perp" ? perp : kind == "Spot" ? spot : isna(perp) and isna(spot) ? na : nz(perp) + nz(spot), restart)
}

cBinance = exchange(binance, "binance")
cBybit = exchange(bybit, "bybit")
cOkx = exchange(okx, "okx")
cBitget = exchange(bitget, "bitget")
cCoinbase = exchange(coinbase, "coinbase")
cHyperliquid = exchange(hyperliquid, "hyperliquid")
cKraken = exchange(kraken, "kraken")
cGate = exchange(gate, "gate")
cHtx = exchange(htx, "htx")
cBitfinex = exchange(bitfinex, "bitfinex")
cBitstamp = exchange(bitstamp, "bitstamp")
cBingx = exchange(bingx, "bingx")
cBlofin = exchange(blofin, "blofin")
cAster = exchange(aster, "aster")
cDeribit = exchange(deribit, "deribit")
cLighter = exchange(lighter, "lighter")
combined = show == "Each" ? na : nz(cBinance) + nz(cBybit) + nz(cOkx) + nz(cBitget) + nz(cCoinbase) + nz(cHyperliquid) + nz(cKraken) + nz(cGate) + nz(cHtx) + nz(cBitfinex) + nz(cBitstamp) + nz(cBingx) + nz(cBlofin) + nz(cAster) + nz(cDeribit) + nz(cLighter)

hline(0, "Zero", gray)
plot(show != "Total" ? cBinance : na, "Binance", #f0b90b)
plot(show != "Total" ? cBybit : na, "Bybit", #ff9800)
plot(show != "Total" ? cOkx : na, "OKX", #9e9e9e)
plot(show != "Total" ? cBitget : na, "Bitget", #00bcd4)
plot(show != "Total" ? cCoinbase : na, "Coinbase", #2962ff)
plot(show != "Total" ? cHyperliquid : na, "Hyperliquid", #26a69a)
plot(show != "Total" ? cKraken : na, "Kraken", #e040fb)
plot(show != "Total" ? cGate : na, "Gate", #2bb673)
plot(show != "Total" ? cHtx : na, "HTX", #1e88e5)
plot(show != "Total" ? cBitfinex : na, "Bitfinex", #16b157)
plot(show != "Total" ? cBitstamp : na, "Bitstamp", #8bc34a)
plot(show != "Total" ? cBingx : na, "BingX", #3f51b5)
plot(show != "Total" ? cBlofin : na, "BloFin", #ff5722)
plot(show != "Total" ? cAster : na, "Aster", #f48fb1)
plot(show != "Total" ? cDeribit : na, "Deribit", #4dd0e1)
plot(show != "Total" ? cLighter : na, "Lighter", #b0bec5)
plot(combined, "Total", white, 2)
`,s=`// Ichimoku Cloud
// The conversion and base lines are the middle of the range over 9 and 26 bars;
// the two leading spans are drawn 25 bars ahead, the cloud between them; and the
// lagging line is the close drawn 25 bars back.
input conversionLen = 9 min 1 max 500 "Conversion line length"
input baseLen = 26 min 1 max 500 "Base line length"
input spanBLen = 52 min 1 max 500 "Leading span B length"
input shift = 26 min 1 max 500 "Displacement"

// The middle of the highest high and the lowest low over a length.
fn donchian(length) {
  return 0.5 * highest(high, length) + 0.5 * lowest(low, length)
}

conversion = donchian(conversionLen)
base = donchian(baseLen)
leadA = 0.5 * conversion + 0.5 * base
leadB = donchian(spanBLen)
plot(conversion, "Conversion", #2962ff)
plot(base, "Base", #b71c1c)
plot(close, "Lagging", #43a047, offset = 1 - shift)
plot(leadA, "Lead A", #a5d6a7, offset = shift - 1)
plot(leadB, "Lead B", #ef9a9a, offset = shift - 1)
fill("Lead A", "Lead B", alpha(#43a047, 0.2))
`,c=`// Keltner Channels
// An exponential average, with a band on each side \`mult\` times the average
// true range away. It follows how far bars range, not where they close.
input length = 20 min 2 max 1000 "Length"
input mult = 2 min 0.1 max 10 step 0.1 "Multiplier"
input atrLength = 10 min 1 max 1000 "ATR length"
basis = ema(close, length)
spread = mult * atr(atrLength)
plot(basis + spread, "Upper", blue)
plot(basis, "Basis", blue)
plot(basis - spread, "Lower", blue)
fill("Upper", "Lower", blue)
`,l=`// Historical Key Levels: weekly, monthly and yearly opens, and Monday's range
// Each week's, month's and year's opening price as a line from the bar it opens
// on to the bar the next one opens, so past levels stay where they held; and the
// high and low of each week's Monday, run on a little ahead. UTC weeks, from Monday.

input show_WO = true "Show weekly open"
input show_MO = true "Show monthly open"
input show_YO = true "Show yearly open"
input show_Mon = true "Show Monday high and low"

input weeklyColor = #fffcbc "Weekly open colour"
input monthlyColor = #08d48c "Monthly open colour"
input yearlyColor = #ff9800 "Yearly open colour"
input mondayColor = rgb(207, 207, 207) "Monday high and low colour"

input lineWidth = 1 min 1 max 5 "Line width"
input lineStyle = "Solid" from "Solid", "Dotted", "Dashed" "Line style"

input showLabels = true "Show price labels"
input showPriceValue = true "Show price value"
input labelSize = "Small" from "Small", "Normal", "Large" "Label size"

style = lineStyle == "Solid" ? solid : lineStyle == "Dotted" ? dotted : dashed
lsize = labelSize == "Small" ? 1 : labelSize == "Normal" ? 2 : 3

// A label's text: its tag alone, or the tag and its price.
fn labelText(tag, level) {
  return showPriceValue ? tag + " " + str(level, decimals) : tag
}

isNewWeek = changed(week)
isNewMonth = changed(month)
isNewYear = changed(year)

// ---- An open: a line from its bar to the newest, its label at the end; begun again as the next period opens.
state wLine = na
state wLabel = na
state mLine = na
state mLabel = na
state yLine = na
state yLabel = na

fn startLevel(tag, colour) {
  l = line(bar, open, bar, open, color = colour, width = lineWidth, style = style)
  return l
}

if isNewWeek and show_WO {
  wLine = startLevel("WO", weeklyColor)
  if showLabels {
    wLabel = label(bar, open, labelText("WO", open), color = na, textcolor = weeklyColor, place = right, size = lsize, box = false)
  }
}
if isNewMonth and show_MO {
  mLine = startLevel("MO", monthlyColor)
  if showLabels {
    mLabel = label(bar, open, labelText("MO", open), color = na, textcolor = monthlyColor, place = right, size = lsize, box = false)
  }
}
if isNewYear and show_YO {
  yLine = startLevel("YO", yearlyColor)
  if showLabels {
    yLabel = label(bar, open, labelText("YO", open), color = na, textcolor = yearlyColor, place = right, size = lsize, box = false)
  }
}

// Each runs on to the newest bar, its label with it, until the next period opens.
if not isNewWeek {
  set_x2(wLine, bar)
  set_x(wLabel, bar)
}
if not isNewMonth {
  set_x2(mLine, bar)
  set_x(mLabel, bar)
}
if not isNewYear {
  set_x2(yLine, bar)
  set_x(yLabel, bar)
}

// ---- Monday's high and low: worked out on Monday's bars, drawn from Monday to a few bars ahead.
state monHigh = na
state monLow = na
state monStart = na
state monHighLine = na
state monLowLine = na
state monHighLabel = na
state monLowLabel = na

if isNewWeek {
  monHigh = na
  monLow = na
  monStart = na
  delete(monHighLine)
  delete(monLowLine)
  delete(monHighLabel)
  delete(monLowLabel)
}
if dayofweek == monday {
  monHigh = isna(monHigh) ? high : max(monHigh, high)
  monLow = isna(monLow) ? low : min(monLow, low)
  monStart = isna(monStart) ? bar : monStart
}
if show_Mon and not isna(monHigh) {
  delete(monHighLine)
  delete(monLowLine)
  monHighLine = line(monStart, monHigh, bar + 7, monHigh, color = mondayColor, width = lineWidth, style = style)
  monLowLine = line(monStart, monLow, bar + 7, monLow, color = mondayColor, width = lineWidth, style = style)
  if showLabels {
    delete(monHighLabel)
    delete(monLowLabel)
    monHighLabel = label(bar + 7, monHigh, labelText("Mon H", monHigh), color = na, textcolor = mondayColor, place = right, size = lsize, box = false)
    monLowLabel = label(bar + 7, monLow, labelText("Mon L", monLow), color = na, textcolor = mondayColor, place = right, size = lsize, box = false)
  }
}
`,u=`// MACD
// The gap between a fast and a slow exponential average, its own average as
// the signal line, and the gap between those two as a histogram.
pane own
input fast = 12 min 1 max 1000 "Fast length"
input slow = 26 min 2 max 1000 "Slow length"
input signal = 9 min 1 max 1000 "Signal length"
gap = ema(close, fast) - ema(close, slow)
average = ema(gap, signal)
histogram(gap - average, "Histogram")
plot(gap, "MACD", blue)
plot(average, "Signal", orange)
`,d=`// Moon phases
// A mark over the bar a full moon falls in, and under the bar a new one does:
// the mean lunation and its seven largest corrections, after Meeus,
// Astronomical Algorithms, chapter 49. Each phase is good to a few minutes.

// The moment of lunation k, in ms: new at a whole k, full halfway to the next.
fn phaseAt(k) {
  t = k / 1236.85
  e = 1 - 0.002516 * t - 0.0000074 * t * t
  m = (2.5534 + 29.1053567 * k - 0.0000014 * t * t) * pi / 180
  moon = (201.5643 + 385.81693528 * k + 0.0107582 * t * t) * pi / 180
  f = (160.7108 + 390.67050284 * k - 0.0016118 * t * t) * pi / 180
  full = k - floor(k) > 0.25
  corrections = full ? -0.40614 * sin(moon) + 0.17302 * e * sin(m) + 0.01614 * sin(2 * moon) + 0.01043 * sin(2 * f) + 0.00734 * e * sin(moon - m) - 0.00515 * e * sin(moon + m) + 0.00209 * e * e * sin(2 * m) : -0.4072 * sin(moon) + 0.17241 * e * sin(m) + 0.01608 * sin(2 * moon) + 0.01039 * sin(2 * f) + 0.00739 * e * sin(moon - m) - 0.00514 * e * sin(moon + m) + 0.00208 * e * e * sin(2 * m)
  jd = 2451550.09766 + 29.530588861 * k + 0.00015437 * t * t + corrections
  // Dynamical time runs about 69 seconds ahead of UTC these years.
  return (jd - 2440587.5) * 86400000 - 69000
}

// The half-lunations that can fall in this bar: the one it is in, and those either side,
// worked out again only when the bar moves into the next one, some 15 days apart.
lunation = (time / 86400000 + 2440587.5 - 2451550.09766) / 29.530588861
half = floor(lunation * 2)
state lastHalf = na
state before = na
state here = na
state after = na
if isna(lastHalf) or half != lastHalf {
  lastHalf = half
  before = phaseAt((half - 1) / 2)
  here = phaseAt(half / 2)
  after = phaseAt((half + 1) / 2)
}
// An odd half-lunation is a full moon, an even one a new moon.
fullHere = false
newHere = false
for j = 0 to 2 {
  at = j == 0 ? before : j == 1 ? here : after
  if at >= time and at < time + interval {
    if (half - 1 + j) % 2 == 1 {
      fullHere = true
    } else {
      newHere = true
    }
  }
}
mark(fullHere, "", above, #f5efc8)
mark(newHere, "", below, #9aa0a6)
`,f=`// On-Balance Volume
// A bar's volume added when it closes higher than the bar before, taken away
// when it closes lower, kept as a running total: OBV rising while the price
// stalls says volume is following the buyers. With an average of it to read its
// trend against, counted in coins or in dollars.
pane own
input average = "None" from "None", "SMA", "EMA" "Average"
input length = 20 min 2 max 1000 "Average length"
input unit = "Coin" from "Coin", "USD" "Counted in"

obv = cum(sign(change(close)) * (unit == "USD" ? volume * close : volume))
smoothed = average == "SMA" ? sma(obv, length) : average == "EMA" ? ema(obv, length) : na

title("OBV" + (average == "None" ? "" : " · " + average + " " + str(length)) + (unit == "USD" ? " · USD" : ""))
plot(obv, "OBV", blue)
plot(smoothed, "Average", orange)
`,p=`// EMA 12/25 ribbon
// A fast and a slow exponential average of the close, the space between them
// shaded lime while the fast one is above and red while it is below, and a mark
// where they cross: Bull where the fast one goes above, Bear where it goes below.
input fast = 12 min 2 max 500 "Fast"
input slow = 25 min 2 max 1000 "Slow"
fastLine = ema(close, fast)
slowLine = ema(close, slow)
// Ties are bearish: equal averages shade red.
bull = fastLine > slowLine
// Each side of the ribbon twice, one copy for each way it leans, so each is shaded in its own colour.
plot(bull ? fastLine : na, "Fast, rising", na)
plot(bull ? slowLine : na, "Slow, rising", na)
plot(bull ? na : fastLine, "Fast, falling", na)
plot(bull ? na : slowLine, "Slow, falling", na)
fill("Fast, rising", "Slow, rising", alpha(lime, 0.25))
fill("Fast, falling", "Slow, falling", alpha(red, 0.25))
mark(crossover(fastLine, slowLine), "Bull", below, lime)
mark(crossunder(fastLine, slowLine), "Bear", above, red)
`,m=`// Relative Strength Index
// How the average gain of the last \`length\` bars compares with the average
// loss, on a scale of 0 to 100. The averages are Wilder's (rma).
pane own
input length = 14 min 2 max 1000 "Length"
move = change(close)
gain = rma(max(move, 0), length)
loss = rma(max(-move, 0), length)
strength = loss == 0 ? 100 : gain == 0 ? 0 : 100 - 100 / (1 + gain / loss)
plot(strength, "RSI", purple)
hline(80, "Upper", gray)
hline(20, "Lower", gray)
`,h=`// Trading sessions: Asia, London and New York
// Each day's box for each session, from its first bar to its last and from the
// high to the low traded in it. Asia 00:00 to 08:00 UTC; London 08:00 to 16:30
// and New York 09:30 to 16:00 local time, each with its summer time. Bars of an
// hour or less: a longer bar cannot say which session it traded in.

input showAsia = true "Asia"
input showLondon = true "London"
input showNewYork = true "New York"

dayMs = 86400000
// Day of the week of a moment, 0 for Sunday.
fn weekdayOf(t) {
  return (floor(t / dayMs) + 4) % 7
}
// The last Sunday of a month, and the nth.
fn lastSunday(y, m) {
  last = date(y, m + 1, 1) - dayMs
  return last - weekdayOf(last) * dayMs
}
fn nthSunday(y, m, n) {
  first = date(y, m, 1)
  return first + ((7 - weekdayOf(first)) % 7 + 7 * (n - 1)) * dayMs
}

dayStart = floor(time / dayMs) * dayMs
londonSummer = dayStart >= lastSunday(year, 3) and dayStart < lastSunday(year, 10)
newYorkSummer = dayStart >= nthSunday(year, 3, 2) and dayStart < nthSunday(year, 11, 1)
minuteOfDay = (time - dayStart) / 60000
londonShift = londonSummer ? 60 : 0
newYorkBehind = newYorkSummer ? 240 : 300
short = interval <= 3600000

// A session's box today: begun at its first bar, grown to each bar after it.
fn sessionBox(inside, name, colour) {
  state id = na
  state tag = na
  state top = na
  state bottom = na
  state begun = na
  if inside {
    if isna(begun) or begun != day {
      begun = day
      top = high
      bottom = low
      id = box(bar, high, bar, low, color = alpha(colour, 0.12), border = alpha(colour, 0.7))
      tag = label(bar, high, name, textcolor = colour, place = above, size = small, box = false)
    } else {
      top = max(top, high)
      bottom = min(bottom, low)
      set_y1(id, top)
      set_x2(id, bar)
      set_y2(id, bottom)
      set_y(tag, top)
    }
  }
}

sessionBox(short and showAsia and minuteOfDay < 480, "Asia", #e3cd2a)
sessionBox(short and showLondon and minuteOfDay >= 480 - londonShift and minuteOfDay < 990 - londonShift, "London", #c8202e)
sessionBox(short and showNewYork and minuteOfDay >= 570 + newYorkBehind and minuteOfDay < 960 + newYorkBehind, "New York", #2f5bd8)
`,g=`// Simple Moving Average
// The closes of the last \`length\` bars, added up and divided by how many.
input length = 50 min 2 max 1000 "Length"
plot(sum(close, length) / length, "SMA", blue)
`,_=`// Stochastic RSI
// Where the RSI stands between its highest and lowest of the last
// \`stochLength\` bars, from 0 to 100, smoothed into %K and again into %D.
pane own
input rsiLength = 14 min 2 max 1000 "RSI length"
input stochLength = 14 min 2 max 1000 "Stochastic length"
input kSmoothing = 3 min 1 max 100 "%K smoothing"
input dSmoothing = 3 min 1 max 100 "%D smoothing"
strength = rsi(close, rsiLength)
top = highest(strength, stochLength)
bottom = lowest(strength, stochLength)
raw = top != bottom ? 100 * (strength - bottom) / (top - bottom) : na
k = clamp(sma(raw, kSmoothing), 0, 100)
d = clamp(sma(k, dSmoothing), 0, 100)
plot(k, "%K", blue)
plot(d, "%D", orange)
hline(80, "Upper", gray)
hline(20, "Lower", gray)
`,v=`// SuperTrend
// A stop that trails price by \`mult\` average true ranges and turns to the
// other side when a close crosses it, with a mark where the trend turns.
input length = 10 min 1 max 1000 "ATR length"
input mult = 3 min 0.1 max 10 step 0.1 "Multiplier"
band = mult * atr(length)
state trend = 1
state stop = na
if trend == 1 {
  stop = isna(stop) ? hl2 - band : max(hl2 - band, stop)
  if close < stop {
    trend = -1
    stop = hl2 + band
  }
} else {
  stop = isna(stop) ? hl2 + band : min(hl2 + band, stop)
  if close > stop {
    trend = 1
    stop = hl2 - band
  }
}
turned = changed(trend)
plot(trend == 1 ? stop : na, "Long stop", green)
plot(trend == -1 ? stop : na, "Short stop", red)
mark(turned and trend == 1, "Buy", below, green)
mark(turned and trend == -1, "Sell", above, red)
`,y={ribbon:{name:`EMA 12/25 Ribbon`,source:p},volume:{name:`Volume`,source:`// Volume
// What traded in each bar, green where it closed up and red where it closed down.
// On the chart, tradoor draws it along the bottom of the price pane; as a script,
// it takes a pane of its own.
pane own
histogram(volume, "Volume", close >= open ? alpha(green, 0.6) : alpha(red, 0.6))
`},sma:{name:`Simple Moving Average`,source:g},ema:{name:`Exponential Moving Average`,source:i},bb:{name:`Bollinger Bands`,source:n},keltner:{name:`Keltner Channels`,source:c},ichimoku:{name:`Ichimoku Cloud`,source:s},rsi:{name:`Relative Strength Index`,source:m},stochrsi:{name:`Stochastic RSI`,source:_},macd:{name:`MACD`,source:u},atr:{name:`Average True Range`,source:e},volumedelta:{name:`Volume Delta`,source:`// Volume Delta
// What market buyers took less what market sellers did in each bar, green above
// zero and red below. Exact where the exchange reports its buyers, as Binance
// does; elsewhere estimated from where the bar closed in its range.
pane own
move = delta()
histogram(move, "Delta", move >= 0 ? alpha(green, 0.5) : alpha(red, 0.5))
`},cvd:{name:`Cumulative Volume Delta`,source:r},vwap:{name:`VWAP`,source:`// Volume Weighted Average Price, since the week began
// The average price paid, each bar's typical price weighted by its volume,
// with a band a standard deviation each side: about two thirds of the volume.
// For a session, a month or a year, write day, month or year for week.
input mult = 1 min 0.1 max 10 step 0.1 "Value area"
fresh = changed(week)
state volumes = 0
state prices = 0
state squares = 0
if fresh {
  volumes = 0
  prices = 0
  squares = 0
}
volumes = volumes + volume
prices = prices + hlc3 * volume
squares = squares + hlc3 * hlc3 * volume
vwap = volumes > 0 ? prices / volumes : na
spread = mult * sqrt(max(squares / volumes - vwap * vwap, 0))
plot(vwap + spread, "Value Area High", gray)
plot(vwap, "VWAP", blue)
plot(vwap - spread, "Value Area Low", gray)
fill("Value Area High", "Value Area Low", blue)
`},avwap:{name:`Anchored VWAP`,source:t},keylevels:{name:`Historical Key Levels`,source:l},swingmap:{name:`Swing Structure Map`,source:`// Range Swing Structure Map
// Confirmed swing points joined into a zigzag inside a range of time, each tagged
// HH, HL, LH or LL against the last swing of its kind, with the move's size and
// how long it took. The swing still forming is drawn dotted, coloured where its
// move is close to the average one, and a table gives the average rise and drop
// and how long each took. A swing is confirmed "Right" bars after it happens.

// ---- Range: what window is read
input startTime = date(2024, 1, 1) "Range start"
input endTime = date(2024, 1, 1) "Range end"
input showRangeBox = true "Show range boundary"
input autoExtend = true "Auto-extend range to the latest bar"

// ---- Swing detection
input leftLen = 5 min 1 max 100 "Pivot length, left"
input rightLen = 5 min 1 max 100 "Pivot length, right"

// ---- Labels
input showTag = true "Show HH/HL/LH/LL tag"
input showPct = true "Show percentage"
input showDuration = true "Show reversal duration"
input labelSize = "small" from "tiny", "small", "normal", "large" "Label size"

// ---- Live preview: the swing still forming
input showLiveSwing = true "Show live, unconfirmed swing"
input avgTolerancePct = 20 min 1 max 100 step 1 "Near-average tolerance (%)"
input liveUpColor = blue "Live up"
input liveDownColor = orange "Live down"
input nearAvgColor = yellow "Near-average colour"

// ---- Colours
input upColor = green "Up"
input downColor = red "Down"
input lineWidth = 2 min 1 max 5 "Line width"

// ---- Stats table
input showStatsBox = true "Show stats table"
input statsPos = "Top right" from "Top right", "Top left", "Bottom right", "Bottom left" "Table position"

table(statsPos)

// The range ends at the newest bar while it auto-extends.
rangeStart = startTime
rangeEnd = autoExtend ? max(endTime, time) : endTime
lsize = labelSize == "tiny" ? 0 : labelSize == "small" ? 1 : labelSize == "normal" ? 2 : 3

// ---- The swing points so far, oldest first: where, what price, a high (1) or a low (0), when
state ptBar = list()
state ptPrice = list()
state ptHigh = list()
state ptTime = list()
// The line and label that end at each point: na for the first point's line.
state legLine = list()
state legLabel = list()

// HH or LH for a high, HL or LL for a low, against the last point of its kind before \`beforeIdx\`.
fn classifyTag(isHigh, price, beforeIdx) {
  tag = isHigh == 1 ? "H" : "L"
  for k = beforeIdx - 1 to 0 by -1 {
    if ptHigh.get(k) == isHigh {
      prev = ptPrice.get(k)
      tag = isHigh == 1 ? (price > prev ? "HH" : "LH") : (price > prev ? "HL" : "LL")
      break
    }
  }
  return tag
}

// Point i's line and label drawn again: when it is first made, and when a more extreme swing replaces it.
fn renderPoint(i) {
  if legLine.size() > i {
    delete(legLine.get(i))
  }
  if legLabel.size() > i {
    delete(legLabel.get(i))
  }
  barI = ptBar.get(i)
  priceI = ptPrice.get(i)
  highI = ptHigh.get(i)
  tag = classifyTag(highI, priceI, i)
  newLine = na
  newLabel = na
  if i == 0 {
    if showTag {
      newLabel = label(barI, priceI, tag, color = highI == 1 ? upColor : downColor, textcolor = white, place = highI == 1 ? above : below, size = lsize)
    }
  } else {
    prevBar = ptBar.get(i - 1)
    prevPrice = ptPrice.get(i - 1)
    prevTime = ptTime.get(i - 1)
    isUp = priceI > prevPrice
    col = isUp ? upColor : downColor
    pct = (priceI - prevPrice) / prevPrice * 100
    newLine = line(prevBar, prevPrice, barI, priceI, color = col, width = lineWidth)
    txt = showTag ? tag : ""
    if showPct {
      pctText = (isUp ? "+" : "") + str(round(pct, 2)) + "%"
      txt = txt == "" ? pctText : txt + "\\n" + pctText
    }
    if showDuration {
      durText = duration(ptTime.get(i) - prevTime)
      txt = txt == "" ? durText : txt + "\\n" + durText
    }
    newLabel = label(barI, priceI, txt, color = col, textcolor = white, place = highI == 1 ? above : below, size = lsize)
  }
  if legLine.size() <= i {
    legLine.push(newLine)
  } else {
    legLine.set(i, newLine)
  }
  if legLabel.size() <= i {
    legLabel.push(newLabel)
  } else {
    legLabel.set(i, newLabel)
  }
}

// A confirmed pivot: a new point where it turns, or the last one replaced where it goes further the same way.
fn addPoint(barIdx, price, isHigh, barTime) {
  n = ptHigh.size()
  if n == 0 {
    ptBar.push(barIdx)
    ptPrice.push(price)
    ptHigh.push(isHigh)
    ptTime.push(barTime)
    renderPoint(0)
  } else {
    lastIdx = n - 1
    if ptHigh.get(lastIdx) == isHigh {
      lastPrice = ptPrice.get(lastIdx)
      if isHigh == 1 ? price > lastPrice : price < lastPrice {
        ptBar.set(lastIdx, barIdx)
        ptPrice.set(lastIdx, price)
        ptTime.set(lastIdx, barTime)
        renderPoint(lastIdx)
      }
    } else {
      // The oldest point let go once the lists are near full, from all of them alike.
      if n >= 4000 {
        ptBar.shift()
        ptPrice.shift()
        ptHigh.shift()
        ptTime.shift()
        legLine.shift()
        legLabel.shift()
      }
      ptBar.push(barIdx)
      ptPrice.push(price)
      ptHigh.push(isHigh)
      ptTime.push(barTime)
      renderPoint(ptHigh.size() - 1)
    }
  }
}

// ---- Pivots, known rightLen bars after they happen
ph = pivothigh(leftLen, rightLen)
pl = pivotlow(leftLen, rightLen)
pivotTime = time[rightLen]
pivotInRange = pivotTime >= rangeStart and pivotTime <= rangeEnd
if not isna(ph) and pivotInRange {
  addPoint(bar - rightLen, ph, 1, pivotTime)
}
if not isna(pl) and pivotInRange {
  addPoint(bar - rightLen, pl, 0, pivotTime)
}

// ---- The range shaded, its ends marked
background(showRangeBox and time >= rangeStart and time <= rangeEnd ? alpha(blue, 0.05) : na)
if islast and showRangeBox {
  startBar = barat(rangeStart)
  if not isna(startBar) {
    startLine = line(startBar, low, startBar, high, color = alpha(gray, 0.5), style = dashed, extend = both)
  }
  endLine = line(barat(rangeEnd), low, barat(rangeEnd), high, color = alpha(gray, 0.5), style = dashed, extend = both)
}

// ---- The average rise and drop, and how long each took, from the points in the range
state avgUpPct = na
state avgUpDur = na
state avgDnPct = na
state avgDnDur = na
if islast {
  upPct = list()
  upDur = list()
  dnPct = list()
  dnDur = list()
  for i = 1 to ptHigh.size() - 1 {
    move = (ptPrice.get(i) - ptPrice.get(i - 1)) / ptPrice.get(i - 1) * 100
    took = ptTime.get(i) - ptTime.get(i - 1)
    // Points take turns, high and low: a high ends a rise, a low a drop.
    if ptHigh.get(i) == 1 {
      upPct.push(move)
      upDur.push(took)
    } else {
      dnPct.push(move)
      dnDur.push(took)
    }
  }
  avgUpPct = upPct.avg()
  avgUpDur = upDur.avg()
  avgDnPct = dnPct.avg()
  avgDnDur = dnDur.avg()
}

// ---- The swing still forming: the running high (or low) since the last confirmed point
state provExtreme = na
state provExtremeBar = na
state provExtremeTime = na
state provExtremeFrom = na
nPtsNow = ptHigh.size()
if nPtsNow > 0 {
  lastHigh = ptHigh.get(nPtsNow - 1)
  lastBar = ptBar.get(nPtsNow - 1)
  lastPrice = ptPrice.get(nPtsNow - 1)
  lastTime = ptTime.get(nPtsNow - 1)
  nextHigh = lastHigh == 1 ? 0 : 1
  if isna(provExtremeFrom) or provExtremeFrom != lastBar {
    provExtreme = nextHigh == 0 ? low : high
    provExtremeBar = bar
    provExtremeTime = time
    provExtremeFrom = lastBar
  } else if nextHigh == 0 and low < provExtreme {
    provExtreme = low
    provExtremeBar = bar
    provExtremeTime = time
  } else if nextHigh == 1 and high > provExtreme {
    provExtreme = high
    provExtremeBar = bar
    provExtremeTime = time
  }
  if islast and showLiveSwing and autoExtend and provExtremeBar > lastBar {
    liveTag = classifyTag(nextHigh, provExtreme, nPtsNow)
    livePct = (provExtreme - lastPrice) / lastPrice * 100
    refAvgPct = nextHigh == 1 ? avgUpPct : avgDnPct
    nearAvg = not isna(refAvgPct) and refAvgPct != 0 and abs(livePct - refAvgPct) <= abs(refAvgPct) * avgTolerancePct / 100
    liveCol = nearAvg ? nearAvgColor : nextHigh == 1 ? liveUpColor : liveDownColor
    liveLine = line(lastBar, lastPrice, provExtremeBar, provExtreme, color = alpha(liveCol, 0.75), width = lineWidth, style = dotted)
    liveText = showTag ? liveTag + " (live)" : "(live)"
    if showPct {
      liveText = liveText + "\\n" + (livePct >= 0 ? "+" : "") + str(round(livePct, 2)) + "%"
    }
    if showDuration {
      liveText = liveText + "\\n" + duration(provExtremeTime - lastTime)
    }
    // A note of how far past swings have gone, not a signal.
    if nearAvg {
      liveText = liveText + "\\nNear avg " + (nextHigh == 1 ? "rise" : "drop")
    }
    liveLabel = label(provExtremeBar, provExtreme, liveText, color = alpha(liveCol, 0.75), textcolor = white, place = nextHigh == 1 ? above : below, size = lsize)
  }
}

// ---- The stats table
if islast and showStatsBox {
  cell(0, 0, "Range swing stats", white, alpha(blue, 0.6))
  cell(1, 0, "", white, alpha(blue, 0.6))
  cell(0, 1, "Avg rise (after L)", gray)
  cell(1, 1, isna(avgUpPct) ? "n/a" : "+" + str(round(avgUpPct, 2)) + "%", upColor)
  cell(0, 2, "Avg rise duration", gray)
  cell(1, 2, isna(avgUpDur) ? "n/a" : duration(avgUpDur), upColor)
  cell(0, 3, "Avg drop (after H)", gray)
  cell(1, 3, isna(avgDnPct) ? "n/a" : str(round(avgDnPct, 2)) + "%", downColor)
  cell(0, 4, "Avg drop duration", gray)
  cell(1, 4, isna(avgDnDur) ? "n/a" : duration(avgDnDur), downColor)
}
`},sessions:{name:`Trading Sessions`,source:h},moon:{name:`Moon Phases`,source:d},flow:{name:`Net Taker Flow Marks`,source:a}},b={"tradoor.cvdaggregated":{name:`CVD Aggregated`,where:`under candles`,about:`One coin’s cumulative volume delta on each exchange you tick, a line each, and their total, under the candles or in its own pane: perpetuals, spot or both, in coins or dollars. A Frost Script: its source shows how to read any market with cvd("bybit-perp").`,keywords:`cvd cumulative volume delta exchanges aggregate aggregated combined multi exchange screener perp spot binance bybit okx coinbase frost script`},"tradoor.flowmarks":{name:`Net Taker Flow Marks`,where:`on candles`,about:`Bars whose net taker flow in dollars ran past a size, marked where they closed, the dot larger each time the flow doubles it: from each bar’s own buyers, so as far back as the chart goes, on any market. A Frost Script to copy and change: add another exchange’s flow with delta("bybit-perp").`,keywords:`flow net taker marks delta buyers sellers orderflow aggressor big minute dots frost script`},"tradoor.obv":{name:`On-Balance Volume`,where:`own pane`,about:`A bar’s volume added when it closes up and taken away when it closes down, kept as a running total, with an SMA or EMA of it: in coins or dollars. A Frost Script.`,keywords:`obv on balance volume flow accumulation distribution frost script`}},x={"tradoor.cvdaggregated":o,"tradoor.flowmarks":a,"tradoor.obv":f};function S(e){let t=b[e];if(!t)throw Object.assign(Error(`no such script`),{status:404});return{id:e,name:t.name,source:x[e],about:t.about,preview:null,username:`tradoor`,updated:0,created:0}}var C={liquidations:`It reads the liquidations the exchanges report as they happen. A script is given the chart’s candles alone.`,vpvr:`It reads the bars on screen, which change as you scroll and zoom. A script works out each bar from the bars before it.`,vwaplevels:`It reads hourly and daily bars the chart loads beside its own, back to the start of last year, so a minute chart has the year’s levels. A script is given the chart’s own bars alone.`,oi:`It reads open interest from the exchanges, beside the candles. A script is given the candles alone.`},w=[{name:`SuperTrend`,source:v},...Object.values(y),{name:`CVD Aggregated`,source:o},{name:`On-Balance Volume`,source:f}],T=`// My indicator
// Lines that start with // are notes. Each line below is worked out on every bar.
input length = 20 min 2 max 500 "Length"
average = ema(close, length)
plot(average, "Average", blue)
mark(crossover(close, average), "Up", below, green)
`;export{b as BUILT_IN,w as EXAMPLES,T as NEW_FORMULA,y as SOURCES,C as UNWRITTEN,S as builtIn};