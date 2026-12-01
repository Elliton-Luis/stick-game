import { SoundEngine } from './audio.js';
import { InputManager } from './input.js';
import { NetworkClient } from './network.js';
import { GameRenderer } from './renderer.js';
import { UIController } from './ui.js';
import type { RoomState } from '../shared/types.js';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const sound = new SoundEngine();
const renderer = new GameRenderer(canvas, sound);
const network = new NetworkClient();
const input = new InputManager(canvas, () => sound.unlock());

let currentRoomState: RoomState | null = null;

const ui = new UIController({
  onCreateRoom: async (name) => {
    sound.unlock();
    const res = await network.createRoom(name);
    if (!res.ok) ui.showMenuError(res.error ?? 'Erro ao criar sala.');
  },
  onJoinRoom: async (code, name) => {
    sound.unlock();
    const res = await network.joinRoom(code, name);
    if (!res.ok) ui.showMenuError(res.error ?? 'Erro ao entrar na sala.');
  },
  onLeaveRoom: () => {
    network.leaveRoom();
    currentRoomState = null;
    input.enabled = false;
  },
  onToggleReady: () => network.toggleReady(),
  onStartGame: async () => {
    const res = await network.startGame();
    if (!res.ok && res.error) ui.showLobbyError(res.error);
  },
  onAddBot: async () => {
    const res = await network.addBot();
    if (!res.ok && res.error) ui.showLobbyError(res.error);
  },
  onRemoveBot: () => network.removeBot(),
  onSelectMap: (mapId) => network.selectMap(mapId),
  onRematch: () => network.rematch(),
  onToggleMute: () => {
    sound.muted = !sound.muted;
    return sound.muted;
  },
});

network.onConnectionChange = (connected) => {
  ui.setConnectionStatus(connected);
};

network.onRoomState = (state) => {
  currentRoomState = state;
  input.enabled = state.phase !== 'lobby';
  ui.updateRoomState(state, network.playerId);
};

network.onEvents = (events) => {
  renderer.processEvents(events);
};

window.addEventListener('resize', () => renderer.resize());

// Send inputs at ~60 Hz while in a match
let lastFrameTime = performance.now();
let lastInputSendTime = 0;

function gameLoop(now: number): void {
  const dtSec = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  const snapshot = network.getInterpolatedSnapshot();

  if (snapshot && currentRoomState && currentRoomState.phase !== 'lobby') {
    const localPlayer = snapshot.players.find((p) => p.id === network.playerId);

    // Compute aim angle from local player to mouse cursor
    let aimAngle = localPlayer?.aimAngle ?? 0;
    if (localPlayer && localPlayer.alive) {
      const worldMouse = renderer.screenToWorld(input.mouseScreenX, input.mouseScreenY);
      aimAngle = Math.atan2(worldMouse.y - (localPlayer.y - 6), worldMouse.x - localPlayer.x);
    }

    if (now - lastInputSendTime >= 16) {
      lastInputSendTime = now;
      network.sendInput(input.getInput(aimAngle));
    }

    renderer.render(snapshot, network.playerId, dtSec);
    ui.updateHUD(
      snapshot,
      network.playerId,
      currentRoomState.hostId === network.playerId,
      renderer.killFeed
    );
  } else {
    renderer.render(null, null, dtSec);
  }

  requestAnimationFrame(gameLoop);
}

requestAnimationFrame(gameLoop);
