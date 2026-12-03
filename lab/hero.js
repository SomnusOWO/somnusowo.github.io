// Hero scene: a cluster of glossy "octahedral jacks" (6-fold coordinated
// shapes, a nod to materials science) held together by a soft central
// force, colliding with each other and pushed around by the pointer.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PALETTE = [
  { color: '#0f22ff', roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.08 }, // blue, glossy
  { color: '#0a0a0d', roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04 }, // black, glossy
  { color: '#e7e8ee', roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.5 }, // white, satin
];
const PER_MATERIAL = 30;
const RADIUS = 1.18; // collision radius of a jack at scale 1

export function createHero(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#111219');
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
  const baseZ = { value: 22 };
  camera.position.set(0, 0, baseZ.value);

  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(6, 9, 12);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x7b86ff, 1.6);
  rim.position.set(-10, -4, -6);
  scene.add(rim);

  // Jack geometry: three orthogonal capsules merged into one mesh.
  const arm = 1.3, r = 0.38;
  const capsule = new THREE.CapsuleGeometry(r, arm * 2 - r * 2, 10, 28);
  const geo = mergeGeometries([
    capsule,
    capsule.clone().rotateZ(Math.PI / 2),
    capsule.clone().rotateX(Math.PI / 2),
  ]);
  capsule.dispose();

  const bodies = [];
  const meshes = PALETTE.map((p, mi) => {
    const mat = new THREE.MeshPhysicalMaterial({ metalness: 0, ...p });
    const mesh = new THREE.InstancedMesh(geo, mat, PER_MATERIAL);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    for (let i = 0; i < PER_MATERIAL; i++) {
      const s = 0.9 + Math.random() * 0.4;
      bodies.push({
        mesh, index: i, scale: s, rad: RADIUS * s,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)),
        ang: new THREE.Vector3(0, 0, 0),
      });
    }
    return mesh;
  });

  function scatter() {
    for (const b of bodies) {
      const u = Math.random() * Math.PI * 2, v = Math.acos(2 * Math.random() - 1);
      const d = 10 + Math.random() * 8;
      b.pos.set(Math.sin(v) * Math.cos(u) * d * 1.6, Math.sin(v) * Math.sin(u) * d, Math.cos(v) * d * 0.5);
      b.vel.set(0, 0, 0);
    }
  }
  scatter();

  // Pointer state (world-space on the z = 0 plane)
  const pointer = {
    ndc: new THREE.Vector2(9, 9), world: new THREE.Vector3(999, 999, 0), prev: new THREE.Vector3(999, 999, 0),
    vel: new THREE.Vector3(), active: false, wasActive: false, down: false, lastMove: 0,
  };
  const tmpV = new THREE.Vector3(), tmpN = new THREE.Vector3(), tmpT = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion(), tmpM = new THREE.Matrix4(), tmpS = new THREE.Vector3();

  function ndcToWorld(ndc, out) {
    tmpV.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(camera.position).normalize();
    const dist = -camera.position.z / tmpV.z;
    return out.copy(camera.position).addScaledVector(tmpV, dist);
  }

  function setNdc(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    pointer.active = true;
    pointer.lastMove = performance.now();
  }
  canvas.addEventListener('pointermove', setNdc);
  canvas.addEventListener('pointerdown', (e) => {
    setNdc(e);
    pointer.down = true;
    // radial push from the press point
    const p = ndcToWorld(pointer.ndc, new THREE.Vector3());
    pointer.world.copy(p);
    pointer.prev.copy(p);
    pointer.vel.set(0, 0, 0);
    pointer.wasActive = true;
    for (const b of bodies) {
      tmpN.subVectors(b.pos, p);
      const d = tmpN.length();
      if (d < 6 && d > 1e-3) {
        tmpN.divideScalar(d);
        const strength = (6 - d) / 6;
        b.vel.addScaledVector(tmpN, strength * 5.5);
        tmpT.set(-tmpN.y, tmpN.x, 0);
        b.ang.addScaledVector(tmpT, strength * 0.9);
      }
    }
  });
  window.addEventListener('pointerup', () => { pointer.down = false; });
  canvas.addEventListener('pointerleave', () => { pointer.active = false; pointer.down = false; });

  // Physics
  let aspect = 1;
  let running = false;
  const K = 2.8, DAMP = 3.2, ANG_DAMP = 4.2, RESTITUTION = 0.06, MAX_VEL = 12, MAX_ANG = 1.8, MAX_PTR_VEL = 16;

  function step(dt) {
    const ax = THREE.MathUtils.clamp(aspect * 0.95, 1, 2.6);
    const kx = 1 / (ax * ax), kz = 1.6;

    const damp = Math.exp(-DAMP * dt);
    for (const b of bodies) {
      b.vel.x -= b.pos.x * K * kx * dt;
      b.vel.y -= b.pos.y * K * dt;
      b.vel.z -= b.pos.z * K * kz * dt;
      b.vel.multiplyScalar(damp);
    }

    // pairwise sphere collisions
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const c = bodies[j];
        tmpN.subVectors(c.pos, a.pos);
        const min = a.rad + c.rad;
        const d2 = tmpN.lengthSq();
        if (d2 >= min * min || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        tmpN.divideScalar(d);
        const overlap = (min - d) * 0.45;
        a.pos.addScaledVector(tmpN, -overlap);
        c.pos.addScaledVector(tmpN, overlap);
        tmpV.subVectors(c.vel, a.vel);
        const rv = tmpV.dot(tmpN);
        if (rv < 0) {
          const imp = (-(1 + RESTITUTION) * rv) / 2;
          a.vel.addScaledVector(tmpN, -imp);
          c.vel.addScaledVector(tmpN, imp);
          // tangential slip -> spin only on real impacts
          if (imp > 0.12) {
            tmpT.copy(tmpV).addScaledVector(tmpN, -rv);
            const tSpeed = tmpT.length();
            if (tSpeed > 0.15) {
              const spinMag = Math.min(imp * 0.08, 0.12);
              tmpV.crossVectors(tmpN, tmpT).multiplyScalar(spinMag / tSpeed);
              a.ang.add(tmpV);
              c.ang.add(tmpV);
            }
          }
        }
      }
    }

    // pointer collider
    if (pointer.active) {
      const mRad = pointer.down ? 3.2 : 2.3;
      for (const b of bodies) {
        tmpN.subVectors(b.pos, pointer.world);
        const min = mRad + b.rad;
        const d2 = tmpN.lengthSq();
        if (d2 >= min * min || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        tmpN.divideScalar(d);
        const overlap = min - d;
        b.pos.addScaledVector(tmpN, overlap * 0.45);
        tmpV.subVectors(b.vel, pointer.vel);
        const rv = tmpV.dot(tmpN);
        if (rv < 0) b.vel.addScaledVector(tmpN, -rv * 0.85);
        b.vel.addScaledVector(pointer.vel, 1.4 * dt);
        tmpV.crossVectors(tmpN, pointer.vel).multiplyScalar(-0.45 * dt);
        b.ang.add(tmpV);
      }
    }

    // integrate
    const angDamp = Math.exp(-ANG_DAMP * dt);
    for (const b of bodies) {
      if (b.vel.lengthSq() > MAX_VEL * MAX_VEL) b.vel.setLength(MAX_VEL);
      b.pos.addScaledVector(b.vel, dt);
      b.ang.multiplyScalar(angDamp);
      let s = b.ang.length();
      if (s > MAX_ANG) {
        b.ang.multiplyScalar(MAX_ANG / s);
        s = MAX_ANG;
      }
      if (s > 1e-4) {
        tmpV.copy(b.ang).divideScalar(s);
        tmpQ.setFromAxisAngle(tmpV, s * dt);
        b.quat.premultiply(tmpQ).normalize();
      } else {
        b.ang.set(0, 0, 0);
      }
    }
  }

  function sync() {
    for (const b of bodies) {
      tmpS.setScalar(b.scale);
      tmpM.compose(b.pos, b.quat, tmpS);
      b.mesh.setMatrixAt(b.index, tmpM);
    }
    for (const m of meshes) m.instanceMatrix.needsUpdate = true;
  }

  // Sizing
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    aspect = w / h;
    camera.aspect = aspect;
    baseZ.value = aspect < 1 ? 22 / Math.max(aspect, 0.55) * 0.8 : 22;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Loop
  let visible = true, paused = false, scrollP = 0, raf = 0, last = performance.now(), time = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); }).observe(canvas);

  function frame(now) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    time += dt;
    if (running) {
      if (pointer.active) {
        ndcToWorld(pointer.ndc, pointer.world);
        if (!pointer.wasActive) {
          pointer.prev.copy(pointer.world);
          pointer.vel.set(0, 0, 0);
          pointer.wasActive = true;
        } else {
          pointer.vel.subVectors(pointer.world, pointer.prev).divideScalar(Math.max(dt, 1 / 240));
          if (pointer.vel.lengthSq() > MAX_PTR_VEL * MAX_PTR_VEL) pointer.vel.setLength(MAX_PTR_VEL);
          pointer.prev.copy(pointer.world);
        }
      } else {
        pointer.wasActive = false;
        pointer.vel.set(0, 0, 0);
      }
      const sub = 3;
      for (let i = 0; i < sub; i++) step(dt / sub);
    }
    // gentle parallax + scroll dolly
    const tx = pointer.active ? pointer.ndc.x * 0.9 : Math.sin(time * 0.2) * 0.45;
    const ty = pointer.active ? pointer.ndc.y * 0.6 : Math.sin(time * 0.17) * 0.2;
    camera.position.x += (tx - camera.position.x) * 0.04;
    camera.position.y += (ty - scrollP * 3 - camera.position.y) * 0.08;
    camera.position.z += (baseZ.value + scrollP * 6 - camera.position.z) * 0.08;
    camera.lookAt(0, -scrollP * 1.5, 0);
    sync();
    renderer.render(scene, camera);
    kick();
  }
  function kick() {
    if (!raf && visible && !paused) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  sync();
  renderer.render(scene, camera);
  kick();

  return {
    intro() { running = true; kick(); },
    setPaused(v) { paused = v; if (!v) kick(); },
    setScroll(p) { scrollP = p; },
  };
}
