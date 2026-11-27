// Free Fire HUD: Compass, 2X/1.5X Scope, Kill Banner, Weapon Selector, EP 200 / HP 200, HUD Customizer.
import { ARENA } from './util.js';
import { clampHudPos, getReserveWeaponSlots } from './aim.js';
import { CS_CATALOG } from './csrank.js';

const $ = (id) => document.getElementById(id);
const HUD_STORAGE_KEY = 'anillo_cero_hud_v2';

const WEAPON_PNGS = {
  rifle: { src: './assets/aistudio/xm8-icon-172007-512_e079c177.png', cls: 'wep-xm8', alt: 'XM8' },
  xm8: { src: './assets/aistudio/xm8-icon-172007-512_e079c177.png', cls: 'wep-xm8', alt: 'XM8' },
  smg: { src: './assets/aistudio/UMP45_77cf998c.png', cls: 'wep-ump', alt: 'UMP45' },
  ump: { src: './assets/aistudio/UMP45_77cf998c.png', cls: 'wep-ump', alt: 'UMP45' },
  pistol: { src: './assets/aistudio/310007-200_47de45f1.png', cls: 'wep-deagle', alt: 'Desert Eagle' },
  deagle: { src: './assets/aistudio/310007-200_47de45f1.png', cls: 'wep-deagle', alt: 'Desert Eagle' },
};

const GUN_SVGS = {
  rifle: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M6 12h12l3-3h28l3 2h20v3H54l-3 2h-7l2 8h-5l-3-8h-8l-2 4h-4l1-4H14l-5 4H5z"/></svg>',
  xm8: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M7 13h10l4-4h20l4 2h26v2.5H50l-3 2.5h-6l2 7h-5l-2.5-7H27l-2.5 5h-4l1.5-5H12l-5 3z"/><path fill="currentColor" opacity="0.82" d="M25 6h14l2 3H23z"/></svg>',
  shotgun: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M6 15l9-3h14l2-2h42v3H38l-3 3H21l-8 5H7zM37 16h18v2H37z"/></svg>',
  smg: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M16 11h28l3 2h18v3H46v3h-5v6h-5v-6h-7l-2 5h-5l2-5h-7z"/></svg>',
  ump: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M10 10h8v2h27l3 2h16v2.6H48v2h-6l1 6.5h-4.6l-1-6.5h-7l-2 5h-4.5l1.8-5H14l-4 3z"/></svg>',
  pistol: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M22 8h34l2 2v4H40l-3 3-3 8h-8l3-10-4-1v-4z"/></svg>',
  deagle: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M18 7h42l2 2.2V14H41l-3.5 3L34 25.5h-8.5l3.2-10.5L23 14V9.5L18 9z"/></svg>',
  fist: '<svg viewBox="0 0 80 28" aria-hidden="true"><path fill="currentColor" d="M30 8c0-2 2-3 4-3s3 1 3 3v3h2V7c0-2 2-3 4-3s3 1 3 3v4h2V8c0-2 2-3 3.5-3S55 6 55 8v9c0 5-4 8-10 8h-7c-5 0-9-3-11-7l-3-6c-.8-1.6.2-3 1.8-3 1.4 0 2.5.8 3.2 2l1 1.8V8z"/></svg>',
};

function renderWeaponIconMarkup(key) {
  const png = WEAPON_PNGS[key];
  if (png) {
    return `<span class="wep-ico-box"><img class="wep-png ${png.cls}" src="${png.src}" alt="${png.alt}" referrerPolicy="no-referrer"></span>`;
  }
  return GUN_SVGS[key] || '';
}

const COMPASS_LABELS = [
  { deg: 0, text: 'N', card: true }, { deg: 15, text: '15' }, { deg: 30, text: '30' },
  { deg: 45, text: 'NE', card: true }, { deg: 60, text: '60' }, { deg: 75, text: '75' },
  { deg: 90, text: 'E', card: true }, { deg: 105, text: '105' }, { deg: 120, text: '120' },
  { deg: 135, text: 'SE', card: true }, { deg: 150, text: '150' }, { deg: 165, text: '165' },
  { deg: 180, text: 'S', card: true }, { deg: 195, text: '195' }, { deg: 210, text: '210' },
  { deg: 225, text: 'SW', card: true }, { deg: 240, text: '240' }, { deg: 255, text: '255' },
  { deg: 270, text: 'W', card: true }, { deg: 285, text: '285' }, { deg: 300, text: '300' },
  { deg: 315, text: 'NW', card: true }, { deg: 330, text: '330' }, { deg: 345, text: '345' },
];
const TICK_PX = 36;
const CYCLE_PX = COMPASS_LABELS.length * TICK_PX;

export class Hud {
  constructor() {
    this.el = $('hud');
    this.cross = $('crosshair');
    this.hitEl = $('hitmarker');
    this.reloadBar = $('reloadbar');
    this.reloadFill = this.reloadBar.firstElementChild;
    this.vig = $('vignette');
    this.dmgDir = $('dmgdir');
    this.promptEl = $('prompt');
    this.toastEl = $('toast');
    this.feedEl = $('feed');
    this.healthFill = $('healthfill');
    this.healthBar = this.healthFill.parentElement;
    this.epFill = $('epfill');
    this.ammoEl = $('ammo');
    this.matsEl = $('mats');
    this.zoneWarn = $('zonewarn');
    this.zoneInfo = $('zoneinfo');
    this.glooCountEl = $('gloocount');
    this.glooBtn = $('gloobtn');
    this.fireBtn = $('firebtn');
    this.scopeBtn = $('scopebtn');
    this.scopeBtnLabel = $('scopebtnlabel');
    this.scopeBadge = $('scope-badge');
    this.runBtn = $('runbtn');
    this.jumpBtn = $('jumpbtn');
    this.crouchBtn = $('crouchbtn');
    this.wpMainIcon = $('wp-main-icon');
    this.compassTrack = $('compass-track');
    this.killBannerEl = $('kill-banner');
    this.kbHeadSvg = $('kb-head-svg');
    this.kbBodySvg = $('kb-body-svg');
    this.kbTitle = $('kb-title');
    this.kbSub = $('kb-sub');
    this.editorBar = $('hud-editor-bar');
    this.csBoard = $('cs-board');
    this.csShop = $('cs-shop');
    this.csShopGrid = $('cs-shop-grid');
    this.trainingBar = $('training-bar');
    this.roundBanner = $('round-banner');
    this.roundBannerText = $('round-banner-text');

    this.map = $('minimap').getContext('2d');
    this.mapBg = null;
    this.hitT = 0; this.vigT = 0; this.dirT = 0; this.toastT = 0; this.dirAngle = 0;
    this.kbT = 0;
    this.mapT = 0;
    this.promptText = '';
    this.last = {};
    this.nodes = {};
    this.editing = false;
    this.savedLayout = this.loadLayout();

    this.initCompass();
    this.applyLayout(this.savedLayout);
    this.initCustomizer();
  }

  initCompass() {
    let html = '';
    for (let rep = 0; rep < 3; rep++) {
      for (const item of COMPASS_LABELS) {
        html += `<span class="cmp-tick${item.card ? ' card' : ''}">${item.text}</span>`;
      }
    }
    this.compassTrack.innerHTML = html;
  }

  loadLayout() {
    try {
      const raw = localStorage.getItem(HUD_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  applyLayout(layout) {
    const items = document.querySelectorAll('[data-hud-item]');
    items.forEach((el) => {
      const key = el.dataset.hudItem;
      const pos = layout && layout[key];
      if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
        el.style.setProperty('--hx', pos.x.toFixed(1) + '%');
        el.style.setProperty('--hy', pos.y.toFixed(1) + '%');
      } else {
        el.style.removeProperty('--hx');
        el.style.removeProperty('--hy');
      }
    });
  }

  initCustomizer() {
    this.draftLayout = { ...this.savedLayout };
    const items = document.querySelectorAll('[data-hud-item]');
    items.forEach((el) => {
      let dragId = null;
      el.addEventListener('pointerdown', (e) => {
        if (!this.editing) return;
        e.preventDefault();
        e.stopPropagation();
        dragId = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch {}
      });
      el.addEventListener('pointermove', (e) => {
        if (!this.editing || dragId !== e.pointerId) return;
        const clamped = clampHudPos((e.clientX / innerWidth) * 100, (e.clientY / innerHeight) * 100);
        this.draftLayout[el.dataset.hudItem] = clamped;
        el.style.setProperty('--hx', clamped.x.toFixed(1) + '%');
        el.style.setProperty('--hy', clamped.y.toFixed(1) + '%');
      });
      const stopDrag = (e) => {
        if (dragId === e.pointerId) dragId = null;
      };
      el.addEventListener('pointerup', stopDrag);
      el.addEventListener('pointercancel', stopDrag);
    });
  }

  openEditor() {
    this.editing = true;
    this.draftLayout = JSON.parse(JSON.stringify(this.savedLayout));
    this.el.classList.add('editing');
    this.editorBar.classList.remove('hidden');
  }

  saveEditor() {
    this.savedLayout = JSON.parse(JSON.stringify(this.draftLayout));
    try { localStorage.setItem(HUD_STORAGE_KEY, JSON.stringify(this.savedLayout)); } catch {}
    this.closeEditor(true);
    this.toast('HUD layout saved');
  }

  resetEditor() {
    this.draftLayout = {};
    this.savedLayout = {};
    try { localStorage.removeItem(HUD_STORAGE_KEY); } catch {}
    this.applyLayout({});
    this.toast('HUD reset');
  }

  closeEditor(keepDraft = false) {
    this.editing = false;
    if (!keepDraft) this.applyLayout(this.savedLayout);
    this.el.classList.remove('editing');
    this.editorBar.classList.add('hidden');
  }

  syncWeaponSlots(game) {
    const slots = $('slots');
    slots.innerHTML = '';
    const p = game.player;
    const reserve = getReserveWeaponSlots(p.weapons, p.slot);
    slots.style.gridTemplateColumns = `repeat(${Math.max(1, reserve.length)}, 1fr)`;
    this.slotIndices = [];
    reserve.forEach(({ weapon: w, slotIndex }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot hud-btn';
      btn.dataset.slot = String(slotIndex);
      btn.setAttribute('aria-label', `Select ${w.def.name}`);
      const iconKey = w.def.model || w.def.id || w.def.kind;
      btn.innerHTML = `${renderWeaponIconMarkup(iconKey)}<div class="slot-meta"><span>${w.def.short}</span><b class="slot-res">${w.def.melee ? '∞' : w.mag + w.reserve}</b></div>`;
      btn.addEventListener('pointerdown', (e) => {
        if (this.editing) return;
        e.preventDefault();
        e.stopPropagation();
        game.player.selectSlot(slotIndex);
      });
      slots.appendChild(btn);
      this.slotIndices.push(slotIndex);
    });
    this.slotEls = [...slots.children];
    this.slotResEls = this.slotEls.map((s) => s.querySelector('.slot-res'));
    this.last._slotSig = p.weapons.map((w) => w.def.id).join(',') + ':' + p.slot;
    for (let i = 0; i < 6; i++) delete this.last['_sr' + i];
  }

  renderCsShop() {
    const g = this.game;
    if (!g || !g.csRank) return;
    const p = g.player;
    const buyOn = g.csRank.isBuyPhase();
    const cash = p.csCash || 0;
    this.set('cs-shop-cash', `$${cash}`);
    const secs = Math.max(0, Math.ceil(g.csRank.buyTimer));
    this.set('cs-shop-timer', buyOn ? `RED BOX DROPS IN 0:${String(secs).padStart(2, '0')}` : 'COMBAT ACTIVE');

    const btns = this.csShopGrid.children;
    for (let i = 0; i < CS_CATALOG.length && i < btns.length; i++) {
      const item = CS_CATALOG[i];
      const btn = btns[i];
      const ownedWeapon = item.type === 'weapon' && p.weapons.some((w) => w.def.id === item.weaponId);
      const maxGloo = item.type === 'gloo' && (p.glooCount || 0) >= item.max;
      const hasVest = item.type === 'vest' && (p.shield || 0) >= item.shield;
      const owned = ownedWeapon || hasVest || maxGloo;
      btn.classList.toggle('owned', owned);
      btn.disabled = !buyOn || cash < item.cost || maxGloo || hasVest;
      const st = btn.querySelector('.cs-item-state');
      if (st) {
        st.textContent = maxGloo ? 'MAX' : ownedWeapon || hasVest ? 'EQUIPPED' : '';
      }
      const act = btn.querySelector('.cs-item-foot em');
      if (act) {
        act.textContent = maxGloo ? 'FULL' : ownedWeapon ? 'REFILL' : hasVest ? 'ACTIVE' : 'BUY';
      }
    }
  }

  start(game) {
    this.game = game;
    this.el.classList.remove('hidden', 'scoped', 'scope-locked', 'editing');
    $('buildbar').classList.toggle('hidden', game.mode !== 'build');
    this.csBoard.classList.toggle('hidden', game.mode !== 'csrank');
    this.trainingBar.classList.toggle('hidden', game.mode !== 'training');
    this.zoneInfo.classList.toggle('hidden', game.mode === 'csrank' || game.mode === 'training');
    this.csShop.classList.add('hidden');
    this.roundBanner.classList.add('hidden');
    this.killBannerEl.classList.add('hidden');
    this.feedEl.innerHTML = '';
    this.last = {};
    this.hitT = this.vigT = this.dirT = this.toastT = this.kbT = 0;
    this.mapT = 1;

    this.syncWeaponSlots(game);

    const wpMain = $('wp-main');
    wpMain.onclick = (e) => {
      if (this.editing) return;
      e.stopPropagation();
      game.player.startReload();
    };

    if (game.mode === 'csrank') {
      this.csShopGrid.innerHTML = '';
      const CAT_LABELS = { smg: 'SMG', ump: 'SMG', shotgun: 'SHOTGUN', rifle: 'AR RIFLE', xm8: 'AR RIFLE', pistol: 'SIDEARM', deagle: 'PISTOL', gloo: 'TACTICAL', vest2: 'ARMOR', vest3: 'ARMOR' };
      const EXTRA_SVGS = {
        gloo: '<svg viewBox="0 0 36 18"><rect x="4" y="3" width="28" height="12" rx="3" fill="currentColor" opacity="0.88"/><path d="M12 3v12M24 3v12" stroke="#0b1220" stroke-width="2"/></svg>',
        vest: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 3h10l3 5-2 2v11H6V10L4 8l3-5zm2 3l-1.5 2.5L9 10v9h6v-9l1.5-1.5L15 6H9z"/></svg>',
      };
      CS_CATALOG.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cs-item hud-btn';
        btn.dataset.csItem = item.id;
        const iconSvg = item.type === 'weapon' ? renderWeaponIconMarkup(item.weaponId || item.id) : (EXTRA_SVGS[item.type] || '');
        const cat = CAT_LABELS[item.id] || item.type.toUpperCase();
        btn.innerHTML = `
          <div class="cs-item-top"><span class="cs-item-cat">${cat}</span><span class="cs-item-state"></span></div>
          <div class="cs-item-body">
            <div class="cs-item-ico">${iconSvg}</div>
            <div class="cs-item-meta"><strong>${item.name}</strong><span>${item.tag}</span></div>
          </div>
          <div class="cs-item-foot"><b class="tabular">$${item.cost}</b><em>BUY</em></div>
        `;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!game.csRank) return;
          const res = game.csRank.buyItem(game.player, item.id);
          if (res.ok) {
            this.syncWeaponSlots(game);
            this.set('shieldnum', Math.ceil(game.player.shield));
            this.set('gloocount', Number.isFinite(game.player.glooCount) ? String(game.player.glooCount) : '∞');
            this.set('cs-cash', `$${game.player.csCash}`);
            this.renderCsShop();
            this.toast(`Bought ${item.name}`);
            game.sfx.pick?.();
          } else {
            this.toast(res.reason || 'Unavailable');
          }
        });
        this.csShopGrid.appendChild(btn);
      });
      $('cs-store-btn').onclick = (e) => {
        e.stopPropagation();
        if (!game.csRank) return;
        const open = game.csRank.toggleShop();
        if (open) game.onShopOpened?.();
        else game.onShopClosed?.();
      };
      $('cs-shop-close').onclick = (e) => {
        e.stopPropagation();
        if (!game.csRank) return;
        game.csRank.toggleShop(false);
        game.onShopClosed?.();
      };
      this.renderCsShop();
    }

    if (game.mode === 'training') {
      document.querySelectorAll('[data-train-weapon]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const wid = btn.dataset.trainWeapon;
          if (wid && game.player.equipWeapon(wid, { select: true })) {
            this.syncWeaponSlots(game);
            this.toast(`Equipped ${game.player.weapon.def.name}`);
            game.sfx.pick?.();
          }
        };
      });
      $('train-reset-bots').onclick = (e) => {
        e.stopPropagation();
        for (const bot of game.bots) bot.resetDummy?.();
        this.toast('Target Bots Reset');
      };
      $('train-clear-gloo').onclick = (e) => {
        e.stopPropagation();
        if (game.gloo) game.gloo.clearAll();
        this.toast('Gloo Walls Cleared');
      };
    }

    this.pieceEls = [...document.querySelectorAll('#buildbar .piece')];
    $('keys').innerHTML = game.mode === 'build'
      ? '1-4 Weapons/Fist · T Turbo Run · Shift Sprint · Right-Click Scope · G Gloo · Q/F/Z Build'
      : game.mode === 'csrank'
      ? 'B Store · 1-4 Weapons/Fist · T Turbo Run · Right-Click Scope · G Gloo · Drag Up Headshot'
      : game.mode === 'training'
      ? 'Training Ground · 1-4 Weapons/Fist · G Unlimited Gloo (∞) · Fire near Bot to Lock Aim'
      : '1-4 Weapons/Fist · T Turbo Run · Shift Sprint · Right-Click Scope · G Gloo · Drag Up Headshot';
    this.bakeMap(game.world);
  }

  hide() { this.el.classList.add('hidden'); }

  set(id, value) {
    if (this.last[id] === value) return;
    this.last[id] = value;
    (this.nodes[id] || (this.nodes[id] = $(id))).textContent = value;
  }

  bakeMap(world) {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const half = world.arenaHalf || ARENA;
    const g = c.getContext('2d'), k = 160 / (half * 2);
    g.fillStyle = world.triMesh ? '#4b5a42' : '#6d4d42';
    g.fillRect(0, 0, 160, 160);
    if (world.triMesh && world.triMesh.tris) {
      g.fillStyle = 'rgba(220, 212, 198, 0.45)';
      const tris = world.triMesh.tris;
      const step = Math.max(1, Math.floor(tris.length / 4500));
      for (let i = 0; i < tris.length; i += step) {
        const t = tris[i];
        if (Math.abs(t.ny) > 0.72) continue;
        g.fillRect((t.minX + half) * k, (t.minZ + half) * k, Math.max(1.2, (t.maxX - t.minX) * k), Math.max(1.2, (t.maxZ - t.minZ) * k));
      }
    }
    for (const b of world.boxes) {
      if (b.piece || b.gloo || b.max.y > 30) continue;
      g.fillStyle = b.max.y >= 2.5 ? '#2a1d2c' : '#4a3438';
      g.fillRect((b.min.x + half) * k, (b.min.z + half) * k, Math.max(1.5, (b.max.x - b.min.x) * k), Math.max(1.5, (b.max.z - b.min.z) * k));
    }
    this.mapBg = c;
  }

  hitmarker(head, kill) {
    this.hitT = kill ? 0.36 : 0.18;
    this.hitEl.className = kill ? 'kill' : head ? 'head' : '';
  }

  killBanner(head, victimName, weaponName) {
    this.kbT = 2.4;
    this.killBannerEl.classList.remove('hidden', 'head', 'body');
    this.killBannerEl.classList.add(head ? 'head' : 'body');
    this.kbHeadSvg.classList.toggle('hidden', !head);
    this.kbBodySvg.classList.toggle('hidden', head);
    this.kbTitle.textContent = head ? 'HEADSHOT' : 'ELIMINATED';
    this.kbSub.textContent = `${victimName} · ${weaponName}`;
    this.killBannerEl.style.animation = 'none';
    void this.killBannerEl.offsetWidth;
    this.killBannerEl.style.animation = '';
  }

  hurt(amount, angle) {
    this.vigT = Math.min(1, this.vigT + 0.35 + amount * 0.012);
    if (angle !== null) { this.dirT = 1; this.dirAngle = angle; }
  }

  prompt(html) {
    if (html === this.promptText) return;
    this.promptText = html;
    if (html) this.promptEl.innerHTML = html;
    this.promptEl.classList.toggle('on', !!html);
  }

  toast(text) {
    this.toastEl.textContent = text;
    this.toastT = 1.6;
  }

  feed(html, mine) {
    const d = document.createElement('div');
    d.innerHTML = html;
    if (mine) d.className = 'me';
    this.feedEl.prepend(d);
    while (this.feedEl.children.length > 5) this.feedEl.lastChild.remove();
    setTimeout(() => d.remove(), 6000);
  }

  update(dt) {
    const g = this.game, p = g.player, w = p.weapon;
    const maxHp = p.maxHealth || 200;
    const maxEp = p.maxEp || 200;
    const hp = Math.ceil(Math.max(0, p.health));
    const ep = Math.ceil(Math.max(0, p.ep ?? 200));
    const sh = Math.ceil(p.shield);

    this.set('healthnum', `HP ${hp}/${maxHp}`);
    this.set('epnum', `EP ${ep}/${maxEp}`);
    this.set('shieldnum', sh);

    if (this.last._hpW !== hp) {
      this.last._hpW = hp;
      this.healthFill.style.width = ((Math.max(0, p.health) / maxHp) * 100).toFixed(1) + '%';
      this.healthBar.classList.toggle('low', p.health <= 55);
    }
    if (this.last._epW !== ep) {
      this.last._epW = ep;
      this.epFill.style.width = ((Math.max(0, p.ep ?? 0) / maxEp) * 100).toFixed(1) + '%';
    }

    if (w.def.melee) {
      this.set('ammomag', 'FIST');
      this.set('ammores', ' MELEE');
      if (this.last._empty !== false) {
        this.last._empty = false;
        this.ammoEl.classList.toggle('empty', false);
      }
    } else {
      this.set('ammomag', w.mag);
      this.set('ammores', '/' + w.reserve);
      if (this.last._empty !== (w.mag === 0)) {
        this.last._empty = (w.mag === 0);
        this.ammoEl.classList.toggle('empty', w.mag === 0);
      }
    }
    const slotSig = p.weapons.map((wp) => wp.def.id).join(',') + ':' + p.slot;
    if (this.last._slotSig !== slotSig) {
      this.syncWeaponSlots(g);
    }

    this.set('weaponname', p.glooSelected ? 'Gloo Wall (Fire to Place)' : p.buildType ? 'Build Mode' : w.def.name);
    if (this.last._slot !== p.slot || this.last._bMode !== !!p.buildType || this.last._gSel !== !!p.glooSelected || !this.wpMainIcon.innerHTML) {
      this.last._slot = p.slot;
      this.last._bMode = !!p.buildType;
      this.last._gSel = !!p.glooSelected;
      this.wpMainIcon.innerHTML = renderWeaponIconMarkup(w.def.model || w.def.id || w.def.kind);
      this.glooBtn.classList.toggle('armed', !!p.glooSelected);
      this.scopeBtn.classList.toggle('disabled', !w.def.hasScope);
      const lbl = w.def.scopeLabel || '2X';
      if (this.scopeBtnLabel) this.scopeBtnLabel.textContent = lbl;
      if (this.scopeBadge) this.scopeBadge.textContent = lbl;
    }
    for (let i = 0; i < this.slotResEls.length; i++) {
      const slotIdx = this.slotIndices ? this.slotIndices[i] : i;
      const sw = p.weapons[slotIdx];
      if (!sw) continue;
      const tot = sw.def.melee ? '∞' : String(sw.mag + sw.reserve);
      if (this.last['_sr' + i] !== tot) {
        this.last['_sr' + i] = tot;
        this.slotResEls[i].textContent = tot;
      }
    }

    this.set('alive', g.aliveCount);
    this.set('kills', p.kills);
    const glooLabel = Number.isFinite(p.glooCount) ? String(p.glooCount) : '∞';
    this.set('gloocount', glooLabel);

    if (g.csRank) {
      const cs = g.csRank;
      this.set('cs-blue-score', cs.scores[0]);
      this.set('cs-red-score', cs.scores[1]);
      this.set('cs-blue-alive', cs.teamAlive(0));
      this.set('cs-red-alive', cs.teamAlive(1));
      this.set('cs-cash', `$${p.csCash || 0}`);
      const phaseTxt = cs.phase === 'buy' ? `R${cs.round} · BUY` : cs.phase === 'roundend' ? `R${cs.round} · END` : `R${cs.round} · FIGHT`;
      this.set('cs-round-label', phaseTxt);
      const tVal = cs.phase === 'buy' ? Math.max(0, Math.ceil(cs.buyTimer)) : Math.max(0, Math.floor(cs.combatTimer));
      this.set('cs-timer', `${Math.floor(tVal / 60)}:${String(tVal % 60).padStart(2, '0')}`);

      const showShop = cs.shopOpen && cs.isBuyPhase() && !this.editing;
      if (this.last._csShop !== showShop) {
        this.last._csShop = showShop;
        this.csShop.classList.toggle('hidden', !showShop);
      }
      if (showShop) this.renderCsShop();

      const showBanner = cs.bannerT > 0 && !!cs.bannerText;
      if (this.last._csBanner !== showBanner || this.last._csBannerTxt !== cs.bannerText) {
        this.last._csBanner = showBanner;
        this.last._csBannerTxt = cs.bannerText;
        this.roundBanner.classList.toggle('hidden', !showBanner);
        this.roundBanner.classList.remove('win', 'lose');
        if (cs.bannerTone === 'win' || cs.bannerTone === 'lose') this.roundBanner.classList.add(cs.bannerTone);
        this.roundBannerText.textContent = cs.bannerText;
      }
    }

    if (g.mode === 'build') {
      this.set('matsnum', p.mats);
      this.matsEl.classList.toggle('low', p.mats < 10);
      if (this.last._bType !== p.buildType) {
        this.last._bType = p.buildType;
        for (let i = 0; i < this.pieceEls.length; i++) {
          this.pieceEls[i].classList.toggle('on', this.pieceEls[i].dataset.type === p.buildType);
        }
      }
    }

    const locked = !!p.aimOnBody && !p.buildType && !p.glooSelected && !w.def.melee;
    const headLock = locked && !!p.aimTarget && !!p.aimHeadLock;
    const scoped = !!p.ads && !p.buildType && !p.glooSelected;

    if (this.last._scoped !== scoped) {
      this.last._scoped = scoped;
      this.el.classList.toggle('scoped', scoped);
      this.scopeBtn.classList.toggle('active', scoped);
    }
    if (this.last._scopeLocked !== (scoped && locked)) {
      this.last._scopeLocked = scoped && locked;
      this.el.classList.toggle('scope-locked', scoped && locked);
    }
    const turboActive = !!(p.turboMode || p.sprintLocked);
    if (this.last._sprintBtn !== turboActive) {
      this.last._sprintBtn = turboActive;
      this.runBtn.classList.toggle('active', turboActive);
    }
    if (this.last._crouchBtn !== (p.crouching || p.sliding)) {
      this.last._crouchBtn = p.crouching || p.sliding;
      this.crouchBtn.classList.toggle('active', p.crouching || p.sliding);
    }
    const canVault = !!(p.vaultTarget || p.vault?.active);
    if (this.last._vaultBtn !== canVault) {
      this.last._vaultBtn = canVault;
      this.jumpBtn.classList.toggle('vault', canVault);
      this.jumpBtn.title = canVault ? 'Vault Window (Space)' : 'Jump (Space)';
    }

    if (this.last._bCross !== (!!p.buildType || !!p.glooSelected)) {
      this.last._bCross = !!p.buildType || !!p.glooSelected;
      this.cross.classList.toggle('build', !!p.buildType || !!p.glooSelected);
    }
    if (this.last._locked !== locked) {
      this.last._locked = locked;
      this.cross.classList.toggle('locked', locked);
    }
    if (this.last._headLock !== headLock) {
      this.last._headLock = headLock;
      this.cross.classList.toggle('headlock', headLock);
    }
    const reticleScale = clampScale(0.74 + p.spread * 0.22);
    if (this.last._rScale !== reticleScale) {
      this.last._rScale = reticleScale;
      this.cross.style.setProperty('--scale', reticleScale);
    }

    // Compass (only mutate DOM when offset changes noticeably)
    const deg = (((-p.yaw * 180 / Math.PI) % 360) + 360) % 360;
    const compassW = this._compassW || (this._compassW = this.compassTrack.parentElement.clientWidth || 320);
    const offset = Math.round((compassW * 0.5 - (CYCLE_PX + (deg / 360) * CYCLE_PX) - TICK_PX * 0.5) * 2) * 0.5;
    if (this.last._cmp !== offset) {
      this.last._cmp = offset;
      this.compassTrack.style.transform = `translate3d(${offset}px, 0, 0)`;
    }

    if (this.kbT > 0) {
      this.kbT -= dt;
      if (this.kbT <= 0) this.killBannerEl.classList.add('hidden');
    }

    if (this.hitT > 0) {
      this.hitT = Math.max(0, this.hitT - dt);
      this.hitEl.style.opacity = String(Math.min(1, this.hitT * 8));
    }
    if (p.reloading && !p.buildType) {
      this.reloadBar.style.opacity = '1';
      this.reloadFill.style.width = ((100 * p.reloadT / w.def.reload).toFixed(1)) + '%';
    } else if (this.last._reloading) {
      this.reloadBar.style.opacity = '0';
    }
    this.last._reloading = p.reloading && !p.buildType;

    // Damage vignette & indicator
    if (this.vigT > 0 || p.health <= 55) {
      this.vigT = Math.max(0, this.vigT - dt * 1.4);
      const low = p.alive && p.health <= 55 ? 0.24 + 0.1 * Math.sin(performance.now() * 0.006) : 0;
      this.vig.style.opacity = String(Math.max(this.vigT, low));
    }
    if (this.dirT > 0) {
      this.dirT = Math.max(0, this.dirT - dt * 1.2);
      this.dmgDir.style.opacity = String(this.dirT);
      if (this.dirT > 0) this.dmgDir.style.transform = `rotate(${this.dirAngle}rad)`;
    }

    if (this.toastT > 0) {
      this.toastT = Math.max(0, this.toastT - dt);
      this.toastEl.style.opacity = String(Math.min(1, this.toastT * 2));
    }

    // Zone
    const z = g.zone, out = p.alive && z.outside(p.body.x, p.body.z);
    if (this.last._out !== out) {
      this.last._out = out;
      this.zoneWarn.classList.toggle('on', out);
    }
    if (this.last._closing !== z.closing) {
      this.last._closing = z.closing;
      this.zoneInfo.classList.toggle('closing', z.closing);
    }
    this.set('zonelabel', z.done ? 'Zone Closed' : z.closing ? 'Safe Zone shrinking' : 'Safe Zone in');
    const s = Math.max(0, Math.ceil(z.timer));
    const timeStr = z.done ? '0:00' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    this.set('zonetime', z.done ? '' : timeStr);
    this.set('map-label', timeStr);

    this.mapT += dt;
    if (this.mapT >= 0.1) {
      this.mapT = 0;
      this.drawMap();
    }
  }

  drawMap() {
    const g = this.game, c = this.map, half = g.world.arenaHalf || ARENA, k = 160 / (half * 2), p = g.player, z = g.zone;
    c.drawImage(this.mapBg, 0, 0);
    if (g.build) {
      c.fillStyle = '#b48cff';
      for (const pc of g.build.pieces.values()) c.fillRect((pc.mesh.position.x + half) * k - 1.5, (pc.mesh.position.z + half) * k - 1.5, 3, 3);
    }
    if (g.gloo && g.gloo.walls.length) {
      c.fillStyle = '#4fd2ff';
      for (const gw of g.gloo.walls) c.fillRect((gw.mesh.position.x + half) * k - 2, (gw.mesh.position.z + half) * k - 2, 4, 4);
    }
    c.fillStyle = '#ffb347';
    for (const pod of g.items.pods) if (!pod.open) c.fillRect((pod.x + half) * k - 1.5, (pod.z + half) * k - 1.5, 3, 3);
    c.save();
    c.beginPath();
    c.rect(0, 0, 160, 160);
    c.arc((z.x + half) * k, (z.z + half) * k, Math.max(0.5, z.radius * k), 0, Math.PI * 2, true);
    c.fillStyle = 'rgba(255,70,40,0.35)';
    c.fill('evenodd');
    c.restore();
    c.strokeStyle = '#ffb08a'; c.lineWidth = 1.5;
    c.beginPath(); c.arc((z.x + half) * k, (z.z + half) * k, Math.max(0.5, z.radius * k), 0, Math.PI * 2); c.stroke();
    if (!z.done) {
      c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 1; c.setLineDash([3, 3]);
      c.beginPath(); c.arc((z.x + half) * k, (z.z + half) * k, Math.max(0.5, z.nextRadius * k), 0, Math.PI * 2); c.stroke();
      c.setLineDash([]);
    }
    c.save();
    c.translate((p.body.x + half) * k, (p.body.z + half) * k);
    c.rotate(-p.yaw);
    c.fillStyle = '#2de2c8'; c.strokeStyle = '#06241f'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, -6); c.lineTo(4.5, 5); c.lineTo(0, 2.5); c.lineTo(-4.5, 5); c.closePath();
    c.fill(); c.stroke();
    c.restore();
  }
}

function clampScale(v) {
  return (v < 0.72 ? 0.72 : v > 1.75 ? 1.75 : v).toFixed(2);
}
