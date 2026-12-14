import Matter from 'matter-js';
import { GAME_CONFIG } from '../shared/config.js';
import type { MapDefinition, PlatformDef } from '../shared/maps.js';
import type { PlatformSnapshot, RagdollSnapshot, RagdollLimbSnapshot } from '../shared/types.js';

export const COLLISION_CATEGORIES = {
  PLATFORM: 0x0001,
  PLAYER: 0x0002,
  PICKUP: 0x0004,
  RAGDOLL: 0x0008,
} as const;

export interface PlatformEntity {
  def: PlatformDef;
  body: Matter.Body;
  hp: number;
  maxHp: number;
  collapsed: boolean;
  collapseTimer: number;
  frozenTimer: number; // >0 turns any platform into slippery ice!
  originX: number;
  originY: number;
  deltaX: number;
  deltaY: number;
}

export interface RagdollEntity {
  id: string;
  color: string;
  composite: Matter.Composite;
  limbs: {
    body: Matter.Body;
    length: number;
    kind: 'head' | 'torso' | 'arm' | 'leg';
  }[];
  createdAt: number;
}

export class PhysicsWorld {
  public engine: Matter.Engine;
  public platforms: Map<string, PlatformEntity> = new Map();
  public playerBodies: Map<string, Matter.Body> = new Map();
  public pickupBodies: Map<string, Matter.Body> = new Map();
  public ragdolls: RagdollEntity[] = [];
  private elapsedMs = 0;

  constructor() {
    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: GAME_CONFIG.GRAVITY, scale: 0.001 },
    });
  }

  public reset(): void {
    Matter.World.clear(this.engine.world, false);
    Matter.Engine.clear(this.engine);
    this.platforms.clear();
    this.playerBodies.clear();
    this.pickupBodies.clear();
    this.ragdolls = [];
    this.elapsedMs = 0;
  }

  public loadMap(map: MapDefinition): void {
    this.reset();
    this.engine.gravity.y = GAME_CONFIG.GRAVITY * (map.gravityScale ?? 1.0);
    for (const def of map.platforms) {
      const body = Matter.Bodies.rectangle(def.x, def.y, def.width, def.height, {
        isStatic: true,
        angle: def.angle ?? 0,
        friction: def.type === 'ice' ? 0.01 : 0.4,
        restitution: 0.05,
        label: `platform:${def.id}`,
        collisionFilter: {
          category: COLLISION_CATEGORIES.PLATFORM,
          mask:
            COLLISION_CATEGORIES.PLAYER |
            COLLISION_CATEGORIES.PICKUP |
            COLLISION_CATEGORIES.RAGDOLL,
        },
      });
      Matter.Composite.add(this.engine.world, body);
      const maxHp = def.hp ?? 100;
      this.platforms.set(def.id, {
        def,
        body,
        hp: maxHp,
        maxHp,
        collapsed: false,
        collapseTimer: 0,
        frozenTimer: 0,
        originX: def.x,
        originY: def.y,
        deltaX: 0,
        deltaY: 0,
      });
    }
  }

  public createPlayerBody(playerId: string, x: number, y: number): Matter.Body {
    const body = Matter.Bodies.rectangle(
      x,
      y,
      GAME_CONFIG.PLAYER_WIDTH,
      GAME_CONFIG.PLAYER_HEIGHT,
      {
        inertia: Infinity, // stay upright
        friction: 0,
        frictionStatic: 0,
        frictionAir: 0.012,
        restitution: 0.05,
        density: 0.0025,
        label: `player:${playerId}`,
        collisionFilter: {
          category: COLLISION_CATEGORIES.PLAYER,
          mask: COLLISION_CATEGORIES.PLATFORM | COLLISION_CATEGORIES.PLAYER,
        },
      }
    );
    Matter.Composite.add(this.engine.world, body);
    this.playerBodies.set(playerId, body);
    return body;
  }

  public removePlayerBody(playerId: string): void {
    const body = this.playerBodies.get(playerId);
    if (body) {
      Matter.Composite.remove(this.engine.world, body);
      this.playerBodies.delete(playerId);
    }
  }

  public createPickupBody(pickupId: string, x: number, y: number): Matter.Body {
    const body = Matter.Bodies.rectangle(x, y, 30, 14, {
      friction: 0.5,
      frictionAir: 0.02,
      restitution: 0.35,
      density: 0.001,
      label: `pickup:${pickupId}`,
      collisionFilter: {
        category: COLLISION_CATEGORIES.PICKUP,
        mask: COLLISION_CATEGORIES.PLATFORM,
      },
    });
    Matter.Composite.add(this.engine.world, body);
    this.pickupBodies.set(pickupId, body);
    return body;
  }

  public removePickupBody(pickupId: string): void {
    const body = this.pickupBodies.get(pickupId);
    if (body) {
      Matter.Composite.remove(this.engine.world, body);
      this.pickupBodies.delete(pickupId);
    }
  }

  public getStandingPlatform(playerBody: Matter.Body): PlatformEntity | null {
    const bounds = playerBody.bounds;
    const footRegion = {
      min: { x: bounds.min.x + 3, y: bounds.max.y - 2 },
      max: { x: bounds.max.x - 3, y: bounds.max.y + 6 },
    };

    for (const plat of this.platforms.values()) {
      if (plat.collapsed) continue;
      if (Matter.Bounds.overlaps(footRegion, plat.body.bounds)) {
        // Ensure player feet are near the top of the platform and not rising fast
        if (playerBody.velocity.y >= -1.5 && bounds.max.y <= plat.body.bounds.min.y + 16) {
          return plat;
        }
      }
    }
    return null;
  }

  public getWallTouch(playerBody: Matter.Body): -1 | 0 | 1 {
    const b = playerBody.bounds;
    const leftRegion = {
      min: { x: b.min.x - 5, y: b.min.y + 8 },
      max: { x: b.min.x + 1, y: b.max.y - 8 },
    };
    const rightRegion = {
      min: { x: b.max.x - 1, y: b.min.y + 8 },
      max: { x: b.max.x + 5, y: b.max.y - 8 },
    };

    for (const plat of this.platforms.values()) {
      if (plat.collapsed) continue;
      if (Matter.Bounds.overlaps(leftRegion, plat.body.bounds)) return -1;
      if (Matter.Bounds.overlaps(rightRegion, plat.body.bounds)) return 1;
    }
    return 0;
  }

  public freezePlatform(platformId: string, durationMs = 7500): void {
    const plat = this.platforms.get(platformId);
    if (!plat || plat.collapsed) return;
    plat.frozenTimer = Math.max(plat.frozenTimer, durationMs);
  }

  public damageBridge(platformId: string, amount: number): boolean {
    const plat = this.platforms.get(platformId);
    if (!plat || plat.def.type !== 'bridge' || plat.collapsed) return false;

    plat.hp = Math.max(0, plat.hp - amount);
    if (plat.hp <= 0) {
      plat.collapsed = true;
      plat.collapseTimer = 1800;
      Matter.Body.setStatic(plat.body, false);
      Matter.Body.setAngularVelocity(plat.body, (Math.random() - 0.5) * 0.12);
      Matter.Body.setVelocity(plat.body, { x: (Math.random() - 0.5) * 2, y: 2 });
      plat.body.collisionFilter.mask = 0; // falls cleanly out of the world
      return true;
    }
    return false;
  }

  public createRagdoll(
    id: string,
    color: string,
    x: number,
    y: number,
    vx: number,
    vy: number
  ): void {
    const composite = Matter.Composite.create();
    const filter = {
      group: Matter.Body.nextGroup(true),
      category: COLLISION_CATEGORIES.RAGDOLL,
      mask: COLLISION_CATEGORIES.PLATFORM,
    };

    const head = Matter.Bodies.circle(x, y - 22, 8, {
      restitution: 0.45,
      friction: 0.3,
      collisionFilter: filter,
    });
    const torso = Matter.Bodies.rectangle(x, y - 4, 8, 22, {
      restitution: 0.3,
      friction: 0.4,
      collisionFilter: filter,
    });
    const leftArm = Matter.Bodies.rectangle(x - 10, y - 8, 16, 5, {
      restitution: 0.3,
      collisionFilter: filter,
    });
    const rightArm = Matter.Bodies.rectangle(x + 10, y - 8, 16, 5, {
      restitution: 0.3,
      collisionFilter: filter,
    });
    const leftLeg = Matter.Bodies.rectangle(x - 5, y + 16, 6, 20, {
      restitution: 0.3,
      collisionFilter: filter,
    });
    const rightLeg = Matter.Bodies.rectangle(x + 5, y + 16, 6, 20, {
      restitution: 0.3,
      collisionFilter: filter,
    });

    const parts = [head, torso, leftArm, rightArm, leftLeg, rightLeg];
    for (const part of parts) {
      Matter.Body.setVelocity(part, {
        x: vx + (Math.random() - 0.5) * 5,
        y: vy - 2 + (Math.random() - 0.5) * 4,
      });
      Matter.Body.setAngularVelocity(part, (Math.random() - 0.5) * 0.35);
    }

    const constraints = [
      Matter.Constraint.create({
        bodyA: head,
        pointA: { x: 0, y: 8 },
        bodyB: torso,
        pointB: { x: 0, y: -11 },
        stiffness: 0.65,
        length: 2,
      }),
      Matter.Constraint.create({
        bodyA: torso,
        pointA: { x: -3, y: -9 },
        bodyB: leftArm,
        pointB: { x: 7, y: 0 },
        stiffness: 0.6,
        length: 1,
      }),
      Matter.Constraint.create({
        bodyA: torso,
        pointA: { x: 3, y: -9 },
        bodyB: rightArm,
        pointB: { x: -7, y: 0 },
        stiffness: 0.6,
        length: 1,
      }),
      Matter.Constraint.create({
        bodyA: torso,
        pointA: { x: -3, y: 10 },
        bodyB: leftLeg,
        pointB: { x: 0, y: -9 },
        stiffness: 0.6,
        length: 1,
      }),
      Matter.Constraint.create({
        bodyA: torso,
        pointA: { x: 3, y: 10 },
        bodyB: rightLeg,
        pointB: { x: 0, y: -9 },
        stiffness: 0.6,
        length: 1,
      }),
    ];

    Matter.Composite.add(composite, [...parts, ...constraints]);
    Matter.Composite.add(this.engine.world, composite);

    this.ragdolls.push({
      id,
      color,
      composite,
      limbs: [
        { body: head, length: 16, kind: 'head' },
        { body: torso, length: 22, kind: 'torso' },
        { body: leftArm, length: 16, kind: 'arm' },
        { body: rightArm, length: 16, kind: 'arm' },
        { body: leftLeg, length: 20, kind: 'leg' },
        { body: rightLeg, length: 20, kind: 'leg' },
      ],
      createdAt: Date.now(),
    });
  }

  public step(dtMs: number): void {
    this.elapsedMs += dtMs;
    const tSec = this.elapsedMs / 1000;

    // Move oscillating platforms and carry any standing players/pickups along
    for (const plat of this.platforms.values()) {
      if (plat.collapsed || !plat.def.moveAxis || !plat.def.moveRange || !plat.def.moveSpeed) {
        plat.deltaX = 0;
        plat.deltaY = 0;
        continue;
      }
      const phase = tSec * plat.def.moveSpeed + (plat.def.movePhase ?? 0);
      const offset = Math.sin(phase) * plat.def.moveRange;
      const targetX = plat.def.moveAxis === 'x' ? plat.originX + offset : plat.originX;
      const targetY = plat.def.moveAxis === 'y' ? plat.originY + offset : plat.originY;
      plat.deltaX = targetX - plat.body.position.x;
      plat.deltaY = targetY - plat.body.position.y;

      if (plat.deltaX !== 0 || plat.deltaY !== 0) {
        for (const pBody of this.playerBodies.values()) {
          if (this.getStandingPlatform(pBody) === plat) {
            Matter.Body.translate(pBody, { x: plat.deltaX, y: plat.deltaY });
          }
        }
        for (const pkBody of this.pickupBodies.values()) {
          if (this.getStandingPlatform(pkBody) === plat) {
            Matter.Body.translate(pkBody, { x: plat.deltaX, y: plat.deltaY });
          }
        }
        Matter.Body.setPosition(plat.body, { x: targetX, y: targetY });
      }
    }

    Matter.Engine.update(this.engine, dtMs);

    // Clean up fallen bridge segments & decay frozen platform timers
    for (const [id, plat] of this.platforms.entries()) {
      if (plat.frozenTimer > 0) {
        plat.frozenTimer = Math.max(0, plat.frozenTimer - dtMs);
      }
      if (plat.collapsed) {
        plat.collapseTimer -= dtMs;
        if (plat.collapseTimer <= 0) {
          Matter.Composite.remove(this.engine.world, plat.body);
          this.platforms.delete(id);
        }
      }
    }

    // Prune old ragdolls
    const now = Date.now();
    this.ragdolls = this.ragdolls.filter((rag) => {
      if (now - rag.createdAt > 7000) {
        Matter.Composite.remove(this.engine.world, rag.composite);
        return false;
      }
      return true;
    });
  }

  public getPlatformSnapshots(): PlatformSnapshot[] {
    const out: PlatformSnapshot[] = [];
    for (const plat of this.platforms.values()) {
      out.push({
        id: plat.def.id,
        x: Math.round(plat.body.position.x * 10) / 10,
        y: Math.round(plat.body.position.y * 10) / 10,
        width: plat.def.width,
        height: plat.def.height,
        angle: Math.round(plat.body.angle * 1000) / 1000,
        type: plat.frozenTimer > 0 ? 'ice' : plat.def.type,
        hp: plat.def.type === 'bridge' ? Math.round(plat.hp) : undefined,
        maxHp: plat.def.type === 'bridge' ? plat.maxHp : undefined,
        collapsed: plat.collapsed,
        frozen: plat.frozenTimer > 0,
        conveyorSpeed: plat.def.conveyorSpeed,
        moveAxis: plat.def.moveAxis,
        moveRange: plat.def.moveRange,
        originX: plat.originX,
        originY: plat.originY,
      });
    }
    return out;
  }

  public getRagdollSnapshots(): RagdollSnapshot[] {
    return this.ragdolls.map((rag) => ({
      id: rag.id,
      color: rag.color,
      limbs: rag.limbs.map(
        (l): RagdollLimbSnapshot => ({
          x: Math.round(l.body.position.x * 10) / 10,
          y: Math.round(l.body.position.y * 10) / 10,
          angle: Math.round(l.body.angle * 100) / 100,
          length: l.length,
          kind: l.kind,
        })
      ),
    }));
  }

  public pointHitsPlatform(x: number, y: number): PlatformEntity | null {
    for (const plat of this.platforms.values()) {
      if (plat.collapsed) continue;
      if (
        x >= plat.body.bounds.min.x &&
        x <= plat.body.bounds.max.x &&
        y >= plat.body.bounds.min.y &&
        y <= plat.body.bounds.max.y
      ) {
        return plat;
      }
    }
    return null;
  }
}
