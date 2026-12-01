import { GAME_CONFIG } from '../shared/config.js';
import { MAPS } from '../shared/maps.js';
import type {
  GameSnapshot,
  MapId,
  PlatformSnapshot,
  PlayerInput,
  PlayerSnapshot,
} from '../shared/types.js';

interface PendingInput {
  input: PlayerInput;
  dtMs: number;
}

interface PredState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  lastGroundedAt: number;
  crouching: boolean;
  blocking: boolean;
  facing: 1 | -1;
  aimAngle: number;
  prevJumpHeld: boolean;
}

const FIXED_DT_MS = 1000 / GAME_CONFIG.SIMULATION_HZ;
const GRAVITY_PER_TICK = GAME_CONFIG.GRAVITY * 0.001 * FIXED_DT_MS * FIXED_DT_MS; // ~0.4306
const AIR_FRICTION = 1 - 0.012;

export class LocalPredictor {
  private state: PredState | null = null;
  private renderOffsetX = 0;
  private renderOffsetY = 0;
  private pending: PendingInput[] = [];
  private lastTickSeen = -1;
  private lastRoundSeen = -1;
  private simAccumMs = 0;

  public reset(): void {
    this.state = null;
    this.renderOffsetX = 0;
    this.renderOffsetY = 0;
    this.pending = [];
    this.lastTickSeen = -1;
    this.simAccumMs = 0;
  }

  public reconcile(snapshot: GameSnapshot, localPlayerId: string): void {
    if (snapshot.tick === this.lastTickSeen) return;
    this.lastTickSeen = snapshot.tick;

    const serverPlayer = snapshot.players.find((p) => p.id === localPlayerId);
    if (!serverPlayer || !serverPlayer.alive || snapshot.phase !== 'playing') {
      this.state = null;
      this.pending = [];
      this.renderOffsetX = 0;
      this.renderOffsetY = 0;
      this.lastRoundSeen = snapshot.roundNumber;
      return;
    }

    // Hard reset on new round or first frame
    if (!this.state || snapshot.roundNumber !== this.lastRoundSeen) {
      this.lastRoundSeen = snapshot.roundNumber;
      this.state = {
        x: serverPlayer.x,
        y: serverPlayer.y,
        vx: serverPlayer.vx,
        vy: serverPlayer.vy,
        grounded: serverPlayer.grounded,
        lastGroundedAt: serverPlayer.grounded ? performance.now() : 0,
        crouching: serverPlayer.crouching,
        blocking: serverPlayer.blocking,
        facing: serverPlayer.facing,
        aimAngle: serverPlayer.aimAngle,
        prevJumpHeld: false,
      };
      this.pending = [];
      this.renderOffsetX = 0;
      this.renderOffsetY = 0;
      return;
    }

    const prevVisualX = this.state.x + this.renderOffsetX;
    const prevVisualY = this.state.y + this.renderOffsetY;

    const ackSeq = serverPlayer.ackSeq ?? 0;
    // Drop inputs already processed by the server
    this.pending = this.pending.filter((item) => item.input.seq > ackSeq);

    // Start from authoritative server state
    const replayed: PredState = {
      x: serverPlayer.x,
      y: serverPlayer.y,
      vx: serverPlayer.vx,
      vy: serverPlayer.vy,
      grounded: serverPlayer.grounded,
      lastGroundedAt: serverPlayer.grounded ? performance.now() : this.state.lastGroundedAt,
      crouching: serverPlayer.crouching,
      blocking: serverPlayer.blocking,
      facing: this.state.facing,
      aimAngle: this.state.aimAngle,
      prevJumpHeld: this.state.prevJumpHeld,
    };

    const mapFriction = MAPS[snapshot.mapId].friction;
    // Replay unacknowledged inputs
    for (const item of this.pending) {
      this.simulateStep(replayed, item.input, snapshot.platforms, mapFriction, performance.now());
    }

    // Compute smooth visual offset so corrections never teleport harshly (unless huge desync)
    const errX = prevVisualX - replayed.x;
    const errY = prevVisualY - replayed.y;
    const dist = Math.hypot(errX, errY);

    if (dist > 110) {
      this.renderOffsetX = 0;
      this.renderOffsetY = 0;
    } else {
      this.renderOffsetX = errX;
      this.renderOffsetY = errY;
    }

    this.state = replayed;
  }

  public recordAndPredict(
    input: PlayerInput,
    platforms: PlatformSnapshot[],
    mapId: MapId,
    dtMs: number
  ): void {
    if (!this.state) return;

    this.state.aimAngle = input.aimAngle;
    this.state.facing = Math.cos(input.aimAngle) >= 0 ? 1 : -1;
    this.state.crouching = input.crouch;

    this.simAccumMs += Math.min(50, dtMs);
    const mapFriction = MAPS[mapId].friction;
    const now = performance.now();

    while (this.simAccumMs >= FIXED_DT_MS) {
      this.simAccumMs -= FIXED_DT_MS;
      this.simulateStep(this.state, input, platforms, mapFriction, now);
      this.pending.push({ input: { ...input }, dtMs: FIXED_DT_MS });
      if (this.pending.length > 45) {
        this.pending.shift();
      }
    }

    // Smoothly decay reconciliation offset every frame
    const decay = Math.pow(0.72, dtMs / 16.67);
    this.renderOffsetX *= decay;
    this.renderOffsetY *= decay;
    if (Math.abs(this.renderOffsetX) < 0.2) this.renderOffsetX = 0;
    if (Math.abs(this.renderOffsetY) < 0.2) this.renderOffsetY = 0;
  }

  public applyToSnapshot(
    snapshot: GameSnapshot,
    localPlayerId: string,
    liveInput: PlayerInput
  ): GameSnapshot {
    if (!this.state || snapshot.phase !== 'playing') return snapshot;

    const players: PlayerSnapshot[] = snapshot.players.map((p) => {
      if (p.id !== localPlayerId || !p.alive) return p;
      return {
        ...p,
        x: this.state!.x + this.renderOffsetX,
        y: this.state!.y + this.renderOffsetY,
        vx: this.state!.vx,
        vy: this.state!.vy,
        grounded: this.state!.grounded,
        crouching: liveInput.crouch,
        blocking: liveInput.block && p.blockStamina > 2,
        aimAngle: liveInput.aimAngle,
        facing: Math.cos(liveInput.aimAngle) >= 0 ? 1 : -1,
      };
    });

    return { ...snapshot, players };
  }

  public getPredictedPosition(): { x: number; y: number } | null {
    if (!this.state) return null;
    return {
      x: this.state.x + this.renderOffsetX,
      y: this.state.y + this.renderOffsetY,
    };
  }

  private simulateStep(
    s: PredState,
    input: PlayerInput,
    platforms: PlatformSnapshot[],
    mapFriction: number,
    now: number
  ): void {
    const standingPlat = this.findStandingPlatform(s.x, s.y, s.vy, platforms);
    s.grounded = standingPlat !== null;
    if (s.grounded) {
      s.lastGroundedAt = now;
    }

    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const speedMult = input.crouch ? 0.52 : input.block ? 0.55 : 1.0;
    const targetVx = moveDir * GAME_CONFIG.PLAYER_SPEED * speedMult;

    const isOnIce = standingPlat?.type === 'ice';
    const baseAccel = s.grounded
      ? GAME_CONFIG.PLAYER_GROUND_ACCEL * (isOnIce ? mapFriction : 1)
      : GAME_CONFIG.PLAYER_AIR_ACCEL;

    if (moveDir !== 0) {
      if (Math.abs(s.vx) <= Math.abs(targetVx) || Math.sign(s.vx) !== moveDir) {
        s.vx = s.vx + (targetVx - s.vx) * Math.min(1, baseAccel * 0.35);
      } else {
        s.vx *= 0.985;
      }
    } else {
      const drag = s.grounded ? (isOnIce ? 0.982 : 0.78) : 0.98;
      s.vx *= drag;
      if (Math.abs(s.vx) < 0.08) s.vx = 0;
    }

    if (input.crouch && !s.grounded && s.vy < 14) {
      s.vy += 0.45;
    }

    const canCoyoteJump = now - s.lastGroundedAt <= GAME_CONFIG.COYOTE_TIME_MS;
    if (input.jump && !s.prevJumpHeld && canCoyoteJump) {
      s.vy = GAME_CONFIG.PLAYER_JUMP_VELOCITY;
      s.grounded = false;
      s.lastGroundedAt = 0;
    }
    s.prevJumpHeld = input.jump;

    // Integrate gravity & air friction (matching Matter.js 60 Hz)
    s.vy += GRAVITY_PER_TICK;
    s.vx *= AIR_FRICTION;
    s.vy *= AIR_FRICTION;

    const prevBottom = s.y + GAME_CONFIG.PLAYER_HEIGHT / 2;
    s.x += s.vx;
    s.y += s.vy;

    // Resolve platform collisions (AABB)
    const hw = GAME_CONFIG.PLAYER_WIDTH / 2;
    const hh = GAME_CONFIG.PLAYER_HEIGHT / 2;

    for (const plat of platforms) {
      if (plat.collapsed) continue;
      const pMinX = plat.x - plat.width / 2;
      const pMaxX = plat.x + plat.width / 2;
      const pMinY = plat.y - plat.height / 2;
      const pMaxY = plat.y + plat.height / 2;

      const overlapX = s.x + hw > pMinX && s.x - hw < pMaxX;
      const overlapY = s.y + hh > pMinY && s.y - hh < pMaxY;

      if (overlapX && overlapY) {
        // Landing on top
        if (s.vy >= 0 && prevBottom <= pMinY + 14) {
          s.y = pMinY - hh;
          s.vy = 0;
          s.grounded = true;
          s.lastGroundedAt = now;
        } else if (s.vy < 0 && s.y - hh < pMaxY && prevBottom > pMaxY) {
          // Hitting head on underside
          s.y = pMaxY + hh;
          s.vy = 0;
        } else if (s.vx > 0) {
          s.x = pMinX - hw;
          s.vx = 0;
        } else if (s.vx < 0) {
          s.x = pMaxX + hw;
          s.vx = 0;
        }
      }
    }
  }

  private findStandingPlatform(
    x: number,
    y: number,
    vy: number,
    platforms: PlatformSnapshot[]
  ): PlatformSnapshot | null {
    const hw = GAME_CONFIG.PLAYER_WIDTH / 2 - 3;
    const bottom = y + GAME_CONFIG.PLAYER_HEIGHT / 2;
    for (const plat of platforms) {
      if (plat.collapsed) continue;
      const pMinX = plat.x - plat.width / 2;
      const pMaxX = plat.x + plat.width / 2;
      const pMinY = plat.y - plat.height / 2;
      if (x + hw >= pMinX && x - hw <= pMaxX && vy >= -1.5 && bottom >= pMinY - 2 && bottom <= pMinY + 14) {
        return plat;
      }
    }
    return null;
  }
}
