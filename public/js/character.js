// Real 3D rigged character loader (./assets/character.glb via GLTFLoader + SkeletonUtils)
// with smooth AnimationMixer state blending, WeaponSocket_R/L attachment, and procedural fallback.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { FBXLoader } from '../vendor/loaders/FBXLoader.js';
import * as SkeletonUtils from '../vendor/utils/SkeletonUtils.js';
import { damp, clamp, lerp } from './util.js';

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const L1 = 0.285;
const L2 = 0.275;
const THIGH = 0.43;
const SHIN = 0.42;
const HIP_Y = 0.93;

const _geoCache = new Map();
const _matCache = new Map();

// --- Shared GLB Character Template (loaded once, cloned via SkeletonUtils) ----
const GLB_URL = './assets/character.glb';
const JUMP_UP_URL = './assets/Jump%20Up.fbx';
const JUMP_DOWN_URL = './assets/Jump%20Down.fbx';
let _glbTemplate = null; // { scene, animations, rigScale }
let _glbPromise = null;
const _pendingChars = new Set();

// --- Shared GLB Weapon Templates (XM8, UMP, Desert Eagle) --------------------
const WEAPON_KEY_ALIASES = { xm8: 'rifle', ump: 'smg', deagle: 'pistol' };
const WEAPON_GLB_SPECS = {
  rifle: {
    url: './assets/weapons/xm8.glb',
    targetLen: 0.90,
    rotY: Math.PI / 2,
    barrelNegX: false,
    gripFracX: 0.315,
    gripFracY: 0.34,
    muzzleFracY: 0.53,
    fore: -0.37,
  },
  smg: {
    url: './assets/weapons/ump.glb',
    targetLen: 0.68,
    rotY: -Math.PI / 2,
    barrelNegX: true,
    gripFracX: 0.61,
    gripFracY: 0.34,
    muzzleFracY: 0.53,
    fore: -0.25,
  },
  pistol: {
    url: './assets/weapons/desert_eagle.glb',
    targetLen: 0.30,
    rotY: Math.PI / 2,
    barrelNegX: false,
    gripFracX: 0.22,
    gripFracY: 0.33,
    muzzleFracY: 0.85,
    fore: -0.07,
  },
};
const _weaponTemplates = {};
let _weaponPromise = null;
const _pendingGuns = new Set();

// Upper-body skeleton subset blended from RifleAim during Walk+Fire / Crouch+Fire / Jump+Fire
const UPPER_AIM_BONES = [
  'mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2',
  'mixamorigNeck', 'mixamorigHead',
  'mixamorigLeftShoulder', 'mixamorigLeftArm', 'mixamorigLeftForeArm', 'mixamorigLeftHand',
  'mixamorigRightShoulder', 'mixamorigRightArm', 'mixamorigRightForeArm', 'mixamorigRightHand',
];

const HAND_FINGER_BONES_R = [
  'mixamorigRightHandThumb1', 'mixamorigRightHandThumb2', 'mixamorigRightHandThumb3',
  'mixamorigRightHandIndex1', 'mixamorigRightHandIndex2', 'mixamorigRightHandIndex3',
  'mixamorigRightHandMiddle1', 'mixamorigRightHandMiddle2', 'mixamorigRightHandMiddle3',
  'mixamorigRightHandRing1', 'mixamorigRightHandRing2', 'mixamorigRightHandRing3',
  'mixamorigRightHandPinky1', 'mixamorigRightHandPinky2', 'mixamorigRightHandPinky3',
];

const HAND_FINGER_BONES_L = [
  'mixamorigLeftHandThumb1', 'mixamorigLeftHandThumb2', 'mixamorigLeftHandThumb3',
  'mixamorigLeftHandIndex1', 'mixamorigLeftHandIndex2', 'mixamorigLeftHandIndex3',
  'mixamorigLeftHandMiddle1', 'mixamorigLeftHandMiddle2', 'mixamorigLeftHandMiddle3',
  'mixamorigLeftHandRing1', 'mixamorigLeftHandRing2', 'mixamorigLeftHandRing3',
  'mixamorigLeftHandPinky1', 'mixamorigLeftHandPinky2', 'mixamorigLeftHandPinky3',
];

function findRigBone(root, baseName) {
  return root.getObjectByName(baseName) || root.getObjectByName(baseName.replace('mixamorig', 'mixamorig:')) || null;
}

function prepareGlbAnimations(rawClips) {
  return (rawClips || []).map((clip) => {
    let c = clip;
    // Use balanced athletic mid-air frames so Jump & RifleJump launch cleanly without squat windup or exaggerated leg split
    if (clip.name === 'Jump' && clip.duration > 0.85) c = THREE.AnimationUtils.subclip(clip, 'Jump', 13, 25, 30);
    else if (clip.name === 'RifleJump' && clip.duration > 0.55) c = THREE.AnimationUtils.subclip(clip, 'RifleJump', 19, 27, 30);
    else if (clip.name === 'Punch' && clip.duration > 0.70) c = THREE.AnimationUtils.subclip(clip, 'Punch', 5, 23, 30);
    c.optimize();
    return c;
  });
}

const _defaultRigInvQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

export function convertMixamoFbxClip(name, rawClipOrGroup, rigQuat = null, trimStart = 0, trimEnd = 0) {
  const rawClip = rawClipOrGroup?.isAnimationClip ? rawClipOrGroup : rawClipOrGroup?.animations?.[0];
  if (!rawClip) return null;
  const rigInvQ = rigQuat ? rigQuat.clone().invert() : _defaultRigInvQ;
  const tracks = [];
  for (let i = 0; i < rawClip.tracks.length; i++) {
    const tr = rawClip.tracks[i];
    if (tr.name.endsWith('.position')) continue; // Capsule physics drives jump height and XZ cleanly
    const normalizedName = tr.name.replace('mixamorig:', 'mixamorig');
    if (normalizedName === 'mixamorigHips.quaternion') {
      const vals = new Float32Array(tr.values.length);
      const q = new THREE.Quaternion();
      for (let j = 0; j < tr.values.length; j += 4) {
        q.fromArray(tr.values, j);
        q.premultiply(rigInvQ);
        q.toArray(vals, j);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(normalizedName, tr.times, vals));
    } else {
      const cloneTr = tr.clone();
      cloneTr.name = normalizedName;
      tracks.push(cloneTr);
    }
  }
  let clip = new THREE.AnimationClip(name, rawClip.duration, tracks);
  if (trimEnd > trimStart) {
    clip = THREE.AnimationUtils.subclip(clip, name, trimStart, trimEnd, 30);
  }
  clip.optimize();
  return clip;
}

export function registerJumpClips(upRaw, downRaw, tpl = _glbTemplate) {
  if (!tpl) return [];
  const rig = tpl.scene?.getObjectByName('CharacterRig');
  const rigQuat = rig ? rig.quaternion : null;
  const added = [];
  const upClip = upRaw ? convertMixamoFbxClip('JumpUp', upRaw, rigQuat, 5, 16) : null;
  const downClip = downRaw ? convertMixamoFbxClip('JumpDown', downRaw, rigQuat, 0, 12) : null;
  if (upClip) added.push(upClip);
  if (downClip) added.push(downClip);
  if (added.length > 0) {
    tpl.animations = tpl.animations.filter((c) => c.name !== 'JumpUp' && c.name !== 'JumpDown').concat(added);
  }
  return added;
}

function extractAimUpperPose(clonedRoot, clips) {
  const aimClip = clips.find((c) => c.name === 'RifleAim') || clips.find((c) => c.name === 'RifleIdle');
  if (!aimClip) return null;
  const tmpMixer = new THREE.AnimationMixer(clonedRoot);
  const act = tmpMixer.clipAction(aimClip);
  act.enabled = true;
  act.play();
  tmpMixer.update(Math.min(0.15, aimClip.duration * 0.5));
  const pose = {};
  for (const name of UPPER_AIM_BONES) {
    const bone = findRigBone(clonedRoot, name);
    if (bone) pose[name] = bone.quaternion.clone();
  }
  for (const name of HAND_FINGER_BONES_R) {
    const bone = findRigBone(clonedRoot, name);
    if (bone) pose[name] = bone.quaternion.clone();
  }
  for (const name of HAND_FINGER_BONES_L) {
    const bone = findRigBone(clonedRoot, name);
    if (bone) pose[name] = bone.quaternion.clone();
  }
  tmpMixer.stopAllAction();
  return pose;
}

export function preloadCharacterModel() {
  if (_glbTemplate) return Promise.resolve(_glbTemplate);
  if (_glbPromise) return _glbPromise;
  if (typeof document === 'undefined') return Promise.resolve(null);

  const gltfLoader = new GLTFLoader();
  const fbxLoader = new FBXLoader();
  const loadGlb = new Promise((resolve) => {
    gltfLoader.load(GLB_URL, resolve, undefined, () => resolve(null));
  });
  const loadFbx = (url) => new Promise((resolve) => {
    fbxLoader.load(url, resolve, undefined, () => resolve(null));
  });

  _glbPromise = Promise.all([loadGlb, loadFbx(JUMP_UP_URL), loadFbx(JUMP_DOWN_URL)]).then(
    ([gltf, upFbx, downFbx]) => {
      const root = gltf?.scene || gltf?.scenes?.[0];
      if (!root) return null;
      root.updateMatrixWorld(true);
      const rig = root.getObjectByName('CharacterRig');
      const rigScale = rig ? Math.max(0.0001, rig.scale.x) : 1;

      root.traverse((obj) => {
        if (obj.isMesh || obj.isSkinnedMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj.geometry) {
            obj.geometry.userData.shared = true;
            // Generous bounding sphere so SkinnedMesh stays visible during extreme poses without disabling culling
            obj.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 2.5);
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            m.userData.shared = true;
            if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
            if (m.roughness === undefined || m.roughness > 0.92) m.roughness = 0.68;
            if (m.metalness === undefined) m.metalness = 0.1;
            m.needsUpdate = true;
          }
        }
      });

      const clips = prepareGlbAnimations(gltf.animations);
      const tpl = {
        scene: root,
        animations: clips,
        rigScale,
        subclipped: true,
        aimUpperPose: null,
      };
      registerJumpClips(upFbx, downFbx, tpl);
      _glbTemplate = tpl;
      for (const ch of _pendingChars) ch._attachGlbTemplate(_glbTemplate);
      _pendingChars.clear();
      return _glbTemplate;
    }
  );
  return _glbPromise;
}

function normalizeWeaponTemplate(kind, root) {
  const canonical = WEAPON_KEY_ALIASES[kind] || kind;
  const spec = WEAPON_GLB_SPECS[canonical];
  if (!spec || !root) return null;

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3());
  const scale = spec.targetLen / Math.max(0.0001, size.x);

  const gx = box.min.x + size.x * spec.gripFracX;
  const gy = box.min.y + size.y * spec.gripFracY;
  const gz = (box.min.z + box.max.z) * 0.5;
  const mx = spec.barrelNegX ? box.min.x : box.max.x;
  const my = box.min.y + size.y * spec.muzzleFracY;

  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      if (obj.geometry) obj.geometry.userData.shared = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        m.userData.shared = true;
        if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
        m.roughness = canonical === 'smg' ? Math.min(m.roughness ?? 0.62, 0.65) : Math.min(m.roughness ?? 0.52, 0.52);
        m.metalness = canonical === 'smg' ? 0.06 : 0.24;
        m.needsUpdate = true;
      }
    }
  });

  // Anchor native pistol grip directly at (0,0,0) and rotate around Y so barrel points forward (-Z)
  const inner = new THREE.Group();
  root.position.set(-gx, -gy, -gz);
  inner.add(root);

  const pivot = new THREE.Group();
  inner.rotation.y = spec.rotY ?? Math.PI / 2;
  inner.scale.setScalar(scale);
  inner.position.set(0, 0, 0);
  pivot.add(inner);

  const muzzlePos = new THREE.Vector3(
    0,
    (my - gy) * scale,
    -Math.abs(mx - gx) * scale
  );

  return { scene: pivot, muzzlePos, fore: spec.fore };
}

function applyWeaponTemplate(entry, tpl) {
  if (!entry || !tpl || entry.applied) return;
  entry.applied = true;
  if (entry.procGroup) {
    entry.group.remove(entry.procGroup);
  }
  const meshClone = tpl.scene.clone(true);
  entry.group.add(meshClone);
  const ud = entry.group.userData;
  ud.isGlb = true;
  ud.gripR.set(0, 0, 0);
  if (ud.isSocket) entry.group.position.set(0, 0, 0);
  ud.muzzle.position.copy(tpl.muzzlePos);
  ud.flash.position.copy(tpl.muzzlePos);
  ud.flash.position.z -= 0.14;
  ud.fore = tpl.fore;
  ud.gripL.set(0, -0.012, tpl.fore);
  // Merged GLB weapons must not hide the entire mesh during reload
  ud.mag = new THREE.Object3D();
}

export function registerWeaponTemplate(kind, root) {
  const canonical = WEAPON_KEY_ALIASES[kind] || kind;
  const tpl = normalizeWeaponTemplate(canonical, root);
  if (!tpl) return null;
  _weaponTemplates[canonical] = tpl;
  if (canonical !== kind) _weaponTemplates[kind] = tpl;
  for (const pending of _pendingGuns) {
    const pk = WEAPON_KEY_ALIASES[pending.kind] || pending.kind;
    if (pending.kind === kind || pk === canonical) applyWeaponTemplate(pending, tpl);
  }
  return tpl;
}

export function preloadWeaponModels() {
  if (Object.keys(WEAPON_GLB_SPECS).every((k) => !!_weaponTemplates[k])) {
    return Promise.resolve(_weaponTemplates);
  }
  if (_weaponPromise) return _weaponPromise;
  if (typeof document === 'undefined') return Promise.resolve(_weaponTemplates);

  const loader = new GLTFLoader();
  const entries = Object.entries(WEAPON_GLB_SPECS);
  _weaponPromise = Promise.all(
    entries.map(([kind, spec]) => new Promise((resolve) => {
      loader.load(
        spec.url,
        (gltf) => {
          const root = gltf.scene || gltf.scenes?.[0];
          const tpl = registerWeaponTemplate(kind, root);
          resolve(tpl);
        },
        undefined,
        () => resolve(null)
      );
    }))
  ).then(() => {
    for (const pending of _pendingGuns) {
      if (pending.applied) _pendingGuns.delete(pending);
    }
    return _weaponTemplates;
  });
  return _weaponPromise;
}

function mat(color, extra = {}) {
  const metalness = extra.metalness ?? 0.2;
  const roughness = extra.roughness ?? 0.58;
  const emissive = extra.emissive ?? 0;
  const emissiveIntensity = extra.emissiveIntensity ?? 0;
  const flatShading = extra.flatShading ?? false;
  const key = `${color}_${metalness}_${roughness}_${emissive}_${emissiveIntensity}_${flatShading}`;
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      flatShading,
      ...extra,
    });
    m.userData.shared = true;
    _matCache.set(key, m);
  }
  return m;
}

function cachedGeo(key, factory) {
  let g = _geoCache.get(key);
  if (!g) {
    g = factory();
    g.userData.shared = true;
    _geoCache.set(key, g);
  }
  return g;
}

function part(geo, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = shadow;
  return m;
}

function box(w, h, d) {
  return cachedGeo(`b_${w}_${h}_${d}`, () => new THREE.BoxGeometry(w, h, d));
}

function cyl(rt, rb, len, seg = 12) {
  return cachedGeo(`c_${rt}_${rb}_${len}_${seg}`, () => new THREE.CylinderGeometry(rt, rb, len, seg));
}

function sphere(r, w = 14, h = 10) {
  return cachedGeo(`s_${r}_${w}_${h}`, () => new THREE.SphereGeometry(r, w, h));
}

function capsule(r, len, capSeg = 4, radSeg = 10) {
  return cachedGeo(`cap_${r}_${len}_${capSeg}_${radSeg}`, () => new THREE.CapsuleGeometry(r, len, capSeg, radSeg));
}

function lathe(key, pts, seg = 14) {
  return cachedGeo(`lat_${key}_${seg}`, () => {
    const v = pts.map(([r, y]) => new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(v, seg);
    g.computeVertexNormals();
    return g;
  });
}

function extrudedRoundedRect(key, w, h, depth, radius = 0.01, bevel = 0.008) {
  return cachedGeo(`ext_${key}_${w}_${h}_${depth}_${radius}_${bevel}`, () => {
    const hw = w / 2, hh = h / 2, r = Math.min(radius, hw * 0.45, hh * 0.45);
    const shape = new THREE.Shape();
    shape.moveTo(-hw + r, -hh);
    shape.lineTo(hw - r, -hh);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
    shape.lineTo(hw, hh - r);
    shape.quadraticCurveTo(hw, hh, hw - r, hh);
    shape.lineTo(-hw + r, hh);
    shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
    shape.lineTo(-hw, -hh + r);
    shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 5,
    });
    g.center();
    g.computeVertexNormals();
    return g;
  });
}

const GEO = {
  torso: () => lathe('torso', [
    [0.01, 0.0], [0.145, 0.02], [0.135, 0.14], [0.155, 0.28],
    [0.188, 0.43], [0.172, 0.52], [0.085, 0.56], [0.01, 0.56],
  ], 16),
  thigh: () => lathe('thigh', [
    [0.01, -0.43], [0.064, -0.42], [0.072, -0.28], [0.088, -0.11], [0.092, -0.02], [0.01, 0.0],
  ], 12),
  shin: () => lathe('shin', [
    [0.01, -0.42], [0.048, -0.40], [0.056, -0.28], [0.068, -0.14], [0.063, -0.02], [0.01, 0.0],
  ], 12),
  upperArm: () => lathe('uarm', [
    [0.01, -L1], [0.045, -L1 + 0.01], [0.052, -L1 * 0.55], [0.060, -0.04], [0.056, 0.0], [0.01, 0.0],
  ], 12),
  foreArm: () => lathe('farm', [
    [0.01, -L2], [0.036, -L2 + 0.01], [0.046, -L2 * 0.45], [0.049, -0.02], [0.01, 0.0],
  ], 12),
  pelvis: () => lathe('pelvis', [
    [0.01, -0.08], [0.145, -0.05], [0.158, 0.05], [0.148, 0.11], [0.01, 0.12],
  ], 14),
  vestFront: () => extrudedRoundedRect('vestF', 0.29, 0.30, 0.055, 0.035, 0.01),
  vestBack: () => extrudedRoundedRect('vestB', 0.27, 0.31, 0.05, 0.03, 0.01),
  pack: () => extrudedRoundedRect('pack', 0.22, 0.27, 0.095, 0.03, 0.012),
  bootUpper: () => extrudedRoundedRect('bootU', 0.098, 0.082, 0.21, 0.025, 0.009),
  bootSole: () => extrudedRoundedRect('bootS', 0.106, 0.034, 0.235, 0.02, 0.005),
  palm: () => extrudedRoundedRect('palm', 0.058, 0.072, 0.034, 0.012, 0.005),
  fingers: () => capsule(0.017, 0.045, 3, 8),
  thumb: () => capsule(0.012, 0.032, 3, 7),
  headSkull: () => sphere(0.112, 18, 14),
  jaw: () => sphere(0.086, 14, 10),
  hairTop: () => sphere(0.118, 16, 12),
  kneePad: () => extrudedRoundedRect('kpad', 0.10, 0.095, 0.04, 0.025, 0.008),
};

const _flashGeo = (() => {
  const g = new THREE.ConeGeometry(0.07, 0.28, 8, 1, true);
  g.userData.shared = true;
  return g;
})();
const _flashMat = (() => {
  const m = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  m.userData.shared = true;
  return m;
})();

function makeCurvedMagGeo(key, radius, arc, width, thickness) {
  return cachedGeo(`mag_${key}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -radius * 0.45, -arc * 0.15),
      new THREE.Vector3(0, -radius * 0.9, -arc * 0.55),
    ]);
    const g = new THREE.TubeGeometry(curve, 6, thickness, 6, false);
    g.scale(width / (thickness * 2), 1, 1.35);
    g.computeVertexNormals();
    return g;
  });
}

// --- Detailed Multi-Part 3D Firearms (Real GLB models + procedural fallback) ---
export function makeGun(kind, accent) {
  const g = new THREE.Group();
  const proc = new THREE.Group();
  const gunmetal = mat(0x282b34, { metalness: 0.78, roughness: 0.30 });
  const steel = mat(0x5b6272, { metalness: 0.85, roughness: 0.26 });
  const polymer = mat(0x1b1d22, { metalness: 0.18, roughness: 0.65 });
  const wood = mat(0x6e4328, { metalness: 0.08, roughness: 0.68 });
  const brass = mat(0xcfa14b, { metalness: 0.88, roughness: 0.25 });
  const acc = mat(accent, { metalness: 0.55, roughness: 0.32, emissive: accent, emissiveIntensity: 0.35 });
  const opticLens = mat(0x45f5e0, { metalness: 0.9, roughness: 0.1, emissive: accent, emissiveIntensity: 0.9 });

  const muzzle = new THREE.Object3D();
  let mag;
  let fore = -0.36;
  const specKind = WEAPON_KEY_ALIASES[kind] || kind;

  const tpl = _weaponTemplates[kind] || _weaponTemplates[specKind];
  if (!tpl) {
    const addCylZ = (rTop, rBot, len, material, x, y, z, seg = 12) => {
      const m = part(cyl(rTop, rBot, len, seg), material, x, y, z, false);
      m.rotation.x = Math.PI / 2;
      proc.add(m);
      return m;
    };

    if (specKind === 'rifle') {
      proc.add(part(extrudedRoundedRect('ar_rec', 0.056, 0.088, 0.36, 0.01, 0.005), gunmetal, 0, 0.032, -0.09, false));
      proc.add(part(extrudedRoundedRect('ar_up', 0.050, 0.044, 0.42, 0.008, 0.004), steel, 0, 0.068, -0.14, false));
      proc.add(part(box(0.028, 0.012, 0.38), polymer, 0, 0.095, -0.14, false));
      proc.add(part(extrudedRoundedRect('ar_holo', 0.038, 0.042, 0.085, 0.006, 0.003), polymer, 0, 0.118, -0.07, false));
      proc.add(part(box(0.026, 0.022, 0.01), opticLens, 0, 0.120, -0.08, false));
      proc.add(part(extrudedRoundedRect('ar_hg', 0.052, 0.060, 0.25, 0.012, 0.004), polymer, 0, 0.046, -0.39, false));
      proc.add(part(box(0.056, 0.016, 0.16), acc, 0, 0.048, -0.39, false));
      addCylZ(0.015, 0.016, 0.09, polymer, 0, -0.018, -0.38, 10);
      proc.children[proc.children.length - 1].rotation.x = 0.08;
      addCylZ(0.012, 0.014, 0.24, steel, 0, 0.052, -0.60, 12);
      addCylZ(0.019, 0.019, 0.048, gunmetal, 0, 0.052, -0.71, 10);
      proc.add(part(box(0.022, 0.026, 0.026), steel, 0, 0.076, -0.51, false));
      const grip = part(extrudedRoundedRect('ar_grip', 0.034, 0.115, 0.048, 0.008, 0.004), polymer, 0, -0.052, 0.038, false);
      grip.rotation.x = 0.32;
      proc.add(grip);
      proc.add(part(extrudedRoundedRect('ar_stk', 0.042, 0.095, 0.23, 0.012, 0.005), polymer, 0, 0.024, 0.19, false));
      proc.add(part(box(0.046, 0.115, 0.028), gunmetal, 0, 0.015, 0.295, false));
      proc.add(part(box(0.012, 0.014, 0.045), steel, 0.032, 0.068, -0.04, false));
      mag = part(makeCurvedMagGeo('ar', 0.16, 0.06, 0.028, 0.026), acc, 0, -0.025, -0.145, false);
      muzzle.position.set(0, 0.052, -0.74);
      fore = -0.37;
    } else if (specKind === 'shotgun') {
      proc.add(part(extrudedRoundedRect('sg_rec', 0.060, 0.092, 0.34, 0.012, 0.005), steel, 0, 0.034, -0.07, false));
      addCylZ(0.020, 0.022, 0.52, gunmetal, 0, 0.058, -0.47, 14);
      addCylZ(0.015, 0.015, 0.44, steel, 0, 0.018, -0.43, 12);
      addCylZ(0.024, 0.023, 0.045, brass, 0, 0.058, -0.73, 12);
      proc.add(part(extrudedRoundedRect('sg_pump', 0.064, 0.056, 0.18, 0.014, 0.005), wood, 0, 0.012, -0.39, false));
      proc.add(part(box(0.066, 0.014, 0.12), acc, 0, 0.016, -0.39, false));
      for (let s = 0; s < 4; s++) {
        proc.add(part(cyl(0.007, 0.007, 0.044, 8), brass, 0.034, 0.032, -0.13 + s * 0.024, false));
      }
      const grip = part(extrudedRoundedRect('sg_grip', 0.038, 0.11, 0.052, 0.009, 0.004), wood, 0, -0.048, 0.045, false);
      grip.rotation.x = 0.36;
      proc.add(grip);
      proc.add(part(extrudedRoundedRect('sg_stk', 0.044, 0.096, 0.25, 0.014, 0.005), wood, 0, 0.006, 0.20, false));
      mag = part(box(0.040, 0.022, 0.12), acc, 0, -0.012, -0.11, false);
      muzzle.position.set(0, 0.058, -0.76);
      fore = -0.38;
    } else if (specKind === 'pistol') {
      proc.add(part(extrudedRoundedRect('pis_frm', 0.032, 0.042, 0.19, 0.007, 0.003), polymer, 0, 0.014, -0.05, false));
      proc.add(part(extrudedRoundedRect('pis_sld', 0.034, 0.036, 0.21, 0.006, 0.003), steel, 0, 0.044, -0.055, false));
      proc.add(part(box(0.036, 0.010, 0.12), acc, 0, 0.044, -0.055, false));
      addCylZ(0.010, 0.010, 0.055, gunmetal, 0, 0.042, -0.18, 10);
      proc.add(part(box(0.012, 0.012, 0.014), opticLens, 0, 0.068, -0.145, false));
      proc.add(part(box(0.018, 0.012, 0.014), polymer, 0, 0.068, 0.03, false));
      const grip = part(extrudedRoundedRect('pis_grip', 0.030, 0.105, 0.042, 0.008, 0.003), polymer, 0, -0.042, 0.025, false);
      grip.rotation.x = 0.26;
      proc.add(grip);
      mag = part(extrudedRoundedRect('pis_mag', 0.024, 0.075, 0.034, 0.005, 0.002), acc, 0, -0.068, 0.032, false);
      mag.rotation.x = 0.26;
      muzzle.position.set(0, 0.044, -0.22);
      fore = -0.11;
    } else {
      proc.add(part(extrudedRoundedRect('smg_rec', 0.052, 0.096, 0.29, 0.012, 0.005), gunmetal, 0, 0.034, -0.07, false));
      proc.add(part(extrudedRoundedRect('smg_shroud', 0.044, 0.052, 0.14, 0.010, 0.004), polymer, 0, 0.042, -0.24, false));
      addCylZ(0.018, 0.018, 0.15, steel, 0, 0.046, -0.36, 12);
      proc.add(part(box(0.028, 0.028, 0.055), polymer, 0, 0.095, -0.06, false));
      proc.add(part(box(0.020, 0.018, 0.008), opticLens, 0, 0.096, -0.065, false));
      proc.add(part(box(0.056, 0.015, 0.12), acc, 0, 0.046, -0.18, false));
      const grip = part(extrudedRoundedRect('smg_grip', 0.034, 0.105, 0.046, 0.008, 0.004), polymer, 0, -0.048, 0.038, false);
      grip.rotation.x = 0.26;
      proc.add(grip);
      proc.add(part(box(0.026, 0.024, 0.16), steel, 0, 0.042, 0.14, false));
      proc.add(part(box(0.032, 0.085, 0.022), polymer, 0, 0.022, 0.22, false));
      mag = part(extrudedRoundedRect('smg_mag', 0.028, 0.19, 0.040, 0.006, 0.003), acc, 0, -0.095, -0.145, false);
      mag.rotation.x = 0.18;
      muzzle.position.set(0, 0.046, -0.44);
      fore = -0.23;
    }
    proc.add(mag);
    g.add(proc);
  } else {
    mag = new THREE.Object3D();
    muzzle.position.copy(tpl.muzzlePos);
    fore = tpl.fore;
    g.add(tpl.scene.clone(true));
  }

  g.add(muzzle);
  const flash = new THREE.Mesh(_flashGeo, _flashMat);
  flash.rotation.x = Math.PI / 2;
  flash.position.copy(muzzle.position);
  flash.position.z -= 0.14;
  flash.visible = false;
  g.add(flash);

  const gripR = tpl
    ? new THREE.Vector3(0, 0, 0)
    : (specKind === 'pistol' ? new THREE.Vector3(0, -0.025, 0.014) : new THREE.Vector3(0, -0.052, 0.036));
  const gripL = new THREE.Vector3(0, -0.012, fore);

  g.userData = { muzzle, mag, flash, fore, gripR, gripL, flashT: 0, isGlb: !!tpl, isSocket: false };

  if (!tpl && WEAPON_GLB_SPECS[specKind]) {
    _pendingGuns.add({ group: g, kind: specKind, procGroup: proc, applied: false });
    preloadWeaponModels();
  }
  return g;
}

// Handheld 3D Gloo Wall Frost Core prop carried in the player's right hand when glooHeld is active
function makeGlooProp() {
  const g = new THREE.Group();
  const collar = mat(0x222836, { metalness: 0.72, roughness: 0.34 });
  const cryo = mat(0x45bfff, { metalness: 0.25, roughness: 0.24, emissive: 0x1a7eff, emissiveIntensity: 0.85, flatShading: true });
  const crest = mat(0xc6f6ff, { metalness: 0.15, roughness: 0.2, emissive: 0x62d9ff, emissiveIntensity: 0.55, flatShading: true });

  const body = part(cachedGeo('gloo_prop_core', () => new THREE.DodecahedronGeometry(0.088, 0)), cryo, 0, 0.025, -0.02, false);
  body.scale.set(0.95, 1.18, 0.85);
  const band = part(cyl(0.052, 0.056, 0.052, 10), collar, 0, -0.045, -0.01, false);
  const shard = part(cachedGeo('gloo_prop_shard', () => new THREE.OctahedronGeometry(0.052, 0)), crest, 0, 0.105, -0.02, false);
  shard.scale.set(0.85, 1.35, 0.65);

  g.add(band, body, shard);
  return g;
}

// --- Scratch Math (Zero per-frame allocations) -------------------------------
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _f = new THREE.Vector3();
const _wPosR = new THREE.Vector3();
const _wPosL = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _charFwd = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _qSock = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qd = new THREE.Quaternion();
const _ql = new THREE.Quaternion();
const _curY = new THREE.Vector3();
const _tgtDir = new THREE.Vector3();

const SHOULDER_R = new THREE.Vector3(0.215, 0.485, 0.0);
const SHOULDER_L = new THREE.Vector3(-0.215, 0.485, 0.0);
const POLE_R = new THREE.Vector3(0.65, -0.95, 0.42);
const POLE_L = new THREE.Vector3(-0.65, -0.95, 0.42);
const BELT = new THREE.Vector3(-0.14, -0.02, -0.14);
const REST_L = new THREE.Vector3(-0.26, 0.04, -0.12);

// Rotates a skeleton bone's local +Y limb axis cleanly toward a character-space direction (+X right, +Y up, -Z forward)
function aimBoneCharDir(rootQuat, bone, cx, cy, cz, weight) {
  if (!bone || weight <= 0.005) return;
  _tgtDir.set(cx, cy, cz).normalize().applyQuaternion(rootQuat);
  aimBoneWorldDir(bone, _tgtDir.x, _tgtDir.y, _tgtDir.z, weight);
}

function aimBoneWorldDir(bone, wx, wy, wz, weight) {
  if (!bone || weight <= 0.005) return;
  _tgtDir.set(wx, wy, wz).normalize();
  bone.getWorldQuaternion(_qb);
  _curY.set(0, 1, 0).applyQuaternion(_qb).normalize();
  _qd.setFromUnitVectors(_curY, _tgtDir);
  _qd.multiply(_qb);
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_qp).invert();
    _ql.copy(_qp).multiply(_qd);
  } else {
    _ql.copy(_qd);
  }
  bone.quaternion.slerp(_ql, clamp(weight, 0, 1));
  bone.updateMatrixWorld(true);
}

// --- Character Class (Real GLB + AnimationMixer + Fallback) ------------------
export class Character {
  constructor({ body = 0x2f2b3c, accent = 0x2de2c8, visor = 0xa8fff2, skin = 0xd6a382 } = {}) {
    const root = this.root = new THREE.Group();
    this.bodyColor = body;
    this.accent = accent;

    // Fallback procedural group (hidden automatically once character.glb attaches)
    this.procGroup = new THREE.Group();
    root.add(this.procGroup);

    const baseCol = new THREE.Color(body);
    const pantsCol = baseCol.clone().multiplyScalar(0.52).getHex();
    const darkGearCol = baseCol.clone().multiplyScalar(0.32).lerp(new THREE.Color(0x1b1e28), 0.5).getHex();
    const hairCol = baseCol.getHSL({ h: 0, s: 0, l: 0 }).l < 0.2 ? 0x1e2028 : 0x2a1f1b;

    const mJacket = mat(body, { roughness: 0.62, metalness: 0.12 });
    const mPants = mat(pantsCol, { roughness: 0.72, metalness: 0.08 });
    const mGear = mat(darkGearCol, { roughness: 0.46, metalness: 0.35 });
    const mArmor = mat(0x23262f, { roughness: 0.38, metalness: 0.65 });
    const mMetal = mat(0x8892a4, { roughness: 0.25, metalness: 0.88 });
    const mAcc = mat(accent, { roughness: 0.36, metalness: 0.45, emissive: accent, emissiveIntensity: 0.16 });
    const mSkin = mat(skin, { roughness: 0.58, metalness: 0.02 });
    const mHair = mat(hairCol, { roughness: 0.78, metalness: 0.05 });
    const mVisor = mat(visor, { roughness: 0.16, metalness: 0.85, emissive: visor, emissiveIntensity: 0.95 });
    const mGlove = mat(0x1a1c22, { roughness: 0.55, metalness: 0.25 });
    const mBoot = mat(0x16181e, { roughness: 0.48, metalness: 0.28 });
    const mTool = mat(0x9b6bff, { emissive: 0x9b6bff, emissiveIntensity: 1.8, roughness: 0.28, metalness: 0.5 });

    this.pelvis = new THREE.Group();
    this.procGroup.add(this.pelvis);

    this.lower = new THREE.Group();
    this.pelvis.add(this.lower);
    this.lower.add(part(GEO.pelvis(), mPants, 0, -0.02, 0, true));
    this.lower.add(part(cyl(0.155, 0.155, 0.055, 14), mArmor, 0, 0.075, 0, false));
    this.lower.add(part(box(0.065, 0.055, 0.03), mAcc, 0, 0.075, -0.155, false));

    const mkLeg = (side) => {
      const leg = new THREE.Group();
      leg.position.set(0.105 * side, -0.01, 0);
      leg.add(part(sphere(0.078, 10, 8), mPants, 0, -0.01, 0, false));
      leg.add(part(GEO.thigh(), mPants, 0, 0, 0, true));
      const shin = new THREE.Group();
      shin.position.y = -THIGH;
      shin.add(part(sphere(0.062, 10, 8), mPants, 0, 0, 0, false));
      shin.add(part(GEO.kneePad(), mArmor, 0, -0.015, -0.056, false));
      shin.add(part(GEO.shin(), mPants, 0, 0, 0, true));
      const foot = new THREE.Group();
      foot.position.set(0, -SHIN, 0);
      foot.add(part(GEO.bootUpper(), mBoot, 0, -0.028, -0.038, true));
      foot.add(part(GEO.bootSole(), mArmor, 0, -0.068, -0.040, false));
      shin.add(foot);
      leg.add(shin);
      this.lower.add(leg);
      return { leg, shin, foot };
    };
    this.legL = mkLeg(-1);
    this.legR = mkLeg(1);

    const spine = this.spine = new THREE.Group();
    spine.position.y = 0.085;
    this.pelvis.add(spine);
    spine.add(part(GEO.torso(), mJacket, 0, 0.0, 0, true));
    spine.add(part(GEO.vestFront(), mArmor, 0, 0.34, -0.142, true));
    spine.add(part(GEO.vestBack(), mArmor, 0, 0.34, 0.135, true));
    spine.add(part(GEO.pack(), mGear, 0, 0.34, 0.20, true));

    const head = this.head = new THREE.Group();
    head.position.set(0, 0.59, 0);
    head.add(part(cyl(0.052, 0.062, 0.10, 12), mSkin, 0, 0.02, 0, false));
    const skull = part(GEO.headSkull(), mSkin, 0, 0.135, 0.005, true);
    skull.scale.set(0.94, 1.06, 1.02);
    head.add(skull);
    const hair = part(GEO.hairTop(), mHair, 0, 0.158, 0.015, true);
    hair.scale.set(0.98, 0.92, 1.04);
    head.add(hair);
    head.add(part(extrudedRoundedRect('visor_l', 0.154, 0.034, 0.018, 0.009, 0.002), mVisor, 0, 0.146, -0.112, false));
    spine.add(head);

    const mkArm = (side) => {
      const upper = new THREE.Group();
      upper.add(part(GEO.upperArm(), mJacket, 0, 0, 0, true));
      const lower = new THREE.Group();
      lower.add(part(GEO.foreArm(), mSkin, 0, 0, 0, true));
      const hand = new THREE.Group();
      hand.position.set(0, -L2, 0);
      hand.add(part(GEO.palm(), mGlove, 0, -0.035, 0, false));
      const fingers = part(GEO.fingers(), mGlove, 0, -0.068, -0.012, false);
      fingers.rotation.z = Math.PI / 2;
      fingers.rotation.y = 0.25 * side;
      hand.add(fingers);
      lower.add(hand);
      spine.add(upper, lower);
      return { upper, lower, hand };
    };
    this.armL = mkArm(-1);
    this.armR = mkArm(1);

    this.gunHolder = new THREE.Group();
    spine.add(this.gunHolder);
    this.guns = {};
    this.activeKind = null;
    this.gun = null;

    this.tool = new THREE.Group();
    this.tool.add(part(extrudedRoundedRect('tool_body', 0.07, 0.07, 0.16, 0.012, 0.005), mArmor, 0, 0, -0.05, false));
    this.tool.add(part(box(0.095, 0.095, 0.024), mTool, 0, 0, -0.14, false));
    this.tool.visible = false;
    this.gunHolder.add(this.tool);

    this.handGloo = makeGlooProp();
    this.handGloo.visible = false;
    this.gunHolder.add(this.handGloo);

    // GLB runtime state
    this.hasGlb = false;
    this.modelPivot = null;
    this.mixer = null;
    this.actions = {};
    this.activeActionName = '';
    this.socketR = null;
    this.socketL = null;
    this.spine1 = null;
    this.spine2 = null;
    this.rightUpLeg = null;
    this.rightLegBone = null;
    this.leftUpLegBone = null;
    this.leftLegBone = null;
    this.rightArmBone = null;
    this.rightForeArmBone = null;
    this.rightHandBone = null;
    this.leftArmBone = null;
    this.leftForeArmBone = null;
    this.leftHandBone = null;
    this.headBone = null;
    this.socketGunPivot = null;
    this.backMount = null;
    this.thighMount = null;
    this.socketGuns = {};
    this.holsterGuns = {};
    this.socketTool = null;
    this.socketGloo = null;
    this.aimUpperBones = [];
    this.gripFingerBonesR = [];
    this.gripFingerBonesL = [];
    this.aimUpperW = 0;
    this.pistolReadyW = 0;
    this.pistolAimW = 0;
    this.jumpPoseW = 0;
    this.glooHoldW = 0;
    this.switchReachW = 0;
    this.switchSwapped = true;
    this.skinnedMeshes = [];
    this.recentFireT = 0;
    this._animAcc = 0;
    this._lastPunchSeq = -1;
    this._lastJumpSeq = -1;
    this._shadowOn = true;
    this._lastHolsterShown = null;

    this.phase = 0;
    this.idleT = Math.random() * 6.28;
    this.cw = 0;
    this.sw = 0;
    this.aw = 0;
    this.run = 0;
    this.sprintW = 0;
    this.twist = 0;
    this.buildW = 0;
    this.landDip = 0;
    this.wasGrounded = true;
    this.stepped = false;

    if (_glbTemplate) {
      this._attachGlbTemplate(_glbTemplate);
    } else {
      _pendingChars.add(this);
      preloadCharacterModel();
    }
  }

  _attachGlbTemplate(tpl) {
    if (this.hasGlb) return;
    this.hasGlb = true;
    this.procGroup.visible = false;

    if (!tpl.subclipped) {
      tpl.animations = prepareGlbAnimations(tpl.animations);
      tpl.subclipped = true;
    }

    const cloned = SkeletonUtils.clone(tpl.scene);
    // Rotate +PI around Y so GLB's +Z front matches our game's -Z forward axis
    const pivot = this.modelPivot = new THREE.Group();
    pivot.rotation.y = Math.PI;
    pivot.add(cloned);
    this.root.add(pivot);

    this.skinnedMeshes = [];
    cloned.traverse((o) => {
      if (o.isSkinnedMesh || o.isMesh) {
        this.skinnedMeshes.push(o);
      }
    });

    this.socketR = cloned.getObjectByName('WeaponSocket_R') || findRigBone(cloned, 'mixamorigRightHand');
    this.socketL = cloned.getObjectByName('WeaponSocket_L') || findRigBone(cloned, 'mixamorigLeftHand');
    this.spine1 = findRigBone(cloned, 'mixamorigSpine1');
    this.spine2 = findRigBone(cloned, 'mixamorigSpine2');
    this.rightUpLeg = findRigBone(cloned, 'mixamorigRightUpLeg');
    this.rightLegBone = findRigBone(cloned, 'mixamorigRightLeg');
    this.leftUpLegBone = findRigBone(cloned, 'mixamorigLeftUpLeg');
    this.leftLegBone = findRigBone(cloned, 'mixamorigLeftLeg');
    this.rightArmBone = findRigBone(cloned, 'mixamorigRightArm');
    this.rightForeArmBone = findRigBone(cloned, 'mixamorigRightForeArm');
    this.rightHandBone = findRigBone(cloned, 'mixamorigRightHand');
    this.leftArmBone = findRigBone(cloned, 'mixamorigLeftArm');
    this.leftForeArmBone = findRigBone(cloned, 'mixamorigLeftForeArm');
    this.leftHandBone = findRigBone(cloned, 'mixamorigLeftHand');
    this.headBone = findRigBone(cloned, 'mixamorigHead');

    if (!tpl.aimUpperPose) {
      tpl.aimUpperPose = extractAimUpperPose(cloned, tpl.animations);
    }
    this.aimUpperBones = [];
    this.gripFingerBonesR = [];
    this.gripFingerBonesL = [];
    if (tpl.aimUpperPose) {
      for (const name of UPPER_AIM_BONES) {
        const bone = findRigBone(cloned, name);
        const q = tpl.aimUpperPose[name];
        if (bone && q) this.aimUpperBones.push({ bone, q });
      }
      for (const name of HAND_FINGER_BONES_R) {
        const bone = findRigBone(cloned, name);
        const q = tpl.aimUpperPose[name];
        if (bone && q) this.gripFingerBonesR.push({ bone, q });
      }
      for (const name of HAND_FINGER_BONES_L) {
        const bone = findRigBone(cloned, name);
        const q = tpl.aimUpperPose[name];
        if (bone && q) this.gripFingerBonesL.push({ bone, q });
      }
    }

    // Setup AnimationMixer & pre-create actions for every clip
    const mixer = this.mixer = new THREE.AnimationMixer(cloned);
    for (const clip of tpl.animations) {
      const act = mixer.clipAction(clip);
      if (clip.name === 'Jump' || clip.name === 'RifleJump' || clip.name === 'JumpUp' || clip.name === 'JumpDown' || clip.name === 'Punch') {
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = true;
      } else {
        act.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions[clip.name] = act;
    }

    // Back holster mount (weapons only, clean chest without blocky vest plate)
    if (this.spine2) {
      const back = this.backMount = new THREE.Group();
      back.scale.setScalar(0.82 / tpl.rigScale);
      this.spine2.add(back);
    }

    // Right thigh holster mount (Pistol on outer right leg)
    if (this.rightUpLeg) {
      const thigh = this.thighMount = new THREE.Group();
      thigh.scale.setScalar(0.78 / tpl.rigScale);
      const strap = part(cyl(0.088, 0.082, 0.055, 10), mat(0x16181e, { roughness: 0.72, metalness: 0.25 }), 0, 0.165, 0, false);
      strap.rotation.z = 0.08;
      thigh.add(strap);
      this.rightUpLeg.add(thigh);
    }

    // Create WeaponSocket_R gun mount counter-scaled against CharacterRig's 0.0035 scale
    if (this.socketR) {
      const mount = this.socketGunPivot = new THREE.Group();
      const invScale = 0.86 / tpl.rigScale;
      mount.scale.setScalar(invScale);
      this.socketR.add(mount);

      // Copy any guns already registered before GLB finished loading
      for (const kind in this.guns) {
        this._addSocketGun(kind);
        this._addHolsterGun(kind);
      }

      const sTool = this.socketTool = new THREE.Group();
      const mArmor = mat(0x23262f, { roughness: 0.38, metalness: 0.65 });
      const mTool = mat(0x9b6bff, { emissive: 0x9b6bff, emissiveIntensity: 1.8, roughness: 0.28, metalness: 0.5 });
      sTool.add(part(extrudedRoundedRect('tool_body', 0.07, 0.07, 0.16, 0.012, 0.005), mArmor, 0, 0, -0.05, false));
      sTool.add(part(box(0.095, 0.095, 0.024), mTool, 0, 0, -0.14, false));
      sTool.visible = false;
      mount.add(sTool);

      const sGloo = this.socketGloo = makeGlooProp();
      sGloo.visible = false;
      mount.add(sGloo);

      if (this.activeKind) this.setGun(this.activeKind);
    }

    // Start cleanly in unarmed Idle pose
    this._playAnim(this.actions.Idle ? 'Idle' : 'RifleIdle', 0, 1);
    mixer.update(0.016);
  }

  _addSocketGun(kind) {
    if (kind === 'fist' || !this.socketGunPivot || this.socketGuns[kind]) return;
    const g = makeGun(kind, this.accent);
    g.userData.isSocket = true;
    // Offset inner gun so pistol grip (gripR) sits at (0, 0, 0) in WeaponSocket_R
    g.position.set(-g.userData.gripR.x, -g.userData.gripR.y, -g.userData.gripR.z);
    g.visible = kind === this.activeKind;
    this.socketGuns[kind] = g;
    this.socketGunPivot.add(g);
  }

  _addHolsterGun(kind) {
    if (kind === 'fist' || this.holsterGuns[kind]) return;
    const canonical = WEAPON_KEY_ALIASES[kind] || kind;
    if (canonical === 'pistol') {
      if (!this.thighMount) return;
      const g = makeGun(kind, this.accent);
      g.userData.mount = 'thigh';
      g.rotation.order = 'XYZ';
      g.position.set(0.098, 0.165, 0.015);
      // Barrel (-Z) rotated +PI/2 around X points along +Y (straight down the right thigh), flat side flush on +X
      g.rotation.set(Math.PI / 2, 0, 0);
      g.visible = kind !== this.activeKind;
      this.holsterGuns[kind] = g;
      this.thighMount.add(g);
      return;
    }
    if (!this.backMount) return;
    const g = makeGun(kind, this.accent);
    g.userData.mount = 'back';
    g.rotation.order = 'ZYX';
    if (canonical === 'smg') {
      // Short gun strapped diagonally across right shoulder (up-right in spine2 -X/+Y)
      g.position.set(-0.045, 0.045, -0.162);
      g.rotation.set(0, Math.PI / 2, -0.92);
    } else {
      // Long gun (rifle / shotgun) strapped diagonally across left shoulder (up-left in spine2 +X/+Y)
      g.position.set(0.045, 0.045, -0.142);
      g.rotation.set(0, -Math.PI / 2, 0.96);
    }
    g.visible = kind !== this.activeKind;
    this.holsterGuns[kind] = g;
    this.backMount.add(g);
  }

  _syncHolsterVisibility(showGun) {
    const equipped = showGun ? this.activeKind : null;
    if (this._lastHolsterShown === equipped) return;
    this._lastHolsterShown = equipped;
    for (const k in this.holsterGuns) {
      this.holsterGuns[k].visible = k !== equipped;
    }
  }

  getHolsterState(inLobby = false, inBuild = false, glooHeld = false) {
    const showGun = !inLobby && !inBuild && !glooHeld && this.activeKind !== 'fist';
    const equipped = showGun ? this.activeKind : null;
    const onBack = [];
    const onThigh = [];
    for (const k in this.guns) {
      if (k === 'fist' || k === equipped) continue;
      const canonical = WEAPON_KEY_ALIASES[k] || k;
      if (canonical === 'pistol') onThigh.push(k);
      else onBack.push(k);
    }
    return { inHand: equipped, onBack, onThigh };
  }

  _playAnim(name, fade = 0.15, timeScale = 1, forceReset = false) {
    const next = this.actions[name];
    if (!next) return;
    next.timeScale = timeScale;
    if (this.activeActionName === name && !forceReset) return;

    const prev = this.actions[this.activeActionName];
    next.enabled = true;
    next.reset();
    if (prev && prev !== next && fade > 0) {
      prev.crossFadeTo(next, fade, false);
    }
    next.play();
    this.activeActionName = name;
  }

  addGun(kind) {
    if (kind === 'fist') return null;
    const g = makeGun(kind, this.accent);
    g.visible = false;
    this.guns[kind] = g;
    this.gunHolder.add(g);
    if (this.hasGlb) {
      this._addSocketGun(kind);
      this._addHolsterGun(kind);
    }
    return g;
  }

  setGun(kind) {
    this.activeKind = kind;
    for (const k in this.guns) this.guns[k].visible = k === kind;
    if (this.hasGlb) {
      for (const k in this.socketGuns) this.socketGuns[k].visible = k === kind;
      this.gun = kind === 'fist' ? null : (this.socketGuns[kind] || this.guns[kind] || null);
      this._syncHolsterVisibility(kind !== 'fist');
    } else {
      this.gun = kind === 'fist' ? null : (this.guns[kind] || null);
    }
  }

  flash() {
    if (!this.gun) return;
    const u = this.gun.userData;
    u.flash.visible = true;
    u.flash.rotation.y = Math.random() * 6.28;
    u.flashT = 0.045;
  }

  // s: { speed, fwd, strafe, grounded, crouch, slide, sprint, pitch, kick, reloadT, build, lobby, emote, ads, firing, unarmed, punchT, punchSeq, distSq }
  update(dt, s) {
    this.idleT += dt;
    if (s.firing || s.kick > 0.1 || s.ads) this.recentFireT = 0.05;
    else if (this.recentFireT > 0) this.recentFireT = Math.max(0, this.recentFireT - dt);

    const moving = s.speed > 0.35;
    const back = s.fwd < -0.3;

    // Footstep cadence calibrated 1:1 to true stride cycle
    const prevSin = Math.sin(this.phase);
    if (moving && !s.slide) {
      this.phase += dt * clamp(s.speed / 0.56, 4.5, 16.0) * (back ? -1 : 1);
    }
    this.stepped = s.grounded && moving && !s.slide && (prevSin * Math.sin(this.phase) < 0);

    if (this.teamMarker) {
      this.teamMarker.rotation.y += dt * 1.8;
    }

    if (this.hasGlb) {
      this._updateGlb(dt, s, moving, back);
      this.wasGrounded = !!s.grounded;
      return;
    }

    this._updateProcedural(dt, s, moving, back);
  }

  setTeamMarker(team) {
    if (this.teamMarker) {
      this.root.remove(this.teamMarker);
      this.teamMarker = null;
    }
    if (team === undefined || team === null) return;
    const color = team === 0 ? 0x2de2c8 : 0xff3b3b;
    const marker = new THREE.Mesh(
      cachedGeo('team_diamond', () => new THREE.OctahedronGeometry(0.14, 0)),
      mat(color, { emissive: color, emissiveIntensity: 1.4, roughness: 0.2 })
    );
    marker.position.set(0, 2.22, 0);
    marker.castShadow = false;
    marker.receiveShadow = false;
    this.teamMarker = marker;
    this.root.add(marker);
  }

  _updateGlb(dt, s, moving, back) {
    const sw = this.sw = damp(this.sw, s.slide ? 1 : 0, 16, dt);
    const glooHeld = !!s.glooHeld;
    const glooThrowing = (s.glooThrowT || 0) > 0;
    const unarmed = !!s.unarmed || this.activeKind === 'fist' || !!s.build || glooHeld || !!s.lobby;
    const hasGun = !unarmed;

    // Distance shadow culling for ultra-smooth FPS on low-end laptops (only nearby <= 18m cast dynamic shadows)
    const wantShadow = s.distSq === undefined || s.distSq <= 324;
    if (this._shadowOn !== wantShadow) {
      this._shadowOn = wantShadow;
      for (let i = 0; i < this.skinnedMeshes.length; i++) {
        this.skinnedMeshes[i].castShadow = wantShadow;
      }
    }

    // Distance LOD cadence for AnimationMixer + Bone Matrix Updates
    const lodStep = s.distSq === undefined || s.distSq <= 196 ? 0 : s.distSq <= 784 ? 0.034 : s.distSq <= 2704 ? 0.075 : 0.14;
    let stepDt = dt;
    if (lodStep > 0) {
      this._animAcc += dt;
      if (this._animAcc < lodStep) {
        const gun = this.gun;
        if (gun && gun.userData.flashT > 0) {
          gun.userData.flashT -= dt;
          if (gun.userData.flashT <= 0) gun.userData.flash.visible = false;
        }
        return;
      }
      stepDt = this._animAcc;
      this._animAcc = 0;
    } else {
      this._animAcc = 0;
    }

    // 1. Choose lower/full-body clip & natural playback rate calibrated 1:1 to velocity
    const isPistol = hasGun && (this.activeKind === 'pistol' || this.activeKind === 'deagle');
    const useLongGunClips = hasGun && !isPistol;
    const hasRealJumpClips = !!(this.actions.JumpUp && this.actions.JumpDown);
    const activeRecent = this.recentFireT > 0;

    let anim = useLongGunClips ? 'RifleIdle' : 'Idle';
    let fade = 0.12;
    let timeScale = 1;
    let forceReset = false;

    const wasInAirJump = this.activeActionName === 'JumpUp' || this.activeActionName === 'JumpDown' || this.activeActionName === 'Jump' || this.activeActionName === 'RifleJump';
    if (s.lobby) {
      if (s.emote && this.actions.Punch) {
        anim = 'Punch';
        fade = 0.12;
        timeScale = 1.1;
      } else {
        anim = 'Idle';
        fade = 0.18;
      }
    } else if (s.punchT > 0 && this.actions.Punch) {
      anim = 'Punch';
      fade = 0.05;
      timeScale = 1.35;
      if (s.punchSeq !== this._lastPunchSeq) {
        this._lastPunchSeq = s.punchSeq;
        forceReset = true;
      }
    } else if (s.slide) {
      anim = useLongGunClips && this.actions.CrouchAimIdle ? 'CrouchAimIdle' : (this.actions.CrouchIdle ? 'CrouchIdle' : 'CrouchWalk');
      fade = 0.10;
    } else if (!s.grounded) {
      if (hasRealJumpClips) {
        const vy = s.vy ?? 0;
        const rising = vy > 0.75;
        anim = rising ? 'JumpUp' : 'JumpDown';
        fade = rising ? 0.05 : 0.08;
        timeScale = 1.0;
      } else {
        anim = useLongGunClips && this.actions.RifleJump ? 'RifleJump' : 'Jump';
        fade = 0.07;
        timeScale = anim === 'RifleJump' ? 0.48 : 0.68;
      }
      if ((s.jumpSeq !== undefined && s.jumpSeq !== this._lastJumpSeq) || this.wasGrounded) {
        if (s.jumpSeq !== undefined) this._lastJumpSeq = s.jumpSeq;
        if (!hasRealJumpClips || anim === 'JumpUp') forceReset = true;
      }
    } else if (s.crouch) {
      if (moving) {
        anim = this.actions.CrouchWalk ? 'CrouchWalk' : 'CrouchWalkForward';
        timeScale = clamp(s.speed / 2.35, 0.95, 1.55) * (back ? -1 : 1);
      } else {
        anim = useLongGunClips && this.actions.CrouchAimIdle ? 'CrouchAimIdle' : 'CrouchIdle';
      }
      fade = wasInAirJump ? 0.13 : 0.08;
    } else if (moving) {
      if (s.sprint || s.speed > 6.1) {
        anim = useLongGunClips && this.actions.RifleRun ? 'RifleRun' : 'Run';
        const div = anim === 'RifleRun' ? 5.95 : 6.20;
        timeScale = clamp(s.speed / div, 0.95, 1.52) * (back ? -1 : 1);
      } else {
        anim = useLongGunClips && this.actions.RifleWalk ? 'RifleWalk' : 'Walk';
        const div = anim === 'RifleWalk' ? 3.20 : 3.65;
        timeScale = clamp(s.speed / div, 0.98, 1.65) * (back ? -1 : 1);
      }
      fade = wasInAirJump ? 0.14 : 0.07;
    } else {
      if (!hasGun || isPistol) anim = 'Idle';
      else if (activeRecent || s.firing || s.kick > 0.12 || s.ads) anim = 'RifleAim';
      else anim = 'RifleIdle';
      fade = wasInAirJump ? 0.15 : 0.10;
    }

    this._playAnim(anim, fade, timeScale, forceReset);
    this.mixer.update(stepDt);

    // 2. Subtle lean / slide tilt / ground strafe twist on modelPivot (zero twist mid-air during Jump Free-Look)
    let tw = 0;
    if (s.grounded && moving && !s.lobby) {
      tw = back ? Math.atan2(s.strafe, -s.fwd) : Math.atan2(-s.strafe, Math.max(s.fwd, 0.001));
    }
    this.twist = damp(this.twist, clamp(tw, -0.45, 0.45), 12, stepDt);
    this.modelPivot.rotation.y = Math.PI + this.twist * 0.35;
    this.modelPivot.rotation.x = lerp(0, 0.42, sw);
    this.modelPivot.position.y = lerp(0, -0.14, sw);

    // 3. Upper-Body Aiming Split for Rifles/SMGs/Shotguns (walk underneath + crisp RifleAim upper pose)
    const isFar = s.distSq !== undefined && s.distSq > 2500;
    const wantUpperAim = !s.lobby && !s.build && !glooHeld && !glooThrowing && useLongGunClips && (s.firing || s.ads || s.kick > 0.12 || activeRecent);
    this.aimUpperW = damp(this.aimUpperW, wantUpperAim ? 1 : 0, wantUpperAim ? 30 : 30, stepDt);

    if (!s.lobby && !isFar && this.aimUpperW > 0.01 && this.aimUpperBones.length > 0 && anim !== 'RifleAim' && anim !== 'Punch') {
      const wAim = this.aimUpperW;
      for (let i = 0; i < this.aimUpperBones.length; i++) {
        const entry = this.aimUpperBones[i];
        entry.bone.quaternion.slerp(entry.q, wAim);
      }
    }

    // 3b. Fast Weapon-Switch Reach Animation (reach back to shoulder/thigh holster -> grab -> snap forward)
    const switchActive = !s.lobby && !s.build && !glooHeld && (s.switchT || 0) > 0 && !(s.punchT > 0);
    let switchReach = 0;
    let switchSwapped = true;
    let switchU = 1;
    if (switchActive) {
      const dur = Math.max(0.08, s.switchDur || 0.20);
      switchU = clamp(1 - s.switchT / dur, 0, 1);
      switchReach = switchU < 0.40
        ? Math.sin((switchU / 0.40) * Math.PI * 0.5)
        : Math.cos(((switchU - 0.40) / 0.60) * Math.PI * 0.5);
      switchReach = clamp(switchReach, 0, 1);
      switchSwapped = switchU >= 0.36;
    }
    this.switchReachW = switchReach;
    this.switchSwapped = switchSwapped;

    // 3c. Custom Desert Eagle Pistol Stances (distinct from long rifles: two-handed low-ready idle vs forward extended fire)
    const wantPistolAim = !s.lobby && !s.build && !glooHeld && !glooThrowing && isPistol && (s.firing || s.ads || s.kick > 0.12 || activeRecent || s.combatFace);
    const wantPistolReady = !s.lobby && !s.build && !glooHeld && !glooThrowing && isPistol && !wantPistolAim;
    this.pistolAimW = damp(this.pistolAimW, wantPistolAim ? 1 : 0, wantPistolAim ? 34 : 20, stepDt);
    this.pistolReadyW = damp(this.pistolReadyW, wantPistolReady ? 1 : 0, wantPistolReady ? 30 : 24, stepDt);

    // 3d. Unified Athletic Parkour Jump Pose across ALL weapons & items (Rifle, SMG, Pistol, Fist, Gloo)
    const wantAthleticJump = !s.lobby && !s.slide && !s.grounded && !(s.punchT > 0);
    this.jumpPoseW = damp(this.jumpPoseW, wantAthleticJump ? 1 : 0, wantAthleticJump ? 26 : 20, stepDt);
    const wantGlooHold = !s.lobby && !s.build && glooHeld && !glooThrowing;
    this.glooHoldW = damp(this.glooHoldW, wantGlooHold ? 1 : 0, wantGlooHold ? 22 : 18, stepDt);

    // Apply wrapped finger grip pose so hand fingers wrap securely around Desert Eagle handle
    if (!s.lobby && !isFar && hasGun) {
      const rFingerW = isPistol ? 0.94 : Math.max(0.75, this.aimUpperW * 0.92);
      for (let i = 0; i < this.gripFingerBonesR.length; i++) {
        const entry = this.gripFingerBonesR[i];
        entry.bone.quaternion.slerp(entry.q, rFingerW);
      }
      if (isPistol && (this.pistolReadyW > 0.05 || this.pistolAimW > 0.05)) {
        const lFingerW = clamp(Math.max(this.pistolReadyW, this.pistolAimW) * 0.85 * (1 - switchReach), 0, 1);
        for (let i = 0; i < this.gripFingerBonesL.length; i++) {
          const entry = this.gripFingerBonesL[i];
          entry.bone.quaternion.slerp(entry.q, lFingerW);
        }
      }
    }

    if (!s.lobby && !isFar && (this.pistolAimW > 0.01 || this.pistolReadyW > 0.01 || this.jumpPoseW > 0.01 || this.glooHoldW > 0.01 || switchReach > 0.01)) {
      this.root.updateMatrixWorld(true);
      const rq = this.root.quaternion;

      // Real Mixamo JumpUp / JumpDown controls full-body jump legs & torso across ALL weapons/modes!
      // Keep fallback leg shaping only if JumpUp/JumpDown haven't finished loading yet; always polish unarmed/gloo arms cleanly.
      if (this.jumpPoseW > 0.01) {
        const jw = this.jumpPoseW;
        if (!hasRealJumpClips) {
          if (this.spine1) this.spine1.rotateX(0.11 * jw);
          aimBoneCharDir(rq, this.leftUpLegBone, -0.06, -0.45, -0.89, jw);
          aimBoneCharDir(rq, this.leftLegBone, -0.03, -0.88, 0.47, jw);
          aimBoneCharDir(rq, this.rightUpLeg, 0.07, -0.82, 0.56, jw);
          aimBoneCharDir(rq, this.rightLegBone, 0.04, -0.44, 0.89, jw);
        }

        if (glooHeld) {
          // Gloo-held Jump: glowing Gloo Core held up ready in front + left arm swept back for balance
          aimBoneCharDir(rq, this.rightArmBone, 0.16, -0.30, -0.94, jw);
          aimBoneCharDir(rq, this.rightForeArmBone, -0.10, 0.54, -0.84, jw);
          aimBoneCharDir(rq, this.leftArmBone, -0.38, -0.54, 0.75, jw);
          aimBoneCharDir(rq, this.leftForeArmBone, -0.12, -0.36, -0.92, jw);
        } else if (unarmed && !isPistol) {
          // Unarmed / Fist Jump: crisp athletic parkour runner guard while JumpUp/JumpDown animates legs & torso
          aimBoneCharDir(rq, this.rightArmBone, 0.34, -0.34, -0.87, jw);
          aimBoneCharDir(rq, this.rightForeArmBone, -0.14, 0.62, -0.77, jw);
          aimBoneCharDir(rq, this.leftArmBone, -0.36, -0.56, 0.74, jw);
          aimBoneCharDir(rq, this.leftForeArmBone, -0.12, -0.42, -0.90, jw);
        }
      }

      // Gloo-held ground ready arm
      if (this.glooHoldW > 0.01 && !wantAthleticJump) {
        const gw = this.glooHoldW;
        aimBoneCharDir(rq, this.rightArmBone, 0.16, -0.50, -0.85, gw);
        aimBoneCharDir(rq, this.rightForeArmBone, -0.12, 0.50, -0.86, gw);
      }

      // Desert Eagle Two-Handed Low-Ready Idle/Walk/Jump (ground low-ready; mid-air lifted cleanly above tucked knees)
      if (this.pistolReadyW > 0.01) {
        const prw = this.pistolReadyW * (1 - switchReach * 0.90);
        if (prw > 0.01) {
          if (s.grounded) {
            aimBoneCharDir(rq, this.rightArmBone, 0.03, -0.76, -0.65, prw);
            aimBoneCharDir(rq, this.rightForeArmBone, -0.27, -0.22, -0.935, prw);
            aimBoneCharDir(rq, this.leftArmBone, -0.09, -0.78, -0.62, prw);
          } else {
            aimBoneCharDir(rq, this.rightArmBone, 0.04, -0.52, -0.85, prw);
            aimBoneCharDir(rq, this.rightForeArmBone, -0.28, -0.04, -0.959, prw);
            aimBoneCharDir(rq, this.leftArmBone, -0.125, -0.55, -0.825, prw);
          }
          if (this.leftForeArmBone && this.rightHandBone) {
            this.rightHandBone.getWorldPosition(_a);
            this.leftForeArmBone.getWorldPosition(_b);
            _c.subVectors(_a, _b);
            if (_c.lengthSq() > 0.0004) aimBoneWorldDir(this.leftForeArmBone, _c.x, _c.y, _c.z, Math.min(1, prw * 1.08));
          } else {
            aimBoneCharDir(rq, this.leftForeArmBone, 0.36, -0.22, -0.91, prw);
          }
          if (this.leftHandBone) aimBoneCharDir(rq, this.leftHandBone, 0.24, s.grounded ? -0.40 : -0.22, s.grounded ? -0.88 : -0.945, prw);
        }
      }

      // Desert Eagle Two-Handed Forward Fire/Aim Stance (snaps forward straight toward crosshair)
      if (this.pistolAimW > 0.01) {
        const paw = this.pistolAimW * (1 - switchReach * 0.75);
        if (paw > 0.01) {
          aimBoneCharDir(rq, this.rightArmBone, -0.07, -0.04, -0.996, paw);
          aimBoneCharDir(rq, this.rightForeArmBone, -0.15, 0.14, -0.978, paw);
          aimBoneCharDir(rq, this.leftArmBone, 0.08, -0.12, -0.989, paw);
          if (this.leftForeArmBone && this.rightHandBone) {
            this.rightHandBone.getWorldPosition(_a);
            this.leftForeArmBone.getWorldPosition(_b);
            _c.subVectors(_a, _b);
            if (_c.lengthSq() > 0.0004) aimBoneWorldDir(this.leftForeArmBone, _c.x, _c.y, _c.z, paw);
          } else {
            aimBoneCharDir(rq, this.leftForeArmBone, 0.24, 0.15, -0.959, paw);
          }
          if (this.leftHandBone) aimBoneCharDir(rq, this.leftHandBone, 0.18, 0.05, -0.982, paw);
        }
      }

      // Fast back/thigh holster reach when switching weapons
      if (switchReach > 0.01) {
        const reachThigh = isPistol;
        if (this.spine1) this.spine1.rotateY((reachThigh ? -0.14 : 0.20) * switchReach);
        if (reachThigh) {
          // Reach down-back to right thigh holster for Desert Eagle
          aimBoneCharDir(rq, this.rightArmBone, 0.28, -0.84, 0.46, switchReach);
          aimBoneCharDir(rq, this.rightForeArmBone, -0.06, -0.78, 0.62, switchReach);
        } else {
          // Reach swiftly behind shoulder to draw rifle / SMG from back holster
          aimBoneCharDir(rq, this.rightArmBone, -0.16, 0.30, 0.94, switchReach);
          aimBoneCharDir(rq, this.rightForeArmBone, -0.44, -0.78, 0.44, switchReach);
        }
      }
    }

    // Gloo Wall crisp forward throw swing from right hand when deploying
    if (!s.lobby && !isFar && glooThrowing) {
      const tt = 1 - clamp(s.glooThrowT / 0.24, 0, 1);
      const arc = Math.sin(tt * Math.PI);
      if (this.rightArmBone) {
        this.rightArmBone.rotateX(-1.35 * arc);
        this.rightArmBone.rotateY(0.28 * arc);
      }
      if (this.rightForeArmBone) {
        this.rightForeArmBone.rotateX(-0.42 * (1 - tt));
      }
      if (this.spine1) {
        this.spine1.rotateX(0.18 * arc);
      }
    }

    // 4. Additive upper-body pitch aiming & recoil kickback in combat
    if (!s.lobby && !isFar) {
      if (s.combatFace || wantUpperAim || wantPistolAim || s.firing || s.ads || activeRecent) {
        if (this.spine1) {
          this.spine1.rotateX(-s.pitch * 0.42 - (s.kick > 0 ? 0.045 * s.kick : 0));
        }
        if (this.headBone) this.headBone.rotateX(-s.pitch * 0.24);
      }
    }

    // 5. Visibility of weapons / holsters / Gloo hand prop / build emitter & Two-Socket alignment
    const normalShowGun = !s.lobby && !s.build && !glooHeld && this.activeKind !== 'fist' && !s.unarmed;
    const showGun = normalShowGun && switchSwapped;
    const showGloo = !s.lobby && !s.build && glooHeld && !(glooThrowing && s.glooThrowT < 0.14);
    const gun = this.gun;
    const ud = gun ? gun.userData : null;
    if (gun) gun.visible = showGun;
    if (this.socketTool) this.socketTool.visible = !!s.build;
    if (this.socketGloo) this.socketGloo.visible = showGloo;
    this._syncHolsterVisibility(showGun);

    if ((!showGun && !s.build && !showGloo) || (s.distSq !== undefined && s.distSq > 256)) {
      if (ud && ud.flashT > 0) {
        ud.flashT -= stepDt;
        if (ud.flashT <= 0) ud.flash.visible = false;
      }
      return;
    }

    this.root.updateMatrixWorld(true);

    if (this.socketGunPivot && this.socketR && (showGun || s.build || showGloo)) {
      this.socketR.getWorldPosition(_wPosR);
      if (this.socketL) this.socketL.getWorldPosition(_wPosL);
      else _wPosL.copy(_wPosR).add(_charFwd);

      const pTilt = s.lobby ? 0 : s.pitch;
      const cp = Math.cos(pTilt);
      _charFwd.set(0, Math.sin(pTilt), -cp).applyQuaternion(this.root.quaternion).normalize();

      const aimingPose = anim === 'RifleAim' || anim === 'CrouchAimIdle' || this.aimUpperW > 0.35 || this.pistolAimW > 0.35;
      const combatAiming = aimingPose || s.firing || s.ads || activeRecent;
      const twoHandPose = !isPistol && anim !== 'Idle' && anim !== 'Punch' && !s.build && !showGloo;

      if (showGloo) {
        // Hold Frost Gloo Core upright and ready in right palm
        _aimDir.copy(_charFwd).multiplyScalar(0.85).addScaledVector(UP, 0.25).normalize();
      } else if (isPistol) {
        // Pistol points straight ahead when firing/ADS, and angled cleanly downward in low two-handed ready idle
        if (combatAiming) {
          _aimDir.copy(_charFwd);
        } else {
          _aimDir.copy(_charFwd).multiplyScalar(0.82).addScaledVector(UP, -0.57).normalize();
        }
      } else if (combatAiming) {
        _wPosL.y += aimingPose ? 0.11 : 0.06;
        _aimDir.subVectors(_wPosL, _wPosR).normalize();
        _aimDir.lerp(_charFwd, aimingPose ? 0.72 : 0.58).normalize();
      } else if (twoHandPose) {
        _wPosL.y += 0.04;
        _aimDir.subVectors(_wPosL, _wPosR).normalize();
      } else {
        _aimDir.copy(_charFwd).multiplyScalar(0.85).addScaledVector(UP, -0.35).normalize();
      }

      _b.copy(_wPosR).add(_aimDir);
      _m4.lookAt(_wPosR, _b, UP);
      _qTarget.setFromRotationMatrix(_m4);

      if (s.kick > 0 && showGun) {
        _q1.setFromAxisAngle(_a.set(1, 0, 0), (isPistol ? 0.20 : 0.1) * s.kick);
        _qTarget.multiply(_q1);
      }
      if (s.reloadT >= 0 && showGun) {
        const w = Math.sin(Math.PI * clamp(s.reloadT, 0, 1));
        _q1.setFromAxisAngle(_a.set(0, 0, 1), 0.55 * w);
        _qTarget.multiply(_q1);
        if (ud) ud.mag.visible = !(s.reloadT > 0.25 && s.reloadT < 0.62);
      } else if (ud) {
        ud.mag.visible = true;
      }

      this.socketR.getWorldQuaternion(_qSock);
      this.socketGunPivot.quaternion.copy(_qSock).invert().multiply(_qTarget);

      this.socketGunPivot.position.set(0, 0, 0);
      if (s.kick > 0 && showGun) {
        this.socketGunPivot.translateZ((isPistol ? 0.025 : 0.035) * s.kick);
      }
    }

    if (ud && ud.flashT > 0) {
      ud.flashT -= stepDt;
      if (ud.flashT <= 0) ud.flash.visible = false;
    }
  }

  _updateProcedural(dt, s, moving, back) {
    const cw = this.cw = damp(this.cw, s.crouch && !s.slide ? 1 : 0, 14, dt);
    const sw = this.sw = damp(this.sw, s.slide ? 1 : 0, 16, dt);
    const aw = this.aw = damp(this.aw, s.grounded ? 0 : 1, 13, dt);
    const run = this.run = damp(this.run, moving ? clamp(s.speed / 5.4, 0.25, 1.15) : 0, 10, dt);
    const idleW = clamp(1 - run, 0, 1) * (1 - aw) * (1 - sw);

    if (s.grounded && !this.wasGrounded) this.landDip = 1.0;
    this.wasGrounded = !!s.grounded;
    this.landDip = damp(this.landDip, 0, 15, dt);

    const p = this.phase;
    let tw = 0;
    if (moving) tw = back ? Math.atan2(s.strafe, -s.fwd) : Math.atan2(-s.strafe, Math.max(s.fwd, 0.001));
    this.twist = damp(this.twist, clamp(tw, -0.95, 0.95), 10, dt);
    this.lower.rotation.y = this.twist;

    const breath = Math.sin(this.idleT * 2.1);
    const A = 0.58 * clamp(run, 0, 1.05) * (1 - 0.42 * cw);
    let thL = Math.sin(p) * A + 0.06 * idleW;
    let thR = -Math.sin(p) * A - 0.04 * idleW;
    let knL = 0.14 * run + 1.15 * A * Math.max(0, Math.cos(p)) + 0.06 * idleW;
    let knR = 0.14 * run + 1.15 * A * Math.max(0, -Math.cos(p)) + 0.05 * idleW;

    const dip = this.landDip * 0.42;
    thL += dip * 0.75 + 0.92 * cw;
    thR += dip * 0.75 + 0.92 * cw;
    knL += dip * 1.45 + 1.65 * cw;
    knR += dip * 1.45 + 1.65 * cw;

    thL = lerp(thL, 0.62, aw); knL = lerp(knL, 1.05, aw);
    thR = lerp(thR, -0.14, aw); knR = lerp(knR, 0.48, aw);
    thL = lerp(thL, 0.65, sw); knL = lerp(knL, 1.92, sw);
    thR = lerp(thR, 0.96, sw); knR = lerp(knR, 0.16, sw);

    this.legL.leg.rotation.x = thL;
    this.legL.shin.rotation.x = -knL;
    this.legR.leg.rotation.x = thR;
    this.legR.shin.rotation.x = -knR;

    let hipY = HIP_Y - 0.32 * cw - Math.abs(Math.cos(p)) * 0.042 * clamp(run, 0, 1.1) - this.landDip * 0.11 + breath * 0.008 * idleW;
    hipY = lerp(hipY, 0.34, sw);
    this.pelvis.position.y = hipY;
    this.pelvis.rotation.x = lerp(-0.085 * clamp(run, 0, 1.2) * (s.sprint ? 1.55 : 1), 0.56, sw);
    this.pelvis.rotation.z = Math.sin(p) * 0.036 * clamp(run, 0, 1);
    this.spine.rotation.x = s.pitch * 0.55 - 0.28 * cw - 0.20 * sw;
    this.spine.rotation.y = -this.twist * 0.28 + (s.lobby ? -0.18 : 0);
    this.head.rotation.x = s.pitch * 0.35;

    const gh = this.gunHolder;
    const bw = this.buildW = damp(this.buildW, s.build ? 1 : 0, 16, dt);
    const sprintW = this.sprintW = damp(this.sprintW, s.sprint && s.kick < 0.05 && s.reloadT < 0 && !s.build ? 1 : 0, 10, dt);

    let gx = 0.145, gy = 0.35 + breath * 0.008 * idleW, gz = -0.27, rx = 0, ry = 0, rz = 0, handReload = 0;
    if (s.lobby) { gx = 0.11; gy = 0.30; gz = -0.26; rx = -0.26; ry = 0.72; rz = -0.14; }
    ry += 0.68 * sprintW; rx -= 0.30 * sprintW; gx -= 0.045 * sprintW; gy -= 0.055 * sprintW;
    gz += 0.065 * s.kick; rx += 0.075 * s.kick;

    const gun = this.gun, ud = gun ? gun.userData : null;
    if (s.reloadT >= 0) {
      const t = clamp(s.reloadT, 0, 1), w = Math.sin(Math.PI * t);
      rz += 0.52 * w; rx += 0.32 * w; gy -= 0.04 * w;
      handReload = clamp((t - 0.15) / 0.15, 0, 1) * clamp((0.75 - t) / 0.15, 0, 1);
      if (ud) ud.mag.visible = !(t > 0.25 && t < 0.62);
    } else if (ud) ud.mag.visible = true;

    gy += 0.02 * bw; gz -= 0.1 * bw;
    gh.position.set(gx, gy, gz);
    gh.rotation.set(rx, ry, rz);
    gh.updateMatrix();
    const glooHeld = !!s.glooHeld;
    const glooThrowing = (s.glooThrowT || 0) > 0;
    const showGun = !s.lobby && !s.build && !glooHeld && this.activeKind !== 'fist' && !s.unarmed;
    const showGloo = !s.lobby && !s.build && glooHeld && !(glooThrowing && s.glooThrowT < 0.14);
    if (gun) gun.visible = showGun;
    this.tool.visible = !!s.build;
    if (this.handGloo) this.handGloo.visible = showGloo;

    if (showGun || s.build || showGloo) {
      _a.copy(ud && showGun ? ud.gripR : _a.set(0, -0.052, 0.036)).applyMatrix4(gh.matrix);
      if (glooThrowing) {
        const tt = 1 - clamp(s.glooThrowT / 0.24, 0, 1);
        const arc = Math.sin(tt * Math.PI);
        _a.y += arc * 0.22;
        _a.z -= arc * 0.34;
      }
      this.solveArm(this.armR, SHOULDER_R, _a, POLE_R, gh.quaternion);
      if (showGloo) {
        _b.set(-0.22, 0.08, -0.08);
      } else {
        _b.copy(ud && showGun ? ud.gripL : _b.set(0, -0.012, -0.34)).applyMatrix4(gh.matrix);
        _b.lerp(BELT, handReload).lerp(REST_L, Math.max(bw, sw * 0.8));
      }
      this.solveArm(this.armL, SHOULDER_L, _b, POLE_L, gh.quaternion);
    } else {
      const punchSwing = s.punchT > 0 ? Math.sin((1 - clamp(s.punchT / 0.48, 0, 1)) * Math.PI) : 0;
      const swing = moving ? Math.sin(p) * 0.22 * clamp(run, 0, 1) : 0;
      _a.set(0.22, 0.08 + punchSwing * 0.36 - swing * 0.4, -0.08 - punchSwing * 0.50 + swing);
      this.solveArm(this.armR, SHOULDER_R, _a, POLE_R, gh.quaternion);
      _b.set(-0.22, 0.08 + swing * 0.4, -0.08 - swing);
      this.solveArm(this.armL, SHOULDER_L, _b, POLE_L, gh.quaternion);
    }

    if (ud && ud.flashT > 0) { ud.flashT -= dt; if (ud.flashT <= 0) ud.flash.visible = false; }
  }

  solveArm(arm, S, T, pole, gunQuat) {
    _c.subVectors(T, S);
    const dist = clamp(_c.length(), 0.08, L1 + L2 - 0.002);
    _c.normalize();
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    _d.copy(pole).addScaledVector(_c, -pole.dot(_c)).normalize();

    const ex = S.x + _c.x * a + _d.x * h, ey = S.y + _c.y * a + _d.y * h, ez = S.z + _c.z * a + _d.z * h;
    const hx = S.x + _c.x * dist, hy = S.y + _c.y * dist, hz = S.z + _c.z * dist;

    arm.upper.position.copy(S);
    _e.set(ex - S.x, ey - S.y, ez - S.z).normalize();
    arm.upper.quaternion.setFromUnitVectors(DOWN, _e);

    arm.lower.position.set(ex, ey, ez);
    _f.set(hx - ex, hy - ey, hz - ez).normalize();
    arm.lower.quaternion.setFromUnitVectors(DOWN, _f);

    if (arm.hand && gunQuat) {
      _q1.copy(arm.lower.quaternion).invert().multiply(gunQuat);
      arm.hand.quaternion.copy(_q1);
    }
  }

  muzzleWorld(out) {
    if (!this.gun) return out.copy(this.root.position).setY(this.root.position.y + 1.3);
    return this.gun.userData.muzzle.getWorldPosition(out);
  }
}
