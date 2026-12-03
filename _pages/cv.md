---
layout: archive
title: "CV"
permalink: /cv/
author_profile: true
redirect_from:
  - /resume
---

{% include base_path %}

Education
======
<div class="timeline timeline--person">
  <div class="tl-item">
    <span class="tl-date">Sep 2025 to Present (expected Jun 2029)</span>
    <p class="tl-title">B.S. in Materials Science and Engineering (Year 2 / Sophomore)</p>
    <p>National Yang Ming Chiao Tung University (NYCU), Hsinchu, Taiwan</p>
  </div>
</div>

Experience &amp; Extracurriculars
======
<div class="timeline timeline--person">
  <div class="tl-item">
    <span class="tl-date">2025 to Aug 2026</span>
    <p class="tl-title">Team Member, NYCU Vulpes Racing</p>
    <p>Student Formula team at NYCU.<!-- TODO: add your sub-team (e.g. chassis / powertrain / aero / composites) and key contributions --></p>
  </div>
</div>

Selected Engineering Projects
======
<div class="timeline">
  <div class="tl-item">
    <span class="tl-date">Dec 2026</span>
    <p class="tl-title">Alpha Factory: Automated Quantitative Factor Mining &amp; Statistical Audit Framework</p>
    <ul>
      <li>Upgraded layered YAML/CSV config, AST/delay validation, SHA-256 deduplication, and reproducible artifact pipelines from <code>WorldQuant_Simulation</code> into a dual-backend framework (local vectorized crypto backtester + WorldQuant BRAIN adapter).</li>
      <li>Implemented a safe recursive-descent Fast-Expression DSL &amp; AST engine (zero <code>eval</code>, 30+ causal vectorized <code>ts_*</code>/<code>cs_*</code> NumPy operators), read-only SQLite kline loader (<code>?mode=ro</code>, <code>PRAGMA query_only</code>), and microstructure features (<code>CLV</code>, <code>VWAP</code>, <code>Amihud</code>, cross-exchange <code>hl_basis</code>).</li>
      <li>Built a 3-stage <code>AutoAlphaMiner</code>: 7 economic templates + complexity-penalized GP AST evolution (IS), locked OOS + embargo audit (Deflated Sharpe Ratio, Benjamini-Hochberg FDR, Purged Walk-Forward CV, OLS/Hat-Matrix leverage, block permutation), and correlation clustering + causal Ridge/Lasso/Elastic Net + Fractional Kelly / Monte Carlo portfolio sizing with unit-tested zero look-ahead and nonlinear market-impact costs.</li>
    </ul>
    <div class="chips">
      <span class="chip">Python 3.11</span>
      <span class="chip">NumPy</span>
      <span class="chip">SciPy</span>
      <span class="chip">SQLite</span>
      <span class="chip">AST parser / DSL</span>
      <span class="chip">pytest</span>
      <span class="chip">ruff</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Dec 2026</span>
    <p class="tl-title">Flappy Bill: Procedural Android Arcade Game <a class="tl-link" href="https://github.com/SomnusOWO/kotlinfinal">GitHub</a></p>
    <ul>
      <li>Built a Kotlin + Jetpack Compose Android game with zero external image or audio assets: multi-layer parallax Washington, D.C. skyline drawn via Compose <code>Canvas</code> and 16-bit PCM sound effects synthesized in real time via pure Kotlin + <code>AudioTrack</code>.</li>
      <li>Separated pure Kotlin game physics and state machine (<code>FlappyBillEngine</code>) from UI, implementing dynamic day-night transitions, wind gusts, 3 power-ups, precision combo/dash mechanics, 3 difficulty tiers persisted via <code>SharedPreferences</code>, and JUnit tests (<code>FlappyBillEngineTest</code>, <code>PcmWaveformsTest</code>).</li>
    </ul>
    <div class="chips">
      <span class="chip">Kotlin</span>
      <span class="chip">Jetpack Compose</span>
      <span class="chip">Android SDK</span>
      <span class="chip">Canvas</span>
      <span class="chip">PCM / AudioTrack</span>
      <span class="chip">JUnit</span>
      <span class="chip">Gradle</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Nov to Dec 2026</span>
    <p class="tl-title">Cross-Exchange Real-Time Copy-Trading &amp; Ops Verification Monorepo (<code>copy-trading</code>)</p>
    <ul>
      <li>Architected a unidirectional <code>hlscan -&gt; binance-copy</code> monorepo combining a single-process multiplexed Hyperliquid WebSocket signal monitor, a Binance perpetual futures executor, and a dual-source (<code>1m</code>/<code>5m</code>/<code>1d</code>) SQLite kline store.</li>
      <li>Built an order-book-aware paper-trading tournament ledger (ask/bid fills, 5 bps fee, 8h funding), Order-ID-based bot/hedger detection, 6-layer live risk guardrails, custom AST architectural linters, a 16-task parallel verification runner (<code>make check</code> in ~2s), and atomic staging-to-production release automation.</li>
    </ul>
    <div class="chips">
      <span class="chip">Python</span>
      <span class="chip">WebSockets</span>
      <span class="chip">SQLite</span>
      <span class="chip">REST / HMAC APIs</span>
      <span class="chip">AST Linting</span>
      <span class="chip">Make</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Nov 2026</span>
    <p class="tl-title">C++ Ray Tracing OpenMP Parallelization &amp; BVH Performance Optimization</p>
    <ul>
      <li>Profiled and fixed three multiplicative scaling bottlenecks in <code>hashtofu/Ray-Tracing-Practice-Files</code>: hoisted <code>#pragma omp parallel</code> from per-pixel to row-level <code>schedule(dynamic, 4)</code>, replaced globally locked <code>std::rand()</code> with <code>thread_local</code> xorshift128+, and replaced <code>shared_ptr&lt;material&gt;</code> in <code>hit_record</code> with non-owning <code>const material*</code> to eliminate atomic refcount cache-line contention.</li>
      <li>Cut 12-thread render time (1200×675 @ 500 spp) from <code>156.2 to 198.6s</code> to <code>14.9s</code> (<strong>3.9× speedup over 1 thread</strong>, <strong>&gt;10× over original 12-thread</strong>), and added <code>-O2</code> + macOS <code>libomp</code> Makefile build support.</li>
      <li>Identified an out-of-bounds <code>p[3]</code> read in <code>aabb.h</code> that silently disabled z-axis binning in 16-bucket Binning SAH, restoring BVH speedup from <code>8.17×</code> to <code>19.41×</code> (<code>20.74×</code> at 100 buckets).</li>
    </ul>
    <div class="chips">
      <span class="chip">C++17</span>
      <span class="chip">OpenMP</span>
      <span class="chip">BVH / Ray Tracing</span>
      <span class="chip">Performance Profiling</span>
      <span class="chip">Makefile</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Nov 2026</span>
    <p class="tl-title">Systematic Crypto Backtesting &amp; Risk-Gated Paper-Trading Suite (<code>trading</code> / <code>papertrade</code>)</p>
    <ul>
      <li>Consolidated scattered strategy scripts, kline datasets, and paper accounts into a unified <code>core.paths</code> / <code>core.market</code> codebase with O(N) indicators (ATR14, Z-score, SMA), gap-honest fill matching, and bootstrap confidence intervals.</li>
      <li>Enforced a 13-gate entry risk state machine (<code>open_pos.py</code>), custom AST static-analysis checks, 90+ unit/property tests including dual-process <code>flock</code> concurrency tests, and strict <code>ruff</code> / <code>mypy</code> / <code>pyright</code> type checks.</li>
    </ul>
    <div class="chips">
      <span class="chip">Python</span>
      <span class="chip">mypy / pyright</span>
      <span class="chip">Property Testing</span>
      <span class="chip">flock</span>
      <span class="chip">ruff</span>
      <span class="chip">Make</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Oct 2026</span>
    <p class="tl-title">Tasker Public Freelance Listing Monitor</p>
    <ul>
      <li>Built a lightweight read-only Python scraper monitoring public automation/crawler listings on Tasker with keyword/budget filtering and structured alert formatting.</li>
    </ul>
    <div class="chips">
      <span class="chip">Python</span>
      <span class="chip">Requests</span>
      <span class="chip">BeautifulSoup4</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">Aug 2026</span>
    <p class="tl-title">Cross-Sectional Vol-Adjusted Momentum Strategy &amp; Causality Harness (<code>QuantMomentumXS</code>)</p>
    <ul>
      <li>Screened 12 cross-sectional factors across a 20-asset daily perpetual universe and designed a symmetric long/short vol-adjusted momentum strategy with rank hysteresis (<code>exit_buffer=0.38</code>) and 14-day minimum hold (~24 to 26x annual turnover).</li>
      <li>Implemented a pure-pandas vectorized harness mirroring Freqtrade execution semantics (<code>shift(1)</code>, <code>t+1</code> open fills, 6 bps fee, 8h funding) with AST token-parity verification against strategy code and truncated-rerun causality validation (1,054 trades exact match; Train Sharpe <code>1.31</code>, Valid Sharpe <code>3.16</code>).</li>
    </ul>
    <div class="chips">
      <span class="chip">Python</span>
      <span class="chip">pandas</span>
      <span class="chip">Quantitative Research</span>
      <span class="chip">AST Verification</span>
    </div>
  </div>
  <div class="tl-item">
    <span class="tl-date">May 2026</span>
    <p class="tl-title">WorldQuant BRAIN Simulation Runner &amp; Genetic Parameter Optimizer <a class="tl-link" href="https://github.com/SomnusOWO/WorldQuant_Simulation">WorldQuant_Simulation</a> <a class="tl-link" href="https://github.com/SomnusOWO/WQ_open_machine">WQ_open_machine</a></p>
    <ul>
      <li>Built a lightweight YAML/CSV simulation runner for WorldQuant BRAIN Fast Expressions with mock/real submission clients, SHA-256 duplicate detection, scoring, and reproducible session artifacts.</li>
      <li>Extended a genetic-algorithm alpha search pipeline (<code>WQ_open_machine</code>) with backward-compatible joint gene-pool and simulation-setting optimization plus setting-diversity analysis.</li>
    </ul>
    <div class="chips">
      <span class="chip">Python</span>
      <span class="chip">PyYAML</span>
      <span class="chip">pandas</span>
      <span class="chip">Genetic Algorithms</span>
      <span class="chip">uv</span>
      <span class="chip">pytest</span>
    </div>
  </div>
</div>

Technical Skills
======
<dl class="spec">
  <dt>Languages</dt>        <dd>Python, Kotlin, C++ (C++17 / OpenMP), SQL (SQLite), Bash</dd>
  <dt>Data &amp; quant</dt>  <dd>NumPy, SciPy, pandas, Matplotlib, Seaborn, statistical validation (DSR, FDR, Walk-Forward CV, OLS, Kelly sizing)</dd>
  <dt>Mobile &amp; systems</dt> <dd>Android SDK, Jetpack Compose (Canvas, Material 3), AudioTrack PCM synthesis, WebSockets, REST / HMAC APIs</dd>
  <dt>Engineering</dt>      <dd>Git / GitHub, Make, Gradle, uv, pytest / unittest / JUnit, ruff, mypy, pyright, AST static analysis, YAML, Markdown, HackMD, LaTeX / MathJax</dd>
  <dt>Human languages</dt>  <dd>Mandarin Chinese (native), English</dd>
</dl>

Relevant Coursework
======
<!-- TODO: adjust MSE core course names to match your exact NYCU transcript -->
| Semester | Course | Highlight / Notes |
| -------- | ------ | ----------------- |
| 2026 Fall | Android Application Development (Kotlin / Jetpack Compose) | [Flappy Bill](https://github.com/SomnusOWO/kotlinfinal) |
| 2025 to 2026 | Introduction to Computer Programming (MSE) / Python Programming | Python, Jupyter |
| 2025 to 2026 | Materials Science & Engineering Core (Calculus, General Physics, General Chemistry, Intro to Materials Science) | [HackMD](https://hackmd.io/@qc7VEsZxQpmDnUJnV2te_A) |

<!-- TODO: uncomment when you have something to list
Honors & Awards
======
* Scholarship / competition name, year
-->
