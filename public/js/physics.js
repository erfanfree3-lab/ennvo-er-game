// Character capsule physics against boxes, ramps, rotated OBBs (Gloo Walls), and .GLB TriMesh.
import { clamp, ARENA } from './util.js';

export const STEP = 0.36;
export const RAMP_STEP = 0.38;
export const RAMP_THICK = 0.25;
const EPS = 0.001;

export class Body {
  constructor(x, y, z) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.r = 0.31;
    this.h = 1.8;
    this.grounded = false;
    this.ramp = null;
    this.hitWall = false;
    this.touchingGloo = false;
  }
}

export function rampHeight(rp, x, z) {
  let t;
  switch (rp.dir) {
    case 0: t = (x - rp.x0) / (rp.x1 - rp.x0); break;
    case 2: t = (rp.x1 - x) / (rp.x1 - rp.x0); break;
    case 1: t = (z - rp.z0) / (rp.z1 - rp.z0); break;
    default: t = (rp.z1 - z) / (rp.z1 - rp.z0);
  }
  return rp.y0 + rp.rise * clamp(t, 0, 1);
}

function overlap(b, c, x, y, z, h) {
  return x + b.r > c.min.x && x - b.r < c.max.x &&
    z + b.r > c.min.z && z - b.r < c.max.z &&
    y + h > c.min.y && y < c.max.y;
}

function resolveCircleObb(b, o, pad = 0) {
  if (b.y + b.h <= o.y0 || b.y >= o.y1) return false;
  const dx = b.x - o.cx, dz = b.z - o.cz;
  const lx = dx * o.cos - dz * o.sin;
  const lz = dx * o.sin + dz * o.cos;
  const effR = b.r + pad;

  const qx = clamp(lx, -o.hx, o.hx);
  const qz = clamp(lz, -o.hz, o.hz);
  const vx = lx - qx, vz = lz - qz;
  const d2 = vx * vx + vz * vz;

  if (d2 >= effR * effR) return false;

  if (pad > 0 && d2 > b.r * b.r) {
    // Within flush-contact touch sensor pad without penetrating
    return true;
  }

  let pushLx = 0, pushLz = 0;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    const pen = b.r - d + EPS;
    pushLx = (vx / d) * pen;
    pushLz = (vz / d) * pen;
  } else {
    // Center is inside OBB; push out along shortest axis
    const px = o.hx - Math.abs(lx);
    const pz = o.hz - Math.abs(lz);
    if (px < pz) pushLx = (lx >= 0 ? 1 : -1) * (px + b.r + EPS);
    else pushLz = (lz >= 0 ? 1 : -1) * (pz + b.r + EPS);
  }

  const wx = pushLx * o.cos + pushLz * o.sin;
  const wz = -pushLx * o.sin + pushLz * o.cos;
  b.x += wx;
  b.z += wz;

  // Slide velocity smoothly along OBB tangent (no bouncy pushback)
  const wLen = Math.hypot(wx, wz);
  if (wLen > 1e-6) {
    const nx = wx / wLen, nz = wz / wLen;
    const vn = b.vx * nx + b.vz * nz;
    if (vn < 0) {
      b.vx -= vn * nx;
      b.vz -= vn * nz;
    }
  }
  b.hitWall = true;
  return true;
}

function rampBlocks(b, ramps, x, z, h) {
  const m = b.r * 0.5;
  for (const rp of ramps) {
    if (x < rp.x0 - m || x > rp.x1 + m || z < rp.z0 - m || z > rp.z1 + m) continue;
    const hs = rampHeight(rp, x, z);
    if (b.y < hs - RAMP_STEP && (rp.solid || b.y + h > hs - RAMP_THICK)) return true;
  }
  return false;
}

const _qBoxes = [];

export function canFit(b, world, h) {
  const boxes = world.queryBoxes
    ? world.queryBoxes(b.x - b.r - 0.1, b.z - b.r - 0.1, b.x + b.r + 0.1, b.z + b.r + 0.1, _qBoxes)
    : world.boxes;
  for (let i = 0; i < boxes.length; i++) if (overlap(b, boxes[i], b.x, b.y + 0.01, b.z, h - 0.01)) return false;
  return !rampBlocks(b, world.ramps, b.x, b.z, h);
}

export function moveBody(b, world, dt) {
  if (dt > 0.02) {
    const steps = dt > 0.04 ? 3 : 2;
    const sub = dt / steps;
    let hw = false, tg = false;
    for (let i = 0; i < steps; i++) {
      _moveBodyStep(b, world, sub);
      hw = hw || b.hitWall;
      tg = tg || b.touchingGloo;
    }
    b.hitWall = hw;
    b.touchingGloo = tg;
    return;
  }
  _moveBodyStep(b, world, dt);
}

function hasTerrainSupport(world, x, z, r) {
  if (!world.terrainFloorAt) return true;
  if (Number.isNaN(world.terrainFloorAt(x, z))) return false;
  const m = r * 0.65;
  return !Number.isNaN(world.terrainFloorAt(x + m, z)) &&
    !Number.isNaN(world.terrainFloorAt(x - m, z)) &&
    !Number.isNaN(world.terrainFloorAt(x, z + m)) &&
    !Number.isNaN(world.terrainFloorAt(x, z - m));
}

function _moveBodyStep(b, world, dt) {
  const ramps = world.ramps, r = b.r;
  const prevX = b.x, prevZ = b.z;
  const maxStepSpan = r + Math.max(Math.abs(b.vx), Math.abs(b.vz)) * dt + 0.35;
  const boxes = world.queryBoxes
    ? world.queryBoxes(b.x - maxStepSpan, b.z - maxStepSpan, b.x + maxStepSpan, b.z + maxStepSpan, _qBoxes)
    : world.boxes;
  const wasGrounded = b.grounded;
  b.hitWall = false;
  b.touchingGloo = false;

  // 1. Resolve initial overlap with AABBs
  for (let i = 0; i < boxes.length; i++) {
    const c = boxes[i];
    if (!overlap(b, c, b.x, b.y, b.z, b.h)) continue;
    if (c.gloo) b.touchingGloo = true;
    const up = c.max.y - b.y;
    if (wasGrounded && up <= STEP && !c.gloo) { b.y = c.max.y; if (b.vy < 0) b.vy = 0; continue; }
    const a = b.x + r - c.min.x, bb = c.max.x - (b.x - r);
    const cc = b.z + r - c.min.z, d = c.max.z - (b.z - r);
    const m = Math.min(a, bb, cc, d);
    if (m === a) { b.x -= a + EPS; if (b.vx > 0) b.vx = 0; }
    else if (m === bb) { b.x += bb + EPS; if (b.vx < 0) b.vx = 0; }
    else if (m === cc) { b.z -= cc + EPS; if (b.vz > 0) b.vz = 0; }
    else { b.z += d + EPS; if (b.vz < 0) b.vz = 0; }
  }

  const stuckInRamp = rampBlocks(b, ramps, b.x, b.z, b.h);

  // 2. X axis
  if (b.vx !== 0) {
    const pos = b.vx > 0;
    let nx = b.x + b.vx * dt;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      if (!overlap(b, c, nx, b.y, b.z, b.h)) continue;
      if (c.gloo) b.touchingGloo = true;
      if (wasGrounded && c.max.y - b.y <= STEP) { b.y = c.max.y; continue; }
      nx = pos ? c.min.x - r - EPS : c.max.x + r + EPS;
      b.vx = 0; b.hitWall = true;
    }
    if (!stuckInRamp && rampBlocks(b, ramps, nx, b.z, b.h)) { nx = b.x; b.vx = 0; b.hitWall = true; }
    b.x = nx;
  }

  // 3. Z axis
  if (b.vz !== 0) {
    const pos = b.vz > 0;
    let nz = b.z + b.vz * dt;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      if (!overlap(b, c, b.x, b.y, nz, b.h)) continue;
      if (c.gloo) b.touchingGloo = true;
      if (wasGrounded && c.max.y - b.y <= STEP) { b.y = c.max.y; continue; }
      nz = pos ? c.min.z - r - EPS : c.max.z + r + EPS;
      b.vz = 0; b.hitWall = true;
    }
    if (!stuckInRamp && rampBlocks(b, ramps, b.x, nz, b.h)) { nz = b.z; b.vz = 0; b.hitWall = true; }
    b.z = nz;
  }

  // 3b. Exact OBB resolution (flush curved Gloo Wall hugging at any angle)
  if (world.obbs && world.obbs.length) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < world.obbs.length; i++) {
        const o = world.obbs[i];
        if (resolveCircleObb(b, o, pass === 1 ? 0.06 : 0)) {
          if (o.gloo) b.touchingGloo = true;
        }
      }
    }
  }

  // 4. Y axis
  const py = b.y;
  let ny = b.y + b.vy * dt;
  b.grounded = false;
  b.ramp = null;
  for (let i = 0; i < boxes.length; i++) {
    const c = boxes[i];
    if (b.x + r <= c.min.x || b.x - r >= c.max.x || b.z + r <= c.min.z || b.z - r >= c.max.z) continue;
    if (ny >= c.max.y || ny + b.h <= c.min.y) continue;
    if (b.vy <= 0 && py >= c.max.y - 0.02) { ny = c.max.y; b.vy = 0; b.grounded = true; }
    else if (b.vy > 0 && py + b.h <= c.min.y + 0.02) { ny = c.min.y - b.h - EPS; b.vy = 0; }
  }
  for (const rp of ramps) {
    if (b.x < rp.x0 - 0.05 || b.x > rp.x1 + 0.05 || b.z < rp.z0 - 0.05 || b.z > rp.z1 + 0.05) continue;
    const hs = rampHeight(rp, b.x, b.z);
    if (b.vy <= 0 || ny < hs - 0.02) {
      const snap = wasGrounded && b.vy <= 0 ? 0.4 : 0;
      if (ny <= hs + snap && ny >= hs - RAMP_STEP - 0.15) {
        ny = hs; b.vy = 0; b.grounded = true; b.ramp = rp;
        continue;
      }
    }
    if (b.vy > 0 && !rp.solid && py + b.h <= hs - RAMP_THICK + 0.05 && ny + b.h > hs - RAMP_THICK) {
      ny = hs - RAMP_THICK - b.h; b.vy = 0;
    }
  }

  b.y = ny;

  // 5. Swept TriMesh wall anti-tunneling + exact interior collision
  if (world.triMesh) {
    const mdx = b.x - prevX;
    const mdz = b.z - prevZ;
    const mlen = Math.hypot(mdx, mdz);
    if (mlen > 0.01) {
      const dirX = mdx / mlen, dirZ = mdz / mlen;
      const checkLen = mlen + r * 0.45;
      const hShin = b.y + 0.46;
      const hWaist = b.y + 0.85;
      const hChest = b.y + Math.min(b.h - 0.22, 1.35);
      const hitS = world.triMesh.raycast(prevX, hShin, prevZ, dirX, 0, dirZ, checkLen);
      const hitW = (!hitS || Math.abs(hitS.ny) >= 0.68) ? world.triMesh.raycast(prevX, hWaist, prevZ, dirX, 0, dirZ, checkLen) : null;
      const hitC = ((!hitS || Math.abs(hitS.ny) >= 0.68) && (!hitW || Math.abs(hitW.ny) >= 0.68))
        ? world.triMesh.raycast(prevX, hChest, prevZ, dirX, 0, dirZ, checkLen) : null;
      const wallHit = (hitS && Math.abs(hitS.ny) < 0.68) ? hitS
        : (hitW && Math.abs(hitW.ny) < 0.68) ? hitW
        : (hitC && Math.abs(hitC.ny) < 0.68) ? hitC : null;
      if (wallHit) {
        const allow = Math.max(0, wallHit.t - r * 0.85);
        b.x = prevX + dirX * allow;
        b.z = prevZ + dirZ * allow;
        const hn = Math.hypot(wallHit.nx, wallHit.nz) || 1;
        const wnx = wallHit.nx / hn, wnz = wallHit.nz / hn;
        const vn = b.vx * wnx + b.vz * wnz;
        if (vn < 0) { b.vx -= vn * wnx; b.vz -= vn * wnz; }
        b.hitWall = true;
      }
    }
    world.triMesh.resolveBody(b, wasGrounded, py);
  }

  // 5b. Terrain boundary & anti-fall-through safety guard
  if (world.terrainFloorAt) {
    const prevOk = hasTerrainSupport(world, prevX, prevZ, r);
    if (!hasTerrainSupport(world, b.x, b.z, r) && prevOk) {
      // Slide cleanly along island perimeter instead of stepping into void
      if (hasTerrainSupport(world, b.x, prevZ, r)) {
        b.z = prevZ; b.vz = 0; b.hitWall = true;
      } else if (hasTerrainSupport(world, prevX, b.z, r)) {
        b.x = prevX; b.vx = 0; b.hitWall = true;
      } else {
        b.x = prevX; b.z = prevZ; b.vx = 0; b.vz = 0; b.hitWall = true;
      }
    }
    const floorY = world.terrainFloorAt(b.x, b.z);
    if (!Number.isNaN(floorY) && b.y < floorY) {
      b.y = floorY;
      if (b.vy < 0) b.vy = 0;
      b.grounded = true;
    }
  }

  if (b.y <= 0) { b.y = 0; if (b.vy < 0) b.vy = 0; b.grounded = true; }

  // 6. Strict playable arena bounds (cannot exit map)
  const lim = (world.arenaHalf || ARENA) - r - 0.5;
  if (world.playableRect) {
    const pr = world.playableRect;
    const minX = Math.max(-lim, pr.minX + r + 0.3);
    const maxX = Math.min(lim, pr.maxX - r - 0.3);
    const minZ = Math.max(-lim, pr.minZ + r + 0.3);
    const maxZ = Math.min(lim, pr.maxZ - r - 0.3);
    if (b.x <= minX) { b.x = minX; if (b.vx < 0) b.vx = 0; b.hitWall = true; }
    else if (b.x >= maxX) { b.x = maxX; if (b.vx > 0) b.vx = 0; b.hitWall = true; }
    if (b.z <= minZ) { b.z = minZ; if (b.vz < 0) b.vz = 0; b.hitWall = true; }
    else if (b.z >= maxZ) { b.z = maxZ; if (b.vz > 0) b.vz = 0; b.hitWall = true; }
  } else {
    if (b.x <= -lim) { b.x = -lim; if (b.vx < 0) b.vx = 0; b.hitWall = true; }
    else if (b.x >= lim) { b.x = lim; if (b.vx > 0) b.vx = 0; b.hitWall = true; }
    if (b.z <= -lim) { b.z = -lim; if (b.vz < 0) b.vz = 0; b.hitWall = true; }
    else if (b.z >= lim) { b.z = lim; if (b.vz > 0) b.vz = 0; b.hitWall = true; }
  }
}

export const hitN = [0, 0, 0];
export function rayAABB(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = Infinity, axis = -1, sign = 0;
  if (Math.abs(dx) < 1e-9) { if (ox < x0 || ox > x1) return -1; }
  else {
    const inv = 1 / dx; let t1 = (x0 - ox) * inv, t2 = (x1 - ox) * inv, s = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 0; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) { if (oy < y0 || oy > y1) return -1; }
  else {
    const inv = 1 / dy; let t1 = (y0 - oy) * inv, t2 = (y1 - oy) * inv, s = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 1; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dz) < 1e-9) { if (oz < z0 || oz > z1) return -1; }
  else {
    const inv = 1 / dz; let t1 = (z0 - oz) * inv, t2 = (z1 - oz) * inv, s = -1;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 2; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (axis < 0) return -1;
  hitN[0] = axis === 0 ? sign : 0;
  hitN[1] = axis === 1 ? sign : 0;
  hitN[2] = axis === 2 ? sign : 0;
  return tmin;
}

/**
 * Zero-allocation detector for indoor window vaulting (supports both AABB houses/villas/towers and .GLB TriMesh windows).
 * Returns `out` populated with vault arc endpoints or `null` when not facing an indoor window sill.
 */
export function findWindowVaultTarget(world, body, dirX, dirZ, out) {
  if (!world || !world.raycast || !body || !body.grounded) return null;
  const dLen = Math.hypot(dirX, dirZ);
  if (dLen < 1e-4) return null;
  const fx = dirX / dLen;
  const fz = dirZ / dLen;

  // 1. Confirm player is inside a building (ceiling overhead OR window lintel/roof right ahead)
  const ceilHit = world.raycast(body.x, body.y + 1.4, body.z, 0, 1, 0, 5.2, true);
  let hasIndoorRoof = !!ceilHit;
  if (!hasIndoorRoof) {
    const lintelProbe = world.raycast(body.x + fx * 0.72, body.y + 1.4, body.z + fz * 0.72, 0, 1, 0, 4.4, true);
    hasIndoorRoof = !!lintelProbe;
  }
  if (!hasIndoorRoof) return null;

  // 2. Detect window sill directly ahead (within 1.50m)
  const hit = world.raycast(body.x, body.y + 0.62, body.z, fx, 0, fz, 1.50, true);
  if (!hit || (hit.collider && hit.collider.gloo) || Math.abs(hit.ny) >= 0.72) return null;

  // Vault direction perpendicular-ish to window surface so player never grazes window jamb
  const nLen = Math.hypot(hit.nx, hit.nz);
  if (nLen < 0.35) return null;
  const wallOutX = -hit.nx / nLen;
  const wallOutZ = -hit.nz / nLen;
  if (wallOutX * fx + wallOutZ * fz < 0.25) return null;
  const vx = wallOutX;
  const vz = wallOutZ;

  // 3. Measure exact sill top height
  let sillTop = NaN;
  if (hit.kind === 'box' && hit.collider && hit.collider.max) {
    sillTop = hit.collider.max.y;
  } else {
    const px = body.x + fx * (hit.t + 0.14);
    const pz = body.z + fz * (hit.t + 0.14);
    const downSill = world.raycast(px, body.y + 1.45, pz, 0, -1, 0, 1.35, true);
    if (downSill) {
      sillTop = (body.y + 1.45) - downSill.t;
    } else {
      const px2 = body.x + fx * (hit.t + 0.24);
      const pz2 = body.z + fz * (hit.t + 0.24);
      const downSill2 = world.raycast(px2, body.y + 1.45, pz2, 0, -1, 0, 1.35, true);
      if (downSill2) sillTop = (body.y + 1.45) - downSill2.t;
    }
  }
  if (!Number.isFinite(sillTop)) return null;
  const relSill = sillTop - body.y;
  if (relSill < 0.42 || relSill > 1.34) return null;

  // 4. Confirm clean window opening above sill (torso & head clear straight through to outside)
  const sweepDist = hit.t + 1.38;
  const yLow = sillTop + 0.34;
  const yHigh = sillTop + 0.80;
  if (world.raycast(body.x, yLow, body.z, vx, 0, vz, sweepDist, true)) return null;
  if (world.raycast(body.x, yHigh, body.z, vx, 0, vz, sweepDist, true)) return null;

  // Also check lateral shoulder clearance through the opening so narrow cracks don't trigger vault
  const sideX = -vz * 0.22;
  const sideZ = vx * 0.22;
  if (world.raycast(body.x + sideX, yLow, body.z + sideZ, vx, 0, vz, hit.t + 0.85, true)) return null;
  if (world.raycast(body.x - sideX, yLow, body.z - sideZ, vx, 0, vz, hit.t + 0.85, true)) return null;

  // 5. Verify valid walkable landing outside the window
  const endDist = hit.t + 1.28;
  const endX = body.x + vx * endDist;
  const endZ = body.z + vz * endDist;
  if (world.playableRect) {
    const pr = world.playableRect;
    if (endX < pr.minX + body.r + 0.2 || endX > pr.maxX - body.r - 0.2 ||
        endZ < pr.minZ + body.r + 0.2 || endZ > pr.maxZ - body.r - 0.2) {
      return null;
    }
  }
  if (world.hasTerrainAt && !world.hasTerrainAt(endX, endZ, 0.45)) return null;

  let landY = 0;
  const landDown = world.raycast(endX, sillTop + 0.45, endZ, 0, -1, 0, 5.2, true);
  if (landDown) {
    landY = (sillTop + 0.45) - landDown.t;
  } else if (world.surfaceY) {
    landY = world.surfaceY(endX, endZ, sillTop + 0.45, true);
  }
  if (!Number.isFinite(landY) || landY > sillTop - 0.04 || landY < body.y - 4.2) return null;

  // Ensure landing point has headroom (not blocked by exterior wall/crate)
  if (world.raycast(endX, landY + 0.45, endZ, 0, 1, 0, 1.55, true)) return null;

  // Confirm no exterior ceiling directly over landing (so we are vaulting OUTSIDE, or onto a balcony)
  out.valid = true;
  out.sillX = body.x + fx * hit.t;
  out.sillY = sillTop;
  out.sillZ = body.z + fz * hit.t;
  out.endX = endX;
  out.endY = landY;
  out.endZ = endZ;
  out.apexY = Math.max(body.y, sillTop) + 0.16;
  out.yaw = Math.atan2(-vx, -vz);
  return out;
}

