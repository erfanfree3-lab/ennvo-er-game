// El anillo: zona segura circular que se va cerrando por fases.
import * as THREE from 'three';
import { lerp } from './util.js';

const PHASE_RATIOS = [
  { hold: 38, shrink: 28, ratio: 0.65, dps: 2 },
  { hold: 26, shrink: 24, ratio: 0.38, dps: 4 },
  { hold: 20, shrink: 20, ratio: 0.18, dps: 7 },
  { hold: 12, shrink: 16, r: 1, dps: 12 },
];

export class Zone {
  constructor(game, x, z) {
    this.game = game;
    this.x = x; this.z = z;
    const half = (game.world && game.world.arenaHalf) || 64;
    this.phases = PHASE_RATIOS.map((p) => ({
      hold: p.hold,
      shrink: p.shrink,
      r: p.r !== undefined ? p.r : Math.max(8, Math.round(half * p.ratio)),
      dps: p.dps,
    }));
    const initR = Math.max(72, Math.round(half * 1.25));
    this.radius = initR;
    this.from = initR;
    this.phase = 0;
    this.closing = false;
    this.timer = this.phases[0].hold;
    this.dps = 1;
    this.tick = 0;
    this.done = false;

    const baseY = (game.world && game.world.groundBaseY) || 0;
    this.wall = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 120, 72, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xff5a36, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false, fog: false }),
    );
    this.wall.position.set(x, baseY + 48, z);
    this.wall.renderOrder = 3;
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.992, 1, 96),
      new THREE.MeshBasicMaterial({ color: 0xffb08a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.set(x, baseY + 0.14, z);
    game.scene.add(this.wall, this.ring);
    this.apply();
  }

  apply() {
    this.wall.scale.set(this.radius, 1, this.radius);
    this.ring.scale.set(this.radius, this.radius, 1);
  }

  outside(x, z) {
    return Math.hypot(x - this.x, z - this.z) > this.radius;
  }

  get nextRadius() { return this.done ? this.radius : this.phases[this.phase].r; }

  update(dt) {
    if (!this.done) {
      const ph = this.phases[this.phase];
      this.timer -= dt;
      if (this.closing) {
        const t = 1 - Math.max(0, this.timer) / ph.shrink;
        this.radius = lerp(this.from, ph.r, t);
        if (this.timer <= 0) {
          this.radius = ph.r;
          this.closing = false;
          this.phase++;
          if (this.phase >= this.phases.length) this.done = true;
          else this.timer = this.phases[this.phase].hold;
        }
      } else if (this.timer <= 0) {
        this.closing = true;
        this.from = this.radius;
        this.timer = ph.shrink;
        this.dps = ph.dps;
        this.game.sfx.zone();
        this.game.hud.toast('¡El anillo se cierra!');
      }
      this.apply();
    }
    this.wall.material.opacity = 0.17 + 0.05 * Math.sin(performance.now() * 0.003);

    this.tick += dt;
    if (this.tick >= 1) {
      this.tick -= 1;
      for (const a of this.game.actors) {
        if (a.alive && this.outside(a.body.x, a.body.z)) this.game.damageActor(a, this.dps, null, false, null);
      }
    }
  }
}
