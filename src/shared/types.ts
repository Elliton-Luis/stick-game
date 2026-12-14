export type WeaponId =
  | 'fists'
  | 'pistol'
  | 'shotgun'
  | 'machinegun'
  | 'sniper'
  | 'katana'
  | 'hammer'
  | 'rocket'
  | 'banana_gun'
  | 'blackhole'
  | 'minigun_recoil'
  | 'frying_pan'
  | 'flamethrower'
  | 'snake_launcher'
  | 'snake_minigun'
  | 'grenade_launcher'
  | 'saw_launcher'
  | 'freeze_ray';

export type MapId =
  | 'classic'
  | 'volcano'
  | 'bridge'
  | 'ice'
  | 'space'
  | 'towers'
  | 'trampoline'
  | 'elevator'
  | 'wind'
  | 'conveyor';

export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'round_end' | 'match_end';

export interface PlayerInput {
  left: boolean;
  right: boolean;
  jump: boolean;
  crouch: boolean;
  attack: boolean;
  block: boolean;
  pickup: boolean;
  throwWeapon: boolean;
  aimAngle: number; // radians
  seq: number;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  color: string;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
  score: number;
}

export interface RoomState {
  code: string;
  hostId: string;
  phase: RoomPhase;
  players: LobbyPlayer[];
  currentMap: MapId;
  roundNumber: number;
  pointsToWin: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  crouching: boolean;
  blocking: boolean;
  blockStamina: number;
  grounded: boolean;
  facing: 1 | -1;
  aimAngle: number;
  weapon: WeaponId;
  ammo: number;
  maxAmmo: number;
  attackAnim: number; // 0..1 progress of swing/recoil
  chargeLevel: number; // 0..1 charge progress (hammer!)
  hurtTimer: number; // >0 flashes white/red
  frozenTimer: number; // >0 encased in ice block!
  burnTimer: number; // >0 on fire!
  score: number;
  isBot: boolean;
  ackSeq?: number;
}

export interface ProjectileSnapshot {
  id: string;
  ownerId: string;
  weapon: WeaponId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  isRocket?: boolean;
  isBlackhole?: boolean;
  isBanana?: boolean;
  isFlame?: boolean;
  isSnake?: boolean;
  isFreeze?: boolean;
  isGrenade?: boolean;
  isSaw?: boolean;
  isThrownWeapon?: boolean;
  rotation?: number;
}

export interface WeaponPickupSnapshot {
  id: string;
  weapon: WeaponId;
  ammo: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
}

export interface PlatformSnapshot {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  type: 'solid' | 'ice' | 'bridge' | 'wall' | 'bounce' | 'conveyor';
  hp?: number;
  maxHp?: number;
  collapsed?: boolean;
  frozen?: boolean;
  conveyorSpeed?: number;
  moveAxis?: 'x' | 'y';
  moveRange?: number;
  originX?: number;
  originY?: number;
}

export interface RagdollLimbSnapshot {
  x: number;
  y: number;
  angle: number;
  length: number;
  kind: 'head' | 'torso' | 'arm' | 'leg';
}

export interface RagdollSnapshot {
  id: string;
  color: string;
  limbs: RagdollLimbSnapshot[];
}

export type GameEvent =
  | { type: 'hit'; x: number; y: number; damage: number; weapon: WeaponId; blocked: boolean; attackerId: string; targetId: string }
  | { type: 'explosion'; x: number; y: number; radius: number }
  | { type: 'shoot'; x: number; y: number; angle: number; weapon: WeaponId; playerId: string }
  | { type: 'melee'; x: number; y: number; angle: number; weapon: WeaponId; playerId: string }
  | { type: 'kill'; victimId: string; victimName: string; killerId: string | null; killerName: string | null; cause: string; x: number; y: number; color: string }
  | { type: 'pickup'; playerId: string; weapon: WeaponId; x: number; y: number }
  | { type: 'throw'; playerId: string; weapon: WeaponId; x: number; y: number }
  | { type: 'bridge_break'; x: number; y: number; width: number }
  | { type: 'jump'; x: number; y: number; playerId: string };

export interface GameSnapshot {
  tick: number;
  timestamp: number;
  phase: RoomPhase;
  mapId: MapId;
  roundNumber: number;
  countdownMs: number;
  lavaY: number | null; // active for volcano map
  windX?: number; // active for wind map
  roundWinnerId: string | null;
  roundWinnerName: string | null;
  matchWinnerId: string | null;
  matchWinnerName: string | null;
  players: PlayerSnapshot[];
  projectiles: ProjectileSnapshot[];
  pickups: WeaponPickupSnapshot[];
  platforms: PlatformSnapshot[];
  ragdolls: RagdollSnapshot[];
  events: GameEvent[];
}

// Socket.IO event contracts
export interface ClientToServerEvents {
  create_room: (payload: { name: string }, cb: (res: { ok: boolean; code?: string; playerId?: string; error?: string }) => void) => void;
  join_room: (payload: { code: string; name: string }, cb: (res: { ok: boolean; code?: string; playerId?: string; error?: string }) => void) => void;
  leave_room: () => void;
  toggle_ready: () => void;
  start_game: (cb?: (res: { ok: boolean; error?: string }) => void) => void;
  add_bot: (cb?: (res: { ok: boolean; error?: string }) => void) => void;
  remove_bot: () => void;
  select_map: (mapId: MapId | 'random') => void;
  player_input: (input: PlayerInput) => void;
  rematch: () => void;
  ping_check: (sentAt: number, cb: (sentAt: number) => void) => void;
}

export interface ServerToClientEvents {
  room_state: (state: RoomState) => void;
  game_snapshot: (snapshot: GameSnapshot) => void;
  room_error: (message: string) => void;
}
