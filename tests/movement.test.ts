import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../public/vendor/three.module.js';

// Minimal DOM/browser stubs for headless Node simulation of Player + Input + World
if (!globalThis.window) {
  globalThis.window = { __ffSettings: { sens: 1, scopeSens: 1, aimLock: false } };
}
if (!globalThis.addEventListener) {
  globalThis.addEventListener = () => {};
}

let Player, Bot, World, buildArena, buildGlbArena, buildTrainingArena, Input, Body, moveBody, findWindowVaultTarget, TriMeshCollider, Character, registerWeaponTemplate, GLTFLoader;

before(async () => {
  ({ Player } = await import('../public/js/player.js'));
  ({ Bot } = await import('../public/js/bots.js'));
  ({ World, buildArena, buildGlbArena, buildTrainingArena } = await import('../public/js/world.js'));
  ({ Input } = await import('../public/js/input.js'));
  ({ Body, moveBody, findWindowVaultTarget } = await import('../public/js/physics.js'));
  ({ TriMeshCollider } = await import('../public/js/trimesh.js'));
  ({ Character, registerWeaponTemplate } = await import('../public/js/character.js'));
  ({ GLTFLoader } = await import('../public/vendor/loaders/GLTFLoader.js'));
});

function makeMockGame() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 500);
  const world = new World(null);
  const input = new Input();
  input.enabled = true;
  const toasts = [];
  const hud = { toast: (t) => toasts.push(t), prompt: () => {} };
  const sfx = {
    jump: () => {},
    land: () => {},
    step: () => {},
    slide: () => {},
    shot: () => {},
    punch: () => {},
    dry: () => {},
    reloadStart: () => {},
    reloadEnd: () => {},
  };
  const fx = { tracer: () => {}, impact: () => {}, damageNumber: () => {} };
  const items = { nearestPod: () => null };
  const game = {
    scene,
    camera,
    world,
    input,
    hud,
    sfx,
    fx,
    items,
    actors: [],
    build: null,
    gloo: null,
    toasts,
    damageActor: () => {},
  };
  const player = new Player(game, { x: 0, y: 0, z: 0 });
  game.actors.push(player);
  return { game, player, input };
}

test('Free Fire camera orbit does not spin idle character, and WASD turns character toward movement direction', () => {
  const { player, input } = makeMockGame();
  player.yaw = 0;
  player.charYaw = 0;

  // Rotate camera with mouse while standing still -> yaw changes, charYaw stays put
  input.dx = 300;
  player.update(1 / 60);
  assert.ok(Math.abs(player.yaw) > 0.4, `camera yaw should rotate smoothly on mouse move (got ${player.yaw})`);
  assert.ok(Math.abs(player.charYaw) < 1e-4, 'idle charYaw should NOT spin with mouse look');

  // Reset yaw=0, hold D (move right) -> character rotates toward -PI/2 (East)
  player.yaw = 0;
  player.charYaw = 0;
  input.dx = 0;
  input.keys.add('KeyD');
  for (let i = 0; i < 24; i++) player.update(1 / 60);
  assert.ok(player.charYaw < -1.1, `expected charYaw to turn right (~-1.57), got ${player.charYaw}`);

  // Hold S (move backward toward camera) -> character rotates toward PI / -PI
  input.keys.delete('KeyD');
  input.keys.add('KeyS');
  for (let i = 0; i < 30; i++) player.update(1 / 60);
  assert.ok(Math.abs(Math.abs(player.charYaw) - Math.PI) < 0.45, `expected charYaw to face camera (~±3.14), got ${player.charYaw}`);
});

test('T key toggles Turbo Run at high Free Fire agility speed and Fist grants extra sprint boost', () => {
  const { game, player, input } = makeMockGame();
  player.yaw = 0;
  player.charYaw = 0;

  // Walk with W (Turbo OFF) -> agile ~5.25 m/s
  input.keys.add('KeyW');
  for (let i = 0; i < 40; i++) player.update(1 / 60);
  const walkSpeed = Math.hypot(player.body.vx, player.body.vz);
  assert.equal(player.sprinting, false);
  assert.ok(walkSpeed > 4.9 && walkSpeed < 5.6, `expected agile walk ~5.25 m/s, got ${walkSpeed}`);

  // Press T -> Turbo ON, pressing W now runs at high Free Fire sprint ~8.45 m/s
  input.pressed.add('KeyT');
  player.update(1 / 60);
  input.pressed.clear();
  assert.equal(player.turboMode, true);
  assert.ok(game.toasts.some((t) => t.includes('TURBO ON')));
  for (let i = 0; i < 40; i++) player.update(1 / 60);
  const runSpeed = Math.hypot(player.body.vx, player.body.vz);
  assert.equal(player.sprinting, true);
  assert.ok(runSpeed > 8.1 && runSpeed < 8.9, `expected Free Fire high-speed Turbo run ~8.45 m/s, got ${runSpeed}`);

  // Switch to Slot 3 (Pistol) and Slot 4 (Fist) -> Fist gets extra unarmed sprint agility
  input.pressed.add('Digit3');
  player.update(1 / 60);
  input.pressed.clear();
  assert.equal(player.weapon.def.kind, 'pistol');

  input.pressed.add('Digit4');
  player.update(1 / 60);
  input.pressed.clear();
  for (let i = 0; i < 30; i++) player.update(1 / 60);
  const fistSpeed = Math.hypot(player.body.vx, player.body.vz);
  assert.ok(fistSpeed > runSpeed + 0.45, `expected Fist boost over armed speed (${fistSpeed} vs ${runSpeed})`);
});

test('Firing cancels Turbo Run to shoot standing or walking cleanly', () => {
  const { player, input } = makeMockGame();
  player.yaw = 0;
  player.charYaw = 0;

  // Enable virtualSprintToggled / Turbo auto-run with no WASD held
  input.virtualSprintToggled = true;
  player.update(1 / 60);
  input.virtualSprintToggled = false;
  for (let i = 0; i < 20; i++) player.update(1 / 60);
  assert.equal(player.turboMode, true);
  assert.equal(player.sprintLocked, true);
  assert.ok(Math.hypot(player.body.vx, player.body.vz) > 7.8);

  // Press Fire -> cancels Turbo/sprintLocked so player stops cleanly in place to fire
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  for (let i = 0; i < 25; i++) {
    player.update(1 / 60);
    input.mousePressed[0] = false;
  }
  assert.equal(player.turboMode, false);
  assert.equal(player.sprintLocked, false);
  assert.equal(player.sprinting, false);
  assert.ok(Math.hypot(player.body.vx, player.body.vz) < 0.2, 'Auto-run Turbo must stop cleanly to shoot when firing');

  // Hold W while firing -> player walks smoothly while shooting
  input.keys.add('KeyW');
  for (let i = 0; i < 25; i++) player.update(1 / 60);
  const walkFireSpeed = Math.hypot(player.body.vx, player.body.vz);
  assert.equal(player.sprinting, false);
  assert.ok(walkFireSpeed > 4.9 && walkFireSpeed < 5.6, `Expected agile walk speed while firing + WASD, got ${walkFireSpeed}`);
});

test('Space triggers Jump velocity and airborne animation on the exact first frame with zero delay', () => {
  const { player, input } = makeMockGame();
  let lastState = null;
  const origUpdate = player.char.update.bind(player.char);
  player.char.update = (dt, s) => {
    lastState = s;
    return origUpdate(dt, s);
  };

  player.update(1 / 60);
  assert.equal(lastState.grounded, true);

  input.pressed.add('Space');
  player.update(1 / 60);
  assert.equal(lastState.grounded, false, 'Jump animation must receive grounded=false on frame 0');
  assert.ok(player.body.vy > 7.7, `expected clean jump vy, got ${player.body.vy}`);
  assert.equal(lastState.jumpSeq, 1);
});

test('Clock Tower 3D .GLB compacts cleanly, keeps actors inside playableRect & prevents obstacle clipping', async () => {
  const fs = await import('node:fs');
  const prevDoc = globalThis.document;
  let gltf;
  const scene = new THREE.Scene();
  const world = new World(scene);
  try {
    globalThis.self = globalThis;
    globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
    globalThis.document = {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => ({
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          fillRect() {},
          strokeRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          stroke() {},
        }),
      }),
      createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
    };

    const buf = fs.readFileSync('public/assets/free_fire_clocktower_3d_model_by_rs_ratul (1).glb');
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const loader = new GLTFLoader();
    gltf = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
    buildGlbArena(world, scene, gltf.scene, 'nobuild', { fixedScale: 1.42 });
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }

  assert.equal(world.spawns.length, 16, 'Clock Tower must generate 16 actor spawns');
  assert.equal(world.pods.length, 8, 'Clock Tower must generate 8 supply crates');
  assert.ok(world.arenaHalf >= 65 && world.arenaHalf <= 112, `Expected compact Clock Tower arenaHalf in [65, 112], got ${world.arenaHalf}`);
  assert.ok(world.playableRect, 'Clock Tower must define playableRect');
  assert.ok(world.groundBaseY > 2, `Expected elevated Clock Tower median terrain > 2m, got ${world.groundBaseY}`);
  for (const sp of world.spawns) {
    assert.ok(sp.y > 0.2 && sp.y < world.groundBaseY + 16, `Spawn y=${sp.y} should sit on terrain`);
    assert.equal(world.hasTerrainAt(sp.x, sp.z, 2.0), true, 'Spawn must lie strictly inside Clock Tower terrain');
    assert.ok(
      sp.x >= world.playableRect.minX && sp.x <= world.playableRect.maxX &&
      sp.z >= world.playableRect.minZ && sp.z <= world.playableRect.maxZ,
      'Spawn must lie strictly inside playableRect'
    );
  }

  // Verify player body stands stably on spawn terrain, walks & sprints to terrain edges without EVER escaping playableRect or falling under the map
  const b = new Body(world.spawns[0].x, world.spawns[0].y + 0.05, world.spawns[0].z);
  for (let i = 0; i < 15; i++) {
    b.vx = 3.5;
    b.vy -= 24 * (1 / 60);
    moveBody(b, world, 1 / 60);
  }
  assert.equal(b.grounded, true, 'Player should stay grounded on Clock Tower terrain');

  // Sprint aggressively toward edge of Clock Tower island -> must stay inside playableRect & never fall to y=0 void
  const runner = new Body(world.spawns[1].x, world.spawns[1].y + 0.05, world.spawns[1].z);
  for (let i = 0; i < 650; i++) {
    runner.vx = 5.8;
    runner.vz = 2.5;
    runner.vy = Math.max(-45, runner.vy - 30 * (1 / 60));
    moveBody(runner, world, 1 / 60);
    const fy = world.terrainFloorAt(runner.x, runner.z);
    assert.ok(!Number.isNaN(fy), `Runner stepped into void outside Clock Tower terrain at (${runner.x}, ${runner.z})`);
    assert.ok(runner.y >= fy - 1e-4 && runner.y > 1.0, `Runner fell under terrain! y=${runner.y}, floorY=${fy}`);
    assert.ok(
      runner.x >= world.playableRect.minX - 0.05 && runner.x <= world.playableRect.maxX + 0.05 &&
      runner.z >= world.playableRect.minZ - 0.05 && runner.z <= world.playableRect.maxZ + 0.05,
      'Runner escaped playableRect boundary!'
    );
  }

  // Verify TriMesh doorway walkability + low-obstacle (0.72m) solid blocking + Bot 3-whisker steering
  const roomGroup = new THREE.Group();
  const wallGeo = new THREE.BoxGeometry(1, 1, 1);
  const addWall = (x0, y0, z0, x1, y1, z1) => {
    const m = new THREE.Mesh(wallGeo);
    m.scale.set(x1 - x0, y1 - y0, z1 - z0);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    roomGroup.add(m);
  };
  // Porch step (0.34m high) + Room front wall with 1.8m wide doorway around x=0
  addWall(-5, 0, -2, 5, 0.34, 2);
  addWall(-5, 0.34, -0.2, -0.9, 3.8, 0.2);
  addWall(0.9, 0.34, -0.2, 5, 3.8, 0.2);
  // 0.62m high crate block inside room at z = -1.1 (must block walking — NO unintended auto-climb!)
  addWall(-0.8, 0.34, -1.35, 0.8, 0.96, -0.95);

  const testWorld = new World(new THREE.Scene());
  testWorld.triMesh = TriMeshCollider.fromObject3D(roomGroup);

  // Capsule steps cleanly up 0.34m porch, passes doorway at x=0, and stops flush against 0.62m crate (no auto-climb)
  const walker = new Body(0, 0, 2.8);
  for (let i = 0; i < 90; i++) {
    walker.vz = -4.2;
    walker.vy = Math.max(-45, walker.vy - 24 * (1 / 60));
    moveBody(walker, testWorld, 1 / 60);
  }
  assert.ok(walker.z < -0.2, `Capsule should step onto 0.34m porch & enter doorway (z=${walker.z})`);
  assert.ok(walker.z >= -0.95 + walker.r - 0.05, `Capsule auto-climbed or clipped inside 0.62m TriMesh crate! z=${walker.z}`);
  assert.ok(walker.y < 0.45, `Capsule must NOT auto-climb 0.62m crate (y=${walker.y})`);

  // Bot placed facing solid wall section (x=-2.5) steers via TriMesh detection instead of getting stuck
  const mockGame = {
    scene: new THREE.Scene(),
    world: testWorld,
    actors: [],
    player: { body: new Body(0, 0, 10) },
    zone: { x: 0, z: 0, radius: 100, nextRadius: 60 },
    sfx: { shot: () => {} },
    fx: { tracer: () => {} },
    time: 10,
  };
  const bot = new Bot(mockGame, 0, { x: -2.5, y: 0.34, z: 1.5 });
  bot.dest = { x: -2.5, z: -2.5 };
  bot.destT = 10;
  for (let i = 0; i < 40; i++) bot.update(1 / 60);
  assert.ok(bot.avoidT > 0 || Math.abs(bot.body.x - (-2.5)) > 0.35, 'Bot must detect TriMesh wall and steer around toward doorway');

  // Enemy Bot character face turns toward movement direction (sideways/backward) when not firing
  const openWorld = new World(new THREE.Scene());
  const botFaceGame = {
    scene: new THREE.Scene(),
    world: openWorld,
    actors: [],
    player: { body: new Body(0, 0, 40) },
    zone: { x: 0, z: 0, radius: 100, nextRadius: 60 },
    sfx: { shot: () => {} },
    fx: { tracer: () => {} },
    time: 10,
  };
  const faceBot = new Bot(botFaceGame, 0, { x: 0, y: 0, z: 0 });
  faceBot.yaw = 0;
  faceBot.charYaw = 0;
  faceBot.dest = { x: 18, z: 0 }; // moving East (+X)
  faceBot.destT = 10;
  for (let i = 0; i < 25; i++) faceBot.update(1 / 60);
  assert.ok(faceBot.charYaw < -1.0, `Expected enemy charYaw to face East (~-1.57), got ${faceBot.charYaw}`);
});

test('Procedural maps enforce compact 64m arenaHalf and strict perimeter walls', () => {
  const prevDoc = globalThis.document;
  const scene = new THREE.Scene();
  const world = new World(scene);
  try {
    globalThis.document = {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => ({
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          fillRect() {},
          strokeRect() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          stroke() {},
          arc() {},
          fill() {},
        }),
      }),
    };
    buildArena(world, scene, 12345, 'nobuild', 'peak');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
  assert.equal(world.arenaHalf, 64);
  assert.ok(world.playableRect, 'Procedural map must expose playableRect');
  assert.equal(world.spawns.length, 16);
  for (const sp of world.spawns) {
    assert.ok(
      Math.abs(sp.x) <= world.arenaHalf - 1 && Math.abs(sp.z) <= world.arenaHalf - 1,
      `Procedural spawn (${sp.x}, ${sp.z}) exceeded compact arena bounds`
    );
  }
  const b = new Body(world.arenaHalf - 2, 10, 0);
  for (let i = 0; i < 120; i++) {
    b.vx = 5.8;
    b.vy = Math.max(-45, b.vy - 30 * (1 / 60));
    moveBody(b, world, 1 / 60);
  }
  assert.ok(b.x <= world.arenaHalf - b.r + 0.05, `Player escaped procedural boundary! x=${b.x}`);
});

test('4-slot weapon loadout and natural human animation timeScale calibration', async () => {
  const fs = await import('node:fs');

  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const buf = fs.readFileSync('public/assets/character.glb');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  const tpl = { scene: gltf.scene, animations: gltf.animations, rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x };

  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('rifle');
  ch.addGun('smg');
  ch.addGun('pistol');

  // Verify 1:1 ground-synced walk & run clip timeScales calibrated to character.glb durations at high Free Fire movement speeds
  ch.setGun('rifle');
  ch.update(1 / 60, { speed: 5.25, fwd: 1, strafe: 0, grounded: true, crouch: false, slide: false, sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false });
  assert.ok(ch.actions.RifleWalk.timeScale <= 1.66 && ch.actions.RifleWalk.timeScale >= 1.25, `RifleWalk timeScale out of 1:1 range: ${ch.actions.RifleWalk.timeScale}`);

  ch.update(1 / 60, { speed: 8.45, fwd: 1, strafe: 0, grounded: true, crouch: false, slide: false, sprint: true, pitch: 0, kick: 0, reloadT: -1, build: false });
  assert.ok(ch.actions.RifleRun.timeScale <= 1.54 && ch.actions.RifleRun.timeScale >= 1.20, `RifleRun timeScale out of 1:1 range: ${ch.actions.RifleRun.timeScale}`);

  // Slot 1: Rifle in hand -> SMG on back, Pistol on right thigh
  ch.setGun('rifle');
  assert.deepEqual(ch.getHolsterState(false, false), { inHand: 'rifle', onBack: ['smg'], onThigh: ['pistol'] });
  assert.equal(ch.holsterGuns.rifle.visible, false);
  assert.equal(ch.holsterGuns.smg.visible, true);
  assert.equal(ch.holsterGuns.pistol.visible, true);

  // Slot 3: Pistol in hand -> leaves thigh holster and moves to hand; Rifle + SMG stay on back
  ch.setGun('pistol');
  assert.deepEqual(ch.getHolsterState(false, false), { inHand: 'pistol', onBack: ['rifle', 'smg'], onThigh: [] });
  assert.equal(ch.holsterGuns.pistol.visible, false);
  assert.equal(ch.holsterGuns.rifle.visible, true);
  assert.equal(ch.holsterGuns.smg.visible, true);

  // Slot 4: Fist -> all 3 guns holstered (2 on back, 1 on right thigh)
  ch.setGun('fist');
  assert.deepEqual(ch.getHolsterState(false, false), { inHand: null, onBack: ['rifle', 'smg'], onThigh: ['pistol'] });
  assert.equal(ch.holsterGuns.rifle.visible, true);
  assert.equal(ch.holsterGuns.smg.visible, true);
  assert.equal(ch.holsterGuns.pistol.visible, true);
});

test('Indoor camera collar stays inside room bounds without clipping behind walls or above ceiling', () => {
  const { game, player } = makeMockGame();
  // Small enclosed room: floor y=0, ceiling y=2.6, walls at x=±2.8, z=±2.8
  game.world.addBox(-3, 2.6, -3, 3, 2.9, 3);
  game.world.addBox(-3, 0, 2.8, 3, 2.8, 3.2);
  game.world.addBox(-3, 0, -3.2, 3, 2.8, -2.8);
  game.world.addBox(-3.2, 0, -3, -2.8, 2.8, 3);
  game.world.addBox(2.8, 0, -3, 3.2, 2.8, 3);

  player.body.x = 0.2;
  player.body.y = 0;
  player.body.z = 2.1; // standing near back wall
  player.yaw = 0;      // looking -Z, so camera pulls back toward +Z wall
  player.pitch = -0.15;
  for (let i = 0; i < 30; i++) player.updateCamera(1 / 60);

  assert.ok(game.camera.position.z < 2.8, `Camera clipped past back wall! z=${game.camera.position.z}`);
  assert.ok(game.camera.position.y < 2.6, `Camera clipped above ceiling! y=${game.camera.position.y}`);
});

test('Sticky Gloo Wall stays selected after deploy, never fires weapon, and unselects only via Gloo or Weapon slot', async () => {
  const { GlooSystem } = await import('../public/js/gloowall.js');
  const { game, player, input } = makeMockGame();
  game.sfx.gloo = () => {};
  game.sfx.breakPiece = () => {};
  game.fx.burst = () => {};
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: () => ({
        width: 256, height: 256,
        getContext: () => ({
          createLinearGradient: () => ({ addColorStop() {} }),
          fillStyle: '', strokeStyle: '', lineWidth: 1,
          fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        }),
      }),
    };
    game.gloo = new GlooSystem(game);
    const startMag = player.weapon.mag;

    // Select Gloo Wall with G
    input.pressed.add('KeyG');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, true);

    // Click Fire -> deploys Gloo #1, weapon mag untouched, glooSelected STILL true!
    input.mouse[0] = true;
    input.mousePressed[0] = true;
    player.update(1 / 60);
    input.mousePressed[0] = false;
    assert.equal(game.gloo.walls.length, 1);
    assert.equal(player.weapon.mag, startMag, 'Weapon fired while Gloo Wall was selected!');
    assert.equal(player.glooSelected, true, 'Gloo Wall must remain selected after placement');

    // Hold trigger slightly after deploy -> still ZERO stray bullets
    for (let i = 0; i < 10; i++) player.update(1 / 60);
    assert.equal(player.weapon.mag, startMag);
    input.mouse[0] = false;
    player.update(1 / 60);

    // Chain a second Gloo Wall while still selected
    for (let i = 0; i < 10; i++) player.update(1 / 60);
    input.mouse[0] = true;
    input.mousePressed[0] = true;
    player.update(1 / 60);
    input.mousePressed[0] = false;
    input.mouse[0] = false;
    player.update(1 / 60);
    assert.equal(game.gloo.walls.length, 2);
    assert.equal(player.weapon.mag, startMag);
    assert.equal(player.glooSelected, true);

    // Tap G again -> unselects Gloo Wall cleanly
    input.pressed.add('KeyG');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, false);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('CS Rank 10s Red Box physically blocks exits during Buy Phase, allows Shop purchases, and drops at 0:00', async () => {
  const { CsRankManager } = await import('../public/js/csrank.js');
  const { game, player } = makeMockGame();
  game.mode = 'csrank';
  const blueSpawns = [
    { x: -20, y: 0, z: 20, yaw: -0.78 },
    { x: -21.5, y: 0, z: 20, yaw: -0.78 },
    { x: -18.5, y: 0, z: 20, yaw: -0.78 },
    { x: -20, y: 0, z: 21.5, yaw: -0.78 },
  ];
  const redSpawns = [
    { x: 20, y: 0, z: -20, yaw: 2.35 },
    { x: 21.5, y: 0, z: -20, yaw: 2.35 },
    { x: 18.5, y: 0, z: -20, yaw: 2.35 },
    { x: 20, y: 0, z: -21.5, yaw: 2.35 },
  ];
  player.team = 0;
  const enemy = new Bot(game, 0, redSpawns[0], { team: 1, name: 'ENEMY-1' });
  game.actors.push(enemy);
  const cs = game.csRank = new CsRankManager(game, [blueSpawns, redSpawns]);
  cs.startRound(true);

  assert.equal(cs.isBuyPhase(), true);
  // Try walking straight out of Blue Red Box before 10s -> barrier must stop capsule inside [-24.2, -15.8]
  for (let i = 0; i < 60; i++) {
    player.body.vx = 6.5;
    player.body.vz = 0;
    moveBody(player.body, game.world, 1 / 60);
  }
  assert.ok(player.body.x < -15.5, `Player escaped Red Containment Box during Buy Phase! x=${player.body.x}`);

  // Buy MP40 Cobra ($800) during Buy Phase -> cash deducts & weapon equips
  const buyRes = cs.buyItem(player, 'smg');
  assert.equal(buyRes.ok, true);
  assert.equal(player.csCash, 0);
  assert.equal(player.weapon.def.id, 'smg');

  // Tick 10s -> Red Box disappears and player can walk out freely
  for (let i = 0; i < 205; i++) cs.update(0.05);
  assert.equal(cs.isBuyPhase(), false);
  for (let i = 0; i < 60; i++) {
    player.body.vx = 6.5;
    player.body.vz = 0;
    moveBody(player.body, game.world, 1 / 60);
  }
  assert.ok(player.body.x > -14.0, `Player should walk freely after Red Box drops! x=${player.body.x}`);
});

test('Training Ground spawns 2 stationary target bots, unlimited Gloo Walls, and auto-respawns eliminated dummies', async () => {
  const { GlooSystem } = await import('../public/js/gloowall.js');
  const prevDoc = globalThis.document;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.1, 500);
  const world = new World(scene);
  const input = new Input();
  input.enabled = true;
  const game = {
    mode: 'training',
    scene,
    camera,
    world,
    input,
    hud: { toast() {}, prompt() {} },
    sfx: { jump() {}, land() {}, step() {}, slide() {}, shot() {}, punch() {}, dry() {}, reloadStart() {}, reloadEnd() {}, gloo() {}, breakPiece() {} },
    fx: { tracer() {}, impact() {}, damageNumber() {}, burst() {} },
    items: { nearestPod: () => null },
    actors: [],
    build: null,
    gloo: null,
    damageActor: () => {},
  };
  try {
    globalThis.document = {
      createElement: () => ({
        width: 256,
        height: 256,
        getContext: () => ({
          createLinearGradient: () => ({ addColorStop() {} }),
          fillStyle: '', strokeStyle: '', lineWidth: 1,
          fillRect() {}, strokeRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        }),
      }),
    };
    buildTrainingArena(world, scene);
    assert.equal(world.trainingTargets.length, 2);
    game.gloo = new GlooSystem(game);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }

  const player = new Player(game, world.spawns[0]);
  game.player = player;
  game.actors.push(player);

  assert.equal(player.glooCount, Infinity, 'Training Ground must grant unlimited Gloo Walls');

  const dummies = world.trainingTargets.map((tg, i) => {
    const d = new Bot(game, i, tg, { isDummy: true, team: 1, name: tg.name, shield: tg.shield });
    game.actors.push(d);
    return d;
  });
  assert.equal(dummies.length, 2);

  // Tick 60 frames -> dummy bots remain strictly stationary on their pads
  for (let i = 0; i < 60; i++) {
    for (const d of dummies) d.update(1 / 60);
  }
  assert.ok(Math.hypot(dummies[0].body.x - world.trainingTargets[0].x, dummies[0].body.z - world.trainingTargets[0].z) < 0.05);
  assert.ok(Math.hypot(dummies[1].body.x - world.trainingTargets[1].x, dummies[1].body.z - world.trainingTargets[1].z) < 0.05);

  // Reserve ammo auto-refills on firing in Training Ground
  player.weapons[0].reserve = 0;
  game.input.mouse[0] = true;
  game.input.mousePressed[0] = true;
  player.update(1 / 60);
  game.input.mousePressed[0] = false;
  game.input.mouse[0] = false;
  assert.equal(player.weapons[0].reserve, player.weapons[0].def.reserve);

  // Eliminated dummy enters respawnT and automatically revives back on its pad
  dummies[0].alive = false;
  dummies[0].health = 0;
  dummies[0].die();
  dummies[0].respawnT = 0.5;
  for (let i = 0; i < 40; i++) dummies[0].update(1 / 60);
  assert.equal(dummies[0].alive, true);
  assert.equal(dummies[0].health, 200);
  assert.equal(dummies[0].char.root.visible, true);
});

test('Walk+Fire splits lower walk with upper RifleAim, RifleJump skips squat windup, and Gloo hold/throw/fast-switch work', async () => {
  const fs = await import('node:fs');
  const { GlooSystem } = await import('../public/js/gloowall.js');

  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const buf = fs.readFileSync('public/assets/character.glb');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  const tpl = { scene: gltf.scene, animations: gltf.animations, rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x };

  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('rifle');
  ch.setGun('rifle');

  // 1. RifleJump & Jump subclips must skip squat windup frames
  assert.ok(ch.actions.RifleJump.getClip().duration < 0.45, `RifleJump must skip ground squat windup, got ${ch.actions.RifleJump.getClip().duration}`);
  assert.ok(ch.actions.Jump.getClip().duration < 0.80, `Jump must trim ground windup, got ${ch.actions.Jump.getClip().duration}`);
  assert.ok(ch.aimUpperBones.length >= 10, 'Upper-body aim bones must be extracted from RifleAim');

  // 2. Walk + Fire keeps lower-body RifleWalk active while slerping upper-body into RifleAim
  for (let i = 0; i < 15; i++) {
    ch.update(1 / 60, {
      speed: 4.35, fwd: 1, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0.05, kick: 0.2, reloadT: -1, build: false, firing: true, ads: false,
    });
  }
  assert.equal(ch.activeActionName, 'RifleWalk');
  assert.ok(ch.aimUpperW > 0.7, `Expected upper-body aim weight > 0.7 during Walk+Fire, got ${ch.aimUpperW}`);

  // 3. Holding Gloo Wall displays 3D Gloo prop in hand & holsters rifle
  ch.update(1 / 60, {
    speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
    sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, glooHeld: true, glooThrowT: 0,
  });
  assert.equal(ch.socketGloo.visible, true, 'Gloo Frost Core prop must be visible in right hand when held');
  assert.equal(ch.socketGuns.rifle.visible, false, 'Rifle must leave hand while holding Gloo Wall');
  assert.equal(ch.holsterGuns.rifle.visible, true, 'Rifle must holster onto back while holding Gloo Wall');

  // 4. Holding Gloo Wall lets A/D/S turn character facing like a weapon, and Jump->Gloo->Switch is instant
  const { game, player, input } = makeMockGame();
  game.sfx.gloo = () => {};
  game.sfx.breakPiece = () => {};
  game.fx.burst = () => {};
  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: () => ({
        width: 256, height: 256,
        getContext: () => ({
          createLinearGradient: () => ({ addColorStop() {} }),
          fillStyle: '', strokeStyle: '', lineWidth: 1,
          fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        }),
      }),
    };
    game.gloo = new GlooSystem(game);
    player.yaw = 0;
    player.charYaw = 0;

    // Select Gloo & move right (D) -> charYaw turns toward East (-PI/2)
    input.pressed.add('KeyG');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, true);

    input.keys.add('KeyD');
    for (let i = 0; i < 24; i++) player.update(1 / 60);
    input.keys.delete('KeyD');
    assert.ok(player.charYaw < -1.1, `Holding Gloo + D must turn charYaw right (~-1.57), got ${player.charYaw}`);

    // Jump mid-air -> deploy overlapping Gloo Walls -> fast switch back to Rifle slot 1
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.body.grounded, false);

    input.mouse[0] = true;
    input.mousePressed[0] = true;
    player.update(1 / 60);
    input.mousePressed[0] = false;
    input.mouse[0] = false;
    assert.equal(game.gloo.walls.length, 1);
    assert.ok(player.glooThrowT > 0.15, 'Deploying Gloo must trigger throw-from-hand animation');
    assert.ok(Math.abs(player.charYaw) < 0.05, 'Deploying Gloo must snap facing toward crosshair');

    // Immediate switch to Rifle (Slot 1) -> ready to fire nearly instantly (cooldown <= 0.04)
    input.pressed.add('Digit1');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, false);
    assert.ok(player.cooldown <= 0.04, `Fast Jump-Gloo-Switch must keep cooldown <= 0.04s, got ${player.cooldown}`);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('XM8, UMP, and Desert Eagle 3D GLB models normalize onto WeaponSocket_R, point forward (-Z), and holster accurately', async () => {
  const fs = await import('node:fs');
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

  const parseGlb = async (filePath) => {
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  };

  const charGltf = await parseGlb('public/assets/character.glb');
  const charTpl = {
    scene: charGltf.scene,
    animations: charGltf.animations,
    rigScale: charGltf.scene.getObjectByName('CharacterRig').scale.x,
  };

  const gunFiles = [
    ['rifle', 'public/assets/weapons/xm8.glb'],
    ['smg', 'public/assets/weapons/ump.glb'],
    ['pistol', 'public/assets/weapons/desert_eagle.glb'],
  ];
  for (const [key, path] of gunFiles) {
    const g = await parseGlb(path);
    const tpl = registerWeaponTemplate(key, g.scene || g.scenes[0]);
    assert.ok(tpl, `Expected ${key} GLB template to register`);
    assert.ok(tpl.muzzlePos.z < -0.15, `${key} muzzle must point forward along -Z, got z=${tpl.muzzlePos.z}`);
  }

  const ch = new Character();
  ch._attachGlbTemplate(charTpl);
  ch.addGun('rifle');
  ch.addGun('smg');
  ch.addGun('pistol');

  for (const key of ['rifle', 'smg', 'pistol']) {
    const sg = ch.socketGuns[key];
    assert.ok(sg, `Socket gun missing for ${key}`);
    assert.equal(sg.userData.isGlb, true, `${key} socket gun must use GLB asset`);
    assert.ok(sg.userData.gripR.length() < 0.01, `${key} gripR must be anchored at hand socket origin`);
  }

  // Verify UMP barrel faces forward (-Z) and buttstock faces back (+Z): narrow barrel tip is at -Z, wider stock/grip at +Z
  const umpBox = new THREE.Box3().setFromObject(ch.socketGuns.smg);
  assert.ok(umpBox.min.z < -0.30, `UMP barrel must extend forward (-Z < -0.30), got min.z=${umpBox.min.z}`);
  assert.ok(umpBox.max.z > 0.12 && umpBox.max.z < 0.35, `UMP stock must extend behind grip (+Z), got max.z=${umpBox.max.z}`);

  // Slot 1: XM8 in hand -> UMP on back, Desert Eagle on right thigh
  ch.setGun('rifle');
  assert.deepEqual(ch.getHolsterState(false, false), { inHand: 'rifle', onBack: ['smg'], onThigh: ['pistol'] });
  assert.equal(ch.socketGuns.rifle.visible, true);
  assert.equal(ch.holsterGuns.rifle.visible, false);
  assert.equal(ch.holsterGuns.smg.visible, true);
  assert.equal(ch.holsterGuns.pistol.visible, true);

  // Slot 3: Desert Eagle in hand -> XM8 + UMP on back
  ch.setGun('pistol');
  assert.deepEqual(ch.getHolsterState(false, false), { inHand: 'pistol', onBack: ['rifle', 'smg'], onThigh: [] });
  assert.equal(ch.socketGuns.pistol.visible, true);
  assert.equal(ch.holsterGuns.pistol.visible, false);

  // Player default arsenal order includes rifle, smg, pistol, fist
  const { player } = makeMockGame();
  assert.deepEqual(player.weapons.map((w) => w.def.id), ['rifle', 'smg', 'pistol', 'fist']);
});

test('Stopping fire exits upper-body aiming animation and combatFaceT immediately', async () => {
  const fs = await import('node:fs');
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const buf = fs.readFileSync('public/assets/character.glb');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  const tpl = { scene: gltf.scene, animations: gltf.animations, rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x };

  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('xm8');
  ch.setGun('xm8');

  // Walk + Fire builds upper aiming weight
  for (let i = 0; i < 12; i++) {
    ch.update(1 / 60, {
      speed: 4.35, fwd: 1, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0.2, reloadT: -1, build: false, firing: true, ads: false,
    });
  }
  assert.ok(ch.aimUpperW > 0.7, `Expected aimUpperW > 0.7 while firing, got ${ch.aimUpperW}`);

  // Release fire & ADS -> exits aim pose immediately (~0.13s / 8 frames) and returns to RifleIdle when stationary
  for (let i = 0; i < 8; i++) {
    ch.update(1 / 60, {
      speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, firing: false, ads: false,
    });
  }
  assert.ok(ch.aimUpperW < 0.15, `Aiming pose lingered after stopping fire! aimUpperW=${ch.aimUpperW}`);
  assert.equal(ch.activeActionName, 'RifleIdle');

  // Player combatFaceT also clears quickly (< 0.12s) once trigger is released
  const { player, input } = makeMockGame();
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.mousePressed[0] = false;
  assert.ok(player.combatFaceT > 0);
  input.mouse[0] = false;
  for (let i = 0; i < 8; i++) player.update(1 / 60);
  assert.equal(player.combatFaceT, 0, 'Player combatFaceT must decay promptly after stopping fire');
});

test('Walk->Jump, Run->Jump, Crouch->Jump, Fist->Jump, and Gloo-held Jump all transition smoothly', () => {
  // Walk -> Jump
  {
    const { player, input } = makeMockGame();
    input.keys.add('KeyW');
    for (let i = 0; i < 15; i++) player.update(1 / 60);
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.body.grounded, false);
    assert.ok(player.body.vy > 7.7);
  }

  // Turbo Run -> Jump
  {
    const { player, input } = makeMockGame();
    input.pressed.add('KeyT');
    player.update(1 / 60);
    input.pressed.clear();
    input.keys.add('KeyW');
    for (let i = 0; i < 20; i++) player.update(1 / 60);
    assert.equal(player.sprinting, true);
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.body.grounded, false);
    assert.ok(player.body.vy > 7.7);
  }

  // Crouch -> Jump stands up cleanly and launches
  {
    const { player, input } = makeMockGame();
    input.keys.add('KeyC');
    for (let i = 0; i < 6; i++) player.update(1 / 60);
    assert.equal(player.crouching, true);
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.crouching, false, 'Crouch->Jump must clear crouching immediately');
    assert.equal(player.body.grounded, false);
    assert.ok(player.body.vy > 7.7);
  }

  // Unarmed Fist -> Jump
  {
    const { player, input } = makeMockGame();
    input.pressed.add('Digit4');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.weapon.def.melee, true);
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.body.grounded, false);
    assert.ok(player.body.vy > 7.7);
  }

  // Gloo-held -> Jump
  {
    const { player, input } = makeMockGame();
    input.pressed.add('KeyG');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, true);
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.glooSelected, true);
    assert.equal(player.body.grounded, false);
    assert.ok(player.body.vy > 7.7);
  }
});

test('Indoor windows trigger Window Vault while outdoor cover and solid walls do not, and Space smoothly vaults outside', () => {
  // 1. Procedural building with indoor floor, window sill (0.15..1.05), open window (1.05..2.35), lintel (2.35..3.3), roof (3.3..3.55)
  {
    const { game, player, input } = makeMockGame();
    // Floor
    game.world.addBox(-4, 0, -4, 4, 0.15, 4);
    // Roof
    game.world.addBox(-4, 3.3, -4, 4, 3.55, 4);
    // North wall (-Z at z=-4) with window centered at x=0 (width 2.0m): jambs x=[-4,-1] & [1,4], sill y=[0.15,1.05], lintel y=[2.35,3.3]
    game.world.addBox(-4, 0.15, -4.15, -1, 3.3, -3.85);
    game.world.addBox(1, 0.15, -4.15, 4, 3.3, -3.85);
    game.world.addBox(-1, 0.15, -4.15, 1, 1.05, -3.85);
    game.world.addBox(-1, 2.35, -4.15, 1, 3.3, -3.85);
    // Solid East wall (+X at x=4) with no window
    game.world.addBox(3.85, 0.15, -4, 4.15, 3.3, 4);
    // Outdoor waist-height crate at x=0, z=10 (no roof!)
    game.world.addBox(-1.2, 0, 8.6, 1.2, 0.95, 9.2);

    // Outdoor crate must NOT trigger vault
    player.body.x = 0; player.body.y = 0; player.body.z = 9.9; player.body.grounded = true;
    player.yaw = 0; // looking -Z toward crate
    player.update(1 / 60);
    assert.equal(player.vaultTarget, null, 'Outdoor crate without roof must NOT trigger window vault');

    // Solid indoor wall must NOT trigger vault
    player.body.x = 3.1; player.body.y = 0.15; player.body.z = 0; player.body.grounded = true;
    player.yaw = -Math.PI / 2; // looking +X toward solid wall
    player.update(1 / 60);
    assert.equal(player.vaultTarget, null, 'Solid full-height indoor wall must NOT trigger window vault');

    // Standing inside facing north window MUST trigger vaultTarget
    player.body.x = 0; player.body.y = 0.15; player.body.z = -3.1; player.body.grounded = true;
    player.yaw = 0; // looking -Z toward window
    player.update(1 / 60);
    assert.ok(player.vaultTarget && player.vaultTarget.valid, 'Indoor window must activate vaultTarget');
    assert.ok(Math.abs(player.vaultTarget.sillY - 1.05) < 0.05, `Expected sillY ~1.05, got ${player.vaultTarget.sillY}`);

    // Press Space -> initiates vault arc and lands outside on y=0 past z=-4.15
    input.pressed.add('Space');
    player.update(1 / 60);
    input.pressed.clear();
    assert.equal(player.vault.active, true, 'Space near indoor window must start window vault');

    let peakY = 0;
    for (let i = 0; i < 32; i++) {
      player.update(1 / 60);
      if (player.body.y > peakY) peakY = player.body.y;
    }
    assert.equal(player.vault.active, false, 'Window vault must finish within ~0.42s');
    assert.ok(peakY > 1.05, `Vault arc must rise over sill (~1.05m), peakY=${peakY}`);
    assert.ok(player.body.z < -4.2, `Player must exit cleanly outside window (z=${player.body.z})`);
    assert.ok(player.body.y < 0.05 && player.body.grounded, `Player must land safely outside (y=${player.body.y})`);
  }

  // 2. TriMeshCollider (.GLB-style mesh room) window detection
  {
    const room = new THREE.Group();
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const put = (x0, y0, z0, x1, y1, z1) => {
      const m = new THREE.Mesh(unit);
      m.scale.set(x1 - x0, y1 - y0, z1 - z0);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      room.add(m);
    };
    put(-4, 0, -4, 4, 0.15, 4);
    put(-4, 3.2, -4, 4, 3.45, 4);
    put(-4, 0.15, -4.15, -1, 3.2, -3.85);
    put(1, 0.15, -4.15, 4, 3.2, -3.85);
    put(-1, 0.15, -4.15, 1, 1.02, -3.85);
    put(-1, 2.30, -4.15, 1, 3.2, -3.85);

    const w = new World(new THREE.Scene());
    w.triMesh = TriMeshCollider.fromObject3D(room);
    const b = new Body(0, 0.15, -3.1);
    b.grounded = true;
    const probe = { valid: false, sillX: 0, sillY: 0, sillZ: 0, endX: 0, endY: 0, endZ: 0, apexY: 0, yaw: 0 };
    const hit = findWindowVaultTarget(w, b, 0, -1, probe);
    assert.ok(hit && hit.valid, 'TriMeshCollider indoor window must trigger findWindowVaultTarget');
    assert.ok(Math.abs(hit.sillY - 1.02) < 0.08, `Expected TriMesh sillY ~1.02, got ${hit.sillY}`);
    assert.ok(hit.endZ < -4.2 && hit.endY <= 0.05, `Expected outside TriMesh landing, got endZ=${hit.endZ}, endY=${hit.endY}`);
  }
});test('Desert Eagle fires semi-auto (1 shot per click), deals 250 headshot damage, and uses distinct pistol & jump poses', async () => {
  const fs = await import('node:fs');
  const { WEAPONS } = await import('../public/js/weapons.js');
  const { shootVolley } = await import('../public/js/combat.js');

  // 1. Deagle semi-auto trigger: holding mouse down fires only 1 round; release + click fires 2nd
  const { game, player, input } = makeMockGame();
  input.pressed.add('Digit3'); // Slot 3 = Desert Eagle
  player.update(1 / 60);
  input.pressed.clear();
  assert.equal(player.weapon.def.id, 'pistol');
  assert.equal(player.weapon.def.semiAuto, true);

  const startMag = player.weapon.mag;
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.mousePressed[0] = false;
  for (let i = 0; i < 20; i++) player.update(1 / 60);
  assert.equal(player.weapon.mag, startMag - 1, 'Holding fire on Desert Eagle must only fire 1 bullet');

  input.mouse[0] = false;
  for (let i = 0; i < 16; i++) player.update(1 / 60);
  input.mouse[0] = true;
  input.mousePressed[0] = true;
  player.update(1 / 60);
  input.mousePressed[0] = false;
  input.mouse[0] = false;
  assert.equal(player.weapon.mag, startMag - 2, 'Clicking again after releasing must fire the next bullet');

  // 2. Deagle headshot deals 250 damage (instant one-tap kill even with 200 HP + 50 Shield)
  let dealt = 0;
  let headHit = false;
  const target = {
    alive: true, team: 1, health: 200, shield: 50,
    body: { x: 0, y: 0, z: -12, h: 1.8 },
  };
  const dmgGame = {
    world: { raycast: () => null },
    actors: [player, target],
    fx: { tracer() {}, impact() {} },
    damageActor(v, amount, _att, head) {
      dealt = amount;
      headHit = head;
      const s = Math.min(v.shield, amount);
      v.shield -= s;
      v.health -= (amount - s);
      if (v.health <= 0) v.alive = false;
    },
  };
  shootVolley(dmgGame, player, { x: 0, y: 1.64, z: 0 }, { x: 0, y: 0, z: -1 }, WEAPONS.pistol, 0, { x: 0, y: 1.4, z: -0.4 }, 1);
  assert.equal(headHit, true);
  assert.equal(Math.round(dealt), 250, `Expected 250 headshot damage from Deagle, got ${dealt}`);
  assert.equal(target.alive, false, '250 headshot damage must one-tap eliminate 200 HP + 50 Shield enemy');

  // 3. Distinct Pistol Ready & Pistol Aim poses + Athletic Unarmed Jump & Gloo Jump poses
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const buf = fs.readFileSync('public/assets/character.glb');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  const tpl = { scene: gltf.scene, animations: gltf.animations, rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x };

  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('pistol');
  ch.setGun('pistol');

  for (let i = 0; i < 15; i++) {
    ch.update(1 / 60, {
      speed: 4.3, fwd: 1, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, firing: false, ads: false,
    });
  }
  assert.ok(ch.pistolReadyW > 0.7, `Pistol ready stance weight must activate, got ${ch.pistolReadyW}`);
  assert.equal(ch.activeActionName, 'Walk', 'Pistol walk must use agile Walk clip instead of RifleWalk');

  for (let i = 0; i < 15; i++) {
    ch.update(1 / 60, {
      speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0.5, reloadT: -1, build: false, firing: true, ads: false,
    });
  }
  assert.ok(ch.pistolAimW > 0.7, `Pistol aim stance weight must activate when firing, got ${ch.pistolAimW}`);
  assert.ok(ch.aimUpperW < 0.05, 'Pistol aim must use dedicated pistol stance rather than RifleAim');

  // Athletic Unarmed Jump
  ch.setGun('fist');
  for (let i = 0; i < 15; i++) {
    ch.update(1 / 60, {
      speed: 4.3, fwd: 1, strafe: 0, grounded: false, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, unarmed: true, punchT: 0,
    });
  }
  assert.ok(ch.jumpPoseW > 0.7, `Athletic unarmed jump pose must engage mid-air, got ${ch.jumpPoseW}`);

  // Gloo-held Jump
  for (let i = 0; i < 15; i++) {
    ch.update(1 / 60, {
      speed: 4.3, fwd: 1, strafe: 0, grounded: false, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, glooHeld: true, glooThrowT: 0, punchT: 0,
    });
  }
  assert.ok(ch.jumpPoseW > 0.7, `Gloo-held jump pose must engage mid-air, got ${ch.jumpPoseW}`);
});

test('Jump Free-Look lets camera rotate 180 behind mid-jump without turning character facing', () => {
  const { player, input } = makeMockGame();
  player.yaw = 0;
  player.targetYaw = 0;
  player.charYaw = 0;

  // Walk forward then Jump
  input.keys.add('KeyW');
  for (let i = 0; i < 10; i++) player.update(1 / 60);
  const takeoffCharYaw = player.charYaw;

  input.pressed.add('Space');
  player.update(1 / 60);
  input.pressed.clear();
  assert.equal(player.body.grounded, false);

  // Sweep mouse hard while airborne to look ~180 deg behind
  for (let i = 0; i < 12; i++) {
    input.dx = 65;
    player.update(1 / 60);
    input.dx = 0;
  }
  assert.ok(Math.abs(player.yaw) > 2.2, `Camera yaw must orbit freely during jump, got ${player.yaw}`);
  assert.ok(
    Math.abs(player.charYaw - takeoffCharYaw) < 0.05,
    `Character facing must stay locked during jump free-look (takeoff=${takeoffCharYaw}, current=${player.charYaw})`
  );
});

test('Gloo Wall enforces 4-wall limit per player (5th removes oldest) and rejects placement without ground support', async () => {
  const { GlooSystem } = await import('../public/js/gloowall.js');
  const { game, player, input } = makeMockGame();
  game.sfx.gloo = () => {};
  game.sfx.breakPiece = () => {};
  game.fx.burst = () => {};

  const prevDoc = globalThis.document;
  try {
    globalThis.document = {
      createElement: () => ({
        width: 256, height: 256,
        getContext: () => ({
          createLinearGradient: () => ({ addColorStop() {} }),
          fillStyle: '', strokeStyle: '', lineWidth: 1,
          fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
        }),
      }),
    };
    game.gloo = new GlooSystem(game);
    input.pressed.add('KeyG');
    player.update(1 / 60);
    input.pressed.clear();

    const deployedWalls = [];
    for (let i = 0; i < 5; i++) {
      player.yaw = i * 0.6;
      player.targetYaw = player.yaw;
      player.glooCd = 0;
      input.mouse[0] = true;
      input.mousePressed[0] = true;
      player.update(1 / 60);
      input.mousePressed[0] = false;
      input.mouse[0] = false;
      deployedWalls.push(game.gloo.walls[game.gloo.walls.length - 1]);
    }

    assert.equal(game.gloo.walls.length, 4, `Active Gloo Wall cap must remain 4, got ${game.gloo.walls.length}`);
    assert.equal(game.gloo.walls.includes(deployedWalls[0]), false, 'Placing 5th wall must remove the 1st oldest wall');
    assert.equal(game.gloo.walls.includes(deployedWalls[4]), true, '5th placed wall must remain active');

    // Reject placement when no solid surface/ground supports target spot
    game.world.hasSupportAt = () => false;
    player.glooCd = 0;
    const beforeCount = game.gloo.walls.length;
    input.mouse[0] = true;
    input.mousePressed[0] = true;
    player.update(1 / 60);
    input.mousePressed[0] = false;
    input.mouse[0] = false;
    assert.equal(game.gloo.walls.length, beforeCount, 'Gloo Wall must not deploy without solid ground/surface below');
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Fast weapon switch reaches to back/thigh holster, Deagle holds two-handed low-ready in idle and raises forward on fire, and all jumps polish legs', async () => {
  const fs = await import('node:fs');
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  const buf = fs.readFileSync('public/assets/character.glb');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
  const tpl = { scene: gltf.scene, animations: gltf.animations, rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x };

  // 1. Player.selectSlot triggers fast 0.20s switch reach & decays promptly
  const { player, input } = makeMockGame();
  input.pressed.add('Digit2');
  player.update(1 / 60);
  input.pressed.clear();
  assert.ok(player.switchT > 0.15, `Expected switchT > 0.15 on weapon switch, got ${player.switchT}`);
  assert.equal(player.switchFromKind, 'rifle');
  assert.equal(player.switchToKind, 'smg');
  for (let i = 0; i < 15; i++) player.update(1 / 60);
  assert.equal(player.switchT, 0, 'Fast switch reach must complete within ~0.20s');

  // 2. Character back-reach draws from holster mid-swing
  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('rifle');
  ch.addGun('pistol');
  ch.setGun('rifle');
  ch.update(1 / 60, {
    speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
    sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false,
    switchT: 0.14, switchDur: 0.20, switchFromKind: 'pistol',
  });
  assert.ok(ch.switchReachW > 0.75, `Expected back reach weight > 0.75 mid-switch, got ${ch.switchReachW}`);
  assert.equal(ch.switchSwapped, false, 'Before swap midpoint weapon remains holstered on back');
  assert.equal(ch.gun.visible, false);
  assert.equal(ch.holsterGuns.rifle.visible, true);

  ch.update(1 / 60, {
    speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
    sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false,
    switchT: 0.08, switchDur: 0.20, switchFromKind: 'pistol',
  });
  assert.equal(ch.switchSwapped, true, 'Past swap midpoint weapon moves into hand');
  assert.equal(ch.gun.visible, true);
  assert.equal(ch.holsterGuns.rifle.visible, false);

  // 3. Desert Eagle Two-Handed Low-Ready Idle vs Forward Fire Pose
  ch.setGun('pistol');
  for (let i = 0; i < 20; i++) {
    ch.update(1 / 60, {
      speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, firing: false, ads: false,
    });
  }
  const wp = (name) => ch.modelPivot.getObjectByName(name).getWorldPosition(new THREE.Vector3());
  const readyR = wp('WeaponSocket_R');
  const readyL = wp('WeaponSocket_L');
  assert.ok(ch.pistolReadyW > 0.75, `Pistol low-ready stance must activate, got ${ch.pistolReadyW}`);
  assert.ok(readyR.y < 1.15 && readyL.y < 1.18, `Idle pistol must hold both hands low (yR=${readyR.y}, yL=${readyL.y})`);
  assert.ok(readyR.distanceTo(readyL) < 0.12, `Idle pistol must grip with BOTH hands together (dist=${readyR.distanceTo(readyL)})`);

  for (let i = 0; i < 20; i++) {
    ch.update(1 / 60, {
      speed: 0, fwd: 0, strafe: 0, grounded: true, crouch: false, slide: false,
      sprint: false, pitch: 0, kick: 0.5, reloadT: -1, build: false, firing: true, ads: false,
    });
  }
  const fireR = wp('WeaponSocket_R');
  const fireL = wp('WeaponSocket_L');
  assert.ok(ch.pistolAimW > 0.75, `Pistol forward aim stance must activate on fire, got ${ch.pistolAimW}`);
  assert.ok(fireR.y > readyR.y + 0.25 && fireR.z < readyR.z - 0.10, `Firing pistol must raise forward (readyR=${readyR.toArray()}, fireR=${fireR.toArray()})`);
  assert.ok(fireR.distanceTo(fireL) < 0.12, 'Firing pistol keeps two-handed support grip');

  // 4. Unified athletic parkour jump legs activate for Rifle, Pistol, Fist, and Gloo jumps
  for (const cfg of [
    { kind: 'rifle', extra: { unarmed: false, glooHeld: false } },
    { kind: 'pistol', extra: { unarmed: false, glooHeld: false } },
    { kind: 'fist', extra: { unarmed: true, glooHeld: false } },
    { kind: 'rifle', extra: { unarmed: false, glooHeld: true } },
  ]) {
    ch.setGun(cfg.kind);
    ch.jumpPoseW = 0;
    for (let i = 0; i < 15; i++) {
      ch.update(1 / 60, {
        speed: 4.5, fwd: 1, strafe: 0, grounded: false, crouch: false, slide: false,
        sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false, ...cfg.extra,
      });
    }
    assert.ok(ch.jumpPoseW > 0.7, `Unified jump pose must engage for ${cfg.extra.glooHeld ? 'gloo' : cfg.kind}, got ${ch.jumpPoseW}`);
  }
});

test('FBX Jump Up & Jump Down animations convert cleanly onto character.glb and drive JumpUp (vy>0) -> JumpDown (vy<=0) across all weapon modes', async () => {
  const fs = await import('node:fs');
  const { FBXLoader } = await import('../public/vendor/loaders/FBXLoader.js');
  const { registerJumpClips } = await import('../public/js/character.js');

  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });

  const loadGlb = async (p) => {
    const b = fs.readFileSync(p);
    return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
  };
  const loadFbx = (p) => {
    const b = fs.readFileSync(p);
    return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  };

  const gltf = await loadGlb('public/assets/character.glb');
  const fbxUp = loadFbx('public/assets/Jump Up.fbx');
  const fbxDown = loadFbx('public/assets/Jump Down.fbx');

  const tpl = {
    scene: gltf.scene,
    animations: gltf.animations,
    rigScale: gltf.scene.getObjectByName('CharacterRig').scale.x,
  };
  const added = registerJumpClips(fbxUp, fbxDown, tpl);
  assert.equal(added.length, 2, 'Expected JumpUp and JumpDown clips to be registered');
  for (const clip of added) {
    assert.ok(clip.tracks.every((t) => !t.name.endsWith('.position')), `${clip.name} must strip root-motion position tracks`);
    assert.ok(clip.duration > 0.25 && clip.duration < 0.65, `Expected trimmed crisp duration for ${clip.name}, got ${clip.duration}`);
  }

  const ch = new Character();
  ch._attachGlbTemplate(tpl);
  ch.addGun('rifle');
  ch.addGun('pistol');
  assert.ok(ch.actions.JumpUp && ch.actions.JumpDown, 'Character AnimationMixer must expose JumpUp and JumpDown actions');

  const modes = [
    { label: 'rifle', kind: 'rifle', extra: { unarmed: false, glooHeld: false } },
    { label: 'pistol', kind: 'pistol', extra: { unarmed: false, glooHeld: false } },
    { label: 'fist', kind: 'fist', extra: { unarmed: true, glooHeld: false } },
    { label: 'gloo', kind: 'rifle', extra: { unarmed: false, glooHeld: true } },
  ];

  for (let mIdx = 0; mIdx < modes.length; mIdx++) {
    const m = modes[mIdx];
    ch.setGun(m.kind);

    // Rising phase (vy > 0.45) -> JumpUp
    for (let i = 0; i < 6; i++) {
      ch.update(1 / 60, {
        speed: 5.5, fwd: 1, strafe: 0, grounded: false, vy: 6.2,
        crouch: false, slide: false, sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false,
        jumpSeq: mIdx + 1, ...m.extra,
      });
    }
    assert.equal(ch.activeActionName, 'JumpUp', `${m.label} rising must play JumpUp`);

    // Descending phase (vy <= 0.45) -> JumpDown
    for (let i = 0; i < 8; i++) {
      ch.update(1 / 60, {
        speed: 5.5, fwd: 1, strafe: 0, grounded: false, vy: -4.5,
        crouch: false, slide: false, sprint: false, pitch: 0, kick: 0, reloadT: -1, build: false,
        jumpSeq: mIdx + 1, ...m.extra,
      });
    }
    assert.equal(ch.activeActionName, 'JumpDown', `${m.label} descending must play JumpDown`);

    // Verify head remains cleanly above feet (non-inverted Mixamo retargeting)
    const headY = ch.headBone.getWorldPosition(new THREE.Vector3()).y;
    const footY = ch.modelPivot.getObjectByName('mixamorigLeftFoot').getWorldPosition(new THREE.Vector3()).y;
    assert.ok(headY > footY + 0.65, `${m.label} JumpDown must keep head cleanly upright above feet (headY=${headY}, footY=${footY})`);

    // Pistol mid-jump keeps two-handed grip intact
    if (m.kind === 'pistol') {
      const rPos = ch.socketR.getWorldPosition(new THREE.Vector3());
      const lPos = ch.socketL.getWorldPosition(new THREE.Vector3());
      assert.ok(rPos.distanceTo(lPos) < 0.14, `Pistol jump must preserve two-handed grip (dist=${rPos.distanceTo(lPos)})`);
    }
  }
});
