// Free Fire-style Sticky Aim Lock & Skillful Drag-Up One-Tap Headshot logic (pure math, zero allocations).

export const AIM_LOCK_FOV_HIP = 0.080;     // ~4.6 deg hip red-dot body detection
export const AIM_LOCK_FOV_ADS = 0.145;     // ~8.3 deg firing/ADS snap-to-body lock cone
export const AIM_LOCK_FOV_SCOPE = 0.245;   // ~14 deg scope-in side-enemy capture cone
export const AIM_LOCK_FOV_DEAGLE = 0.195;  // ~11.2 deg Desert Eagle one-shot body snap cone
export const AIM_RED_DOT_CONE = 0.056;     // reticle turns red strictly on the character body
export const DRAG_HEAD_THRESHOLD = 0.78;   // strong chest lock zone; crisp upward drag breaks to head

/**
 * Computes exact yaw/pitch angles so the ray starting at (ox, oy, oz) hits (tx, ty, tz).
 */
export function computeAimAngles(ox, oy, oz, tx, ty, tz) {
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const hd = Math.hypot(dx, dz) || 0.0001;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.max(-1.35, Math.min(1.35, Math.atan2(dy, hd)));
  return { yaw, pitch };
}

/**
 * Computes angular alignment between camera forward and target point.
 */
export function aimAngleScore(ox, oy, oz, fx, fy, fz, tx, ty, tz) {
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.001) return { inFront: false, angle: Infinity, dist: 0 };
  const inv = 1 / len;
  const nx = dx * inv, ny = dy * inv, nz = dz * inv;
  const dot = nx * fx + ny * fy + nz * fz;
  if (dot <= 0.25) return { inFront: false, angle: Infinity, dist: len };
  const angle = Math.sqrt(Math.max(0, 2 * (1 - dot)));
  return { inFront: true, angle, dist: len };
}

/**
 * Selects the best visible living enemy strictly when aim enters their body silhouette or CQC envelope.
 */
export function findAimTarget(actors, shooter, ox, oy, oz, fx, fy, fz, maxRange, coneAngle, worldHasLos) {
  let best = null;
  let bestScore = Infinity;
  let bestAngle = Infinity;

  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    if (a === shooter || !a.alive) continue;
    if (shooter && shooter.team !== undefined && a.team !== undefined && a.team === shooter.team) continue;
    const b = a.body;
    const tx = b.x;
    const ty = b.y + b.h * 0.56;
    const tz = b.z;
    const dx = tx - ox, dy = ty - oy, dz = tz - oz;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq > maxRange * maxRange || distSq < 0.001) continue;

    const s = aimAngleScore(ox, oy, oz, fx, fy, fz, tx, ty, tz);
    if (!s.inFront) continue;

    // Close-range CQC tolerance + consistent body-width silhouette capture
    const closeCone = s.dist < 8.5 ? Math.min(0.28, Math.atan2(1.05, Math.max(2.0, s.dist))) : 0;
    const bodyWidthCone = Math.min(0.085, Math.atan2(0.58, Math.max(2.0, s.dist)));
    const effCone = Math.max(coneAngle, closeCone, bodyWidthCone);
    if (s.angle > effCone) continue;

    const score = s.angle + s.dist * 0.00022;
    if (score >= bestScore) continue;
    if (worldHasLos && !worldHasLos(ox, oy, oz, tx, ty, tz, s.dist)) continue;
    bestScore = score;
    bestAngle = s.angle;
    best = a;
  }
  if (best) best._lastAimAngle = bestAngle;
  return best;
}

/**
 * Computes the aim point: locks solidly dead-center onto enemy chest; requires an upward drag
 * past DRAG_HEAD_THRESHOLD to climb cleanly to head for one-tap headshots.
 */
export function computeLockPoint(target, dragCharge, out) {
  const b = target.body;
  const chestY = b.y + b.h * 0.56;
  const headY = b.y + b.h - 0.15;

  let lift = 0;
  if (dragCharge < DRAG_HEAD_THRESHOLD) {
    lift = (dragCharge / DRAG_HEAD_THRESHOLD) * 0.08;
  } else {
    const headT = Math.min(1, (dragCharge - DRAG_HEAD_THRESHOLD) / (1 - DRAG_HEAD_THRESHOLD));
    lift = 0.88 + 0.12 * headT;
  }

  out.x = b.x;
  out.y = chestY + (headY - chestY) * lift;
  out.z = b.z;
  out.isHead = lift >= 0.82;
  return out;
}

/**
 * Updates dragCharge [0..1]: holds firmly on chest unless a crisp upward swipe is performed.
 * For semi-auto one-shot taps (isSemiTap=true), a flat/light tap locks dead-center on chest,
 * while a deliberate upward flick (>= 30px) breaks cleanly past DRAG_HEAD_THRESHOLD to head.
 */
export function stepDragCharge(current, isActive, upwardDragPx, dt, isSemiTap = false) {
  if (isSemiTap) {
    if (upwardDragPx >= 30) {
      return Math.min(1, Math.max(current + 0.62, 0.86 + (upwardDragPx - 30) * 0.014));
    }
    if (upwardDragPx > 20) {
      return Math.min(0.66, current + (upwardDragPx - 20) * 0.032);
    }
    return Math.min(0.35, current * 0.4);
  }
  if (!isActive) return Math.max(0, current - dt * 12.0);
  if (upwardDragPx > 3.2) {
    const gain = Math.min(0.24, (upwardDragPx - 3.0) * 0.0105);
    return Math.min(1, current + gain);
  }
  return Math.max(0, current - dt * 4.2);
}

/**
 * Clamps movable fire joystick thumb offset inside circular pad radius.
 */
export function clampFireJoystickOffset(dx, dy, maxR = 22) {
  const r = Math.max(1, maxR);
  const d = Math.hypot(dx, dy);
  if (d <= r) return { x: dx, y: dy };
  const s = r / d;
  return { x: dx * s, y: dy * s };
}

/**
 * Partitions weapon loadout into top active weapon and bottom reserve slots (remaining weapons).
 */
export function getReserveWeaponSlots(weapons, activeSlot) {
  if (!Array.isArray(weapons) || weapons.length === 0) return [];
  const res = [];
  for (let i = 0; i < weapons.length; i++) {
    if (i !== activeSlot) res.push({ weapon: weapons[i], slotIndex: i });
  }
  return res;
}

/**
 * Computes the Gloo Wall spawn position and yaw on the ground directly in front of the player.
 */
export function computeGlooTransform(px, groundY, pz, yaw, dist = 2.2) {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  return {
    x: px + fx * dist,
    y: groundY,
    z: pz + fz * dist,
    yaw,
  };
}

/**
 * Aim-guided Free Fire Gloo Wall placement:
 * - Aiming down places close/far precisely on the aimed ground, roof, or top of another Gloo Wall (stackable!).
 * - Aiming level/up in open air drops reliably onto solid ground in front; aiming at a raised roof/Gloo top snaps there.
 */
export function computeAimedGlooTransform({
  px, py, pz, yaw, pitch = 0,
  aimOrigin = null, aimDir = null,
  raycastFn = null, surfaceYFn = null, hasSupportFn = null,
  playableRect = null,
}) {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const cp = Math.cos(pitch);
  const dx = aimDir ? aimDir.x : fx * cp;
  const dy = aimDir ? aimDir.y : Math.sin(pitch);
  const dz = aimDir ? aimDir.z : -Math.cos(yaw) * cp;
  const ox = aimOrigin ? aimOrigin.x : px;
  const oy = aimOrigin ? aimOrigin.y : py + 1.56;
  const oz = aimOrigin ? aimOrigin.z : pz;
  const maxReach = 8.0;

  const sampleGround = (x, z, startY = py + 2.5) => {
    if (!surfaceYFn) return py;
    return surfaceYFn(x, z, startY, true);
  };

  let outX = px + fx * 2.1;
  let outY = py;
  let outZ = pz + fz * 2.1;
  let placed = false;

  if (raycastFn) {
    const hit = raycastFn(ox, oy, oz, dx, dy, dz, maxReach, false);
    if (hit && hit.t > 0.35) {
      const hx = ox + dx * hit.t;
      const hy = oy + dy * hit.t;
      const hz = oz + dz * hit.t;
      const horizDist = Math.hypot(hx - px, hz - pz);
      const isGlooHit = !!(hit.collider && hit.collider.gloo);

      if (isGlooHit) {
        const gTop = hit.collider.y1 !== undefined ? hit.collider.y1 : hy;
        // Stack vertically when aiming at the top face or upward at the upper rim of an existing Gloo Wall
        if (hit.ny >= 0.45 || (pitch > 0.14 && hy >= gTop - 0.65)) {
          const sx = horizDist < 1.25 ? px + fx * 1.65 : hx;
          const sz = horizDist < 1.25 ? pz + fz * 1.65 : hz;
          outX = sx;
          outY = gTop;
          outZ = sz;
          placed = true;
        } else {
          // Aiming through/into an existing Gloo Wall: place freely at aimed surface underneath/behind
          const gHit = raycastFn(ox, oy, oz, dx, dy, dz, maxReach, true);
          if (gHit && gHit.t > 0.35 && !(gHit.collider && gHit.collider.gloo)) {
            const gx = ox + dx * gHit.t;
            const gy = oy + dy * gHit.t;
            const gz = oz + dz * gHit.t;
            const gHoriz = Math.hypot(gx - px, gz - pz);
            if (gHit.ny >= 0.35) {
              outX = gHoriz < 1.05 ? px + fx * 1.15 : gx;
              outZ = gHoriz < 1.05 ? pz + fz * 1.15 : gz;
              outY = gHoriz < 1.05 ? sampleGround(outX, outZ, Math.max(py + 2.5, gy + 0.8)) : gy;
              placed = true;
            }
          }
          if (!placed) {
            const d = Math.max(1.05, Math.min(5.2, horizDist));
            outX = px + fx * d;
            outZ = pz + fz * d;
            outY = sampleGround(outX, outZ, py + 2.5);
            placed = true;
          }
        }
      } else if (hit.ny >= 0.35) {
        // Walkable / placeable surface (ground, hill slope, ramp, stairs, crate top, rooftop)
        if (horizDist < 1.05) {
          outX = px + fx * 1.14;
          outZ = pz + fz * 1.14;
          outY = sampleGround(outX, outZ, Math.max(py + 2.5, hy + 0.8));
        } else {
          outX = hx;
          outY = hy;
          outZ = hz;
        }
        placed = true;
      } else {
        // Hit a vertical wall/face -> place flush in front of wall grounded on surface underneath
        const pxBack = hx + hit.nx * 0.36;
        const pzBack = hz + hit.nz * 0.36;
        const backDist = Math.hypot(pxBack - px, pzBack - pz);
        outX = backDist < 1.05 ? px + fx * 1.10 : pxBack;
        outZ = backDist < 1.05 ? pz + fz * 1.10 : pzBack;
        outY = sampleGround(outX, outZ, Math.max(py + 2.5, hy + 0.8));
        placed = true;
      }
    }
  }

  if (!placed) {
    // Free placement distance scaled smoothly with aim pitch anywhere there is ground/platform below
    const tDown = Math.max(0, Math.min(1, (-pitch + 0.25) / 1.15));
    const defaultDist = pitch < -0.14
      ? 2.85 - tDown * 1.65
      : 2.35 + Math.min(2.6, Math.max(0, pitch + 0.14) * 2.2);
    const dist = Math.max(1.10, Math.min(5.2, defaultDist));
    outX = px + fx * dist;
    outZ = pz + fz * dist;
    outY = sampleGround(outX, outZ, Math.max(py + 3.0, py + Math.max(0, dy) * 5.0 + 1.5));
  }

  if (playableRect) {
    outX = Math.max(playableRect.minX + 1.4, Math.min(playableRect.maxX - 1.4, outX));
    outZ = Math.max(playableRect.minZ + 1.4, Math.min(playableRect.maxZ - 1.4, outZ));
  }

  let valid = true;
  if (hasSupportFn && !hasSupportFn(outX, outZ, outY)) {
    // Pull inward along aim line toward player until solid ground/platform support is found
    valid = false;
    for (let s = 0.75; s >= 0.25; s -= 0.25) {
      const tx = px + (outX - px) * s;
      const tz = pz + (outZ - pz) * s;
      const ty = sampleGround(tx, tz, Math.max(py + 2.5, outY + 0.8));
      if (hasSupportFn(tx, tz, ty)) {
        outX = tx;
        outZ = tz;
        outY = ty;
        valid = true;
        break;
      }
    }
  }

  return { x: outX, y: outY, z: outZ, yaw, valid };
}

/**
 * Clamps normalized HUD layout coordinates safely inside viewport bounds.
 */
export function clampHudPos(xPct, yPct) {
  return {
    x: Math.max(4, Math.min(96, xPct)),
    y: Math.max(6, Math.min(94, yPct)),
  };
}

/**
 * Möller–Trumbore ray-triangle intersection (returns distance t > 0 or -1).
 */
export function rayTriangle(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz, maxT) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return -1;
  const invDet = 1 / det;
  const tx = ox - ax, ty = oy - ay, tz = oz - az;
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-4 || u > 1.0001) return -1;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < -1e-4 || u + v > 1.0001) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t > 0.001 && t < maxT ? t : -1;
}
