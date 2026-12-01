import type { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../shared/types.js';
import { GameRoom } from './game.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private rooms: Map<string, GameRoom> = new Map();
  private playerToRoom: Map<string, string> = new Map();
  private io: Server<ClientToServerEvents, ServerToClientEvents>;

  constructor(io: Server<ClientToServerEvents, ServerToClientEvents>) {
    this.io = io;
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  public createRoom(socketId: string, playerName: string): GameRoom {
    // Leave any previous room first
    this.leaveRoom(socketId);

    const code = this.generateCode();
    const room = new GameRoom(
      code,
      socketId,
      (state) => this.io.to(code).emit('room_state', state),
      (snapshot) => this.io.to(code).volatile.emit('game_snapshot', snapshot)
    );

    this.rooms.set(code, room);
    this.playerToRoom.set(socketId, code);
    room.addPlayer(socketId, playerName);
    return room;
  }

  public joinRoom(
    socketId: string,
    rawCode: string,
    playerName: string
  ): { ok: boolean; room?: GameRoom; error?: string } {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: 'Sala não encontrada. Verifique o código.' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Esta partida já está em andamento.' };
    }

    this.leaveRoom(socketId);

    const added = room.addPlayer(socketId, playerName);
    if (!added) {
      return { ok: false, error: 'A sala está cheia (máximo 8 jogadores).' };
    }

    this.playerToRoom.set(socketId, code);
    return { ok: true, room };
  }

  public leaveRoom(socketId: string): string | null {
    const code = this.playerToRoom.get(socketId);
    if (!code) return null;

    this.playerToRoom.delete(socketId);
    const room = this.rooms.get(code);
    if (room) {
      room.removePlayer(socketId);
      if (!room.hasHumanPlayers()) {
        room.stopLoop();
        this.rooms.delete(code);
      }
    }
    return code;
  }

  public getRoomByPlayer(socketId: string): GameRoom | undefined {
    const code = this.playerToRoom.get(socketId);
    return code ? this.rooms.get(code) : undefined;
  }

  public getStats(): { rooms: number; players: number } {
    let players = 0;
    for (const room of this.rooms.values()) {
      players += room.players.size;
    }
    return { rooms: this.rooms.size, players };
  }
}
