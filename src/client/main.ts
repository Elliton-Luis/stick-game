import { GAME_CONFIG } from '../shared/config.js';
import { WEAPONS } from '../shared/weapons.js';
import { SoundEngine } from './audio.js';
import { InputManager } from './input.js';
import { NetworkClient } from './network.js';
import { FIXED_DT_MS, LocalPredictor } from './prediction.js';
import { GameRenderer } from './renderer.js';
import { UIController } from './ui.js';
import type { RoomState } from '../shared/types.js';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const sound = new SoundEngine();
const renderer = new GameRenderer(canvas, sound);
const network = new NetworkClient();
const predictor = new LocalPredictor();

let currentRoomState: RoomState | null = null;
let prevAttackHeld = false;

function shouldUsePrediction(): boolean {
  // Host runs locally at 0ms (never needs prediction!).
  // Guests on fast UDP (<50ms) render smooth interpolated state directly without any teleporting!
  return !network.isHost && network.pingMs > 50;
}

function computeAimAngle(): number {
  const predPos = shouldUsePrediction() ? predictor.getPredictedPosition() : null;
  const latest = network.getLatestSnapshot();
  const localPlayer = latest?.players.find((p) => p.id === network.playerId);

  if (network.isLocal && network.localPlayer2Id) {
    return input.computeKeyboardAim(1, localPlayer?.facing ?? 1);
  }

  const px = predPos?.x ?? localPlayer?.x;
  const py = predPos?.y ?? localPlayer?.y;
  if (px === undefined || py === undefined) return 0;

  const worldMouse = renderer.screenToWorld(input.mouseScreenX, input.mouseScreenY);
  return Math.atan2(worldMouse.y - (py - 6), worldMouse.x - px);
}

function computePlayer2AimAngle(): number {
  const latest = network.getLatestSnapshot();
  const p2 = network.localPlayer2Id
    ? latest?.players.find((p) => p.id === network.localPlayer2Id)
    : undefined;
  return input.computeKeyboardAim(2, p2?.facing ?? -1);
}

function tryTriggerLocalAttackFeedback(aimAngle: number): void {
  if (network.isHost) return; // Host already gets authoritative events at 0ms
  const latest = network.getLatestSnapshot();
  if (!latest || latest.phase !== 'playing') return;
  const me = latest.players.find((p) => p.id === network.playerId);
  if (!me || !me.alive) return;

  const weaponDef = WEAPONS[me.weapon];
  if (me.weapon === 'hammer') return; // Hammer fires on release after charging!
  if (weaponDef.ammo !== -1 && me.ammo <= 0) return;

  const now = performance.now();
  if (now - predictor.lastLocalAttackAt < weaponDef.fireRateMs) return;

  predictor.lastLocalAttackAt = now;
  predictor.localAttackAnim = 1.0;

  const predPos = shouldUsePrediction() ? predictor.getPredictedPosition() : null;
  const px = predPos?.x ?? me.x;
  const py = predPos?.y ?? me.y;
  const originX = px + Math.cos(aimAngle) * 18;
  const originY = py - 6 + Math.sin(aimAngle) * 18;
  renderer.triggerLocalAttack(originX, originY, aimAngle, me.weapon);
}

const input = new InputManager(
  canvas,
  () => sound.unlock(),
  () => {
    if (!currentRoomState || currentRoomState.phase === 'lobby') return;
    const aimAngle = computeAimAngle();
    const peek = input.peekInput(aimAngle);
    if (peek.attack && !peek.block) {
      tryTriggerLocalAttackFeedback(aimAngle);
    }
    network.sendInput(peek);

    if (network.isLocal && network.localPlayer2Id) {
      network.sendPlayer2Input(input.peekPlayer2Input(computePlayer2AimAngle()));
    }
  }
);

const ui = new UIController({
  onCreateRoom: async (name) => {
    sound.unlock();
    const res = await network.createRoom(name);
    if (!res.ok) ui.showMenuError(res.error ?? 'Erro ao criar sala.');
  },
  onCreateLocalRoom: (name) => {
    sound.unlock();
    network.createLocalRoom(name);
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
    input.twoPlayerLocal = false;
  },
  onToggleReady: () => network.toggleReady(),
  onToggleLocalPlayer2: () => {
    if (network.localPlayer2Id) {
      network.removeLocalPlayer2();
    } else {
      const res = network.addLocalPlayer2();
      if (!res.ok && res.error) ui.showLobbyError(res.error);
    }
  },
  onUpdateLocalProfile: (playerId, updates) => {
    network.updateLocalPlayerProfile(playerId, updates);
  },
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
  input.twoPlayerLocal = Boolean(network.isLocal && network.localPlayer2Id);
  if (state.phase === 'lobby') {
    predictor.reset();
  }
  ui.updateRoomState(state, network.playerId, network.localPlayer2Id);
};

network.onEvents = (events) => {
  // On Host, play all authoritative events directly (0ms).
  // On Guest, skip local shoot/melee/jump only if we already played them locally.
  renderer.processEvents(events, network.isHost ? null : network.playerId);
};

network.onSnapshot = (snapshot) => {
  if (network.playerId && shouldUsePrediction()) {
    predictor.reconcile(snapshot, network.playerId, network.pingMs);
  }
};

window.addEventListener('resize', () => renderer.resize());

let lastFrameTime = performance.now();
let simAccumMs = 0;

function gameLoop(now: number): void {
  const dtMs = Math.min(50, Math.max(1, now - lastFrameTime));
  const dtSec = dtMs / 1000;
  lastFrameTime = now;

  const interpSnapshot = network.getInterpolatedSnapshot();
  const latestSnapshot = network.getLatestSnapshot();

  if (interpSnapshot && latestSnapshot && currentRoomState && currentRoomState.phase !== 'lobby') {
    simAccumMs += dtMs;
    const usePred = shouldUsePrediction();

    while (simAccumMs >= FIXED_DT_MS) {
      simAccumMs -= FIXED_DT_MS;
      const aimAngle = computeAimAngle();
      const packet = input.consumeInput(aimAngle);
      network.sendInput(packet);

      if (network.isLocal && network.localPlayer2Id) {
        network.sendPlayer2Input(input.consumePlayer2Input(computePlayer2AimAngle()));
      }

      if (latestSnapshot.phase === 'playing' && !network.isHost) {
        if (usePred) {
          const res = predictor.stepFixed(packet, latestSnapshot.platforms, latestSnapshot.mapId);
          if (res.jumped || res.bounced) {
            const pos = predictor.getPredictedPosition();
            if (pos) renderer.triggerLocalJump(pos.x, pos.y + GAME_CONFIG.PLAYER_HEIGHT / 2);
          }
        }

        const me = latestSnapshot.players.find((p) => p.id === network.playerId);
        if (me && me.alive && !packet.block) {
          const wDef = WEAPONS[me.weapon];
          const wantsAttack = wDef.automatic ? packet.attack : packet.attack && !prevAttackHeld;
          if (wantsAttack) {
            tryTriggerLocalAttackFeedback(aimAngle);
          }
        }
        prevAttackHeld = packet.attack;
      }
    }

    predictor.decayVisuals(dtMs);

    const liveAim = computeAimAngle();
    const liveInput = input.peekInput(liveAim);
    const renderSnapshot =
      network.playerId && usePred
        ? predictor.applyToSnapshot(interpSnapshot, network.playerId, liveInput)
        : interpSnapshot;

    renderer.render(renderSnapshot, network.playerId, dtSec);
    ui.updateHUD(
      renderSnapshot,
      network.playerId,
      currentRoomState.hostId === network.playerId,
      renderer.killFeed,
      network.pingMs,
      network.isHost,
      network.isLocal,
      network.localPlayer2Id
    );
  } else {
    simAccumMs = 0;
    renderer.render(null, null, dtSec);
  }

  requestAnimationFrame(gameLoop);
}

requestAnimationFrame(gameLoop);
