import Matter from 'matter-js';
import { GAME_CONFIG } from '../shared/config.js';
import { WEAPONS } from '../shared/weapons.js';
import type { GameEvent, ProjectileSnapshot, WeaponId } from '../shared/types.js';
import type { PhysicsWorld } from './physics.js';

export interface ServerPlayer {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  ready: boolean;
  score: number;
  hp: number;
  alive: boolean;
  crouching: boolean;
  blocking: boolean;
  blockStamina: number;
  grounded: boolean;
  jumpsLeft: number;
  lastGroundedAt: number;
  jumpBufferedAt: number;
  facing: 1 | -1;
  aimAngle: number;
  weapon: WeaponId;
  ammo: number;
  lastFireAt: number;
  attackAnim: number;
  chargeLevel: number;
  hurtTimer: number;
  frozenTimer: number;
  burnTimer: number;
  burnTickAccum: number;
  lastDamagerId: string | null;
  lastDamagedAt: number;
  body: Matter.Body | null;
  prevAttackHeld: boolean;
  prevPickupHeld: boolean;
  prevThrowHeld: boolean;
  prevJumpHeld: boolean;
}

export interface ServerProjectile {
  id: string;
  ownerId: string;
  weapon: WeaponId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  knockback: number;
  radius: number;
  lifeMs: number;
  maxLifeMs: number;
  isRocket: boolean;
  isBlackhole: boolean;
  isBanana: boolean;
  isFlame: boolean;
  isSnake: boolean;
  isFreeze: boolean;
  isGrenade: boolean;
  isSaw: boolean;
  bouncesLeft: number;
  suctionRadius: number;
  isThrownWeapon: boolean;
  rotation: number;
  spin: number;
  gravityScale: number;
}

let projectileCounter = 0;

export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class CombatSystem {
  public projectiles: ServerProjectile[] = [];

  public reset(): void {
    this.projectiles = [];
  }

  public tryAttack(
    attacker: ServerPlayer,
    players: Map<string, ServerPlayer>,
    physics: PhysicsWorld,
    events: GameEvent[],
    now: number,
    chargeLevel = 0
  ): void {
    if (!attacker.alive || !attacker.body || attacker.blocking) return;

    const weaponDef = WEAPONS[attacker.weapon];
    if (now - attacker.lastFireAt < weaponDef.fireRateMs) return;

    // Out of ammo check (fists have ammo === -1)
    if (weaponDef.ammo !== -1 && attacker.ammo <= 0) {
      return;
    }

    attacker.lastFireAt = now;
    attacker.attackAnim = 1.0;

    if (weaponDef.ammo !== -1) {
      attacker.ammo = Math.max(0, attacker.ammo - 1);
    }

    const originX = attacker.body.position.x + Math.cos(attacker.aimAngle) * 18;
    const originY = attacker.body.position.y - 6 + Math.sin(attacker.aimAngle) * 18;

    // Apply recoil to attacker (charged hammer lunges slightly forward!)
    const effectiveRecoil =
      attacker.weapon === 'hammer' && chargeLevel > 0.35 ? -4.5 * chargeLevel : weaponDef.recoil;
    if (effectiveRecoil !== 0) {
      const rx = -Math.cos(attacker.aimAngle) * effectiveRecoil;
      const ry = -Math.sin(attacker.aimAngle) * effectiveRecoil * 0.7;
      Matter.Body.setVelocity(attacker.body, {
        x: attacker.body.velocity.x + rx,
        y: attacker.body.velocity.y + ry,
      });
    }

    if (weaponDef.category === 'melee') {
      events.push({
        type: 'melee',
        x: originX,
        y: originY,
        angle: attacker.aimAngle,
        weapon: attacker.weapon,
        playerId: attacker.id,
      });
      this.resolveMelee(attacker, players, physics, events, now, chargeLevel);
    } else {
      events.push({
        type: 'shoot',
        x: originX,
        y: originY,
        angle: attacker.aimAngle,
        weapon: attacker.weapon,
        playerId: attacker.id,
      });
      this.spawnProjectiles(attacker, originX, originY);
    }
  }

  private resolveMelee(
    attacker: ServerPlayer,
    players: Map<string, ServerPlayer>,
    physics: PhysicsWorld,
    events: GameEvent[],
    now: number,
    chargeLevel = 0
  ): void {
    if (!attacker.body) return;
    const weaponDef = WEAPONS[attacker.weapon];
    const charge = Math.max(0, Math.min(1, chargeLevel));
    const range = (weaponDef.meleeRange ?? 50) + charge * 26;
    const halfArc = ((weaponDef.meleeArc ?? 1.4) + charge * 0.5) / 2;
    const ax = attacker.body.position.x;
    const ay = attacker.body.position.y - 4;
    const dmgMult = 1 + charge * 1.15;
    const kbMult = 1 + charge * 2.2; // Charged hammer sends enemies into orbit!

    let hitSomeone = false;
    for (const target of players.values()) {
      if (target.id === attacker.id || !target.alive || !target.body) continue;
      const dx = target.body.position.x - ax;
      const dy = target.body.position.y - ay;
      const dist = Math.hypot(dx, dy);
      if (dist > range + 18) continue;

      const angleToTarget = Math.atan2(dy, dx);
      const diff = Math.abs(normalizeAngle(angleToTarget - attacker.aimAngle));
      if (diff <= halfArc || dist < 26) {
        hitSomeone = true;
        const dirX = Math.cos(attacker.aimAngle);
        const upwardBoost = attacker.weapon === 'frying_pan' ? -0.72 : charge > 0.35 ? -0.55 : -0.35;
        const dirY = Math.sin(attacker.aimAngle) + upwardBoost;
        const norm = Math.hypot(dirX, dirY) || 1;
        this.applyDamage(
          target,
          attacker,
          weaponDef.damage * dmgMult,
          (dirX / norm) * weaponDef.knockback * kbMult,
          (dirY / norm) * weaponDef.knockback * kbMult,
          attacker.weapon,
          events,
          now
        );
      }
    }

    // Shockwave burst when unleashing a charged hammer smash!
    if (attacker.weapon === 'hammer' && charge > 0.5 && hitSomeone) {
      events.push({
        type: 'explosion',
        x: ax + Math.cos(attacker.aimAngle) * 34,
        y: ay + Math.sin(attacker.aimAngle) * 34,
        radius: 95 + charge * 50,
      });
    }

    // Hammer, frying pan & katana can also crack bridge segments underneath/in front
    if (attacker.weapon === 'hammer' || attacker.weapon === 'frying_pan' || attacker.weapon === 'katana') {
      const checkX = ax + Math.cos(attacker.aimAngle) * (range * 0.7);
      const checkY = ay + Math.sin(attacker.aimAngle) * (range * 0.7) + 18;
      const plat = physics.pointHitsPlatform(checkX, checkY);
      if (plat && plat.def.type === 'bridge') {
        const dmg = attacker.weapon === 'katana' ? 10 : 35 + charge * 60;
        if (physics.damageBridge(plat.def.id, dmg)) {
          events.push({
            type: 'bridge_break',
            x: plat.body.position.x,
            y: plat.body.position.y,
            width: plat.def.width,
          });
        }
      }
    }
  }

  private spawnProjectiles(attacker: ServerPlayer, originX: number, originY: number): void {
    const weaponDef = WEAPONS[attacker.weapon];
    const pellets = weaponDef.pellets ?? 1;
    const spread = weaponDef.spread ?? 0;
    const speed = weaponDef.projectileSpeed ?? 20;

    for (let i = 0; i < pellets; i++) {
      const angleOffset = (Math.random() - 0.5) * spread;
      const angle = attacker.aimAngle + angleOffset;
      const speedJitter = pellets > 1 ? 0.9 + Math.random() * 0.2 : 1;
      const isRocket = weaponDef.id === 'rocket';
      const isBlackhole = weaponDef.id === 'blackhole';
      const isBanana = weaponDef.id === 'banana_gun';
      const isFlame = weaponDef.id === 'flamethrower';
      const isSnake = weaponDef.id === 'snake_launcher' || weaponDef.id === 'snake_minigun';
      const isFreeze = weaponDef.id === 'freeze_ray';
      const isGrenade = weaponDef.id === 'grenade_launcher';
      const isSaw = weaponDef.id === 'saw_launcher';
      const lifeMs = isRocket
        ? 3500
        : isBlackhole
          ? 2400
          : isBanana
            ? 3200
            : isFlame
              ? 440
              : isSnake
                ? 5500
                : isGrenade
                  ? 2200
                  : isSaw
                    ? 3600
                    : isFreeze
                      ? 1600
                      : 1800;

      this.projectiles.push({
        id: `p_${++projectileCounter}`,
        ownerId: attacker.id,
        weapon: attacker.weapon,
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed * speedJitter,
        vy: Math.sin(angle) * speed * speedJitter,
        damage: weaponDef.damage,
        knockback: weaponDef.knockback,
        radius: weaponDef.projectileRadius ?? 4,
        lifeMs,
        maxLifeMs: lifeMs,
        isRocket,
        isBlackhole,
        isBanana,
        isFlame,
        isSnake,
        isFreeze,
        isGrenade,
        isSaw,
        bouncesLeft: weaponDef.bounces ?? 0,
        suctionRadius: weaponDef.suctionRadius ?? 0,
        isThrownWeapon: false,
        rotation: angle,
        spin: isSaw ? 0.55 : isBanana ? 0.38 : isGrenade ? 0.25 : isBlackhole ? 0.14 : 0,
        gravityScale: isBlackhole || isFreeze
          ? 0
          : isFlame
            ? -0.06
            : isGrenade
              ? 0.42
              : isSnake
                ? 0.55
                : isBanana
                  ? 0.36
                : isSaw
                  ? 0.04
                  : isRocket
                    ? 0.02
                    : 0.015,
      });
    }
  }

  public throwWeapon(attacker: ServerPlayer, events: GameEvent[]): void {
    if (!attacker.alive || !attacker.body || attacker.weapon === 'fists') return;

    const thrownWeapon = attacker.weapon;
    const originX = attacker.body.position.x + Math.cos(attacker.aimAngle) * 20;
    const originY = attacker.body.position.y - 8 + Math.sin(attacker.aimAngle) * 20;

    this.projectiles.push({
      id: `p_${++projectileCounter}`,
      ownerId: attacker.id,
      weapon: thrownWeapon,
      x: originX,
      y: originY,
      vx: Math.cos(attacker.aimAngle) * GAME_CONFIG.THROWN_WEAPON_SPEED + attacker.body.velocity.x * 0.3,
      vy: Math.sin(attacker.aimAngle) * GAME_CONFIG.THROWN_WEAPON_SPEED - 2.5,
      damage: GAME_CONFIG.THROWN_WEAPON_DAMAGE,
      knockback: GAME_CONFIG.THROWN_WEAPON_KNOCKBACK,
      radius: 11,
      lifeMs: 2400,
      maxLifeMs: 2400,
      isRocket: false,
      isBlackhole: false,
      isBanana: false,
      isFlame: false,
      isSnake: false,
      isFreeze: false,
      isGrenade: false,
      isSaw: false,
      bouncesLeft: 0,
      suctionRadius: 0,
      isThrownWeapon: true,
      rotation: attacker.aimAngle,
      spin: attacker.facing * 0.35,
      gravityScale: 0.42,
    });

    attacker.weapon = 'fists';
    attacker.ammo = -1;

    events.push({
      type: 'throw',
      playerId: attacker.id,
      weapon: thrownWeapon,
      x: originX,
      y: originY,
    });
  }

  public updateProjectiles(
    dtMs: number,
    players: Map<string, ServerPlayer>,
    physics: PhysicsWorld,
    events: GameEvent[],
    now: number,
    windX = 0
  ): void {
    const stepScale = dtMs / (1000 / 60);

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.lifeMs -= dtMs;
      if (proj.lifeMs <= 0) {
        if (proj.isBlackhole || proj.isGrenade) {
          this.explode(
            proj.x,
            proj.y,
            proj.ownerId,
            players,
            physics,
            events,
            now,
            proj.isBlackhole ? 'blackhole' : 'grenade_launcher'
          );
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      // Blackhole gravitational suction pulls nearby players in!
      if (proj.isBlackhole && proj.suctionRadius > 0) {
        const ageMs = proj.maxLifeMs - proj.lifeMs;
        for (const target of players.values()) {
          if (!target.alive || !target.body) continue;
          if (target.id === proj.ownerId && ageMs < 350) continue;
          const dx = proj.x - target.body.position.x;
          const dy = proj.y - target.body.position.y;
          const dist = Math.hypot(dx, dy);
          if (dist > 12 && dist < proj.suctionRadius) {
            const pull = (1 - dist / proj.suctionRadius) * 1.15 * stepScale;
            Matter.Body.setVelocity(target.body, {
              x: target.body.velocity.x + (dx / dist) * pull,
              y: target.body.velocity.y + (dy / dist) * pull,
            });
          }
        }
      }

      // Grounded/hopping snakes chase the closest player (including the shooter after 350ms!)
      let nearestSnakeTarget: ServerPlayer | null = null;
      if (proj.isSnake) {
        const ageMs = proj.maxLifeMs - proj.lifeMs;
        let bestDist = 700;
        for (const target of players.values()) {
          if (!target.alive || !target.body) continue;
          if (target.id === proj.ownerId && ageMs < 350) continue;
          const d = Math.hypot(target.body.position.x - proj.x, target.body.position.y - proj.y);
          if (d < bestDist) {
            bestDist = d;
            nearestSnakeTarget = target;
          }
        }
        // Very light horizontal air drift only (no vertical flying, can fall in holes!)
        if (nearestSnakeTarget && nearestSnakeTarget.body && ageMs >= 350) {
          const dx = nearestSnakeTarget.body.position.x - proj.x;
          if (Math.abs(dx) > 6) {
            proj.vx += Math.sign(dx) * 0.14 * stepScale;
            proj.vx = Math.max(-7.8, Math.min(7.8, proj.vx));
          }
        }
      }

      // Flame drag so fire clouds billow out
      if (proj.isFlame) {
        proj.vx *= 0.94;
        proj.vy *= 0.94;
      }

      if (windX !== 0 && !proj.isBlackhole) {
        proj.vx += windX * 0.32 * stepScale;
      }
      proj.vy += GAME_CONFIG.GRAVITY * proj.gravityScale * 0.5 * stepScale;
      proj.rotation =
        proj.isThrownWeapon || proj.isBanana || proj.isBlackhole || proj.isGrenade || proj.isSaw
          ? proj.rotation + proj.spin * stepScale
          : Math.atan2(proj.vy, proj.vx);

      // Sub-step movement to prevent fast bullets (sniper!) from tunneling
      const speed = Math.hypot(proj.vx, proj.vy) * stepScale;
      const steps = Math.max(1, Math.ceil(speed / 10));
      let destroyed = false;

      for (let s = 0; s < steps; s++) {
        proj.x += (proj.vx * stepScale) / steps;
        proj.y += (proj.vy * stepScale) / steps;

        // Out of world bounds
        if (
          proj.x < -GAME_CONFIG.KILL_ZONE_PADDING ||
          proj.x > GAME_CONFIG.WORLD_WIDTH + GAME_CONFIG.KILL_ZONE_PADDING ||
          proj.y < -GAME_CONFIG.KILL_ZONE_PADDING ||
          proj.y > GAME_CONFIG.WORLD_HEIGHT + GAME_CONFIG.KILL_ZONE_PADDING
        ) {
          destroyed = true;
          break;
        }

        // Check platform collision
        const hitPlat = physics.pointHitsPlatform(proj.x, proj.y);
        if (hitPlat) {
          if (proj.isFreeze) {
            // Freeze the platform into slippery ice!
            physics.freezePlatform(hitPlat.def.id, 8000);
            destroyed = true;
            break;
          } else if (proj.isRocket || proj.isBlackhole) {
            this.explode(
              proj.x,
              proj.y,
              proj.ownerId,
              players,
              physics,
              events,
              now,
              proj.isBlackhole ? 'blackhole' : 'rocket'
            );
            destroyed = true;
            break;
          } else if (proj.isSnake) {
            // Snakes hop along platforms toward the closest target and bounce off walls
            const b = hitPlat.body.bounds;
            const hitTop = proj.vy >= 0 && Math.abs(proj.y - b.min.y) < 16;
            const hitBottom = proj.vy < 0 && Math.abs(proj.y - b.max.y) < 16;
            if (hitTop) {
              proj.y = b.min.y - 3;
              proj.vy = -(6.2 + Math.random() * 2.4);
              if (nearestSnakeTarget && nearestSnakeTarget.body) {
                const dx = nearestSnakeTarget.body.position.x - proj.x;
                if (Math.abs(dx) > 4) {
                  proj.vx = Math.sign(dx) * (5.2 + Math.random() * 2.2);
                }
              }
            } else if (hitBottom) {
              proj.y = b.max.y + 3;
              proj.vy = Math.abs(proj.vy) * 0.5;
            } else {
              proj.vx = -proj.vx * 0.72;
              proj.x += Math.sign(proj.vx || 1) * 6;
            }
            continue;
          } else if (proj.bouncesLeft > 0) {
            // Ricochet! (Banana gun, grenades, and sawblades!)
            proj.bouncesLeft -= 1;
            const b = hitPlat.body.bounds;
            const nearTopOrBottom =
              Math.abs(proj.y - b.min.y) < 12 || Math.abs(proj.y - b.max.y) < 12;
            const damp = proj.isSaw ? 0.96 : proj.isGrenade ? 0.72 : 0.85;
            if (nearTopOrBottom) {
              proj.vy = -proj.vy * damp;
              proj.y += Math.sign(proj.vy) * 6;
            } else {
              proj.vx = -proj.vx * damp;
              proj.x += Math.sign(proj.vx) * 6;
            }
            continue;
          } else if (proj.isGrenade) {
            this.explode(proj.x, proj.y, proj.ownerId, players, physics, events, now, 'grenade_launcher');
            destroyed = true;
            break;
          } else if (hitPlat.def.type === 'bridge') {
            const bridgeDmg = proj.isFlame ? 14 : proj.damage * 0.45;
            if (physics.damageBridge(hitPlat.def.id, bridgeDmg)) {
              events.push({
                type: 'bridge_break',
                x: hitPlat.body.position.x,
                y: hitPlat.body.position.y,
                width: hitPlat.def.width,
              });
            }
          }
          destroyed = true;
          break;
        }

        // Check player collision
        const ageMs = proj.maxLifeMs - proj.lifeMs;
        for (const target of players.values()) {
          if (!target.alive || !target.body) continue;
          if (target.id === proj.ownerId && !(proj.isSnake && ageMs >= 350)) continue;
          const b = target.body.bounds;
          const pad = proj.radius;
          if (
            proj.x >= b.min.x - pad &&
            proj.x <= b.max.x + pad &&
            proj.y >= b.min.y - pad &&
            proj.y <= b.max.y + pad
          ) {
            if (proj.isRocket || proj.isBlackhole || proj.isGrenade) {
              this.explode(
                proj.x,
                proj.y,
                proj.ownerId,
                players,
                physics,
                events,
                now,
                proj.isBlackhole ? 'blackhole' : proj.isGrenade ? 'grenade_launcher' : 'rocket'
              );
            } else {
              const attacker = players.get(proj.ownerId) ?? null;
              const vNorm = Math.hypot(proj.vx, proj.vy) || 1;
              const extraUp = proj.isBanana ? -13.5 : proj.isSnake ? -4.5 : -2.2;
              if (proj.isFlame) {
                target.burnTimer = Math.max(target.burnTimer, 2.6);
                target.frozenTimer = 0; // Fire melts ice!
              }
              if (proj.isFreeze) {
                target.burnTimer = 0; // Ice extinguishes fire!
                if (target.frozenTimer > 0) {
                  // Already frozen -> shatter knockback bonus!
                  this.applyDamage(
                    target,
                    attacker,
                    proj.damage * 1.4,
                    (proj.vx / vNorm) * 14,
                    -6,
                    proj.weapon,
                    events,
                    now
                  );
                } else {
                  target.frozenTimer = 2.3;
                  this.applyDamage(
                    target,
                    attacker,
                    proj.damage,
                    (proj.vx / vNorm) * proj.knockback,
                    -2,
                    proj.weapon,
                    events,
                    now
                  );
                }
              } else {
                this.applyDamage(
                  target,
                  attacker,
                  proj.damage,
                  (proj.vx / vNorm) * proj.knockback,
                  (proj.vy / vNorm) * proj.knockback + extraUp,
                  proj.weapon,
                  events,
                  now
                );
              }
            }
            destroyed = true;
            break;
          }
        }

        if (destroyed) break;
      }

      if (destroyed) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  public explode(
    x: number,
    y: number,
    ownerId: string,
    players: Map<string, ServerPlayer>,
    physics: PhysicsWorld,
    events: GameEvent[],
    now: number,
    weapon: 'rocket' | 'blackhole' | 'grenade_launcher' = 'rocket'
  ): void {
    const def = WEAPONS[weapon];
    const radius = def.explosionRadius ?? 135;
    const maxDamage = def.explosionDamage ?? 55;
    const maxKnockback = def.explosionKnockback ?? 22;
    const attacker = players.get(ownerId) ?? null;

    events.push({ type: 'explosion', x, y, radius });

    // Damage & launch players
    for (const target of players.values()) {
      if (!target.alive || !target.body) continue;
      const dx = target.body.position.x - x;
      const dy = target.body.position.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        const falloff = 1 - (dist / radius) * 0.7;
        const dirX = dist > 1 ? dx / dist : 0;
        const dirY = dist > 1 ? dy / dist : -1;
        const kb = maxKnockback * falloff;
        // Rocket jumping / self blast does slightly less self-damage
        const dmg = maxDamage * falloff * (target.id === ownerId ? 0.6 : 1);
        this.applyDamage(
          target,
          attacker,
          dmg,
          dirX * kb,
          dirY * kb - 5.5 * falloff,
          'rocket',
          events,
          now
        );
      }
    }

    // Damage bridge segments in blast radius
    for (const plat of physics.platforms.values()) {
      if (plat.def.type !== 'bridge' || plat.collapsed) continue;
      const dx = plat.body.position.x - x;
      const dy = plat.body.position.y - y;
      if (Math.hypot(dx, dy) <= radius + plat.def.width * 0.45) {
        if (physics.damageBridge(plat.def.id, 65)) {
          events.push({
            type: 'bridge_break',
            x: plat.body.position.x,
            y: plat.body.position.y,
            width: plat.def.width,
          });
        }
      }
    }
  }

  public applyDamage(
    target: ServerPlayer,
    attacker: ServerPlayer | null,
    rawDamage: number,
    kbX: number,
    kbY: number,
    weapon: WeaponId,
    events: GameEvent[],
    now: number
  ): void {
    if (!target.alive || !target.body) return;

    const blocked = target.blocking && target.blockStamina > 5;
    const damage = Math.round(
      rawDamage * (blocked ? GAME_CONFIG.BLOCK_DAMAGE_MULTIPLIER : 1)
    );
    const kbMult = blocked ? GAME_CONFIG.BLOCK_KNOCKBACK_MULTIPLIER : 1;

    if (blocked) {
      target.blockStamina = Math.max(0, target.blockStamina - rawDamage * 0.9);
    }

    target.hp = Math.max(0, target.hp - damage);
    target.hurtTimer = blocked ? 0.08 : 0.18;

    if (attacker && attacker.id !== target.id) {
      target.lastDamagerId = attacker.id;
      target.lastDamagedAt = now;
    }

    Matter.Body.setVelocity(target.body, {
      x: target.body.velocity.x + kbX * kbMult,
      y: target.body.velocity.y + kbY * kbMult,
    });

    events.push({
      type: 'hit',
      x: target.body.position.x,
      y: target.body.position.y - 6,
      damage,
      weapon,
      blocked,
      attackerId: attacker?.id ?? '',
      targetId: target.id,
    });
  }

  public getProjectileSnapshots(): ProjectileSnapshot[] {
    return this.projectiles.map((p) => ({
      id: p.id,
      ownerId: p.ownerId,
      weapon: p.weapon,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round(p.vx * 10) / 10,
      vy: Math.round(p.vy * 10) / 10,
      radius: p.radius,
      isRocket: p.isRocket,
      isBlackhole: p.isBlackhole,
      isBanana: p.isBanana,
      isFlame: p.isFlame,
      isSnake: p.isSnake,
      isFreeze: p.isFreeze,
      isGrenade: p.isGrenade,
      isSaw: p.isSaw,
      isThrownWeapon: p.isThrownWeapon,
      rotation: Math.round(p.rotation * 100) / 100,
    }));
  }
}
