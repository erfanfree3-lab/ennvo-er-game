// Raycast combat with 3 distinct hit zones: Head (high), Torso/Body (medium), Legs/Feet (low) + distance falloff.
import * as THREE from 'three';
import { rayAABB } from './physics.js';
import { falloff } from './weapons.js';

const _p = new THREE.Vector3();
const _u = new THREE.Vector3(), _w = new THREE.Vector3(), _dir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const _hits = new Map();

// Ray vs character: Head sphere (high dmg), Torso box (medium dmg), Leg box (low dmg).
export function rayActor(a, ox, oy, oz, dx, dy, dz) {
  const b = a.body;
  let t = -1;
  let zone = 'body';

  // 1. Head sphere
  const hy = b.y + b.h - 0.16, hr = 0.23;
  const lx = b.x - ox, ly = hy - oy, lz = b.z - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca > 0) {
    const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
    if (d2 < hr * hr) {
      t = Math.max(0.01, tca - Math.sqrt(hr * hr - d2));
      zone = 'head';
    }
  }

  // 2. Torso / Upper Body AABB (y from 42% height up to neck)
  const legTop = b.y + b.h * 0.42;
  const bodyTop = b.y + b.h - 0.30;
  const tb = rayAABB(ox, oy, oz, dx, dy, dz, b.x - 0.35, legTop, b.z - 0.35, b.x + 0.35, bodyTop, b.z + 0.35);
  if (tb > 0 && (t < 0 || tb < t - 0.03)) {
    t = tb;
    zone = 'body';
  }

  // 3. Legs / Feet AABB (y from ground to 42% height)
  const tl = rayAABB(ox, oy, oz, dx, dy, dz, b.x - 0.31, b.y, b.z - 0.31, b.x + 0.31, legTop, b.z + 0.31);
  if (tl > 0 && (t < 0 || tl < t - 0.02)) {
    t = tl;
    zone = 'leg';
  }

  return t > 0 ? { t, zone, head: zone === 'head' } : null;
}

export function spreadDir(dir, deg, out) {
  if (deg <= 0) return out.copy(dir);
  const ang = (deg * Math.PI / 180) * Math.sqrt(Math.random());
  const rot = Math.random() * Math.PI * 2;
  _u.crossVectors(dir, Math.abs(dir.y) > 0.95 ? RIGHT : UP).normalize();
  _w.crossVectors(dir, _u);
  const s = Math.sin(ang);
  return out.copy(dir).multiplyScalar(Math.cos(ang)).addScaledVector(_u, Math.cos(rot) * s).addScaledVector(_w, Math.sin(rot) * s).normalize();
}

function zoneMultiplier(def, zone, isPlayerShooter) {
  if (zone === 'head') return isPlayerShooter ? def.head : Math.min(def.head, 1.55);
  if (zone === 'leg') return def.leg ?? 0.72;
  return 1.0;
}

function traceSingle(game, shooter, o, d, def, muzzle, scale, pelletHits) {
  const wh = game.world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, def.range);
  let t = wh ? wh.t : def.range, victim = null, zone = 'body';
  const actors = game.actors;
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i];
    if (a === shooter || !a.alive) continue;
    if (shooter.team !== undefined && a.team !== undefined && shooter.team === a.team) continue;
    const r = rayActor(a, o.x, o.y, o.z, d.x, d.y, d.z);
    if (r && r.t < t) { t = r.t; victim = a; zone = r.zone; }
  }
  _p.set(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
  game.fx.tracer(muzzle, _p, shooter.isPlayer ? 0xffe2a8 : 0xff8a5c);
  if (victim) {
    const mult = zoneMultiplier(def, zone, shooter.isPlayer);
    const dmg = def.dmg * falloff(def, t) * mult * scale;
    const head = zone === 'head';
    game.fx.impact(_p, -d.x, 0.4, -d.z, victim.shield > 0 ? 0x7fd4ff : head ? 0xff3b3b : 0xffd27a, 4);
    if (pelletHits) {
      let acc = pelletHits.get(victim);
      if (!acc) {
        acc = { dmg: 0, head: false, zone, px: _p.x, py: _p.y, pz: _p.z };
        pelletHits.set(victim, acc);
      }
      acc.dmg += dmg;
      if (head) {
        acc.head = true;
        acc.zone = 'head';
        acc.px = _p.x; acc.py = _p.y; acc.pz = _p.z;
      } else if (zone === 'body' && acc.zone === 'leg') {
        acc.zone = 'body';
      }
    } else {
      game.damageActor(victim, dmg, shooter, head, _p, zone);
    }
  } else if (wh) {
    const piece = wh.collider && wh.collider.piece;
    const gloo = wh.collider && wh.collider.gloo;
    const fxColor = gloo ? 0x8ae8ff : piece ? 0xb48cff : 0xe8c9a8;
    game.fx.impact(_p, wh.nx, wh.ny, wh.nz, fxColor, gloo ? 6 : 4);
    if (gloo && game.gloo) game.gloo.damage(gloo, def.dmg * def.struct * (shooter.isPlayer ? 1 : 0.75));
    else if (piece && game.build) game.build.damage(piece, def.dmg * def.struct * (shooter.isPlayer ? 1 : 0.7));
  }
}

export function shootVolley(game, shooter, o, aimDir, def, spreadDeg, muzzle, scale) {
  if (def.pellets === 1) {
    spreadDir(aimDir, spreadDeg, _dir);
    traceSingle(game, shooter, o, _dir, def, muzzle, scale, null);
    return;
  }
  _hits.clear();
  for (let i = 0; i < def.pellets; i++) {
    spreadDir(aimDir, spreadDeg, _dir);
    traceSingle(game, shooter, o, _dir, def, muzzle, scale, _hits);
  }
  for (const [victim, acc] of _hits) {
    _p.set(acc.px, acc.py, acc.pz);
    game.damageActor(victim, acc.dmg, shooter, acc.head, _p, acc.zone);
  }
  _hits.clear();
}

export function shoot(game, shooter, o, d, def, muzzle, scale) {
  traceSingle(game, shooter, o, d, def, muzzle, scale, null);
}
