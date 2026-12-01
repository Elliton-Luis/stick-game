import { SoundEngine } from './audio.js';
import { InputManager } from './input.js';
import { NetworkClient } from './network.js';
import { LocalPredictor } from './prediction.js';
import { GameRenderer } from './renderer.js';
import { UIController } from './ui.js';
import type { RoomState } from '../shared/types.js';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const sound = new SoundEngine();
const renderer = new GameRenderer(canvas, sound);
const network = new NetworkClient();
const predictor = new LocalPredictor();

let currentRoomState: RoomState | null = null;

function computeAimAngle(): number {
  const predPos = predictor.getPredictedPosition();
  const latest = network.getLatestSnapshot();
  const localPlayer = latest?.players.find((p) => p.id === network.playerId);

  const px = predPos?.x ?? localPlayer?.x;
  const py = predPos?.y ?? localPlayer?.y;
  if (px === undefined || py === undefined) return 0;

  const worldMouse = renderer.screenToWorld(input.mouseScreenX, input.mouseScreenY);
  return Math.atan2(worldMouse.y - (py - 6), worldMouse.x - px);
}

const input = new InputManager(
  canvas,
  () => sound.unlock(),
  () => {
    // Immediate input dispatch on key/click edges (<1ms instead of waiting for next frame!)
    if (!currentRoomState || currentRoomState.phase === 'lobby') return;
    const aimAngle = computeAimAngle();
    network.sendInput(input.consumeInput(aimAngle));
  }
);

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
    predictor.reset();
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
  if (state.phase === 'lobby') {
    predictor.reset();
  }
  ui.updateRoomState(state, network.playerId);
};

network.onEvents = (events) => {
  renderer.processEvents(events);
};

network.onSnapshot = (snapshot) => {
  if (network.playerId) {
    predictor.reconcile(snapshot, network.playerId);
  }
};

window.addEventListener('resize', () => renderer.resize());

let lastFrameTime = performance.now();
let lastInputSendTime = 0;

function gameLoop(now: number): void {
  const dtMs = Math.min(50, Math.max(1, now - lastFrameTime));
  const dtSec = dtMs / 1000;
  lastFrameTime = now;

  const interpSnapshot = network.getInterpolatedSnapshot();
  const latestSnapshot = network.getLatestSnapshot();

  if (interpSnapshot && latestSnapshot && currentRoomState && currentRoomState.phase !== 'lobby') {
    const aimAngle = computeAimAngle();

    // Send continuous state (movement/aim) at 60 Hz
    if (now - lastInputSendTime >= 16) {
      lastInputSendTime = now;
      const packet = input.consumeInput(aimAngle);
      network.sendInput(packet);
      if (latestSnapshot.phase === 'playing') {
        predictor.recordAndPredict(packet, latestSnapshot.platforms, latestSnapshot.mapId, dtMs);
      }
    } else if (latestSnapshot.phase === 'playing') {
      const livePeek = input.peekInput(aimAngle);
      predictor.recordAndPredict(livePeek, latestSnapshot.platforms, latestSnapshot.mapId, dtMs);
    }

    const liveInput = input.peekInput(aimAngle);
    const renderSnapshot = network.playerId
      ? predictor.applyToSnapshot(interpSnapshot, network.playerId, liveInput)
      : interpSnapshot;

    renderer.render(renderSnapshot, network.playerId, dtSec);
    ui.updateHUD(
      renderSnapshot,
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
