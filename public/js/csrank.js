// Clash Squad (CS Rank) 4v4 Mode:
// - Opposite-side 4v4 squad spawns
// - 10s glowing Red Containment Box barrier phase with live CS Weapon/Armor/Gloo Store
// - Round economy, best-of-7 (first to 4 round wins), and team scoreboard state
import * as THREE from 'three';

export const CS_BUY_DURATION = 10.0;
export const CS_COMBAT_ZONE_DELAY = 42.0;
export const CS_WIN_ROUNDS = 4;

export const CS_CATALOG = [
  { id: 'smg', name: 'UMP45', tag: 'SMG · Rapid CQC', cost: 800, type: 'weapon', weaponId: 'smg' },
  { id: 'shotgun', name: 'M1887 Breacher', tag: 'SG · Close Burst', cost: 1100, type: 'weapon', weaponId: 'shotgun' },
  { id: 'rifle', name: 'XM8 Level Max', tag: 'AR · 2X Scope', cost: 1400, type: 'weapon', weaponId: 'rifle' },
  { id: 'pistol', name: 'Desert Eagle', tag: 'Pistol · Heavy', cost: 300, type: 'weapon', weaponId: 'pistol' },
  { id: 'gloo', name: 'Gloo Wall (+1)', tag: 'Cover · Max 4', cost: 300, type: 'gloo', max: 4 },
  { id: 'vest2', name: 'Vest Lv.2', tag: '65 Armor', cost: 400, type: 'vest', shield: 65 },
  { id: 'vest3', name: 'Vest Lv.3', tag: '100 Armor', cost: 800, type: 'vest', shield: 100 },
];

export class CsRankManager {
  constructor(game, teamSpawns) {
    this.game = game;
    this.teamSpawns = teamSpawns;
    this.round = 1;
    this.winRounds = CS_WIN_ROUNDS;
    this.scores = [0, 0];
    this.lossStreak = [0, 0];
    this.phase = 'buy'; // 'buy' | 'combat' | 'roundend'
    this.buyTimer = CS_BUY_DURATION;
    this.combatTimer = 0;
    this.roundEndTimer = 0;
    this.shopOpen = true;
    this.bannerText = '';
    this.bannerTone = 'fight'; // 'fight' | 'win' | 'lose'
    this.bannerT = 0;
    this._barriers = [];
    this._boxVisuals = [];

    if (game.scene) {
      this._buildVisualBoxes();
    }
  }

  isBuyPhase() {
    return this.phase === 'buy';
  }

  toggleShop(force) {
    if (force !== undefined) this.shopOpen = !!force;
    else this.shopOpen = !this.shopOpen;
    return this.shopOpen;
  }

  _teamCenter(teamIdx) {
    const list = this.teamSpawns[teamIdx] || [{ x: teamIdx === 0 ? -36 : 36, y: 0, z: teamIdx === 0 ? 36 : -36 }];
    let sx = 0, sz = 0, minY = Infinity;
    for (const s of list) {
      sx += s.x;
      sz += s.z;
      const y = s.y || 0;
      if (y < minY) minY = y;
    }
    return {
      x: sx / list.length,
      y: Number.isFinite(minY) ? minY : 0,
      z: sz / list.length,
    };
  }

  _buildVisualBoxes() {
    const wallMat = new THREE.MeshBasicMaterial({
      color: 0xff2638,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: 0xff5a67,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      fog: false,
    });

    const half = 4.2;
    const h = 3.8;
    const wallGeoX = new THREE.PlaneGeometry(half * 2, h);
    const barGeo = new THREE.BoxGeometry(half * 2 + 0.14, 0.1, 0.1);
    const postGeo = new THREE.BoxGeometry(0.12, h, 0.12);

    for (let t = 0; t < 2; t++) {
      const c = this._teamCenter(t);
      const grp = new THREE.Group();
      grp.position.set(c.x, c.y, c.z);

      const n = new THREE.Mesh(wallGeoX, wallMat); n.position.set(0, h * 0.5, -half);
      const s = new THREE.Mesh(wallGeoX, wallMat); s.position.set(0, h * 0.5, half);
      const w = new THREE.Mesh(wallGeoX, wallMat); w.position.set(-half, h * 0.5, 0); w.rotation.y = Math.PI / 2;
      const e = new THREE.Mesh(wallGeoX, wallMat); e.position.set(half, h * 0.5, 0); e.rotation.y = Math.PI / 2;

      const topN = new THREE.Mesh(barGeo, edgeMat); topN.position.set(0, h, -half);
      const topS = new THREE.Mesh(barGeo, edgeMat); topS.position.set(0, h, half);
      const topW = new THREE.Mesh(barGeo, edgeMat); topW.position.set(-half, h, 0); topW.rotation.y = Math.PI / 2;
      const topE = new THREE.Mesh(barGeo, edgeMat); topE.position.set(half, h, 0); topE.rotation.y = Math.PI / 2;

      const corners = [[-half, -half], [half, -half], [-half, half], [half, half]];
      for (const [cx, cz] of corners) {
        const post = new THREE.Mesh(postGeo, edgeMat);
        post.position.set(cx, h * 0.5, cz);
        grp.add(post);
      }

      grp.add(n, s, w, e, topN, topS, topW, topE);
      grp.visible = false;
      this.game.scene.add(grp);
      this._boxVisuals.push({ grp, wallMat, edgeMat });
    }
  }

  _spawnBarriers() {
    this._removeBarriers();
    const world = this.game.world;
    if (!world || !world.addBox) return;
    const half = 4.2;
    const thick = 0.65;

    for (let t = 0; t < 2; t++) {
      const c = this._teamCenter(t);
      const y0 = c.y - 1.2;
      const y1 = c.y + 6.0;
      this._barriers.push(
        world.addBox(c.x - half - thick, y0, c.z - half - thick, c.x + half + thick, y1, c.z - half),
        world.addBox(c.x - half - thick, y0, c.z + half, c.x + half + thick, y1, c.z + half + thick),
        world.addBox(c.x - half - thick, y0, c.z - half, c.x - half, y1, c.z + half),
        world.addBox(c.x + half, y0, c.z - half, c.x + half + thick, y1, c.z + half),
      );
      if (this._boxVisuals[t]) this._boxVisuals[t].grp.visible = true;
    }
  }

  _removeBarriers() {
    const world = this.game.world;
    if (world && world.remove) {
      for (let i = 0; i < this._barriers.length; i++) {
        world.remove(this._barriers[i]);
      }
    }
    this._barriers.length = 0;
    for (let i = 0; i < this._boxVisuals.length; i++) {
      this._boxVisuals[i].grp.visible = false;
    }
  }

  startRound(fullReset = false) {
    const g = this.game;
    this.phase = 'buy';
    this.buyTimer = CS_BUY_DURATION;
    this.combatTimer = 0;
    this.roundEndTimer = 0;
    this.shopOpen = true;
    this.bannerText = `ROUND ${this.round} · BUY GEAR`;
    this.bannerTone = 'fight';
    this.bannerT = 2.0;

    if (g.gloo && g.gloo.clearAll) g.gloo.clearAll();

    let blueIdx = 0;
    let redIdx = 0;
    for (const actor of g.actors) {
      const isBlue = actor.team === 0;
      const list = isBlue ? this.teamSpawns[0] : this.teamSpawns[1];
      const idx = isBlue ? blueIdx++ : redIdx++;
      const sp = list[idx % list.length];
      if (actor.resetForCsRound) actor.resetForCsRound(sp, fullReset);
      if (!actor.isPlayer) this.buyForBot(actor);
    }

    if (g.zone) {
      const half = (g.world && g.world.arenaHalf) || 64;
      g.zone.radius = Math.max(76, Math.round(half * 1.3));
      g.zone.from = g.zone.radius;
      g.zone.closing = false;
      g.zone.done = false;
      g.zone.phase = 0;
      g.zone.timer = CS_BUY_DURATION + CS_COMBAT_ZONE_DELAY;
      if (g.zone.apply) g.zone.apply();
    }

    this._spawnBarriers();
  }

  buyItem(actor, itemId) {
    if (!this.isBuyPhase() || !actor || !actor.alive) {
      return { ok: false, reason: 'Buy phase ended' };
    }
    const item = CS_CATALOG.find((c) => c.id === itemId);
    if (!item) return { ok: false, reason: 'Invalid item' };
    if ((actor.csCash || 0) < item.cost) {
      return { ok: false, reason: 'Not enough CS Cash' };
    }

    if (item.type === 'weapon') {
      if (!actor.equipWeapon || !actor.equipWeapon(item.weaponId, { select: true })) {
        return { ok: false, reason: 'Cannot equip weapon' };
      }
      actor.csCash -= item.cost;
      return { ok: true, item };
    }

    if (item.type === 'gloo') {
      const cur = Number.isFinite(actor.glooCount) ? actor.glooCount : 0;
      if (cur >= item.max) {
        return { ok: false, reason: 'Max 4 Gloo Walls' };
      }
      actor.glooCount = cur + 1;
      actor.csCash -= item.cost;
      return { ok: true, item };
    }

    if (item.type === 'vest') {
      if ((actor.shield || 0) >= item.shield) {
        return { ok: false, reason: 'Already armored' };
      }
      actor.shield = item.shield;
      actor.csCash -= item.cost;
      return { ok: true, item };
    }

    return { ok: false, reason: 'Unknown item' };
  }

  buyForBot(bot) {
    if (!bot || bot.isPlayer) return;
    const cash = bot.csCash || 0;
    const hasPrimary = bot.def && (bot.def.id === 'rifle' || bot.def.id === 'smg' || bot.def.id === 'shotgun');
    if (!hasPrimary) {
      if (cash >= 1400 && Math.random() < 0.55) this.buyItem(bot, 'rifle');
      else if (cash >= 1100 && Math.random() < 0.4) this.buyItem(bot, 'shotgun');
      else if (cash >= 800) this.buyItem(bot, 'smg');
    }
    if ((bot.shield || 0) < 65 && (bot.csCash || 0) >= 800) this.buyItem(bot, 'vest3');
    else if ((bot.shield || 0) < 65 && (bot.csCash || 0) >= 400) this.buyItem(bot, 'vest2');
    while ((bot.glooCount || 0) < 2 && (bot.csCash || 0) >= 300) {
      if (!this.buyItem(bot, 'gloo').ok) break;
    }
  }

  teamAlive(teamIdx) {
    let n = 0;
    for (const a of this.game.actors) {
      if (a.alive && a.team === teamIdx) n++;
    }
    return n;
  }

  onActorKilled(victim, attacker) {
    if (attacker && attacker !== victim && attacker.team !== victim.team) {
      attacker.csCash = (attacker.csCash || 0) + 200;
    }
    if (this.phase !== 'combat') return;
    const blueAlive = this.teamAlive(0);
    const redAlive = this.teamAlive(1);
    if (blueAlive === 0 || redAlive === 0) {
      const winnerTeam = blueAlive > 0 ? 0 : 1;
      this._endRound(winnerTeam);
    }
  }

  _endRound(winnerTeam) {
    const g = this.game;
    this.scores[winnerTeam]++;
    const loserTeam = winnerTeam === 0 ? 1 : 0;
    this.lossStreak[winnerTeam] = 0;
    this.lossStreak[loserTeam] = Math.min(3, this.lossStreak[loserTeam] + 1);

    const winCash = 1400;
    const lossCash = 1000 + this.lossStreak[loserTeam] * 200;
    for (const a of g.actors) {
      a.csCash = (a.csCash || 0) + (a.team === winnerTeam ? winCash : lossCash);
    }

    const playerWonRound = winnerTeam === 0;
    this.bannerText = playerWonRound ? 'ROUND WON' : 'ROUND LOST';
    this.bannerTone = playerWonRound ? 'win' : 'lose';
    this.bannerT = 2.4;

    if (g.sfx) {
      if (playerWonRound && g.sfx.win) g.sfx.win();
      else if (!playerWonRound && g.sfx.lose) g.sfx.lose();
    }

    if (this.scores[winnerTeam] >= this.winRounds) {
      this.phase = 'roundend';
      this.roundEndTimer = 99;
      if (g.finish) g.finish(playerWonRound, playerWonRound ? 1 : 2);
      return;
    }

    this.phase = 'roundend';
    this.roundEndTimer = 2.4;
  }

  update(dt) {
    if (this.bannerT > 0) this.bannerT = Math.max(0, this.bannerT - dt);

    if (this.phase === 'buy') {
      this.buyTimer = Math.max(0, this.buyTimer - dt);
      const pulse = 0.20 + 0.08 * Math.sin(performance.now() * 0.008);
      for (const bv of this._boxVisuals) bv.wallMat.opacity = pulse;

      if (this.buyTimer <= 0) {
        this.phase = 'combat';
        this.shopOpen = false;
        this.combatTimer = 0;
        this._removeBarriers();
        this.bannerText = 'FIGHT! RED BOX OPEN';
        this.bannerTone = 'fight';
        this.bannerT = 1.6;
        if (this.game.hud?.toast) this.game.hud.toast('Red Box Dropped — Fight!');
        if (this.game.sfx?.zone) this.game.sfx.zone();
      }
      return;
    }

    if (this.phase === 'combat') {
      this.combatTimer += dt;
      return;
    }

    if (this.phase === 'roundend' && !this.game.over) {
      this.roundEndTimer -= dt;
      if (this.roundEndTimer <= 0) {
        this.round++;
        this.startRound(false);
      }
    }
  }

  dispose() {
    this._removeBarriers();
    for (const bv of this._boxVisuals) {
      if (this.game.scene) this.game.scene.remove(bv.grp);
    }
    this._boxVisuals.length = 0;
  }
}
