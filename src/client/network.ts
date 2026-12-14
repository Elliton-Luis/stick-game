import Peer, { type DataConnection } from 'peerjs';
import { GameRoom } from '../server/game.js';
import type {
  GameSnapshot,
  MapId,
  PlayerInput,
  RoomState,
} from '../shared/types.js';

interface TimedSnapshot {
  receivedAt: number;
  snapshot: GameSnapshot;
}

type CtrlMsg =
  | { type: 'join'; name: string }
  | { type: 'join_ack'; ok: boolean; code?: string; playerId?: string; error?: string }
  | { type: 'room_state'; state: RoomState }
  | { type: 'toggle_ready' }
  | { type: 'leave' }
  | { type: 'ping'; sentAt: number }
  | { type: 'pong'; sentAt: number };

type UdpMsg =
  | { type: 'input'; input: PlayerInput }
  | { type: 'snapshot'; snapshot: GameSnapshot };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'stick-chaos-v1-';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export class NetworkClient {
  private peer: Peer | null = null;
  private hostRoom: GameRoom | null = null;
  private peerCtrlConns: Map<string, DataConnection> = new Map();
  private peerUdpConns: Map<string, DataConnection> = new Map();

  // Guest connections to host
  private hostCtrlConn: DataConnection | null = null;
  private hostUdpConn: DataConnection | null = null;

  public playerId: string | null = null;
  public roomCode: string | null = null;
  public isHost = false;
  public isLocal = false;
  public localPlayer2Id: string | null = null;
  public connected = true;
  public pingMs = 0;

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private snapshotBuffer: TimedSnapshot[] = [];
  private readonly interpDelayMs = 24;

  public onRoomState: ((state: RoomState) => void) | null = null;
  public onEvents: ((events: GameSnapshot['events']) => void) | null = null;
  public onSnapshot: ((snapshot: GameSnapshot) => void) | null = null;
  public onConnectionChange: ((connected: boolean) => void) | null = null;

  constructor() {
    // Pure P2P: ready immediately with zero server cold-start!
    queueMicrotask(() => this.onConnectionChange?.(true));
  }

  private cleanup(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.hostRoom) {
      this.hostRoom.stopLoop();
      this.hostRoom = null;
    }
    for (const c of this.peerCtrlConns.values()) c.close();
    for (const c of this.peerUdpConns.values()) c.close();
    this.peerCtrlConns.clear();
    this.peerUdpConns.clear();

    this.hostCtrlConn?.close();
    this.hostUdpConn?.close();
    this.hostCtrlConn = null;
    this.hostUdpConn = null;

    this.peer?.destroy();
    this.peer = null;
    this.roomCode = null;
    this.playerId = null;
    this.isHost = false;
    this.isLocal = false;
    this.localPlayer2Id = null;
    this.pingMs = 0;
    this.snapshotBuffer = [];
  }

  public createLocalRoom(name: string): { ok: boolean; code: string } {
    this.cleanup();

    const code = 'LOCAL';
    const p1Id = 'local_p1';

    this.isHost = true;
    this.isLocal = true;
    this.roomCode = code;
    this.playerId = p1Id;
    this.pingMs = 0;

    const room = new GameRoom(
      code,
      p1Id,
      (state) => {
        this.onRoomState?.(state);
      },
      (snapshot) => {
        this.handleIncomingSnapshot(snapshot);
      }
    );

    this.hostRoom = room;
    const savedColor = localStorage.getItem('stick_chaos_color') ?? undefined;
    room.addPlayer(p1Id, name, false, savedColor);
    return { ok: true, code };
  }

  public addLocalPlayer2(name?: string, color?: string): { ok: boolean; error?: string } {
    if (!this.isLocal || !this.hostRoom) {
      return { ok: false, error: 'Disponível apenas no Modo Local.' };
    }
    if (this.localPlayer2Id) {
      return { ok: false, error: 'Jogador 2 já está na sala.' };
    }
    if (this.hostRoom.phase !== 'lobby') {
      return { ok: false, error: 'A partida já começou.' };
    }
    const p2Id = 'local_p2';
    const p2Name = name ?? localStorage.getItem('stick_chaos_p2_name') ?? 'Jogador 2';
    const p2Color = color ?? localStorage.getItem('stick_chaos_p2_color') ?? undefined;
    const added = this.hostRoom.addPlayer(p2Id, p2Name, false, p2Color);
    if (!added) {
      return { ok: false, error: 'Sala cheia (máximo 8 jogadores).' };
    }
    this.localPlayer2Id = p2Id;
    return { ok: true };
  }

  public updateLocalPlayerProfile(playerId: string, updates: { name?: string; color?: string }): void {
    if (!this.isLocal || !this.hostRoom) return;
    this.hostRoom.updatePlayerProfile(playerId, updates);
    if (playerId === this.playerId) {
      if (updates.name !== undefined) localStorage.setItem('stick_chaos_name', updates.name.trim().slice(0, 16) || 'Stickman');
      if (updates.color !== undefined) localStorage.setItem('stick_chaos_color', updates.color);
    } else if (playerId === this.localPlayer2Id) {
      if (updates.name !== undefined) localStorage.setItem('stick_chaos_p2_name', updates.name.trim().slice(0, 16) || 'Jogador 2');
      if (updates.color !== undefined) localStorage.setItem('stick_chaos_p2_color', updates.color);
    }
  }

  public removeLocalPlayer2(): void {
    if (!this.isLocal || !this.hostRoom || !this.localPlayer2Id) return;
    if (this.hostRoom.phase !== 'lobby') return;
    this.hostRoom.removePlayer(this.localPlayer2Id);
    this.localPlayer2Id = null;
  }

  public createRoom(name: string): Promise<{ ok: boolean; code?: string; error?: string }> {
    this.cleanup();

    return new Promise((resolve) => {
      const code = generateRoomCode();
      const hostPeerId = `${PEER_PREFIX}${code}`;
      const peer = new Peer(hostPeerId, { config: RTC_CONFIG });
      this.peer = peer;

      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.cleanup();
          resolve({ ok: false, error: 'Tempo esgotado ao criar sala P2P. Tente novamente.' });
        }
      }, 10000);

      peer.on('open', (id) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);

        this.isHost = true;
        this.roomCode = code;
        this.playerId = id;
        this.pingMs = 0;

        const room = new GameRoom(
          code,
          id,
          (state) => {
            this.onRoomState?.(state);
            const msg: CtrlMsg = { type: 'room_state', state };
            for (const conn of this.peerCtrlConns.values()) {
              if (conn.open) conn.send(msg);
            }
          },
          (snapshot) => {
            this.handleIncomingSnapshot(snapshot);
            const msg: UdpMsg = { type: 'snapshot', snapshot };
            for (const [peerId, ctrlConn] of this.peerCtrlConns.entries()) {
              const udpConn = this.peerUdpConns.get(peerId);
              if (udpConn && udpConn.open) {
                udpConn.send(msg);
              } else if (ctrlConn.open) {
                ctrlConn.send(msg);
              }
            }
          }
        );

        this.hostRoom = room;
        room.addPlayer(id, name);
        this.setupHostPeerListeners(peer, room);
        resolve({ ok: true, code });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          this.cleanup();
          resolve({ ok: false, error: `Erro P2P: ${err.type || err.message}` });
        }
      });
    });
  }

  private setupHostPeerListeners(peer: Peer, room: GameRoom): void {
    peer.on('connection', (conn) => {
      const peerId = conn.peer;

      if (conn.label === 'udp') {
        this.peerUdpConns.set(peerId, conn);
        conn.on('data', (raw) => {
          const msg = raw as UdpMsg;
          if (msg && msg.type === 'input') {
            room.setInput(peerId, msg.input);
          }
        });
        conn.on('close', () => {
          this.peerUdpConns.delete(peerId);
        });
        return;
      }

      // Reliable control channel
      this.peerCtrlConns.set(peerId, conn);
      conn.on('data', (raw) => {
        const msg = raw as CtrlMsg | UdpMsg;
        if (!msg) return;

        if (msg.type === 'join') {
          if (room.phase !== 'lobby') {
            conn.send({
              type: 'join_ack',
              ok: false,
              error: 'Esta partida já está em andamento.',
            } satisfies CtrlMsg);
            return;
          }
          const added = room.addPlayer(peerId, msg.name);
          if (!added) {
            conn.send({
              type: 'join_ack',
              ok: false,
              error: 'A sala está cheia (máximo 8 jogadores).',
            } satisfies CtrlMsg);
            return;
          }
          conn.send({
            type: 'join_ack',
            ok: true,
            code: room.code,
            playerId: peerId,
          } satisfies CtrlMsg);
          conn.send({ type: 'room_state', state: room.getRoomState() } satisfies CtrlMsg);
        } else if (msg.type === 'toggle_ready') {
          room.toggleReady(peerId);
        } else if (msg.type === 'leave') {
          room.removePlayer(peerId);
          conn.close();
        } else if (msg.type === 'ping') {
          conn.send({ type: 'pong', sentAt: msg.sentAt } satisfies CtrlMsg);
        } else if (msg.type === 'input') {
          room.setInput(peerId, msg.input);
        }
      });

      conn.on('close', () => {
        this.peerCtrlConns.delete(peerId);
        this.peerUdpConns.delete(peerId);
        room.removePlayer(peerId);
      });
    });
  }

  public joinRoom(rawCode: string, name: string): Promise<{ ok: boolean; code?: string; error?: string }> {
    this.cleanup();
    const code = rawCode.trim().toUpperCase();
    const hostPeerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve) => {
      const peer = new Peer({ config: RTC_CONFIG });
      this.peer = peer;

      let settled = false;
      const fail = (error: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.cleanup();
        resolve({ ok: false, error });
      };

      const timeout = setTimeout(() => {
        fail('Sala não encontrada ou o anfitrião está atrás de um firewall restrito.');
      }, 10000);

      peer.on('open', (myId) => {
        this.playerId = myId;
        this.isHost = false;

        // 1. Reliable control channel
        const ctrl = peer.connect(hostPeerId, { label: 'ctrl', reliable: true });
        this.hostCtrlConn = ctrl;

        // 2. Unreliable, unordered WebRTC UDP channel for 0-head-of-line-blocking gameplay!
        const udp = peer.connect(hostPeerId, { label: 'udp', reliable: false });
        this.hostUdpConn = udp;

        ctrl.on('open', () => {
          ctrl.send({ type: 'join', name } satisfies CtrlMsg);
        });

        ctrl.on('data', (raw) => {
          const msg = raw as CtrlMsg | UdpMsg;
          if (!msg) return;

          if (msg.type === 'join_ack') {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (!msg.ok) {
              this.cleanup();
              resolve({ ok: false, error: msg.error ?? 'Não foi possível entrar na sala.' });
              return;
            }
            this.roomCode = code;
            this.playerId = msg.playerId ?? myId;
            this.startPingLoop();
            resolve({ ok: true, code });
          } else if (msg.type === 'room_state') {
            this.onRoomState?.(msg.state);
          } else if (msg.type === 'pong') {
            this.pingMs = Math.max(1, Math.round(performance.now() - msg.sentAt));
          } else if (msg.type === 'snapshot') {
            this.handleIncomingSnapshot(msg.snapshot);
          }
        });

        udp.on('data', (raw) => {
          const msg = raw as UdpMsg;
          if (msg && msg.type === 'snapshot') {
            this.handleIncomingSnapshot(msg.snapshot);
          }
        });

        ctrl.on('close', () => {
          if (!settled) {
            fail('Conexão com a sala encerrada.');
          } else {
            this.onConnectionChange?.(false);
          }
        });
      });

      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') {
          fail('Sala não encontrada. Verifique o código.');
        } else {
          fail(`Erro P2P: ${err.type || err.message}`);
        }
      });
    });
  }

  private startPingLoop(): void {
    const sendPing = () => {
      if (this.hostCtrlConn?.open) {
        this.hostCtrlConn.send({ type: 'ping', sentAt: performance.now() } satisfies CtrlMsg);
      }
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 2000);
  }

  private handleIncomingSnapshot(snapshot: GameSnapshot): void {
    // Drop out-of-order UDP snapshots!
    const last = this.snapshotBuffer[this.snapshotBuffer.length - 1];
    if (last && snapshot.tick <= last.snapshot.tick && snapshot.roundNumber === last.snapshot.roundNumber) {
      return;
    }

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
  }

  public leaveRoom(): void {
    if (!this.isHost && this.hostCtrlConn?.open) {
      this.hostCtrlConn.send({ type: 'leave' } satisfies CtrlMsg);
    }
    this.cleanup();
    this.onConnectionChange?.(true);
  }

  public toggleReady(): void {
    if (this.isHost && this.hostRoom && this.playerId) {
      this.hostRoom.toggleReady(this.playerId);
    } else if (this.hostCtrlConn?.open) {
      this.hostCtrlConn.send({ type: 'toggle_ready' } satisfies CtrlMsg);
    }
  }

  public selectMap(mapId: MapId | 'random'): void {
    if (this.isHost && this.hostRoom) {
      this.hostRoom.setPreferredMap(mapId);
    }
  }

  public async addBot(): Promise<{ ok: boolean; error?: string }> {
    if (!this.isHost || !this.hostRoom) {
      return { ok: false, error: 'Apenas o anfitrião pode adicionar bots.' };
    }
    const bot = this.hostRoom.addBot();
    return bot ? { ok: true } : { ok: false, error: 'Sala cheia ou partida já iniciada.' };
  }

  public removeBot(): void {
    if (this.isHost && this.hostRoom) {
      this.hostRoom.removeLastBot();
    }
  }

  public async startGame(): Promise<{ ok: boolean; error?: string }> {
    if (!this.isHost || !this.hostRoom || !this.playerId) {
      return { ok: false, error: 'Apenas o anfitrião pode iniciar a partida.' };
    }
    return this.hostRoom.startGame(this.playerId);
  }

  public rematch(): void {
    if (this.isHost && this.hostRoom && this.playerId) {
      this.hostRoom.rematch(this.playerId);
    }
  }

  public sendInput(input: PlayerInput): void {
    if (this.isHost && this.hostRoom && this.playerId) {
      // Host runs physics locally: 0ms latency!
      this.hostRoom.setInput(this.playerId, input);
      return;
    }
    const msg: UdpMsg = { type: 'input', input };
    if (this.hostUdpConn?.open) {
      this.hostUdpConn.send(msg);
    } else if (this.hostCtrlConn?.open) {
      this.hostCtrlConn.send(msg);
    }
  }

  public sendPlayer2Input(input: PlayerInput): void {
    if (this.isLocal && this.hostRoom && this.localPlayer2Id) {
      this.hostRoom.setInput(this.localPlayer2Id, input);
    }
  }

  public getLatestSnapshot(): GameSnapshot | null {
    const buf = this.snapshotBuffer;
    return buf.length > 0 ? buf[buf.length - 1].snapshot : null;
  }

  public getInterpolatedSnapshot(): GameSnapshot | null {
    const buf = this.snapshotBuffer;
    if (buf.length === 0) return null;
    // Host renders local simulation directly with zero artificial delay!
    if (this.isHost || buf.length === 1) return buf[buf.length - 1].snapshot;

    const renderTime = performance.now() - this.interpDelayMs;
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
