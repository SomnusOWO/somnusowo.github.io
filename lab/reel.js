// Reel card shader: an animated Voronoi "grain structure" (think polished,
// etched metal under polarized light) with a magnifying lens under the cursor.
import * as THREE from 'three';

const frag = /* glsl */ `
precision highp float;
uniform float uTime;
uniform vec2 uRes;
uniform vec2 uMouse;
uniform float uHover;
varying vec2 vUv;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
float hash1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 grainColor(float h) {
  vec3 c0 = vec3(0.106, 0.173, 0.949); // blue
  vec3 c1 = vec3(0.47, 0.32, 0.96);    // violet
  vec3 c2 = vec3(0.96, 0.64, 0.86);    // pink
  vec3 c3 = vec3(0.97, 0.95, 1.0);     // pearl
  if (h < 0.33) return mix(c0, c1, h / 0.33);
  if (h < 0.66) return mix(c1, c2, (h - 0.33) / 0.33);
  return mix(c2, c3, (h - 0.66) / 0.34);
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 st = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 m = (uMouse - 0.5) * vec2(aspect, 1.0);

  // lens: magnify around the cursor
  float md = length(st - m);
  float lens = exp(-md * md * 9.0) * uHover;
  st = mix(st, m + (st - m) * 0.55, lens);

  vec2 g = st * 5.2 + vec2(uTime * 0.025, uTime * 0.01);
  vec2 i = floor(g), f = fract(g);
  float d1 = 8.0, d2 = 8.0;
  vec2 id1 = vec2(0.0), r1 = vec2(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 nb = vec2(float(x), float(y));
      vec2 o = hash2(i + nb);
      o = 0.5 + 0.42 * sin(uTime * 0.32 + 6.2831 * o);
      vec2 r = nb + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; id1 = i + nb; r1 = r; }
      else if (d < d2) { d2 = d; }
    }
  }
  d1 = sqrt(d1); d2 = sqrt(d2);
  float edge = d2 - d1;

  float h = hash1(id1);
  vec3 col = grainColor(fract(h + 0.04 * sin(uTime * 0.25 + h * 9.0)));
  if (hash1(id1 + 17.0) > 0.86) col = vec3(0.07, 0.07, 0.1);

  // facet shading inside each grain + slow iridescent sweep
  float facet = dot(normalize(r1 + 1e-4), normalize(vec2(-0.6, 0.8)));
  col *= 0.88 + 0.12 * facet;
  col += 0.07 * sin(h * 24.0 + uTime * 0.7 + st.x * 2.5);

  // grain boundaries, glowing blue inside the lens
  float b = 1.0 - smoothstep(0.012, 0.055, edge);
  vec3 lineCol = mix(vec3(0.03, 0.03, 0.05), vec3(0.55, 0.62, 1.0), lens);
  col = mix(col, lineCol, b * 0.92);

  // grade: darken for legible type, vignette, film grain
  col = mix(col, vec3(0.05, 0.05, 0.08), 0.28);
  float v = smoothstep(1.15, 0.25, length((vUv - 0.5) * vec2(aspect * 0.8, 1.0)));
  col *= 0.6 + 0.4 * v;
  col += (hash1(gl_FragCoord.xy + fract(uTime) * 100.0) - 0.5) * 0.045;

  gl_FragColor = vec4(col, 1.0);
}
`;

export function createReel(canvas, hoverTarget) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = {
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uMouse: { value: new THREE.Vector2(0.5, 0.5) },
    uHover: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: frag,
  });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

  const target = new THREE.Vector2(0.5, 0.5);
  let hoverTo = 0;
  hoverTarget.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    target.set((e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height);
    hoverTo = 1;
  });
  hoverTarget.addEventListener('pointerleave', () => { hoverTo = 0; });

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    uniforms.uRes.value.set(w, h);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  let visible = false, paused = false, raf = 0, last = performance.now();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); }).observe(canvas);

  function frame(now) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    uniforms.uTime.value += dt;
    uniforms.uMouse.value.lerp(target, 0.08);
    uniforms.uHover.value += (hoverTo - uniforms.uHover.value) * 0.06;
    renderer.render(scene, camera);
    kick();
  }
  function kick() {
    if (!raf && visible && !paused) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  renderer.render(scene, camera);

  return { setPaused(v) { paused = v; if (!v) kick(); } };
}
