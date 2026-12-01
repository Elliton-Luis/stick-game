import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  GameSnapshot,
  MapId,
  PlayerInput,
  RoomState,
  ServerToClientEvents,
} from '../shared/types.js';

interface TimedSnapshot {
  receivedAt: number;
  snapshot: GameSnapshot;
}

export class NetworkClient {
  private socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  public playerId: string | null = null;
  public roomCode: string | null = null;
  public connected = false;
  public pingMs = 0;

  private snapshotBuffer: TimedSnapshot[] = [];
  private readonly interpDelayMs = 34;

  public onRoomState: ((state: RoomState) => void) | null = null;
  public onEvents: ((events: GameSnapshot['events']) => void) | null = null;
  public onSnapshot: ((snapshot: GameSnapshot) => void) | null = null;
  public onConnectionChange: ((connected: boolean) => void) | null = null;

  constructor() {
    this.socket = io({
      transports: ['websocket', 'polling'],
      upgrade: true,
      reconnectionAttempts: 10,
    });

    this.socket.on('connect', () => {
      this.connected = true;
      this.playerId = this.socket.id ?? null;
      this.onConnectionChange?.(true);
      this.measurePing();
    });

    setInterval(() => {
      if (this.connected) this.measurePing();
    }, 2500);

    this.socket.on('disconnect', () => {
      this.connected = false;
      this.onConnectionChange?.(false);
    });

    this.socket.on('room_state', (state) => {
      this.roomCode = state.code;
      this.onRoomState?.(state);
    });

    this.socket.on('game_snapshot', (snapshot) => {
      if (snapshot.events.length > 0) {
        this.onEvents?.(snapshot.events);
      }
      this.onSnapshot?.(snapshot);
      this.snapshotBuffer.push({
        receivedAt: performance.now(),
        snapshot,
      });
      if (this.snapshotBuffer.length > 8) {
        this.snapshotBuffer.shift();
      }
    });
  }

  public createRoom(name: string): Promise<{ ok: boolean; code?: string; error?: string }> {
    return new Promise((resolve) => {
      this.socket.emit('create_room', { name }, (res) => {
        if (res.ok && res.code) {
          this.roomCode = res.code;
          this.playerId = res.playerId ?? this.socket.id ?? null;
          this.snapshotBuffer = [];
        }
        resolve(res);
      });
    });
  }

  public joinRoom(code: string, name: string): Promise<{ ok: boolean; code?: string; error?: string }> {
    return new Promise((resolve) => {
      this.socket.emit('join_room', { code, name }, (res) => {
        if (res.ok && res.code) {
          this.roomCode = res.code;
          this.playerId = res.playerId ?? this.socket.id ?? null;
          this.snapshotBuffer = [];
        }
        resolve(res);
      });
    });
  }

  public leaveRoom(): void {
    this.socket.emit('leave_room');
    this.roomCode = null;
    this.snapshotBuffer = [];
  }

  public toggleReady(): void {
    this.socket.emit('toggle_ready');
  }

  public selectMap(mapId: MapId | 'random'): void {
    this.socket.emit('select_map', mapId);
  }

  public addBot(): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      this.socket.emit('add_bot', (res) => resolve(res));
    });
  }

  public removeBot(): void {
    this.socket.emit('remove_bot');
  }

  public startGame(): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      this.socket.emit('start_game', (res) => resolve(res));
    });
  }

  public rematch(): void {
    this.socket.emit('rematch');
  }

  private measurePing(): void {
    const sentAt = performance.now();
    this.socket.emit('ping_check', sentAt, (echoed) => {
      this.pingMs = Math.round(performance.now() - echoed);
    });
  }

  public sendInput(input: PlayerInput): void {
    if (!this.connected || !this.roomCode) return;
    this.socket.volatile.emit('player_input', input);
  }

  public getLatestSnapshot(): GameSnapshot | null {
    const buf = this.snapshotBuffer;
    return buf.length > 0 ? buf[buf.length - 1].snapshot : null;
  }

  public getInterpolatedSnapshot(): GameSnapshot | null {
    const buf = this.snapshotBuffer;
    if (buf.length === 0) return null;
    if (buf.length === 1) return buf[0].snapshot;

    const renderTime = performance.now() - this.interpDelayMs;

    // Find bracketing snapshots
    let prev = buf[0];
    let next = buf[buf.length - 1];

    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i].receivedAt <= renderTime && buf[i + 1].receivedAt >= renderTime) {
        prev = buf[i];
        next = buf[i + 1];
        break;
      }
    }

    if (renderTime >= next.receivedAt) {
      return next.snapshot;
    }

    const span = next.receivedAt - prev.receivedAt;
    const t = span > 0 ? Math.max(0, Math.min(1, (renderTime - prev.receivedAt) / span)) : 1;

    // Interpolate players smoothly
    const prevPlayers = new Map(prev.snapshot.players.map((p) => [p.id, p]));
    const interpPlayers = next.snapshot.players.map((np) => {
      const pp = prevPlayers.get(np.id);
      if (!pp || !pp.alive || !np.alive) return np;
      return {
        ...np,
        x: pp.x + (np.x - pp.x) * t,
        y: pp.y + (np.y - pp.y) * t,
      };
    });

    // Interpolate projectiles
    const prevProjs = new Map(prev.snapshot.projectiles.map((p) => [p.id, p]));
    const interpProjs = next.snapshot.projectiles.map((np) => {
      const pp = prevProjs.get(np.id);
      if (!pp) return np;
      return {
        ...np,
        x: pp.x + (np.x - pp.x) * t,
        y: pp.y + (np.y - pp.y) * t,
      };
    });

    // Interpolate pickups
    const prevPickups = new Map(prev.snapshot.pickups.map((p) => [p.id, p]));
    const interpPickups = next.snapshot.pickups.map((np) => {
      const pp = prevPickups.get(np.id);
      if (!pp) return np;
      return {
        ...np,
        x: pp.x + (np.x - pp.x) * t,
        y: pp.y + (np.y - pp.y) * t,
      };
    });

    return {
      ...next.snapshot,
      players: interpPlayers,
      projectiles: interpProjs,
      pickups: interpPickups,
    };
  }
}
