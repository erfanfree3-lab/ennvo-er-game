// Spatial-grid Triangle Mesh Collider for real imported .GLB maps (walkable interiors, doors, stairs, rooms).
import * as THREE from 'three';
import { rayTriangle } from './aim.js';

const CELL = 4.0;
const STEP_HEIGHT = 0.36;
const EPS = 0.002;

/**
 * Closest point on 3D triangle (ax..cz) to point (px, py, pz). Writes result to out {x, y, z}.
 */
export function closestPointOnTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out.x = ax; out.y = ay; out.z = az; return; }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out.x = bx; out.y = by; out.z = bz; return; }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out.x = ax + v * abx; out.y = ay + v * aby; out.z = az + v * abz;
    return;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out.x = cx; out.y = cy; out.z = cz; return; }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out.x = ax + w * acx; out.y = ay + w * acy; out.z = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out.x = bx + w * (cx - bx); out.y = by + w * (cy - by); out.z = bz + w * (cz - bz);
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out.x = ax + abx * v + acx * w;
  out.y = ay + aby * v + acy * w;
  out.z = az + abz * v + acz * w;
}

const _cp = { x: 0, y: 0, z: 0 };
const _va = new THREE.Vector3(), _vb = new THREE.Vector3(), _vc = new THREE.Vector3();

export class TriMeshCollider {
  constructor() {
    this.tris = [];
    this.grid = new Map();
    this.bounds = { minX: -110, maxX: 110, minZ: -110, maxZ: 110, maxY: 30 };
    this._visited = new Uint32Array(0);
    this._stamp = 1;
    this._nearby = [];
  }

  static fromObject3D(root) {
    const col = new TriMeshCollider();
    root.updateMatrixWorld(true);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = -Infinity;

    root.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const geo = obj.geometry;
      const pos = geo.attributes.position;
      if (!pos) return;
      const idx = geo.index;
      const mat = obj.matrixWorld;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

      for (let i = 0; i < triCount; i++) {
        const i0 = idx ? idx.getX(i * 3) : i * 3;
        const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
        const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;

        _va.fromBufferAttribute(pos, i0).applyMatrix4(mat);
        _vb.fromBufferAttribute(pos, i1).applyMatrix4(mat);
        _vc.fromBufferAttribute(pos, i2).applyMatrix4(mat);

        const ux = _vb.x - _va.x, uy = _vb.y - _va.y, uz = _vb.z - _va.z;
        const vx = _vc.x - _va.x, vy = _vc.y - _va.y, vz = _vc.z - _va.z;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz);
        if (nl < 0.002) continue;
        nx /= nl; ny /= nl; nz /= nl;

        const tMinX = Math.min(_va.x, _vb.x, _vc.x);
        const tMaxX = Math.max(_va.x, _vb.x, _vc.x);
        const tMinY = Math.min(_va.y, _vb.y, _vc.y);
        const tMaxY = Math.max(_va.y, _vb.y, _vc.y);
        const tMinZ = Math.min(_va.z, _vb.z, _vc.z);
        const tMaxZ = Math.max(_va.z, _vb.z, _vc.z);

        minX = Math.min(minX, tMinX); maxX = Math.max(maxX, tMaxX);
        minZ = Math.min(minZ, tMinZ); maxZ = Math.max(maxZ, tMaxZ);
        maxY = Math.max(maxY, tMaxY);

        col._addTri({
          ax: _va.x, ay: _va.y, az: _va.z,
          bx: _vb.x, by: _vb.y, bz: _vb.z,
          cx: _vc.x, cy: _vc.y, cz: _vc.z,
          nx, ny, nz,
          minX: tMinX, maxX: tMaxX, minY: tMinY, maxY: tMaxY, minZ: tMinZ, maxZ: tMaxZ,
        });
      }
    });

    if (col.tris.length > 0) {
      col.bounds = { minX, maxX, minZ, maxZ, maxY };
      col._visited = new Uint32Array(col.tris.length);
    }
    return col;
  }

  _key(cx, cz) {
    return `${cx},${cz}`;
  }

  _addTri(tri) {
    const id = this.tris.length;
    tri.id = id;
    this.tris.push(tri);
    const cx0 = Math.floor(tri.minX / CELL);
    const cx1 = Math.floor(tri.maxX / CELL);
    const cz0 = Math.floor(tri.minZ / CELL);
    const cz1 = Math.floor(tri.maxZ / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = this._key(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(tri);
      }
    }
  }

  _nextStamp() {
    this._stamp++;
    if (this._stamp >= 0xfffffff0) {
      this._visited.fill(0);
      this._stamp = 1;
    }
    return this._stamp;
  }

  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    if (this.tris.length === 0) return null;
    const ex = ox + dx * maxT;
    const ez = oz + dz * maxT;
    const cx0 = Math.floor(Math.min(ox, ex) / CELL);
    const cx1 = Math.floor(Math.max(ox, ex) / CELL);
    const cz0 = Math.floor(Math.min(oz, ez) / CELL);
    const cz1 = Math.floor(Math.max(oz, ez) / CELL);

    // If very long ray, step along ray cells cleanly instead of huge rectangle
    const cellSpan = (cx1 - cx0 + 1) * (cz1 - cz0 + 1);
    const stamp = this._nextStamp();
    let best = maxT;
    let hitTri = null;

    if (cellSpan <= 64) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const arr = this.grid.get(this._key(cx, cz));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const tr = arr[i];
            if (this._visited[tr.id] === stamp) continue;
            this._visited[tr.id] = stamp;
            const t = rayTriangle(ox, oy, oz, dx, dy, dz, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, best);
            if (t > 0 && t < best) { best = t; hitTri = tr; }
          }
        }
      }
    } else {
      const steps = Math.max(1, Math.ceil(maxT / (CELL * 0.5)));
      const invS = 1 / steps;
      for (let s = 0; s <= steps; s++) {
        const px = ox + dx * maxT * s * invS;
        const pz = oz + dz * maxT * s * invS;
        const cx = Math.floor(px / CELL);
        const cz = Math.floor(pz / CELL);
        for (let oxC = -1; oxC <= 1; oxC++) {
          for (let ozC = -1; ozC <= 1; ozC++) {
            const arr = this.grid.get(this._key(cx + oxC, cz + ozC));
            if (!arr) continue;
            for (let i = 0; i < arr.length; i++) {
              const tr = arr[i];
              if (this._visited[tr.id] === stamp) continue;
              this._visited[tr.id] = stamp;
              const t = rayTriangle(ox, oy, oz, dx, dy, dz, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, best);
              if (t > 0 && t < best) { best = t; hitTri = tr; }
            }
          }
        }
      }
    }

    if (!hitTri) return null;
    // Ensure normal faces against ray
    const dot = hitTri.nx * dx + hitTri.ny * dy + hitTri.nz * dz;
    const sign = dot > 0 ? -1 : 1;
    return { t: best, kind: 'tri', collider: null, nx: hitTri.nx * sign, ny: hitTri.ny * sign, nz: hitTri.nz * sign };
  }

  /**
   * Resolves horizontal walls, walkable floors/stairs, and ceilings for capsule body inside .GLB buildings.
   */
  resolveBody(b, wasGrounded, prevY) {
    if (this.tris.length === 0) return;
    const r = b.r;
    const cx0 = Math.floor((b.x - r - 0.5) / CELL);
    const cx1 = Math.floor((b.x + r + 0.5) / CELL);
    const cz0 = Math.floor((b.z - r - 0.5) / CELL);
    const cz1 = Math.floor((b.z + r + 0.5) / CELL);
    const stamp = this._nextStamp();

    let bestFloorY = -Infinity;
    const nearby = this._nearby;
    nearby.length = 0;

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const arr = this.grid.get(this._key(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const tr = arr[i];
          if (this._visited[tr.id] === stamp) continue;
          this._visited[tr.id] = stamp;
          if (tr.maxX < b.x - r - 0.25 || tr.minX > b.x + r + 0.25) continue;
          if (tr.maxZ < b.z - r - 0.25 || tr.minZ > b.z + r + 0.25) continue;
          nearby.push(tr);
        }
      }
    }

    // 1. Walkable floors & stairs (true upward-facing surfaces only; prevents auto-climbing nearby crates/walls)
    const rayStartY = prevY + STEP_HEIGHT + 0.14;
    const rim = r * 0.56;
    const maxStepReach = wasGrounded ? b.y + STEP_HEIGHT : b.y + 0.10;
    for (let i = 0; i < nearby.length; i++) {
      const tr = nearby[i];
      if (tr.ny < 0.68) continue; // walkable floor/stairs only
      if (tr.minY > maxStepReach + 0.12 || tr.maxY < b.y - 0.8) continue;
      let t = rayTriangle(b.x, rayStartY, b.z, 0, -1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, STEP_HEIGHT + 1.1);
      if (t < 0) {
        const t1 = rayTriangle(b.x + rim, rayStartY, b.z, 0, -1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, STEP_HEIGHT + 1.1);
        const t2 = rayTriangle(b.x - rim, rayStartY, b.z, 0, -1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, STEP_HEIGHT + 1.1);
        const t3 = rayTriangle(b.x, rayStartY, b.z + rim, 0, -1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, STEP_HEIGHT + 1.1);
        const t4 = rayTriangle(b.x, rayStartY, b.z - rim, 0, -1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, STEP_HEIGHT + 1.1);
        if (t1 >= 0) t = t1;
        if (t2 >= 0 && (t < 0 || t2 < t)) t = t2;
        if (t3 >= 0 && (t < 0 || t3 < t)) t = t3;
        if (t4 >= 0 && (t < 0 || t4 < t)) t = t4;
      }
      if (t < 0 && tr.ny >= 0.82) {
        closestPointOnTri(b.x, b.y, b.z, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, _cp);
        const maxReachCp = wasGrounded ? b.y + 0.22 : b.y + 0.08;
        if (Math.hypot(_cp.x - b.x, _cp.z - b.z) <= r * 0.40 && _cp.y >= b.y - 0.55 && _cp.y <= maxReachCp) {
          t = rayStartY - _cp.y;
        }
      }
      if (t >= 0) {
        const floorY = rayStartY - t;
        if (floorY <= maxStepReach && floorY >= b.y - 0.55 && floorY > bestFloorY) {
          bestFloorY = floorY;
        }
      }
    }

    if (bestFloorY > -Infinity && b.vy <= 0.5) {
      b.y = bestFloorY;
      b.vy = 0;
      b.grounded = true;
    }

    // 2. Ceilings (head clearance, downward-facing surfaces)
    for (let i = 0; i < nearby.length; i++) {
      const tr = nearby[i];
      if (tr.ny > -0.55) continue;
      if (tr.maxY < b.y + b.h * 0.6 || tr.minY > b.y + b.h + 0.2) continue;
      const tUp = rayTriangle(b.x, b.y + b.h * 0.5, b.z, 0, 1, 0, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, b.h * 0.5 + 0.15);
      if (tUp > 0 && b.vy > 0) {
        b.y = Math.min(b.y, (b.y + b.h * 0.5 + tUp) - b.h - EPS);
        b.vy = 0;
      }
    }

    // 3. Multi-height Wall & Obstacle Resolution (prevents clipping into low walls, crates, rails, pillars, and doorways)
    const footClear = wasGrounded ? b.y + STEP_HEIGHT + 0.01 : b.y + 0.22;
    const headTop = b.y + b.h - 0.05;
    const yShin = footClear + 0.06;
    const yMid = b.y + Math.min(b.h * 0.54, 0.96);
    const yHigh = b.y + b.h - 0.16;

    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < nearby.length; i++) {
        const tr = nearby[i];
        if (Math.abs(tr.ny) >= 0.68) continue; // true floor or ceiling, not wall/crate
        if (tr.maxY <= footClear || tr.minY >= headTop) continue;
        const lo = Math.max(footClear + 0.02, tr.minY);
        const hi = Math.min(headTop - 0.02, tr.maxY);

        for (let s = 0; s < 3; s++) {
          const targetY = s === 0 ? yShin : s === 1 ? yMid : yHigh;
          if (targetY < tr.minY - 0.10 || targetY > tr.maxY + 0.10) continue;
          const sampleY = lo <= hi ? Math.min(hi, Math.max(lo, targetY)) : targetY;
          closestPointOnTri(b.x, sampleY, b.z, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz, _cp);
          if (_cp.y <= footClear || _cp.y >= headTop) continue;
          const dx = b.x - _cp.x;
          const dz = b.z - _cp.z;
          const d = Math.hypot(dx, dz);
          if (d < r) {
            let nx, nz;
            if (d > 1e-5) {
              nx = dx / d;
              nz = dz / d;
            } else {
              const hn = Math.hypot(tr.nx, tr.nz) || 1;
              nx = tr.nx / hn;
              nz = tr.nz / hn;
            }
            const push = (r - d) + EPS;
            b.x += nx * push;
            b.z += nz * push;
            const vn = b.vx * nx + b.vz * nz;
            if (vn < 0) { b.vx -= vn * nx; b.vz -= vn * nz; }
            b.hitWall = true;
          }
        }
      }
    }
  }
}
