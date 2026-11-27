// Mundo optimizado: hash espacial 2D O(1) para colisiones/raycasts, fusión de geometría estática,
// mapas reales seleccionables ('compound' Ciudad Bermuda y 'military' Base Militar) e importador .GLB real.
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { ARENA, rng32 } from './util.js';
import { rayAABB, hitN, rampHeight } from './physics.js';
import { TriMeshCollider } from './trimesh.js';

export const CLOCKTOWER_URL = './assets/free_fire_clocktower_3d_model_by_rs_ratul%20(1).glb';
const BOX_CELL = 16;

function prepBaseGeo(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

const _unitBox = prepBaseGeo(new THREE.BoxGeometry(1, 1, 1));
const _rockGeo = prepBaseGeo(new THREE.DodecahedronGeometry(1, 0));

function wedgeGeometry() {
  const a = [-0.5, 0, -0.5], b = [0.5, 0, -0.5], c = [0.5, 1, -0.5];
  const d = [-0.5, 0, 0.5], e = [0.5, 0, 0.5], f = [0.5, 1, 0.5];
  const tris = [
    a, c, b, d, e, f,
    a, d, f, a, f, c,
    b, c, f, b, f, e,
    a, b, e, a, e, d,
  ];
  const pos = tris.flat();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geo.computeVertexNormals();
  return geo;
}
const _wedgeGeo = wedgeGeometry();

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

class StaticBatcher {
  constructor() {
    this.buckets = new Map();
  }

  add(baseGeo, mat, x, y, z, sx, sy, sz, ry = 0, castShadow = true, receiveShadow = true, uvScale = 0.25) {
    let bucket = this.buckets.get(mat);
    if (!bucket) {
      bucket = { geos: [], castShadow, receiveShadow };
      this.buckets.set(mat, bucket);
    }
    const g = baseGeo.clone();
    _euler.set(0, ry, 0);
    _quat.setFromEuler(_euler);
    _pos.set(x, y, z);
    _scale.set(sx, sy, sz);
    _mat4.compose(_pos, _quat, _scale);
    g.applyMatrix4(_mat4);

    // Box-projected world UVs so concrete, brick, wood & roof textures tile 1:1 without stretching
    const pAttr = g.attributes.position;
    const nAttr = g.attributes.normal;
    const uAttr = g.attributes.uv;
    if (pAttr && nAttr && uAttr) {
      for (let i = 0; i < pAttr.count; i++) {
        const ax = Math.abs(nAttr.getX(i));
        const ay = Math.abs(nAttr.getY(i));
        const az = Math.abs(nAttr.getZ(i));
        const px = pAttr.getX(i), py = pAttr.getY(i), pz = pAttr.getZ(i);
        if (ay >= ax && ay >= az) {
          uAttr.setXY(i, px * uvScale, pz * uvScale);
        } else if (ax >= az) {
          uAttr.setXY(i, pz * uvScale, py * uvScale);
        } else {
          uAttr.setXY(i, px * uvScale, py * uvScale);
        }
      }
      uAttr.needsUpdate = true;
    }

    bucket.geos.push(g);
  }

  flush(scene) {
    for (const [mat, bucket] of this.buckets) {
      if (!bucket.geos.length) continue;
      const merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
      if (bucket.geos.length > 1) {
        for (let i = 0; i < bucket.geos.length; i++) bucket.geos[i].dispose();
      }
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      scene.add(mesh);
    }
    this.buckets.clear();
  }
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.boxes = [];
    this.obbs = [];
    this.ramps = [];
    this.pods = [];
    this.spawns = [];
    this.teamSpawns = [[], []];
    this.triMesh = null;
    this._terrainGrid = null;
    this.playableRect = null;
    this.groundBaseY = 0;
    this.arenaHalf = ARENA;
    this._grid = new Map();
    this._stamp = 1;
    this._rayList = [];
  }

  _nextStamp() {
    this._stamp++;
    if (this._stamp >= 0x7ffffff0) {
      for (let i = 0; i < this.boxes.length; i++) this.boxes[i]._stamp = 0;
      this._stamp = 1;
    }
    return this._stamp;
  }

  _cellKey(cx, cz) {
    return `${cx},${cz}`;
  }

  addBox(x0, y0, z0, x1, y1, z1, extra) {
    const c = { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 }, piece: null, _stamp: 0, _cells: [], ...extra };
    this.boxes.push(c);
    const cx0 = Math.floor(x0 / BOX_CELL), cx1 = Math.floor(x1 / BOX_CELL);
    const cz0 = Math.floor(z0 / BOX_CELL), cz1 = Math.floor(z1 / BOX_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = this._cellKey(cx, cz);
        let arr = this._grid.get(key);
        if (!arr) { arr = []; this._grid.set(key, arr); }
        arr.push(c);
        c._cells.push(arr);
      }
    }
    return c;
  }

  addObb(cx, y0, cz, hx, y1, hz, yaw, extra) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const obb = { cx, cz, y0, y1, hx, hz, cos: c, sin: s, yaw, ...extra };
    this.obbs.push(obb);
    return obb;
  }

  addRamp(x0, z0, x1, z1, y0, rise, dir, extra) {
    const rp = { x0, z0, x1, z1, y0, rise, dir, solid: false, piece: null, ...extra };
    this.ramps.push(rp);
    return rp;
  }

  remove(c) {
    let i = this.boxes.indexOf(c);
    if (i >= 0) {
      this.boxes.splice(i, 1);
      if (c._cells) {
        for (let k = 0; k < c._cells.length; k++) {
          const arr = c._cells[k];
          const idx = arr.indexOf(c);
          if (idx >= 0) arr.splice(idx, 1);
        }
      }
      return;
    }
    i = this.obbs.indexOf(c);
    if (i >= 0) {
      this.obbs.splice(i, 1);
      return;
    }
    i = this.ramps.indexOf(c);
    if (i >= 0) this.ramps.splice(i, 1);
  }

  queryBoxes(x0, z0, x1, z1, out) {
    out.length = 0;
    const cx0 = Math.floor(x0 / BOX_CELL), cx1 = Math.floor(x1 / BOX_CELL);
    const cz0 = Math.floor(z0 / BOX_CELL), cz1 = Math.floor(z1 / BOX_CELL);
    const stamp = this._nextStamp();
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const arr = this._grid.get(this._cellKey(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          out.push(c);
        }
      }
    }
    return out;
  }

  surfaceY(x, z, startY, ignoreGloo = false) {
    const topY = startY !== undefined ? startY : (this.triMesh ? this.triMesh.bounds.maxY + 3 : 3.0);
    const hit = this.raycast(x, topY, z, 0, -1, 0, topY + 3.0, ignoreGloo);
    if (!hit) {
      const tf = this.terrainFloorAt(x, z);
      return Number.isNaN(tf) ? 0 : tf;
    }
    return Math.max(0, topY - hit.t);
  }

  terrainFloorAt(x, z) {
    const tg = this._terrainGrid;
    if (!tg) return NaN;
    const gx = (x - tg.minX) / tg.step;
    const gz = (z - tg.minZ) / tg.step;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    if (ix < 0 || iz < 0 || ix >= tg.nx - 1 || iz >= tg.nz - 1) return NaN;
    const fx = gx - ix;
    const fz = gz - iz;
    const row0 = iz * tg.nx + ix;
    const h00 = tg.data[row0];
    const h10 = tg.data[row0 + 1];
    const h01 = tg.data[row0 + tg.nx];
    const h11 = tg.data[row0 + tg.nx + 1];
    if (Number.isNaN(h00) || Number.isNaN(h10) || Number.isNaN(h01) || Number.isNaN(h11)) {
      const rx = Math.round(gx);
      const rz = Math.round(gz);
      if (rx < 0 || rz < 0 || rx >= tg.nx || rz >= tg.nz) return NaN;
      return tg.data[rz * tg.nx + rx];
    }
    const h0 = h00 + (h10 - h00) * fx;
    const h1 = h01 + (h11 - h01) * fx;
    return h0 + (h1 - h0) * fz;
  }

  hasTerrainAt(x, z, margin = 1.5) {
    if (!this._terrainGrid) return true;
    if (Number.isNaN(this.terrainFloorAt(x, z))) return false;
    if (margin <= 0) return true;
    return !Number.isNaN(this.terrainFloorAt(x + margin, z)) &&
      !Number.isNaN(this.terrainFloorAt(x - margin, z)) &&
      !Number.isNaN(this.terrainFloorAt(x, z + margin)) &&
      !Number.isNaN(this.terrainFloorAt(x, z - margin));
  }

  hasSupportAt(x, z, refY = 2.0) {
    if (this.playableRect) {
      const pr = this.playableRect;
      if (x < pr.minX + 0.4 || x > pr.maxX - 0.4 || z < pr.minZ + 0.4 || z > pr.maxZ - 0.4) return false;
    }
    if (!this._terrainGrid) return true;
    if (this.hasTerrainAt(x, z, 0.2)) return true;
    const checkY = Math.max(refY + 1.0, this.groundBaseY + 2.0);
    const hit = this.raycast(x, checkY, z, 0, -1, 0, checkY + 6.0, true);
    return !!(hit && hit.kind !== 'ground');
  }

  raycast(ox, oy, oz, dx, dy, dz, maxT, ignoreGloo = false) {
    let best = maxT, res = null;
    if (dy < -1e-6) {
      const t = -oy / dy;
      if (t > 0 && t < best) { best = t; res = { t, kind: 'ground', collider: null, nx: 0, ny: 1, nz: 0 }; }
    }

    // Recorrido rápido DDA en celdas 2D del grid de cajas (evita escanear ~200 cajas cada raycast)
    const stamp = this._nextStamp();
    let cx = Math.floor(ox / BOX_CELL);
    let cz = Math.floor(oz / BOX_CELL);
    const endX = ox + dx * maxT;
    const endZ = oz + dz * maxT;
    const endCx = Math.floor(endX / BOX_CELL);
    const endCz = Math.floor(endZ / BOX_CELL);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(BOX_CELL / dx) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(BOX_CELL / dz) : Infinity;
    let tMaxX = stepX !== 0 ? ((cx + (stepX > 0 ? 1 : 0)) * BOX_CELL - ox) / dx : Infinity;
    let tMaxZ = stepZ !== 0 ? ((cz + (stepZ > 0 ? 1 : 0)) * BOX_CELL - oz) / dz : Infinity;
    const maxSteps = Math.abs(endCx - cx) + Math.abs(endCz - cz) + 2;

    for (let s = 0; s <= maxSteps; s++) {
      const arr = this._grid.get(this._cellKey(cx, cz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const c = arr[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          const t = rayAABB(ox, oy, oz, dx, dy, dz, c.min.x, c.min.y, c.min.z, c.max.x, c.max.y, c.max.z);
          if (t > 0 && t < best) { best = t; res = { t, kind: 'box', collider: c, nx: hitN[0], ny: hitN[1], nz: hitN[2] }; }
        }
      }
      if (cx === endCx && cz === endCz) break;
      if (Math.min(tMaxX, tMaxZ) > best) break;
      if (tMaxX < tMaxZ) { tMaxX += tDeltaX; cx += stepX; }
      else { tMaxZ += tDeltaZ; cz += stepZ; }
    }

    for (let i = 0; i < this.ramps.length; i++) {
      const rp = this.ramps[i];
      const alongX = rp.dir % 2 === 0;
      const L = alongX ? rp.x1 - rp.x0 : rp.z1 - rp.z0;
      const ux = rp.dir === 0 ? 1 : rp.dir === 2 ? -1 : 0;
      const uz = rp.dir === 1 ? 1 : rp.dir === 3 ? -1 : 0;
      const px = rp.dir === 2 ? rp.x1 : rp.x0, pz = rp.dir === 3 ? rp.z1 : rp.z0;
      const k = rp.rise / L;
      const f0 = rp.y0 + k * ((ox - px) * ux + (oz - pz) * uz) - oy;
      const den = k * (dx * ux + dz * uz) - dy;
      if (Math.abs(den) > 1e-7) {
        const t = -f0 / den;
        if (t > 0 && t < best) {
          const hx = ox + dx * t, hz = oz + dz * t;
          if (hx >= rp.x0 && hx <= rp.x1 && hz >= rp.z0 && hz <= rp.z1) {
            const s = (f0 > 0 ? -1 : 1) / Math.hypot(k, 1);
            best = t;
            res = { t, kind: 'ramp', collider: rp, nx: -k * ux * s, ny: s, nz: -k * uz * s };
          }
        }
      }
      if (rp.solid) {
        const t = rayAABB(ox, oy, oz, dx, dy, dz, rp.x0, rp.y0, rp.z0, rp.x1, rp.y0 + rp.rise, rp.z1);
        if (t > 0 && t < best) {
          const ex = ox + dx * t, ey = oy + dy * t, ez = oz + dz * t;
          if (ey <= rampHeight(rp, ex, ez) + 0.01) {
            best = t;
            res = { t, kind: 'box', collider: rp, nx: hitN[0], ny: hitN[1], nz: hitN[2] };
          }
        }
      }
    }

    for (let i = 0; i < this.obbs.length; i++) {
      const o = this.obbs[i];
      if (ignoreGloo && o.gloo) continue;
      const rx = ox - o.cx, rz = oz - o.cz;
      // Rotate world point & ray into local OBB frame (inverse of Y-rotation by yaw)
      const lx = rx * o.cos - rz * o.sin;
      const lz = rx * o.sin + rz * o.cos;
      const ldx = dx * o.cos - dz * o.sin;
      const ldz = dx * o.sin + dz * o.cos;
      const t = rayAABB(lx, oy, lz, ldx, dy, ldz, -o.hx, o.y0, -o.hz, o.hx, o.y1, o.hz);
      if (t > 0 && t < best) {
        best = t;
        const lnx = hitN[0], lny = hitN[1], lnz = hitN[2];
        const wnx = lnx * o.cos + lnz * o.sin;
        const wnz = -lnx * o.sin + lnz * o.cos;
        res = { t, kind: 'obb', collider: o, nx: wnx, ny: lny, nz: wnz };
      }
    }

    if (this.triMesh) {
      const th = this.triMesh.raycast(ox, oy, oz, dx, dy, dz, best);
      if (th && th.t < best) { best = th.t; res = th; }
    }
    return res;
  }

  isFree(x, z, margin = 1) {
    const lim = this.arenaHalf - 3.5;
    if (Math.abs(x) > lim || Math.abs(z) > lim) return false;
    if (this.playableRect) {
      const pr = this.playableRect;
      if (x < pr.minX + margin || x > pr.maxX - margin || z < pr.minZ + margin || z > pr.maxZ - margin) return false;
    }
    const near = this.queryBoxes(x - margin, z - margin, x + margin, z + margin, this._rayList);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (x + margin > c.min.x && x - margin < c.max.x && z + margin > c.min.z && z - margin < c.max.z) return false;
    }
    for (let i = 0; i < this.ramps.length; i++) {
      const rp = this.ramps[i];
      if (x + margin > rp.x0 && x - margin < rp.x1 && z + margin > rp.z0 && z - margin < rp.z1) return false;
    }
    if (this.triMesh) {
      if (this._terrainGrid && !this.hasTerrainAt(x, z, Math.max(1.5, margin))) return false;
      const sy = this.surfaceY(x, z);
      const diag = 0.7071;
      if (this.triMesh.raycast(x, sy + 0.9, z, 1, 0, 0, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, -1, 0, 0, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, 0, 0, 1, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, 0, 0, -1, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, diag, 0, diag, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, -diag, 0, diag, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, diag, 0, -diag, margin)) return false;
      if (this.triMesh.raycast(x, sy + 0.9, z, -diag, 0, -diag, margin)) return false;
    }
    return true;
  }
}

const _texCache = new Map();

function cachedCanvasTex(key, size, repeat, drawFn) {
  if (_texCache.has(key)) return _texCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  drawFn(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData.shared = true;
  _texCache.set(key, t);
  return t;
}

function groundTexture(tintA = 200, tintB = 188) {
  return cachedCanvasTex(`ground_${tintA}_${tintB}`, 256, 48, (g, size) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, size, size);
    const r = rng32(7);
    for (let i = 0; i < 700; i++) {
      const v = tintA + Math.floor(r() * 55);
      g.fillStyle = `rgba(${v},${v - 10},${tintB},${0.25 + r() * 0.45})`;
      const s = 1 + r() * 4;
      g.fillRect(r() * size, r() * size, s, s);
    }
    g.strokeStyle = 'rgba(110,80,75,0.22)';
    g.lineWidth = 1.2;
    for (let i = 0; i < 20; i++) {
      let x = r() * size, y = r() * size;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (r() - 0.5) * 40; y += (r() - 0.5) * 40; g.lineTo(x, y); }
      g.stroke();
    }
  });
}

function concreteTexture() {
  return cachedCanvasTex('concrete_pbr', 128, 1, (g, s) => {
    g.fillStyle = '#e8e4dc';
    g.fillRect(0, 0, s, s);
    const r = rng32(19);
    for (let i = 0; i < 420; i++) {
      const v = 205 + Math.floor(r() * 38);
      g.fillStyle = `rgba(${v},${v - 2},${v - 6},0.32)`;
      g.fillRect(r() * s, r() * s, 2 + r() * 5, 2 + r() * 5);
    }
    g.strokeStyle = 'rgba(120,115,108,0.18)';
    g.lineWidth = 1;
    for (let y = 0; y < s; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(s, y); g.stroke(); }
  });
}

function asphaltTexture() {
  return cachedCanvasTex('asphalt_pbr', 128, 1, (g, s) => {
    g.fillStyle = '#383d46';
    g.fillRect(0, 0, s, s);
    const r = rng32(43);
    for (let i = 0; i < 650; i++) {
      const v = 38 + Math.floor(r() * 45);
      g.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
      g.fillRect(r() * s, r() * s, 2, 2);
    }
    g.fillStyle = 'rgba(225,180,85,0.45)';
    g.fillRect(s * 0.48, 4, s * 0.04, s * 0.42);
    g.fillRect(s * 0.48, s * 0.54, s * 0.04, s * 0.42);
  });
}

function crateTexture() {
  return cachedCanvasTex('crate_pbr', 128, 1, (g, s) => {
    g.fillStyle = '#c89652';
    g.fillRect(0, 0, s, s);
    g.fillStyle = '#9a6d33';
    for (let y = 0; y < s; y += 24) g.fillRect(0, y, s, 2);
    g.strokeStyle = '#6f4b1f';
    g.lineWidth = 6;
    g.strokeRect(3, 3, s - 6, s - 6);
    g.beginPath(); g.moveTo(6, 6); g.lineTo(s - 6, s - 6); g.stroke();
  });
}

function roofTexture() {
  return cachedCanvasTex('roof_pbr', 128, 1, (g, s) => {
    g.fillStyle = '#d4d0ca';
    g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 16) {
      g.fillStyle = y % 32 === 0 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.1)';
      g.fillRect(0, y, s, 4);
    }
    for (let x = 0; x < s; x += 16) {
      g.fillStyle = 'rgba(0,0,0,0.08)';
      g.fillRect(x, 0, 2, s);
    }
  });
}

function std(color, extra = {}) {
  if (extra.metalness && extra.metalness > 0.25) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: extra.metalness, flatShading: true, ...extra });
  }
  const { roughness, metalness, flatShading, ...rest } = extra;
  return new THREE.MeshLambertMaterial({ color, ...rest });
}

// ---------------------------------------------------------------------------
// Built-in Clock Tower 3D GLB Preloader & Lag-Free Static Scene Optimizer
// ---------------------------------------------------------------------------
let _clockTowerRoot = null;
let _clockTowerPromise = null;

function optimizeGlbTemplate(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry) {
      o.geometry.userData.shared = true;
      o.geometry.computeBoundingSphere();
    }
    const isTerrain = /Base_|terrain|ground/i.test(o.name);
    const convertMat = (m) => {
      if (!m) return m;
      if (m.map) {
        m.map.colorSpace = THREE.SRGBColorSpace;
        m.map.anisotropy = 2;
        m.map.userData.shared = true;
      }
      if (!m.normalMap && !m.roughnessMap && !m.metalnessMap && !m.isMeshLambertMaterial) {
        const lam = new THREE.MeshLambertMaterial({
          name: m.name,
          color: m.color ? m.color.clone() : 0xffffff,
          map: m.map || null,
          transparent: !!m.transparent,
          opacity: m.opacity ?? 1,
          alphaTest: m.alphaTest ?? 0,
          side: isTerrain ? THREE.FrontSide : m.side,
          emissive: m.emissive ? m.emissive.clone() : 0x000000,
          emissiveMap: m.emissiveMap || null,
          emissiveIntensity: m.emissiveIntensity ?? 1,
          vertexColors: !!m.vertexColors,
        });
        lam.userData.shared = true;
        m.dispose?.();
        return lam;
      }
      m.userData.shared = true;
      if (isTerrain) m.side = THREE.FrontSide;
      if (m.roughness === undefined || m.roughness < 0.72) m.roughness = 0.85;
      if (m.metalness === undefined || m.metalness > 0.15) m.metalness = 0.0;
      m.envMapIntensity = 0.2;
      m.needsUpdate = true;
      return m;
    };
    if (Array.isArray(o.material)) {
      o.material = o.material.map(convertMat);
    } else if (o.material) {
      o.material = convertMat(o.material);
    }
  });
}

export function preloadClockTowerMap() {
  if (_clockTowerRoot) return Promise.resolve(_clockTowerRoot);
  if (_clockTowerPromise) return _clockTowerPromise;
  if (typeof document === 'undefined') return Promise.resolve(null);
  _clockTowerPromise = new Promise((resolve) => {
    const loader = new GLTFLoader();
    loader.load(
      CLOCKTOWER_URL,
      (gltf) => {
        const root = gltf.scene || gltf.scenes?.[0] || null;
        if (root) {
          optimizeGlbTemplate(root);
          _clockTowerRoot = root;
        }
        resolve(_clockTowerRoot);
      },
      undefined,
      () => resolve(null)
    );
  });
  return _clockTowerPromise;
}

// ---------------------------------------------------------------------------
// Mapa real importado desde .GLB (con interiores transitables y terreno)
// ---------------------------------------------------------------------------
export function buildGlbArena(world, scene, glbRoot, mode, opts = {}) {
  const root = glbRoot.clone(true);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const horiz = Math.max(size.x, size.z, 1);
  let scale = opts.fixedScale || 1;
  if (!opts.fixedScale) {
    if (horiz < 24) scale = 68 / horiz;
    else if (horiz > 200) scale = 136 / horiz;
  }

  root.scale.multiplyScalar(scale);
  root.updateMatrixWorld(true);
  box.setFromObject(root);
  box.getCenter(center);
  box.getSize(size);

  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= box.min.y - 0.15;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const isTerrain = /Base_|terrain|ground/i.test(o.name);
    const isSmallTrim = /Attachment/i.test(o.name);
    o.castShadow = !isTerrain && !isSmallTrim;
    o.receiveShadow = true;
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  });
  scene.add(root);

  world.triMesh = TriMeshCollider.fromObject3D(root);

  // Build O(1) terrain guard height grid from base terrain meshes so players/bots never fall under or leave the map
  const terrainGroup = new THREE.Group();
  root.traverse((o) => {
    if (o.isMesh && /Base_|terrain|ground/i.test(o.name)) {
      const m = new THREE.Mesh(o.geometry, o.material);
      m.matrixAutoUpdate = false;
      m.matrix.copy(o.matrixWorld);
      m.matrixWorld.copy(o.matrixWorld);
      terrainGroup.add(m);
    }
  });
  const terrainCollider = terrainGroup.children.length > 0 ? TriMeshCollider.fromObject3D(terrainGroup) : world.triMesh;
  const tb = terrainCollider.bounds;
  const step = 1.5;
  const minX = Math.floor(tb.minX - step);
  const minZ = Math.floor(tb.minZ - step);
  const nx = Math.max(4, Math.ceil((tb.maxX - minX + step) / step) + 1);
  const nz = Math.max(4, Math.ceil((tb.maxZ - minZ + step) / step) + 1);
  const data = new Float32Array(nx * nz);
  const tRayTop = tb.maxY + 4;
  const ys = [];
  let pMinX = Infinity, pMaxX = -Infinity, pMinZ = Infinity, pMaxZ = -Infinity;
  for (let iz = 0; iz < nz; iz++) {
    const gz = minZ + iz * step;
    for (let ix = 0; ix < nx; ix++) {
      const gx = minX + ix * step;
      const h = terrainCollider.raycast(gx, tRayTop, gz, 0, -1, 0, tRayTop + 4);
      if (h) {
        const y = Math.max(0.05, tRayTop - h.t);
        data[iz * nx + ix] = y;
        if ((ix & 3) === 0 && (iz & 3) === 0) ys.push(y);
        pMinX = Math.min(pMinX, gx);
        pMaxX = Math.max(pMaxX, gx);
        pMinZ = Math.min(pMinZ, gz);
        pMaxZ = Math.max(pMaxZ, gz);
      } else {
        data[iz * nx + ix] = NaN;
      }
    }
  }
  world._terrainGrid = { minX, minZ, step, nx, nz, data };

  const rayTop = (world.triMesh?.bounds?.maxY ?? 30) + 3;
  ys.sort((a, b) => a - b);
  const medianY = ys.length ? ys[Math.floor(ys.length * 0.48)] : 0;
  world.groundBaseY = medianY;

  if (!Number.isFinite(pMinX)) {
    pMinX = -size.x * 0.45; pMaxX = size.x * 0.45;
    pMinZ = -size.z * 0.45; pMaxZ = size.z * 0.45;
  }
  // Inset playable rectangle strictly inside terrain bounds so players/bots never walk off edges
  const inset = 2.6;
  const prMinX = Math.min(-12, pMinX + inset);
  const prMaxX = Math.max(12, pMaxX - inset);
  const prMinZ = Math.min(-12, pMinZ + inset);
  const prMaxZ = Math.max(12, pMaxZ - inset);
  world.playableRect = { minX: prMinX, maxX: prMaxX, minZ: prMinZ, maxZ: prMaxZ };

  const half = Math.max(48, Math.min(110, Math.ceil(Math.max(Math.abs(prMinX), Math.abs(prMaxX), Math.abs(prMinZ), Math.abs(prMaxZ)))));
  world.arenaHalf = half;

  const groundMat = new THREE.MeshLambertMaterial({ color: 0x5c6b47, map: groundTexture() });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 200, half * 2 + 200), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.04;
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  scene.add(ground);

  const wallH = Math.max(48, Math.ceil(rayTop + 20));
  world.addBox(prMinX - 16, -8, prMinZ - 16, prMaxX + 16, wallH, prMinZ);
  world.addBox(prMinX - 16, -8, prMaxZ, prMaxX + 16, wallH, prMaxZ + 16);
  world.addBox(prMinX - 16, -8, prMinZ, prMinX, wallH, prMaxZ);
  world.addBox(prMaxX, -8, prMinZ, prMaxX + 16, wallH, prMaxZ);

  const maxSpawnY = medianY + 7.5;
  const minSpawnY = Math.max(0.2, medianY - 6.5);
  const rng = rng32(mode === 'build' ? 101 : 202);
  const minSpacing = Math.min(18, half * 0.22);
  const diag = 0.7071;
  for (let i = 0; i < 4800 && world.spawns.length < 16; i++) {
    const x = prMinX + 4 + rng() * Math.max(4, (prMaxX - prMinX) - 8);
    const z = prMinZ + 4 + rng() * Math.max(4, (prMaxZ - prMinZ) - 8);
    if (!world.hasTerrainAt(x, z, 2.5)) continue;
    const sy = world.surfaceY(x, z, rayTop);
    if (sy < minSpawnY || sy > maxSpawnY) continue;
    // Ensure open sky headroom above spawn & 8-direction horizontal wall clearance
    if (world.triMesh.raycast(x, sy + 0.35, z, 0, 1, 0, 2.8)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, 1, 0, 0, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, -1, 0, 0, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, 0, 0, 1, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, 0, 0, -1, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, diag, 0, diag, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, -diag, 0, diag, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, diag, 0, -diag, 1.65)) continue;
    if (world.triMesh.raycast(x, sy + 0.95, z, -diag, 0, -diag, 1.65)) continue;
    let ok = true;
    for (const s of world.spawns) if (Math.hypot(s.x - x, s.z - z) < minSpacing) { ok = false; break; }
    if (ok) world.spawns.push({ x, y: sy, z });
  }
  for (let i = 0; i < 120 && world.spawns.length < 16; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r = half * (0.28 + (i % 5) * 0.08);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (x < prMinX + 3 || x > prMaxX - 3 || z < prMinZ + 3 || z > prMaxZ - 3) continue;
    if (!world.hasTerrainAt(x, z, 2.0)) continue;
    world.spawns.push({ x, y: world.surfaceY(x, z, rayTop), z });
  }
  for (let i = 0; i < 40 && world.pods.length < 8; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2;
    const r = half * (0.22 + (i % 3) * 0.11);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (x < prMinX + 3 || x > prMaxX - 3 || z < prMinZ + 3 || z > prMaxZ - 3) continue;
    if (!world.hasTerrainAt(x, z, 2.0)) continue;
    world.pods.push({ x, y: world.surfaceY(x, z, rayTop), z });
  }

  // Compute 4v4 opposing team hubs for CS Rank (opposite sides with clear headroom & box footprint)
  const findHub = (prefX, prefZ, fallbackX, fallbackZ) => {
    const offsets = [[0, 0], [1.8, 0], [-1.8, 0], [0, 1.8]];
    const spanX = Math.max(8, prMaxX - prMinX);
    const spanZ = Math.max(8, prMaxZ - prMinZ);
    let bestHub = null;
    let bestScore = -1e9;
    for (let t = 0; t < 240; t++) {
      const cx = t === 0 ? prefX : prMinX + 5 + rng() * Math.max(2, spanX - 10);
      const cz = t === 0 ? prefZ : prMinZ + 5 + rng() * Math.max(2, spanZ - 10);
      if (cx < prMinX + 4.5 || cx > prMaxX - 4.5 || cz < prMinZ + 4.5 || cz > prMaxZ - 4.5) continue;
      if (!world.hasTerrainAt(cx, cz, 3.4)) continue;
      const cy = world.surfaceY(cx, cz, rayTop);
      if (cy < minSpawnY || cy > maxSpawnY) continue;
      let ok = true;
      for (const [ox, oz] of offsets) {
        const px = cx + ox, pz = cz + oz;
        const py = world.surfaceY(px, pz, rayTop);
        if (Math.abs(py - cy) > 1.35 || world.triMesh.raycast(px, py + 0.4, pz, 0, 1, 0, 3.2)) { ok = false; break; }
        if (world.triMesh.raycast(px, py + 0.9, pz, 1, 0, 0, 1.1) || world.triMesh.raycast(px, py + 0.9, pz, -1, 0, 0, 1.1) ||
            world.triMesh.raycast(px, py + 0.9, pz, 0, 0, 1, 1.1) || world.triMesh.raycast(px, py + 0.9, pz, 0, 0, -1, 1.1)) {
          ok = false; break;
        }
      }
      if (!ok) continue;
      const distPref = Math.hypot(cx - prefX, cz - prefZ);
      const score = -distPref;
      if (score > bestScore) { bestScore = score; bestHub = { x: cx, y: cy, z: cz }; }
      if (distPref < 8) break;
    }
    if (!bestHub) {
      const sy = world.surfaceY(fallbackX, fallbackZ, rayTop);
      bestHub = { x: fallbackX, y: sy, z: fallbackZ };
    }
    return bestHub;
  };
  const blueHub = findHub(prMinX * 0.56, prMaxZ * 0.56, world.spawns[0].x, world.spawns[0].z);
  const redPrefX = -blueHub.x, redPrefZ = -blueHub.z;
  const redHub = findHub(redPrefX, redPrefZ, world.spawns[1]?.x || -blueHub.x, world.spawns[1]?.z || -blueHub.z);
  const buildSquadAt = (hub, lookAtHub) => {
    const yaw = Math.atan2(-(lookAtHub.x - hub.x), -(lookAtHub.z - hub.z));
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const slots = [
      [0, -0.8], [-1.7, -1.2], [1.7, -1.2], [0, -2.3],
    ];
    return slots.map(([sx, sf]) => {
      const x = clampBoxCoord(hub.x + rx * sx + fx * sf, prMinX + 2.5, prMaxX - 2.5);
      const z = clampBoxCoord(hub.z + rz * sx + fz * sf, prMinZ + 2.5, prMaxZ - 2.5);
      return { x, y: world.surfaceY(x, z, rayTop), z, yaw };
    });
  };
  world.teamSpawns = [buildSquadAt(blueHub, redHub), buildSquadAt(redHub, blueHub)];
}

function clampBoxCoord(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function buildSampleCompoundGroup() {
  const g = new THREE.Group();
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const floorMat = std(0x6c7c57);
  const wallMat = std(0xd8cfc2);
  const wallAccent = std(0x4b5c78);
  const woodMat = std(0x9a6b42);
  const roofMat = std(0x883a34);

  const boxMesh = (x0, y0, z0, x1, y1, z1, mat) => {
    const m = new THREE.Mesh(unit, mat);
    m.scale.set(x1 - x0, y1 - y0, z1 - z0);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    g.add(m);
  };

  boxMesh(-60, -0.2, -60, 60, 0, 60, floorMat);
  boxMesh(-12, 0, -60, 12, 0.04, 60, wallAccent);
  boxMesh(-60, 0, -12, 60, 0.04, 12, wallAccent);

  const addEnterableHouse = (hx, hz) => {
    boxMesh(hx - 7, 0, hz - 6, hx + 7, 0.14, hz + 6, woodMat);
    boxMesh(hx - 7, 0, hz - 6, hx - 1.5, 3.4, hz - 5.55, wallMat);
    boxMesh(hx + 1.5, 0, hz - 6, hx + 7, 3.4, hz - 5.55, wallMat);
    boxMesh(hx - 1.5, 2.6, hz - 6, hx + 1.5, 3.4, hz - 5.55, wallMat);
    boxMesh(hx - 7, 0, hz + 5.55, hx - 1.5, 3.4, hz + 6, wallMat);
    boxMesh(hx + 1.5, 0, hz + 5.55, hx + 7, 3.4, hz + 6, wallMat);
    boxMesh(hx - 1.5, 2.6, hz + 5.55, hx + 1.5, 3.4, hz + 6, wallMat);
    boxMesh(hx - 7, 0, hz - 5.55, hx - 6.55, 1.0, hz + 5.55, wallMat);
    boxMesh(hx - 7, 2.3, hz - 5.55, hx - 6.55, 3.4, hz + 5.55, wallMat);
    boxMesh(hx - 7, 1.0, hz - 5.55, hx - 6.55, 2.3, hz - 2.2, wallMat);
    boxMesh(hx - 7, 1.0, hz + 2.2, hx - 6.55, 2.3, hz + 5.55, wallMat);

    boxMesh(hx + 6.55, 0, hz - 5.55, hx + 7, 1.0, hz + 5.55, wallMat);
    boxMesh(hx + 6.55, 2.3, hz - 5.55, hx + 7, 3.4, hz + 5.55, wallMat);
    boxMesh(hx + 6.55, 1.0, hz - 5.55, hx + 7, 2.3, hz - 2.2, wallMat);
    boxMesh(hx + 6.55, 1.0, hz + 2.2, hx + 7, 2.3, hz + 5.55, wallMat);

    boxMesh(hx - 6.5, 0, hz - 0.2, hx - 1.8, 3.3, hz + 0.2, wallAccent);
    boxMesh(hx + 1.8, 0, hz - 0.2, hx + 6.5, 3.3, hz + 0.2, wallAccent);
    boxMesh(hx + 2.8, 0.14, hz - 4.0, hx + 4.4, 1.1, hz - 2.5, woodMat);
    boxMesh(hx - 7.3, 3.4, hz - 6.3, hx + 7.3, 3.7, hz + 6.3, roofMat);
    for (let s = 0; s < 8; s++) {
      boxMesh(hx + 7.0, 0, hz - 5.2 + s * 0.9, hx + 8.6, 0.46 * (s + 1), hz - 4.2 + s * 0.9, wallAccent);
    }
  };

  addEnterableHouse(-26, -24);
  addEnterableHouse(26, -24);
  addEnterableHouse(-26, 24);
  addEnterableHouse(26, 24);
  boxMesh(-6, 0, -2, -2, 1.4, 2, woodMat);
  boxMesh(2, 0, -2, 6, 1.4, 2, woodMat);
  return g;
}

// ---------------------------------------------------------------------------
// Arenas 3D estáticas fusionadas (~12 draw calls en total, 0 lag)
// mapId: 'peak' (Alpine Peak 3D) | 'compound' (Ciudad Bermuda) | 'military' (Base Militar)
// ---------------------------------------------------------------------------
export function buildArena(world, scene, seed, mode, mapId = 'peak') {
  const rng = rng32(seed);
  const isMil = mapId === 'military';
  const isPeak = mapId === 'peak';
  const batch = new StaticBatcher();

  const texConcrete = concreteTexture();
  const texCrate = crateTexture();
  const texRoof = roofTexture();
  const texRoad = asphaltTexture();

  const M = {
    rock: isMil
      ? [std(0x525d6b), std(0x636e7d), std(0x414a56)]
      : isPeak
      ? [std(0x5b636e), std(0x6c7580), std(0x474f59)]
      : [std(0x6b3f4a), std(0x7a4a50), std(0x5c3542)],
    concrete: std(isMil ? 0xcad0d6 : isPeak ? 0xe5dfd3 : 0xd9d2c5, { map: texConcrete, flatShading: false, roughness: 0.88 }),
    concreteDark: std(isMil ? 0x7c8694 : isPeak ? 0x8f8a82 : 0xa39c94, { map: texConcrete, flatShading: false, roughness: 0.9 }),
    road: new THREE.MeshLambertMaterial({
      color: 0xffffff, map: texRoad,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }),
    metal: std(isMil ? 0x2f3b4c : 0x353c4a, { metalness: 0.48, roughness: 0.46 }),
    crate: std(isMil ? 0xd0a24a : 0xe4b86a, { map: texCrate }),
    crateDark: std(0x9a6d36, { map: texCrate }),
    wood: std(0x784b2c, { map: texCrate }),
    roof: std(isMil ? 0x394b63 : isPeak ? 0x9c3d32 : 0x7e373a, { map: texRoof }),
    containers: [std(0x2a9d8f), std(0xe76f51), std(0xe9c46a), std(0x5b5f97), std(0xf2ede4)],
    glow: new THREE.MeshBasicMaterial({ color: 0x2de2c8 }),
    glowAmber: new THREE.MeshBasicMaterial({ color: 0xffb347 }),
  };

  const occupied = [];
  const mark = (x0, z0, x1, z1) => occupied.push({ x0, z0, x1, z1 });
  const isClear = (x0, z0, x1, z1, m = 3) => {
    if (x0 < -ARENA + 5 || x1 > ARENA - 5 || z0 < -ARENA + 5 || z1 > ARENA - 5) return false;
    for (const o of occupied) if (x1 + m > o.x0 && x0 - m < o.x1 && z1 + m > o.z0 && z0 - m < o.z1) return false;
    return true;
  };

  const block = (x0, y0, z0, x1, y1, z1, material, collide = true, shadow = true) => {
    batch.add(
      _unitBox, material,
      (x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5,
      x1 - x0, y1 - y0, z1 - z0,
      0, shadow, true
    );
    if (collide) world.addBox(x0, y0, z0, x1, y1, z1);
  };
  const wedge = (x0, z0, x1, z1, y0, rise, dir, material) => {
    const along = dir % 2 === 0 ? x1 - x0 : z1 - z0;
    const across = dir % 2 === 0 ? z1 - z0 : x1 - x0;
    const ry = [0, -Math.PI / 2, Math.PI, Math.PI / 2][dir];
    batch.add(_wedgeGeo, material, (x0 + x1) * 0.5, y0, (z0 + z1) * 0.5, along, rise, across, ry, true, true);
    world.addRamp(x0, z0, x1, z1, y0, rise, dir, { solid: true });
  };

  // --- Suelo ---
  const groundColor = isMil ? 0x6f7982 : isPeak ? 0x5c7347 : 0x998268;
  const groundMat = new THREE.MeshLambertMaterial({ color: groundColor, map: groundTexture() });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2 + 240, ARENA * 2 + 240), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  scene.add(ground);

  const patchGeo = new THREE.CircleGeometry(1, 7);
  patchGeo.rotateX(-Math.PI / 2);
  const patches = new THREE.InstancedMesh(patchGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), 160);
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  for (let i = 0; i < 160; i++) {
    dummy.position.set((rng() - 0.5) * ARENA * 2.1, 0.012 + i * 0.00002, (rng() - 0.5) * ARENA * 2.1);
    dummy.rotation.y = rng() * 6.28;
    dummy.scale.set(1.8 + rng() * 5.0, 1, 1.2 + rng() * 3.5);
    dummy.updateMatrix();
    patches.setMatrixAt(i, dummy.matrix);
    const hex = isMil ? (rng() < 0.5 ? 0x5c6670 : 0x808b96) : isPeak ? (rng() < 0.5 ? 0x4b6138 : 0x6c824e) : (rng() < 0.5 ? 0x7d6b56 : 0xb2926e);
    patches.setColorAt(i, col.setHex(hex).multiplyScalar(0.92 + rng() * 0.16));
  }
  patches.receiveShadow = true;
  patches.computeBoundingSphere();
  patches.matrixAutoUpdate = false;
  patches.updateMatrix();
  scene.add(patches);

  // --- Acantilados periféricos ---
  const A = ARENA;
  for (let i = 0; i < 4; i++) {
    const horiz = i < 2, s = i % 2 ? 1 : -1;
    let off = -A - 4;
    while (off < A + 4) {
      const len = 12 + rng() * 14, hgt = 9 + rng() * 9, deep = 8 + rng() * 6;
      const m = M.rock[Math.floor(rng() * 3)];
      if (horiz) block(off, 0, s > 0 ? A : -A - deep, off + len, hgt, s > 0 ? A + deep : -A, m, false, false);
      else block(s > 0 ? A : -A - deep, 0, off, s > 0 ? A + deep : -A, hgt, off + len, m, false, false);
      off += len;
    }
  }
  world.playableRect = { minX: -A + 0.4, maxX: A - 0.4, minZ: -A + 0.4, maxZ: A - 0.4 };
  world.addBox(-A - 20, -4, -A - 20, A + 20, 40, -A);
  world.addBox(-A - 20, -4, A, A + 20, 40, A + 20);
  world.addBox(-A - 20, -4, -A, -A, 40, A);
  world.addBox(A, -4, -A, A + 20, 40, A);

  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rng() * 0.2, d = 120 + rng() * 50;
    const w = 22 + rng() * 30, hgt = 18 + rng() * 32;
    batch.add(_unitBox, M.rock[i % 3], Math.cos(a) * d, hgt * 0.5, Math.sin(a) * d, w, hgt, w * (0.65 + rng() * 0.5), rng() * 3, false, false);
  }

  if (isPeak) {
    // --- ALPINE PEAK 3D (Compact 64m): Asphalt crossroads + 2-story Manor + 4 Watchtowers + Villas + Armored Trucks ---
    block(-ARENA + 4, 0, -4.2, ARENA - 4, 0.04, 4.2, M.road, false, false);
    block(-4.2, 0, -ARENA + 4, 4.2, 0.04, ARENA - 4, M.road, false, false);

    // Central 2-Story Tactical Manor
    block(-9.5, 0, -8.5, 9.5, 0.2, 8.5, M.concreteDark);
    block(-9.5, 0.2, -8.5, -2.4, 3.6, -8.0, M.concrete);
    block(2.4, 0.2, -8.5, 9.5, 3.6, -8.0, M.concrete);
    block(-2.4, 2.7, -8.5, 2.4, 3.6, -8.0, M.concreteDark);
    block(-9.5, 0.2, 8.0, -2.4, 3.6, 8.5, M.concrete);
    block(2.4, 0.2, 8.0, 9.5, 3.6, 8.5, M.concrete);
    block(-2.4, 2.7, 8.0, 2.4, 3.6, 8.5, M.concreteDark);
    block(-9.5, 0.2, -8.0, -9.0, 3.6, -2.2, M.concrete);
    block(-9.5, 0.2, 2.2, -9.0, 3.6, 8.0, M.concrete);
    block(9.0, 0.2, -8.0, 9.5, 3.6, -2.2, M.concrete);
    block(9.0, 0.2, 2.2, 9.5, 3.6, 8.0, M.concrete);
    block(-4.0, 0.2, -3.2, -2.6, 3.6, -1.8, M.concreteDark);
    block(2.6, 0.2, 1.8, 4.0, 3.6, 3.2, M.concreteDark);
    block(-6.4, 0.2, 4.0, -5.0, 1.5, 5.4, M.crate);
    block(-9.7, 3.6, -8.7, 9.7, 3.9, 8.7, M.concreteDark);
    block(-9.7, 3.9, -8.7, -3, 5.0, -8.3, M.concrete);
    block(3, 3.9, -8.7, 9.7, 5.0, -8.3, M.concrete);
    block(-9.7, 3.9, 8.3, -3, 5.0, 8.7, M.concrete);
    block(3, 3.9, 8.3, 9.7, 5.0, 8.7, M.concrete);
    wedge(-13.7, -2.2, -9.7, 2.2, 0, 3.9, 0, M.wood);
    wedge(9.7, -2.2, 13.7, 2.2, 0, 3.9, 2, M.wood);
    block(-6.8, 3.9, -5.8, -6.2, 7.2, -5.2, M.wood);
    block(6.2, 3.9, -5.8, 6.8, 7.2, -5.2, M.wood);
    block(-6.8, 3.9, 5.2, -6.2, 7.2, 5.8, M.wood);
    block(6.2, 3.9, 5.2, 6.8, 7.2, 5.8, M.wood);
    block(-7.4, 7.2, -6.4, 7.4, 7.6, 6.4, M.roof);
    block(-0.4, 7.6, -0.4, 0.4, 11.4, 0.4, M.metal, false, false);
    block(-0.5, 11.4, -0.5, 0.5, 12.0, 0.5, M.glowAmber, false, false);
    mark(-15, -10, 15, 10);
    world.pods.push({ x: 0, z: 0, y: 3.9 });

    // 4 Corner Sniper Watchtowers (inside compact 64m arena)
    const watchtower = (tx, tz) => {
      block(tx - 2.6, 0, tz - 2.6, tx - 2.1, 3.5, tz - 2.1, M.wood);
      block(tx + 2.1, 0, tz - 2.6, tx + 2.6, 3.5, tz - 2.1, M.wood);
      block(tx - 2.6, 0, tz + 2.1, tx - 2.1, 3.5, tz + 2.6, M.wood);
      block(tx + 2.1, 0, tz + 2.1, tx + 2.6, 3.5, tz + 2.6, M.wood);
      block(tx - 2.8, 3.4, tz - 2.8, tx + 2.8, 3.7, tz + 2.8, M.concreteDark);
      block(tx - 2.8, 3.7, tz - 2.8, tx + 2.8, 4.7, tz - 2.5, M.wood);
      block(tx - 2.8, 3.7, tz + 2.5, tx + 2.8, 4.7, tz + 2.8, M.wood);
      block(tx - 2.8, 3.7, tz - 2.5, tx - 2.5, 4.7, tz + 2.5, M.wood);
      block(tx - 2.6, 4.7, tz - 2.6, tx - 2.2, 6.6, tz - 2.2, M.wood);
      block(tx + 2.2, 4.7, tz - 2.6, tx + 2.6, 6.6, tz - 2.2, M.wood);
      block(tx - 2.6, 4.7, tz + 2.2, tx - 2.2, 6.6, tz + 2.6, M.wood);
      block(tx + 2.2, 4.7, tz + 2.2, tx + 2.6, 6.6, tz + 2.6, M.wood);
      block(tx - 3.2, 6.6, tz - 3.2, tx + 3.2, 7.0, tz + 3.2, M.roof);
      wedge(tx + 2.8, tz - 1.5, tx + 6.6, tz + 1.5, 0, 3.7, 2, M.wood);
      mark(tx - 4.5, tz - 4.5, tx + 8.0, tz + 4.5);
      world.pods.push({ x: tx, z: tz, y: 3.7 });
    };
    watchtower(-40, -38);
    watchtower(40, -38);
    watchtower(-40, 38);
    watchtower(40, 38);

    // 4 Enterable Tactical Villas along flanks
    const villa = (cx, cz) => {
      const sx = cx > 0 ? -1 : 1, sz = cz > 0 ? -1 : 1;
      const R = (x0, z0, x1, z1) => {
        const ax = cx + sx * x0, bx = cx + sx * x1, az = cz + sz * z0, bz = cz + sz * z1;
        return [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)];
      };
      const B = (x0, y0, z0, x1, y1, z1, m) => { const r = R(x0, z0, x1, z1); return block(r[0], y0, r[1], r[2], y1, r[3], m); };
      B(-6.0, 0, -5.0, 6.0, 0.16, 5.0, M.concreteDark);
      B(-6.0, 0.16, -5.0, 6.0, 1.0, -4.55, M.concrete);
      B(-6.0, 2.3, -5.0, 6.0, 3.4, -4.55, M.concrete);
      B(-6.0, 1.0, -5.0, -2.0, 2.3, -4.55, M.concrete);
      B(2.0, 1.0, -5.0, 6.0, 2.3, -4.55, M.concrete);
      B(-6.0, 0.16, 4.55, -1.4, 3.4, 5.0, M.concrete);
      B(1.4, 0.16, 4.55, 6.0, 3.4, 5.0, M.concrete);
      B(-1.4, 2.6, 4.55, 1.4, 3.4, 5.0, M.concrete);
      B(-6.0, 0.16, -4.55, -5.55, 3.4, -1.4, M.concrete);
      B(-6.0, 0.16, 1.4, -5.55, 3.4, 4.55, M.concrete);
      B(5.55, 0.16, -4.55, 6.0, 1.0, 4.55, M.concrete);
      B(5.55, 2.3, -4.55, 6.0, 3.4, 4.55, M.concrete);
      B(-3.6, 0.16, -3.2, -2.2, 1.3, -1.8, M.crate);
      B(2.2, 0.16, 1.8, 3.5, 1.3, 3.0, M.crateDark);
      B(-6.5, 3.4, -5.5, 6.5, 3.75, 5.5, M.roof);
      const r = R(6.2, -4.5, 8.6, 1.2);
      wedge(r[0], r[1], r[2], r[3], 0, 3.75, sz > 0 ? 1 : 3, M.wood);
      const o = R(-8.0, -6.5, 9.5, 6.5);
      mark(o[0], o[1], o[2], o[3]);
      world.pods.push({ x: cx + sx * 2.2, z: cz + sz * -2.2, y: 0.16 });
    };
    villa(-24, -21); villa(24, -21); villa(-24, 21); villa(24, 21);

    const truck = (vx, vz) => {
      block(vx - 3.2, 0.55, vz - 1.35, vx + 1.2, 2.55, vz + 1.35, M.containers[0]);
      block(vx + 1.2, 0.55, vz - 1.25, vx + 3.1, 2.15, vz + 1.25, M.metal);
      block(vx - 2.8, 0, vz - 1.4, vx - 1.8, 0.65, vz + 1.4, M.crateDark);
      block(vx + 1.7, 0, vz - 1.4, vx + 2.7, 0.65, vz + 1.4, M.crateDark);
      mark(vx - 4.2, vz - 2.6, vx + 4.2, vz + 2.6);
    };
    truck(-20, -2.5);
    truck(20, 2.5);
    truck(-2.5, 24);
  } else {
    // --- Torre / Relé central (Bermuda & Military) ---
    block(-7, 0, -7, 7, 3, 7, M.concrete);
    wedge(7, -2, 11, 2, 0, 3, 2, M.concreteDark);
    wedge(-11, -2, -7, 2, 0, 3, 0, M.concreteDark);
    wedge(-2, 7, 2, 11, 0, 3, 3, M.concreteDark);
    block(-0.6, 3, -0.6, 0.6, 12, 0.6, M.metal);
    block(-2, 9.5, -0.15, 2, 9.8, 0.15, M.metal, false, false);
    block(-0.3, 12, -0.3, 0.3, 12.5, 0.3, M.glowAmber, false, false);
    block(-7, 3, -7, -3, 4.1, -6.5, M.concreteDark);
    block(3, 3, -7, 7, 4.1, -6.5, M.concreteDark);
    block(-7, 3, 6.5, -3.5, 4.1, 7, M.concreteDark);
    block(3.5, 3, 6.5, 7, 4.1, 7, M.concreteDark);
    mark(-12, -8, 12, 12);

    if (isMil) {
      // --- BASE MILITAR (Compact 64m): Pista central + 4 Hangares transitables ---
      block(-54, 0, -5, 54, 0.04, 5, M.road, false, false);
      block(-5, 0, -54, 5, 0.04, 54, M.road, false, false);

      const hangar = (hx, hz) => {
        block(hx - 10, 0, hz - 7.5, hx + 10, 0.16, hz + 7.5, M.concreteDark);
        block(hx - 10, 0, hz - 7.5, hx - 9.4, 5.0, hz - 2.2, M.metal);
        block(hx - 10, 0, hz + 2.2, hx - 9.4, 5.0, hz + 7.5, M.metal);
        block(hx - 10, 3.2, hz - 2.2, hx - 9.4, 5.0, hz + 2.2, M.metal);

        block(hx + 9.4, 0, hz - 7.5, hx + 10, 5.0, hz - 2.2, M.metal);
        block(hx + 9.4, 0, hz + 2.2, hx + 10, 5.0, hz + 7.5, M.metal);
        block(hx + 9.4, 3.2, hz - 2.2, hx + 10, 5.0, hz + 2.2, M.metal);

        block(hx - 10, 0, hz - 7.5, hx - 4.0, 5.0, hz - 6.9, M.concrete);
        block(hx + 4.0, 0, hz - 7.5, hx + 10, 5.0, hz - 6.9, M.concrete);
        block(hx - 4.0, 3.6, hz - 7.5, hx + 4.0, 5.0, hz - 6.9, M.roof);

        block(hx - 10, 0, hz + 6.9, hx - 4.0, 5.0, hz + 7.5, M.concrete);
        block(hx + 4.0, 0, hz + 6.9, hx + 10, 5.0, hz + 7.5, M.concrete);
        block(hx - 4.0, 3.6, hz + 6.9, hx + 4.0, 5.0, hz + 7.5, M.roof);

        block(hx - 10.4, 5.0, hz - 7.9, hx + 10.4, 5.4, hz + 7.9, M.roof);
        wedge(hx + 10.4, hz - 2.0, hx + 15.2, hz + 2.0, 0, 5.4, 2, M.concreteDark);
        block(hx - 4.8, 0.16, hz - 3.2, hx - 3.0, 1.5, hz - 1.4, M.crate);
        block(hx + 2.8, 0.16, hz + 1.4, hx + 4.8, 1.5, hz + 3.2, M.crateDark);
        mark(hx - 12, hz - 9, hx + 16.5, hz + 9);
        world.pods.push({ x: hx, z: hz, y: 0.16 });
      };
      hangar(-30, -30);
      hangar(30, 30);
      hangar(-30, 30);
      hangar(30, -30);
    } else {
      // --- CIUDAD BERMUDA (Compact 64m): 4 Casas con interior transitable ---
      const house = (cx, cz) => {
        const sx = cx > 0 ? -1 : 1, sz = cz > 0 ? -1 : 1;
        const R = (x0, z0, x1, z1) => {
          const ax = cx + sx * x0, bx = cx + sx * x1, az = cz + sz * z0, bz = cz + sz * z1;
          return [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)];
        };
        const B = (x0, y0, z0, x1, y1, z1, mat) => { const r = R(x0, z0, x1, z1); return block(r[0], y0, r[1], r[2], y1, r[3], mat); };

        B(-6.5, 0, -5.5, 6.5, 0.14, 5.5, M.concreteDark);
        B(-6.5, 0, -5.5, 6.5, 1.0, -5.05, M.concrete);
        B(-6.5, 2.3, -5.5, 6.5, 3.3, -5.05, M.concrete);
        B(-6.5, 1.0, -5.5, -2.2, 2.3, -5.05, M.concrete);
        B(2.2, 1.0, -5.5, 6.5, 2.3, -5.05, M.concrete);
        B(-6.5, 0, 5.05, -1.4, 3.3, 5.5, M.concrete);
        B(1.4, 0, 5.05, 6.5, 3.3, 5.5, M.concrete);
        B(-1.4, 2.6, 5.05, 1.4, 3.3, 5.5, M.concrete);
        B(-6.5, 0, -5.05, -6.05, 3.3, -1.4, M.concrete);
        B(-6.5, 0, 1.4, -6.05, 3.3, 5.05, M.concrete);
        B(-6.5, 2.6, -1.4, -6.05, 3.3, 1.4, M.concrete);
        B(6.05, 0, -5.05, 6.5, 1.0, 5.05, M.concrete);
        B(6.05, 2.3, -5.05, 6.5, 3.3, 5.05, M.concrete);
        B(6.05, 1.0, -5.05, 6.5, 2.3, -2, M.concrete);
        B(6.05, 1.0, 2, 6.5, 2.3, 5.05, M.concrete);
        B(-6.0, 0, -0.2, -1.8, 3.2, 0.2, M.metal);
        B(-4.2, 0.14, -3.8, -2.8, 1.25, -2.4, M.crate);
        B(2.4, 0.14, 1.8, 3.7, 1.25, 3.1, M.crateDark);
        B(-6.7, 3.3, -5.7, 6.7, 3.6, 5.7, M.roof);
        const r = R(6.7, -5.0, 8.7, 1.0);
        wedge(r[0], r[1], r[2], r[3], 0, 3.6, sz > 0 ? 1 : 3, M.concreteDark);

        const o = R(-8.5, -7, 9.5, 7);
        mark(o[0], o[1], o[2], o[3]);
        world.pods.push({ x: cx + sx * 2.6, z: cz + sz * -2.6, y: 0.14 });
      };
      house(32, 30); house(-32, 30); house(32, -30); house(-32, -30);
    }
  }

  // --- Mesetas elevadas (inside compact 64m arena) ---
  const mesa = (cx, cz, sx) => {
    const X = (a, b) => [Math.min(cx + sx * a, cx + sx * b), Math.max(cx + sx * a, cx + sx * b)];
    let x = X(-7, 7);
    block(x[0], 0, cz - 5, x[1], 3, cz + 5, M.rock[0]);
    x = X(-7, 0);
    block(x[0], 3, cz - 5, x[1], 6, cz + 2, M.rock[1]);
    x = X(7, 11);
    wedge(x[0], cz - 2, x[1], cz + 2, 0, 3, sx > 0 ? 2 : 0, M.rock[2]);
    x = X(0, 4);
    wedge(x[0], cz - 5, x[1], cz - 2, 3, 3, sx > 0 ? 2 : 0, M.rock[2]);
    x = X(-8, 12);
    mark(x[0], cz - 6, x[1], cz + 6);
    world.pods.push({ x: cx + sx * -3.5, z: cz - 1.5, y: 6 });
  };
  if (!isPeak) {
    mesa(-46, 3, 1); mesa(16, -46, -1); mesa(16, 46, 1); mesa(46, -2, -1);
  } else {
    mesa(-49, 2, 1); mesa(49, -2, -1);
  }

  const dense = mode === 'nobuild';
  const scatter = (count, tries, fn) => {
    let placed = 0;
    for (let i = 0; i < tries && placed < count; i++) {
      const x = (rng() - 0.5) * (ARENA * 2 - 14), z = (rng() - 0.5) * (ARENA * 2 - 14);
      if (fn(x, z)) placed++;
    }
  };

  scatter(isMil ? 10 : dense ? 9 : 7, 320, (x, z) => {
    const rot = rng() < 0.5, w = rot ? 6.0 : 2.5, d = rot ? 2.5 : 6.0;
    if (!isClear(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 3.0)) return false;
    const mat = M.containers[Math.floor(rng() * M.containers.length)];
    block(x - w / 2, 0, z - d / 2, x + w / 2, 2.6, z + d / 2, mat);
    if (rng() < 0.25) {
      const mat2 = M.containers[Math.floor(rng() * M.containers.length)];
      block(x - w / 2, 2.6, z - d / 2, x + w / 2, 5.2, z + d / 2, mat2);
    }
    mark(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
    return true;
  });

  scatter(dense ? 14 : 10, 400, (x, z) => {
    if (!isClear(x - 1.6, z - 1.6, x + 2.4, z + 2.4, 2.6)) return false;
    const s = 1.3, n = 1 + Math.floor(rng() * 3);
    const offs = [[0, 0], [1.5, 0.25], [0.3, 1.55]];
    for (let k = 0; k < n; k++) {
      const ox = x + offs[k][0], oz = z + offs[k][1];
      block(ox - s / 2, 0, oz - s / 2, ox + s / 2, s, oz + s / 2, k % 2 ? M.crateDark : M.crate);
    }
    mark(x - 0.7, z - 0.7, x + 2.2, z + 2.2);
    return true;
  });

  scatter(dense ? 14 : 10, 400, (x, z) => {
    const rot = rng() < 0.5, w = rot ? 0.5 : 3.4, d = rot ? 3.4 : 0.5;
    if (!isClear(x - w / 2, z - d / 2, x + w / 2, z + d / 2, 2.8)) return false;
    block(x - w / 2, 0, z - d / 2, x + w / 2, 1.1, z + d / 2, M.concreteDark);
    mark(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
    return true;
  });

  scatter(dense ? 14 : 10, 400, (x, z) => {
    const sx = 2.2 + rng() * 2.2, sy = 1.5 + rng() * 1.9, sz = 2.2 + rng() * 2.2;
    if (!isClear(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, 2.8)) return false;
    const ry = Math.floor(rng() * 4) * (Math.PI / 2) + (rng() - 0.5) * 0.3;
    batch.add(_rockGeo, M.rock[Math.floor(rng() * 3)], x, sy * 0.38, z, sx * 0.6, sy * 0.72, sz * 0.6, ry, true, true);
    world.addBox(x - sx * 0.42, 0, z - sz * 0.42, x + sx * 0.42, sy * 0.86, z + sz * 0.42);
    mark(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2);
    return true;
  });

  scatter(dense ? 7 : 5, 240, (x, z) => {
    if (!isClear(x - 0.4, z - 0.4, x + 0.4, z + 0.4, 4)) return false;
    block(x - 0.35, 0, z - 0.35, x + 0.35, 5, z + 0.35, M.metal);
    block(x - 0.45, 5, z - 0.45, x + 0.45, 5.35, z + 0.45, M.glow, false, false);
    mark(x - 0.4, z - 0.4, x + 0.4, z + 0.4);
    return true;
  });

  if (!isMil) {
    const treeCount = isPeak ? 24 : 16;
    const treePos = [];
    scatter(treeCount, 500, (x, z) => {
      if (isPeak && (Math.abs(x) < 6 || Math.abs(z) < 6)) return false;
      if (!isClear(x - 1.2, z - 1.2, x + 1.2, z + 1.2, 2.8)) return false;
      treePos.push({ x, z, sc: 0.85 + rng() * 0.42, ry: rng() * 6.28 });
      world.addBox(x - 0.42, 0, z - 0.42, x + 0.42, 3.2, z + 0.42);
      mark(x - 1.4, z - 1.4, x + 1.4, z + 1.4);
      return true;
    });
    if (treePos.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.24, 0.36, 3.2, 7);
      const crownGeo1 = new THREE.ConeGeometry(1.9, 3.2, 7);
      const crownGeo2 = new THREE.ConeGeometry(1.35, 2.6, 7);
      const trunks = new THREE.InstancedMesh(trunkGeo, M.wood, treePos.length);
      const crowns1 = new THREE.InstancedMesh(crownGeo1, std(0xffffff, { roughness: 0.88 }), treePos.length);
      const crowns2 = new THREE.InstancedMesh(crownGeo2, std(0xffffff, { roughness: 0.85 }), treePos.length);
      for (let i = 0; i < treePos.length; i++) {
        const tp = treePos[i];
        dummy.position.set(tp.x, 1.6 * tp.sc, tp.z);
        dummy.rotation.set(0, tp.ry, 0);
        dummy.scale.set(tp.sc, tp.sc, tp.sc);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tp.x, 3.8 * tp.sc, tp.z);
        dummy.updateMatrix();
        crowns1.setMatrixAt(i, dummy.matrix);
        crowns1.setColorAt(i, col.setHex(isPeak ? 0x2f5d38 : 0x3f6b36).multiplyScalar(0.88 + (i % 5) * 0.05));

        dummy.position.set(tp.x, 5.4 * tp.sc, tp.z);
        dummy.updateMatrix();
        crowns2.setMatrixAt(i, dummy.matrix);
        crowns2.setColorAt(i, col.setHex(isPeak ? 0x3b7245 : 0x4b7d40).multiplyScalar(0.9 + (i % 4) * 0.05));
      }
      for (const m of [trunks, crowns1, crowns2]) {
        m.castShadow = true;
        m.receiveShadow = true;
        m.computeBoundingSphere();
        m.matrixAutoUpdate = false;
        m.updateMatrix();
        scene.add(m);
      }
    }
  }

  batch.flush(scene);

  scatter(6, 320, (x, z) => {
    if (!isClear(x - 1, z - 1, x + 1, z + 1, 3)) return false;
    world.pods.push({ x, z });
    mark(x - 1, z - 1, x + 1, z + 1);
    return true;
  });

  for (let i = 0; i < 4000 && world.spawns.length < 16; i++) {
    const x = (rng() - 0.5) * (ARENA * 2 - 18), z = (rng() - 0.5) * (ARENA * 2 - 18);
    if (!world.isFree(x, z, 1.8)) continue;
    let ok = true;
    for (const s of world.spawns) if (Math.hypot(s.x - x, s.z - z) < 16) { ok = false; break; }
    if (ok) world.spawns.push({ x, z });
  }
  for (let i = 0; world.spawns.length < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const r = ARENA - 10;
    world.spawns.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
  }

  // Reserve clean opposing 4v4 team hubs on North/South or East/West open lanes for CS Rank
  const findProcHub = (tx, tz) => {
    for (let r = 0; r <= 24; r += 3) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const x = clampBoxCoord(tx + Math.cos(ang) * r, -ARENA + 7, ARENA - 7);
        const z = clampBoxCoord(tz + Math.sin(ang) * r, -ARENA + 7, ARENA - 7);
        if (world.isFree(x, z, 3.6)) return { x, y: 0, z };
        if (r === 0) break;
      }
    }
    return { x: tx, y: 0, z: tz };
  };
  const bHub = findProcHub(-38, 38);
  const rHub = findProcHub(38, -38);
  const makeProcSquad = (hub, lookHub) => {
    const yaw = Math.atan2(-(lookHub.x - hub.x), -(lookHub.z - hub.z));
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    return [[0, -0.7], [-1.7, -1.1], [1.7, -1.1], [0, -2.2]].map(([sx, sf]) => ({
      x: hub.x + rx * sx + fx * sf,
      y: 0,
      z: hub.z + rz * sx + fz * sf,
      yaw,
    }));
  };
  world.teamSpawns = [makeProcSquad(bHub, rHub), makeProcSquad(rHub, bHub)];
}

// ---------------------------------------------------------------------------
// Training Ground Arena: Clean Open Range + Cover Crates + 2 Stationary Target Pads
// ---------------------------------------------------------------------------
export function buildTrainingArena(world, scene) {
  const half = 42;
  world.arenaHalf = half;
  world.playableRect = { minX: -half + 0.8, maxX: half - 0.8, minZ: -half + 0.8, maxZ: half - 0.8 };

  const batch = new StaticBatcher();
  const texConcrete = concreteTexture();
  const texCrate = crateTexture();
  const texRoad = asphaltTexture();

  const M = {
    floor: new THREE.MeshLambertMaterial({ color: 0xd0cbc2, map: texRoad }),
    concrete: std(0xd8d3c9, { map: texConcrete, roughness: 0.86 }),
    wall: std(0x465163, { map: texConcrete, roughness: 0.82 }),
    crate: std(0xe0b263, { map: texCrate }),
    pad: new THREE.MeshBasicMaterial({ color: 0xff4655 }),
    accent: new THREE.MeshBasicMaterial({ color: 0x2de2c8 }),
  };

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 80, half * 2 + 80), M.floor);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.matrixAutoUpdate = false;
  ground.updateMatrix();
  scene.add(ground);

  const block = (x0, y0, z0, x1, y1, z1, mat, collide = true) => {
    batch.add(_unitBox, mat, (x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5, x1 - x0, y1 - y0, z1 - z0, 0, true, true);
    if (collide) world.addBox(x0, y0, z0, x1, y1, z1);
  };

  // Perimeter range walls
  block(-half - 2, -2, -half - 2, half + 2, 7.5, -half, M.wall);
  block(-half - 2, -2, half, half + 2, 7.5, half + 2, M.wall);
  block(-half - 2, -2, -half, -half, 7.5, half, M.wall);
  block(half, -2, -half, half + 2, 7.5, half, M.wall);

  // Side cover crates & peeking walls (leaves center sightline 100% open to both target bots)
  block(-11, 0, 2, -8.5, 1.4, 4.5, M.crate);
  block(8.5, 0, 1, 11, 1.8, 3.5, M.crate);
  block(-14, 0, -9, -11, 2.2, -7.5, M.concrete);
  block(12, 0, -14, 15, 2.2, -12.5, M.concrete);
  block(-6, 0, -24, 6, 3.2, -22.5, M.wall);

  // Target pad floor highlights for the 2 standing target bots
  block(-1.2, 0.01, -4.2, 1.2, 0.04, -1.8, M.pad, false);
  block(4.8, 0.01, -11.2, 7.2, 0.04, -8.8, M.pad, false);
  // Player spawn lane strip
  block(-1.5, 0.01, 10.5, 1.5, 0.04, 13.5, M.accent, false);

  batch.flush(scene);

  // Player spawn (0, 0, 12, facing -Z directly toward targets) + 2 dummy spawns
  world.spawns = [
    { x: 0, y: 0, z: 12, yaw: 0 },
    { x: 0, y: 0, z: -3, yaw: Math.PI },
    { x: 6, y: 0, z: -10, yaw: Math.PI },
  ];
  world.trainingTargets = [
    { x: 0, y: 0, z: -3, yaw: Math.PI, name: 'BOT-1 (15M)', shield: 0 },
    { x: 6, y: 0, z: -10, yaw: Math.PI, name: 'BOT-2 (22M)', shield: 50 },
  ];
}

