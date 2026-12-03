---
title: "Cross-Exchange Copy-Trading & Verification Monorepo"
excerpt: "Real-time Hyperliquid WebSocket signal monitoring, Binance Futures execution, dual-source SQLite kline storage, and a 16-task automated verification suite.<div class='chips'><span class='chip'>Python</span><span class='chip'>WebSockets</span><span class='chip'>SQLite</span><span class='chip'>REST / HMAC APIs</span><span class='chip'>AST Linting</span><span class='chip'>Make</span></div>"
collection: portfolio
---

<dl class="spec">
  <dt>Period</dt>       <dd>Nov to Dec 2026</dd>
  <dt>Architecture</dt> <dd>Unidirectional monorepo (<code>hlscan</code> &rarr; <code>binance-copy</code> + <code>ops</code>)</dd>
  <dt>Core stack</dt>   <dd>Python, WebSockets, SQLite, REST / HMAC APIs, AST static analysis, Make</dd>
  <dt>Verification</dt> <dd>16 parallel checks via <code>make check</code> (~2s)</dd>
</dl>

Overview
======
This monorepo separates cross-exchange signal discovery and paper-trading evaluation (`hlscan/`) from Binance perpetual futures order execution (`binance-copy/`) and operational automation (`ops/`), enforcing a strict unidirectional dependency boundary (`hlscan -> binance-copy`).

Key Components
======
- **`hlscan/` (Signal &amp; Paper Evaluation)**:
  - Single-process multiplexed Hyperliquid WebSocket engine (`cross_follow.py`) monitoring a curated watchlist of up to 10 wallets within single-IP rate limits, paired with multi-DEX trend and structure scanning (`scan_followable_multidex.py`, `scan_classify.py`).
  - Order-book-aware `$500` paper-trading tournament ledger (`paper_ledger.py`) modeling ask/bid fills, 5 bps trading fees, 8-hour funding payments, and Order-ID (`oid`) bot/hedger detection before allocating live capital.
- **`binance-copy/` (Execution &amp; Market Data)**:
  - Binance perpetual futures execution layer (`executor.py`) supporting dual-side positions, 6-layer live risk guardrails, and circuit breakers.
  - Shared Keep-Alive HTTP client, environment handling, and atomic file persistence (`http_utils.py`), alongside a dual-source (`1m` / `5m` / `1d`) SQLite kline store (`kline_store.py`).
- **`ops/` (Governance &amp; Release Automation)**:
  - 12-rule deterministic AST architectural boundary linter (`guardrails.py`) and 16-task parallel verification runner (`fast_check.py` / `make check`) covering golden replays and property tests in roughly 2 seconds.
  - Zero-token ledger auditing (`audit_positions.py`) and atomic staging-to-production release promotion (`promote_release.py`) with a 15-minute cooldown window.

Design Principles
======
- **Staging vs. production isolation**: experiments and fixes run in an isolated staging workspace before atomic promotion to production.
- **Mechanically enforced boundaries**: architectural rules and past edge-case incidents are encoded directly into AST linters, golden replays, and property tests rather than relying on manual checklists.
- **Realistic cost modeling**: paper evaluation accounts for spread, maker/taker fees, and 8-hour funding rates prior to live deployment.
