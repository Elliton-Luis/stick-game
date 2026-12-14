import { GAME_CONFIG } from '../shared/config.js';
import { MAPS } from '../shared/maps.js';
import { WEAPONS } from '../shared/weapons.js';
import type {
  GameEvent,
  GameSnapshot,
  PlatformSnapshot,
  PlayerSnapshot,
  ProjectileSnapshot,
  RagdollSnapshot,
  WeaponId,
  WeaponPickupSnapshot,
} from '../shared/types.js';
import type { SoundEngine } from './audio.js';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
}

interface SlashEffect {
  x: number;
  y: number;
  angle: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface KillFeedItem {
  text: string;
  color: string;
  expiresAt: number;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sound: SoundEngine;

  private particles: Particle[] = [];
  private slashes: SlashEffect[] = [];
  private floatingTexts: FloatingText[] = [];
  public killFeed: KillFeedItem[] = [];

  private shakeIntensity = 0;
  private animTime = 0;
  private runCycles: Map<string, number> = new Map();

  // Viewport transform for mapping mouse screen coords -> world coords
  public scale = 1;
  public offsetX = 0;
  public offsetY = 0;

  constructor(canvas: HTMLCanvasElement, sound: SoundEngine) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D canvas context');
    this.ctx = ctx;
    this.sound = sound;
    this.resize();
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    const scaleX = width / GAME_CONFIG.WORLD_WIDTH;
    const scaleY = height / GAME_CONFIG.WORLD_HEIGHT;
    this.scale = Math.min(scaleX, scaleY);
    this.offsetX = (width - GAME_CONFIG.WORLD_WIDTH * this.scale) / 2;
    this.offsetY = (height - GAME_CONFIG.WORLD_HEIGHT * this.scale) / 2;
  }

  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.offsetX) / this.scale,
      y: (sy - this.offsetY) / this.scale,
    };
  }

  public triggerLocalAttack(x: number, y: number, angle: number, weapon: WeaponId): void {
    const def = WEAPONS[weapon];
    if (def.category === 'melee') {
      this.sound.playMelee(weapon);
      this.slashes.push({
        x,
        y,
        angle,
        radius: weapon === 'katana' ? 56 : weapon === 'hammer' ? 54 : 32,
        color: weapon === 'katana' ? '#00d2d3' : weapon === 'hammer' ? '#ffa502' : '#ffffff',
        life: 0.16,
        maxLife: 0.16,
      });
      if (weapon === 'hammer') this.addShake(6);
    } else {
      this.sound.playShoot(weapon);
      this.spawnMuzzleFlash(x, y, angle, weapon);
      if (weapon === 'shotgun' || weapon === 'sniper' || weapon === 'rocket') {
        this.addShake(weapon === 'rocket' ? 8 : 5);
      }
    }
  }

  public triggerLocalJump(x: number, y: number): void {
    this.sound.playJump();
    this.spawnBurst(x, y, 5, '#dfe6e9', 2.6);
  }

  public processEvents(events: GameEvent[], localPlayerId: string | null = null): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'shoot':
          if (ev.playerId === localPlayerId) break;
          this.sound.playShoot(ev.weapon);
          this.spawnMuzzleFlash(ev.x, ev.y, ev.angle, ev.weapon);
          if (ev.weapon === 'shotgun' || ev.weapon === 'sniper' || ev.weapon === 'rocket') {
            this.addShake(ev.weapon === 'rocket' ? 8 : 5);
          }
          break;

        case 'melee':
          if (ev.playerId === localPlayerId) break;
          this.sound.playMelee(ev.weapon);
          this.slashes.push({
            x: ev.x,
            y: ev.y,
            angle: ev.angle,
            radius: ev.weapon === 'katana' ? 56 : ev.weapon === 'hammer' ? 54 : 32,
            color: ev.weapon === 'katana' ? '#00d2d3' : ev.weapon === 'hammer' ? '#ffa502' : '#ffffff',
            life: 0.16,
            maxLife: 0.16,
          });
          if (ev.weapon === 'hammer') this.addShake(6);
          break;

        case 'hit':
          this.sound.playHit(ev.blocked);
          this.spawnBurst(
            ev.x,
            ev.y,
            ev.blocked ? 7 : 12,
            ev.blocked ? '#74b9ff' : '#ff4757',
            ev.blocked ? 4 : 6.5
          );
          this.floatingTexts.push({
            x: ev.x + (Math.random() - 0.5) * 16,
            y: ev.y - 18,
            vy: -42,
            text: ev.blocked ? `🛡 -${ev.damage}` : `-${ev.damage}`,
            color: ev.blocked ? '#74b9ff' : '#ffd32a',
            life: 0.75,
            maxLife: 0.75,
          });
          this.addShake(ev.blocked ? 2 : Math.min(10, ev.damage * 0.22));
          break;

        case 'explosion':
          this.sound.playExplosion();
          this.addShake(16);
          this.spawnBurst(ev.x, ev.y, 26, '#ff6b35', 11);
          this.spawnBurst(ev.x, ev.y, 18, '#ffd32a', 7.5);
          this.spawnBurst(ev.x, ev.y, 12, '#2f3542', 5);
          this.slashes.push({
            x: ev.x,
            y: ev.y,
            angle: 0,
            radius: ev.radius,
            color: '#ff9f43',
            life: 0.25,
            maxLife: 0.25,
          });
          break;

        case 'kill': {
          this.sound.playKill();
          this.addShake(9);
          this.spawnBurst(ev.x, ev.y, 24, ev.color, 9);
          const msg = ev.killerName
            ? `${ev.killerName} eliminou ${ev.victimName}`
            : `${ev.victimName} ${ev.cause}`;
          this.killFeed.push({ text: msg, color: ev.color, expiresAt: Date.now() + 4500 });
          if (this.killFeed.length > 4) this.killFeed.shift();
          break;
        }

        case 'pickup':
          this.sound.playPickup();
          this.spawnBurst(ev.x, ev.y, 8, '#2ed573', 4);
          break;

        case 'throw':
          this.sound.playThrow();
          break;

        case 'bridge_break':
          this.sound.playBridgeBreak();
          this.addShake(7);
          this.spawnBurst(ev.x, ev.y, 16, '#c49a6c', 6);
          break;

        case 'jump':
          if (ev.playerId === localPlayerId) break;
          this.sound.playJump();
          this.spawnBurst(ev.x, ev.y, 5, '#dfe6e9', 2.6);
          break;
      }
    }
  }

  private addShake(amount: number): void {
    this.shakeIntensity = Math.min(20, Math.max(this.shakeIntensity, amount));
  }

  private spawnMuzzleFlash(x: number, y: number, angle: number, weapon: WeaponId): void {
    const count = weapon === 'shotgun' ? 10 : 5;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * 0.6;
      const spd = 3 + Math.random() * 6;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 3 + Math.random() * 3,
        color: i % 2 === 0 ? '#ffd32a' : '#ff7f50',
        alpha: 1,
        life: 0.14 + Math.random() * 0.1,
        maxLife: 0.24,
        gravity: 0.05,
      });
    }
  }

  private spawnBurst(x: number, y: number, count: number, color: string, speed: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.85) * speed;
      const maxLife = 0.25 + Math.random() * 0.35;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 1.5,
        size: 2.5 + Math.random() * 4.5,
        color,
        alpha: 1,
        life: maxLife,
        maxLife,
        gravity: 0.22,
      });
    }
  }

  public render(snapshot: GameSnapshot | null, localPlayerId: string | null, dtSec: number): void {
    this.animTime += dtSec;
    this.updateEffects(dtSec);

    const ctx = this.ctx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const screenW = this.canvas.width / dpr;
    const screenH = this.canvas.height / dpr;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear letterbox background
    ctx.fillStyle = '#0d111d';
    ctx.fillRect(0, 0, screenW, screenH);

    if (!snapshot) {
      ctx.restore();
      return;
    }

    const mapDef = MAPS[snapshot.mapId];

    // Apply viewport transform + screen shake
    const shakeX = this.shakeIntensity > 0.2 ? (Math.random() - 0.5) * this.shakeIntensity * 2 : 0;
    const shakeY = this.shakeIntensity > 0.2 ? (Math.random() - 0.5) * this.shakeIntensity * 2 : 0;

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);

    // Clip to arena viewport
    ctx.beginPath();
    ctx.rect(0, 0, GAME_CONFIG.WORLD_WIDTH, GAME_CONFIG.WORLD_HEIGHT);
    ctx.clip();

    // 1. Background gradient + subtle grid
    const grad = ctx.createLinearGradient(0, 0, 0, GAME_CONFIG.WORLD_HEIGHT);
    grad.addColorStop(0, mapDef.theme.bgTop);
    grad.addColorStop(1, mapDef.theme.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, GAME_CONFIG.WORLD_WIDTH, GAME_CONFIG.WORLD_HEIGHT);

    this.drawBackgroundDetails(ctx, snapshot.mapId);

    // 2. Platforms (and motion rails for moving elevators)
    for (const plat of snapshot.platforms) {
      if (plat.moveAxis && plat.moveRange && plat.originX !== undefined && plat.originY !== undefined) {
        ctx.save();
        ctx.strokeStyle = 'rgba(246, 173, 85, 0.25)';
        ctx.lineWidth = 4;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        if (plat.moveAxis === 'x') {
          ctx.moveTo(plat.originX - plat.moveRange, plat.originY);
          ctx.lineTo(plat.originX + plat.moveRange, plat.originY);
        } else {
          ctx.moveTo(plat.originX, plat.originY - plat.moveRange);
          ctx.lineTo(plat.originX, plat.originY + plat.moveRange);
        }
        ctx.stroke();
        ctx.restore();
      }
      this.drawPlatform(ctx, plat, mapDef.theme.platformFill, mapDef.theme.platformStroke);
    }

    // 3. Weapon pickups on ground
    for (const pk of snapshot.pickups) {
      this.drawPickup(ctx, pk);
    }

    // 4. Ragdolls
    for (const rag of snapshot.ragdolls) {
      this.drawRagdoll(ctx, rag);
    }

    // 5. Living players (stickmans!)
    for (const p of snapshot.players) {
      if (!p.alive) continue;
      this.drawStickman(ctx, p, p.id === localPlayerId, dtSec);
    }

    // 6. Projectiles
    for (const proj of snapshot.projectiles) {
      this.drawProjectile(ctx, proj);
    }

    // 7. Slashes & Particles
    this.drawSlashes(ctx);
    this.drawParticles(ctx);

    // 8. Rising lava (Volcano map) & Wind streaks (Wind map)
    if (snapshot.lavaY !== null) {
      this.drawLava(ctx, snapshot.lavaY);
    }
    if (snapshot.windX) {
      this.drawWind(ctx, snapshot.windX);
    }

    // 9. Floating damage numbers
    this.drawFloatingTexts(ctx);

    // 10. Subtle arena border
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, GAME_CONFIG.WORLD_WIDTH - 2, GAME_CONFIG.WORLD_HEIGHT - 2);

    ctx.restore();
  }

  private updateEffects(dtSec: number): void {
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dtSec * 38);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dtSec;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity;
      p.x += p.vx;
      p.y += p.vy;
      p.alpha = p.life / p.maxLife;
    }

    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const s = this.slashes[i];
      s.life -= dtSec;
      if (s.life <= 0) this.slashes.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dtSec;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      ft.y += ft.vy * dtSec;
    }

    const now = Date.now();
    this.killFeed = this.killFeed.filter((item) => item.expiresAt > now);
  }

  private drawBackgroundDetails(ctx: CanvasRenderingContext2D, mapId: string): void {
    ctx.strokeStyle = 'rgba(255,255,255,0.032)';
    ctx.lineWidth = 1;
    const grid = 64;
    ctx.beginPath();
    for (let x = grid; x < GAME_CONFIG.WORLD_WIDTH; x += grid) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, GAME_CONFIG.WORLD_HEIGHT);
    }
    for (let y = grid; y < GAME_CONFIG.WORLD_HEIGHT; y += grid) {
      ctx.moveTo(0, y);
      ctx.lineTo(GAME_CONFIG.WORLD_WIDTH, y);
    }
    ctx.stroke();

    if (mapId === 'volcano') {
      ctx.fillStyle = 'rgba(255, 71, 87, 0.08)';
      ctx.beginPath();
      ctx.moveTo(120, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(440, 220);
      ctx.lineTo(760, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fill();
      // Rising embers
      ctx.fillStyle = 'rgba(255, 165, 2, 0.45)';
      for (let i = 0; i < 18; i++) {
        const ex = (i * 97 + this.animTime * 18) % GAME_CONFIG.WORLD_WIDTH;
        const ey = GAME_CONFIG.WORLD_HEIGHT - ((i * 53 + this.animTime * 48) % GAME_CONFIG.WORLD_HEIGHT);
        ctx.beginPath();
        ctx.arc(ex, ey, 2 + (i % 2), 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (mapId === 'ice') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.beginPath();
      ctx.moveTo(0, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(260, 300);
      ctx.lineTo(520, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(900, 270);
      ctx.lineTo(GAME_CONFIG.WORLD_WIDTH, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fill();
      // Gently falling snow
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      for (let i = 0; i < 24; i++) {
        const sx = (i * 73 + Math.sin(this.animTime + i) * 20 + GAME_CONFIG.WORLD_WIDTH) % GAME_CONFIG.WORLD_WIDTH;
        const sy = (i * 41 + this.animTime * 34) % GAME_CONFIG.WORLD_HEIGHT;
        ctx.beginPath();
        ctx.arc(sx, sy, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (mapId === 'space') {
      // Twinkling stars + distant planet
      for (let i = 0; i < 45; i++) {
        const sx = (i * 137) % GAME_CONFIG.WORLD_WIDTH;
        const sy = (i * 89) % GAME_CONFIG.WORLD_HEIGHT;
        const alpha = 0.25 + 0.55 * Math.abs(Math.sin(this.animTime * 1.8 + i));
        ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(2)})`;
        ctx.fillRect(sx, sy, i % 3 === 0 ? 3 : 2, i % 3 === 0 ? 3 : 2);
      }
      const pGrad = ctx.createRadialGradient(980, 170, 15, 980, 170, 88);
      pGrad.addColorStop(0, 'rgba(162, 155, 254, 0.35)');
      pGrad.addColorStop(1, 'rgba(108, 92, 231, 0)');
      ctx.fillStyle = pGrad;
      ctx.beginPath();
      ctx.arc(980, 170, 88, 0, Math.PI * 2);
      ctx.fill();
    } else if (mapId === 'towers') {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(110, 260, 280, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fillRect(890, 260, 280, GAME_CONFIG.WORLD_HEIGHT);
    } else if (mapId === 'trampoline') {
      // Circus spotlights
      ctx.fillStyle = 'rgba(254, 202, 87, 0.05)';
      ctx.beginPath();
      ctx.moveTo(260, 0);
      ctx.lineTo(120, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(420, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(1020, 0);
      ctx.lineTo(860, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(1160, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fill();
    }
  }

  private drawPlatform(
    ctx: CanvasRenderingContext2D,
    plat: PlatformSnapshot,
    defaultFill: string,
    defaultStroke: string
  ): void {
    ctx.save();
    ctx.translate(plat.x, plat.y);
    ctx.rotate(plat.angle);

    const hw = plat.width / 2;
    const hh = plat.height / 2;

    if (plat.type === 'ice') {
      const grad = ctx.createLinearGradient(0, -hh, 0, hh);
      grad.addColorStop(0, '#c7ecee');
      grad.addColorStop(0.35, '#74b9ff');
      grad.addColorStop(1, '#0984e3');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#ffffff';
    } else if (plat.type === 'bounce') {
      const grad = ctx.createLinearGradient(0, -hh, 0, hh);
      grad.addColorStop(0, '#ff9ff3');
      grad.addColorStop(0.5, '#f368e0');
      grad.addColorStop(1, '#5f27cd');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#feca57';
    } else if (plat.type === 'conveyor') {
      ctx.fillStyle = '#2d223b';
      ctx.strokeStyle = '#ff9f43';
    } else if (plat.type === 'bridge') {
      ctx.fillStyle = plat.collapsed ? '#4a3026' : '#7b4f34';
      ctx.strokeStyle = '#d4a373';
    } else {
      ctx.fillStyle = defaultFill;
      ctx.strokeStyle = defaultStroke;
    }

    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, plat.width, plat.height, 5);
    ctx.fill();
    ctx.stroke();

    // Top highlight strip
    ctx.fillStyle = plat.type === 'ice' ? 'rgba(255,255,255,0.5)' : plat.type === 'bounce' ? '#feca57' : 'rgba(255,255,255,0.14)';
    ctx.fillRect(-hw + 3, -hh + 2, plat.width - 6, plat.type === 'bounce' ? 5 : 4);

    // Bounce chevron arrows
    if (plat.type === 'bounce') {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      for (let cx = -hw + 36; cx <= hw - 36; cx += 48) {
        ctx.beginPath();
        ctx.moveTo(cx - 7, 4);
        ctx.lineTo(cx, -3);
        ctx.lineTo(cx + 7, 4);
        ctx.stroke();
      }
    }

    // Conveyor scrolling arrows
    if (plat.type === 'conveyor') {
      const dir = (plat.conveyorSpeed ?? 1) >= 0 ? 1 : -1;
      const scroll = ((this.animTime * 65 * dir) % 28 + 28) % 28;
      ctx.strokeStyle = '#ff9f43';
      ctx.lineWidth = 2.2;
      for (let cx = -hw + 14 + scroll; cx <= hw - 14; cx += 28) {
        ctx.beginPath();
        ctx.moveTo(cx - 5 * dir, -5);
        ctx.lineTo(cx + 4 * dir, 0);
        ctx.lineTo(cx - 5 * dir, 5);
        ctx.stroke();
      }
    }

    // Bridge planks & damage cracks
    if (plat.type === 'bridge') {
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1.5;
      for (let x = -hw + 22; x < hw; x += 22) {
        ctx.beginPath();
        ctx.moveTo(x, -hh);
        ctx.lineTo(x, hh);
        ctx.stroke();
      }
      if (plat.hp !== undefined && plat.maxHp && plat.hp < plat.maxHp) {
        const dmgRatio = 1 - plat.hp / plat.maxHp;
        ctx.strokeStyle = `rgba(20, 10, 5, ${0.4 + dmgRatio * 0.6})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-hw * 0.3, -hh);
        ctx.lineTo(0, 0);
        ctx.lineTo(hw * 0.25, hh);
        if (dmgRatio > 0.5) {
          ctx.moveTo(hw * 0.3, -hh);
          ctx.lineTo(hw * 0.05, 2);
          ctx.lineTo(-hw * 0.2, hh);
        }
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawStickman(
    ctx: CanvasRenderingContext2D,
    p: PlayerSnapshot,
    isLocal: boolean,
    dtSec: number
  ): void {
    // Advance procedural run cycle
    const prevCycle = this.runCycles.get(p.id) ?? 0;
    const nextCycle = p.grounded ? prevCycle + p.vx * dtSec * 2.2 : prevCycle + dtSec * 3;
    this.runCycles.set(p.id, nextCycle);

    ctx.save();
    ctx.translate(p.x, p.y);

    const crouchOffset = p.crouching ? 11 : 0;
    const bodyColor = p.hurtTimer > 0 ? '#ffffff' : p.color;

    // Slight lean into movement
    const lean = Math.max(-0.22, Math.min(0.22, p.vx * 0.03));

    const hipX = 0;
    const hipY = 6 + crouchOffset * 0.5;
    const shoulderX = Math.sin(lean) * 18;
    const shoulderY = -12 + crouchOffset;
    const headX = shoulderX + Math.sin(lean) * 6;
    const headY = shoulderY - 12;

    // Sniper laser sight
    if (p.weapon === 'sniper' && !p.blocking) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 71, 87, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(
        shoulderX + Math.cos(p.aimAngle) * 520,
        shoulderY + Math.sin(p.aimAngle) * 520
      );
      ctx.stroke();
      ctx.restore();
    }

    ctx.strokeStyle = bodyColor;
    ctx.fillStyle = bodyColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4.5;

    // Legs (animated stride with dark outline + neon fill)
    const speedRatio = Math.min(1, Math.abs(p.vx) / GAME_CONFIG.PLAYER_SPEED);
    const stride = p.grounded ? Math.sin(nextCycle) * 14 * speedRatio : 9;
    const liftL = p.grounded ? Math.max(0, -Math.cos(nextCycle)) * 6 * speedRatio : 6;
    const liftR = p.grounded ? Math.max(0, Math.cos(nextCycle)) * 6 * speedRatio : 2;
    const footY = GAME_CONFIG.PLAYER_HEIGHT / 2;

    const strokeLimb = (drawPath: () => void, width = 5) => {
      ctx.strokeStyle = 'rgba(8, 10, 18, 0.85)';
      ctx.lineWidth = width + 3;
      drawPath();
      ctx.stroke();

      ctx.strokeStyle = bodyColor;
      ctx.lineWidth = width;
      drawPath();
      ctx.stroke();
    };

    ctx.fillStyle = bodyColor;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Back leg
    strokeLimb(() => {
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(hipX - stride * 0.55 + p.facing * 2, (hipY + footY) * 0.5 - liftR * 0.5);
      ctx.lineTo(hipX - stride, footY - liftR);
    });

    // Front leg
    strokeLimb(() => {
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(hipX + stride * 0.55 + p.facing * 2, (hipY + footY) * 0.5 - liftL * 0.5);
      ctx.lineTo(hipX + stride, footY - liftL);
    });

    // Torso
    strokeLimb(() => {
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shoulderX, shoulderY);
    }, 5.5);

    // Off-hand arm
    strokeLimb(() => {
      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      if (p.blocking) {
        ctx.lineTo(shoulderX + p.facing * 14, shoulderY - 4);
        ctx.lineTo(shoulderX + p.facing * 16, shoulderY + 8);
      } else {
        ctx.lineTo(shoulderX - p.facing * 9, shoulderY + 10);
        ctx.lineTo(shoulderX - p.facing * 5, shoulderY + 18);
      }
    }, 4.5);

    // Aiming arm + Weapon (with wind-up pull-back & trembling when charging hammer!)
    const charge = p.chargeLevel ?? 0;
    const windupOffset = charge > 0 ? -charge * 1.65 * p.facing : 0;
    const swingOffset =
      WEAPONS[p.weapon].category === 'melee'
        ? Math.sin(p.attackAnim * Math.PI) * 1.45 * p.facing
        : 0;
    const recoilOffset =
      WEAPONS[p.weapon].category === 'ranged' ? p.attackAnim * 7 : 0;
    const tremble = charge > 0.2 ? Math.sin(this.animTime * 65) * charge * 0.08 : 0;
    const armAngle = p.aimAngle + swingOffset + windupOffset + tremble;
    const armLen = p.weapon === 'fists' ? 16 + Math.sin(p.attackAnim * Math.PI) * 14 : 15 - recoilOffset;
    const handX = shoulderX + Math.cos(armAngle) * armLen;
    const handY = shoulderY + Math.sin(armAngle) * armLen;

    strokeLimb(() => {
      ctx.beginPath();
      ctx.moveTo(shoulderX, shoulderY);
      ctx.lineTo(handX, handY);
    }, 4.5);

    // Draw equipped weapon in hand
    if (p.weapon !== 'fists') {
      this.drawWeaponGraphic(ctx, p.weapon, handX, handY, armAngle);
      // Glowing golden/lightning aura on charging hammer!
      if (p.weapon === 'hammer' && charge > 0.05) {
        const headX2 = handX + Math.cos(armAngle) * 26;
        const headY2 = handY + Math.sin(armAngle) * 26;
        const auraR = 12 + charge * 22 + Math.sin(this.animTime * 30) * 3;
        const grad = ctx.createRadialGradient(headX2, headY2, 3, headX2, headY2, auraR);
        grad.addColorStop(0, charge >= 0.95 ? 'rgba(255,255,255,0.95)' : 'rgba(255, 211, 42, 0.85)');
        grad.addColorStop(0.6, 'rgba(255, 107, 53, 0.55)');
        grad.addColorStop(1, 'rgba(255, 71, 87, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(headX2, headY2, auraR, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (p.attackAnim > 0.1) {
      ctx.fillStyle = '#ffd32a';
      ctx.beginPath();
      ctx.arc(handX, handY, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Flowing ninja headband tails behind head!
    const windX = -p.facing * 14 - p.vx * 1.4;
    const wave1 = Math.sin(this.animTime * 11 + p.x * 0.1) * 4;
    const wave2 = Math.cos(this.animTime * 13 + p.x * 0.1) * 3.5;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(headX - p.facing * 7, headY - 3);
    ctx.quadraticCurveTo(headX + windX * 0.5, headY - 4 + wave1, headX + windX, headY - 1 + wave1);
    ctx.moveTo(headX - p.facing * 7, headY - 1);
    ctx.quadraticCurveTo(headX + windX * 0.45, headY + 2 + wave2, headX + windX * 0.85, headY + 4 + wave2);
    ctx.stroke();

    // Head with crisp dark outline
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.arc(headX, headY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(8, 10, 18, 0.9)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Headband wrap across forehead
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(headX - 8.5, headY - 3.5);
    ctx.lineTo(headX + 8.5, headY - 3.5);
    ctx.stroke();

    // Expressive eyes looking along aimAngle
    const eyeDirX = Math.cos(p.aimAngle) * 3.2;
    const eyeDirY = Math.sin(p.aimAngle) * 2;
    const fastAir = Math.hypot(p.vx, p.vy) > 10;
    ctx.fillStyle = '#0f131f';
    if (fastAir) {
      // Wide shocked eyes when flying!
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(headX + eyeDirX + 2.5 * p.facing, headY + eyeDirY + 0.5, 2.7, 0, Math.PI * 2);
      ctx.arc(headX + eyeDirX - 1.8 * p.facing, headY + eyeDirY + 0.5, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f131f';
      ctx.beginPath();
      ctx.arc(headX + eyeDirX + 2.5 * p.facing, headY + eyeDirY + 0.5, 1.1, 0, Math.PI * 2);
      ctx.arc(headX + eyeDirX - 1.8 * p.facing, headY + eyeDirY + 0.5, 1.0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(headX + eyeDirX + 2.5 * p.facing, headY + eyeDirY + 0.5, 1.9, 0, Math.PI * 2);
      ctx.arc(headX + eyeDirX - 1.5 * p.facing, headY + eyeDirY + 0.5, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Shield arc when blocking
    if (p.blocking) {
      ctx.strokeStyle = 'rgba(116, 185, 255, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(shoulderX, shoulderY + 4, 26, p.aimAngle - 0.9, p.aimAngle + 0.9);
      ctx.stroke();
    }

    // BURNING fire aura!
    if (p.burnTimer > 0) {
      for (let f = 0; f < 4; f++) {
        const fx = Math.sin(this.animTime * 15 + f * 2.1) * 10;
        const fy = -18 + Math.cos(this.animTime * 12 + f * 1.7) * 14;
        ctx.fillStyle = f % 2 === 0 ? 'rgba(255, 107, 53, 0.8)' : 'rgba(255, 211, 42, 0.85)';
        ctx.beginPath();
        ctx.arc(fx, fy, 4.5 + Math.sin(this.animTime * 20 + f) * 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // FROZEN solid ice block encasing the player!
    if (p.frozenTimer > 0) {
      ctx.fillStyle = 'rgba(116, 235, 255, 0.45)';
      ctx.strokeStyle = '#dff9fb';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-19, -34, 38, 66, 6);
      ctx.fill();
      ctx.stroke();
      // Diagonal ice shine
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-12, -26);
      ctx.lineTo(10, -8);
      ctx.moveTo(-10, 4);
      ctx.lineTo(12, 22);
      ctx.stroke();
    }

    // Local player arrow indicator
    if (isLocal) {
      ctx.fillStyle = '#ffd32a';
      ctx.beginPath();
      ctx.moveTo(headX, headY - 34);
      ctx.lineTo(headX - 5, headY - 41);
      ctx.lineTo(headX + 5, headY - 41);
      ctx.closePath();
      ctx.fill();
    }

    // Nameplate & HP bar above head
    const barW = 42;
    const barH = 5;
    const barX = -barW / 2;
    const barY = headY - 22;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);

    const hpPct = Math.max(0, p.hp / p.maxHp);
    ctx.fillStyle = hpPct > 0.5 ? '#2ed573' : hpPct > 0.25 ? '#ffa502' : '#ff4757';
    ctx.fillRect(barX, barY, barW * hpPct, barH);

    // Charge meter bar when charging hammer!
    if ((p.chargeLevel ?? 0) > 0.02) {
      const cY = barY + barH + 3;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fillRect(barX - 1, cY - 1, barW + 2, 5);
      ctx.fillStyle = p.chargeLevel >= 0.95 ? '#ffffff' : p.chargeLevel > 0.5 ? '#ff6b35' : '#ffd32a';
      ctx.fillRect(barX, cY, barW * p.chargeLevel, 3);
    }

    // Name label
    ctx.font = 'bold 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(p.name, 0, barY - 4);

    ctx.restore();
  }

  private drawWeaponGraphic(
    ctx: CanvasRenderingContext2D,
    weapon: WeaponId,
    x: number,
    y: number,
    angle: number
  ): void {
    const def = WEAPONS[weapon];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // Flip vertically when aiming left so gun stays right-side up
    if (Math.cos(angle) < 0) {
      ctx.scale(1, -1);
    }

    switch (weapon) {
      case 'pistol':
        // Realistic semi-auto handgun (grip, trigger guard, metallic slide, sight)
        ctx.fillStyle = '#1e272e';
        ctx.fillRect(-3, 0, 5.5, 9);
        ctx.fillStyle = '#485460';
        ctx.fillRect(-3, -4.5, 19, 5.5);
        ctx.fillStyle = '#d2dae2'; // slide metallic highlight
        ctx.fillRect(-2, -4.5, 16, 2);
        ctx.fillStyle = '#0f131f';
        ctx.fillRect(14, -3.5, 4, 3); // barrel tip
        break;
      case 'shotgun':
        // Realistic pump-action shotgun (wooden stock, receiver, long barrel, pump)
        ctx.fillStyle = '#6f4228';
        ctx.beginPath();
        ctx.moveTo(-12, 1);
        ctx.lineTo(-2, -3);
        ctx.lineTo(-2, 4);
        ctx.lineTo(-12, 6);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2f3542';
        ctx.fillRect(-2, -4.5, 32, 4.5); // barrel + receiver
        ctx.fillStyle = '#57606f';
        ctx.fillRect(4, 0, 22, 2.5); // under-tube
        ctx.fillStyle = '#8e5a3c';
        ctx.fillRect(9, -1, 10, 4.5); // wooden pump grip
        break;
      case 'machinegun':
        // Tactical assault rifle (stock, receiver, curved mag, rail, muzzle)
        ctx.fillStyle = '#1e272e';
        ctx.fillRect(-13, -3, 9, 6); // stock
        ctx.fillStyle = '#2f3640';
        ctx.fillRect(-4, -5, 22, 7.5); // receiver
        ctx.fillStyle = '#57606f';
        ctx.fillRect(18, -3.5, 14, 3.5); // barrel
        ctx.fillStyle = '#1e272e';
        ctx.beginPath(); // curved magazine
        ctx.moveTo(4, 2);
        ctx.lineTo(10, 2);
        ctx.lineTo(13, 12);
        ctx.lineTo(7, 12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f39c12';
        ctx.fillRect(2, -7, 7, 2); // reflex sight
        break;
      case 'sniper':
        // Heavy bolt-action sniper rifle (long barrel, muzzle brake, scope, bipod)
        ctx.fillStyle = '#1e272e';
        ctx.fillRect(-14, -2.5, 11, 6.5); // stock
        ctx.fillStyle = '#2c3e50';
        ctx.fillRect(-3, -4, 42, 4.5); // long barrel
        ctx.fillStyle = '#7f8c8d';
        ctx.fillRect(38, -5, 5, 6.5); // muzzle brake
        ctx.fillStyle = '#1e272e';
        ctx.fillRect(2, -9.5, 16, 4); // scope body
        ctx.fillStyle = '#e74c3c';
        ctx.fillRect(16, -9, 2.5, 3); // red lens glint
        break;
      case 'katana':
        // Detailed Japanese katana (wrapped tsuka, golden tsuba, gleaming curved blade)
        ctx.fillStyle = '#c0392b';
        ctx.fillRect(-8, -2, 11, 4);
        ctx.fillStyle = '#f1c40f';
        ctx.fillRect(2.5, -5.5, 2.5, 11); // tsuba guard
        ctx.fillStyle = '#ecf0f1';
        ctx.beginPath();
        ctx.moveTo(5, -2.5);
        ctx.lineTo(39, -3.5);
        ctx.lineTo(44, -0.5);
        ctx.lineTo(5, 2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(6, -1.5);
        ctx.lineTo(38, -2.5);
        ctx.stroke();
        break;
      case 'hammer':
        ctx.fillStyle = '#6f4228';
        ctx.fillRect(-6, -2.5, 30, 5);
        ctx.fillStyle = '#57606f';
        ctx.fillRect(20, -12, 14, 24);
        ctx.fillStyle = '#a4b0be';
        ctx.fillRect(22, -11, 4, 22);
        ctx.fillStyle = '#d35400';
        ctx.fillRect(20, -12, 14, 4);
        ctx.fillRect(20, 8, 14, 4);
        break;
      case 'rocket':
        ctx.fillStyle = '#218c53';
        ctx.fillRect(-13, -6, 38, 12);
        ctx.fillStyle = '#1e272e';
        ctx.fillRect(-16, -7.5, 5, 15);
        ctx.fillStyle = '#e74c3c';
        ctx.beginPath();
        ctx.moveTo(25, -5.5);
        ctx.lineTo(33, 0);
        ctx.lineTo(25, 5.5);
        ctx.closePath();
        ctx.fill();
        break;
      case 'banana_gun':
        ctx.fillStyle = '#2d3436';
        ctx.fillRect(-4, 0, 6, 8);
        ctx.fillStyle = '#ffd32a';
        ctx.beginPath();
        ctx.roundRect(-6, -6, 28, 9, 4);
        ctx.fill();
        ctx.fillStyle = '#78e08f';
        ctx.fillRect(19, -5, 5, 7);
        break;
      case 'blackhole':
        ctx.fillStyle = '#2d1b69';
        ctx.beginPath();
        ctx.roundRect(-10, -7, 36, 14, 5);
        ctx.fill();
        ctx.strokeStyle = '#a29bfe';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.fillStyle = '#e056fd';
        ctx.beginPath();
        ctx.arc(16, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'minigun_recoil':
        ctx.fillStyle = '#2f3542';
        ctx.fillRect(-10, -6.5, 18, 13);
        ctx.fillStyle = def.color;
        ctx.fillRect(6, -6, 28, 3);
        ctx.fillRect(6, -1.5, 28, 3);
        ctx.fillRect(6, 3, 28, 3);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(14, -7, 4, 14);
        ctx.fillRect(25, -7, 4, 14);
        break;
      case 'frying_pan':
        ctx.fillStyle = '#2d3436';
        ctx.fillRect(-4, -2, 16, 4);
        ctx.fillStyle = '#ffd32a';
        ctx.strokeStyle = '#e67e22';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(21, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.arc(18, -3, 3.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'flamethrower':
        // Red fuel canister + nozzle + pilot flame!
        ctx.fillStyle = '#d63031';
        ctx.beginPath();
        ctx.roundRect(-9, 1, 16, 8, 3);
        ctx.fill();
        ctx.fillStyle = '#2d3436';
        ctx.fillRect(-6, -5, 34, 6.5);
        ctx.fillStyle = '#ff9f43';
        ctx.beginPath();
        ctx.arc(31, -2, 3.5 + Math.sin(this.animTime * 25) * 1.2, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'snake_launcher':
        // Green scaled launcher tube with snake eyes & fangs!
        ctx.fillStyle = '#218c53';
        ctx.beginPath();
        ctx.roundRect(-8, -6.5, 34, 13, 5);
        ctx.fill();
        ctx.fillStyle = '#2ed573';
        ctx.fillRect(-2, -4.5, 20, 3);
        ctx.fillStyle = '#ffd32a';
        ctx.beginPath();
        ctx.arc(20, -3, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff4757';
        ctx.fillRect(26, -1, 5, 2); // tongue tip
        break;
      case 'snake_minigun':
        // Heavy multi-barrel green snake gatling gun!
        ctx.fillStyle = '#16a085';
        ctx.beginPath();
        ctx.roundRect(-10, -7.5, 22, 15, 4);
        ctx.fill();
        ctx.fillStyle = '#a3cb38';
        ctx.fillRect(12, -6, 22, 3);
        ctx.fillRect(12, -1.5, 24, 3);
        ctx.fillRect(12, 3, 22, 3);
        ctx.fillStyle = '#ffd32a';
        ctx.beginPath();
        ctx.arc(6, -3, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff4757';
        ctx.fillRect(34, -1, 5, 2);
        break;
      case 'grenade_launcher':
        // Drum-fed grenade launcher!
        ctx.fillStyle = '#576574';
        ctx.fillRect(-8, -5, 32, 9);
        ctx.fillStyle = '#2f3640';
        ctx.beginPath();
        ctx.arc(4, 2, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff6b6b';
        ctx.fillRect(22, -6, 6, 11);
        break;
      case 'saw_launcher':
        // Industrial launcher with spinning sawblade loaded at the front!
        ctx.fillStyle = '#7f8c8d';
        ctx.fillRect(-8, -4.5, 26, 9);
        ctx.fillStyle = '#e74c3c';
        ctx.beginPath();
        ctx.arc(20, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ecf0f1';
        ctx.beginPath();
        ctx.arc(20, 0, 3, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'freeze_ray':
        // Sleek white/cyan cryo gun with glowing ice core!
        ctx.fillStyle = '#dfe6e9';
        ctx.beginPath();
        ctx.roundRect(-8, -5.5, 32, 11, 4);
        ctx.fill();
        ctx.fillStyle = '#00d2d3';
        ctx.fillRect(4, -3.5, 16, 7);
        ctx.fillStyle = '#74b9ff';
        ctx.fillRect(24, -4, 7, 8);
        break;
      default:
        break;
    }

    ctx.restore();
  }

  private drawPickup(ctx: CanvasRenderingContext2D, pk: WeaponPickupSnapshot): void {
    const def = WEAPONS[pk.weapon];
    const bob = Math.sin(this.animTime * 4 + pk.x) * 3;

    ctx.save();
    ctx.translate(pk.x, pk.y + bob);

    // Glowing halo
    ctx.fillStyle = 'rgba(255, 211, 42, 0.16)';
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(pk.angle);
    this.drawWeaponGraphic(ctx, pk.weapon, -8, 0, 0);

    // Label below
    ctx.rotate(-pk.angle);
    ctx.font = 'bold 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd32a';
    ctx.fillText(`[E] ${def.name}`, 0, -18);

    ctx.restore();
  }

  private drawProjectile(ctx: CanvasRenderingContext2D, proj: ProjectileSnapshot): void {
    ctx.save();
    ctx.translate(proj.x, proj.y);

    if (proj.isThrownWeapon) {
      this.drawWeaponGraphic(ctx, proj.weapon, 0, 0, proj.rotation ?? 0);
    } else if (proj.isBanana) {
      ctx.rotate(proj.rotation ?? 0);
      ctx.strokeStyle = '#ffd32a';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 4, 10, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.fillStyle = '#5c4033';
      ctx.fillRect(-9, -2, 3, 3);
      ctx.fillRect(7, -2, 3, 3);
    } else if (proj.isBlackhole) {
      const pulse = 1 + Math.sin(this.animTime * 16) * 0.14;
      ctx.scale(pulse, pulse);
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 26);
      grad.addColorStop(0, '#000000');
      grad.addColorStop(0.45, '#6c5ce7');
      grad.addColorStop(1, 'rgba(162, 155, 254, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e056fd';
      ctx.lineWidth = 2;
      ctx.rotate(proj.rotation ?? 0);
      ctx.beginPath();
      ctx.ellipse(0, 0, 19, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (proj.isFlame) {
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, proj.radius + 4);
      grad.addColorStop(0, '#fff200');
      grad.addColorStop(0.5, '#ff6b35');
      grad.addColorStop(1, 'rgba(214, 48, 49, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, proj.radius + 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (proj.isSnake) {
      // Wriggling live green snake!
      const angle = Math.atan2(proj.vy, proj.vx);
      ctx.rotate(angle);
      ctx.strokeStyle = '#2ed573';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let s = -22; s <= 6; s += 4) {
        const wy = Math.sin(this.animTime * 22 + s * 0.45) * 4;
        if (s === -22) ctx.moveTo(s, wy);
        else ctx.lineTo(s, wy);
      }
      ctx.stroke();
      // Snake head + glowing eyes + forked red tongue
      ctx.fillStyle = '#218c53';
      ctx.beginPath();
      ctx.arc(7, 0, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffd32a';
      ctx.beginPath();
      ctx.arc(8, -2, 1.4, 0, Math.PI * 2);
      ctx.arc(8, 2, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ff4757';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(16, -2);
      ctx.moveTo(11, 0);
      ctx.lineTo(16, 2);
      ctx.stroke();
    } else if (proj.isGrenade) {
      ctx.rotate(proj.rotation ?? 0);
      ctx.fillStyle = '#2f3640';
      ctx.beginPath();
      ctx.arc(0, 0, proj.radius, 0, Math.PI * 2);
      ctx.fill();
      // Blinking red fuse light
      if (Math.floor(this.animTime * 14) % 2 === 0) {
        ctx.fillStyle = '#ff4757';
        ctx.beginPath();
        ctx.arc(0, -3, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (proj.isSaw) {
      ctx.rotate(proj.rotation ?? 0);
      ctx.fillStyle = '#dfe6e9';
      ctx.strokeStyle = '#636e72';
      ctx.lineWidth = 2;
      const teeth = 8;
      ctx.beginPath();
      for (let i = 0; i < teeth * 2; i++) {
        const a = (i * Math.PI) / teeth;
        const r = i % 2 === 0 ? proj.radius + 2 : proj.radius - 3;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e74c3c';
      ctx.beginPath();
      ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (proj.isFreeze) {
      const angle = Math.atan2(proj.vy, proj.vx);
      ctx.rotate(angle);
      const grad = ctx.createLinearGradient(-28, 0, 8, 0);
      grad.addColorStop(0, 'rgba(116, 185, 255, 0)');
      grad.addColorStop(1, '#dff9fb');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-28, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();
      ctx.fillStyle = '#00d2d3';
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(2, -5);
      ctx.lineTo(-4, 0);
      ctx.lineTo(2, 5);
      ctx.closePath();
      ctx.fill();
    } else if (proj.isRocket) {
      ctx.rotate(proj.rotation ?? 0);
      ctx.fillStyle = '#e74c3c';
      ctx.beginPath();
      ctx.roundRect(-10, -4, 18, 8, 3);
      ctx.fill();
      ctx.fillStyle = '#ffd32a';
      ctx.beginPath();
      ctx.arc(-11, 0, 4 + Math.random() * 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Bullet + motion tracer
      const angle = Math.atan2(proj.vy, proj.vx);
      ctx.rotate(angle);
      const tracerLen = proj.weapon === 'sniper' ? 38 : 16;
      const grad = ctx.createLinearGradient(-tracerLen, 0, 2, 0);
      grad.addColorStop(0, 'rgba(255, 211, 42, 0)');
      grad.addColorStop(1, proj.weapon === 'sniper' ? '#ff4757' : '#ffd32a');
      ctx.strokeStyle = grad;
      ctx.lineWidth = proj.radius * 1.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-tracerLen, 0);
      ctx.lineTo(2, 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawRagdoll(ctx: CanvasRenderingContext2D, rag: RagdollSnapshot): void {
    ctx.save();
    ctx.strokeStyle = rag.color;
    ctx.fillStyle = rag.color;
    ctx.globalAlpha = 0.88;
    ctx.lineCap = 'round';
    ctx.lineWidth = 4.5;

    for (const limb of rag.limbs) {
      ctx.save();
      ctx.translate(limb.x, limb.y);
      ctx.rotate(limb.angle);

      if (limb.kind === 'head') {
        ctx.beginPath();
        ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
        ctx.fill();
        // X X KO eyes
        ctx.strokeStyle = '#0f131f';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-4, -3);
        ctx.lineTo(-1, 0);
        ctx.moveTo(-1, -3);
        ctx.lineTo(-4, 0);
        ctx.moveTo(1, -3);
        ctx.lineTo(4, 0);
        ctx.moveTo(4, -3);
        ctx.lineTo(1, 0);
        ctx.stroke();
      } else {
        const half = limb.length / 2;
        ctx.beginPath();
        if (limb.kind === 'arm') {
          ctx.moveTo(-half, 0);
          ctx.lineTo(half, 0);
        } else {
          ctx.moveTo(0, -half);
          ctx.lineTo(0, half);
        }
        ctx.stroke();
      }

      ctx.restore();
    }

    ctx.restore();
  }

  private drawLava(ctx: CanvasRenderingContext2D, lavaY: number): void {
    ctx.save();
    const grad = ctx.createLinearGradient(0, lavaY, 0, GAME_CONFIG.WORLD_HEIGHT);
    grad.addColorStop(0, '#ff6b35');
    grad.addColorStop(0.25, '#e74c3c');
    grad.addColorStop(1, '#7f1d1d');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, GAME_CONFIG.WORLD_HEIGHT);
    for (let x = 0; x <= GAME_CONFIG.WORLD_WIDTH; x += 32) {
      const wave = Math.sin(x * 0.025 + this.animTime * 4) * 5;
      ctx.lineTo(x, lavaY + wave);
    }
    ctx.lineTo(GAME_CONFIG.WORLD_WIDTH, GAME_CONFIG.WORLD_HEIGHT);
    ctx.closePath();
    ctx.fill();

    // Glowing surface crust
    ctx.strokeStyle = '#ffd32a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= GAME_CONFIG.WORLD_WIDTH; x += 32) {
      const wave = Math.sin(x * 0.025 + this.animTime * 4) * 5;
      if (x === 0) ctx.moveTo(x, lavaY + wave);
      else ctx.lineTo(x, lavaY + wave);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawSlashes(ctx: CanvasRenderingContext2D): void {
    for (const s of this.slashes) {
      const pct = s.life / s.maxLife;
      ctx.save();
      ctx.globalAlpha = pct * 0.8;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 6 * pct;
      ctx.beginPath();
      if (s.radius > 80) {
        // Explosion shockwave ring
        ctx.arc(s.x, s.y, s.radius * (1 - pct * 0.5), 0, Math.PI * 2);
      } else {
        ctx.arc(s.x, s.y, s.radius, s.angle - 0.9, s.angle + 0.9);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.font = 'bold 14px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const ft of this.floatingTexts) {
      ctx.globalAlpha = Math.min(1, ft.life / ft.maxLife);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.restore();
  }

  private drawWind(ctx: CanvasRenderingContext2D, windX: number): void {
    const strength = Math.min(1, Math.abs(windX) / 0.24);
    if (strength < 0.08) return;
    const dir = windX >= 0 ? 1 : -1;
    ctx.save();
    ctx.strokeStyle = `rgba(123, 237, 159, ${0.14 + strength * 0.22})`;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';

    const speed = 480 * strength;
    for (let i = 0; i < 14; i++) {
      const y = 60 + ((i * 53) % (GAME_CONFIG.WORLD_HEIGHT - 120));
      const rawX = ((this.animTime * speed * dir + i * 197) % GAME_CONFIG.WORLD_WIDTH + GAME_CONFIG.WORLD_WIDTH) % GAME_CONFIG.WORLD_WIDTH;
      const len = 35 + strength * 55;
      ctx.beginPath();
      ctx.moveTo(rawX, y);
      ctx.lineTo(rawX + len * dir, y);
      ctx.stroke();
    }
    ctx.restore();
  }
}
