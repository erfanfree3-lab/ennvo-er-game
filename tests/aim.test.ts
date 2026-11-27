import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AIM_LOCK_FOV_HIP,
  AIM_LOCK_FOV_ADS,
  AIM_LOCK_FOV_SCOPE,
  AIM_RED_DOT_CONE,
  DRAG_HEAD_THRESHOLD,
  computeAimAngles,
  aimAngleScore,
  findAimTarget,
  computeLockPoint,
  stepDragCharge,
  clampFireJoystickOffset,
  getReserveWeaponSlots,
  computeGlooTransform,
  clampHudPos,
  rayTriangle,
} from '../public/js/aim.js';

function makeActor(x, y, z, h = 1.8, alive = true) {
  return { alive, body: { x, y, z, h } };
}

test('aimAngleScore & computeAimAngles align dead-center onto enemy body and reject side targets', () => {
  const straight = aimAngleScore(0, 1.6, 0, 0, 0, -1, 0, 1.1, -15);
  assert.equal(straight.inFront, true);
  assert.ok(straight.angle < AIM_RED_DOT_CONE);

  const wide = aimAngleScore(0, 1.6, 0, 0, 0, -1, 6, 1.1, -10);
  assert.ok(wide.angle > AIM_LOCK_FOV_HIP);

  const ang = computeAimAngles(0, 1.62, 0, 5, 1.026, -15);
  const fx = -Math.sin(ang.yaw) * Math.cos(ang.pitch);
  const fy = Math.sin(ang.pitch);
  const fz = -Math.cos(ang.yaw) * Math.cos(ang.pitch);
  const snapped = aimAngleScore(0, 1.62, 0, fx, fy, fz, 5, 1.026, -15);
  assert.ok(snapped.angle < 1e-6);
});

test('findAimTarget locks onto closest visible enemy within cone and respects LOS', () => {
  const shooter = makeActor(0, 0, 0);
  const farBot = makeActor(1.6, 0, -25);
  const nearBot = makeActor(0.15, 0, -10);
  const actors = [shooter, farBot, nearBot];

  const locked = findAimTarget(actors, shooter, 0, 1.6, 0, 0, 0, -1, 120, AIM_LOCK_FOV_HIP, () => true);
  assert.equal(locked, nearBot);

  const blocked = findAimTarget(
    actors,
    shooter,
    0, 1.6, 0,
    0, 0, -1,
    120,
    AIM_LOCK_FOV_HIP,
    (_ox, _oy, _oz, tx) => tx > 0.5
  );
  assert.equal(blocked, farBot);
});

test('computeLockPoint sticks to chest first and snaps cleanly to head on upward drag', () => {
  const bot = makeActor(0, 0, -12, 1.8);
  const pt = { x: 0, y: 0, z: 0, isHead: false };

  computeLockPoint(bot, 0, pt);
  assert.equal(pt.isHead, false);
  assert.ok(Math.abs(pt.y - 1.026) < 0.05);

  // Moderate charge stays in sticky chest resistance zone
  computeLockPoint(bot, DRAG_HEAD_THRESHOLD * 0.75, pt);
  assert.equal(pt.isHead, false);
  assert.ok(pt.y < 1.2);

  // Full drag reaches head
  computeLockPoint(bot, 1.0, pt);
  assert.equal(pt.isHead, true);
  assert.ok(pt.y > 1.6);

  let c = 0;
  c = stepDragCharge(c, true, 1.5, 0.016); // light jitter shouldn't climb
  assert.equal(c, 0);
  for (let i = 0; i < 5; i++) c = stepDragCharge(c, true, 10, 0.016); // gentle/casual nudge stays locked on chest (hard headshots!)
  assert.ok(c < DRAG_HEAD_THRESHOLD, `casual nudge must remain on chest (<${DRAG_HEAD_THRESHOLD}), got ${c}`);
  c = stepDragCharge(0, true, 24, 0.016); // single small drag stays below headshot threshold
  assert.ok(c > 0 && c < DRAG_HEAD_THRESHOLD);
  for (let i = 0; i < 4; i++) c = stepDragCharge(c, true, 30, 0.016); // deliberate sustained upward drag breaks to head
  assert.ok(c > DRAG_HEAD_THRESHOLD);
});

test('computeGlooTransform, clampHudPos, and rayTriangle work cleanly', () => {
  const g = computeGlooTransform(10, 1.5, -5, 0, 2.65);
  assert.equal(g.y, 1.5);
  assert.ok(Math.abs(g.x - 10) < 1e-6);
  assert.ok(Math.abs(g.z - (-7.65)) < 1e-6);

  const clamped = clampHudPos(120, -10);
  assert.equal(clamped.x, 96);
  assert.equal(clamped.y, 6);

  // Ray hitting horizontal floor triangle at y=0
  const hitT = rayTriangle(0, 2, 0, 0, -1, 0, -5, 0, -5, 5, 0, -5, 0, 0, 5, 10);
  assert.ok(Math.abs(hitT - 2.0) < 1e-5);
  const missT = rayTriangle(8, 2, 8, 0, -1, 0, -5, 0, -5, 5, 0, -5, 0, 0, 5, 10);
  assert.equal(missT, -1);
});

test('close-range findAimTarget acquires CQC targets reliably within closeCone', () => {
  const shooter = makeActor(0, 0, 0);
  // Enemy at 3.8m distance, 0.75m off-axis (atan2(0.75, 3.8) ≈ 0.195 rad > hip cone, covered by closeCone)
  const cqcBot = makeActor(0.75, 0, -3.8);
  const locked = findAimTarget([shooter, cqcBot], shooter, 0, 1.62, 0, 0, 0, -1, 62, AIM_LOCK_FOV_HIP, () => true);
  assert.equal(locked, cqcBot);
});

test('weapons have distinct damage, head/body/leg hierarchy, and distance falloff', async () => {
  const { WEAPONS, falloff } = await import('../public/js/weapons.js');
  const { rayActor } = await import('../public/js/combat.js');

  assert.notEqual(WEAPONS.rifle.dmg, WEAPONS.smg.dmg);
  assert.notEqual(WEAPONS.rifle.dmg, WEAPONS.shotgun.dmg);
  for (const def of Object.values(WEAPONS)) {
    assert.ok(def.head > 1, `${def.id} head multiplier > body`);
    assert.ok(def.leg < 1, `${def.id} leg multiplier < body`);
    assert.equal(falloff(def, 2), 1);
    assert.ok(falloff(def, def.fall1 + 5) < 1, `${def.id} loses damage at long range`);
  }

  const bot = makeActor(0, 0, -10, 1.8);
  const headHit = rayActor(bot, 0, 1.64, 0, 0, 0, -1);
  const bodyHit = rayActor(bot, 0, 1.10, 0, 0, 0, -1);
  const legHit = rayActor(bot, 0, 0.35, 0, 0, 0, -1);
  assert.equal(headHit?.zone, 'head');
  assert.equal(bodyHit?.zone, 'body');
  assert.equal(legHit?.zone, 'leg');
});

test('OBB Gloo Wall supports flush contact at angled rotation and blocks raycasts', async () => {
  const { Body, moveBody } = await import('../public/js/physics.js');
  const { World } = await import('../public/js/world.js');

  const world = new World(null);
  const yaw = Math.PI / 4; // 45 deg rotated Gloo Wall
  const obb = world.addObb(0, 0, -5, 1.0, 2.5, 0.21, yaw, { gloo: {} });

  // Ray straight toward rotated wall hits OBB accurately
  const rayHit = world.raycast(0, 1.2, 0, 0, 0, -1, 20);
  assert.ok(rayHit && rayHit.kind === 'obb' && rayHit.collider === obb);

  // Player walking toward wall stops flush without a wide corner gap and sets touchingGloo = true
  const b = new Body(0, 0, -4.5);
  b.vz = -4;
  moveBody(b, world, 0.05);
  assert.equal(b.touchingGloo, true);
  // Distance from player center to wall center should match ~ (half-thickness 0.21 + radius 0.36) along normal (~0.57m)
  const distToCenter = Math.hypot(b.x - 0, b.z - (-5));
  assert.ok(distToCenter < 0.85, `Expected flush contact (<0.85m), got ${distToCenter}`);
});

test('findAimTarget ignores allies on same team and computeAimedGlooTransform supports ground & Gloo stacking', async () => {
  const { computeAimedGlooTransform } = await import('../public/js/aim.js');
  const { World } = await import('../public/js/world.js');

  const shooter = { alive: true, team: 0, body: { x: 0, y: 0, z: 0, h: 1.8 } };
  const ally = { alive: true, team: 0, body: { x: 0.05, y: 0, z: -8, h: 1.8 } };
  const enemy = { alive: true, team: 1, body: { x: 0.25, y: 0, z: -12, h: 1.8 } };
  const picked = findAimTarget([shooter, ally, enemy], shooter, 0, 1.6, 0, 0, 0, -1, 120, AIM_LOCK_FOV_HIP, () => true);
  assert.equal(picked, enemy, 'Aim assist must ignore friendly teammates');

  // Aimed Gloo placement: looking downward places on ground; aiming at top of existing Gloo stacks vertically; aiming level into existing Gloo overlaps freely on ground
  const world = new World(null);
  world.addObb(0, 0, -2.5, 1.0, 2.48, 0.21, 0, { gloo: {} });
  const rayFn = (ox, oy, oz, dx, dy, dz, maxT, ignoreGloo = false) => world.raycast(ox, oy, oz, dx, dy, dz, maxT, ignoreGloo);
  const surfFn = (x, z, sy, ignoreGloo = false) => world.surfaceY(x, z, sy, ignoreGloo);

  // Aiming down at floor -> places on ground y=0
  const groundGloo = computeAimedGlooTransform({
    px: 0, py: 0, pz: 0, yaw: 0, pitch: -0.45,
    aimOrigin: { x: 0, y: 1.6, z: 0 }, aimDir: { x: 0, y: -0.43, z: -0.90 },
    raycastFn: rayFn, surfaceYFn: surfFn,
  });
  assert.equal(groundGloo.y, 0);

  // Aiming level through/into existing Gloo Wall -> overlaps freely on ground (y=0) near existing wall
  const overlapGloo = computeAimedGlooTransform({
    px: 0, py: 0, pz: 0, yaw: 0, pitch: -0.05,
    aimOrigin: { x: 0, y: 1.6, z: 0 }, aimDir: { x: 0, y: -0.05, z: -0.998 },
    raycastFn: rayFn, surfaceYFn: surfFn,
  });
  assert.equal(overlapGloo.y, 0, `Overlapping Gloo must sit flush on ground (y=0), got ${overlapGloo.y}`);
  assert.ok(overlapGloo.z < -1.0 && overlapGloo.z > -4.8, `Expected overlap Gloo near aimed zone, got z=${overlapGloo.z}`);

  // Aiming at upper rim of existing 2.48m Gloo Wall -> stacks on top (y >= 2.4)
  const stackedGloo = computeAimedGlooTransform({
    px: 0, py: 0, pz: 0, yaw: 0, pitch: 0.34,
    aimOrigin: { x: 0, y: 1.6, z: 0 }, aimDir: { x: 0, y: 0.33, z: -0.944 },
    raycastFn: rayFn, surfaceYFn: surfFn,
  });
  assert.ok(stackedGloo.y >= 2.4, `Expected vertical Gloo stack on top of existing Gloo (>=2.4m), got ${stackedGloo.y}`);

  // Aiming freely onto an elevated roof/platform at z=-10..-16, y=2.0 -> places right on the elevated surface!
  world.addBox(-4, 0, -16, 4, 2.0, -10);
  const roofGloo = computeAimedGlooTransform({
    px: 0, py: 0, pz: -6, yaw: 0, pitch: 0.08,
    aimOrigin: { x: 0, y: 2.2, z: -6 }, aimDir: { x: 0, y: -0.04, z: -0.999 },
    raycastFn: rayFn, surfaceYFn: surfFn,
  });
  assert.equal(roofGloo.valid, true);
  assert.ok(Math.abs(roofGloo.y - 2.0) < 0.05, `Expected free Gloo placement onto elevated platform (y=2.0), got y=${roofGloo.y}`);
});

test('Fire-only aim lock: free look never pulls, firing snaps dead-center onto body with zero recoil, releasing clears lock', async () => {
  const THREE = await import('../public/vendor/three.module.js');
  globalThis.window = globalThis.window || {};
  globalThis.window.__ffSettings = { sens: 1, scopeSens: 1, aimLock: true };
  globalThis.addEventListener = globalThis.addEventListener || (() => {});

  const { Player } = await import('../public/js/player.js');
  const { World } = await import('../public/js/world.js');
  const { Input } = await import('../public/js/input.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 500);
  const world = new World(null);
  const input = new Input();
  input.enabled = true;
  const noop = () => {};
  const game = {
    scene, camera, world, input,
    hud: { toast: noop, prompt: noop },
    sfx: { jump: noop, land: noop, step: noop, slide: noop, shot: noop, punch: noop, dry: noop, reloadStart: noop, reloadEnd: noop },
    fx: { tracer: noop, impact: noop, damageNumber: noop },
    items: { nearestPod: () => null },
    actors: [], build: null, gloo: null, damageActor: noop,
  };
  const player = new Player(game, { x: 0, y: 0, z: 0, yaw: 0 });
  const enemy = { alive: true, team: 1, body: { x: 0.9, y: 0, z: -15, h: 1.8 } };
  game.actors.push(player, enemy);

  // 1. Just looking near enemy without firing -> ZERO aim lock, ZERO pull
  player.yaw = -0.02;
  player.targetYaw = -0.02;
  player.update(1 / 60);
  assert.equal(player.aimTarget, null, 'Mouse look alone must never engage aimTarget lock');

  // 2. Press Fire near enemy -> snaps dead-center onto enemy body with zero recoil drift
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  for (let i = 0; i < 12; i++) {
    player.update(1 / 60);
    input.mousePressed[0] = false;
  }
  assert.equal(player.aimTarget, enemy, 'Firing near enemy must lock onto enemy body');
  assert.equal(player.recoil, 0, 'Locked aim must keep zero recoil drift off enemy body');

  // 3. Release Fire -> lock clears immediately
  input.mouse[0] = false;
  player.update(1 / 60);
  assert.equal(player.aimTarget, null, 'Stopping fire must immediately release aimTarget lock');
});

test('Any weapon hovering enemy body turns aimOnBody red with zero lock/pull, and Desert Eagle one-shot tap locks dead-center before firing', async () => {
  const THREE = await import('../public/vendor/three.module.js');
  globalThis.window = globalThis.window || {};
  globalThis.window.__ffSettings = { sens: 1, scopeSens: 1, aimLock: true };
  globalThis.addEventListener = globalThis.addEventListener || (() => {});

  const { Player } = await import('../public/js/player.js');
  const { World } = await import('../public/js/world.js');
  const { Input } = await import('../public/js/input.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 500);
  const world = new World(null);
  const input = new Input();
  input.enabled = true;
  const noop = () => {};
  let hits = 0;
  const game = {
    scene, camera, world, input,
    hud: { toast: noop, prompt: noop },
    sfx: { jump: noop, land: noop, step: noop, slide: noop, shot: noop, punch: noop, dry: noop, reloadStart: noop, reloadEnd: noop },
    fx: { tracer: noop, impact: noop, damageNumber: noop },
    items: { nearestPod: () => null },
    actors: [], build: null, gloo: null,
    damageActor(victim, dmg) {
      hits++;
      victim.health -= dmg;
    },
  };
  const player = new Player(game, { x: 0, y: 0, z: 0, yaw: 0 });
  // Place enemy straight ahead at z = -15 (aimOrigin is right-shoulder offset ~x=0.62, y=1.82)
  const enemy = { alive: true, team: 1, health: 200, body: { x: 0.62, y: 0, z: -15, h: 1.8 } };
  game.actors.push(player, enemy);

  // 1. Hover across XM8 (0), UMP (1), and Desert Eagle (2): aimOnBody becomes true on enemy body, aimTarget stays null, yaw/pitch NEVER pull!
  for (const slotIdx of [0, 1, 2]) {
    player.selectSlot(slotIdx);
    player.updateCamera(1 / 60);
    const exact = computeAimAngles(player.aimOrigin.x, player.aimOrigin.y, player.aimOrigin.z, enemy.body.x, enemy.body.y + 1.0, enemy.body.z);
    player.yaw = exact.yaw;
    player.targetYaw = exact.yaw;
    player.pitch = exact.pitch;
    player.targetPitch = exact.pitch;
    player.update(1 / 60);
    assert.equal(player.aimOnBody, true, `Slot ${slotIdx} hovering enemy body must turn crosshair red (aimOnBody=true)`);
    assert.equal(player.aimTarget, null, `Slot ${slotIdx} hovering without firing must NEVER lock`);
    assert.ok(Math.abs(player.yaw - exact.yaw) < 1e-6 && Math.abs(player.pitch - exact.pitch) < 1e-6, 'Hovering must not pull camera');
  }

  // 2. Desert Eagle (Slot 2) single tap fire slightly off-center (within lock cone) -> snaps 100% dead-center BEFORE firing the single bullet & hits!
  player.selectSlot(2);
  assert.equal(player.weapon.def.id, 'pistol');
  player.cooldown = 0;
  player.updateCamera(1 / 60);
  const chestAng = computeAimAngles(player.aimOrigin.x, player.aimOrigin.y, player.aimOrigin.z, enemy.body.x, enemy.body.y + enemy.body.h * 0.56, enemy.body.z);
  const offYaw = chestAng.yaw + 0.08; // ~4.6 deg off-target (would miss without one-shot snap lock!)
  player.yaw = offYaw;
  player.targetYaw = offYaw;
  player.pitch = 0;
  player.targetPitch = 0;

  hits = 0;
  const startMag = player.weapon.mag;
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.mousePressed[0] = false;
  input.mouse[0] = false;

  assert.equal(player.weapon.mag, startMag - 1, 'Deagle tap must fire 1 bullet');
  assert.equal(player.aimTarget, enemy, 'Deagle one-shot tap must engage aimTarget');
  assert.ok(Math.abs(player.yaw - chestAng.yaw) < 0.01, `Deagle one-shot tap must snap yaw onto target before firing (yaw=${player.yaw}, target=${chestAng.yaw})`);
  assert.equal(hits, 1, 'Deagle one-shot snap lock must hit the enemy on that single tap');
});

test('Desert Eagle one-shot locks firmly onto body on flat/light taps, and requires hard upward flick to snap headshots (250 dmg)', async () => {
  const THREE = await import('../public/vendor/three.module.js');
  globalThis.window = globalThis.window || {};
  globalThis.window.__ffSettings = { sens: 1, scopeSens: 1, aimLock: true };
  globalThis.addEventListener = globalThis.addEventListener || (() => {});

  const { Player } = await import('../public/js/player.js');
  const { World } = await import('../public/js/world.js');
  const { Input } = await import('../public/js/input.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 500);
  const world = new World(null);
  const input = new Input();
  input.enabled = true;
  const noop = () => {};
  let lastZone = null;
  let lastDmg = 0;
  const game = {
    scene, camera, world, input,
    hud: { toast: noop, prompt: noop },
    sfx: { jump: noop, land: noop, step: noop, slide: noop, shot: noop, punch: noop, dry: noop, reloadStart: noop, reloadEnd: noop },
    fx: { tracer: noop, impact: noop, damageNumber: noop },
    items: { nearestPod: () => null },
    actors: [], build: null, gloo: null,
    damageActor(victim, dmg, _att, head, _pt, zone) {
      lastZone = zone || (head ? 'head' : 'body');
      lastDmg = dmg;
      victim.health -= dmg;
    },
  };
  const player = new Player(game, { x: 0, y: 0, z: 0, yaw: 0 });
  const enemy = { alive: true, team: 1, health: 200, body: { x: 0.62, y: 0, z: -15, h: 1.8 } };
  game.actors.push(player, enemy);

  player.selectSlot(2); // Desert Eagle
  assert.equal(player.weapon.def.id, 'pistol');

  // 1. Moving/jumping flat one-tap slightly off-target -> locks dead-center onto BODY (never misses, never free-headshots!)
  input.keys.add('KeyA');
  input.pressed.add('Space');
  player.update(1 / 60);
  input.pressed.clear();
  for (let i = 0; i < 4; i++) player.update(1 / 60);

  player.cooldown = 0;
  player._syncAimOrigin(0);
  const chestAng = computeAimAngles(player.aimOrigin.x, player.aimOrigin.y, player.aimOrigin.z, enemy.body.x, enemy.body.y + enemy.body.h * 0.56, enemy.body.z);
  player.yaw = chestAng.yaw + 0.09; // ~5.1 deg off-center while strafe-jumping
  player.targetYaw = player.yaw;
  player.pitch = 0;
  player.targetPitch = 0;

  lastZone = null;
  lastDmg = 0;
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.mousePressed[0] = false;
  input.mouse[0] = false;
  input.keys.delete('KeyA');
  assert.equal(player.aimTarget, enemy, 'Moving/jumping Deagle tap must still lock body');
  assert.equal(lastZone, 'body', `Flat tap must lock onto chest/body, got ${lastZone}`);
  assert.equal(Math.round(lastDmg), 50, `Expected 50 body dmg, got ${lastDmg}`);

  // 2. Light/casual upward mouse nudge (18 px) stays firmly locked on BODY ("a bit hard" headshots)
  player.cooldown = 0;
  player.dragCharge = 0;
  player.yaw = chestAng.yaw + 0.05;
  player.targetYaw = player.yaw;
  player.pitch = 0;
  player.targetPitch = 0;
  lastZone = null;
  lastDmg = 0;
  input.dragUpPx = 18;
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.dragUpPx = 0;
  input.mousePressed[0] = false;
  input.mouse[0] = false;
  assert.equal(lastZone, 'body', `Light upward nudge (18px) must stay on body, got ${lastZone}`);
  assert.equal(Math.round(lastDmg), 50);

  // 3. Hard deliberate upward flick (42 px via recentUpFlickPx / dragUpPx) climbs cleanly & snaps HEAD for 250 dmg!
  player.cooldown = 0;
  player.dragCharge = 0;
  player.yaw = chestAng.yaw + 0.05;
  player.targetYaw = player.yaw;
  player.pitch = chestAng.pitch;
  player.targetPitch = chestAng.pitch;
  lastZone = null;
  lastDmg = 0;
  input.recentUpFlickPx = 42;
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.recentUpFlickPx = 0;
  input.mousePressed[0] = false;
  input.mouse[0] = false;
  assert.equal(player.aimHeadLock, true, 'Hard upward flick (42px) must break to head lock');
  assert.equal(lastZone, 'head', `Hard Deagle drag tap must hit HEAD, got ${lastZone}`);
  assert.equal(Math.round(lastDmg), 250, `Deagle drag headshot must deal 250 dmg, got ${lastDmg}`);
});

test('Scope-in snaps onto side enemy within AIM_LOCK_FOV_SCOPE and lets player drag aim freely off target', async () => {
  const THREE = await import('../public/vendor/three.module.js');
  globalThis.window = globalThis.window || {};
  globalThis.window.__ffSettings = { sens: 1, scopeSens: 1, aimLock: true };
  globalThis.addEventListener = globalThis.addEventListener || (() => {});

  const { Player } = await import('../public/js/player.js');
  const { World } = await import('../public/js/world.js');
  const { Input } = await import('../public/js/input.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 500);
  const world = new World(null);
  const input = new Input();
  input.enabled = true;
  const noop = () => {};
  const game = {
    scene, camera, world, input,
    hud: { toast: noop, prompt: noop },
    sfx: { jump: noop, land: noop, step: noop, slide: noop, shot: noop, punch: noop, dry: noop, reloadStart: noop, reloadEnd: noop },
    fx: { tracer: noop, impact: noop, damageNumber: noop },
    items: { nearestPod: () => null },
    actors: [], build: null, gloo: null, damageActor: noop,
  };
  const player = new Player(game, { x: 0, y: 0, z: 0, yaw: 0 });
  // Place enemy ~11 deg to the side at z=-15, x=3.0 (well inside AIM_LOCK_FOV_SCOPE ~14 deg, outside hip cone)
  const sideEnemy = { alive: true, team: 1, health: 200, body: { x: 3.0, y: 0, z: -15, h: 1.8 } };
  game.actors.push(player, sideEnemy);

  player.selectSlot(0); // XM8 with 2X scope
  assert.ok(Math.abs(computeAimAngles(0, 1.62, 0, sideEnemy.body.x, 1.0, sideEnemy.body.z).yaw) < AIM_LOCK_FOV_SCOPE);

  // 1. Toggle scope -> instantly locks onto side enemy body
  input.virtualScopeToggled = true;
  player.update(1 / 60);
  input.virtualScopeToggled = false;
  assert.equal(player.ads, true);
  assert.equal(player.aimTarget, sideEnemy, 'Opening scope near side enemy must lock onto enemy body');

  // 2. Drag aim sideways while scoped -> releases scope lock so player can move aim freely off enemy
  const lockedYaw = player.yaw;
  input.dx = 36;
  player.update(1 / 60);
  input.dx = 0;
  assert.equal(player.scopeLockBroken, true, 'Dragging while scoped must break scope lock');
  assert.equal(player.aimTarget, null, 'Aim target must clear when dragging away in scope');
  assert.ok(Math.abs(player.yaw - lockedYaw) > 0.05, 'Camera yaw must turn freely off enemy when dragging in scope');
});

test('Same-frame multi-event upward flick accumulates cleanly without self-decay, plus weapon swap & fire joystick helpers', async () => {
  const listeners = {};
  const origAdd = globalThis.addEventListener;
  globalThis.addEventListener = (ev, fn) => {
    listeners[ev] = listeners[ev] || [];
    listeners[ev].push(fn);
  };
  const { Input } = await import('../public/js/input.js');
  const inp = new Input();
  globalThis.addEventListener = origAdd;
  inp.enabled = true;
  inp.locked = true;

  // Simulate 5 small high-polling mousemove upward ticks within the same frame (-8px each = 40px total)
  for (let i = 0; i < 5; i++) {
    for (const fn of listeners.mousemove || []) {
      fn({ movementX: 0, movementY: -8 });
    }
  }
  assert.equal(inp.recentUpFlickPx, 40, `Same-frame flick must accumulate additively without mid-frame decay, got ${inp.recentUpFlickPx}`);
  inp.endFrame();
  assert.ok(inp.recentUpFlickPx >= 30, 'Flick remains available immediately after endFrame for fast tap');

  // Fire joystick omnidirectional clamping
  const inside = clampFireJoystickOffset(10, -12, 22);
  assert.equal(inside.x, 10);
  assert.equal(inside.y, -12);
  const clamped = clampFireJoystickOffset(40, -30, 22);
  assert.ok(Math.abs(Math.hypot(clamped.x, clamped.y) - 22) < 1e-6);

  // 1-top active / 3-bottom reserve weapon partitioning & swap
  const loadout = [
    { def: { id: 'rifle', name: 'XM8' } },
    { def: { id: 'smg', name: 'UMP45' } },
    { def: { id: 'pistol', name: 'Desert Eagle' } },
    { def: { id: 'fist', name: 'Fist' } },
  ];
  const r0 = getReserveWeaponSlots(loadout, 0);
  assert.deepEqual(r0.map((x) => x.slotIndex), [1, 2, 3]);
  const r2 = getReserveWeaponSlots(loadout, 2);
  assert.deepEqual(r2.map((x) => x.slotIndex), [0, 1, 3]);
});



