import { GAME_CONFIG } from '../shared/config.js';
import { MAPS } from '../shared/maps.js';
import type {
  GameSnapshot,
  MapId,
  PlatformSnapshot,
  PlayerInput,
  PlayerSnapshot,
} from '../shared/types.js';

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

export const FIXED_DT_MS = 1000 / GAME_CONFIG.SIMULATION_HZ;
const BASE_GRAVITY_PER_TICK = GAME_CONFIG.GRAVITY * 0.001 * FIXED_DT_MS * FIXED_DT_MS;
const AIR_FRICTION = 1 - 0.012;

export class LocalPredictor {
  private state: PredState | null = null;
  private lastTickSeen = -1;
  private lastRoundSeen = -1;
  private lastServerHp: number = GAME_CONFIG.MAX_HP;
  public localAttackAnim = 0;
  public lastLocalAttackAt = 0;

  public reset(): void {
    this.state = null;
    this.lastTickSeen = -1;
    this.lastServerHp = GAME_CONFIG.MAX_HP;
    this.localAttackAnim = 0;
  }

  /**
   * Smooth elastic reconciliation (no brittle input-queue replay):
   * - Keeps 0ms local movement & jump feel.
   * - Gently blends toward server position projected by half-RTT.
   * - Immediately adopts server knockback velocity when taking damage/explosions.
   */
  public reconcile(snapshot: GameSnapshot, localPlayerId: string, pingMs: number): void {
    if (snapshot.tick === this.lastTickSeen) return;
    this.lastTickSeen = snapshot.tick;

    const serverPlayer = snapshot.players.find((p) => p.id === localPlayerId);
    if (!serverPlayer || !serverPlayer.alive || snapshot.phase !== 'playing') {
      this.state = null;
      this.lastRoundSeen = snapshot.roundNumber;
      this.lastServerHp = GAME_CONFIG.MAX_HP;
      return;
    }

    // Hard init on first frame or new round
    if (!this.state || snapshot.roundNumber !== this.lastRoundSeen) {
      this.lastRoundSeen = snapshot.roundNumber;
      this.lastServerHp = serverPlayer.hp;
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
      return;
    }

    // Project server position forward by ~half RTT (clamped so spikes don't overshoot)
    const halfRttTicks = Math.min(8, Math.max(0, pingMs / 2 / FIXED_DT_MS));
    const projectedX = serverPlayer.x + serverPlayer.vx * halfRttTicks * 0.65;
    const projectedY = serverPlayer.y + serverPlayer.vy * halfRttTicks * 0.45;

    const errX = projectedX - this.state.x;
    const errY = projectedY - this.state.y;
    const dist = Math.hypot(errX, errY);

    // If player just took damage or got hit by knockback/recoil/blackhole, adopt server velocity
    const tookHit = serverPlayer.hp < this.lastServerHp || serverPlayer.hurtTimer > 0.05;
    this.lastServerHp = serverPlayer.hp;

    if (tookHit) {
      this.state.vx = this.state.vx * 0.35 + serverPlayer.vx * 0.65;
      this.state.vy = this.state.vy * 0.35 + serverPlayer.vy * 0.65;
    }

    // Gentle elastic pull: deadzone < 14px, smooth pull 14..280px, snap only if totally desynced (>280px)
    if (dist > 280) {
      this.state.x = serverPlayer.x;
      this.state.y = serverPlayer.y;
      this.state.vx = serverPlayer.vx;
      this.state.vy = serverPlayer.vy;
    } else if (dist > 14) {
      const pull = tookHit ? 0.28 : Math.min(0.22, 0.06 + (dist / 280) * 0.16);
      this.state.x += errX * pull;
      this.state.y += errY * pull;
    }
  }

  public stepFixed(
    input: PlayerInput,
    platforms: PlatformSnapshot[],
    mapId: MapId
  ): { jumped: boolean; bounced: boolean } {
    if (!this.state) return { jumped: false, bounced: false };

    this.state.aimAngle = input.aimAngle;
    this.state.facing = Math.cos(input.aimAngle) >= 0 ? 1 : -1;
    this.state.crouching = input.crouch;

    const mapDef = MAPS[mapId];
    return this.simulateStep(
      this.state,
      input,
      platforms,
      mapDef.friction,
      mapDef.gravityScale ?? 1.0,
      performance.now()
    );
  }

  public decayVisuals(dtMs: number): void {
    const dtSec = dtMs / 1000;
    if (this.localAttackAnim > 0) {
      this.localAttackAnim = Math.max(0, this.localAttackAnim - dtSec * 4.5);
    }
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
        x: this.state!.x,
        y: this.state!.y,
        vx: this.state!.vx,
        vy: this.state!.vy,
        grounded: this.state!.grounded,
        crouching: liveInput.crouch,
        blocking: liveInput.block && p.blockStamina > 2,
        aimAngle: liveInput.aimAngle,
        facing: Math.cos(liveInput.aimAngle) >= 0 ? 1 : -1,
        attackAnim: Math.max(p.attackAnim, this.localAttackAnim),
      };
    });

    return { ...snapshot, players };
  }

  public getPredictedPosition(): { x: number; y: number } | null {
    if (!this.state) return null;
    return { x: this.state.x, y: this.state.y };
  }

  private simulateStep(
    s: PredState,
    input: PlayerInput,
    platforms: PlatformSnapshot[],
    mapFriction: number,
    gravityScale: number,
    now: number
  ): { jumped: boolean; bounced: boolean } {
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
      s.vy += 0.45 * gravityScale;
    }

    let jumped = false;
    let bounced = false;
    const canCoyoteJump = now - s.lastGroundedAt <= GAME_CONFIG.COYOTE_TIME_MS;
    if (input.jump && !s.prevJumpHeld && canCoyoteJump) {
      s.vy = GAME_CONFIG.PLAYER_JUMP_VELOCITY;
      s.grounded = false;
      s.lastGroundedAt = 0;
      jumped = true;
    }
    s.prevJumpHeld = input.jump;

    s.vy += BASE_GRAVITY_PER_TICK * gravityScale;
    s.vx *= AIR_FRICTION;
    s.vy *= AIR_FRICTION;

    const prevBottom = s.y + GAME_CONFIG.PLAYER_HEIGHT / 2;
    s.x += s.vx;
    s.y += s.vy;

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
        if (s.vy >= 0 && prevBottom <= pMinY + 14) {
          s.y = pMinY - hh;
          if (plat.type === 'bounce') {
            s.vy = GAME_CONFIG.PLAYER_JUMP_VELOCITY * 1.42;
            s.grounded = false;
            bounced = true;
          } else {
            s.vy = 0;
            s.grounded = true;
            s.lastGroundedAt = now;
          }
        } else if (s.vy < 0 && s.y - hh < pMaxY && prevBottom > pMaxY) {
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

    return { jumped, bounced };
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
