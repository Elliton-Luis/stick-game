import type { MapId } from './types.js';

export interface PlatformDef {
  id: string;
  x: number; // center x
  y: number; // center y
  width: number;
  height: number;
  type: 'solid' | 'ice' | 'bridge' | 'wall' | 'bounce' | 'conveyor';
  angle?: number;
  hp?: number; // for destructible bridge segments
  conveyorSpeed?: number; // px/tick horizontal push for conveyor belts
  moveAxis?: 'x' | 'y';
  moveRange?: number; // oscillation amplitude in px
  moveSpeed?: number; // oscillation speed (rad/sec)
  movePhase?: number; // initial phase offset in radians
}

export interface SpawnPoint {
  x: number;
  y: number;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  description: string;
  theme: {
    bgTop: string;
    bgBottom: string;
    platformFill: string;
    platformStroke: string;
    accent: string;
  };
  friction: number; // ground acceleration multiplier (lower = slipperier)
  gravityScale?: number; // 1.0 default, <1 for low-gravity space!
  hasLava?: boolean;
  lavaStartY?: number;
  lavaRiseSpeed?: number; // px per second
  lavaMinY?: number;
  hasWind?: boolean;
  windMaxForce?: number;
  windCycleSec?: number;
  platforms: PlatformDef[];
  spawns: SpawnPoint[];
  weaponDropZones: { x: number; y: number }[];
}

export const MAPS: Record<MapId, MapDefinition> = {
  classic: {
    id: 'classic',
    name: 'Clássico',
    description: 'Plataformas fixas em diferentes alturas.',
    theme: {
      bgTop: '#161b2e',
      bgBottom: '#252d4a',
      platformFill: '#3b476b',
      platformStroke: '#6c7db3',
      accent: '#ffa502',
    },
    friction: 1.0,
    platforms: [
      // Main lower center platform
      { id: 'c_main', x: 640, y: 590, width: 520, height: 28, type: 'solid' },
      // Side lower platforms
      { id: 'c_left_low', x: 210, y: 500, width: 220, height: 24, type: 'solid' },
      { id: 'c_right_low', x: 1070, y: 500, width: 220, height: 24, type: 'solid' },
      // Mid floating platforms
      { id: 'c_left_mid', x: 390, y: 375, width: 210, height: 22, type: 'solid' },
      { id: 'c_right_mid', x: 890, y: 375, width: 210, height: 22, type: 'solid' },
      // Top crown platform
      { id: 'c_top', x: 640, y: 240, width: 260, height: 22, type: 'solid' },
    ],
    spawns: [
      { x: 450, y: 530 },
      { x: 830, y: 530 },
      { x: 210, y: 440 },
      { x: 1070, y: 440 },
      { x: 390, y: 315 },
      { x: 890, y: 315 },
      { x: 570, y: 180 },
      { x: 710, y: 180 },
    ],
    weaponDropZones: [
      { x: 640, y: 120 },
      { x: 390, y: 200 },
      { x: 890, y: 200 },
      { x: 210, y: 300 },
      { x: 1070, y: 300 },
      { x: 640, y: 420 },
    ],
  },

  volcano: {
    id: 'volcano',
    name: 'Vulcão',
    description: 'A lava sobe conforme a rodada avança. Suba ou queime!',
    theme: {
      bgTop: '#1f0c0c',
      bgBottom: '#4a1510',
      platformFill: '#3b2422',
      platformStroke: '#d35400',
      accent: '#ff4757',
    },
    friction: 1.0,
    hasLava: true,
    lavaStartY: 700,
    lavaRiseSpeed: 18,
    lavaMinY: 270,
    platforms: [
      // Bottom rocks (submerged first)
      { id: 'v_bot_l', x: 320, y: 610, width: 240, height: 26, type: 'solid' },
      { id: 'v_bot_r', x: 960, y: 610, width: 240, height: 26, type: 'solid' },
      { id: 'v_bot_c', x: 640, y: 545, width: 200, height: 24, type: 'solid' },
      // Mid ledges
      { id: 'v_mid_l', x: 220, y: 455, width: 190, height: 22, type: 'solid' },
      { id: 'v_mid_r', x: 1060, y: 455, width: 190, height: 22, type: 'solid' },
      { id: 'v_mid_cl', x: 460, y: 380, width: 180, height: 22, type: 'solid' },
      { id: 'v_mid_cr', x: 820, y: 380, width: 180, height: 22, type: 'solid' },
      // Upper refuge
      { id: 'v_top_l', x: 310, y: 265, width: 170, height: 22, type: 'solid' },
      { id: 'v_top_r', x: 970, y: 265, width: 170, height: 22, type: 'solid' },
      { id: 'v_peak', x: 640, y: 205, width: 240, height: 24, type: 'solid' },
    ],
    spawns: [
      { x: 320, y: 550 },
      { x: 960, y: 550 },
      { x: 640, y: 485 },
      { x: 220, y: 395 },
      { x: 1060, y: 395 },
      { x: 460, y: 320 },
      { x: 820, y: 320 },
      { x: 640, y: 145 },
    ],
    weaponDropZones: [
      { x: 640, y: 90 },
      { x: 310, y: 140 },
      { x: 970, y: 140 },
      { x: 460, y: 240 },
      { x: 820, y: 240 },
    ],
  },

  bridge: {
    id: 'bridge',
    name: 'Ponte',
    description: 'Estrutura frágil que pode desabar durante a luta.',
    theme: {
      bgTop: '#141e30',
      bgBottom: '#243b55',
      platformFill: '#5c4033',
      platformStroke: '#c49a6c',
      accent: '#f39c12',
    },
    friction: 1.0,
    platforms: [
      // Left & Right stone anchors
      { id: 'b_anchor_l', x: 140, y: 470, width: 200, height: 34, type: 'solid' },
      { id: 'b_anchor_r', x: 1140, y: 470, width: 200, height: 34, type: 'solid' },
      // Destructible bridge segments spanning between anchors
      { id: 'b_seg_1', x: 315, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      { id: 'b_seg_2', x: 445, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      { id: 'b_seg_3', x: 575, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      { id: 'b_seg_4', x: 705, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      { id: 'b_seg_5', x: 835, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      { id: 'b_seg_6', x: 965, y: 470, width: 130, height: 22, type: 'bridge', hp: 55 },
      // Upper catwalk (also partially destructible)
      { id: 'b_up_l', x: 380, y: 310, width: 180, height: 20, type: 'solid' },
      { id: 'b_up_c', x: 640, y: 290, width: 170, height: 20, type: 'bridge', hp: 40 },
      { id: 'b_up_r', x: 900, y: 310, width: 180, height: 20, type: 'solid' },
    ],
    spawns: [
      { x: 140, y: 400 },
      { x: 1140, y: 400 },
      { x: 380, y: 410 },
      { x: 900, y: 410 },
      { x: 575, y: 410 },
      { x: 705, y: 410 },
      { x: 380, y: 250 },
      { x: 900, y: 250 },
    ],
    weaponDropZones: [
      { x: 380, y: 180 },
      { x: 640, y: 160 },
      { x: 900, y: 180 },
      { x: 480, y: 350 },
      { x: 800, y: 350 },
    ],
  },

  ice: {
    id: 'ice',
    name: 'Gelo',
    description: 'Plataformas escorregadias com atrito reduzido.',
    theme: {
      bgTop: '#0f2027',
      bgBottom: '#2c5364',
      platformFill: '#74b9ff',
      platformStroke: '#dfe6e9',
      accent: '#00d2d3',
    },
    friction: 0.16,
    platforms: [
      // Wide slippery main rink
      { id: 'i_main', x: 640, y: 585, width: 660, height: 28, type: 'ice' },
      // Side ice ledges
      { id: 'i_left', x: 200, y: 455, width: 210, height: 22, type: 'ice' },
      { id: 'i_right', x: 1080, y: 455, width: 210, height: 22, type: 'ice' },
      // Center elevated ice
      { id: 'i_mid', x: 640, y: 405, width: 320, height: 22, type: 'ice' },
      // Upper ice shelves
      { id: 'i_top_l', x: 370, y: 265, width: 200, height: 20, type: 'ice' },
      { id: 'i_top_r', x: 910, y: 265, width: 200, height: 20, type: 'ice' },
    ],
    spawns: [
      { x: 460, y: 525 },
      { x: 820, y: 525 },
      { x: 640, y: 525 },
      { x: 200, y: 395 },
      { x: 1080, y: 395 },
      { x: 640, y: 345 },
      { x: 370, y: 205 },
      { x: 910, y: 205 },
    ],
    weaponDropZones: [
      { x: 640, y: 140 },
      { x: 370, y: 150 },
      { x: 910, y: 150 },
      { x: 200, y: 280 },
      { x: 1080, y: 280 },
    ],
  },

  space: {
    id: 'space',
    name: 'Estação Espacial',
    description: 'Baixa gravidade! Pulos gigantes e lutas no ar.',
    theme: {
      bgTop: '#050614',
      bgBottom: '#16113a',
      platformFill: '#2c2559',
      platformStroke: '#a29bfe',
      accent: '#00f2fe',
    },
    friction: 0.9,
    gravityScale: 0.48,
    platforms: [
      { id: 's_bot_l', x: 290, y: 600, width: 230, height: 22, type: 'solid' },
      { id: 's_bot_r', x: 990, y: 600, width: 230, height: 22, type: 'solid' },
      { id: 's_mid_c', x: 640, y: 470, width: 260, height: 22, type: 'solid' },
      { id: 's_side_l', x: 190, y: 340, width: 170, height: 20, type: 'solid' },
      { id: 's_side_r', x: 1090, y: 340, width: 170, height: 20, type: 'solid' },
      { id: 's_top_l', x: 440, y: 215, width: 170, height: 20, type: 'solid' },
      { id: 's_top_r', x: 840, y: 215, width: 170, height: 20, type: 'solid' },
    ],
    spawns: [
      { x: 290, y: 540 },
      { x: 990, y: 540 },
      { x: 640, y: 410 },
      { x: 190, y: 280 },
      { x: 1090, y: 280 },
      { x: 440, y: 155 },
      { x: 840, y: 155 },
      { x: 640, y: 220 },
    ],
    weaponDropZones: [
      { x: 640, y: 110 },
      { x: 440, y: 120 },
      { x: 840, y: 120 },
      { x: 290, y: 260 },
      { x: 990, y: 260 },
    ],
  },

  towers: {
    id: 'towers',
    name: 'Torres Gêmeas',
    description: 'Duas torres altas ligadas por pontes frágeis sobre o abismo.',
    theme: {
      bgTop: '#1a1228',
      bgBottom: '#3c1e3a',
      platformFill: '#40344f',
      platformStroke: '#ff6b81',
      accent: '#ff6b81',
    },
    friction: 1.0,
    platforms: [
      // Left tower
      { id: 't_l_1', x: 250, y: 600, width: 260, height: 26, type: 'solid' },
      { id: 't_l_2', x: 250, y: 445, width: 240, height: 22, type: 'solid' },
      { id: 't_l_3', x: 250, y: 290, width: 220, height: 22, type: 'solid' },
      // Right tower
      { id: 't_r_1', x: 1030, y: 600, width: 260, height: 26, type: 'solid' },
      { id: 't_r_2', x: 1030, y: 445, width: 240, height: 22, type: 'solid' },
      { id: 't_r_3', x: 1030, y: 290, width: 220, height: 22, type: 'solid' },
      // Fragile bridges connecting towers
      { id: 't_br_low_1', x: 520, y: 520, width: 160, height: 18, type: 'bridge', hp: 45 },
      { id: 't_br_low_2', x: 760, y: 520, width: 160, height: 18, type: 'bridge', hp: 45 },
      { id: 't_br_top', x: 640, y: 310, width: 240, height: 18, type: 'bridge', hp: 45 },
    ],
    spawns: [
      { x: 200, y: 540 },
      { x: 1080, y: 540 },
      { x: 250, y: 385 },
      { x: 1030, y: 385 },
      { x: 250, y: 230 },
      { x: 1030, y: 230 },
      { x: 310, y: 540 },
      { x: 970, y: 540 },
    ],
    weaponDropZones: [
      { x: 640, y: 160 },
      { x: 250, y: 170 },
      { x: 1030, y: 170 },
      { x: 520, y: 380 },
      { x: 760, y: 380 },
    ],
  },

  trampoline: {
    id: 'trampoline',
    name: 'Circo do Caos',
    description: 'Plataformas elásticas que lançam todo mundo para o alto!',
    theme: {
      bgTop: '#1b0f2e',
      bgBottom: '#2d1b4e',
      platformFill: '#5f27cd',
      platformStroke: '#ff9ff3',
      accent: '#feca57',
    },
    friction: 1.0,
    platforms: [
      // Bouncy bottom pads
      { id: 'tr_b_l', x: 260, y: 600, width: 230, height: 24, type: 'bounce' },
      { id: 'tr_b_c', x: 640, y: 615, width: 270, height: 24, type: 'bounce' },
      { id: 'tr_b_r', x: 1020, y: 600, width: 230, height: 24, type: 'bounce' },
      // Solid mid platforms
      { id: 'tr_m_l', x: 380, y: 420, width: 190, height: 22, type: 'solid' },
      { id: 'tr_m_r', x: 900, y: 420, width: 190, height: 22, type: 'solid' },
      // Top bouncy crown!
      { id: 'tr_top', x: 640, y: 270, width: 210, height: 22, type: 'bounce' },
    ],
    spawns: [
      { x: 380, y: 360 },
      { x: 900, y: 360 },
      { x: 260, y: 540 },
      { x: 1020, y: 540 },
      { x: 640, y: 550 },
      { x: 640, y: 210 },
      { x: 320, y: 360 },
      { x: 960, y: 360 },
    ],
    weaponDropZones: [
      { x: 640, y: 120 },
      { x: 380, y: 260 },
      { x: 900, y: 260 },
      { x: 260, y: 440 },
      { x: 1020, y: 440 },
    ],
  },

  elevator: {
    id: 'elevator',
    name: 'Fábrica de Elevadores',
    description: 'Plataformas móveis sobem, descem e deslizam pela arena.',
    theme: {
      bgTop: '#151824',
      bgBottom: '#23293d',
      platformFill: '#4a5568',
      platformStroke: '#f6ad55',
      accent: '#f6ad55',
    },
    friction: 1.0,
    platforms: [
      { id: 'el_base_l', x: 180, y: 580, width: 200, height: 26, type: 'solid' },
      { id: 'el_base_r', x: 1100, y: 580, width: 200, height: 26, type: 'solid' },
      // Vertical elevators
      { id: 'el_v_l', x: 370, y: 430, width: 150, height: 22, type: 'solid', moveAxis: 'y', moveRange: 135, moveSpeed: 1.7, movePhase: 0 },
      { id: 'el_v_r', x: 910, y: 430, width: 150, height: 22, type: 'solid', moveAxis: 'y', moveRange: 135, moveSpeed: 1.7, movePhase: Math.PI },
      // Horizontal shuttle in center
      { id: 'el_h_c', x: 640, y: 370, width: 180, height: 22, type: 'solid', moveAxis: 'x', moveRange: 135, moveSpeed: 1.5, movePhase: 0 },
      // High horizontal shuttle
      { id: 'el_h_top', x: 640, y: 210, width: 190, height: 22, type: 'solid', moveAxis: 'x', moveRange: 180, moveSpeed: 1.9, movePhase: Math.PI },
    ],
    spawns: [
      { x: 180, y: 520 },
      { x: 1100, y: 520 },
      { x: 370, y: 370 },
      { x: 910, y: 370 },
      { x: 640, y: 310 },
      { x: 640, y: 150 },
      { x: 220, y: 520 },
      { x: 1060, y: 520 },
    ],
    weaponDropZones: [
      { x: 640, y: 120 },
      { x: 370, y: 210 },
      { x: 910, y: 210 },
      { x: 180, y: 440 },
      { x: 1100, y: 440 },
    ],
  },

  wind: {
    id: 'wind',
    name: 'Desfiladeiro dos Ventos',
    description: 'Rajadas de vento alternam de direção e empurram lutadores e tiros!',
    theme: {
      bgTop: '#0f2027',
      bgBottom: '#203a43',
      platformFill: '#2c5364',
      platformStroke: '#7bed9f',
      accent: '#7bed9f',
    },
    friction: 0.9,
    hasWind: true,
    windMaxForce: 0.24,
    windCycleSec: 8,
    platforms: [
      { id: 'w_center', x: 640, y: 560, width: 340, height: 26, type: 'solid' },
      { id: 'w_l1', x: 240, y: 490, width: 190, height: 22, type: 'solid' },
      { id: 'w_r1', x: 1040, y: 490, width: 190, height: 22, type: 'solid' },
      { id: 'w_l2', x: 390, y: 340, width: 180, height: 22, type: 'solid' },
      { id: 'w_r2', x: 890, y: 340, width: 180, height: 22, type: 'solid' },
      { id: 'w_top', x: 640, y: 220, width: 200, height: 22, type: 'solid' },
    ],
    spawns: [
      { x: 540, y: 500 },
      { x: 740, y: 500 },
      { x: 240, y: 430 },
      { x: 1040, y: 430 },
      { x: 390, y: 280 },
      { x: 890, y: 280 },
      { x: 600, y: 160 },
      { x: 680, y: 160 },
    ],
    weaponDropZones: [
      { x: 640, y: 110 },
      { x: 390, y: 210 },
      { x: 890, y: 210 },
      { x: 240, y: 360 },
      { x: 1040, y: 360 },
    ],
  },

  conveyor: {
    id: 'conveyor',
    name: 'Esteira Industrial',
    description: 'Esteiras rolantes arrastam jogadores e armas em alta velocidade!',
    theme: {
      bgTop: '#1a1423',
      bgBottom: '#2d223b',
      platformFill: '#3b3355',
      platformStroke: '#ff9f43',
      accent: '#ff9f43',
    },
    friction: 1.0,
    platforms: [
      // Lower outward-pushing conveyors (dangerous edges!)
      { id: 'cv_low_l', x: 320, y: 580, width: 320, height: 26, type: 'conveyor', conveyorSpeed: -2.4 },
      { id: 'cv_low_r', x: 960, y: 580, width: 320, height: 26, type: 'conveyor', conveyorSpeed: 2.4 },
      // Mid inward-pushing conveyors
      { id: 'cv_mid_l', x: 300, y: 410, width: 240, height: 22, type: 'conveyor', conveyorSpeed: 2.8 },
      { id: 'cv_mid_r', x: 980, y: 410, width: 240, height: 22, type: 'conveyor', conveyorSpeed: -2.8 },
      // Center solid hub + upper bounce pad
      { id: 'cv_hub', x: 640, y: 460, width: 170, height: 24, type: 'solid' },
      { id: 'cv_top', x: 640, y: 265, width: 280, height: 22, type: 'conveyor', conveyorSpeed: 3.0 },
    ],
    spawns: [
      { x: 320, y: 520 },
      { x: 960, y: 520 },
      { x: 300, y: 350 },
      { x: 980, y: 350 },
      { x: 640, y: 400 },
      { x: 640, y: 205 },
      { x: 400, y: 520 },
      { x: 880, y: 520 },
    ],
    weaponDropZones: [
      { x: 640, y: 140 },
      { x: 300, y: 270 },
      { x: 980, y: 270 },
      { x: 320, y: 460 },
      { x: 960, y: 460 },
    ],
  },
};

export const MAP_LIST: MapId[] = [
  'classic',
  'volcano',
  'bridge',
  'ice',
  'space',
  'towers',
  'trampoline',
  'elevator',
  'wind',
  'conveyor',
];

export function getNextMap(current: MapId): MapId {
  const idx = MAP_LIST.indexOf(current);
  return MAP_LIST[(idx + 1) % MAP_LIST.length];
}
