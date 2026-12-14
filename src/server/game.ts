import Matter from 'matter-js';
import { GAME_CONFIG } from '../shared/config.js';
import { MAPS, MAP_LIST, getNextMap } from '../shared/maps.js';
import { WEAPONS, pickRandomWeapon } from '../shared/weapons.js';
import type {
  GameEvent,
  GameSnapshot,
  LobbyPlayer,
  MapId,
  PlayerInput,
  PlayerSnapshot,
  RoomPhase,
  RoomState,
  WeaponId,
  WeaponPickupSnapshot,
} from '../shared/types.js';
import { PhysicsWorld } from './physics.js';
import { CombatSystem, type ServerPlayer } from './combat.js';

interface WeaponPickup {
  id: string;
  weapon: WeaponId;
  ammo: number;
  body: Matter.Body;
}

const DEFAULT_INPUT: PlayerInput = {
  left: false,
  right: false,
  jump: false,
  crouch: false,
  attack: false,
  block: false,
  pickup: false,
  throwWeapon: false,
  aimAngle: 0,
  seq: 0,
};

let pickupCounter = 0;
let botCounter = 0;

export class GameRoom {
  public readonly code: string;
  public hostId: string;
  public phase: RoomPhase = 'lobby';
  public currentMap: MapId = 'classic';
  public preferredMap: MapId | 'random' = 'random';
  public roundNumber = 0;

  public players: Map<string, ServerPlayer> = new Map();
  private inputs: Map<string, PlayerInput> = new Map();
  private latchedActions: Map<string, { jump: boolean; attack: boolean; pickup: boolean; throwWeapon: boolean }> = new Map();
  private lastAckSeq: Map<string, number> = new Map();
  private pickups: Map<string, WeaponPickup> = new Map();

  private physics = new PhysicsWorld();
  private combat = new CombatSystem();

  private tick = 0;
  private phaseTimerMs = 0;
  private weaponDropTimerMs = 0;
  private lavaY: number | null = null;
  private windX = 0;
  private windElapsedMs = 0;
  private roundWinnerId: string | null = null;
  private roundWinnerName: string | null = null;
  private matchWinnerId: string | null = null;
  private matchWinnerName: string | null = null;

  private pendingEvents: GameEvent[] = [];
  private simInterval: ReturnType<typeof setInterval> | null = null;
  private syncCounter = 0;

  private onBroadcastState: (state: RoomState) => void;
  private onBroadcastSnapshot: (snapshot: GameSnapshot) => void;

  constructor(
    code: string,
    hostId: string,
    onBroadcastState: (state: RoomState) => void,
    onBroadcastSnapshot: (snapshot: GameSnapshot) => void
  ) {
    this.code = code;
    this.hostId = hostId;
    this.onBroadcastState = onBroadcastState;
    this.onBroadcastSnapshot = onBroadcastSnapshot;
  }

  public addPlayer(id: string, name: string, isBot = false, customColor?: string): ServerPlayer | null {
    if (this.players.size >= GAME_CONFIG.MAX_PLAYERS) return null;

    const usedColors = new Set(Array.from(this.players.values()).map((p) => p.color));
    const color =
      customColor && /^#[0-9a-fA-F]{6}$/.test(customColor)
        ? customColor
        : GAME_CONFIG.PLAYER_COLORS.find((c) => !usedColors.has(c)) ??
          GAME_CONFIG.PLAYER_COLORS[this.players.size % GAME_CONFIG.PLAYER_COLORS.length];

    const cleanName = name.trim().slice(0, 16) || 'Stickman';

    const player: ServerPlayer = {
      id,
      name: cleanName,
      color,
      isBot,
      ready: isBot,
      score: 0,
      hp: GAME_CONFIG.MAX_HP,
      alive: false,
      crouching: false,
      blocking: false,
      blockStamina: GAME_CONFIG.BLOCK_MAX_STAMINA,
      grounded: false,
      jumpsLeft: 2,
      lastGroundedAt: 0,
      jumpBufferedAt: 0,
      facing: 1,
      aimAngle: 0,
      weapon: 'fists',
      ammo: -1,
      lastFireAt: 0,
      attackAnim: 0,
      chargeLevel: 0,
      hurtTimer: 0,
      frozenTimer: 0,
      burnTimer: 0,
      burnTickAccum: 0,
      lastDamagerId: null,
      lastDamagedAt: 0,
      body: null,
      prevAttackHeld: false,
      prevPickupHeld: false,
      prevThrowHeld: false,
      prevJumpHeld: false,
    };

    this.players.set(id, player);
    this.inputs.set(id, { ...DEFAULT_INPUT });
    this.latchedActions.set(id, { jump: false, attack: false, pickup: false, throwWeapon: false });
    this.lastAckSeq.set(id, 0);
    this.broadcastRoomState();
    return player;
  }

  public addBot(): ServerPlayer | null {
    if (this.phase !== 'lobby') return null;
    if (this.players.size >= GAME_CONFIG.MAX_PLAYERS) return null;
    const botNames = ['CaosBot', 'NinjaBot', 'Brawler', 'SniperBot', 'Kaboom', 'StickAI', 'Fúria'];
    const id = `bot_${++botCounter}`;
    const name = botNames[(botCounter - 1) % botNames.length];
    return this.addPlayer(id, name, true);
  }

  public removeLastBot(): boolean {
    if (this.phase !== 'lobby') return false;
    const bots = Array.from(this.players.values()).filter((p) => p.isBot);
    if (bots.length === 0) return false;
    const last = bots[bots.length - 1];
    this.removePlayer(last.id);
    return true;
  }

  public removePlayer(id: string): void {
    const player = this.players.get(id);
    if (!player) return;

    this.physics.removePlayerBody(id);
    this.players.delete(id);
    this.inputs.delete(id);
    this.latchedActions.delete(id);
    this.lastAckSeq.delete(id);

    // Reassign host if needed (prefer human players)
    if (this.hostId === id) {
      const nextHuman = Array.from(this.players.values()).find((p) => !p.isBot);
      if (nextHuman) {
        this.hostId = nextHuman.id;
      }
    }

    // If no human players remain, stop simulation
    const hasHumans = Array.from(this.players.values()).some((p) => !p.isBot);
    if (!hasHumans) {
      this.stopLoop();
      return;
    }

    // If in-game and fewer than 2 players remain, return to lobby
    if (this.phase !== 'lobby' && this.players.size < GAME_CONFIG.MIN_PLAYERS) {
      this.returnToLobby();
      return;
    }

    this.broadcastRoomState();
  }

  public hasHumanPlayers(): boolean {
    return Array.from(this.players.values()).some((p) => !p.isBot);
  }

  public toggleReady(playerId: string): void {
    if (this.phase !== 'lobby') return;
    const p = this.players.get(playerId);
    if (!p) return;
    p.ready = !p.ready;
    this.broadcastRoomState();
  }

  public updatePlayerProfile(playerId: string, updates: { name?: string; color?: string }): void {
    if (this.phase !== 'lobby') return;
    const p = this.players.get(playerId);
    if (!p) return;

    if (updates.name !== undefined) {
      p.name = updates.name.trim().slice(0, 16) || 'Stickman';
    }
    if (updates.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(updates.color)) {
      p.color = updates.color;
    }
    this.broadcastRoomState();
  }

  public setPreferredMap(mapId: MapId | 'random'): void {
    if (this.phase !== 'lobby') return;
    this.preferredMap = mapId;
    if (mapId !== 'random') {
      this.currentMap = mapId;
    }
    this.broadcastRoomState();
  }

  public setInput(playerId: string, input: PlayerInput): void {
    const existing = this.inputs.get(playerId);
    if (!existing) return;

    // Ignore out-of-order stale packets
    if (input.seq && existing.seq && input.seq < existing.seq) return;

    const latch = this.latchedActions.get(playerId);
    if (latch) {
      if (input.jump && !existing.jump) latch.jump = true;
      if (input.attack && !existing.attack) latch.attack = true;
      if (input.pickup && !existing.pickup) latch.pickup = true;
      if (input.throwWeapon && !existing.throwWeapon) latch.throwWeapon = true;
    }

    this.inputs.set(playerId, {
      left: Boolean(input.left),
      right: Boolean(input.right),
      jump: Boolean(input.jump),
      crouch: Boolean(input.crouch),
      attack: Boolean(input.attack),
      block: Boolean(input.block),
      pickup: Boolean(input.pickup),
      throwWeapon: Boolean(input.throwWeapon),
      aimAngle: Number.isFinite(input.aimAngle) ? input.aimAngle : existing.aimAngle,
      seq: input.seq ?? 0,
    });
  }

  public startGame(requesterId: string): { ok: boolean; error?: string } {
    if (requesterId !== this.hostId) {
      return { ok: false, error: 'Apenas o anfitrião pode iniciar a partida.' };
    }
    if (this.players.size < GAME_CONFIG.MIN_PLAYERS) {
      return {
        ok: false,
        error: `São necessários pelo menos ${GAME_CONFIG.MIN_PLAYERS} jogadores (ou adicione um Bot).`,
      };
    }

    // Reset scores
    for (const p of this.players.values()) {
      p.score = 0;
    }
    this.roundNumber = 0;
    this.matchWinnerId = null;
    this.matchWinnerName = null;

    // Pick initial map
    if (this.preferredMap === 'random') {
      this.currentMap = MAP_LIST[Math.floor(Math.random() * MAP_LIST.length)];
    } else {
      this.currentMap = this.preferredMap;
    }

    this.startNextRound(true);
    this.startLoop();
    return { ok: true };
  }

  public rematch(requesterId: string): void {
    if (requesterId !== this.hostId) return;
    if (this.phase !== 'match_end') return;
    this.startGame(requesterId);
  }

  public returnToLobby(): void {
    this.stopLoop();
    this.phase = 'lobby';
    this.physics.reset();
    this.combat.reset();
    this.pickups.clear();
    for (const p of this.players.values()) {
      p.body = null;
      p.alive = false;
      p.ready = p.isBot;
    }
    this.broadcastRoomState();
  }

  private startNextRound(isFirstRound = false): void {
    this.roundNumber += 1;
    if (!isFirstRound) {
      this.currentMap = getNextMap(this.currentMap);
    }

    const mapDef = MAPS[this.currentMap];
    this.physics.loadMap(mapDef);
    this.combat.reset();
    this.pickups.clear();
    this.pendingEvents = [];

    this.lavaY = mapDef.hasLava ? (mapDef.lavaStartY ?? 700) : null;
    this.windX = 0;
    this.windElapsedMs = 0;
    this.roundWinnerId = null;
    this.roundWinnerName = null;
    this.weaponDropTimerMs = 1500; // First weapon drops quickly!

    // Shuffle spawns so positions vary
    const spawns = [...mapDef.spawns].sort(() => Math.random() - 0.5);
    let idx = 0;
    for (const p of this.players.values()) {
      const sp = spawns[idx % spawns.length];
      idx++;
      p.hp = GAME_CONFIG.MAX_HP;
      p.alive = true;
      p.crouching = false;
      p.blocking = false;
      p.blockStamina = GAME_CONFIG.BLOCK_MAX_STAMINA;
      p.grounded = false;
      p.jumpsLeft = 2;
      p.weapon = 'fists';
      p.ammo = -1;
      p.attackAnim = 0;
      p.chargeLevel = 0;
      p.hurtTimer = 0;
      p.frozenTimer = 0;
      p.burnTimer = 0;
      p.burnTickAccum = 0;
      p.lastDamagerId = null;
      p.lastDamagedAt = 0;
      p.facing = sp.x > GAME_CONFIG.WORLD_WIDTH / 2 ? -1 : 1;
      p.aimAngle = p.facing === 1 ? 0 : Math.PI;
      p.body = this.physics.createPlayerBody(p.id, sp.x, sp.y);
    }

    // Drop 2 starter weapons immediately for instant chaos!
    this.spawnWeaponDrop();
    this.spawnWeaponDrop();

    this.phase = 'countdown';
    this.phaseTimerMs = GAME_CONFIG.ROUND_START_COUNTDOWN_MS;
    this.broadcastRoomState();
  }

  private startLoop(): void {
    if (this.simInterval) return;
    const fixedDtMs = 1000 / GAME_CONFIG.SIMULATION_HZ;
    const syncEvery = Math.max(1, Math.round(GAME_CONFIG.SIMULATION_HZ / GAME_CONFIG.SYNC_HZ));
    let lastTime = performance.now();
    let accumulator = 0;

    this.simInterval = setInterval(() => {
      const now = performance.now();
      const elapsed = Math.min(100, now - lastTime);
      lastTime = now;
      accumulator += elapsed;

      let stepped = false;
      while (accumulator >= fixedDtMs) {
        this.step(fixedDtMs);
        accumulator -= fixedDtMs;
        stepped = true;
        this.syncCounter++;
        if (this.syncCounter >= syncEvery) {
          this.syncCounter = 0;
          this.broadcastSnapshot();
        }
      }
      if (!stepped) return;
    }, 10);
  }

  public stopLoop(): void {
    if (this.simInterval) {
      clearInterval(this.simInterval);
      this.simInterval = null;
    }
  }

  public step(dtMs: number): void {
    this.tick++;
    const now = Date.now();
    const mapDef = MAPS[this.currentMap];

    if (this.phase === 'countdown') {
      this.phaseTimerMs -= dtMs;
      this.physics.step(dtMs);
      if (this.phaseTimerMs <= 0) {
        this.phase = 'playing';
        this.phaseTimerMs = 0;
        this.broadcastRoomState();
      }
      return;
    }

    if (this.phase === 'round_end') {
      this.phaseTimerMs -= dtMs;
      this.physics.step(dtMs);
      this.combat.updateProjectiles(dtMs, this.players, this.physics, this.pendingEvents, now);
      if (this.phaseTimerMs <= 0) {
        this.startNextRound(false);
      }
      return;
    }

    if (this.phase === 'match_end') {
      this.phaseTimerMs -= dtMs;
      this.physics.step(dtMs);
      return;
    }

    if (this.phase !== 'playing') return;

    // 1. Update Bot AI inputs
    for (const p of this.players.values()) {
      if (p.isBot && p.alive) {
        this.updateBotInput(p, now);
      }
    }

    // 2. Process Player Movement & Actions
    for (const p of this.players.values()) {
      if (!p.alive || !p.body) continue;
      const rawInput = this.inputs.get(p.id) ?? DEFAULT_INPUT;
      const latch = this.latchedActions.get(p.id);
      const effectiveInput: PlayerInput = latch
        ? {
            ...rawInput,
            jump: rawInput.jump || latch.jump,
            attack: rawInput.attack || latch.attack,
            pickup: rawInput.pickup || latch.pickup,
            throwWeapon: rawInput.throwWeapon || latch.throwWeapon,
          }
        : rawInput;
      if (latch) {
        latch.jump = false;
        latch.attack = false;
        latch.pickup = false;
        latch.throwWeapon = false;
      }
      this.lastAckSeq.set(p.id, rawInput.seq);
      this.updatePlayer(p, effectiveInput, dtMs, now, mapDef.friction);
    }

    // 3. Step Matter.js physics
    this.physics.step(dtMs);

    // 4. Update projectiles & combat
    this.combat.updateProjectiles(dtMs, this.players, this.physics, this.pendingEvents, now, this.windX);

    // 5. Update map hazards (Volcano rising lava, Wind gusts, Conveyor pickups)
    if (mapDef.hasLava && this.lavaY !== null) {
      const riseSpeed = mapDef.lavaRiseSpeed ?? 16;
      const minY = mapDef.lavaMinY ?? 260;
      this.lavaY = Math.max(minY, this.lavaY - (riseSpeed * dtMs) / 1000);
    }

    if (mapDef.hasWind) {
      this.windElapsedMs += dtMs;
      const cycle = mapDef.windCycleSec ?? 8;
      const maxForce = mapDef.windMaxForce ?? 0.24;
      this.windX = Math.sin((this.windElapsedMs / 1000) * ((2 * Math.PI) / cycle)) * maxForce;
    } else {
      this.windX = 0;
    }

    for (const pk of this.pickups.values()) {
      const standPlat = this.physics.getStandingPlatform(pk.body);
      if (standPlat && standPlat.def.type === 'conveyor' && standPlat.def.conveyorSpeed) {
        Matter.Body.setVelocity(pk.body, {
          x: standPlat.def.conveyorSpeed * 0.65,
          y: pk.body.velocity.y,
        });
      }
    }

    // 6. Weapon drop spawner
    this.weaponDropTimerMs -= dtMs;
    if (this.weaponDropTimerMs <= 0) {
      this.weaponDropTimerMs = GAME_CONFIG.WEAPON_DROP_INTERVAL_MS;
      if (this.pickups.size < GAME_CONFIG.MAX_GROUND_WEAPONS) {
        this.spawnWeaponDrop();
      }
    }

    // Clean up pickups that fell out of bounds or into lava
    for (const [id, pickup] of this.pickups.entries()) {
      const py = pickup.body.position.y;
      if (
        py > GAME_CONFIG.WORLD_HEIGHT + GAME_CONFIG.KILL_ZONE_PADDING ||
        (this.lavaY !== null && py > this.lavaY + 10)
      ) {
        this.physics.removePickupBody(id);
        this.pickups.delete(id);
      }
    }

    // 7. Check deaths (HP <= 0, kill zone, lava)
    for (const p of this.players.values()) {
      if (!p.alive || !p.body) continue;
      const pos = p.body.position;
      let cause: string | null = null;

      if (p.hp <= 0) {
        cause = 'eliminado';
      } else if (
        pos.y > GAME_CONFIG.WORLD_HEIGHT + GAME_CONFIG.KILL_ZONE_PADDING ||
        pos.x < -GAME_CONFIG.KILL_ZONE_PADDING ||
        pos.x > GAME_CONFIG.WORLD_WIDTH + GAME_CONFIG.KILL_ZONE_PADDING
      ) {
        cause = 'caiu do mapa';
      } else if (this.lavaY !== null && pos.y + GAME_CONFIG.PLAYER_HEIGHT * 0.4 >= this.lavaY) {
        cause = 'caiu na lava';
        // Launch upward slightly for dramatic ragdoll
        Matter.Body.setVelocity(p.body, { x: p.body.velocity.x, y: -11 });
      }

      if (cause) {
        this.eliminatePlayer(p, cause, now);
      }
    }

    // 8. Check round win condition
    const alivePlayers = Array.from(this.players.values()).filter((p) => p.alive);
    if (alivePlayers.length <= 1) {
      const winner = alivePlayers[0] ?? null;
      if (winner) {
        winner.score += 1;
        this.roundWinnerId = winner.id;
        this.roundWinnerName = winner.name;

        if (winner.score >= GAME_CONFIG.POINTS_TO_WIN) {
          this.matchWinnerId = winner.id;
          this.matchWinnerName = winner.name;
          this.phase = 'match_end';
          this.phaseTimerMs = GAME_CONFIG.MATCH_END_DELAY_MS;
          this.broadcastRoomState();
          return;
        }
      } else {
        this.roundWinnerId = null;
        this.roundWinnerName = 'Empate';
      }

      this.phase = 'round_end';
      this.phaseTimerMs = GAME_CONFIG.ROUND_END_DELAY_MS;
      this.broadcastRoomState();
    }
  }

  private updatePlayer(
    p: ServerPlayer,
    input: PlayerInput,
    dtMs: number,
    now: number,
    mapFriction: number
  ): void {
    const body = p.body!;
    const dtSec = dtMs / 1000;

    // Decay timers & status effects (freeze + burn!)
    if (p.attackAnim > 0) p.attackAnim = Math.max(0, p.attackAnim - dtSec * 4.5);
    if (p.hurtTimer > 0) p.hurtTimer = Math.max(0, p.hurtTimer - dtSec);
    if (p.frozenTimer > 0) p.frozenTimer = Math.max(0, p.frozenTimer - dtSec);
    if (p.burnTimer > 0) {
      p.burnTimer = Math.max(0, p.burnTimer - dtSec);
      p.burnTickAccum += dtSec;
      if (p.burnTickAccum >= 0.45) {
        p.burnTickAccum = 0;
        p.hp = Math.max(0, p.hp - 4);
        p.hurtTimer = 0.08;
        this.pendingEvents.push({
          type: 'hit',
          x: body.position.x,
          y: body.position.y - 10,
          damage: 4,
          weapon: 'flamethrower',
          blocked: false,
          attackerId: p.lastDamagerId ?? '',
          targetId: p.id,
        });
      }
    }

    // Grounded & Wall-touch check
    const standingPlat = this.physics.getStandingPlatform(body);
    p.grounded = standingPlat !== null;
    const wallTouch = p.grounded ? 0 : this.physics.getWallTouch(body);
    let bouncedOnPad = false;
    if (p.grounded) {
      p.lastGroundedAt = now;
      p.jumpsLeft = 2;
      if (standingPlat?.def.type === 'bounce') {
        bouncedOnPad = true;
      }
      // Standing on a bridge gently wears it down
      if (standingPlat && standingPlat.def.type === 'bridge') {
        if (this.physics.damageBridge(standingPlat.def.id, dtSec * 4.5)) {
          this.pendingEvents.push({
            type: 'bridge_break',
            x: standingPlat.body.position.x,
            y: standingPlat.body.position.y,
            width: standingPlat.def.width,
          });
        }
      }
    }

    // If FROZEN in ice block: slide helplessly and cannot act!
    if (p.frozenTimer > 0) {
      p.blocking = false;
      p.crouching = false;
      p.chargeLevel = 0;
      const iceVx = body.velocity.x * (p.grounded ? 0.985 : 0.992);
      const iceVy = bouncedOnPad ? GAME_CONFIG.PLAYER_JUMP_VELOCITY * 1.42 : body.velocity.y;
      Matter.Body.setVelocity(body, { x: iceVx, y: iceVy });
      p.prevAttackHeld = input.attack;
      p.prevPickupHeld = input.pickup;
      p.prevThrowHeld = input.throwWeapon;
      p.prevJumpHeld = input.jump;
      return;
    }

    // Aim & facing
    p.aimAngle = input.aimAngle;
    p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;

    // Crouch & Block
    p.crouching = input.crouch;
    if (input.block && p.blockStamina > 0) {
      p.blocking = true;
      p.blockStamina = Math.max(0, p.blockStamina - GAME_CONFIG.BLOCK_DRAIN_PER_SEC * dtSec);
      if (p.blockStamina <= 0) {
        p.blocking = false;
      }
    } else {
      p.blocking = false;
      p.blockStamina = Math.min(
        GAME_CONFIG.BLOCK_MAX_STAMINA,
        p.blockStamina + GAME_CONFIG.BLOCK_REGEN_PER_SEC * dtSec
      );
    }

    // Horizontal movement (snappy turnaround + frozen ground ice physics!)
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const speedMult = p.crouching ? 0.55 : p.blocking ? 0.58 : 1.0;
    const targetVx = moveDir * GAME_CONFIG.PLAYER_SPEED * speedMult;

    const isOnIce = standingPlat?.def.type === 'ice' || (standingPlat?.frozenTimer ?? 0) > 0;
    const iceFactor = isOnIce ? Math.min(mapFriction, 0.16) : 1;
    const baseAccel = p.grounded
      ? GAME_CONFIG.PLAYER_GROUND_ACCEL * iceFactor
      : GAME_CONFIG.PLAYER_AIR_ACCEL;

    const currentVx = body.velocity.x;
    let nextVx = currentVx;
    if (moveDir !== 0) {
      // Extra snappy turnaround when reversing direction on solid ground
      const reversing = Math.sign(currentVx) !== 0 && Math.sign(currentVx) !== moveDir;
      const accelBoost = reversing && !isOnIce ? 1.45 : 1.0;
      if (Math.abs(currentVx) <= Math.abs(targetVx) || reversing) {
        nextVx = currentVx + (targetVx - currentVx) * Math.min(1, baseAccel * 0.42 * accelBoost);
      } else {
        nextVx = currentVx * 0.985;
      }
    } else {
      const drag = p.grounded ? (isOnIce ? 0.985 : 0.72) : 0.975;
      nextVx = currentVx * drag;
      if (Math.abs(nextVx) < 0.08) nextVx = 0;
    }

    const stepScale = dtMs / (1000 / 60);
    if (standingPlat && standingPlat.def.type === 'conveyor' && standingPlat.def.conveyorSpeed) {
      nextVx += standingPlat.def.conveyorSpeed * 0.28 * stepScale;
    }
    if (this.windX !== 0) {
      nextVx += this.windX * (p.grounded ? 0.65 : 1.0) * stepScale;
    }

    let nextVy = body.velocity.y;

    // Wall slide: slows falling when pressing against a platform side
    if (wallTouch !== 0 && nextVy > 3.2 && moveDir === wallTouch) {
      nextVy = 3.2;
    }

    // Variable jump height: releasing jump early gives crisp short-hops!
    if (!input.jump && p.prevJumpHeld && nextVy < -5.5) {
      nextVy *= 0.62;
    }

    // Fast fall when crouching in air
    if (p.crouching && !p.grounded && nextVy < 15) {
      nextVy += 0.55;
    }

    // Jump: Ground (coyote + buffer), Wall-Jump, or Double Jump!
    const jumpJustPressed = input.jump && !p.prevJumpHeld;
    if (jumpJustPressed) {
      p.jumpBufferedAt = now;
    }
    const canCoyoteJump = now - p.lastGroundedAt <= GAME_CONFIG.COYOTE_TIME_MS;
    const hasBufferedJump = now - p.jumpBufferedAt <= GAME_CONFIG.JUMP_BUFFER_MS;

    if (canCoyoteJump && hasBufferedJump) {
      nextVy = GAME_CONFIG.PLAYER_JUMP_VELOCITY;
      p.lastGroundedAt = 0;
      p.jumpBufferedAt = 0;
      p.grounded = false;
      p.jumpsLeft = 1;
      this.pendingEvents.push({
        type: 'jump',
        x: body.position.x,
        y: body.position.y + GAME_CONFIG.PLAYER_HEIGHT / 2,
        playerId: p.id,
      });
    } else if (jumpJustPressed && wallTouch !== 0) {
      // Wall Jump! Kick away from wall and upward
      nextVy = GAME_CONFIG.PLAYER_JUMP_VELOCITY * 0.95;
      nextVx = -wallTouch * GAME_CONFIG.PLAYER_SPEED * 1.15;
      p.jumpBufferedAt = 0;
      p.jumpsLeft = 1;
      this.pendingEvents.push({
        type: 'jump',
        x: body.position.x + wallTouch * 12,
        y: body.position.y,
        playerId: p.id,
      });
    } else if (jumpJustPressed && p.jumpsLeft > 0) {
      // Double Jump in mid-air!
      nextVy = GAME_CONFIG.PLAYER_JUMP_VELOCITY * 0.92;
      p.jumpsLeft -= 1;
      p.jumpBufferedAt = 0;
      this.pendingEvents.push({
        type: 'jump',
        x: body.position.x,
        y: body.position.y + GAME_CONFIG.PLAYER_HEIGHT / 2,
        playerId: p.id,
      });
    }

    if (bouncedOnPad) {
      nextVy = GAME_CONFIG.PLAYER_JUMP_VELOCITY * 1.42;
      p.lastGroundedAt = 0;
      p.grounded = false;
      p.jumpsLeft = 1;
      this.pendingEvents.push({
        type: 'jump',
        x: body.position.x,
        y: body.position.y + GAME_CONFIG.PLAYER_HEIGHT / 2,
        playerId: p.id,
      });
    }

    Matter.Body.setVelocity(body, { x: nextVx, y: nextVy });

    // Pickup weapon (E)
    if (input.pickup && !p.prevPickupHeld) {
      this.tryPickupWeapon(p);
    }

    // Throw weapon (Q)
    if (input.throwWeapon && !p.prevThrowHeld) {
      p.chargeLevel = 0;
      this.combat.throwWeapon(p, this.pendingEvents);
    }

    // Attack — Hammer supports HOLD to charge; empty finite-ammo weapons are thrown on press!
    const weaponDef = WEAPONS[p.weapon];
    if (p.weapon !== 'fists' && weaponDef.ammo !== -1 && p.ammo <= 0) {
      p.chargeLevel = 0;
      if (input.attack && !p.prevAttackHeld && !p.blocking) {
        this.combat.throwWeapon(p, this.pendingEvents);
      }
    } else if (p.weapon === 'hammer') {
      if (input.attack && !p.blocking && p.ammo > 0) {
        p.chargeLevel = Math.min(1, p.chargeLevel + dtSec * 0.85);
      } else if (!input.attack && p.prevAttackHeld && p.chargeLevel > 0) {
        const releasedCharge = p.chargeLevel;
        p.chargeLevel = 0;
        this.combat.tryAttack(p, this.players, this.physics, this.pendingEvents, now, releasedCharge);
      } else {
        p.chargeLevel = 0;
      }
    } else {
      p.chargeLevel = 0;
      const wantsAttack = weaponDef.automatic ? input.attack : input.attack && !p.prevAttackHeld;
      if (wantsAttack) {
        this.combat.tryAttack(p, this.players, this.physics, this.pendingEvents, now);
      }
    }

    p.prevAttackHeld = input.attack;
    p.prevPickupHeld = input.pickup;
    p.prevThrowHeld = input.throwWeapon;
    p.prevJumpHeld = input.jump;
  }

  private tryPickupWeapon(p: ServerPlayer): void {
    if (!p.body) return;
    let closest: WeaponPickup | null = null;
    let closestDist: number = GAME_CONFIG.WEAPON_PICKUP_RADIUS;

    for (const pickup of this.pickups.values()) {
      const d = Math.hypot(
        pickup.body.position.x - p.body.position.x,
        pickup.body.position.y - p.body.position.y
      );
      if (d <= closestDist) {
        closestDist = d;
        closest = pickup;
      }
    }

    if (!closest) return;

    // If player already holds a weapon with remaining ammo, drop it on the ground
    if (p.weapon !== 'fists' && p.ammo > 0) {
      this.spawnSpecificWeapon(p.weapon, p.ammo, p.body.position.x, p.body.position.y - 16);
    }

    p.weapon = closest.weapon;
    p.ammo = closest.ammo;

    this.pendingEvents.push({
      type: 'pickup',
      playerId: p.id,
      weapon: closest.weapon,
      x: closest.body.position.x,
      y: closest.body.position.y,
    });

    this.physics.removePickupBody(closest.id);
    this.pickups.delete(closest.id);
  }

  private spawnWeaponDrop(): void {
    const mapDef = MAPS[this.currentMap];
    const zones = mapDef.weaponDropZones;
    const zone = zones[Math.floor(Math.random() * zones.length)];
    const weapon = pickRandomWeapon();
    const def = WEAPONS[weapon];
    const jitterX = (Math.random() - 0.5) * 60;
    this.spawnSpecificWeapon(weapon, def.ammo, zone.x + jitterX, zone.y);
  }

  private spawnSpecificWeapon(weapon: WeaponId, ammo: number, x: number, y: number): void {
    const id = `w_${++pickupCounter}`;
    const body = this.physics.createPickupBody(id, x, y);
    Matter.Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.08);
    this.pickups.set(id, { id, weapon, ammo, body });
  }

  private eliminatePlayer(p: ServerPlayer, cause: string, now: number): void {
    if (!p.alive || !p.body) return;
    p.alive = false;
    p.hp = 0;

    const pos = p.body.position;
    const vel = p.body.velocity;

    // Spawn physics ragdoll
    this.physics.createRagdoll(`rag_${p.id}_${this.tick}`, p.color, pos.x, pos.y, vel.x, vel.y);
    this.physics.removePlayerBody(p.id);
    p.body = null;

    // Credit recent attacker (within 5 seconds)
    let killer: ServerPlayer | null = null;
    if (p.lastDamagerId && now - p.lastDamagedAt <= 5000) {
      killer = this.players.get(p.lastDamagerId) ?? null;
    }

    this.pendingEvents.push({
      type: 'kill',
      victimId: p.id,
      victimName: p.name,
      killerId: killer?.id ?? null,
      killerName: killer?.name ?? null,
      cause,
      x: pos.x,
      y: pos.y,
      color: p.color,
    });
  }

  private updateBotInput(bot: ServerPlayer, now: number): void {
    if (!bot.body) return;
    const pos = bot.body.position;
    const input: PlayerInput = { ...DEFAULT_INPUT };

    // Find nearest living enemy
    let nearestEnemy: ServerPlayer | null = null;
    let enemyDist = Infinity;
    for (const other of this.players.values()) {
      if (other.id === bot.id || !other.alive || !other.body) continue;
      const d = Math.hypot(other.body.position.x - pos.x, other.body.position.y - pos.y);
      if (d < enemyDist) {
        enemyDist = d;
        nearestEnemy = other;
      }
    }

    // Find nearest weapon if unarmed or out of ammo
    let targetX = GAME_CONFIG.WORLD_WIDTH / 2;
    let targetY = GAME_CONFIG.WORLD_HEIGHT / 2 - 80;
    const needsWeapon = bot.weapon === 'fists' || bot.ammo === 0;

    let nearestPickup: WeaponPickup | null = null;
    if (needsWeapon && this.pickups.size > 0) {
      let bestD = Infinity;
      for (const pk of this.pickups.values()) {
        const d = Math.hypot(pk.body.position.x - pos.x, pk.body.position.y - pos.y);
        if (d < bestD) {
          bestD = d;
          nearestPickup = pk;
        }
      }
    }

    if (nearestPickup && Math.hypot(nearestPickup.body.position.x - pos.x, nearestPickup.body.position.y - pos.y) < 380) {
      targetX = nearestPickup.body.position.x;
      targetY = nearestPickup.body.position.y;
      if (Math.hypot(targetX - pos.x, targetY - pos.y) < GAME_CONFIG.WEAPON_PICKUP_RADIUS - 6) {
        input.pickup = true;
      }
    } else if (nearestEnemy && nearestEnemy.body) {
      targetX = nearestEnemy.body.position.x;
      targetY = nearestEnemy.body.position.y;
    }

    // Avoid lava!
    if (this.lavaY !== null && pos.y > this.lavaY - 130) {
      input.jump = true;
      targetY = 180;
    }

    // Stay near arena center if close to edges
    if (pos.x < 160) {
      input.right = true;
      if (bot.grounded) input.jump = true;
    } else if (pos.x > GAME_CONFIG.WORLD_WIDTH - 160) {
      input.left = true;
      if (bot.grounded) input.jump = true;
    } else {
      const dx = targetX - pos.x;
      const desiredDist = WEAPONS[bot.weapon].category === 'ranged' ? 190 : 38;
      if (Math.abs(dx) > desiredDist) {
        if (dx > 0) input.right = true;
        else input.left = true;
      } else if (WEAPONS[bot.weapon].category === 'ranged' && Math.abs(dx) < 90) {
        if (dx > 0) input.left = true;
        else input.right = true;
      }

      if (targetY < pos.y - 55 && bot.grounded && Math.random() < 0.08) {
        input.jump = true;
      }
      // Random hop to cross gaps
      if (bot.grounded && Math.random() < 0.02) {
        input.jump = true;
      }
    }

    // Aim and shoot/attack at enemy
    if (nearestEnemy && nearestEnemy.body) {
      const aimX = nearestEnemy.body.position.x - pos.x;
      const aimY = nearestEnemy.body.position.y - pos.y;
      const jitter = (Math.sin(now * 0.005 + bot.id.length) * 0.08);
      input.aimAngle = Math.atan2(aimY, aimX) + jitter;

      if (bot.weapon !== 'fists' && bot.ammo === 0) {
        input.throwWeapon = true;
      } else {
        const wDef = WEAPONS[bot.weapon];
        const attackRange = wDef.category === 'melee' ? (wDef.meleeRange ?? 55) + 22 : 580;
        if (enemyDist <= attackRange) {
          input.attack = wDef.automatic ? true : Math.random() < 0.14;
        }
      }
    }

    this.inputs.set(bot.id, input);
  }

  public getRoomState(): RoomState {
    const players: LobbyPlayer[] = Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      ready: p.ready,
      isHost: p.id === this.hostId,
      isBot: p.isBot,
      score: p.score,
    }));

    return {
      code: this.code,
      hostId: this.hostId,
      phase: this.phase,
      players,
      currentMap: this.currentMap,
      roundNumber: this.roundNumber,
      pointsToWin: GAME_CONFIG.POINTS_TO_WIN,
    };
  }

  public getSnapshot(): GameSnapshot {
    const players: PlayerSnapshot[] = Array.from(this.players.values()).map((p) => {
      const weaponDef = WEAPONS[p.weapon];
      return {
        id: p.id,
        name: p.name,
        color: p.color,
        x: p.body ? Math.round(p.body.position.x * 10) / 10 : 0,
        y: p.body ? Math.round(p.body.position.y * 10) / 10 : 0,
        vx: p.body ? Math.round(p.body.velocity.x * 100) / 100 : 0,
        vy: p.body ? Math.round(p.body.velocity.y * 100) / 100 : 0,
        hp: p.hp,
        maxHp: GAME_CONFIG.MAX_HP,
        alive: p.alive,
        crouching: p.crouching,
        blocking: p.blocking,
        blockStamina: Math.round(p.blockStamina),
        grounded: p.grounded,
        facing: p.facing,
        aimAngle: Math.round(p.aimAngle * 100) / 100,
        weapon: p.weapon,
        ammo: p.ammo,
        maxAmmo: weaponDef.ammo,
        attackAnim: Math.round(p.attackAnim * 100) / 100,
        chargeLevel: Math.round(p.chargeLevel * 100) / 100,
        hurtTimer: Math.round(p.hurtTimer * 100) / 100,
        frozenTimer: Math.round(p.frozenTimer * 100) / 100,
        burnTimer: Math.round(p.burnTimer * 100) / 100,
        score: p.score,
        isBot: p.isBot,
        ackSeq: this.lastAckSeq.get(p.id) ?? 0,
      };
    });

    const pickups: WeaponPickupSnapshot[] = Array.from(this.pickups.values()).map((pk) => ({
      id: pk.id,
      weapon: pk.weapon,
      ammo: pk.ammo,
      x: Math.round(pk.body.position.x * 10) / 10,
      y: Math.round(pk.body.position.y * 10) / 10,
      vx: Math.round(pk.body.velocity.x * 100) / 100,
      vy: Math.round(pk.body.velocity.y * 100) / 100,
      angle: Math.round(pk.body.angle * 100) / 100,
    }));

    const events = this.pendingEvents;
    this.pendingEvents = [];

    return {
      tick: this.tick,
      timestamp: Date.now(),
      phase: this.phase,
      mapId: this.currentMap,
      roundNumber: this.roundNumber,
      countdownMs: this.phase === 'countdown' ? Math.max(0, Math.round(this.phaseTimerMs)) : 0,
      lavaY: this.lavaY !== null ? Math.round(this.lavaY * 10) / 10 : null,
      windX: this.windX !== 0 ? Math.round(this.windX * 1000) / 1000 : undefined,
      roundWinnerId: this.roundWinnerId,
      roundWinnerName: this.roundWinnerName,
      matchWinnerId: this.matchWinnerId,
      matchWinnerName: this.matchWinnerName,
      players,
      projectiles: this.combat.getProjectileSnapshots(),
      pickups,
      platforms: this.physics.getPlatformSnapshots(),
      ragdolls: this.physics.getRagdollSnapshots(),
      events,
    };
  }

  private broadcastRoomState(): void {
    this.onBroadcastState(this.getRoomState());
  }

  private broadcastSnapshot(): void {
    this.onBroadcastSnapshot(this.getSnapshot());
  }
}
