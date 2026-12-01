import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../shared/types.js';
import { RoomManager } from './rooms.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const app = express();
const httpServer = http.createServer(app);

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const roomManager = new RoomManager(io);

// Health check endpoint for Render
app.get('/health', (_req, res) => {
  const stats = roomManager.getStats();
  res.status(200).json({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    rooms: stats.rooms,
    players: stats.players,
  });
});

// Serve compiled frontend static files in production
const clientDistPath = path.resolve(__dirname, '../../client');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

io.on('connection', (socket) => {
  socket.on('create_room', ({ name }, cb) => {
    const room = roomManager.createRoom(socket.id, name);
    socket.join(room.code);
    cb({ ok: true, code: room.code, playerId: socket.id });
    socket.emit('room_state', room.getRoomState());
  });

  socket.on('join_room', ({ code, name }, cb) => {
    const result = roomManager.joinRoom(socket.id, code, name);
    if (!result.ok || !result.room) {
      cb({ ok: false, error: result.error });
      return;
    }
    socket.join(result.room.code);
    cb({ ok: true, code: result.room.code, playerId: socket.id });
    io.to(result.room.code).emit('room_state', result.room.getRoomState());
  });

  socket.on('leave_room', () => {
    const code = roomManager.leaveRoom(socket.id);
    if (code) {
      socket.leave(code);
    }
  });

  socket.on('toggle_ready', () => {
    const room = roomManager.getRoomByPlayer(socket.id);
    room?.toggleReady(socket.id);
  });

  socket.on('select_map', (mapId) => {
    const room = roomManager.getRoomByPlayer(socket.id);
    if (room && room.hostId === socket.id) {
      room.setPreferredMap(mapId);
    }
  });

  socket.on('add_bot', (cb) => {
    const room = roomManager.getRoomByPlayer(socket.id);
    if (!room) {
      cb?.({ ok: false, error: 'Sala não encontrada.' });
      return;
    }
    if (room.hostId !== socket.id) {
      cb?.({ ok: false, error: 'Apenas o anfitrião pode adicionar bots.' });
      return;
    }
    const bot = room.addBot();
    if (!bot) {
      cb?.({ ok: false, error: 'Sala cheia ou partida já iniciada.' });
      return;
    }
    cb?.({ ok: true });
  });

  socket.on('remove_bot', () => {
    const room = roomManager.getRoomByPlayer(socket.id);
    if (room && room.hostId === socket.id) {
      room.removeLastBot();
    }
  });

  socket.on('start_game', (cb) => {
    const room = roomManager.getRoomByPlayer(socket.id);
    if (!room) {
      cb?.({ ok: false, error: 'Sala não encontrada.' });
      return;
    }
    const res = room.startGame(socket.id);
    cb?.(res);
  });

  socket.on('rematch', () => {
    const room = roomManager.getRoomByPlayer(socket.id);
    room?.rematch(socket.id);
  });

  socket.on('player_input', (input) => {
    const room = roomManager.getRoomByPlayer(socket.id);
    room?.setInput(socket.id, input);
  });

  socket.on('ping_check', (sentAt, cb) => {
    cb(sentAt);
  });

  socket.on('disconnect', () => {
    const code = roomManager.leaveRoom(socket.id);
    if (code) {
      socket.leave(code);
    }
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(`Stick Chaos server listening on http://${HOST}:${PORT}`);
});
