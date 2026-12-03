---
layout: single
title: "Notes"
permalink: /notes/
author_profile: true
---

Lecture notes and study summaries. Most of them live on
[HackMD](https://hackmd.io/@qc7VEsZxQpmDnUJnV2te_A).

Course Notes
======
<!-- Add a row per course; link each to its HackMD note -->
| Course | Semester | Link |
| ------ | -------- | ---- |
| Calculus (I) | 2025 Fall | [HackMD](https://hackmd.io/@qc7VEsZxQpmDnUJnV2te_A) |
| General Physics (I) | 2025 Fall | [HackMD](https://hackmd.io/@qc7VEsZxQpmDnUJnV2te_A) |
| General Chemistry (I) | 2025 Fall | [HackMD](https://hackmd.io/@qc7VEsZxQpmDnUJnV2te_A) |

Writing Notes on This Site
======
This site supports LaTeX math (MathJax), code highlighting, and a few
LaTeX-style boxes. Write inline math with `$...$` and display math with `$$...$$`:

$$
\sigma = E\,\varepsilon \qquad \text{(Hooke’s law, linear elastic region)}
$$

<div class="definition" markdown="1">
**Engineering stress** is the applied force divided by the original cross-sectional area:
$\sigma = F / A_0$.
</div>

<div class="theorem" markdown="1">
**Fick’s first law.** In steady-state diffusion, the flux is proportional to the concentration gradient:
$J = -D \dfrac{\partial C}{\partial x}$.
</div>

<div class="example" markdown="1">
A steel rod with $E = 200\ \text{GPa}$ under $\sigma = 100\ \text{MPa}$ has strain
$\varepsilon = \sigma / E = 5 \times 10^{-4}$.
</div>

```python
# quick unit check with Python
E = 200e9      # Pa
sigma = 100e6  # Pa
print(sigma / E)  # 0.0005
```

<details>
<summary>How to use the boxes (Markdown)</summary>

<pre><code>&lt;div class="definition" markdown="1"&gt;
**Term.** Your definition with $math$.
&lt;/div&gt;
</code></pre>

Available classes: <code>definition</code>, <code>theorem</code>, <code>example</code>, <code>proof</code>.
Skill tags: <code>&lt;span class="chip"&gt;Python&lt;/span&gt;</code> inside <code>&lt;div class="chips"&gt;</code>.
</details>
