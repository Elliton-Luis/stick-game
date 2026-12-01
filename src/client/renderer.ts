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

    // 2. Platforms
    for (const plat of snapshot.platforms) {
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

    // 8. Rising lava (Volcano map)
    if (snapshot.lavaY !== null) {
      this.drawLava(ctx, snapshot.lavaY);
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
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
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

    // Subtle thematic ambient silhouettes
    if (mapId === 'volcano') {
      ctx.fillStyle = 'rgba(255, 71, 87, 0.06)';
      ctx.beginPath();
      ctx.moveTo(150, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(440, 260);
      ctx.lineTo(720, GAME_CONFIG.WORLD_HEIGHT);
      ctx.fill();
    } else if (mapId === 'ice') {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.beginPath();
      ctx.moveTo(0, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(260, 320);
      ctx.lineTo(520, GAME_CONFIG.WORLD_HEIGHT);
      ctx.lineTo(900, 290);
      ctx.lineTo(GAME_CONFIG.WORLD_WIDTH, GAME_CONFIG.WORLD_HEIGHT);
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
    ctx.fillStyle = plat.type === 'ice' ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.12)';
    ctx.fillRect(-hw + 3, -hh + 2, plat.width - 6, 4);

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

    // Legs (animated stride)
    const speedRatio = Math.min(1, Math.abs(p.vx) / GAME_CONFIG.PLAYER_SPEED);
    const stride = p.grounded ? Math.sin(nextCycle) * 14 * speedRatio : 9;
    const liftL = p.grounded ? Math.max(0, -Math.cos(nextCycle)) * 6 * speedRatio : 6;
    const liftR = p.grounded ? Math.max(0, Math.cos(nextCycle)) * 6 * speedRatio : 2;
    const footY = GAME_CONFIG.PLAYER_HEIGHT / 2;

    // Back leg
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(hipX - stride * 0.5, (hipY + footY) * 0.5 - liftR * 0.5);
    ctx.lineTo(hipX - stride, footY - liftR);
    ctx.stroke();

    // Front leg
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(hipX + stride * 0.5, (hipY + footY) * 0.5 - liftL * 0.5);
    ctx.lineTo(hipX + stride, footY - liftL);
    ctx.stroke();

    // Torso
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.lineTo(shoulderX, shoulderY);
    ctx.stroke();

    // Off-hand arm
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    if (p.blocking) {
      ctx.lineTo(shoulderX + p.facing * 14, shoulderY - 4);
      ctx.lineTo(shoulderX + p.facing * 16, shoulderY + 8);
    } else {
      ctx.lineTo(shoulderX - p.facing * 9, shoulderY + 10);
      ctx.lineTo(shoulderX - p.facing * 5, shoulderY + 18);
    }
    ctx.stroke();

    // Aiming arm + Weapon
    const swingOffset =
      WEAPONS[p.weapon].category === 'melee'
        ? Math.sin(p.attackAnim * Math.PI) * 1.4 * p.facing
        : 0;
    const recoilOffset =
      WEAPONS[p.weapon].category === 'ranged' ? p.attackAnim * 7 : 0;
    const armAngle = p.aimAngle + swingOffset;
    const armLen = p.weapon === 'fists' ? 16 + Math.sin(p.attackAnim * Math.PI) * 14 : 15 - recoilOffset;
    const handX = shoulderX + Math.cos(armAngle) * armLen;
    const handY = shoulderY + Math.sin(armAngle) * armLen;

    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.lineTo(handX, handY);
    ctx.stroke();

    // Draw equipped weapon in hand
    if (p.weapon !== 'fists') {
      this.drawWeaponGraphic(ctx, p.weapon, handX, handY, armAngle);
    } else if (p.attackAnim > 0.1) {
      // Punch glove highlight
      ctx.beginPath();
      ctx.arc(handX, handY, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Head
    ctx.beginPath();
    ctx.arc(headX, headY, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Expressive eyes looking along aimAngle
    const eyeDirX = Math.cos(p.aimAngle) * 3;
    const eyeDirY = Math.sin(p.aimAngle) * 2;
    ctx.fillStyle = '#0f131f';
    ctx.beginPath();
    ctx.arc(headX + eyeDirX + 2.5 * p.facing, headY + eyeDirY - 1, 1.7, 0, Math.PI * 2);
    ctx.arc(headX + eyeDirX - 1.5 * p.facing, headY + eyeDirY - 1, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Shield arc when blocking
    if (p.blocking) {
      ctx.strokeStyle = 'rgba(116, 185, 255, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(shoulderX, shoulderY + 4, 26, p.aimAngle - 0.9, p.aimAngle + 0.9);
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
        ctx.fillStyle = def.color;
        ctx.fillRect(-2, -4, 16, 5);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(-2, 0, 5, 7);
        break;
      case 'shotgun':
        ctx.fillStyle = def.color;
        ctx.fillRect(-6, -3, 12, 6);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(4, -4, 22, 5);
        break;
      case 'machinegun':
        ctx.fillStyle = def.color;
        ctx.fillRect(-6, -4, 28, 7);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(4, 2, 6, 8);
        break;
      case 'sniper':
        ctx.fillStyle = def.color;
        ctx.fillRect(-8, -3, 38, 5);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(2, -7, 12, 3);
        break;
      case 'katana':
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(-6, -2, 10, 4);
        ctx.fillStyle = def.color;
        ctx.beginPath();
        ctx.moveTo(4, -2.5);
        ctx.lineTo(36, -1.5);
        ctx.lineTo(40, 0);
        ctx.lineTo(4, 2);
        ctx.closePath();
        ctx.fill();
        break;
      case 'hammer':
        ctx.fillStyle = '#8e5a3c';
        ctx.fillRect(-4, -2, 28, 4);
        ctx.fillStyle = def.color;
        ctx.fillRect(20, -10, 12, 20);
        ctx.fillStyle = def.accentColor;
        ctx.fillRect(22, -10, 8, 4);
        break;
      case 'rocket':
        ctx.fillStyle = def.color;
        ctx.fillRect(-10, -5, 34, 10);
        ctx.fillStyle = def.accentColor;
        ctx.beginPath();
        ctx.arc(25, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();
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
}
