import { describe, it, expect } from 'vitest';
import Matter from 'matter-js';
import { GameRoom } from '../src/server/game.js';
import { WEAPONS, SPAWNABLE_WEAPONS, pickRandomWeapon } from '../src/shared/weapons.js';
import { MAPS, MAP_LIST, getNextMap } from '../src/shared/maps.js';
import { GAME_CONFIG } from '../src/shared/config.js';
import type { GameSnapshot, RoomState } from '../src/shared/types.js';

describe('Stick Chaos — Shared Configuration', () => {
  it('defines all 18 weapons including chaotic ones', () => {
    expect(Object.keys(WEAPONS)).toHaveLength(18);
    expect(SPAWNABLE_WEAPONS).toHaveLength(17); // all except fists
    expect(WEAPONS.snake_minigun.automatic).toBe(true);
    expect(WEAPONS.grenade_launcher.explosionRadius).toBeGreaterThan(0);
    expect(WEAPONS.saw_launcher.bounces).toBeGreaterThan(0);
    const picked = pickRandomWeapon();
    expect(SPAWNABLE_WEAPONS).toContain(picked);
  });

  it('defines all 10 maps with valid spawns and platforms', () => {
    expect(MAP_LIST).toEqual([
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
    ]);
    for (const id of MAP_LIST) {
      const map = MAPS[id];
      expect(map.platforms.length).toBeGreaterThan(0);
      expect(map.spawns.length).toBeGreaterThanOrEqual(GAME_CONFIG.MAX_PLAYERS);
      expect(map.weaponDropZones.length).toBeGreaterThan(0);
    }
    expect(getNextMap('classic')).toBe('volcano');
    expect(getNextMap('conveyor')).toBe('classic');
  });
});

describe('Stick Chaos — Authoritative GameRoom Simulation', () => {
  function createTestRoom() {
    let lastState: RoomState | null = null;
    let lastSnapshot: GameSnapshot | null = null;
    const room = new GameRoom(
      'TEST',
      'p1',
      (s) => { lastState = s; },
      (snap) => { lastSnapshot = snap; }
    );
    return { room, getLastState: () => lastState, getLastSnapshot: () => lastSnapshot };
  }

  it('requires at least 2 players to start and caps at 8 players', () => {
    const { room } = createTestRoom();
    room.addPlayer('p1', 'Alice');
    expect(room.startGame('p1').ok).toBe(false);

    for (let i = 2; i <= 8; i++) {
      expect(room.addPlayer(`p${i}`, `Player${i}`)).not.toBeNull();
    }
    // 9th player rejected
    expect(room.addPlayer('p9', 'Overflow')).toBeNull();

    const startRes = room.startGame('p1');
    expect(startRes.ok).toBe(true);
    expect(room.phase).toBe('countdown');
    room.stopLoop();
  });

  it('transitions from countdown to playing and resolves melee combat + knockback', () => {
    const { room } = createTestRoom();
    room.addPlayer('p1', 'Alice');
    room.addPlayer('p2', 'Bob');
    room.setPreferredMap('classic');
    room.startGame('p1');
    room.stopLoop(); // drive ticks deterministically

    // Advance past countdown
    const dt = 1000 / 60;
    for (let i = 0; i < 150; i++) {
      room.step(dt);
    }
    expect(room.phase).toBe('playing');

    // Place p1 and p2 right next to each other and have p1 punch p2
    const p1 = room.players.get('p1')!;
    const p2 = room.players.get('p2')!;
    expect(p1.body).not.toBeNull();
    expect(p2.body).not.toBeNull();

    Matter.Body.setPosition(p1.body!, { x: 600, y: 540 });
    Matter.Body.setPosition(p2.body!, { x: 632, y: 540 });

    room.setInput('p1', {
      left: false,
      right: false,
      jump: false,
      crouch: false,
      attack: true,
      block: false,
      pickup: false,
      throwWeapon: false,
      aimAngle: 0,
      seq: 1,
    });

    room.step(dt);
    expect(p2.hp).toBeLessThan(GAME_CONFIG.MAX_HP);
    expect(p2.body!.velocity.x).toBeGreaterThan(0);
  });

  it('awards a point and transitions to round_end when only 1 survivor remains', () => {
    const { room } = createTestRoom();
    room.addPlayer('p1', 'Alice');
    room.addPlayer('p2', 'Bob');
    room.startGame('p1');
    room.stopLoop();

    const dt = 1000 / 60;
    for (let i = 0; i < 150; i++) room.step(dt);
    expect(room.phase).toBe('playing');

    // Drop p2 into the kill zone
    const p2 = room.players.get('p2')!;
    Matter.Body.setPosition(p2.body!, { x: 640, y: GAME_CONFIG.WORLD_HEIGHT + 300 });

    room.step(dt);
    expect(p2.alive).toBe(false);
    expect(room.phase).toBe('round_end');
    expect(room.players.get('p1')!.score).toBe(1);
  });

  it('rises lava on volcano map', () => {
    const { room } = createTestRoom();
    room.addPlayer('p1', 'Alice');
    room.addPlayer('p2', 'Bob');
    room.setPreferredMap('volcano');
    room.startGame('p1');
    room.stopLoop();

    const dt = 1000 / 60;
    for (let i = 0; i < 150; i++) room.step(dt);
    const snapBefore = room.getSnapshot();
    expect(snapBefore.lavaY).not.toBeNull();

    for (let i = 0; i < 60; i++) room.step(dt);
    const snapAfter = room.getSnapshot();
    expect(snapAfter.lavaY!).toBeLessThan(snapBefore.lavaY!);
  });
});
