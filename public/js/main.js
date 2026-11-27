// ANILLO CERO — fast offline asset preloader, clean Free Fire video lobby + 3D character,
// Dress / Luck Royale / Event / Arsenal / Settings / Map Select, and main game loop.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { GLTFExporter } from '../vendor/exporters/GLTFExporter.js';
import { Input } from './input.js';
import { World, buildArena, buildGlbArena, buildTrainingArena, buildSampleCompoundGroup, preloadClockTowerMap } from './world.js';
import { BuildSystem } from './build.js';
import { GlooSystem } from './gloowall.js';
import { Character, preloadCharacterModel, preloadWeaponModels, makeGun } from './character.js';
import { Player } from './player.js';
import { Bot } from './bots.js';
import { Items } from './items.js';
import { Zone } from './zone.js';
import { FX } from './fx.js';
import { Hud } from './hud.js';
import { Sfx } from './audio.js';
import { WEAPONS, ORDER } from './weapons.js';
import { CsRankManager } from './csrank.js';
import {
  TEAM_MODES,
  STORE_ITEMS,
  ROYALE_MACHINES,
  DAILY_REWARDS,
  ELITE_PASS_TIERS,
  createInitialLobbyState,
  setTeamMode,
  inviteFriendToGroup,
  removeFriendFromGroup,
  levelUpCharacter,
  toggleFavoriteCharacter,
  likeProfile,
  buyStoreItem,
  resolveRoyaleSpin,
  claimDailyDay,
  redeemPromoCode,
  claimPassTier,
  claimMailReward,
  acceptFriendRequest,
  addFriendByName,
  postChatMessage,
} from './lobby.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const params = new URLSearchParams(location.search);
const NO_LOCK = params.has('nolock');
const AUTO_START = params.has('autostart');

const isSoftwareGl = (() => {
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) return true;
  const ext = probe.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
  const gpu = String(probe.getParameter(param));
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
})();

const isTouchDevice =
  typeof window !== 'undefined' &&
  (matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0));

const renderer = new THREE.WebGLRenderer({
  canvas,
  alpha: true,
  antialias: !isSoftwareGl && !isTouchDevice,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(isSoftwareGl ? 1 : isTouchDevice ? 1 : Math.min(window.devicePixelRatio || 1, 1.35));
renderer.shadowMap.enabled = false;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.setClearColor(0x000000, 0);

const input = new Input();
input.freeLook = NO_LOCK || isTouchDevice;
const hud = new Hud();
input.bindHudControls({
  fireBtn: $('firebtn'),
  fireThumbEl: $('firethumb'),
  leftFireBtn: $('leftfirebtn'),
  glooBtn: $('gloobtn'),
  jumpBtn: $('jumpbtn'),
  crouchBtn: $('crouchbtn'),
  scopeBtn: $('scopebtn'),
  runBtn: $('runbtn'),
  reloadBtn: $('reloadbtn'),
  joystickEl: $('joystick'),
  joyThumbEl: $('joythumb'),
});
const sfx = new Sfx();
const SUN_DIR = new THREE.Vector3(0.55, 0.62, 0.35).normalize();

const SETTINGS_KEY = 'anillo_cero_settings_v2';
const defaultSettings = {
  sens: 1.0,
  redDot: 1.5,
  scopeSens: 1.0,
  scope4x: 1.85,
  sniperSens: 1.6,
  freeCam: 1.4,
  preset: 'default',
  volume: 0.7,
  aimLock: true,
  leftFire: true,
  quickSwitch: true,
  graphics: 'standard',
  highFps: true,
  dmgNums: true,
  sfxOn: true,
};
window.__ffSettings = (() => {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...defaultSettings, ...JSON.parse(raw) } : { ...defaultSettings };
  } catch {
    return { ...defaultSettings };
  }
})();

function computeTargetDpr(gfx) {
  if (isSoftwareGl) return 1;
  if (isTouchDevice) {
    return gfx === 'smooth' ? 0.78 : gfx === 'ultra' ? 1.15 : 1.0;
  }
  return gfx === 'smooth' ? 0.85 : gfx === 'ultra' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1.0;
}

function applyRuntimeSettings() {
  const s = window.__ffSettings;
  const gfx = s.graphics || 'standard';
  renderer.setPixelRatio(computeTargetDpr(gfx));
  renderer.setSize(innerWidth, innerHeight, false);
  const sfxOn = s.sfxOn !== false;
  const spkActive = $('lb-spk-btn')?.classList.contains('active') ?? true;
  sfx.setVolume(sfxOn && spkActive ? (s.volume ?? 0.7) : 0);
  $('leftfirebtn')?.classList.toggle('hidden', s.leftFire === false);
}

const SKINS = [
  { id: 'cyan', name: 'Cyber Cyan', tag: 'Default Suit', unlocked: true, img: './assets/ui/char_moco.jpg', swatch: 'linear-gradient(90deg, #e9e4ee, #2de2c8)', palette: { body: 0xe9e4ee, accent: 0x2de2c8, visor: 0xa8fff2 } },
  { id: 'crimson', name: 'Crimson Viper', tag: 'Assault Suit', unlocked: true, img: './assets/ui/char_hayato.jpg', swatch: 'linear-gradient(90deg, #2b2434, #ff2b3a)', palette: { body: 0x2b2434, accent: 0xff2b3a, visor: 0xffd27a } },
  { id: 'gold', name: 'Booyah Gold', tag: 'Grandmaster', unlocked: true, img: './assets/ui/char_kelly.jpg', swatch: 'linear-gradient(90deg, #1e202c, #ffb32c)', palette: { body: 0x1e202c, accent: 0xffb32c, visor: 0xffe680 } },
  { id: 'violet', name: 'Shadow Cobra', tag: 'Night Ops', unlocked: true, img: './assets/ui/char_alok.jpg', swatch: 'linear-gradient(90deg, #342654, #9b6bff)', palette: { body: 0x342654, accent: 0x9b6bff, visor: 0x7ef2ff } },
  { id: 'inferno', name: 'Red Criminal', tag: 'Luck Royale', unlocked: false, img: './assets/ui/royale_banner.jpg', swatch: 'linear-gradient(90deg, #4b0b12, #ff3b3b)', palette: { body: 0x4b0b12, accent: 0xff3b3b, visor: 0xffffff } },
  { id: 'arctic', name: 'Arctic Angel', tag: 'Luck Royale', unlocked: false, img: './assets/ui/char_moco.jpg', swatch: 'linear-gradient(90deg, #cbd5e1, #38bdf8)', palette: { body: 0xdbeafe, accent: 0x38bdf8, visor: 0x0f172a } },
];

const MAP_THUMBS = {
  clocktower: './assets/aistudio/free-fire-battlegrounds-20497-1_6efbe62e.jpg',
  peak: './assets/aistudio/maxresdefault_bc8d1121.jpg',
  compound: './assets/aistudio/free-fire-battlegrounds-20497-1_6efbe62e.jpg',
  military: './assets/aistudio/unnamed_e582664b.webp',
  glb: './assets/aistudio/images__2__67e00210.jpg',
};

let activeSkinId = 'cyan';
const urlMap = params.get('map');
let selectedMapId = (urlMap === 'military' || urlMap === 'compound' || urlMap === 'peak' || urlMap === 'clocktower') ? urlMap : 'clocktower';
let clockTowerRoot = null;
let customGlbRoot = null;
let customGlbName = '';
const lobbyState = createInitialLobbyState();
let goldCount = lobbyState.gold;
let diamondCount = lobbyState.diamonds;
let ticketCount = lobbyState.tickets;
let eventClaimed = false;
let wheelAngle = 0;
let spinning = false;
const gltfLoader = new GLTFLoader();
const gltfExporter = new GLTFExporter();

function activeSkinPalette() {
  return (SKINS.find((s) => s.id === activeSkinId) || SKINS[0]).palette;
}

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN_DIR } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sun;
      void main(){
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 hor = vec3(1.0, 0.74, 0.52), mid = vec3(0.80, 0.36, 0.55), top = vec3(0.16, 0.10, 0.36);
        vec3 c = mix(hor, mid, smoothstep(0.0, 0.28, h));
        c = mix(c, top, smoothstep(0.2, 0.8, h));
        c = mix(c, hor * 0.92, smoothstep(0.0, -0.2, h));
        float s = max(dot(d, sun), 0.0);
        c += vec3(1.0, 0.85, 0.6) * pow(s, 220.0) * 1.5 + vec3(1.0, 0.55, 0.35) * pow(s, 8.0) * 0.28;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(700, 20, 12), mat);
  m.frustumCulled = false;
  return m;
}

// Single Shared 3D Studio Stage (Lobby + Profile + Store + Luck Royale + Character + Dress + Arsenal)
class LobbyScene {
  constructor() {
    this.t = 0;
    this.emoteT = 0;
    this.dragYaw = 0;
    this.stageMode = 'lobby';
    this.previewMode = 'character';
    this.showcaseGun = 'fist';
    this.squadChars = [];
    this.currentPaletteKey = '';
    const scene = this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 60);

    scene.add(new THREE.HemisphereLight(0xf6ede4, 0x3b2c26, 1.8));
    const key = new THREE.DirectionalLight(0xffe7c8, 2.4);
    key.position.set(6, 12, 9);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffb347, 1.3);
    rim.position.set(-7, 5, -6);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xcbe0ff, 0.75);
    fill.position.set(-4, 4, 7);
    scene.add(fill);

    // Sleek studio podium shown in 3D sub-screens (hidden in open lobby backdrop)
    this.podium = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.98, 0.08, 32),
      new THREE.MeshStandardMaterial({ color: 0x161d2f, metalness: 0.65, roughness: 0.38 })
    );
    base.position.y = -0.04;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 0.92, 36),
      new THREE.MeshBasicMaterial({ color: 0xffba00, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    this.podium.add(base, ring);
    this.podium.visible = false;
    scene.add(this.podium);

    this.weaponPreview = new THREE.Group();
    this.weaponPreview.visible = false;
    scene.add(this.weaponPreview);

    this.char = null;
    this.setSkin(activeSkinPalette());
    this.update(0.016);
  }

  setStageMode(mode) {
    this.stageMode = mode || 'lobby';
    this.dragYaw = 0;
    const isSub = this.stageMode !== 'lobby';
    this.podium.visible = isSub;
    for (const sc of this.squadChars) sc.root.visible = !isSub;
    if (!isSub && this.previewMode === 'weapon') {
      this.setPreviewTarget({ type: 'skin', palette: activeSkinPalette() });
    }
  }

  setSkin(palette) {
    const p = palette || activeSkinPalette();
    const pKey = `${p.body}_${p.accent}_${p.visor}`;
    if (this.char && this.currentPaletteKey === pKey) {
      this.char.root.visible = this.previewMode !== 'weapon';
      return;
    }
    this.currentPaletteKey = pKey;
    if (this.char) this.scene.remove(this.char.root);
    this.char = new Character(p);
    this.char.addGun('rifle');
    this.char.addGun('smg');
    this.char.addGun('pistol');
    this.char.setGun(this.showcaseGun);
    this.char.root.position.set(0, 0, 0);
    this.char.root.rotation.y = Math.PI + 0.18 + this.dragYaw;
    this.char.root.visible = this.previewMode !== 'weapon';
    this.scene.add(this.char.root);
  }

  setWeapon(gunKind) {
    this.showcaseGun = (gunKind === 'rifle' || gunKind === 'smg' || gunKind === 'pistol') ? gunKind : 'fist';
    if (this.char) this.char.setGun(this.showcaseGun);
  }

  renderNow() {
    if (typeof renderer !== 'undefined' && state === 'menu') {
      this.update(0);
      renderer.render(this.scene, this.camera);
    }
  }

  setPreviewTarget(target) {
    if (!target || target.type !== 'weapon') {
      this.previewMode = 'character';
      this.weaponPreview.visible = false;
      this.setSkin(target?.palette || activeSkinPalette());
      if (this.char) this.char.root.visible = true;
      this.renderNow();
      return;
    }
    this.previewMode = 'weapon';
    if (this.char) this.char.root.visible = false;
    while (this.weaponPreview.children.length > 0) {
      this.weaponPreview.remove(this.weaponPreview.children[0]);
    }
    const kind = target.gunKind === 'shotgun' ? 'shotgun' : target.gunKind === 'smg' ? 'smg' : target.gunKind === 'pistol' ? 'pistol' : 'rifle';
    const gun = makeGun(kind, target.accent ?? 0xffb32c);
    const previewScale = kind === 'pistol' ? 3.55 : kind === 'smg' ? 2.55 : 2.35;
    gun.scale.setScalar(previewScale);
    gun.rotation.y = Math.PI * 0.42;
    gun.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gun);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      gun.position.sub(center);
    }
    this.weaponPreview.add(gun);
    this.weaponPreview.position.set(0, 1.05, 0);
    this.weaponPreview.visible = true;
    this.renderNow();
  }

  setSquad(friends) {
    for (const sc of this.squadChars) this.scene.remove(sc.root);
    this.squadChars = [];
    const offsets = [
      { x: -0.96, z: -0.78, yaw: 0.12 },
      { x: 0.96, z: -0.78, yaw: -0.14 },
      { x: -1.78, z: -1.35, yaw: 0.24 },
    ];
    friends.slice(0, 3).forEach((fr, idx) => {
      const ch = new Character(fr.palette);
      ch.addGun('rifle');
      ch.setGun('rifle');
      ch.root.position.set(offsets[idx].x, 0, offsets[idx].z);
      ch.root.rotation.y = Math.PI + offsets[idx].yaw;
      ch.root.visible = this.stageMode === 'lobby';
      this.scene.add(ch.root);
      this.squadChars.push(ch);
    });
  }

  playEmote() {
    this.emoteT = 1.03;
  }

  update(dt) {
    this.t += dt;
    if (this.emoteT > 0) this.emoteT = Math.max(0, this.emoteT - dt);

    if (this.previewMode === 'weapon' && this.weaponPreview.visible) {
      this.weaponPreview.rotation.y = 0.55 + this.dragYaw + Math.sin(this.t * 0.85) * 0.28;
      this.weaponPreview.position.y = 0.98 + Math.sin(this.t * 1.8) * 0.04;
    } else if (this.char) {
      const useGlbEmote = this.char.hasGlb;
      const emoteSpin = !useGlbEmote && this.emoteT > 0 ? Math.sin((1 - this.emoteT / 1.03) * Math.PI) * Math.PI * 2 : 0;
      const emoteHop = !useGlbEmote && this.emoteT > 0 ? Math.abs(Math.sin((this.emoteT / 1.03) * Math.PI * 2)) * 0.2 : 0;

      this.char.root.position.y = emoteHop;
      this.char.root.rotation.y = Math.PI + 0.14 + this.dragYaw + Math.sin(this.t * 0.45) * 0.03 + emoteSpin;
      this.char.update(dt, {
        speed: 0, fwd: 0, strafe: 0, grounded: emoteHop < 0.04,
        crouch: false, slide: false, sprint: false, lobby: true, unarmed: this.showcaseGun === 'fist', emote: this.emoteT > 0,
        pitch: Math.sin(this.t * 0.65) * 0.025,
        kick: 0, reloadT: -1, build: false,
      });
    }

    if (this.stageMode === 'lobby') {
      for (let i = 0; i < this.squadChars.length; i++) {
        this.squadChars[i].update(dt, {
          speed: 0, fwd: 0, strafe: 0, grounded: true,
          crouch: false, slide: false, sprint: false, lobby: true, unarmed: false, emote: false,
          pitch: Math.sin(this.t * 0.55 + i) * 0.02,
          kick: 0, reloadT: -1, build: false,
        });
      }
    }

    const mobile = innerWidth <= 760;
    let camX = 0;
    let camY = 1.24;
    let lookY = 0.94;
    let camZ = mobile ? (this.squadChars.length > 0 ? 5.6 : 4.6) : (this.squadChars.length > 0 ? 4.35 : 3.85);

    if (this.stageMode === 'profile') {
      if (mobile) {
        camX = 0; camY = 1.18; lookY = 0.84; camZ = 4.55;
      } else {
        camX = 0.78; camY = 1.22; lookY = 0.95; camZ = 3.65;
      }
    } else if (this.stageMode === 'split3d') {
      if (mobile) {
        camX = 0; camY = 1.14; lookY = 0.78; camZ = 4.45;
      } else {
        camX = -0.74; camY = 1.16; lookY = 0.80; camZ = 3.75;
      }
    } else if (this.stageMode === 'character') {
      if (mobile) {
        camX = 0; camY = 1.15; lookY = 0.85; camZ = 4.4;
      } else {
        camX = -0.02; camY = 1.22; lookY = 0.93; camZ = 3.75;
      }
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(camX, lookY, 0);
  }
}

class Game {
  constructor(mode, mapId = 'clocktower', glbRoot = null) {
    this.mode = mode;
    this.mapId = mapId;
    this.input = input;
    this.hud = hud;
    this.sfx = sfx;
    this.time = 0;
    this.over = false;
    this.overT = 0;
    this.shadowAcc = 0;
    this.avgDt = 0.016;
    this.lowPerfStrikes = 0;
    this.lowPerfActive = isSoftwareGl;

    const scene = this.scene = new THREE.Scene();
    // Skip heavy per-fragment PMREM cubemap lookups during gameplay for ultra-smooth low-end laptop FPS
    scene.fog = new THREE.Fog(
      mapId === 'military' ? 0xd2dce8 : (mapId === 'peak' || mapId === 'clocktower') ? 0xd5e6f4 : 0xf0b890,
      mapId === 'clocktower' ? 115 : 95,
      mapId === 'clocktower' ? 480 : 380
    );
    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 820);
    this.sky = makeSky();
    scene.add(this.sky);
    scene.add(new THREE.HemisphereLight(0xcbe0ff, 0x7c6250, 1.38));
    const sun = this.sun = new THREE.DirectionalLight(0xffe1b8, 2.25);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.mapSize.set(512, 512);
    const sc = sun.shadow.camera;
    sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 210;
    sun.shadow.bias = -0.0007;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);

    this.world = new World(scene);
    if (mode === 'training') buildTrainingArena(this.world, scene);
    else if (mapId === 'glb' && glbRoot) buildGlbArena(this.world, scene, glbRoot, mode);
    else if (mapId === 'clocktower' && clockTowerRoot) buildGlbArena(this.world, scene, clockTowerRoot, mode, { fixedScale: 1.42 });
    else buildArena(this.world, scene, (Math.random() * 1e9) | 0, mode, mapId === 'military' ? 'military' : mapId === 'compound' ? 'compound' : 'peak');

    this.fx = new FX(scene, this.camera, $('floaters'));
    this.actors = [];
    this.build = mode === 'build' ? new BuildSystem(this) : null;
    this.gloo = new GlooSystem(this);
    this.csRank = null;

    const spawns = this.world.spawns;
    this.bots = [];
    if (mode === 'training') {
      this.player = new Player(this, spawns[0], activeSkinPalette());
      this.player.team = 0;
      this.actors.push(this.player);
      const targets = this.world.trainingTargets || spawns.slice(1, 3);
      for (let i = 0; i < targets.length; i++) {
        const tg = targets[i];
        const dummy = new Bot(this, i, tg, { isDummy: true, team: 1, name: tg.name || `BOT-${i + 1}`, shield: tg.shield ?? 0 });
        this.bots.push(dummy);
        this.actors.push(dummy);
      }
    } else if (mode === 'csrank') {
      const ts = this.world.teamSpawns;
      const blueSpawns = ts && ts[0] && ts[0].length >= 4 ? ts[0] : spawns.slice(0, 4);
      const redSpawns = ts && ts[1] && ts[1].length >= 4 ? ts[1] : spawns.slice(4, 8);
      this.player = new Player(this, blueSpawns[0], activeSkinPalette());
      this.player.team = 0;
      this.actors.push(this.player);
      for (let i = 1; i < 4; i++) {
        const ally = new Bot(this, i - 1, blueSpawns[i], { team: 0, name: `ALLY-${i}` });
        this.bots.push(ally);
        this.actors.push(ally);
      }
      for (let i = 0; i < 4; i++) {
        const enemy = new Bot(this, i, redSpawns[i], { team: 1, name: `ENEMY-${i + 1}` });
        this.bots.push(enemy);
        this.actors.push(enemy);
      }
      this.csRank = new CsRankManager(this, [blueSpawns, redSpawns]);
    } else {
      this.player = new Player(this, spawns[0], activeSkinPalette());
      this.actors.push(this.player);
      for (let i = 1; i < spawns.length; i++) {
        const bot = new Bot(this, i - 1, spawns[i]);
        this.bots.push(bot);
        this.actors.push(bot);
      }
    }

    this.items = new Items(this);
    const zSpread = Math.min(18, (this.world.arenaHalf || 64) * 0.25);
    const zOffX = (mode === 'csrank' || mode === 'training') ? 0 : (Math.random() - 0.5) * zSpread;
    const zOffZ = (mode === 'csrank' || mode === 'training') ? 0 : (Math.random() - 0.5) * zSpread;
    this.zone = new Zone(this, zOffX, zOffZ);
    if (mode === 'training') {
      this.zone.radius = 200;
      this.zone.done = true;
      this.zone.timer = 0;
      this.zone.apply();
      this.zone.wall.visible = false;
      this.zone.ring.visible = false;
    }
    if (this.csRank) this.csRank.startRound(true);

    this.onShopOpened = () => {
      if (document.pointerLockElement) {
        suppressUnlockPause = true;
        document.exitPointerLock();
      }
    };
    this.onShopClosed = () => {
      if (state === 'playing' && !input.locked && !input.hudEditMode) lockPointer();
    };

    hud.start(this);
    this.player.updateCamera(0.016);
    if (!isSoftwareGl) renderer.compile(this.scene, this.camera);
  }

  get aliveCount() {
    let n = 0;
    for (let i = 0; i < this.actors.length; i++) if (this.actors[i].alive) n++;
    return n;
  }

  update(dt) {
    this.time += dt;
    // Adaptive low-end laptop FPS guard: drops dynamic shadows automatically if frame time > 31ms
    this.avgDt = this.avgDt * 0.92 + dt * 0.08;
    if (!this.lowPerfActive) {
      if (this.avgDt > 0.031 && this.time > 2.0) {
        if (++this.lowPerfStrikes > 45) {
          this.lowPerfActive = true;
          this.sun.castShadow = false;
          renderer.shadowMap.enabled = false;
        }
      } else {
        this.lowPerfStrikes = Math.max(0, this.lowPerfStrikes - 1);
      }
    }

    if (this.csRank) this.csRank.update(dt);
    this.player.update(dt);
    for (let i = 0; i < this.bots.length; i++) this.bots[i].update(dt);
    if (this.build) this.build.update(dt);
    if (this.gloo) this.gloo.update(dt);
    this.items.update(dt);
    this.zone.update(dt);
    this.fx.update(dt);
    hud.update(dt);

    const p = this.player.body;
    if (!this.lowPerfActive && renderer.shadowMap.enabled) {
      this.shadowAcc += dt;
      if (this.shadowAcc >= 0.045) {
        this.shadowAcc = 0;
        this.sun.target.position.set(p.x, p.y, p.z);
        this.sun.position.set(p.x + SUN_DIR.x * 110, p.y + SUN_DIR.y * 110, p.z + SUN_DIR.z * 110);
        renderer.shadowMap.needsUpdate = true;
      }
    }
    this.sky.position.copy(this.camera.position);

    if (this.over) {
      this.overT += dt;
      if (this.overT > 1.4 && !this.shown) { this.shown = true; showEnd(this); }
    }
  }

  damageActor(victim, amount, attacker, head, point, zone = 'body') {
    if (!victim.alive || (this.over && victim.isPlayer)) return;
    if (attacker && attacker !== victim && victim.team !== undefined && attacker.team !== undefined && victim.team === attacker.team) return;
    const hadShield = victim.shield > 0;
    const s = Math.min(victim.shield, amount);
    victim.shield -= s;
    victim.health -= amount - s;
    const dead = victim.health <= 0;
    if (attacker && attacker.isPlayer) {
      hud.hitmarker(head, dead);
      const topY = victim.body ? victim.body.y + victim.body.h : null;
      if (point && window.__ffSettings?.dmgNums !== false) this.fx.damageNumber(point, amount, head, hadShield, topY, zone);
      sfx.hit(head);
    }
    if (victim.isPlayer) {
      let angle = null;
      if (attacker) {
        const dx = attacker.body.x - victim.body.x, dz = attacker.body.z - victim.body.z, y = victim.yaw;
        angle = Math.atan2(dx * Math.cos(y) - dz * Math.sin(y), -dx * Math.sin(y) - dz * Math.cos(y));
      }
      hud.hurt(amount, angle);
      sfx.hurt();
    } else victim.onDamaged(attacker);
    if (dead) this.kill(victim, attacker, head);
  }

  kill(victim, attacker, head = false) {
    victim.alive = false;
    victim.health = 0;
    victim.die();
    const b = victim.body;
    if (attacker) {
      attacker.kills++;
      hud.feed(`<b>${attacker.name}</b> eliminated <b>${victim.name}</b>`, attacker.isPlayer || victim.isPlayer);
    } else hud.feed(`<b>${victim.name}</b> fell outside the zone`, victim.isPlayer);
    if (victim.isDummy) {
      victim.respawnT = 1.6;
      return;
    }
    if (!victim.isPlayer) {
      this.items.dropLoot(b.x, b.y, b.z, false);
      if (attacker && attacker.isPlayer) {
        sfx.kill();
        hud.killBanner(!!head, victim.name, attacker.weapon.def.name);
        lobbyState.gold += head ? 60 : 35;
        goldCount = lobbyState.gold;
        syncCurrencyUi();
      }
    }
    if (this.csRank) {
      this.csRank.onActorKilled(victim, attacker);
      return;
    }
    const alive = this.aliveCount;
    if (victim.isPlayer) this.finish(false, alive + 1);
    else if (alive === 1 && this.player.alive) this.finish(true, 1);
  }

  finish(win, rank) {
    if (this.over) return;
    this.over = true;
    this.win = win;
    this.rank = rank;
    if (win) {
      lobbyState.gold += 250;
      lobbyState.tickets += 1;
      lobbyState.passXp += 20;
      goldCount = lobbyState.gold;
      ticketCount = lobbyState.tickets;
      syncCurrencyUi();
      sfx.win();
    } else {
      sfx.lose();
    }
  }

  onBuilt(piece) {
    const p = this.player.body, m = piece.mesh.position;
    if (piece.owner === this.player || Math.hypot(m.x - p.x, m.z - p.z) < 40) sfx.build();
  }

  onBroken() {
    sfx.breakPiece(0.6);
  }

  dispose() {
    this.csRank?.dispose();
    this.fx.clear();
    this.scene.traverse((o) => {
      if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m.userData?.shared) continue;
          if (m.map && !m.map.userData?.shared) m.map.dispose();
          m.dispose();
        }
      }
    });
  }
}

// ---------------------------------------------------------------------------
// State: loading -> menu (lobby) -> playing <-> paused -> ended
// ---------------------------------------------------------------------------
let game = null;
const lobby = new LobbyScene();
let state = 'loading';
const urlMode = params.get('mode');
let selectedMode = urlMode === 'build' ? 'build' : urlMode === 'nobuild' ? 'nobuild' : urlMode === 'training' ? 'training' : 'csrank';
let lastMode = selectedMode;
let activeModal = null;
let suppressUnlockPause = false;

function setBodyState(s) {
  document.body.dataset.state = s === 'menu' ? 'title' : s === 'ended' ? 'gameover' : s;
}
setBodyState(state);

function show(id, on) { $(id).classList.toggle('hidden', !on); }

let activeChatChannel = 'World';

function activeCharacter() {
  return lobbyState.characters.find((c) => c.id === lobbyState.activeCharacterId) || lobbyState.characters[0];
}

function syncCurrencyUi() {
  goldCount = lobbyState.gold;
  diamondCount = lobbyState.diamonds;
  ticketCount = lobbyState.tickets;
  $('lb-gold').textContent = lobbyState.gold.toLocaleString();
  $('lb-dia').textContent = lobbyState.diamonds.toLocaleString();
  $('lb-tickets').textContent = String(lobbyState.tickets);
  $('lb-top-gold').textContent = lobbyState.gold.toLocaleString();
  $('lb-top-dia').textContent = lobbyState.diamonds.toLocaleString();
  $('lb-top-tickets').textContent = String(lobbyState.tickets);
  $('lb-year-text').textContent = lobbyState.profile.yearBadge;
  $('lb-prof-name').textContent = lobbyState.profile.name;
  $('lb-prof-lvl').textContent = String(lobbyState.profile.level);
  $('lb-prof-guild').textContent = lobbyState.profile.guild;
  $('modal-prof-name').textContent = lobbyState.profile.name;
  const ch = activeCharacter();
  if (ch?.portrait) {
    $('lb-prof-img').src = ch.portrait;
    $('modal-prof-img').src = ch.portrait;
  }
  $('lb-plate-name').textContent = lobbyState.profile.name;
  $('lb-plate-rank').textContent = lobbyState.profile.region;
  $('lb-mail-dot').classList.toggle('on', lobbyState.mails.some((m) => !m.claimed));
  $('lb-req-dot').classList.toggle('on', lobbyState.friendRequests.length > 0);
}
syncCurrencyUi();

function syncModeUi() {
  $('modeheadline').textContent = selectedMode === 'training' ? 'TRAINING' : selectedMode === 'csrank' ? 'CS-RANKED' : selectedMode === 'build' ? 'BUILD MODE' : 'CLASSIC BR';
  document.querySelectorAll('.mode-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.mode === selectedMode);
  });
}
syncModeUi();

function syncTeamUi() {
  const modeInfo = TEAM_MODES[lobbyState.teamMode] || TEAM_MODES.solo;
  const isSoloOnly = modeInfo.id === 'solo' && lobbyState.squadMembers.length === 0;
  $('lb-team-mode-label').textContent = modeInfo.label;
  $('lb-team-status').textContent = `${modeInfo.label} ${1 + lobbyState.squadMembers.length}/${modeInfo.max}`;
  $('lb-team-bar').classList.toggle('hidden', isSoloOnly);
  $('lb-char-plate').classList.toggle('hidden', isSoloOnly);
  document.querySelectorAll('.lb-team-opt').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.team === modeInfo.id);
  });

  const chips = $('lb-squad-chips');
  chips.innerHTML = '';
  const joinedFriends = [];
  for (const fid of lobbyState.squadMembers) {
    const fr = lobbyState.friends.find((f) => f.id === fid);
    if (!fr) continue;
    joinedFriends.push(fr);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'lb-squad-chip';
    chip.title = `Remove ${fr.name} from squad`;
    chip.textContent = `${fr.name} ×`;
    chip.addEventListener('click', () => {
      removeFriendFromGroup(lobbyState, fr.id);
      syncTeamUi();
    });
    chips.appendChild(chip);
  }
  lobby.setSquad(joinedFriends);
  renderFriendRail();
}

function renderFriendRail() {
  const list = $('lb-friend-list');
  list.innerHTML = '';
  for (const fr of lobbyState.friends) {
    const inGroup = lobbyState.squadMembers.includes(fr.id);
    const row = document.createElement('div');
    row.className = 'lb-friend-row';
    const avatarSrc = fr.avatar || './assets/ui/char_kelly.jpg';
    row.innerHTML = `
      <div class="lb-fr-ava"><img src="${avatarSrc}" alt="${fr.name}" referrerpolicy="no-referrer"></div>
      <div class="lb-fr-meta">
        <strong>${fr.name}</strong>
        <span>Lv.${fr.level} · ${inGroup ? 'In Squad' : fr.status}</span>
      </div>
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-fr-invite' + (inGroup ? ' joined' : '');
    btn.setAttribute('aria-label', inGroup ? `Remove ${fr.name}` : `Invite ${fr.name}`);
    btn.title = inGroup ? 'Remove from squad' : 'Invite to squad';
    btn.textContent = inGroup ? '✓' : '+';
    btn.addEventListener('click', () => {
      if (inGroup) {
        removeFriendFromGroup(lobbyState, fr.id);
      } else {
        const res = inviteFriendToGroup(lobbyState, fr.id);
        if (!res.ok) $('lb-world-preview').textContent = `[Squad] ${res.reason}`;
      }
      syncTeamUi();
      renderChatPane();
    });
    row.appendChild(btn);
    list.appendChild(row);
  }
}
syncTeamUi();

function syncMapUi() {
  const status = $('glbstatus');
  const thumb = $('map-thumb');
  const clearBtn = $('glbclearbtn');

  document.querySelectorAll('.lb-map-card-opt').forEach((btn) => {
    const m = btn.dataset.map;
    const isActive = (selectedMapId === 'glb' && m === 'sample-glb' && customGlbName.startsWith('Complejo')) || m === selectedMapId;
    btn.classList.toggle('active', isActive);
  });

  if (selectedMapId === 'glb' && customGlbRoot) {
    status.textContent = customGlbName || '.GLB Map';
    thumb.src = MAP_THUMBS.glb;
    clearBtn.classList.remove('hidden');
  } else if (selectedMapId === 'clocktower') {
    status.textContent = 'Clock Tower 3D';
    thumb.src = MAP_THUMBS.clocktower;
    clearBtn.classList.add('hidden');
  } else if (selectedMapId === 'military') {
    status.textContent = 'Military Base';
    thumb.src = MAP_THUMBS.military;
    clearBtn.classList.add('hidden');
  } else if (selectedMapId === 'compound') {
    status.textContent = 'Bermuda';
    thumb.src = MAP_THUMBS.compound;
    clearBtn.classList.add('hidden');
  } else {
    status.textContent = 'Alpine Peak 3D';
    thumb.src = MAP_THUMBS.peak;
    clearBtn.classList.add('hidden');
  }
}
syncMapUi();

const MODAL_TITLES = {
  store: 'STORE',
  dress: 'VAULT & DRESS',
  character: 'CHARACTER',
  royale: 'LUCK ROYALE',
  pass: 'BOOYAH PASS',
  redeem: 'DAILY REDEEM',
  event: 'EVENTS',
  arsenal: 'WEAPONS',
  profile: 'PROFILE',
  guild: 'GUILD · BRO_WORLD!!',
  addfriend: 'ADD FRIEND',
  mail: 'MAILBOX',
  map: 'SELECT MAP & MODE',
  settings: 'SETTINGS',
};
const MODAL_3D_PAGES = new Set(['profile', 'store', 'royale', 'character', 'dress', 'arsenal']);

let activeStoreCat = 'all';
let selectedStoreItemId = STORE_ITEMS[0].id;
let activeRoyaleType = 'diamond';
let selectedRoyalePrizeId = ROYALE_MACHINES.diamond.grandPrize.id;
let selectedDressSkinId = activeSkinId;
let selectedArsenalWeaponId = lobbyState.activeWeaponId;
let activeProfRankTab = 'br';
const unlockedStoreIds = new Set(SKINS.filter((s) => s.unlocked).map((s) => s.id));

function openChatDrawer() {
  closeModal();
  $('chat-drawer-backdrop').classList.remove('hidden');
  const drawer = $('chat-drawer');
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  renderChatPane();
}

function closeChatDrawer() {
  $('chat-drawer-backdrop').classList.add('hidden');
  const drawer = $('chat-drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
}

function syncLobbyVideo() {
  const vid = $('lobby-bg-video');
  if (!vid) return;
  const shouldPlay = state === 'menu' && !activeModal && !isSoftwareGl;
  if (shouldPlay) {
    const p = vid.play?.();
    if (p && p.catch) p.catch(() => {});
  } else {
    vid.pause?.();
  }
}

function openModal(key) {
  if (!MODAL_TITLES[key]) return;
  closeChatDrawer();
  activeModal = key;
  const has3d = MODAL_3D_PAGES.has(key);
  $('lb-modal-title').textContent = MODAL_TITLES[key];
  $('lobby-modal').classList.add('screen-full');
  $('lobby-modal').classList.toggle('has-3d', has3d);
  document.body.classList.toggle('modal-3d-open', has3d);
  syncLobbyVideo();
  document.querySelectorAll('.lb-pane').forEach((p) => p.classList.add('hidden'));
  $(`pane-${key}`).classList.remove('hidden');
  document.querySelectorAll('.lb-rail-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.modal === key);
  });
  $('lb-team-popover').classList.add('hidden');
  $('teammodebtn').setAttribute('aria-expanded', 'false');
  $('lobby-modal-backdrop').classList.remove('hidden');
  $('mapselectbtn').setAttribute('aria-expanded', key === 'map' ? 'true' : 'false');

  if (key === 'profile') {
    lobby.setStageMode('profile');
    lobby.setPreviewTarget({ type: 'skin', palette: activeSkinPalette() });
    renderProfilePane();
  } else if (key === 'store') {
    lobby.setStageMode('split3d');
    renderStoreCards();
  } else if (key === 'royale') {
    lobby.setStageMode('split3d');
    renderRoyalePane();
  } else if (key === 'character') {
    lobby.setStageMode('character');
    lobby.setPreviewTarget({ type: 'character', palette: activeCharacter().palette || activeSkinPalette() });
    renderCharacterCards();
  } else if (key === 'dress') {
    selectedDressSkinId = activeSkinId;
    lobby.setStageMode('split3d');
    renderDressPane();
  } else if (key === 'arsenal') {
    selectedArsenalWeaponId = lobbyState.activeWeaponId;
    lobby.setStageMode('split3d');
    renderArsenalPane();
  } else {
    lobby.setStageMode('lobby');
    if (key === 'pass') renderPassPane();
    else if (key === 'redeem') renderDailyGrid();
    else if (key === 'guild') renderGuildPane();
    else if (key === 'addfriend') renderFriendRequestsPane();
    else if (key === 'mail') renderMailPane();
    else if (key === 'settings') syncSettingsUi();
  }
}

function closeModal() {
  activeModal = null;
  document.body.classList.remove('modal-3d-open');
  $('lobby-modal').classList.remove('has-3d');
  $('lobby-modal-backdrop').classList.add('hidden');
  document.querySelectorAll('.lb-rail-btn').forEach((b) => b.classList.remove('active'));
  $('mapselectbtn').setAttribute('aria-expanded', 'false');
  lobby.setStageMode('lobby');
  lobby.setPreviewTarget({ type: 'skin', palette: activeSkinPalette() });
  lobby.setWeapon(WEAPONS[lobbyState.activeWeaponId]?.kind || 'fist');
  syncLobbyVideo();
}

function renderStoreCards() {
  const grid = $('store-grid');
  grid.innerHTML = '';
  for (const s of SKINS) if (s.unlocked) unlockedStoreIds.add(s.id);
  const filtered = STORE_ITEMS.filter((i) => activeStoreCat === 'all' || i.category === activeStoreCat);
  if (!filtered.some((i) => i.id === selectedStoreItemId) && filtered.length > 0) {
    selectedStoreItemId = filtered[0].id;
  }

  for (const item of filtered) {
    const owned = (item.kind === 'skin' || item.kind === 'weapon') && unlockedStoreIds.has(item.id);
    const selected = item.id === selectedStoreItemId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-item-card' + (selected ? ' active' : '');
    const priceLabel = owned ? 'Owned' : `${item.price.toLocaleString()} ${item.currency === 'diamonds' ? '◆' : 'G'}`;
    const thumbHtml = item.img
      ? `<img class="lb-item-thumb" src="${item.img}" alt="${item.name}" referrerpolicy="no-referrer">`
      : `<div class="lb-swatch" style="background:${item.swatch}"></div>`;
    btn.innerHTML = `${thumbHtml}<strong>${item.name}</strong><span>${priceLabel}</span>`;
    btn.addEventListener('click', () => {
      selectedStoreItemId = item.id;
      $('store-msg').textContent = '';
      renderStoreCards();
    });
    grid.appendChild(btn);
  }

  const sel = STORE_ITEMS.find((i) => i.id === selectedStoreItemId) || filtered[0] || STORE_ITEMS[0];
  if (sel) {
    lobby.setPreviewTarget(sel.previewType === 'weapon'
      ? { type: 'weapon', gunKind: sel.gunKind, accent: sel.accent }
      : { type: 'skin', palette: sel.palette });
    $('store-sel-name').textContent = sel.name;
    $('store-sel-desc').textContent = sel.desc;
    const isOwned = (sel.kind === 'skin' || sel.kind === 'weapon') && unlockedStoreIds.has(sel.id);
    const isEquipped = (sel.kind === 'skin' && activeSkinId === sel.id) || (sel.kind === 'weapon' && lobbyState.activeWeaponId === sel.weaponId);
    const cta = $('store-buy-btn');
    cta.classList.toggle('equipped', isEquipped);
    cta.disabled = isEquipped;
    if (isEquipped) cta.textContent = 'EQUIPPED';
    else if (isOwned) cta.textContent = 'EQUIP';
    else cta.textContent = `BUY · ${sel.price.toLocaleString()} ${sel.currency === 'diamonds' ? '◆' : 'GOLD'}`;
  }
}

function renderRoyalePane() {
  const machine = ROYALE_MACHINES[activeRoyaleType] || ROYALE_MACHINES.diamond;
  document.querySelectorAll('[data-royaletype]').forEach((t) => {
    t.classList.toggle('active', t.dataset.royaletype === machine.id);
  });
  if (!machine.prizes.some((p) => p.id === selectedRoyalePrizeId)) {
    selectedRoyalePrizeId = machine.grandPrize.id;
  }

  const grid = $('royale-prize-grid');
  grid.innerHTML = '';
  for (const prize of machine.prizes) {
    const active = prize.id === selectedRoyalePrizeId;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'lb-item-card' + (active ? ' active' : '');
    card.innerHTML = `<img class="lb-item-thumb" src="${prize.img}" alt="${prize.name}" referrerpolicy="no-referrer"><strong>${prize.name}</strong><span>${prize.tag}</span>`;
    card.addEventListener('click', () => {
      selectedRoyalePrizeId = prize.id;
      renderRoyalePane();
    });
    grid.appendChild(card);
  }

  const sel = machine.prizes.find((p) => p.id === selectedRoyalePrizeId) || machine.grandPrize;
  lobby.setPreviewTarget(sel.previewType === 'weapon'
    ? { type: 'weapon', gunKind: sel.gunKind, accent: sel.accent }
    : { type: 'skin', palette: sel.palette });
  $('royale-sel-name').textContent = sel.name;
  $('royale-sel-desc').textContent = `${machine.title} · ${sel.tag || 'GRAND PRIZE'}`;
  const unit = machine.spinCurrency === 'diamonds' ? '◆' : 'GOLD';
  $('royale-spin1-btn').textContent = `1 SPIN · ${machine.cost1} ${unit}`;
  $('royale-spin5-btn').textContent = `5 SPINS · ${machine.cost5} ${unit}`;
  $('royale-ticket-btn').textContent = `TICKET ×1 (${lobbyState.tickets})`;
  $('royale-ticket-btn').disabled = lobbyState.tickets < 1 || spinning;
}

function renderCharacterCards() {
  const grid = $('char-grid');
  grid.innerHTML = '';
  const current = activeCharacter();

  for (const ch of lobbyState.characters.filter((c) => c.unlocked !== false)) {
    const active = ch.id === current.id;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ff-char-card' + (active ? ' active' : '');
    card.innerHTML = `<img src="${ch.portrait}" alt="${ch.name}" referrerpolicy="no-referrer"><span>${ch.name}</span>`;
    card.addEventListener('click', () => {
      lobbyState.activeCharacterId = ch.id;
      if (ch.palette) lobby.setPreviewTarget({ type: 'character', palette: ch.palette });
      lobby.playEmote();
      $('char-msg').textContent = '';
      syncCurrencyUi();
      renderCharacterCards();
    });
    grid.appendChild(card);
  }

  for (let i = 0; i < 3; i++) {
    const slot = document.createElement('div');
    slot.className = 'ff-char-card soon';
    slot.innerHTML = `<div><strong>SLOT ${i + 2}</strong><small>COMING SOON</small></div>`;
    grid.appendChild(slot);
  }

  $('char-fav-btn').classList.toggle('active', !!current.favorite);
  $('char-skill-lvl').textContent = `Lv.${current.level}`;
  $('char-skill-name').textContent = current.skillName;
  $('char-skill-type').textContent = current.skillType;
  $('char-skill-desc').textContent = current.skill;
  $('char-skill-awaken').textContent = current.awakenDesc;
  const equipBtn = $('char-equip-btn');
  const isEquipped = lobbyState.activeCharacterId === current.id;
  equipBtn.textContent = isEquipped ? 'EQUIPPED' : 'EQUIP';
  equipBtn.classList.toggle('equipped', isEquipped);
  const lvlBtn = $('char-levelup-btn');
  const nextCost = current.level * 250;
  lvlBtn.disabled = current.level >= 6;
  lvlBtn.textContent = current.level >= 6 ? 'MAX LEVEL (Lv.6)' : `↑ LEVEL UP (${nextCost} GOLD)`;
}

function renderDressPane() {
  const skinGrid = $('skin-grid');
  skinGrid.innerHTML = '';
  for (const skin of SKINS) {
    const selected = skin.id === selectedDressSkinId;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-item-card' + (selected ? ' active' : '') + (!skin.unlocked ? ' locked' : '');
    const statusText = skin.id === activeSkinId ? 'Equipped' : skin.unlocked ? skin.tag : 'Store / Royale';
    btn.innerHTML = `<img class="lb-item-thumb" src="${skin.img}" alt="${skin.name}" referrerpolicy="no-referrer"><div class="lb-swatch" style="background:${skin.swatch}"></div><strong>${skin.name}</strong><span>${statusText}</span>`;
    btn.addEventListener('click', () => {
      selectedDressSkinId = skin.id;
      renderDressPane();
    });
    skinGrid.appendChild(btn);
  }
  const sel = SKINS.find((s) => s.id === selectedDressSkinId) || SKINS[0];
  lobby.setPreviewTarget({ type: 'skin', palette: sel.palette });
  $('dress-sel-name').textContent = sel.name;
  $('dress-sel-desc').textContent = sel.id === activeSkinId ? 'Currently Equipped' : sel.unlocked ? sel.tag : 'Locked — Unlock in Store';
  const btn = $('dress-equip-btn');
  const equipped = sel.id === activeSkinId;
  btn.classList.toggle('equipped', equipped);
  btn.textContent = equipped ? 'EQUIPPED' : sel.unlocked ? 'EQUIP OUTFIT' : 'GO TO STORE';
}

function renderArsenalPane() {
  const shopGrid = $('shop-grid');
  shopGrid.innerHTML = '';
  for (const id of ORDER) {
    const def = WEAPONS[id];
    const selected = selectedArsenalWeaponId === id;
    const equipped = lobbyState.activeWeaponId === id;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'lb-item-card' + (selected ? ' active' : '');
    const scopeInfo = def.melee ? 'Melee' : def.hasScope ? `Scope ${def.scopeLabel}` : 'Hipfire';
    const bodyDmg = def.pellets > 1 ? `${def.dmg}×${def.pellets}` : def.dmg;
    card.innerHTML = `<div class="lb-swatch" style="background:linear-gradient(90deg,#1c2848,${def.melee ? '#ff5a4d' : def.hasScope ? '#2de2c8' : '#ffb32c'})"></div><strong>${def.name}${equipped ? ' ★' : ''}</strong><span>DMG ${bodyDmg} · ${scopeInfo}</span>`;
    card.addEventListener('click', () => {
      selectedArsenalWeaponId = id;
      renderArsenalPane();
    });
    shopGrid.appendChild(card);
  }
  const selDef = WEAPONS[selectedArsenalWeaponId] || WEAPONS[ORDER[0]];
  lobby.setPreviewTarget({ type: 'weapon', gunKind: selDef.kind, accent: 0xffb32c });
  $('arsenal-sel-name').textContent = selDef.name;
  $('arsenal-sel-desc').textContent = selDef.melee ? 'Close Range Tactical' : `${selDef.hasScope ? `Scope ${selDef.scopeLabel}` : 'Close Quarters'} · DMG ${selDef.dmg}`;
  const btn = $('arsenal-equip-btn');
  const eq = selectedArsenalWeaponId === lobbyState.activeWeaponId;
  btn.classList.toggle('equipped', eq);
  btn.textContent = eq ? 'EQUIPPED' : 'EQUIP IN LOBBY';
}

function renderProfilePane() {
  const p = lobbyState.profile;
  const ch = activeCharacter();
  $('prof-hero-img').src = ch.portrait;
  $('prof-hero-name').textContent = p.name;
  $('prof-lang-text').textContent = p.language || 'English';
  $('prof-lvl-val').textContent = `Lv.${p.level}`;
  $('prof-hero-uid').textContent = `UID: ${p.uid}`;
  $('prof-likes-val').textContent = p.likes.toLocaleString();
  $('prof-like-btn').classList.toggle('liked', !!p.likedSelf);
  $('prof-guild-val').textContent = p.guild;
  $('prof-name-input').value = p.name;
  $('prof-bio-text').textContent = p.bio;

  const isCs = activeProfRankTab === 'cs';
  $('prof-tab-br').classList.toggle('active', !isCs);
  $('prof-tab-br').setAttribute('aria-selected', isCs ? 'false' : 'true');
  $('prof-tab-cs').classList.toggle('active', isCs);
  $('prof-tab-cs').setAttribute('aria-selected', isCs ? 'true' : 'false');

  $('prof-season-label').textContent = isCs ? 'CS SEASON 24' : 'SEASON 29';
  $('prof-rank-points').textContent = isCs ? '★ 48 STARS' : '3,219';
  $('prof-rank-tier').textContent = isCs ? 'HEROIC' : 'GRANDMASTER';
  $('pstat-matches').textContent = String(isCs ? 214 : p.matches);
  $('pstat-wins').textContent = String(isCs ? 98 : p.wins);
  $('pstat-kills').textContent = (isCs ? 940 : p.kills).toLocaleString();
  $('pstat-hs').textContent = `${isCs ? 62.5 : p.headshotPct}%`;
}

function renderPassPane() {
  const level = Math.floor(lobbyState.passXp / 10) + 1;
  $('pass-level-label').textContent = `Booyah Pass Lv.${level}`;
  $('pass-badge-label').textContent = `${lobbyState.profile.yearBadge} Veteran Emblem · ${lobbyState.passPremium ? 'Premium Active' : 'Free Track'}`;
  const upBtn = $('pass-upgrade-btn');
  upBtn.textContent = lobbyState.passPremium ? 'Premium Active' : 'Unlock Premium (120 Dia)';
  upBtn.disabled = lobbyState.passPremium;

  const list = $('pass-tier-list');
  list.innerHTML = '';
  for (const tier of ELITE_PASS_TIERS) {
    const claimed = lobbyState.claimedPassLevels.includes(tier.level);
    const unlocked = level >= tier.level;
    const row = document.createElement('div');
    row.className = 'lb-list-row';
    row.innerHTML = `<div><strong>Lv.${tier.level} · ${tier.title}</strong><span>${tier.reward}</span></div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm' + (claimed ? ' ghost' : '');
    btn.disabled = claimed || !unlocked;
    btn.textContent = claimed ? 'Claimed' : unlocked ? 'Claim' : 'Locked';
    btn.addEventListener('click', () => {
      const res = claimPassTier(lobbyState, tier.level);
      $('pass-msg').textContent = res.message;
      syncCurrencyUi();
      renderPassPane();
    });
    row.appendChild(btn);
    list.appendChild(row);
  }
}

function renderDailyGrid() {
  const grid = $('daily-grid');
  grid.innerHTML = '';
  for (const d of DAILY_REWARDS) {
    const claimed = lobbyState.claimedDailyDays.includes(d.day);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'daily-card' + (claimed ? ' claimed' : '');
    card.disabled = claimed;
    card.innerHTML = `<strong>DAY ${d.day}</strong><span>${d.label}</span><small>${claimed ? 'Claimed' : 'Tap to Claim'}</small>`;
    card.addEventListener('click', () => {
      const res = claimDailyDay(lobbyState, d.day);
      $('redeem-msg').textContent = res.message;
      syncCurrencyUi();
      renderDailyGrid();
    });
    grid.appendChild(card);
  }
}

function renderChatPane() {
  const lastWorld = [...lobbyState.chatMessages].reverse().find((m) => m.channel === 'World') || lobbyState.chatMessages.at(-1);
  if (lastWorld) {
    $('lb-world-preview').textContent = `[${lastWorld.channel}] ${lastWorld.sender}: ${lastWorld.text}`;
  }
  const log = $('chat-log');
  log.innerHTML = '';
  const filtered = lobbyState.chatMessages.filter((m) => m.channel === activeChatChannel || activeChatChannel === 'World');
  for (const m of filtered) {
    const div = document.createElement('div');
    div.className = 'chat-line';
    div.innerHTML = `<em>[${m.channel}]</em><b>${m.sender}:</b> ${m.text}`;
    log.appendChild(div);
  }
  log.scrollTop = log.scrollHeight;
}

function renderGuildPane() {
  $('guild-title-label').textContent = `${lobbyState.guild.name} · Lv.${lobbyState.guild.level}`;
  $('guild-glory-label').textContent = `Guild Glory: ${lobbyState.guild.glory.toLocaleString()}`;
  const btn = $('guild-checkin-btn');
  btn.textContent = lobbyState.guild.checkedIn ? 'Checked In Today' : 'Guild Check-In (+200 Gold)';
  btn.disabled = lobbyState.guild.checkedIn;
  const list = $('guild-member-list');
  list.innerHTML = '';
  for (const mem of lobbyState.guild.members) {
    const row = document.createElement('div');
    row.className = 'lb-list-row';
    row.innerHTML = `<div><strong>${mem.name}</strong><span>${mem.role}</span></div><b class="tabular" style="color:var(--amber);font-size:12px">${mem.glory.toLocaleString()} Glory</b>`;
    list.appendChild(row);
  }
}

function renderFriendRequestsPane() {
  const list = $('friend-req-list');
  list.innerHTML = '';
  if (lobbyState.friendRequests.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'lb-list-row';
    empty.innerHTML = '<span>No pending friend requests</span>';
    list.appendChild(empty);
    return;
  }
  for (const req of lobbyState.friendRequests) {
    const row = document.createElement('div');
    row.className = 'lb-list-row';
    row.innerHTML = `<div><strong>${req.name}</strong><span>Lv.${req.level} · ${req.rank}</span></div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm';
    btn.textContent = 'Accept';
    btn.addEventListener('click', () => {
      const added = acceptFriendRequest(lobbyState, req.id);
      if (added) {
        $('add-friend-msg').textContent = `${added.name} added to your Friend List!`;
        syncCurrencyUi();
        renderFriendRail();
        renderFriendRequestsPane();
      }
    });
    row.appendChild(btn);
    list.appendChild(row);
  }
}

function renderMailPane() {
  const list = $('mail-list');
  list.innerHTML = '';
  for (const m of lobbyState.mails) {
    const row = document.createElement('div');
    row.className = 'lb-list-row';
    row.innerHTML = `<div><strong>${m.title}</strong><span>${m.body} (+${m.gold}G, +${m.diamonds}D, +${m.tickets}T)</span></div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm' + (m.claimed ? ' ghost' : '');
    btn.disabled = m.claimed;
    btn.textContent = m.claimed ? 'Claimed' : 'Claim';
    btn.addEventListener('click', () => {
      claimMailReward(lobbyState, m.id);
      syncCurrencyUi();
      renderMailPane();
    });
    row.appendChild(btn);
    list.appendChild(row);
  }
}

function renderLobbyCards() {
  if (activeModal === 'dress') renderDressPane();
  if (activeModal === 'arsenal') renderArsenalPane();
}
renderChatPane();

function spinRoyale(count, useTicket = false) {
  if (spinning) return;
  const machine = ROYALE_MACHINES[activeRoyaleType] || ROYALE_MACHINES.diamond;
  const res = resolveRoyaleSpin(lobbyState, machine.id, count, unlockedStoreIds, useTicket);
  if (!res.ok) {
    $('royale-result').textContent = res.message;
    return;
  }
  syncCurrencyUi();
  spinning = true;
  renderRoyalePane();
  wheelAngle += 1080 + Math.floor(Math.random() * 360);
  $('royale-wheel').style.transform = `rotate(${wheelAngle}deg)`;
  $('royale-result').textContent = 'Spinning...';

  setTimeout(() => {
    spinning = false;
    if (res.grandUnlocked) {
      const won = res.grandUnlocked;
      if (won.kind === 'skin') {
        const sk = SKINS.find((s) => s.id === won.id);
        if (sk) { sk.unlocked = true; activeSkinId = sk.id; }
      } else if (won.kind === 'weapon' && won.weaponId) {
        lobbyState.activeWeaponId = won.weaponId;
      }
      selectedRoyalePrizeId = won.id;
    } else if (res.topReward) {
      selectedRoyalePrizeId = res.topReward.id;
    }
    $('royale-result').textContent = res.message;
    syncCurrencyUi();
    renderRoyalePane();
  }, 2050);
}

// Fast Asset Preloader (loads offline images + 3D character + map before lobby opens)
async function preloadAssets() {
  const fill = $('pre-fill');
  const pctEl = $('pre-pct');
  const statusEl = $('pre-status');

  const imageUrls = [
    './assets/ui/char_kelly.jpg',
    './assets/ui/char_alok.jpg',
    './assets/ui/char_hayato.jpg',
    './assets/ui/char_moco.jpg',
    './assets/ui/royale_banner.jpg',
    './assets/aistudio/free-fire-battlegrounds-20497-1_6efbe62e.jpg',
    './assets/aistudio/unnamed_e582664b.webp',
    './assets/aistudio/images__2__67e00210.jpg',
    './assets/aistudio/maxresdefault_bc8d1121.jpg',
    './assets/aistudio/Free_Fire_Battle_Royale_Gun_Guide_EN_4_fb8eb72e.jpg',
  ];

  const totalSteps = imageUrls.length + 4;
  let doneSteps = 0;
  const bump = (label) => {
    doneSteps++;
    const pct = Math.min(100, Math.round((doneSteps / totalSteps) * 100));
    fill.style.width = `${pct}%`;
    pctEl.textContent = `${pct}%`;
    if (label) statusEl.textContent = label;
  };

  const imgPromises = imageUrls.map((src) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { bump('Loading textures'); resolve(); };
    img.onerror = () => { bump('Loading textures'); resolve(); };
    img.src = src;
  }));

  const charPromise = preloadCharacterModel().then(() => bump('Loading 3D character'));
  const weapPromise = preloadWeaponModels().then(() => bump('Loading 3D weapons'));
  const audioPromise = sfx.preloadAudio().then(() => bump('Loading weapon audio'));
  const mapPromise = preloadClockTowerMap().then((root) => {
    clockTowerRoot = root;
    bump('Loading Clock Tower 3D');
  });

  await Promise.all([...imgPromises, charPromise, weapPromise, audioPromise, mapPromise]);
  fill.style.width = '100%';
  pctEl.textContent = '100%';
  statusEl.textContent = 'Ready';

  const pre = $('preloader');
  pre.classList.add('fade-out');
  setTimeout(() => pre.classList.add('hidden'), 280);
  if (state === 'loading') {
    state = 'menu';
    setBodyState(state);
    applyRuntimeSettings();
    syncLobbyVideo();
  }
}

function lockPointer() {
  if (NO_LOCK || isTouchDevice || input.hudEditMode) return;
  try {
    const r = canvas.requestPointerLock();
    if (r && r.catch) r.catch(() => {});
  } catch {}
}

let matchStarting = false;
async function startMatch(mode = selectedMode) {
  if (matchStarting) return;
  matchStarting = true;
  try {
    selectedMode = mode;
    lastMode = mode;
    syncModeUi();
    closeModal();
    if (isTouchDevice && !document.fullscreenElement && document.documentElement.requestFullscreen) {
      try {
        const fs = document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        if (fs && fs.catch) fs.catch(() => {});
      } catch {}
    }
    sfx.init();
    applyRuntimeSettings();
    if (selectedMapId === 'clocktower' && !clockTowerRoot) {
      clockTowerRoot = await preloadClockTowerMap();
    }
    const gfx = window.__ffSettings.graphics || 'standard';
    renderer.setPixelRatio(computeTargetDpr(gfx));
    renderer.shadowMap.enabled = !isSoftwareGl && !isTouchDevice && gfx === 'ultra';
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.setSize(innerWidth, innerHeight, false);
    if (game) game.dispose();
    game = new Game(mode, selectedMapId, customGlbRoot);
    window.__game = game;

    // Match uses opaque sky background
    renderer.setClearColor(0x10141f, 1);
    show('menu', false); show('end', false); show('pause', false);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    input.clear();
    input.hudEditMode = false;
    input.enabled = true;
    state = 'playing';
    setBodyState(state);
    syncLobbyVideo();
    if (!(game.csRank && game.csRank.isBuyPhase() && game.csRank.shopOpen)) {
      lockPointer();
    }
  } finally {
    matchStarting = false;
  }
}

function pause() {
  if (state !== 'playing') return;
  state = 'paused';
  setBodyState(state);
  input.enabled = false;
  input.clear();
  show('pause', true);
}

function resume() {
  if (state !== 'paused') return;
  show('pause', false);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  input.clear();
  input.hudEditMode = false;
  input.enabled = true;
  state = 'playing';
  setBodyState(state);
  lockPointer();
}

function openHudEditor() {
  if (state !== 'playing' && state !== 'paused') return;
  state = 'editing';
  setBodyState('paused');
  input.enabled = false;
  input.hudEditMode = true;
  input.clear();
  show('pause', false);
  if (document.pointerLockElement) document.exitPointerLock();
  hud.openEditor();
}

function exitHudEditor(action) {
  if (action === 'save') hud.saveEditor();
  else hud.closeEditor(false);
  input.hudEditMode = false;
  input.clear();
  input.enabled = true;
  state = 'playing';
  setBodyState(state);
  lockPointer();
}

function toMenu() {
  state = 'menu';
  setBodyState(state);
  input.enabled = false;
  input.hudEditMode = false;
  hud.closeEditor(false);
  hud.hide();
  renderer.shadowMap.enabled = false;
  applyRuntimeSettings();
  renderer.setClearColor(0x000000, 0);
  show('pause', false); show('end', false); show('menu', true);
  syncLobbyVideo();
  if (document.pointerLockElement) document.exitPointerLock();
}

function showEnd(g) {
  state = 'ended';
  setBodyState(state);
  input.enabled = false;
  input.hudEditMode = false;
  input.clear();
  if (document.pointerLockElement) document.exitPointerLock();
  const t = $('endtitle');
  t.textContent = g.win ? 'BOOYAH' : 'ELIMINATED';
  t.className = g.win ? 'win' : 'lose';
  $('endsub').textContent = g.csRank
    ? `CS Rank ${g.csRank.scores[0]} - ${g.csRank.scores[1]} · ${g.player.kills} Eliminations`
    : g.win
    ? `Rank #1 · ${g.player.kills} Eliminations`
    : `Rank #${g.rank} of ${g.actors.length} · ${g.player.kills} Eliminations`;
  show('end', true);
}

// --- Lobby Interactions ---
document.querySelectorAll('[data-modal]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const m = btn.dataset.modal;
    if (activeModal === m) closeModal();
    else openModal(m);
  });
});

$('profilebtn').addEventListener('click', () => openModal('profile'));
$('lb-team-flag').addEventListener('click', () => {
  $('lb-friend-rail').classList.remove('collapsed');
  $('lb-friend-toggle-arrow').textContent = '›';
  $('lb-friend-toggle').setAttribute('aria-expanded', 'true');
});

$('lb-friend-toggle').addEventListener('click', () => {
  const rail = $('lb-friend-rail');
  const collapsed = rail.classList.toggle('collapsed');
  $('lb-friend-toggle-arrow').textContent = collapsed ? '‹' : '›';
  $('lb-friend-toggle').setAttribute('aria-expanded', collapsed ? 'false' : 'true');
});
if (innerWidth <= 760) {
  $('lb-friend-rail').classList.add('collapsed');
  $('lb-friend-toggle-arrow').textContent = '‹';
  $('lb-friend-toggle').setAttribute('aria-expanded', 'false');
}

$('teammodebtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('lb-team-popover');
  const open = pop.classList.toggle('hidden');
  $('teammodebtn').setAttribute('aria-expanded', open ? 'false' : 'true');
});
document.querySelectorAll('.lb-team-opt').forEach((btn) => {
  btn.addEventListener('click', () => {
    setTeamMode(lobbyState, btn.dataset.team);
    $('lb-team-popover').classList.add('hidden');
    $('teammodebtn').setAttribute('aria-expanded', 'false');
    syncTeamUi();
  });
});
document.addEventListener('click', (e) => {
  const wrap = document.querySelector('.lb-team-wrap');
  if (wrap && !wrap.contains(e.target)) {
    $('lb-team-popover').classList.add('hidden');
    $('teammodebtn').setAttribute('aria-expanded', 'false');
  }
});

$('lb-emote-btn').addEventListener('click', () => lobby.playEmote());
$('lb-mic-btn').addEventListener('click', () => $('lb-mic-btn').classList.toggle('active'));
$('lb-spk-btn').addEventListener('click', () => {
  $('lb-spk-btn').classList.toggle('active');
  applyRuntimeSettings();
});

$('mapselectbtn').addEventListener('click', () => {
  if (activeModal === 'map') closeModal();
  else openModal('map');
});

$('worldchatbtn').addEventListener('click', () => {
  if ($('chat-drawer').classList.contains('open')) closeChatDrawer();
  else openChatDrawer();
});
$('chat-drawer-close').addEventListener('click', closeChatDrawer);
$('chat-drawer-backdrop').addEventListener('click', closeChatDrawer);

$('lb-modal-back').addEventListener('click', closeModal);
$('lb-modal-close').addEventListener('click', closeModal);
$('lobby-modal-backdrop').addEventListener('click', (e) => {
  if (e.target === $('lobby-modal-backdrop')) closeModal();
});

// Store, Royale, Dress, Arsenal, Character, Profile actions
document.querySelectorAll('[data-storecat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeStoreCat = btn.dataset.storecat || 'all';
    document.querySelectorAll('[data-storecat]').forEach((b) => b.classList.toggle('active', b === btn));
    renderStoreCards();
  });
});

$('store-buy-btn').addEventListener('click', () => {
  const item = STORE_ITEMS.find((i) => i.id === selectedStoreItemId);
  if (!item) return;
  const isOwned = (item.kind === 'skin' || item.kind === 'weapon') && unlockedStoreIds.has(item.id);
  if (isOwned) {
    if (item.kind === 'skin') {
      activeSkinId = item.id;
      lobby.setSkin((SKINS.find((s) => s.id === item.id) || SKINS[0]).palette);
    } else if (item.kind === 'weapon' && item.weaponId) {
      lobbyState.activeWeaponId = item.weaponId;
    }
    $('store-msg').textContent = `Equipped ${item.name}!`;
    renderStoreCards();
    return;
  }
  const res = buyStoreItem(lobbyState, item.id, unlockedStoreIds);
  $('store-msg').textContent = res.message;
  if (res.ok) {
    if (res.equipSkinId) {
      const sk = SKINS.find((s) => s.id === res.equipSkinId);
      if (sk) { sk.unlocked = true; activeSkinId = sk.id; }
    }
    syncCurrencyUi();
    renderStoreCards();
  }
});

document.querySelectorAll('[data-royaletype]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeRoyaleType = btn.dataset.royaletype || 'diamond';
    renderRoyalePane();
  });
});
$('royale-ticket-btn').addEventListener('click', () => spinRoyale(1, true));
$('royale-spin1-btn').addEventListener('click', () => spinRoyale(1, false));
$('royale-spin5-btn').addEventListener('click', () => spinRoyale(5, false));

$('dress-equip-btn').addEventListener('click', () => {
  const sk = SKINS.find((s) => s.id === selectedDressSkinId);
  if (!sk) return;
  if (!sk.unlocked) {
    openModal('store');
    return;
  }
  activeSkinId = sk.id;
  lobby.setSkin(sk.palette);
  renderDressPane();
});

$('arsenal-equip-btn').addEventListener('click', () => {
  lobbyState.activeWeaponId = selectedArsenalWeaponId;
  lobby.setWeapon(WEAPONS[selectedArsenalWeaponId]?.kind || 'rifle');
  renderArsenalPane();
});

$('char-fav-btn').addEventListener('click', () => {
  toggleFavoriteCharacter(lobbyState, lobbyState.activeCharacterId);
  renderCharacterCards();
});

$('char-equip-btn').addEventListener('click', () => {
  const ch = activeCharacter();
  if (ch.palette) lobby.setPreviewTarget({ type: 'character', palette: ch.palette });
  lobby.playEmote();
  $('char-msg').textContent = `${ch.name} equipped!`;
  renderCharacterCards();
});

$('char-levelup-btn').addEventListener('click', () => {
  const res = levelUpCharacter(lobbyState, lobbyState.activeCharacterId);
  $('char-msg').textContent = res.message;
  if (res.ok) lobby.playEmote();
  syncCurrencyUi();
  renderCharacterCards();
});

$('prof-edit-toggle').addEventListener('click', () => {
  $('prof-edit-row').classList.toggle('hidden');
});

$('prof-like-btn').addEventListener('click', () => {
  likeProfile(lobbyState);
  renderProfilePane();
});

$('prof-save-btn').addEventListener('click', () => {
  const next = $('prof-name-input').value.trim().toUpperCase();
  if (next.length >= 2) {
    lobbyState.profile.name = next.slice(0, 16);
    $('prof-edit-row').classList.add('hidden');
    syncCurrencyUi();
    renderProfilePane();
  }
});

$('prof-tab-br').addEventListener('click', () => {
  activeProfRankTab = 'br';
  renderProfilePane();
});
$('prof-tab-cs').addEventListener('click', () => {
  activeProfRankTab = 'cs';
  renderProfilePane();
});

$('pass-upgrade-btn').addEventListener('click', () => {
  if (lobbyState.passPremium) return;
  if (lobbyState.diamonds < 120) {
    $('pass-msg').textContent = 'Need 120 Diamonds to unlock Premium Pass';
    return;
  }
  lobbyState.diamonds -= 120;
  lobbyState.passPremium = true;
  lobbyState.passXp += 50;
  syncCurrencyUi();
  renderPassPane();
  $('pass-msg').textContent = 'Premium Booyah Pass unlocked! +50 Pass XP';
});

$('redeem-code-btn').addEventListener('click', () => {
  const res = redeemPromoCode(lobbyState, $('redeem-code-input').value);
  $('redeem-msg').textContent = res.message;
  if (res.ok) {
    $('redeem-code-input').value = '';
    syncCurrencyUi();
  }
});

document.querySelectorAll('.chat-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    activeChatChannel = tab.dataset.channel === 'Team' ? 'Team' : tab.dataset.channel === 'Guild' ? 'Guild' : 'World';
    document.querySelectorAll('.chat-tab').forEach((t) => t.classList.toggle('active', t === tab));
    renderChatPane();
  });
});

$('chat-invite-btn').addEventListener('click', () => {
  postChatMessage(lobbyState, 'World', `Team Invite (${TEAM_MODES[lobbyState.teamMode].label} · ${selectedMapId.toUpperCase()})`);
  renderChatPane();
});

$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('chat-input');
  if (postChatMessage(lobbyState, activeChatChannel, inp.value)) {
    inp.value = '';
    renderChatPane();
  }
});

$('guild-checkin-btn').addEventListener('click', () => {
  if (lobbyState.guild.checkedIn) return;
  lobbyState.guild.checkedIn = true;
  lobbyState.guild.glory += 150;
  lobbyState.gold += 200;
  syncCurrencyUi();
  renderGuildPane();
});

$('add-friend-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const inp = $('add-friend-input');
  const res = addFriendByName(lobbyState, inp.value);
  if (res.ok) {
    inp.value = '';
    $('add-friend-msg').textContent = `Added ${res.friend.name} to your Friend List!`;
    renderFriendRail();
  } else {
    $('add-friend-msg').textContent = res.message;
  }
});

// Character & 3D Preview drag-rotate across all 3D stages + tap emote
function bind3dDragStage(el, allowTapEmote = false) {
  if (!el) return;
  let dragId = null;
  let startX = 0;
  let moved = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragId = e.pointerId;
    startX = e.clientX;
    moved = false;
    try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', (e) => {
    if (dragId !== e.pointerId) return;
    const dx = e.clientX - startX;
    startX = e.clientX;
    if (Math.abs(dx) > 2) moved = true;
    lobby.dragYaw += dx * 0.012;
  });
  const endStage = (e) => {
    if (dragId !== e.pointerId) return;
    dragId = null;
    if (allowTapEmote && !moved) lobby.playEmote();
  };
  el.addEventListener('pointerup', endStage);
  el.addEventListener('pointercancel', endStage);
}
bind3dDragStage($('lb-center-drag'), true);
bind3dDragStage($('prof-3d-stage'), true);
bind3dDragStage($('store-3d-stage'), false);
bind3dDragStage($('royale-3d-stage'), false);
bind3dDragStage($('char-3d-stage'), true);
bind3dDragStage($('dress-3d-stage'), true);
bind3dDragStage($('arsenal-3d-stage'), false);

// Mode & Map Selectors
document.querySelectorAll('.mode-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    const m = btn.dataset.mode;
    selectedMode = m === 'build' ? 'build' : m === 'nobuild' ? 'nobuild' : m === 'training' ? 'training' : 'csrank';
    syncModeUi();
  });
});

document.querySelectorAll('.lb-map-card-opt').forEach((btn) => {
  if (btn.id === 'glbsamplebtn') return;
  btn.addEventListener('click', () => {
    const m = btn.dataset.map;
    selectedMapId = (m === 'military' || m === 'compound' || m === 'peak') ? m : 'clocktower';
    customGlbRoot = null;
    customGlbName = '';
    syncMapUi();
    closeModal();
  });
});

$('glbimportbtn').addEventListener('click', () => $('glbfile').click());
$('glbfile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  $('glbstatus').textContent = 'Loading .GLB...';
  try {
    const buf = await file.arrayBuffer();
    gltfLoader.parse(
      buf,
      '',
      (gltf) => {
        customGlbRoot = gltf.scene || gltf.scenes[0];
        customGlbName = file.name.replace(/\.(glb|gltf)$/i, '');
        selectedMapId = 'glb';
        syncMapUi();
        closeModal();
      },
      () => { $('glbstatus').textContent = 'Invalid .GLB'; }
    );
  } catch {
    $('glbstatus').textContent = 'Error reading .GLB';
  }
  e.target.value = '';
});

$('glbsamplebtn').addEventListener('click', () => {
  const sampleGroup = buildSampleCompoundGroup();
  $('glbstatus').textContent = 'Building .GLB...';
  gltfExporter.parse(
    sampleGroup,
    (res) => {
      gltfLoader.parse(
        res,
        '',
        (gltf) => {
          customGlbRoot = gltf.scene || gltf.scenes[0];
          customGlbName = 'Complejo_3D.glb';
          selectedMapId = 'glb';
          syncMapUi();
          closeModal();
        },
        () => {
          customGlbRoot = sampleGroup;
          customGlbName = 'Complejo_3D';
          selectedMapId = 'glb';
          syncMapUi();
          closeModal();
        }
      );
    },
    () => {
      customGlbRoot = sampleGroup;
      customGlbName = 'Complejo_3D';
      selectedMapId = 'glb';
      syncMapUi();
      closeModal();
    },
    { binary: true }
  );
});

$('glbclearbtn').addEventListener('click', () => {
  customGlbRoot = null;
  customGlbName = '';
  selectedMapId = 'peak';
  syncMapUi();
});

// Luck Royale & Event handlers
$('claim-event-btn').addEventListener('click', () => {
  if (eventClaimed) return;
  eventClaimed = true;
  lobbyState.gold += 600;
  lobbyState.tickets += 2;
  lobbyState.diamonds += 25;
  syncCurrencyUi();
  $('claim-event-btn').textContent = 'Claimed (+600 Gold, +25 Dia, +2 Tickets)';
  $('claim-event-btn').disabled = true;
});

// Clean Free Fire Settings Bindings (Sensitivity, Controls, Display, Audio)
let activeSetCat = 'sensitivity';

const SENS_PRESETS = {
  default: { sens: 1.0, redDot: 1.5, scopeSens: 1.0, scope4x: 1.85, sniperSens: 1.6, freeCam: 1.4 },
  onetap: { sens: 1.95, redDot: 1.9, scopeSens: 1.85, scope4x: 1.8, sniperSens: 1.55, freeCam: 1.7 },
  balanced: { sens: 1.45, redDot: 1.5, scopeSens: 1.4, scope4x: 1.55, sniperSens: 1.35, freeCam: 1.4 },
};

function syncSettingsUi() {
  const s = window.__ffSettings;
  const gen = Math.round((s.sens ?? 1.0) * 100);
  const rd = Math.round((s.redDot ?? 1.5) * 100);
  const sc2 = Math.round((s.scopeSens ?? 1.0) * 100);
  const sc4 = Math.round((s.scope4x ?? 1.85) * 100);
  const snp = Math.round((s.sniperSens ?? 1.6) * 100);
  const fc = Math.round((s.freeCam ?? 1.4) * 100);

  $('set-sens').value = String(gen);
  $('set-sens-val').textContent = String(gen);
  $('set-reddot').value = String(rd);
  $('set-reddot-val').textContent = String(rd);
  $('set-scope-sens').value = String(sc2);
  $('set-scope-sens-val').textContent = String(sc2);
  $('set-4x').value = String(sc4);
  $('set-4x-val').textContent = String(sc4);
  $('set-sniper').value = String(snp);
  $('set-sniper-val').textContent = String(snp);
  $('set-freecam').value = String(fc);
  $('set-freecam-val').textContent = String(fc);
  $('set-preset').value = s.preset || 'default';
  $('set-vol').value = String(s.volume ?? 0.7);
  $('set-vol-val').textContent = `${Math.round((s.volume ?? 0.7) * 100)}%`;
  $('set-aimlock').checked = s.aimLock !== false;
  $('set-leftfire').checked = s.leftFire !== false;
  $('set-quickswitch').checked = s.quickSwitch !== false;
  $('set-dmgnums').checked = s.dmgNums !== false;
  $('set-sfx').checked = s.sfxOn !== false;

  document.querySelectorAll('[data-gfx]').forEach((b) => {
    b.classList.toggle('active', b.dataset.gfx === (s.graphics || 'standard'));
  });
  document.querySelectorAll('[data-fps]').forEach((b) => {
    b.classList.toggle('active', b.dataset.fps === (s.highFps === false ? 'normal' : 'high'));
  });

  $('set-view-sensitivity').classList.toggle('hidden', activeSetCat !== 'sensitivity');
  $('set-view-controls').classList.toggle('hidden', activeSetCat !== 'controls');
  $('set-view-display').classList.toggle('hidden', activeSetCat !== 'display');
  $('set-view-audio').classList.toggle('hidden', activeSetCat !== 'audio');
}
syncSettingsUi();

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(window.__ffSettings)); } catch {}
}

document.querySelectorAll('.ff-set-nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeSetCat = btn.dataset.setcat || 'sensitivity';
    document.querySelectorAll('.ff-set-nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
    syncSettingsUi();
  });
});

const SENS_INPUT_MAP = [
  ['set-sens', 'sens'],
  ['set-reddot', 'redDot'],
  ['set-scope-sens', 'scopeSens'],
  ['set-4x', 'scope4x'],
  ['set-sniper', 'sniperSens'],
  ['set-freecam', 'freeCam'],
];
for (const [elId, prop] of SENS_INPUT_MAP) {
  $(elId).addEventListener('input', (e) => {
    window.__ffSettings[prop] = Math.round(parseFloat(e.target.value)) / 100;
    syncSettingsUi();
    saveSettings();
  });
}

document.querySelectorAll('.ff-step-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = $(btn.dataset.target);
    if (!target) return;
    const step = parseFloat(btn.dataset.step || '0');
    const min = parseFloat(target.min || '0');
    const max = parseFloat(target.max || '200');
    const next = Math.max(min, Math.min(max, parseFloat(target.value) + step));
    target.value = String(next);
    target.dispatchEvent(new Event('input'));
  });
});

$('set-preset').addEventListener('change', (e) => {
  const key = e.target.value;
  const preset = SENS_PRESETS[key] || SENS_PRESETS.default;
  Object.assign(window.__ffSettings, preset, { preset: key });
  syncSettingsUi();
  saveSettings();
});

const resetSettings = () => {
  Object.assign(window.__ffSettings, defaultSettings);
  syncSettingsUi();
  applyRuntimeSettings();
  saveSettings();
};
$('set-reset-btn').addEventListener('click', resetSettings);
$('set-reset-all').addEventListener('click', resetSettings);
$('set-open-hud-btn').addEventListener('click', () => {
  startMatch(selectedMode).then(() => openHudEditor());
});

$('set-vol').addEventListener('input', (e) => {
  window.__ffSettings.volume = parseFloat(e.target.value);
  applyRuntimeSettings();
  syncSettingsUi();
  saveSettings();
});
$('set-aimlock').addEventListener('change', (e) => {
  window.__ffSettings.aimLock = e.target.checked;
  saveSettings();
});
$('set-leftfire').addEventListener('change', (e) => {
  window.__ffSettings.leftFire = e.target.checked;
  applyRuntimeSettings();
  saveSettings();
});
$('set-quickswitch').addEventListener('change', (e) => {
  window.__ffSettings.quickSwitch = e.target.checked;
  saveSettings();
});
$('set-dmgnums').addEventListener('change', (e) => {
  window.__ffSettings.dmgNums = e.target.checked;
  saveSettings();
});
$('set-sfx').addEventListener('change', (e) => {
  window.__ffSettings.sfxOn = e.target.checked;
  applyRuntimeSettings();
  saveSettings();
});
document.querySelectorAll('[data-gfx]').forEach((btn) => {
  btn.addEventListener('click', () => {
    window.__ffSettings.graphics = btn.dataset.gfx || 'standard';
    applyRuntimeSettings();
    syncSettingsUi();
    saveSettings();
  });
});
document.querySelectorAll('[data-fps]').forEach((btn) => {
  btn.addEventListener('click', () => {
    window.__ffSettings.highFps = btn.dataset.fps !== 'normal';
    syncSettingsUi();
    saveSettings();
  });
});

$('startbtn').addEventListener('click', () => startMatch(selectedMode));
$('trainingbtn').addEventListener('click', () => startMatch('training'));
$('resume').addEventListener('click', resume);
$('quit').addEventListener('click', toMenu);
$('again').addEventListener('click', () => startMatch(lastMode));
$('tomenu').addEventListener('click', toMenu);
$('pausebtn').addEventListener('click', (e) => { e.stopPropagation(); pause(); });
$('hudeditbtn').addEventListener('click', (e) => { e.stopPropagation(); openHudEditor(); });
$('customhudbtn').addEventListener('click', () => openHudEditor());
$('hudsavebtn').addEventListener('click', () => exitHudEditor('save'));
$('hudresetbtn').addEventListener('click', () => hud.resetEditor());
$('hudcancelbtn').addEventListener('click', () => exitHudEditor('cancel'));
canvas.addEventListener('click', () => {
  if (state === 'playing' && !input.locked && !input.hudEditMode) {
    if (game?.csRank && game.csRank.isBuyPhase() && game.csRank.shopOpen) {
      game.csRank.toggleShop(false);
    }
    lockPointer();
  }
});

document.addEventListener('pointerlockchange', () => {
  input.locked = document.pointerLockElement === canvas;
  if (!input.locked && state === 'playing' && !NO_LOCK && !isTouchDevice) {
    const inCsBuyOrShop = !!(game?.csRank && (game.csRank.isBuyPhase() || game.csRank.shopOpen));
    if (suppressUnlockPause || inCsBuyOrShop) {
      suppressUnlockPause = false;
      return;
    }
    pause();
  }
});
addEventListener('keydown', (e) => {
  if (state === 'menu') {
    if (e.code === 'KeyB' && !activeModal && !$('chat-drawer').classList.contains('open')) { lobby.playEmote(); return; }
    if (e.code === 'Escape') {
      if ($('chat-drawer').classList.contains('open')) { closeChatDrawer(); return; }
      if (activeModal) { closeModal(); return; }
    }
    if ((e.code === 'Enter' || e.code === 'Space') && !activeModal && !$('chat-drawer').classList.contains('open') && document.activeElement?.tagName !== 'BUTTON' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      startMatch(selectedMode);
      return;
    }
  }
  if (state === 'playing' && e.code === 'KeyB' && game?.csRank) {
    const open = game.csRank.toggleShop();
    if (open) game.onShopOpened?.();
    else game.onShopClosed?.();
    return;
  }
  if (e.code === 'Escape') {
    if (state === 'editing') exitHudEditor('cancel');
    else if (state === 'playing' && game?.csRank && game.csRank.shopOpen) {
      game.csRank.toggleShop(false);
      game.onShopClosed?.();
    } else if (NO_LOCK) {
      if (state === 'playing') pause();
      else if (state === 'paused') resume();
    }
  }
});
addEventListener('blur', () => {
  if (!NO_LOCK && !isTouchDevice && state === 'playing' && !(game?.csRank && (game.csRank.isBuyPhase() || game.csRank.shopOpen))) {
    pause();
  }
});

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  hud._compassW = 0;
  lobby.camera.aspect = innerWidth / innerHeight;
  lobby.camera.updateProjectionMatrix();
  if (game) {
    game.camera.aspect = innerWidth / innerHeight;
    game.camera.updateProjectionMatrix();
    game.fx.onResize(innerWidth, innerHeight);
  }
  if (state === 'menu' || state === 'loading') {
    lobby.update(0);
    renderer.render(lobby.scene, lobby.camera);
  } else if (game) {
    renderer.render(game.scene, game.camera);
  }
}
addEventListener('resize', resize);

function afterDraw(cb) {
  const gl = renderer.getContext();
  const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!sync) {
    setTimeout(() => cb(performance.now()), 80);
    return;
  }
  gl.flush();
  const poll = () => {
    const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (status === gl.UNSIGNALED) {
      setTimeout(poll, 5);
    } else {
      gl.deleteSync(sync);
      setTimeout(() => cb(performance.now()), 80);
    }
  };
  setTimeout(poll, 5);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const pause3d = state === 'menu' && activeModal && !MODAL_3D_PAGES.has(activeModal);
  if ((state === 'menu' || state === 'loading') && !pause3d) {
    lobby.update(dt);
    renderer.render(lobby.scene, lobby.camera);
  } else if (game && (state === 'playing' || state === 'paused' || state === 'ended')) {
    if (state === 'playing' || state === 'ended') game.update(dt);
    renderer.render(game.scene, game.camera);
  }
  input.endFrame();
  if (isSoftwareGl) afterDraw(frame);
  else requestAnimationFrame(frame);
}

resize();
if (!isSoftwareGl) renderer.compile(lobby.scene, lobby.camera);
if (AUTO_START) {
  $('preloader').classList.add('hidden');
  startMatch(selectedMode);
} else {
  preloadAssets();
}
requestAnimationFrame(frame);
window.__state = () => state;
window.__renderStats = () => renderer.info.render;
