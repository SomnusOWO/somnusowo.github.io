---
title: "Sample Post: Writing Technical Notes"
date: 2026-12-03
permalink: /posts/2026/12/sample-post/
tags:
  - template
  - notes
---

This is a single demonstration post showing how technical articles render on this site. Replace or duplicate this file under `_posts/` when publishing new entries.

Equations and Callouts
======
Inline math such as $E = h\nu$ and display equations render through MathJax:

$$
D = D_0 \exp\!\left(-\frac{Q}{R\,T}\right)
$$

<div class="example" markdown="1">
**Arrhenius diffusion check.** With $D_0 = 2.0 \times 10^{-5}\ \text{m}^2/\text{s}$, $Q = 140\ \text{kJ/mol}$, and $T = 1000\ \text{K}$, the diffusivity is on the order of $10^{-12}\ \text{m}^2/\text{s}$.
</div>

Code Snippets
======
Standard fenced code blocks use the theme’s syntax tokens and tabular monospace font:

```python
import math

def arrhenius(d0: float, q_j_mol: float, temp_k: float) -> float:
    r = 8.314462618
    return d0 * math.exp(-q_j_mol / (r * temp_k))

print(f"{arrhenius(2e-5, 140e3, 1000):.3e}")
```
