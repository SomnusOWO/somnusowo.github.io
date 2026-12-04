import Lenis from 'lenis';
import { projects } from './thumbs.js?v=4';

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
window.scrollTo(0, 0);

/* ---------- Work grid ---------- */
const grid = $('.js-work');
grid.innerHTML = projects.map((p, i) => {
  const ext = p.href.startsWith('http');
  return `<a class="project" href="${p.href}" ${ext ? 'target="_blank" rel="noopener"' : ''} data-cursor="view" data-i="${i}">
    <div class="project__media"><canvas aria-hidden="true"></canvas></div>
    <p class="project__tags">${esc(p.tags)}</p>
    <h3 class="project__title"><span class="roll">${esc(p.title)}</span></h3>
    <p class="project__meta">${esc(p.meta)}</p>
  </a>`;
}).join('');

/* ---------- Text splitting ---------- */
const track = $('.marquee__track');
track.innerHTML += track.innerHTML.replace(/<span>/g, '<span aria-hidden="true">');
$$('.roll').forEach((el) => {
  const text = el.textContent.trim();
  const host = el.closest('a, button');
  if (host && !host.getAttribute('aria-label') && host.textContent.trim() === text) host.setAttribute('aria-label', text);
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = [...text].map((c, i) => {
    const ch = c === ' ' ? '\u00a0' : c;
    return `<span class="ch" data-c="${esc(ch)}" style="--i:${i}">${esc(ch)}</span>`;
  }).join('');
});
$$('.reveal-words').forEach((el) => {
  const fullText = el.textContent.trim().replace(/\s+/g, ' ');
  el.setAttribute('aria-label', fullText);
  let idx = 0;
  const splitNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const words = node.textContent.trim().split(/\s+/).filter(Boolean);
      if (!words.length) return;
      const frag = document.createDocumentFragment();
      words.forEach((w, j) => {
        if (j > 0) frag.appendChild(document.createTextNode(' '));
        const outer = document.createElement('span');
        outer.className = 'w';
        outer.setAttribute('aria-hidden', 'true');
        const inner = document.createElement('span');
        inner.style.setProperty('--i', String(idx++));
        inner.textContent = w;
        outer.appendChild(inner);
        frag.appendChild(outer);
      });
      node.replaceWith(frag);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      [...node.childNodes].forEach(splitNode);
    }
  };
  [...el.childNodes].forEach(splitNode);
});

/* ---------- Reveal on view ---------- */
const io = new IntersectionObserver((entries) => {
  entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } });
}, { threshold: 0.15, rootMargin: '0px 0px -5% 0px' });
$$('.reveal-words:not(.header__intro), .project').forEach((el) => io.observe(el));

/* ---------- Smooth scroll ---------- */
let lenis = null;
if (!reduceMotion) {
  lenis = new Lenis({ lerp: 0.085, smoothWheel: true, wheelMultiplier: 0.9 });
  lenis.stop();
  const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
  requestAnimationFrame(raf);
  lenis.on('scroll', onScroll);
} else {
  window.addEventListener('scroll', onScroll, { passive: true });
}

/* ---------- WebGL scenes ---------- */
let hero = null, reel = null;
const webgl = (() => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
})();
const scenesReady = webgl
  ? Promise.all([import('./hero.js?v=4'), import('./reel.js')]).then(([h, r]) => {
      hero = h.createHero($('.hero__canvas'));
      reel = r.createReel($('.reel__canvas'), $('.reel__card'));
    }).catch((err) => { console.warn('WebGL scenes failed', err); document.documentElement.classList.add('no-webgl'); })
  : Promise.resolve(document.documentElement.classList.add('no-webgl'));

/* ---------- Preloader ---------- */
const countEl = $('.js-count');
const loadStart = performance.now();
let loaded = false;
scenesReady.then(() => document.fonts.ready).then(() => { loaded = true; });
let shown = 0;
(function tickLoader() {
  const elapsed = performance.now() - loadStart;
  const target = loaded ? 100 : Math.min(90, (elapsed / 1600) * 90);
  shown += (target - shown) * 0.1;
  if (target - shown < 0.5) shown = target;
  countEl.textContent = String(Math.round(shown)).padStart(3, '0');
  if (shown >= 100 && elapsed > 1200) return finishLoading();
  requestAnimationFrame(tickLoader);
})();
function finishLoading() {
  document.body.classList.add('is-ready');
  document.body.classList.remove('is-loading');
  setTimeout(() => {
    $('.header__intro').classList.add('is-in');
    hero && hero.intro();
    lenis && lenis.start();
  }, 350);
}

/* ---------- Scroll-driven bits ---------- */
const header = $('.header');
const heroCard = $('.hero__card');
const reelCard = $('.reel__card');
const logo = $('.logo');
const footer = $('.footer');
let lastY = 0;
function onScroll() {
  const y = lenis ? lenis.scroll : window.scrollY;
  const vh = window.innerHeight;
  header.classList.toggle('is-scrolled', y > 40);
  // hide header while scrolling down, reveal on scroll up
  if (Math.abs(y - lastY) > 4) {
    const hide = y > lastY && y > vh * 0.6 && !header.querySelector('.menu.is-open');
    header.classList.toggle('is-hidden', hide);
    logo.classList.toggle('is-hidden', hide);
    lastY = y;
  }
  header.classList.toggle('on-dark', footer.getBoundingClientRect().top < 100);
  hero && hero.setScroll(clamp(y / heroCard.offsetHeight, 0, 1));
  const r = reelCard.parentElement.getBoundingClientRect();
  const p = clamp((vh - r.top) / (vh * 0.95), 0, 1);
  reelCard.style.setProperty('--s', (0.82 + 0.18 * (1 - Math.pow(1 - p, 3))).toFixed(4));
}
onScroll();
window.addEventListener('resize', onScroll);

/* ---------- Project thumbnails ---------- */
const cards = $$('.project').map((el) => {
  const canvas = $('canvas', el);
  return { el, canvas, ctx: canvas.getContext('2d'), draw: projects[+el.dataset.i].draw, state: {}, w: 0, h: 0, visible: false, seed: Math.random() * 10 };
});
let motionOn = true, thumbT = 0, lastThumb = performance.now();
function sizeCard(c) {
  const box = c.canvas.parentElement;
  const dpr = Math.min(window.devicePixelRatio, 2);
  c.w = box.clientWidth; c.h = box.clientHeight;
  c.canvas.width = Math.round(c.w * dpr); c.canvas.height = Math.round(c.h * dpr);
  c.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.draw(c.ctx, c.w, c.h, thumbT + c.seed, c.state);
}
const ro = new ResizeObserver((entries) => entries.forEach((e) => { const c = cards.find((k) => k.canvas.parentElement === e.target); c && sizeCard(c); }));
const vio = new IntersectionObserver((entries) => entries.forEach((e) => { const c = cards.find((k) => k.el === e.target); if (c) c.visible = e.isIntersecting; }));
cards.forEach((c) => { ro.observe(c.canvas.parentElement); vio.observe(c.el); });
document.fonts.ready.then(() => cards.forEach(sizeCard));
(function thumbLoop(now) {
  const dt = Math.min((now - lastThumb) / 1000, 0.05);
  lastThumb = now;
  if (motionOn && !reduceMotion) {
    thumbT += dt;
    for (const c of cards) if (c.visible && c.w) c.draw(c.ctx, c.w, c.h, thumbT + c.seed, c.state);
  }
  requestAnimationFrame(thumbLoop);
})(performance.now());

/* ---------- Cursor ---------- */
const cursor = $('.cursor');
const cursorLabel = $('.cursor__label');
if (matchMedia('(hover: hover)').matches) {
  const pos = { x: innerWidth / 2, y: innerHeight / 2 }, cur = { ...pos };
  window.addEventListener('pointermove', (e) => { pos.x = e.clientX; pos.y = e.clientY; cursor.classList.add('is-on'); }, { passive: true });
  document.addEventListener('pointerleave', () => cursor.classList.remove('is-on'));
  document.addEventListener('pointerover', (e) => {
    const labelled = e.target.closest('[data-cursor]');
    const link = e.target.closest('a, button');
    cursor.classList.toggle('is-label', !!labelled);
    cursor.classList.toggle('is-link', !labelled && !!link);
    cursorLabel.textContent = labelled ? labelled.dataset.cursor : '';
  });
  (function loop() {
    cur.x += (pos.x - cur.x) * 0.2; cur.y += (pos.y - cur.y) * 0.2;
    cursor.style.transform = `translate3d(${cur.x}px, ${cur.y}px, 0)`;
    requestAnimationFrame(loop);
  })();
}

/* ---------- Menu ---------- */
const menuBtn = $('.js-menu'), menu = $('#menu');
function setMenu(open) { menu.classList.toggle('is-open', open); menuBtn.setAttribute('aria-expanded', String(open)); }
menuBtn.addEventListener('click', (e) => { e.stopPropagation(); setMenu(!header.querySelector('.menu.is-open')); });
document.addEventListener('click', (e) => { if (!menu.contains(e.target)) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

/* ---------- Motion toggle ---------- */
$('.js-motion').addEventListener('click', () => {
  motionOn = !motionOn;
  document.body.classList.toggle('no-motion', !motionOn);
  hero && hero.setPaused(!motionOn);
  reel && reel.setPaused(!motionOn);
});

/* ---------- Count-up numbers ---------- */
const nio = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (!e.isIntersecting) return;
  nio.unobserve(e.target);
  const el = e.target, to = parseFloat(el.dataset.to), dec = +(el.dataset.dec || 0), suf = el.dataset.suffix || '';
  const t0 = performance.now(), dur = reduceMotion ? 1 : 1800;
  (function step(now) {
    const k = clamp((now - t0) / dur, 0, 1), v = to * (1 - Math.pow(2, -10 * k));
    el.textContent = (k >= 1 ? to : v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}), { threshold: 0.6 });
$$('.js-num').forEach((el) => nio.observe(el));

/* ---------- Fit footer wordmark ---------- */
const word = $('.footer__word');
function fitWord() {
  const parent = word.parentElement, cs = getComputedStyle(parent);
  const avail = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  word.style.display = 'inline-block';
  word.style.fontSize = '100px';
  const ratio = avail / word.offsetWidth;
  word.style.display = '';
  word.style.fontSize = `${Math.floor(100 * ratio * 0.98)}px`;
}
document.fonts.ready.then(fitWord);
window.addEventListener('resize', fitWord);

/* ---------- Clock + back to top ---------- */
const clockEl = $('.js-clock');
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const tick = () => { clockEl.textContent = `${fmt.format(new Date())} GMT+8`; };
tick(); setInterval(tick, 1000);
$('.js-top').addEventListener('click', () => (lenis ? lenis.scrollTo(0, { duration: 2.2 }) : window.scrollTo({ top: 0, behavior: 'smooth' })));
