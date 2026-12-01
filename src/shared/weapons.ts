import type { WeaponId } from './types.js';

export interface WeaponDefinition {
  id: WeaponId;
  name: string;
  category: 'melee' | 'ranged';
  damage: number;
  knockback: number;
  recoil: number;
  fireRateMs: number;
  ammo: number; // -1 for infinite (fists)
  automatic: boolean;
  // Ranged properties
  projectileSpeed?: number;
  projectileRadius?: number;
  pellets?: number;
  spread?: number; // radians
  explosionRadius?: number;
  explosionDamage?: number;
  explosionKnockback?: number;
  // Melee properties
  meleeRange?: number;
  meleeArc?: number; // radians
  // Visuals
  color: string;
  accentColor: string;
  length: number;
  spawnWeight: number; // 0 = does not drop (fists)
}

export const WEAPONS: Record<WeaponId, WeaponDefinition> = {
  fists: {
    id: 'fists',
    name: 'Punhos',
    category: 'melee',
    damage: 11,
    knockback: 8.5,
    recoil: 1.5,
    fireRateMs: 280,
    ammo: -1,
    automatic: false,
    meleeRange: 44,
    meleeArc: 1.3,
    color: '#ffffff',
    accentColor: '#dddddd',
    length: 14,
    spawnWeight: 0,
  },
  pistol: {
    id: 'pistol',
    name: 'Pistola',
    category: 'ranged',
    damage: 19,
    knockback: 5.5,
    recoil: 2.2,
    fireRateMs: 260,
    ammo: 12,
    automatic: false,
    projectileSpeed: 22,
    projectileRadius: 4,
    pellets: 1,
    spread: 0.04,
    color: '#95a5a6',
    accentColor: '#2c3e50',
    length: 22,
    spawnWeight: 22,
  },
  shotgun: {
    id: 'shotgun',
    name: 'Escopeta',
    category: 'ranged',
    damage: 13,
    knockback: 7.2,
    recoil: 11.5,
    fireRateMs: 780,
    ammo: 6,
    automatic: false,
    projectileSpeed: 20,
    projectileRadius: 3.5,
    pellets: 5,
    spread: 0.28,
    color: '#8e5a3c',
    accentColor: '#4a4a4a',
    length: 34,
    spawnWeight: 18,
  },
  machinegun: {
    id: 'machinegun',
    name: 'Metralhadora',
    category: 'ranged',
    damage: 9,
    knockback: 3.0,
    recoil: 2.0,
    fireRateMs: 95,
    ammo: 30,
    automatic: true,
    projectileSpeed: 23,
    projectileRadius: 3,
    pellets: 1,
    spread: 0.14,
    color: '#3d4852',
    accentColor: '#f39c12',
    length: 36,
    spawnWeight: 18,
  },
  sniper: {
    id: 'sniper',
    name: 'Sniper',
    category: 'ranged',
    damage: 58,
    knockback: 14.5,
    recoil: 10.0,
    fireRateMs: 1150,
    ammo: 4,
    automatic: false,
    projectileSpeed: 38,
    projectileRadius: 4.5,
    pellets: 1,
    spread: 0.005,
    color: '#2c3e50',
    accentColor: '#e74c3c',
    length: 46,
    spawnWeight: 12,
  },
  katana: {
    id: 'katana',
    name: 'Katana',
    category: 'melee',
    damage: 24,
    knockback: 9.0,
    recoil: -4.5, // slight forward lunge!
    fireRateMs: 210,
    ammo: 14,
    automatic: false,
    meleeRange: 68,
    meleeArc: 1.7,
    color: '#ecf0f1',
    accentColor: '#e74c3c',
    length: 44,
    spawnWeight: 16,
  },
  hammer: {
    id: 'hammer',
    name: 'Martelo',
    category: 'melee',
    damage: 32,
    knockback: 24.0,
    recoil: 2.5,
    fireRateMs: 650,
    ammo: 8,
    automatic: false,
    meleeRange: 64,
    meleeArc: 1.9,
    color: '#7f8c8d',
    accentColor: '#d35400',
    length: 40,
    spawnWeight: 14,
  },
  rocket: {
    id: 'rocket',
    name: 'Lança-foguetes',
    category: 'ranged',
    damage: 25,
    knockback: 10,
    recoil: 13.5,
    fireRateMs: 1250,
    ammo: 3,
    automatic: false,
    projectileSpeed: 14.5,
    projectileRadius: 7,
    pellets: 1,
    spread: 0.02,
    explosionRadius: 135,
    explosionDamage: 55,
    explosionKnockback: 22.0,
    color: '#27ae60',
    accentColor: '#e74c3c',
    length: 42,
    spawnWeight: 10,
  },
};

export const SPAWNABLE_WEAPONS: WeaponId[] = (Object.keys(WEAPONS) as WeaponId[]).filter(
  (id) => WEAPONS[id].spawnWeight > 0
);

export function pickRandomWeapon(): WeaponId {
  const totalWeight = SPAWNABLE_WEAPONS.reduce((sum, id) => sum + WEAPONS[id].spawnWeight, 0);
  let r = Math.random() * totalWeight;
  for (const id of SPAWNABLE_WEAPONS) {
    r -= WEAPONS[id].spawnWeight;
    if (r <= 0) return id;
  }
  return 'pistol';
}
