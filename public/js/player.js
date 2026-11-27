// Player: Free Fire movement, HP 200 / EP 200 conversion, Right-Click Toggle Zoom,
// Sticky Body Aim Lock + Close/Long-Range Drag Headshot, and flush Gloo Wall cover.
import * as THREE from 'three';
import { Body, moveBody, canFit, findWindowVaultTarget } from './physics.js';
import { Character } from './character.js';
import { WEAPONS, ORDER } from './weapons.js';
import { clamp, damp, wrapAngle, lerp, DIRS } from './util.js';
import { shootVolley, rayActor } from './combat.js';
import { COST } from './build.js';
import {
  AIM_LOCK_FOV_HIP,
  AIM_LOCK_FOV_ADS,
  AIM_LOCK_FOV_SCOPE,
  AIM_LOCK_FOV_DEAGLE,
  AIM_RED_DOT_CONE,
  aimAngleScore,
  computeAimAngles,
  computeLockPoint,
  findAimTarget,
  stepDragCharge,
} from './aim.js';

const WALK = 5.25, RUN = 8.45, CROUCH = 3.55, ADS = 3.70;
const GRAV_UP = 24.5, GRAV_APEX = 20.5, GRAV_DOWN = 29.8, JUMP = 8.75;
const STAND_H = 1.8, CROUCH_H = 1.15;

const _dir = new THREE.Vector3(), _right = new THREE.Vector3(), _pivot = new THREE.Vector3();
const _shoulder = new THREE.Vector3(), _muzzle = new THREE.Vector3(), _camUp = new THREE.Vector3();
const _lockDir = new THREE.Vector3();
const _lockPt = { x: 0, y: 0, z: 0, isHead: false };
const _vaultProbe = { valid: false, sillX: 0, sillY: 0, sillZ: 0, endX: 0, endY: 0, endZ: 0, apexY: 0, yaw: 0 };

export class Player {
  constructor(game, spawn, skin = { body: 0xe9e4ee, accent: 0x2de2c8, visor: 0xa8fff2 }) {
    this.game = game;
    this.isPlayer = true;
    this.team = 0;
    this.name = 'YOU';
    this.body = new Body(spawn.x, spawn.y || 0, spawn.z);
    this.yaw = spawn.yaw !== undefined ? spawn.yaw : Math.atan2(spawn.x, spawn.z);
    this.targetYaw = this.yaw;
    this._lastYaw = this.yaw;
    this.charYaw = this.yaw;
    this.pitch = 0;
    this.targetPitch = 0;
    this._lastPitch = 0;
    this.recoil = 0;

    // Free Fire Vitals: HP 200 / EP 200 + Vest Armor
    this.maxHealth = 200;
    this.health = 200;
    this.maxEp = 200;
    this.ep = 200;
    this.maxShield = 100;
    this.shield = game.mode === 'csrank' ? 0 : 50;

    this.alive = true;
    this.kills = 0;
    this.mats = 150;
    this.glooCount = game.mode === 'csrank' ? 1 : Infinity;
    this.glooCd = 0;
    this.glooSelected = false;
    this.glooThrowT = 0;
    this._blockFireUntilRelease = false;
    this.csCash = 800;

    const loadOrder = game.mode === 'csrank' ? ['pistol', 'fist'] : ORDER;
    this.weapons = loadOrder.map((id) => ({ def: WEAPONS[id], mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve }));
    this.slot = 0;
    this.cooldown = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.bloom = 0;
    this.kick = 0;
    this.ads = false;
    this.prevAds = false;
    this.scopeToggled = false;
    this.turboMode = false;
    this.sprintLocked = false;
    this.spread = 1;
    this.isFiring = false;

    this.aimTarget = null;
    this.aimOnBody = false;
    this.aimHeadLock = false;
    this.dragCharge = 0;
    this.scopeLockBroken = false;
    this.scopeMoveAccum = 0;
    this._scopeLockGrace = 0;
    this._adsJustOpened = false;
    this._lastScopeTarget = null;

    this.buildType = null;
    this.buildCd = 0;

    this.crouching = false;
    this.sliding = false;
    this.sprinting = false;
    this.slideT = 0;
    this.slideCd = 0;
    this.slideBuf = 0;
    this.jumpBuf = 0;
    this.coyote = 0;
    this.airT = 0;
    this.noSprint = 0;
    this.punchT = 0;
    this.punchSeq = 0;
    this.jumpSeq = 0;
    this.combatFaceT = 0;
    this.switchT = 0;
    this.switchDur = 0.17;
    this.switchFromKind = null;
    this.switchToKind = null;
    this.vaultTarget = null;
    this.vault = {
      active: false,
      t: 0,
      dur: 0.42,
      startX: 0, startY: 0, startZ: 0,
      apexY: 0,
      endX: 0, endY: 0, endZ: 0,
      yaw: 0,
    };

    this.char = new Character(skin);
    for (const w of this.weapons) this.char.addGun(w.def.model || w.def.kind);
    this.char.setGun(this.weapons[0].def.model || this.weapons[0].def.kind);
    game.scene.add(this.char.root);

    this.eyeH = 1.62;
    this.camX = spawn.x;
    this.camY = (spawn.y || 0) + 1.62;
    this.camZ = spawn.z;
    this.camDip = 0;
    this.camDist = 3.5;
    this.camDir = new THREE.Vector3(0, 0, -1);
    this.aimOrigin = new THREE.Vector3();
    this.eyeOrigin = new THREE.Vector3();
    this.deadT = 0;
    this._losCheck = (ox, oy, oz, tx, ty, tz, dist) => {
      const dx = (tx - ox) / dist, dy = (ty - oy) / dist, dz = (tz - oz) / dist;
      return !this.game.world.raycast(ox, oy, oz, dx, dy, dz, dist - 0.35);
    };
  }

  get weapon() { return this.weapons[this.slot]; }

  update(dt) {
    if (!this.alive) { this.updateDeadCamera(dt); return; }
    const g = this.game, inp = g.input, b = this.body, world = g.world;
    const cfg = window.__ffSettings || { sens: 1, scopeSens: 1, aimLock: true };

    // Free Fire EP -> HP passive conversion when HP < 200
    if (this.health < this.maxHealth && this.ep > 0) {
      const heal = Math.min(this.maxHealth - this.health, this.ep, 4.0 * dt);
      this.health += heal;
      this.ep -= heal;
    }

    // Sync external yaw/pitch overrides (tests, spawns) before smooth camera look damping
    if (Math.abs(this.yaw - this._lastYaw) > 1e-6) this.targetYaw = this.yaw;
    if (Math.abs(this.pitch - this._lastPitch) > 1e-6) this.targetPitch = this.pitch;

    // Zero-latency 1:1 Free Fire native camera turn; zero stickiness during free look, locks firmly only when firing/ADS
    const curDef = this.weapon.def;
    const rawFireHeld = inp.mouse[0] || inp.virtualFire;
    const rawFirePressed = inp.mousePressed[0] || inp.virtualFirePressed;
    const firingInputNow = curDef.semiAuto ? (rawFirePressed || this.kick > 0.14) : rawFireHeld;
    const aimSticking = firingInputNow && !this.buildType && !this.glooSelected && !!this.aimTarget;
    const baseSens = 0.0040 * (cfg.sens || 1);
    const adsSens = this.ads ? 0.68 * (cfg.scopeSens || 1) : 1;
    const hStick = aimSticking ? 0.14 : 1;
    const vStick = aimSticking ? 1.0 : 1;
    const moveMag = Math.hypot(inp.dx, inp.dy);
    this._frameLookMove = moveMag;
    this.targetYaw -= inp.dx * baseSens * adsSens * hStick;
    this.targetPitch = clamp(this.targetPitch - inp.dy * baseSens * adsSens * vStick, -1.35, 1.35);
    this.yaw = this.targetYaw;
    this.pitch = this.targetPitch;
    this.recoil = damp(this.recoil, 0, 18, dt);

    this.cooldown -= dt; this.buildCd -= dt; this.slideCd -= dt; this.noSprint -= dt; this.glooCd -= dt;
    this.jumpBuf -= dt; this.slideBuf -= dt; this.coyote -= dt;
    if (this.punchT > 0) this.punchT = Math.max(0, this.punchT - dt);
    if (this.glooThrowT > 0) this.glooThrowT = Math.max(0, this.glooThrowT - dt);
    if (this.switchT > 0) this.switchT = Math.max(0, this.switchT - dt);
    this.kick = Math.max(0, this.kick - dt * 11);

    // Weapon slots / Fist (4) / Gloo Wall / Build
    if (inp.hit('Digit1')) this.selectSlot(0);
    if (inp.hit('Digit2')) this.selectSlot(1);
    if (inp.hit('Digit3')) this.selectSlot(2);
    if (inp.hit('Digit4')) this.selectSlot(3);
    if (inp.wheel) this.selectSlot((this.slot + (inp.wheel > 0 ? 1 : ORDER.length - 1)) % ORDER.length);
    if (inp.hit('KeyG') || inp.virtualGlooPressed) {
      this.toggleGlooSelect();
    }
    if (g.build) {
      if (inp.hit('KeyQ')) { this.buildType = 'wall'; this.glooSelected = false; this.scopeToggled = false; }
      if (inp.hit('KeyF')) { this.buildType = 'ramp'; this.glooSelected = false; this.scopeToggled = false; }
      if (inp.hit('KeyZ')) { this.buildType = 'floor'; this.glooSelected = false; this.scopeToggled = false; }
      if (this.buildType && inp.mousePressed[2]) this.buildType = null;
    }

    if (inp.hit('KeyT')) {
      this.turboMode = !this.turboMode;
      if (this.turboMode) {
        this.scopeToggled = false;
        g.hud.toast('TURBO ON — W Runs Fast');
      } else {
        this.sprintLocked = false;
        g.hud.toast('TURBO OFF');
      }
    }

    if (inp.virtualSprintToggled) {
      this.sprintLocked = !this.sprintLocked;
      if (this.sprintLocked) {
        this.turboMode = true;
        this.scopeToggled = false;
      } else {
        this.turboMode = false;
      }
    }

    // Right-click OR HUD Scope button: single click toggles zoom ON/OFF (no holding required!)
    if ((inp.mousePressed[2] && !this.buildType) || inp.virtualScopeToggled) {
      if (!this.weapon.def.hasScope) {
        this.scopeToggled = false;
        g.hud.toast('No scope on this weapon');
      } else {
        this.scopeToggled = !this.scopeToggled;
        if (this.scopeToggled) {
          this.buildType = null;
          this.glooSelected = false;
          this.sprintLocked = false;
        }
      }
    }

    // Firing cancels Turbo Run so player stops cleanly to shoot (or walks with WASD while firing)
    const firingInput = curDef.semiAuto ? (rawFirePressed || this.kick > 0.14) : rawFireHeld;
    if (firingInput && !this.glooSelected && !this.buildType) {
      this.turboMode = false;
      this.sprintLocked = false;
    }

    // Movement input
    let ix = clamp(((inp.down('KeyD') ? 1 : 0) - (inp.down('KeyA') ? 1 : 0)) + inp.joyX, -1, 1);
    let iz = clamp(((inp.down('KeyW') ? 1 : 0) - (inp.down('KeyS') ? 1 : 0)) + inp.joyY, -1, 1);
    if (this.sprintLocked && Math.abs(iz) < 0.05 && Math.abs(ix) < 0.05) iz = 1;
    const il = Math.hypot(ix, iz);
    if (il > 1) { ix /= il; iz /= il; }
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const wx = fx * iz + rx * ix, wz = fz * iz + rz * ix;
    const crouchHeld = inp.down('KeyC') || inp.down('ControlLeft') || inp.virtualCrouchHeld;
    const crouchHit = inp.hit('KeyC') || inp.hit('ControlLeft') || inp.virtualCrouchPressed;

    this.prevAds = this.ads;
    const rawAds = this.weapon.def.hasScope && this.scopeToggled && !this.buildType && !this.glooSelected && !this.sliding;
    this.ads = rawAds;
    inp.scopeActive = this.ads;
    this._adsJustOpened = this.ads && !this.prevAds;
    if (this._adsJustOpened) {
      this.scopeLockBroken = false;
      this.scopeMoveAccum = 0;
      this._scopeLockGrace = 0.16;
      this._lastScopeTarget = null;
    } else if (!this.ads) {
      this.scopeLockBroken = false;
      this.scopeMoveAccum = 0;
      this._scopeLockGrace = 0;
      this._lastScopeTarget = null;
    } else if (!firingInputNow) {
      if (this._scopeLockGrace > 0) this._scopeLockGrace = Math.max(0, this._scopeLockGrace - dt);
      if (this._frameLookMove > 0 && this.aimTarget && (this._scopeLockGrace <= 0 || this._frameLookMove >= 10)) {
        this.scopeMoveAccum += this._frameLookMove;
        if (this._frameLookMove >= 8 || this.scopeMoveAccum >= 14) {
          this.scopeLockBroken = true;
          this.scopeMoveAccum = 0;
        }
      }
    }

    // Turbo (T), Shift, or Sprint-Lock makes movement run fast when not firing; walking with WASD works while firing
    const wantSprint = (inp.down('ShiftLeft') || this.turboMode || this.sprintLocked) && il > 0.05 && !this.ads && !firingInput && this.noSprint <= 0;
    let speedH = Math.hypot(b.vx, b.vz);

    if (inp.hit('Space') || inp.virtualJumpPressed) this.jumpBuf = 0.14;
    if (crouchHit) this.slideBuf = 0.2;
    if (b.grounded) { this.coyote = 0.12; this.airT = 0; } else this.airT += dt;

    if (this.vault.active) {
      const v = this.vault;
      v.t += dt / v.dur;
      const u = clamp(v.t, 0, 1);
      const s = u * u * (3 - 2 * u);
      const ctrlY = 2 * v.apexY - 0.5 * (v.startY + v.endY);
      b.x = lerp(v.startX, v.endX, s);
      b.z = lerp(v.startZ, v.endZ, s);
      b.y = (1 - u) * (1 - u) * v.startY + 2 * (1 - u) * u * ctrlY + u * u * v.endY;
      b.vx = 0; b.vy = 0; b.vz = 0;
      b.grounded = false;
      b.h = STAND_H;
      this.crouching = false;
      this.sliding = false;
      this.ads = false;
      this.scopeToggled = false;
      this.vaultTarget = null;
      this.charYaw += wrapAngle(v.yaw - this.charYaw) * (1 - Math.exp(-26 * dt));

      if (u >= 1) {
        v.active = false;
        b.x = v.endX; b.y = v.endY; b.z = v.endZ;
        b.grounded = true;
        b.vy = 0;
        b.vx = -Math.sin(v.yaw) * 2.2;
        b.vz = -Math.cos(v.yaw) * 2.2;
        this.camDip = 0.07;
        g.sfx.land();
      }

      this._syncAimOrigin(dt);
      this.updateActions(dt, 5.2, cfg);
      this.updateCamera(dt);
      this._lastYaw = this.yaw;
      this._lastPitch = this.pitch;

      const ch = this.char, w = this.weapon;
      ch.root.position.set(b.x, b.y, b.z);
      ch.root.rotation.y = this.charYaw;
      ch.root.visible = !this.ads && this.camDist > 0.75;
      const isFist = !!w.def.melee && !this.buildType && !this.glooSelected;
      ch.update(dt, {
        speed: 5.2, fwd: 1, strafe: 0, grounded: false, vy: b.vy,
        crouch: false, slide: false, sprint: false,
        pitch: this.pitch + this.recoil, kick: this.kick, ads: false, firing: false,
        unarmed: isFist, punchT: 0, punchSeq: this.punchSeq,
        jumpSeq: this.jumpSeq, combatFace: false,
        reloadT: this.reloading && w.def.reload > 0 ? this.reloadT / w.def.reload : -1,
        build: false,
        glooHeld: this.glooSelected,
        glooThrowT: this.glooThrowT,
        switchT: this.switchT,
        switchDur: this.switchDur,
        switchFromKind: this.switchFromKind,
        vaultT: v.active ? v.t : 0,
      });
      return;
    }

    // Slide (triggers cleanly when sprinting + crouch)
    if (!this.sliding && this.slideBuf > 0 && b.grounded && this.slideCd <= 0 && speedH > 4.6 && !b.touchingGloo) {
      this.sliding = true;
      this.slideT = 0;
      this.slideBuf = 0;
      this.scopeToggled = false;
      this.ads = false;
      const s = Math.min(speedH + 3.0, 10.6) / speedH;
      b.vx *= s; b.vz *= s;
      g.sfx.slide();
    }
    if (this.sliding) {
      this.slideT += dt;
      let sp = Math.hypot(b.vx, b.vz) || 0.001;
      let dx = b.vx / sp, dz = b.vz / sp;
      if (il > 0.05) {
        dx += wx * 2.6 * dt; dz += wz * 2.6 * dt;
        const n = Math.hypot(dx, dz); dx /= n; dz /= n;
      }
      let acc = b.touchingGloo ? -14.0 : -6.4;
      if (b.ramp) {
        const u = DIRS[b.ramp.dir];
        const run = b.ramp.dir % 2 === 0 ? b.ramp.x1 - b.ramp.x0 : b.ramp.z1 - b.ramp.z0;
        acc -= (dx * u.x + dz * u.z) * (b.ramp.rise / run) * 15;
      }
      sp = clamp(sp + acc * dt, 0, 10.8);
      b.vx = dx * sp; b.vz = dz * sp;
      if (sp < 3.1 || (!crouchHeld && this.slideT > 0.22) || this.airT > 0.15 || b.hitWall) this.endSlide();
    }

    // Crouch / Walk / High-Speed Free Fire Sprint (snappy ground grip + 1:1 stride lock)
    if (!this.sliding) {
      this.crouching = crouchHeld;
      if (!this.crouching && b.h < STAND_H && !canFit(b, world, STAND_H)) this.crouching = true;
      this.sprinting = wantSprint && !this.crouching && il > 0.05;
      const glooSlow = b.touchingGloo ? 0.92 : 1;
      const fistBoost = this.weapon.def.melee && !this.buildType && !this.glooSelected ? 1.09 : 1.0;
      const target = (this.crouching ? CROUCH : this.ads ? ADS : this.sprinting ? RUN : WALK) * glooSlow * fistBoost;
      if (b.grounded) {
        const tx = wx * target, tz = wz * target;
        const ex = tx - b.vx, ez = tz - b.vz, e = Math.hypot(ex, ez), a = (il > 0.05 ? 108 : 84) * dt;
        if (e <= a) { b.vx = tx; b.vz = tz; } else { b.vx += (ex / e) * a; b.vz += (ez / e) * a; }
      } else if (il > 0.05) {
        const cap = Math.max(speedH, target);
        b.vx += wx * 58 * dt; b.vz += wz * 58 * dt;
        const n = Math.hypot(b.vx, b.vz);
        if (n > cap) { b.vx *= cap / n; b.vz *= cap / n; }
      }
    } else this.sprinting = false;

    // Detect indoor window ahead so Jump button morphs into Window Vault
    this.vaultTarget = null;
    if (!this.sliding && (b.grounded || this.coyote > 0)) {
      let vt = findWindowVaultTarget(world, b, fx, fz, _vaultProbe);
      if (!vt && il > 0.05) {
        vt = findWindowVaultTarget(world, b, wx, wz, _vaultProbe);
      }
      if (vt) this.vaultTarget = vt;
    }

    // Instant Jump or Window Vault (zero animation delay)
    let justJumped = false;
    if (this.jumpBuf > 0 && this.vaultTarget && !this.sliding) {
      const vt = this.vaultTarget;
      const v = this.vault;
      v.active = true;
      v.t = 0;
      v.startX = b.x; v.startY = b.y; v.startZ = b.z;
      v.apexY = vt.apexY;
      v.endX = vt.endX; v.endY = vt.endY; v.endZ = vt.endZ;
      v.yaw = vt.yaw;
      this.crouching = false;
      this.ads = false;
      this.scopeToggled = false;
      this.jumpBuf = 0; this.coyote = 0;
      this.jumpSeq++;
      this.vaultTarget = null;
      g.sfx.jump();
    } else if (this.jumpBuf > 0 && this.coyote > 0 && canFit(b, world, STAND_H)) {
      if (this.sliding) this.endSlide();
      this.crouching = false;
      b.vy = JUMP;
      b.grounded = false;
      this.jumpBuf = 0; this.coyote = 0;
      this.jumpSeq++;
      justJumped = true;
      g.sfx.jump();
    }

    b.h = this.crouching || this.sliding ? CROUCH_H : STAND_H;
    const curGrav = Math.abs(b.vy) < 1.85 ? GRAV_APEX : (b.vy > 0 ? GRAV_UP : GRAV_DOWN);
    b.vy = Math.max(-45, b.vy - curGrav * dt);
    const wasGrounded = b.grounded, vyIn = b.vy;
    moveBody(b, world, dt);
    if (!wasGrounded && b.grounded && vyIn < -5.8) {
      this.camDip = clamp(-vyIn * 0.0085, 0, 0.11);
      if (vyIn < -9.0) g.sfx.land();
    }
    speedH = Math.hypot(b.vx, b.vz);

    // Free Fire style decoupled character facing:
    // - Mouse orbits camera freely without spinning idle/exploring/airborne character
    // - Moving A/D/S/W on ground turns character smoothly toward movement direction
    // - Jump Free-Look: moving mouse mid-air lets camera look behind without rotating character facing
    // - Firing / ADS stops exiting immediately once trigger is released (~0.09s decay)
    const inCombat = firingInput || this.ads || this.punchT > 0 || !!this.buildType || this.glooThrowT > 0;
    if (inCombat) this.combatFaceT = this.punchT > 0 ? 0.24 : 0.09;
    else this.combatFaceT = Math.max(0, this.combatFaceT - dt);

    if (this.combatFaceT > 0) {
      const rate = (firingInput || this.ads || this.punchT > 0) ? 28 : 18;
      this.charYaw += wrapAngle(this.yaw - this.charYaw) * (1 - Math.exp(-rate * dt));
    } else if (b.grounded && il > 0.05) {
      const moveYaw = Math.atan2(-wx, -wz);
      this.charYaw += wrapAngle(moveYaw - this.charYaw) * (1 - Math.exp(-18 * dt));
    }

    this._syncAimOrigin(dt);
    this.updateActions(dt, speedH, cfg);
    this.updateCamera(dt);
    this._lastYaw = this.yaw;
    this._lastPitch = this.pitch;

    // Character animation
    const ch = this.char, w = this.weapon;
    ch.root.position.set(b.x, b.y, b.z);
    ch.root.rotation.y = this.charYaw;
    ch.root.visible = !this.ads && this.camDist > 0.75;
    const cfx = -Math.sin(this.charYaw), cfz = -Math.cos(this.charYaw);
    const crx = Math.cos(this.charYaw), crz = -Math.sin(this.charYaw);
    const mvF = speedH > 0.1 ? (b.vx * cfx + b.vz * cfz) / speedH : 0;
    const mvS = speedH > 0.1 ? (b.vx * crx + b.vz * crz) / speedH : 0;
    const isFist = !!w.def.melee && !this.buildType && !this.glooSelected;
    const animGrounded = !justJumped && (b.grounded || (b.vy <= 0.2 && this.airT < 0.04));
    ch.update(dt, {
      speed: speedH, fwd: mvF, strafe: mvS, grounded: animGrounded, vy: b.vy,
      crouch: this.crouching, slide: this.sliding, sprint: this.sprinting,
      pitch: this.pitch + this.recoil, kick: this.kick, ads: this.ads, firing: this.isFiring,
      unarmed: isFist, punchT: this.punchT, punchSeq: this.punchSeq,
      jumpSeq: this.jumpSeq, combatFace: this.combatFaceT > 0,
      reloadT: this.reloading && w.def.reload > 0 ? this.reloadT / w.def.reload : -1,
      build: !!this.buildType,
      glooHeld: this.glooSelected,
      glooThrowT: this.glooThrowT,
      switchT: this.switchT,
      switchDur: this.switchDur,
      switchFromKind: this.switchFromKind,
      vaultT: this.vault.active ? this.vault.t : 0,
    });
    if (ch.stepped) g.sfx.step(this.crouching ? 0.4 : 1);
  }

  endSlide() {
    this.sliding = false;
    this.slideCd = 0.25;
  }

  _syncAimOrigin(dt = 0) {
    const g = this.game, b = this.body, world = g.world;
    if (dt > 0) {
      this.camDip = damp(this.camDip, 0, 11, dt);
      this.eyeH = damp(this.eyeH, (this.sliding ? 0.95 : this.crouching ? 1.15 : 1.62) - this.camDip, 18, dt);
    }
    const targetCamY = b.y + this.eyeH;
    this.camX = b.x;
    this.camZ = b.z;
    if (dt > 0) {
      if (Math.abs(targetCamY - this.camY) > 2.2) this.camY = targetCamY;
      else this.camY = damp(this.camY, targetCamY, 36, dt);
    }

    const vp = clamp(this.pitch + this.recoil, -1.45, 1.45), cy = Math.cos(vp);
    _dir.set(-Math.sin(this.yaw) * cy, Math.sin(vp), -Math.cos(this.yaw) * cy);
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.camDir.copy(_dir);

    if (this.ads && this.weapon.def.hasScope) {
      _shoulder.set(b.x, targetCamY, b.z);
      this.aimOrigin.copy(_shoulder);
      this.eyeOrigin.copy(_shoulder);
      return;
    }

    _pivot.set(this.camX, this.camY, this.camZ);
    const ceilHit = world.raycast(_pivot.x, _pivot.y, _pivot.z, 0, 1, 0, 1.35);
    const ceilRoom = ceilHit ? Math.max(0, ceilHit.t - 0.30) : 1.05;
    const liftY = Math.min(0.20, Math.max(0.02, ceilRoom * 0.32));
    const side = ceilHit ? 0.52 : 0.62;
    let s = side;
    const hsR = world.raycast(_pivot.x, _pivot.y, _pivot.z, _right.x, 0, _right.z, side + 0.30);
    if (hsR) s = Math.max(0, hsR.t - 0.30);
    const hsUp = world.raycast(_pivot.x, _pivot.y + liftY, _pivot.z, _right.x, 0, _right.z, s + 0.28);
    if (hsUp) s = Math.min(s, Math.max(0, hsUp.t - 0.28));

    _shoulder.copy(_pivot).addScaledVector(_right, s);
    _shoulder.y += liftY;
    this.aimOrigin.copy(_shoulder);
    this.eyeOrigin.copy(_shoulder);
    this._cachedCeilHit = !!ceilHit;
  }

  updateCamera(dt) {
    const g = this.game, cam = g.camera, world = g.world;
    this._syncAimOrigin(0);

    const vp = clamp(this.pitch + this.recoil, -1.45, 1.45);
    _camUp.crossVectors(_right, _dir).normalize();

    if (this.ads && this.weapon.def.hasScope) {
      this.camDist = 0.2;
      cam.position.copy(_shoulder);
      cam.rotation.set(vp, this.yaw, 0, 'YXZ');
      const scopeFov = this.weapon.def.scopeFov || 34;
      if (Math.abs(cam.fov - scopeFov) > 0.05) {
        cam.fov = damp(cam.fov, scopeFov, 36, dt);
        cam.updateProjectionMatrix();
      }
      return;
    }

    const baseWant = this.buildType || this.glooSelected ? 3.45 : this.sliding ? 3.25 : 2.95;
    const want = this._cachedCeilHit ? Math.min(baseWant, 2.45) : baseWant;

    // 5-ray spherical collar pullback so camera finds clean room pockets & never clips corners/ceilings
    let maxD = want;
    const probeBack = (ox, oy, oz) => {
      const h = world.raycast(ox, oy, oz, -_dir.x, -_dir.y, -_dir.z, want + 0.32);
      if (h) {
        const d = Math.max(0.42, h.t - 0.26);
        if (d < maxD) maxD = d;
      }
    };
    probeBack(_shoulder.x, _shoulder.y, _shoulder.z);
    const padS = 0.21, padU = 0.16;
    probeBack(_shoulder.x + _right.x * padS, _shoulder.y, _shoulder.z + _right.z * padS);
    probeBack(_shoulder.x - _right.x * padS, _shoulder.y, _shoulder.z - _right.z * padS);
    probeBack(_shoulder.x + _camUp.x * padU, _shoulder.y + _camUp.y * padU, _shoulder.z + _camUp.z * padU);
    probeBack(_shoulder.x - _camUp.x * padU, _shoulder.y - _camUp.y * padU, _shoulder.z - _camUp.z * padU);

    this.camDist = maxD < this.camDist ? damp(this.camDist, maxD, 38, dt) : damp(this.camDist, maxD, 18, dt);
    cam.position.copy(_shoulder).addScaledVector(_dir, -this.camDist);
    cam.rotation.set(vp, this.yaw, 0, 'YXZ');

    const fov = this.sliding ? 84 : this.sprinting ? 80 : 75;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = damp(cam.fov, fov, 16, dt); cam.updateProjectionMatrix(); }
  }

  _syncCamOrientation() {
    const vp = clamp(this.pitch + this.recoil, -1.45, 1.45), cy = Math.cos(vp);
    this.camDir.set(-Math.sin(this.yaw) * cy, Math.sin(vp), -Math.cos(this.yaw) * cy);
    this.game.camera.rotation.set(vp, this.yaw, 0, 'YXZ');
  }

  updateDeadCamera(dt) {
    this.deadT += dt;
    const cam = this.game.camera, b = this.body, a = this.yaw + this.deadT * 0.25;
    cam.position.set(b.x + Math.sin(a) * 7, b.y + 4.5, b.z + Math.cos(a) * 7);
    cam.lookAt(b.x, b.y + 1, b.z);
  }

  selectSlot(i) {
    if (i < 0 || i >= this.weapons.length) return;
    const prevKind = this.glooSelected
      ? 'gloo'
      : this.buildType
        ? 'build'
        : (this.slot >= 0 && this.weapons[this.slot] ? (this.weapons[this.slot].def.model || this.weapons[this.slot].def.kind) : null);
    const wasUtility = this.glooSelected || !!this.buildType;
    this.glooSelected = false;
    this.glooThrowT = 0;
    if (i === this.slot && !this.buildType) {
      if (wasUtility) {
        this.cooldown = Math.min(this.cooldown, 0.03);
        const nextKind = this.weapon.def.model || this.weapon.def.kind;
        if (nextKind !== 'fist') {
          this.switchFromKind = prevKind;
          this.switchToKind = nextKind;
          this.switchDur = 0.17;
          this.switchT = 0.17;
        }
      }
      return;
    }
    this.buildType = null;
    if (!this.weapons[i].def.hasScope) this.scopeToggled = false;
    if (i !== this.slot) {
      const nextKind = this.weapons[i].def.model || this.weapons[i].def.kind;
      const hadPrev = this.slot >= 0;
      this.slot = i;
      this.reloading = false;
      this.bloom = 0;
      this.cooldown = Math.max(this.cooldown, 0.015);
      this.char.setGun(nextKind);
      if (hadPrev && prevKind !== nextKind) {
        this.switchFromKind = prevKind;
        this.switchToKind = nextKind;
        this.switchDur = 0.17;
        this.switchT = 0.17;
      }
    }
  }

  equipWeapon(id, { select = true, refillOnly = false } = {}) {
    const def = WEAPONS[id];
    if (!def) return false;
    let idx = this.weapons.findIndex((w) => w.def.id === id);
    if (idx >= 0) {
      const w = this.weapons[idx];
      w.mag = def.mag;
      w.reserve = def.reserve;
      if (select && !refillOnly) this.selectSlot(idx);
      return true;
    }
    const entry = { def, mag: def.mag, reserve: def.reserve };
    // Keep Pistol + Fist at the tail, put primary guns (rifle / smg / shotgun) in front
    if (def.kind === 'pistol' || def.melee) {
      const fistIdx = this.weapons.findIndex((w) => w.def.melee);
      if (fistIdx >= 0) {
        this.weapons.splice(fistIdx, 0, entry);
        idx = fistIdx;
      } else {
        this.weapons.push(entry);
        idx = this.weapons.length - 1;
      }
    } else {
      // Max 2 primary slots (replace second primary if already holding 2 primaries)
      const primaries = this.weapons.filter((w) => !w.def.melee && w.def.kind !== 'pistol');
      if (primaries.length >= 2) {
        const replaceIdx = Math.min(1, Math.max(0, this.slot));
        this.weapons[replaceIdx] = entry;
        idx = replaceIdx;
      } else {
        this.weapons.unshift(entry);
        idx = 0;
      }
    }
    const modelKey = def.model || def.kind;
    if (!this.char.guns[modelKey]) this.char.addGun(modelKey);
    if (select) {
      this.slot = -1;
      this.selectSlot(idx);
    }
    return true;
  }

  resetForCsRound(spawn, fullReset) {
    this.alive = true;
    this.health = this.maxHealth;
    this.ep = this.maxEp;
    this.body.x = spawn.x;
    this.body.y = spawn.y || 0;
    this.body.z = spawn.z;
    this.body.vx = this.body.vy = this.body.vz = 0;
    this.body.grounded = true;
    if (spawn.yaw !== undefined) {
      this.yaw = spawn.yaw;
      this.targetYaw = spawn.yaw;
      this.charYaw = spawn.yaw;
    }
    this.pitch = 0;
    this.targetPitch = 0;
    this.recoil = 0;
    this.scopeToggled = false;
    this.ads = false;
    this.glooSelected = false;
    this.glooThrowT = 0;
    this._blockFireUntilRelease = false;
    this.reloading = false;
    this.sliding = false;
    this.crouching = false;
    this.vault.active = false;
    this.vaultTarget = null;
    this.char.root.visible = true;
    if (fullReset) {
      this.shield = 0;
      this.glooCount = Math.max(1, this.glooCount);
      this.weapons = ['pistol', 'fist'].map((id) => ({ def: WEAPONS[id], mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve }));
      this.slot = 0;
      this.char.setGun(this.weapon.def.model || this.weapon.def.kind);
    } else {
      for (const w of this.weapons) {
        if (!w.def.melee) {
          w.mag = w.def.mag;
          w.reserve = w.def.reserve;
        }
      }
    }
    this.updateCamera(0.016);
  }

  toggleGlooSelect() {
    this.glooSelected = !this.glooSelected;
    if (this.glooSelected) {
      this.buildType = null;
      this.scopeToggled = false;
    }
  }

  startReload() {
    const w = this.weapon;
    if (w.def.melee || this.reloading || w.mag >= w.def.mag || w.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    this.game.sfx.reloadStart();
  }

  deployGloo() {
    if (this.glooCd > 0 || !this.game.gloo) return false;
    if (this.game.csRank && this.game.csRank.isBuyPhase()) {
      this.game.hud.toast('Wait for Red Box to open!');
      this._blockFireUntilRelease = true;
      return false;
    }
    if (this.glooCount <= 0) {
      this.game.hud.toast('No Gloo Walls left');
      this._blockFireUntilRelease = true;
      return false;
    }
    const wall = this.game.gloo.deploy(this);
    if (!wall) {
      this.game.hud.toast('Need solid ground below!');
      this._blockFireUntilRelease = true;
      return false;
    }
    this.glooCd = 0.04;
    this.glooThrowT = 0.24;
    this.combatFaceT = 0.26;
    this.charYaw = this.yaw;
    this.char.root.rotation.y = this.charYaw;
    this.buildType = null;
    // Keep glooSelected = true after deployment; only G / Gloo button or weapon slot unselects!
    // Block weapon firing until trigger is released so zero stray bullets leak.
    this._blockFireUntilRelease = true;
    if (Number.isFinite(this.glooCount)) this.glooCount--;
    return true;
  }

  updateActions(dt, speedH, cfg) {
    const g = this.game, inp = g.input, b = this.body;
    const w = this.weapon, def = w.def;
    const firing = inp.mouse[0] || inp.virtualFire;
    const firePressed = inp.mousePressed[0] || inp.virtualFirePressed;
    const semiReady = def.semiAuto ? (firePressed || this.kick > 0.14) : firing;
    this.isFiring = !this.glooSelected && !this._blockFireUntilRelease && semiReady;
    if (!firing) this._blockFireUntilRelease = false;

    // Reload
    if (this.reloading) {
      this.reloadT += dt;
      if (this.reloadT >= def.reload) {
        const n = Math.min(def.mag - w.mag, w.reserve);
        w.mag += n; w.reserve -= n;
        this.reloading = false;
        g.sfx.reloadEnd();
      }
    }

    // Spread
    this.bloom = Math.max(0, this.bloom - def.recover * dt);
    let spread = def.spread + this.bloom;
    if (def.pellets === 1) {
      spread += !b.grounded ? 1.35 : this.sliding ? 0.65 : speedH > 5.0 ? 0.45 : speedH > 0.8 ? 0.18 : 0;
      if (this.ads) spread *= 0.22;
      if (this.crouching) spread *= 0.7;
    } else if (this.ads) spread *= 0.7;
    this.spread = spread;

    // Gloo preview & sticky placement (never fires weapons while Gloo Wall is selected)
    if (g.gloo) g.gloo.updateGhost(this, this.glooSelected);
    if (this.glooSelected) {
      this.aimTarget = null;
      this.aimOnBody = false;
      this.aimHeadLock = false;
      this.dragCharge = 0;
      if (g.build) g.build.hideGhost();
      if (firePressed) this.deployGloo();
      return;
    }

    if (this._blockFireUntilRelease) {
      return;
    }

    // True Free Fire Aim Lock:
    // - Moving hip aim over any enemy body (not firing) turns crosshair RED with ZERO pull or lock
    // - Scoping in (2X/1.5X) snaps onto nearby/side enemy body, and lets player drag aim freely off the enemy
    // - Firing (including single-tap Deagle one-shot) locks firmly onto enemy body; upward drag climbs to head
    const aimLockOn = cfg.aimLock !== false && !def.melee;
    const activeFireForLock = def.semiAuto ? (firePressed || this.kick > 0.14) : firing;
    if (activeFireForLock) this.scopeLockBroken = false;
    const scopeAssistActive = this.ads && !this.scopeLockBroken;
    const lockActive = activeFireForLock || scopeAssistActive;
    if (!this.buildType && !def.melee) {
      const ox = this.aimOrigin.x, oy = this.aimOrigin.y, oz = this.aimOrigin.z;
      if (!lockActive || !aimLockOn) {
        this.aimTarget = null;
        this.aimHeadLock = false;
        this.dragCharge = 0;

        // If player dragged away from scoped target, re-arm scope lock only once they leave that target's outer cone
        if (this.ads && this.scopeLockBroken && this._lastScopeTarget) {
          const lt = this._lastScopeTarget;
          if (!lt.alive) {
            this.scopeLockBroken = false;
            this._lastScopeTarget = null;
          } else {
            const away = aimAngleScore(
              ox, oy, oz,
              this.camDir.x, this.camDir.y, this.camDir.z,
              lt.body.x, lt.body.y + lt.body.h * 0.56, lt.body.z
            ).angle;
            if (away > AIM_LOCK_FOV_SCOPE * 1.2) {
              this.scopeLockBroken = false;
              this._lastScopeTarget = null;
            }
          }
        }

        // Check direct crosshair-on-body silhouette (zero pull, red reticle feedback on any weapon)
        let onBody = false;
        for (let i = 0; i < g.actors.length; i++) {
          const a = g.actors[i];
          if (a === this || !a.alive) continue;
          if (this.team !== undefined && a.team !== undefined && this.team === a.team) continue;
          const hit = rayActor(a, ox, oy, oz, this.camDir.x, this.camDir.y, this.camDir.z);
          if (hit && hit.t <= def.range && (!this._losCheck || this._losCheck(ox, oy, oz, ox + this.camDir.x * hit.t, oy + this.camDir.y * hit.t, oz + this.camDir.z * hit.t, hit.t))) {
            onBody = true;
            break;
          }
        }
        if (!onBody) {
          const hover = findAimTarget(
            g.actors, this, ox, oy, oz,
            this.camDir.x, this.camDir.y, this.camDir.z,
            def.range, AIM_LOCK_FOV_HIP, this._losCheck
          );
          if (hover) {
            const bdy = hover.body;
            const bodyAngle = aimAngleScore(ox, oy, oz, this.camDir.x, this.camDir.y, this.camDir.z, bdy.x, bdy.y + bdy.h * 0.56, bdy.z).angle;
            onBody = bodyAngle <= AIM_RED_DOT_CONE * 1.15;
          }
        }
        this.aimOnBody = onBody;
      } else {
        const cone = activeFireForLock
          ? (def.semiAuto ? AIM_LOCK_FOV_DEAGLE : AIM_LOCK_FOV_ADS)
          : (this._adsJustOpened || this._scopeLockGrace > 0 ? AIM_LOCK_FOV_SCOPE : AIM_LOCK_FOV_ADS);
        const found = findAimTarget(
          g.actors,
          this,
          ox, oy, oz,
          this.camDir.x, this.camDir.y, this.camDir.z,
          def.range,
          cone,
          this._losCheck
        );
        this.aimTarget = found;
        if (this.ads && found) this._lastScopeTarget = found;

        const isSemiTap = !!(def.semiAuto && firePressed);
        let upDrag = inp.dragUpPx;
        if ((firing || isSemiTap) && inp.dy < 0) {
          upDrag = Math.max(upDrag, -inp.dy * 1.15);
        }
        if (isSemiTap && inp.recentUpFlickPx > 0) {
          upDrag = Math.max(upDrag, inp.recentUpFlickPx);
        }
        if (this.aimTarget && (firing || isSemiTap)) {
          const dist = Math.hypot(this.aimTarget.body.x - ox, this.aimTarget.body.z - oz);
          if (dist < 6.5) upDrag *= 1.08;
        }

        if (!activeFireForLock && this.ads) {
          this.dragCharge = 0;
        } else {
          this.dragCharge = stepDragCharge(this.dragCharge, firing || isSemiTap, upDrag, dt, isSemiTap);
        }

        if (this.aimTarget) {
          computeLockPoint(this.aimTarget, this.dragCharge, _lockPt);
          if (!_lockPt.isHead && activeFireForLock) {
            const directHit = rayActor(this.aimTarget, ox, oy, oz, this.camDir.x, this.camDir.y, this.camDir.z);
            if (directHit && directHit.zone === 'head') {
              const tb = this.aimTarget.body;
              _lockPt.x = tb.x;
              _lockPt.y = tb.y + tb.h - 0.15;
              _lockPt.z = tb.z;
              _lockPt.isHead = true;
            }
          }
          this.aimHeadLock = _lockPt.isHead;
          const ang = computeAimAngles(ox, oy, oz, _lockPt.x, _lockPt.y, _lockPt.z);

          const instantOneShotSnap = def.semiAuto && firePressed && this.cooldown <= 0 && !this.reloading;
          const instantScopeSnap = this._adsJustOpened && !activeFireForLock;
          if (instantOneShotSnap || instantScopeSnap) {
            this.yaw = ang.yaw;
            this.pitch = ang.pitch;
            this.targetYaw = this.yaw;
            this.targetPitch = this.pitch;
            this._syncAimOrigin(0);
            const refAng = computeAimAngles(
              this.aimOrigin.x, this.aimOrigin.y, this.aimOrigin.z,
              _lockPt.x, _lockPt.y, _lockPt.z
            );
            this.yaw = refAng.yaw;
            this.pitch = refAng.pitch;
          } else {
            const errYaw = wrapAngle(ang.yaw - this.yaw);
            const errPitch = ang.pitch - this.pitch;
            const yawRate = activeFireForLock ? 52.0 : 28.0;
            const pitchRate = _lockPt.isHead ? 46.0 : (activeFireForLock ? 44.0 : 26.0);
            if (Math.abs(errYaw) > 0.0005) {
              this.yaw += errYaw * (1 - Math.exp(-yawRate * dt));
            }
            if (Math.abs(errPitch) > 0.0005) {
              this.pitch += errPitch * (1 - Math.exp(-pitchRate * dt));
            }
          }
          this.targetYaw = this.yaw;
          this.targetPitch = this.pitch;
          this._syncCamOrientation();

          const bodyAngle = aimAngleScore(
            this.aimOrigin.x, this.aimOrigin.y, this.aimOrigin.z,
            this.camDir.x, this.camDir.y, this.camDir.z,
            _lockPt.x, _lockPt.y, _lockPt.z
          ).angle;
          this.aimOnBody = bodyAngle <= AIM_RED_DOT_CONE * 1.7;
        } else {
          this.aimOnBody = false;
          this.aimHeadLock = false;
        }
      }
    } else {
      this.aimTarget = null;
      this.aimOnBody = false;
      this.aimHeadLock = false;
      this.dragCharge = 0;
    }

    // Supply pod interaction
    const pod = g.items.nearestPod(b);
    g.hud.prompt(pod ? '<kbd>E</kbd> Open Supply Crate' : '');
    if (pod && inp.hit('KeyE')) g.items.openPod(pod);

    if (this.buildType) {
      const pl = g.build.computePlacement(this.buildType, b.x, b.y, b.z, this.yaw, this.pitch, b.ramp);
      const ok = pl.valid && this.mats >= COST;
      g.build.showGhost(pl, ok);
      if (firing && ok && this.buildCd <= 0) {
        g.build.place(pl, this);
        this.mats -= COST;
        this.buildCd = 0.08;
      }
      return;
    }
    if (g.build) g.build.hideGhost();

    if (inp.hit('KeyR') || inp.virtualReloadPressed) this.startReload();
    const triggerFire = def.semiAuto ? firePressed : firing;
    if (triggerFire && this.cooldown <= 0 && !this.reloading) {
      if (g.csRank && g.csRank.isBuyPhase()) {
        if (firePressed) g.hud.toast('Wait for Red Box to open!');
        return;
      }
      if (def.melee) this.punch(def);
      else if (w.mag > 0) this.fire(w, def, spread);
      else if (w.reserve > 0) this.startReload();
      else if (firePressed) g.sfx.dry();
    }
  }

  punch(def) {
    const g = this.game, b = this.body;
    this.charYaw = this.yaw;
    this.char.root.rotation.y = this.charYaw;
    this.combatFaceT = 0.28;
    this.cooldown = def.interval;
    this.punchT = 0.32;
    this.punchSeq++;
    this.noSprint = 0.12;
    this.kick = 0.55;
    g.sfx.punch(1);

    const ox = b.x, oy = b.y + (this.crouching ? 0.95 : 1.42), oz = b.z;
    const dx = this.camDir.x, dy = this.camDir.y, dz = this.camDir.z;
    const wh = g.world.raycast(ox, oy, oz, dx, dy, dz, def.range);
    let bestT = wh ? wh.t : def.range;
    let victim = null;
    let zone = 'body';

    for (let i = 0; i < g.actors.length; i++) {
      const a = g.actors[i];
      if (a === this || !a.alive) continue;
      if (this.team !== undefined && a.team !== undefined && this.team === a.team) continue;
      const ab = a.body;
      const tx = ab.x - ox, ty = (ab.y + ab.h * 0.62) - oy, tz = ab.z - oz;
      const dist = Math.hypot(tx, ty, tz);
      if (dist > def.range || dist < 0.001) continue;
      const dot = (tx * dx + ty * dy + tz * dz) / dist;
      if (dot > 0.48 && dist < bestT + 0.35) {
        bestT = dist;
        victim = a;
        zone = this.pitch > 0.22 ? 'head' : 'body';
      }
    }

    if (victim) {
      const head = zone === 'head';
      const dmg = def.dmg * (head ? def.head : 1.0);
      _muzzle.set(
        victim.body.x,
        victim.body.y + victim.body.h * (head ? 0.88 : 0.62),
        victim.body.z
      );
      g.fx.impact(_muzzle, -dx, 0.35, -dz, head ? 0xff3b3b : 0xffd27a, 6);
      g.damageActor(victim, dmg, this, head, _muzzle, zone);
    } else if (wh) {
      _muzzle.set(ox + dx * wh.t, oy + dy * wh.t, oz + dz * wh.t);
      const gloo = wh.collider && wh.collider.gloo;
      const piece = wh.collider && wh.collider.piece;
      g.fx.impact(_muzzle, wh.nx, wh.ny, wh.nz, gloo ? 0x8ae8ff : piece ? 0xb48cff : 0xe8c9a8, 5);
      if (gloo && g.gloo) g.gloo.damage(gloo, def.dmg * def.struct);
      else if (piece && g.build) g.build.damage(piece, def.dmg * def.struct);
    }
  }

  fire(w, def, spread) {
    const g = this.game;
    w.mag--;
    this.cooldown = def.interval;
    this.noSprint = 0.14;
    this.charYaw = this.yaw;
    this.char.root.rotation.y = this.charYaw;
    this.combatFaceT = 0.09;
    this.char.muzzleWorld(_muzzle);

    // Fire along the actual crosshair direction; laser precision & zero recoil drift when locked onto enemy
    _lockDir.copy(this.camDir);
    const effSpread = this.aimTarget
      ? (def.semiAuto ? 0 : def.pellets === 1 ? spread * 0.14 : spread * 0.50)
      : spread;
    shootVolley(g, this, this.aimOrigin, _lockDir, def, effSpread, _muzzle, 1);

    this.bloom = Math.min(def.bloomMax, this.bloom + def.bloom);
    if (this.aimTarget) {
      this.recoil = 0;
    } else {
      this.recoil += def.kick * (this.ads ? 0.5 : 1);
      const kickYaw = (Math.random() - 0.5) * def.kick * 0.35;
      this.yaw += kickYaw;
      this.targetYaw += kickYaw;
    }
    this.kick = 1;
    this.char.flash();
    g.sfx.shot(def.model || def.id || def.kind, 1);
    if (g.mode === 'training' && !def.melee && w.reserve < def.mag * 2) {
      w.reserve = def.reserve;
    }
    if (w.mag === 0 && w.reserve > 0) this.startReload();
  }

  die() {
    this.char.root.visible = false;
    this.scopeToggled = false;
    this.ads = false;
    this.sprintLocked = false;
    this.glooSelected = false;
    this.glooThrowT = 0;
    this.vault.active = false;
    this.vaultTarget = null;
    if (this.game.gloo) this.game.gloo.updateGhost(this, false);
    if (this.game.build) this.game.build.hideGhost();
  }
}
