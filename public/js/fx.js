// Efectos: trazadoras, partículas instanciadas y pool de números de daño (cero GC).
import * as THREE from 'three';

const MAX_P = 320, MAX_T = 40, MAX_F = 24;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _c = new THREE.Color(), _v = new THREE.Vector3();

export class FX {
  constructor(scene, camera, layer) {
    this.scene = scene;
    this.camera = camera;
    this.layer = layer;
    this.vpW = innerWidth;
    this.vpH = innerHeight;

    // Partículas instanciadas
    this.pMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), MAX_P);
    this.pMesh.frustumCulled = false;
    this.pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.parts = [];
    for (let i = 0; i < MAX_P; i++) {
      this.parts.push({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0.05, grav: 12 });
      this.pMesh.setColorAt(i, _c.setHex(0xffffff));
      this.pMesh.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    this.pNext = 0;
    this.colorDirty = false;
    scene.add(this.pMesh);

    // Trazadoras
    const tGeo = new THREE.BoxGeometry(1, 1, 1);
    this.tracers = [];
    for (let i = 0; i < MAX_T; i++) {
      const m = new THREE.Mesh(tGeo, new THREE.MeshBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, life: 0 });
    }
    this.tNext = 0;

    // Pool fijo de números flotantes (sin createElement/remove durante el combate)
    this.floaters = [];
    for (let i = 0; i < MAX_F; i++) {
      const el = document.createElement('div');
      el.className = 'floater';
      el.style.display = 'none';
      this.layer.appendChild(el);
      this.floaters.push({ el, active: false, x: 0, y: 0, z: 0, life: 0 });
    }
    this.fNext = 0;
  }

  onResize(w, h) {
    this.vpW = w;
    this.vpH = h;
  }

  tracer(from, to, color) {
    const t = this.tracers[this.tNext];
    this.tNext = (this.tNext + 1) % MAX_T;
    const len = from.distanceTo(to);
    if (len < 0.5) return;
    t.mesh.position.copy(from).lerp(to, 0.5);
    t.mesh.lookAt(to);
    t.mesh.scale.set(0.038, 0.038, len);
    t.mesh.material.color.setHex(color);
    t.mesh.material.opacity = 0.88;
    t.mesh.visible = true;
    t.life = 0.065;
  }

  spawn(x, y, z, vx, vy, vz, color, size, life, grav = 12) {
    const i = this.pNext;
    this.pNext = (this.pNext + 1) % MAX_P;
    const p = this.parts[i];
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.size = size; p.life = p.max = life; p.grav = grav;
    this.pMesh.setColorAt(i, _c.setHex(color));
    this.colorDirty = true;
  }

  impact(p, nx, ny, nz, color, n = 6) {
    for (let i = 0; i < n; i++) {
      const s = 1.5 + Math.random() * 3.5;
      this.spawn(p.x, p.y, p.z,
        (nx + (Math.random() - 0.5) * 1.4) * s, (ny + (Math.random() - 0.3) * 1.4) * s, (nz + (Math.random() - 0.5) * 1.4) * s,
        color, 0.04 + Math.random() * 0.05, 0.25 + Math.random() * 0.25);
    }
  }

  burst(x, y, z, color, n = 22, speed = 6, size = 0.12) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.4 - 0.3, s = speed * (0.35 + Math.random() * 0.65);
      this.spawn(x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 2, Math.sin(a) * Math.cos(e) * s,
        color, size * (0.5 + Math.random()), 0.45 + Math.random() * 0.5);
    }
  }

  damageNumber(pos, amount, head, shield, bodyTopY = null, zone = 'body') {
    const f = this.floaters[this.fNext];
    this.fNext = (this.fNext + 1) % MAX_F;
    const zoneClass = head ? ' head' : zone === 'leg' ? ' leg' : shield ? ' shield' : '';
    f.el.className = 'floater' + zoneClass;
    f.el.textContent = Math.max(1, Math.round(amount));
    f.el.style.display = 'block';
    const baseY = bodyTopY !== null ? Math.max(pos.y + 0.65, bodyTopY + 0.36) : pos.y + 0.72;
    f.x = pos.x + (Math.random() - 0.5) * 0.48;
    f.y = baseY;
    f.z = pos.z + (Math.random() - 0.5) * 0.48;
    f.life = 0.88;
    f.active = true;
  }

  update(dt) {
    let any = false;
    for (let i = 0; i < MAX_P; i++) {
      const p = this.parts[i];
      if (p.life <= 0) continue;
      any = true;
      p.life -= dt;
      if (p.life <= 0) { _m.makeScale(0, 0, 0); this.pMesh.setMatrixAt(i, _m); continue; }
      p.vy -= p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.02) { p.y = 0.02; p.vy *= -0.35; p.vx *= 0.6; p.vz *= 0.6; }
      const s = p.size * Math.min(1, (p.life / p.max) * 2);
      _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(s, s, s));
      this.pMesh.setMatrixAt(i, _m);
    }
    if (any) this.pMesh.instanceMatrix.needsUpdate = true;
    if (this.colorDirty && this.pMesh.instanceColor) {
      this.pMesh.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }

    for (let i = 0; i < MAX_T; i++) {
      const t = this.tracers[i];
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / 0.065) * 0.88;
      if (t.life <= 0) t.mesh.visible = false;
    }

    const w = this.vpW, h = this.vpH;
    this.camera.updateMatrixWorld();
    for (let i = 0; i < MAX_F; i++) {
      const f = this.floaters[i];
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) { f.active = false; f.el.style.display = 'none'; continue; }
      f.y += dt * 1.95;
      _v.set(f.x, f.y, f.z).project(this.camera);
      if (_v.z > 1) { f.el.style.opacity = '0'; continue; }
      const sx = (_v.x * 0.5 + 0.5) * w;
      let sy = (-_v.y * 0.5 + 0.5) * h;
      if (Math.abs(sx - w * 0.5) < 42 && Math.abs(sy - h * 0.5) < 42) {
        sy = Math.min(sy, h * 0.5 - 46);
      }
      const pop = f.life > 0.72 ? 1.24 : 1.0;
      f.el.style.opacity = String(Math.min(1, f.life * 3.4));
      f.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${pop})`;
    }
  }

  clear() {
    for (let i = 0; i < MAX_F; i++) {
      this.floaters[i].active = false;
      this.floaters[i].el.style.display = 'none';
    }
  }
}
