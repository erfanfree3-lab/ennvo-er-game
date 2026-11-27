// Weapon definitions calibrated for 200 HP Free Fire combat:
// distinct body (medium), head (high), leg (low) multipliers & distance falloff.
export const WEAPONS = {
  rifle: {
    id: 'rifle', kind: 'rifle', name: 'XM8 Level Max', short: 'AR',
    hasScope: true, scopeLabel: '2X', scopeFov: 34,
    dmg: 34, head: 4.8, leg: 0.72, interval: 0.115, mag: 30, reserve: 150, reload: 1.85,
    spread: 0.24, bloom: 0.24, bloomMax: 2.1, recover: 6.2, pellets: 1, kick: 0.01,
    range: 260, fall0: 45, fall1: 120, fallMin: 0.56, struct: 1.0,
    ideal: 22, botRange: 60, burst: [3, 6], ammoGain: 30,
  },
  shotgun: {
    id: 'shotgun', kind: 'shotgun', name: 'M1887 Breacher', short: 'SG',
    hasScope: false, scopeLabel: '', scopeFov: 72,
    dmg: 21, head: 2.9, leg: 0.68, interval: 0.78, mag: 6, reserve: 30, reload: 2.0,
    spread: 2.9, bloom: 0, bloomMax: 0, recover: 5, pellets: 8, kick: 0.045,
    range: 62, fall0: 9, fall1: 28, fallMin: 0.20, struct: 1.15,
    ideal: 7, botRange: 18, burst: [1, 2], ammoGain: 6,
  },
  smg: {
    id: 'smg', kind: 'smg', name: 'UMP45', short: 'SMG',
    hasScope: true, scopeLabel: '1.5X', scopeFov: 48,
    dmg: 23, head: 4.8, leg: 0.72, interval: 0.072, mag: 32, reserve: 160, reload: 1.5,
    spread: 0.65, bloom: 0.17, bloomMax: 2.4, recover: 7.6, pellets: 1, kick: 0.007,
    range: 165, fall0: 20, fall1: 60, fallMin: 0.45, struct: 0.85,
    ideal: 12, botRange: 34, burst: [5, 9], ammoGain: 32,
  },
  pistol: {
    id: 'pistol', kind: 'pistol', name: 'Desert Eagle', short: 'DEAGLE', semiAuto: true,
    hasScope: false, scopeLabel: '', scopeFov: 72,
    dmg: 50, head: 5.0, leg: 0.72, interval: 0.22, mag: 15, reserve: 90, reload: 1.25,
    spread: 0.36, bloom: 0.14, bloomMax: 1.2, recover: 9.0, pellets: 1, kick: 0.011,
    range: 110, fall0: 35, fall1: 85, fallMin: 0.72, struct: 0.85,
    ideal: 12, botRange: 30, burst: [1, 3], ammoGain: 15,
  },
  fist: {
    id: 'fist', kind: 'fist', name: 'Combat Fist', short: 'FIST', melee: true,
    hasScope: false, scopeLabel: '', scopeFov: 72,
    dmg: 52, head: 1.9, leg: 0.75, interval: 0.36, mag: 0, reserve: 0, reload: 0,
    spread: 0, bloom: 0, bloomMax: 0, recover: 1, pellets: 1, kick: 0.015,
    range: 2.55, fall0: 2.2, fall1: 3.0, fallMin: 0.5, struct: 1.4,
    ideal: 2, botRange: 2.5, burst: [1, 1], ammoGain: 0,
  },
};

export const ORDER = ['rifle', 'smg', 'pistol', 'fist'];

export function falloff(def, dist) {
  if (dist <= def.fall0) return 1;
  if (dist >= def.fall1) return def.fallMin;
  return 1 + (def.fallMin - 1) * ((dist - def.fall0) / (def.fall1 - def.fall0));
}
