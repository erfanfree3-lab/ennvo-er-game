// Free Fire Gloo Wall: larger cover (4.6m x 2.48m), exact 3-panel OBB collision for flush hugging,
// solid opaque finish that visibly cracks & shatters on damage (never turns faint/transparent).
import * as THREE from 'three';
import { computeAimedGlooTransform } from './aim.js';

const GLOO_HP = 450;
const WALL_W = 4.6;
const WALL_H = 2.48;
const WALL_T = 0.42;
const CENTER_W = 1.96;
const WING_W = 1.52;
const WING_X = 1.54;
const WING_Z = 0.28;
const WING_ANG = 0.34;
const MAX_GLOO_PER_ACTOR = 4;
const MAX_ACTIVE_GLOO = 16;

function createGlooTexture(damageStage = 0) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');

  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#aef1ff');
  grad.addColorStop(0.35, '#3b9eff');
  grad.addColorStop(0.75, '#206bd8');
  grad.addColorStop(1, '#154296');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);

  // Sculpted ice ridges
  for (let i = 0; i < 36; i++) {
    const x = (i * 67 + 19) % 256;
    const y = (i * 43 + 11) % 256;
    const r = 12 + (i % 5) * 7;
    g.fillStyle = i % 2 === 0 ? 'rgba(235,252,255,0.2)' : 'rgba(12,38,98,0.22)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  // Subtle crystalline frost lines
  g.strokeStyle = 'rgba(225, 250, 255, 0.38)';
  g.lineWidth = 2.5;
  for (let i = 0; i < 14; i++) {
    const x0 = (i * 53) % 256;
    const y0 = (i * 71) % 256;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x0 + ((i % 3) - 1) * 34, y0 + 28);
    g.stroke();
  }

  // Progressive impact cracks (stage 1 = cracked, stage 2 = heavily fractured before shatter)
  if (damageStage >= 1) {
    const crackCount = damageStage === 1 ? 10 : 22;
    for (let i = 0; i < crackCount; i++) {
      const cx = ((i * 79 + 37) % 210) + 23;
      const cy = ((i * 97 + 29) % 210) + 23;
      const branches = damageStage === 1 ? 3 : 5;
      for (let b = 0; b < branches; b++) {
        const ang = (b / branches) * Math.PI * 2 + (i * 0.7);
        const len = damageStage === 1 ? 26 + (i % 3) * 10 : 40 + (i % 4) * 12;
        const mx = cx + Math.cos(ang + 0.22) * (len * 0.5);
        const my = cy + Math.sin(ang + 0.22) * (len * 0.5);
        const ex = cx + Math.cos(ang) * len;
        const ey = cy + Math.sin(ang) * len;

        // Dark fracture core
        g.strokeStyle = damageStage === 2 ? 'rgba(6, 18, 48, 0.92)' : 'rgba(10, 28, 72, 0.78)';
        g.lineWidth = damageStage === 2 ? 4.2 : 2.8;
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(mx, my);
        g.lineTo(ex, ey);
        g.stroke();

        // Sharp white fracture highlight edge
        g.strokeStyle = 'rgba(245, 253, 255, 0.95)';
        g.lineWidth = 1.3;
        g.beginPath();
        g.moveTo(cx + 1, cy + 1);
        g.lineTo(mx + 1, my + 1);
        g.lineTo(ex + 1, ey + 1);
        g.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class GlooSystem {
  constructor(game) {
    this.game = game;
    this.world = game.world;
    this.scene = game.scene;
    this.walls = [];
    this.textures = [
      createGlooTexture(0),
      createGlooTexture(1),
      createGlooTexture(2),
    ];

    this.centerGeo = new THREE.BoxGeometry(CENTER_W, WALL_H, WALL_T);
    this.wingGeo = new THREE.BoxGeometry(WING_W, WALL_H * 0.93, WALL_T * 0.94);
    this.capGeo = new THREE.DodecahedronGeometry(0.62, 0);
    this.baseGeo = new THREE.BoxGeometry(CENTER_W + 0.1, 0.22, WALL_T + 0.14);

    // Pre-compiled shared opaque stage materials (0 runtime shader compile / clone lag!)
    this.stageMats = this.textures.map((tex) => {
      const m = new THREE.MeshStandardMaterial({
        map: tex,
        color: 0xffffff,
        emissive: 0x1655cc,
        emissiveIntensity: 0.24,
        roughness: 0.3,
        metalness: 0.08,
        flatShading: true,
        transparent: false,
        opacity: 1.0,
      });
      m.userData.shared = true;
      return m;
    });
    this.baseMat = this.stageMats[0];
    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0xd0f6ff,
      emissive: 0x4fb8ff,
      emissiveIntensity: 0.32,
      roughness: 0.2,
      metalness: 0.12,
      flatShading: true,
    });
    this.rimMat.userData.shared = true;
    this.ghostMat = new THREE.MeshBasicMaterial({
      color: 0x62d9ff,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.ghostMat.userData.shared = true;
    this.ghostWireMat = new THREE.MeshBasicMaterial({
      color: 0xbef4ff,
      transparent: true,
      opacity: 0.65,
      wireframe: true,
      depthWrite: false,
    });
    this.ghostWireMat.userData.shared = true;

    this._rayFn = (ox, oy, oz, dx, dy, dz, maxT, ignoreGloo = false) =>
      this.world.raycast(ox, oy, oz, dx, dy, dz, maxT, ignoreGloo);
    this._surfFn = (x, z, startY, ignoreGloo = false) =>
      (this.world.surfaceY ? this.world.surfaceY(x, z, startY, ignoreGloo) : 0);
    this._supportFn = (x, z, refY) =>
      (this.world.hasSupportAt ? this.world.hasSupportAt(x, z, refY) : true);

    this.ghostGroup = this._buildGroup(this.ghostMat, this.ghostWireMat);
    this.ghostGroup.visible = false;
    this.scene.add(this.ghostGroup);
  }

  _buildGroup(mainMat, topMat) {
    const group = new THREE.Group();
    const center = new THREE.Mesh(this.centerGeo, mainMat);
    center.position.set(0, WALL_H * 0.5, 0);

    const wingL = new THREE.Mesh(this.wingGeo, mainMat);
    wingL.position.set(-WING_X, WALL_H * 0.465, WING_Z);
    wingL.rotation.y = WING_ANG;

    const wingR = new THREE.Mesh(this.wingGeo, mainMat);
    wingR.position.set(WING_X, WALL_H * 0.465, WING_Z);
    wingR.rotation.y = -WING_ANG;

    const crestC = new THREE.Mesh(this.capGeo, topMat);
    crestC.scale.set(1.5, 0.55, 0.48);
    crestC.position.set(0, WALL_H + 0.04, 0);

    const crestL = new THREE.Mesh(this.capGeo, topMat);
    crestL.scale.set(1.1, 0.5, 0.44);
    crestL.position.set(-WING_X + 0.08, WALL_H * 0.93 + 0.03, WING_Z);

    const crestR = new THREE.Mesh(this.capGeo, topMat);
    crestR.scale.set(1.1, 0.5, 0.44);
    crestR.position.set(WING_X - 0.08, WALL_H * 0.93 + 0.03, WING_Z);

    const base = new THREE.Mesh(this.baseGeo, topMat);
    base.position.set(0, 0.11, 0);

    group.add(center, wingL, wingR, crestC, crestL, crestR, base);
    group.userData.panels = [center, wingL, wingR];
    return group;
  }

  computeGroundedTransform(actor) {
    const b = actor.body;
    return computeAimedGlooTransform({
      px: b.x,
      py: b.y,
      pz: b.z,
      yaw: actor.yaw,
      pitch: actor.pitch || 0,
      aimOrigin: actor.aimOrigin || null,
      aimDir: actor.camDir || null,
      raycastFn: this._rayFn,
      surfaceYFn: this._surfFn,
      hasSupportFn: this._supportFn,
      playableRect: this.world.playableRect || null,
    });
  }

  updateGhost(actor, visible) {
    if (!visible || !actor.alive) {
      this.ghostGroup.visible = false;
      return;
    }
    const tr = this.computeGroundedTransform(actor);
    if (tr.valid === false) {
      this.ghostGroup.visible = false;
      return;
    }
    this.ghostGroup.position.set(tr.x, tr.y, tr.z);
    this.ghostGroup.rotation.y = tr.yaw;
    this.ghostGroup.visible = true;
  }

  deploy(actor) {
    const tr = this.computeGroundedTransform(actor);
    if (tr.valid === false) return null;

    const owned = this.walls.filter((w) => w.owner === actor);
    while (owned.length >= MAX_GLOO_PER_ACTOR) {
      const oldest = owned.shift();
      this.remove(oldest);
    }
    while (this.walls.length >= MAX_ACTIVE_GLOO) {
      this.remove(this.walls[0]);
    }
    const group = this._buildGroup(this.stageMats[0], this.rimMat);
    group.position.set(tr.x, tr.y, tr.z);
    group.rotation.y = tr.yaw;
    group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    group.scale.set(1, 0.34, 1);
    this.scene.add(group);

    const wall = {
      hp: GLOO_HP,
      maxHp: GLOO_HP,
      stage: 0,
      mesh: group,
      panels: group.userData.panels,
      owner: actor,
      spawn: 0,
      colliders: [],
    };

    // Exact 3-panel OBB colliders matching center + angled wings so player can hug flush or stack on top
    const cosY = Math.cos(tr.yaw), sinY = Math.sin(tr.yaw);
    const toWorld = (lx, lz) => ({
      x: tr.x + lx * cosY + lz * sinY,
      z: tr.z - lx * sinY + lz * cosY,
    });

    const pCenter = toWorld(0, 0);
    wall.colliders.push(
      this.world.addObb(pCenter.x, tr.y, pCenter.z, CENTER_W * 0.5, tr.y + WALL_H, WALL_T * 0.5, tr.yaw, { gloo: wall })
    );
    const pLeft = toWorld(-WING_X, WING_Z);
    wall.colliders.push(
      this.world.addObb(pLeft.x, tr.y, pLeft.z, WING_W * 0.5, tr.y + WALL_H * 0.93, WALL_T * 0.47, tr.yaw + WING_ANG, { gloo: wall })
    );
    const pRight = toWorld(WING_X, WING_Z);
    wall.colliders.push(
      this.world.addObb(pRight.x, tr.y, pRight.z, WING_W * 0.5, tr.y + WALL_H * 0.93, WALL_T * 0.47, tr.yaw - WING_ANG, { gloo: wall })
    );

    this.walls.push(wall);
    this.game.fx.burst(tr.x, tr.y + 0.5, tr.z, 0x62d4ff, 10, 5.2, 0.10);
    this.game.sfx.gloo();
    return wall;
  }

  damage(wall, amount) {
    if (wall.hp <= 0) return;
    wall.hp -= amount;
    const p = wall.mesh.position;
    this.game.fx.burst(p.x, p.y + 1.1, p.z, 0xc8f4ff, 4, 3.6, 0.06);

    if (wall.hp <= 0) {
      this.remove(wall);
      return;
    }

    const ratio = wall.hp / wall.maxHp;
    const nextStage = ratio <= 0.36 ? 2 : ratio <= 0.72 ? 1 : 0;
    if (nextStage !== wall.stage) {
      wall.stage = nextStage;
      const mat = this.stageMats[nextStage];
      for (let i = 0; i < wall.panels.length; i++) {
        wall.panels[i].material = mat;
      }
      this.game.fx.burst(p.x, p.y + 1.25, p.z, 0x9ae8ff, 8, 5.0, 0.09);
    }
  }

  remove(wall, silent = false) {
    wall.hp = 0;
    for (const c of wall.colliders) this.world.remove(c);
    wall.colliders.length = 0;
    this.scene.remove(wall.mesh);
    if (!silent) {
      const p = wall.mesh.position;
      this.game.fx.burst(p.x, p.y + 1.1, p.z, 0x8ae8ff, 14, 6.8, 0.12);
      this.game.sfx.breakPiece(0.85);
    }
    const idx = this.walls.indexOf(wall);
    if (idx >= 0) this.walls.splice(idx, 1);
  }

  clearAll() {
    while (this.walls.length > 0) {
      this.remove(this.walls[this.walls.length - 1], true);
    }
    this.ghostGroup.visible = false;
  }

  update(dt) {
    for (let i = this.walls.length - 1; i >= 0; i--) {
      const w = this.walls[i];
      if (w.spawn < 1) {
        w.spawn = Math.min(1, w.spawn + dt * 24);
        const s = 0.38 + 0.62 * (1 - Math.pow(1 - w.spawn, 3));
        w.mesh.scale.set(1, s, 1);
      }
    }
  }
}
