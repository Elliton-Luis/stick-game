export const GAME_CONFIG = {
  // World dimensions (logical coordinate space)
  WORLD_WIDTH: 1280,
  WORLD_HEIGHT: 720,
  KILL_ZONE_PADDING: 140,

  // Tick & Sync rates
  SIMULATION_HZ: 60,
  SYNC_HZ: 30,

  // Room rules
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 8,
  POINTS_TO_WIN: 5,
  MAX_HP: 100,
  ROUND_START_COUNTDOWN_MS: 2200,
  ROUND_END_DELAY_MS: 3200,
  MATCH_END_DELAY_MS: 5500,

  // Player physics
  PLAYER_WIDTH: 26,
  PLAYER_HEIGHT: 58,
  PLAYER_CROUCH_HEIGHT: 36,
  PLAYER_SPEED: 6.4,
  PLAYER_AIR_ACCEL: 0.42,
  PLAYER_GROUND_ACCEL: 0.85,
  PLAYER_JUMP_VELOCITY: -12.8,
  GRAVITY: 1.55,
  COYOTE_TIME_MS: 110,
  JUMP_BUFFER_MS: 110,

  // Blocking / Defense
  BLOCK_DAMAGE_MULTIPLIER: 0.25,
  BLOCK_KNOCKBACK_MULTIPLIER: 0.3,
  BLOCK_MAX_STAMINA: 100,
  BLOCK_DRAIN_PER_SEC: 42,
  BLOCK_REGEN_PER_SEC: 28,

  // Weapon drops
  WEAPON_DROP_INTERVAL_MS: 4500,
  MAX_GROUND_WEAPONS: 5,
  WEAPON_PICKUP_RADIUS: 58,
  THROWN_WEAPON_SPEED: 18,
  THROWN_WEAPON_DAMAGE: 24,
  THROWN_WEAPON_KNOCKBACK: 11,

  // Player palette (up to 8 distinct vibrant colors)
  PLAYER_COLORS: [
    '#FF4757', // Crimson Red
    '#1E90FF', // Electric Blue
    '#2ED573', // Neon Green
    '#FFA502', // Vibrant Orange
    '#A55EEA', // Vivid Purple
    '#00D2D3', // Cyan
    '#FF6B81', // Hot Pink
    '#FFD32A', // Bright Yellow
  ],
} as const;
