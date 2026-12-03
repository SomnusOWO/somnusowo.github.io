// Hero scene: a cluster of 30 chunky, machined 6-way connectors (a nod to
// materials science) floating in slow, viscous equilibrium and pushed gently
// by the pointer.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PALETTE = [
  { color: '#1126f2', roughness: 0.44, clearcoat: 0.18, clearcoatRoughness: 0.35 }, // cobalt satin-matte
  { color: '#07080b', roughness: 0.14, clearcoat: 1.0, clearcoatRoughness: 0.06 },  // gloss piano black
  { color: '#c4c7d1', roughness: 0.72, clearcoat: 0.05, clearcoatRoughness: 0.6 },  // matte cool ceramic
];
const PER_MATERIAL = 10;
const RADIUS = 1.24; // collision radius of a connector at scale 1

function buildConnectorGeometry() {
  const arm = 1.35, R = 0.46, bevel = 0.045, holeR = 0.145, holeBevel = 0.02, holeDepth = 0.34;
  const eps = 0.004;
  const pts = [
    // bottom bore center & floor
    new THREE.Vector2(0, -(arm - holeDepth)),
    new THREE.Vector2(holeR, -(arm - holeDepth)),
    // bottom bore wall & chamfer
    new THREE.Vector2(holeR, -(arm - holeDepth)),
    new THREE.Vector2(holeR, -(arm - holeBevel)),
    new THREE.Vector2(holeR + holeBevel, -arm),
    new THREE.Vector2(holeR + holeBevel + eps, -arm),
    // bottom flat face & rounded outer bevel
    new THREE.Vector2(R - bevel - eps, -arm),
    new THREE.Vector2(R - bevel, -arm),
    new THREE.Vector2(R - bevel * 0.29, -(arm - bevel * 0.29)),
    new THREE.Vector2(R, -(arm - bevel)),
    new THREE.Vector2(R, -(arm - bevel - eps)),
    // cylinder barrel
    new THREE.Vector2(R, arm - bevel - eps),
    new THREE.Vector2(R, arm - bevel),
    new THREE.Vector2(R - bevel * 0.29, arm - bevel * 0.29),
    new THREE.Vector2(R - bevel, arm),
    new THREE.Vector2(R - bevel - eps, arm),
    // top bore chamfer, wall, floor & center
    new THREE.Vector2(holeR + holeBevel + eps, arm),
    new THREE.Vector2(holeR + holeBevel, arm),
    new THREE.Vector2(holeR, arm - holeBevel),
    new THREE.Vector2(holeR, arm - holeDepth),
    new THREE.Vector2(holeR, arm - holeDepth),
    new THREE.Vector2(0, arm - holeDepth),
  ];
  const bar = new THREE.LatheGeometry(pts, 32);
  const barZ = bar.clone().rotateZ(Math.PI / 2);
  const barX = bar.clone().rotateX(Math.PI / 2);
  const merged = mergeGeometries([bar, barZ, barX]);
  bar.dispose();
  barZ.dispose();
  barX.dispose();
  return merged;
}

export function createHero(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#121319');
  scene.fog = new THREE.Fog('#121319', 15, 29);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const baseZ = { value: 15.5 };
  camera.position.set(0, 0, baseZ.value);

  const key = new THREE.DirectionalLight(0xffffff, 2.8);
  key.position.set(7, 10, 11);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -11;
  key.shadow.camera.right = 11;
  key.shadow.camera.top = 8;
  key.shadow.camera.bottom = -8;
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 36;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.03;
  scene.add(key);

  const fill = new THREE.HemisphereLight(0xdce2ff, 0x0a0b12, 0.35);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0x6e80ff, 0.9);
  rim.position.set(-10, -5, -8);
  scene.add(rim);

  const geo = buildConnectorGeometry();

  const bodies = [];
  const meshes = PALETTE.map((p) => {
    const mat = new THREE.MeshPhysicalMaterial({ metalness: 0, ...p });
    const mesh = new THREE.InstancedMesh(geo, mat, PER_MATERIAL);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    for (let i = 0; i < PER_MATERIAL; i++) {
      const s = 0.94 + Math.random() * 0.22;
      const drift = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(0.06 + Math.random() * 0.05);
      bodies.push({
        mesh, index: i, scale: s, rad: RADIUS * s,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)),
        drift,
        ang: drift.clone(),
      });
    }
    return mesh;
  });

  function scatter() {
    for (const b of bodies) {
      const u = Math.random() * Math.PI * 2, v = Math.acos(2 * Math.random() - 1);
      const d = 7 + Math.random() * 5;
      b.pos.set(Math.sin(v) * Math.cos(u) * d * 1.4, Math.sin(v) * Math.sin(u) * d * 0.9, Math.cos(v) * d * 0.7);
      b.vel.set(0, 0, 0);
    }
  }
  scatter();

  // Pointer state (world-space on the z = 0 plane)
  const pointer = {
    ndc: new THREE.Vector2(9, 9), world: new THREE.Vector3(999, 999, 0), prev: new THREE.Vector3(999, 999, 0),
    vel: new THREE.Vector3(), radius: 2.1, active: false, wasActive: false, down: false, lastMove: 0,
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
    const p = ndcToWorld(pointer.ndc, new THREE.Vector3());
    pointer.world.copy(p);
    pointer.prev.copy(p);
    pointer.vel.set(0, 0, 0);
    pointer.wasActive = true;
    for (const b of bodies) {
      tmpN.subVectors(b.pos, p);
      const d = tmpN.length();
      if (d < 5 && d > 1e-3) {
        tmpN.divideScalar(d);
        const strength = (5 - d) / 5;
        b.vel.addScaledVector(tmpN, strength * 2.2);
        tmpT.set(-tmpN.y, tmpN.x, 0);
        b.ang.addScaledVector(tmpT, strength * 0.35);
      }
    }
  });
  window.addEventListener('pointerup', () => { pointer.down = false; });
  canvas.addEventListener('pointerleave', () => { pointer.active = false; pointer.down = false; });

  // Physics
  let aspect = 1;
  let running = false;
  const K = 1.65, DAMP = 3.4, ANG_DAMP = 3.8, RESTITUTION = 0.02, MAX_VEL = 9, MAX_ANG = 0.85, MAX_PTR_VEL = 14;

  function step(dt) {
    const ax = THREE.MathUtils.clamp(aspect * 0.88, 1, 1.85);
    const kx = 1 / (ax * ax), kz = 0.85;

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
        const overlap = (min - d) * 0.36;
        a.pos.addScaledVector(tmpN, -overlap);
        c.pos.addScaledVector(tmpN, overlap);
        tmpV.subVectors(c.vel, a.vel);
        const rv = tmpV.dot(tmpN);
        if (rv < 0) {
          const imp = (-(1 + RESTITUTION) * rv) / 2;
          a.vel.addScaledVector(tmpN, -imp);
          c.vel.addScaledVector(tmpN, imp);
          if (imp > 0.22) {
            tmpT.copy(tmpV).addScaledVector(tmpN, -rv);
            const tSpeed = tmpT.length();
            if (tSpeed > 0.15) {
              const spinMag = Math.min(imp * 0.045, 0.065);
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
      const mRad = pointer.radius;
      for (const b of bodies) {
        tmpN.subVectors(b.pos, pointer.world);
        const min = mRad + b.rad;
        const d2 = tmpN.lengthSq();
        if (d2 >= min * min || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        tmpN.divideScalar(d);
        const overlap = min - d;
        b.pos.addScaledVector(tmpN, overlap * 0.38);
        tmpV.subVectors(b.vel, pointer.vel);
        const rv = tmpV.dot(tmpN);
        if (rv < 0) b.vel.addScaledVector(tmpN, -rv * 0.85);
        b.vel.addScaledVector(pointer.vel, 1.15 * dt);
        tmpV.crossVectors(tmpN, pointer.vel).multiplyScalar(-0.28 * dt);
        b.ang.add(tmpV);
      }
    }

    // integrate
    const angDamp = Math.exp(-ANG_DAMP * dt);
    for (const b of bodies) {
      if (b.vel.lengthSq() > MAX_VEL * MAX_VEL) b.vel.setLength(MAX_VEL);
      b.pos.addScaledVector(b.vel, dt);
      b.ang.lerp(b.drift, 1 - angDamp);
      let s = b.ang.length();
      if (s > MAX_ANG) {
        b.ang.multiplyScalar(MAX_ANG / s);
        s = MAX_ANG;
      }
      if (s > 1e-4) {
        tmpV.copy(b.ang).divideScalar(s);
        tmpQ.setFromAxisAngle(tmpV, s * dt);
        b.quat.premultiply(tmpQ).normalize();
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
    baseZ.value = aspect < 1 ? 15.5 / Math.max(aspect, 0.52) * 0.82 : 15.5;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  // Loop
  let visible = true, paused = false, scrollP = 0, raf = 0, last = 0, time = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (!visible) last = 0; kick(); }).observe(canvas);

  function frame(now) {
    raf = 0;
    const dt = last ? Math.min(Math.max((now - last) / 1000, 0), 1 / 30) : 0;
    last = now;
    time += dt;
    if (running && dt > 0) {
      pointer.radius += ((pointer.down ? 3.1 : 2.1) - pointer.radius) * Math.min(1, 10 * dt);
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
      const sub = 4;
      for (let i = 0; i < sub; i++) step(dt / sub);
    }
    // gentle parallax + scroll dolly
    const tx = pointer.active ? pointer.ndc.x * 0.65 : Math.sin(time * 0.18) * 0.35;
    const ty = pointer.active ? pointer.ndc.y * 0.45 : Math.sin(time * 0.15) * 0.18;
    camera.position.x += (tx - camera.position.x) * 0.04;
    camera.position.y += (ty - scrollP * 3 - camera.position.y) * 0.08;
    camera.position.z += (baseZ.value + scrollP * 4.5 - camera.position.z) * 0.08;
    camera.lookAt(0, -scrollP * 1.5, 0);
    sync();
    renderer.render(scene, camera);
    kick();
  }
  function kick() {
    if (!raf && visible && !paused) raf = requestAnimationFrame(frame);
  }

  sync();
  renderer.render(scene, camera);
  kick();

  return {
    intro() { running = true; kick(); },
    setPaused(v) { paused = v; if (v) last = 0; else kick(); },
    setScroll(p) { scrollP = p; },
  };
}
