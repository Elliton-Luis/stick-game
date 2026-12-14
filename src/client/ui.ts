import { MAPS } from '../shared/maps.js';
import { WEAPONS } from '../shared/weapons.js';
import type { GameSnapshot, MapId, RoomState } from '../shared/types.js';
import type { KillFeedItem } from './renderer.js';

export interface UIHandlers {
  onCreateRoom: (name: string) => void;
  onCreateLocalRoom: (name: string) => void;
  onJoinRoom: (code: string, name: string) => void;
  onLeaveRoom: () => void;
  onToggleReady: () => void;
  onToggleLocalPlayer2: () => void;
  onUpdateLocalProfile: (playerId: string, updates: { name?: string; color?: string }) => void;
  onStartGame: () => void;
  onAddBot: () => void;
  onRemoveBot: () => void;
  onSelectMap: (mapId: MapId | 'random') => void;
  onRematch: () => void;
  onToggleMute: () => boolean;
}

export class UIController {
  private menuScreen = document.getElementById('menu-screen')!;
  private lobbyScreen = document.getElementById('lobby-screen')!;
  private hud = document.getElementById('hud')!;
  private banner = document.getElementById('center-banner')!;
  private matchEndOverlay = document.getElementById('match-end-overlay')!;

  private nameInput = document.getElementById('player-name') as HTMLInputElement;
  private codeInput = document.getElementById('room-code-input') as HTMLInputElement;
  private menuError = document.getElementById('menu-error')!;
  private connStatus = document.getElementById('conn-status')!;

  private lobbyCode = document.getElementById('lobby-code')!;
  private lobbyCodeLabel = document.getElementById('lobby-code-label')!;
  private btnCopyCode = document.getElementById('btn-copy-code') as HTMLButtonElement;
  private lobbyPlayers = document.getElementById('lobby-players')!;
  private lobbyError = document.getElementById('lobby-error')!;
  private btnReady = document.getElementById('btn-ready') as HTMLButtonElement;
  private btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  private btnAddBot = document.getElementById('btn-add-bot') as HTMLButtonElement;
  private btnRemoveBot = document.getElementById('btn-remove-bot') as HTMLButtonElement;
  private localP2Controls = document.getElementById('local-p2-controls')!;
  private btnToggleP2 = document.getElementById('btn-toggle-p2') as HTMLButtonElement;
  private localP2Hint = document.getElementById('local-p2-hint')!;
  private mapSelect = document.getElementById('map-select') as HTMLSelectElement;
  private hostControls = document.getElementById('host-controls')!;

  private hudScores = document.getElementById('hud-scores')!;
  private hudMap = document.getElementById('hud-map')!;
  private hudWeapon = document.getElementById('hud-weapon')!;
  private hudAmmo = document.getElementById('hud-ammo')!;
  private hudStaminaBar = document.getElementById('hud-stamina-bar')!;
  private hudP2Panel = document.getElementById('hud-p2-panel')!;
  private hudP2Weapon = document.getElementById('hud-p2-weapon')!;
  private hudP2Ammo = document.getElementById('hud-p2-ammo')!;
  private hudP2StaminaBar = document.getElementById('hud-p2-stamina-bar')!;
  private hudKillFeed = document.getElementById('hud-killfeed')!;
  private btnMute = document.getElementById('btn-mute') as HTMLButtonElement;

  private winnerNameEl = document.getElementById('winner-name')!;
  private finalScoresEl = document.getElementById('final-scores')!;
  private btnRematch = document.getElementById('btn-rematch') as HTMLButtonElement;

  constructor(private handlers: UIHandlers) {
    // Restore nickname from localStorage
    const savedName = localStorage.getItem('stick_chaos_name');
    if (savedName) this.nameInput.value = savedName;

    // Pre-fill room code from URL query (?room=XXXX)
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      this.codeInput.value = roomParam.toUpperCase();
    }

    document.getElementById('btn-create')!.addEventListener('click', () => {
      const name = this.getPlayerName();
      this.handlers.onCreateRoom(name);
    });

    document.getElementById('btn-local')!.addEventListener('click', () => {
      const name = this.getPlayerName();
      this.handlers.onCreateLocalRoom(name);
    });

    document.getElementById('btn-join')!.addEventListener('click', () => {
      const name = this.getPlayerName();
      const code = this.codeInput.value.trim().toUpperCase();
      if (!code) {
        this.showMenuError('Digite o código da sala.');
        return;
      }
      this.handlers.onJoinRoom(code, name);
    });

    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        document.getElementById('btn-join')!.click();
      }
    });

    document.getElementById('btn-copy-code')!.addEventListener('click', () => {
      const code = this.lobbyCode.textContent?.trim() ?? '';
      const url = `${window.location.origin}?room=${code}`;
      navigator.clipboard?.writeText(url).then(() => {
        const btn = document.getElementById('btn-copy-code')!;
        btn.textContent = 'Link copiado!';
        setTimeout(() => (btn.textContent = 'Copiar link'), 1800);
      });
    });

    document.getElementById('btn-leave')!.addEventListener('click', () => {
      this.handlers.onLeaveRoom();
      this.showMenu();
    });

    document.getElementById('btn-leave-end')!.addEventListener('click', () => {
      this.handlers.onLeaveRoom();
      this.showMenu();
    });

    this.btnReady.addEventListener('click', () => this.handlers.onToggleReady());
    this.btnToggleP2.addEventListener('click', () => this.handlers.onToggleLocalPlayer2());
    this.btnStart.addEventListener('click', () => this.handlers.onStartGame());
    this.btnAddBot.addEventListener('click', () => this.handlers.onAddBot());
    this.btnRemoveBot.addEventListener('click', () => this.handlers.onRemoveBot());
    this.btnRematch.addEventListener('click', () => this.handlers.onRematch());

    this.mapSelect.addEventListener('change', () => {
      this.handlers.onSelectMap(this.mapSelect.value as MapId | 'random');
    });

    this.btnMute.addEventListener('click', () => {
      const muted = this.handlers.onToggleMute();
      this.btnMute.textContent = muted ? '🔇' : '🔊';
    });
  }

  private getPlayerName(): string {
    const name = this.nameInput.value.trim() || `Stick${Math.floor(10 + Math.random() * 89)}`;
    localStorage.setItem('stick_chaos_name', name);
    return name;
  }

  public setConnectionStatus(connected: boolean): void {
    this.connStatus.textContent = connected ? 'P2P UDP Pronto' : 'Desconectado';
    this.connStatus.className = `status-pill ${connected ? 'online' : 'offline'}`;
  }

  public showMenuError(msg: string): void {
    this.menuError.textContent = msg;
    this.menuError.classList.remove('hidden');
  }

  public clearMenuError(): void {
    this.menuError.textContent = '';
    this.menuError.classList.add('hidden');
  }

  public showLobbyError(msg: string): void {
    this.lobbyError.textContent = msg;
    this.lobbyError.classList.remove('hidden');
    setTimeout(() => this.lobbyError.classList.add('hidden'), 3500);
  }

  public showMenu(): void {
    this.menuScreen.classList.remove('hidden');
    this.lobbyScreen.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.banner.classList.add('hidden');
    this.matchEndOverlay.classList.add('hidden');
  }

  public updateRoomState(
    state: RoomState,
    localPlayerId: string | null,
    localPlayer2Id: string | null = null
  ): void {
    this.clearMenuError();

    if (state.phase === 'lobby') {
      this.menuScreen.classList.add('hidden');
      this.lobbyScreen.classList.remove('hidden');
      this.hud.classList.add('hidden');
      this.banner.classList.add('hidden');
      this.matchEndOverlay.classList.add('hidden');

      const isLocal = state.code === 'LOCAL';
      this.lobbyCodeLabel.textContent = isLocal ? 'Modo de Jogo' : 'Código da Sala';
      this.lobbyCode.textContent = state.code;
      this.btnCopyCode.classList.toggle('hidden', isLocal);

      const isHost = state.hostId === localPlayerId;
      this.hostControls.classList.toggle('hidden', !isHost);
      this.btnStart.classList.toggle('hidden', !isHost);
      this.btnReady.classList.toggle('hidden', isLocal);
      this.localP2Controls.classList.toggle('hidden', !isLocal);

      const hasP2 = Boolean(localPlayer2Id && state.players.some((p) => p.id === localPlayer2Id));
      this.btnToggleP2.textContent = hasP2 ? '- Remover Jogador 2' : '+ Jogador 2 (Mesmo Teclado)';
      this.btnToggleP2.disabled = !hasP2 && state.players.length >= 8;
      this.localP2Hint.classList.toggle('hidden', !hasP2);

      const me = state.players.find((p) => p.id === localPlayerId);
      this.btnReady.textContent = me?.ready ? '✓ Pronto' : 'Marcar Pronto';
      this.btnReady.classList.toggle('is-ready', Boolean(me?.ready));

      const botCount = state.players.filter((p) => p.isBot).length;
      this.btnRemoveBot.disabled = botCount === 0;
      this.btnAddBot.disabled = state.players.length >= 8;

      this.lobbyPlayers.innerHTML = state.players
        .map((p) => {
          if (isLocal) {
            return `
          <div class="player-row">
            <input type="color" class="inline-color-input" data-player-id="${this.escapeHtml(p.id)}" value="${this.escapeHtml(p.color)}" title="Escolher cor" />
            <input type="text" class="inline-name-input" data-player-id="${this.escapeHtml(p.id)}" maxlength="16" value="${this.escapeHtml(p.name)}" placeholder="Nome" />
            ${p.id === localPlayerId ? '<span class="badge host">J1</span>' : ''}
            ${p.id === localPlayer2Id ? '<span class="badge host">J2</span>' : ''}
            ${p.isBot ? '<span class="badge bot">BOT</span>' : ''}
          </div>`;
          }
          return `
          <div class="player-row">
            <span class="color-dot" style="background:${p.color}"></span>
            <span class="player-name">${this.escapeHtml(p.name)}</span>
            ${p.isHost ? '<span class="badge host">HOST</span>' : ''}
            ${p.isBot ? '<span class="badge bot">BOT</span>' : ''}
            <span class="badge ${p.ready ? 'ready' : 'waiting'}">${p.ready ? 'PRONTO' : '...'}</span>
          </div>`;
        })
        .join('');

      if (isLocal) {
        this.lobbyPlayers.querySelectorAll<HTMLInputElement>('.inline-color-input').forEach((el) => {
          el.addEventListener('change', () => {
            const pid = el.dataset.playerId;
            if (pid) this.handlers.onUpdateLocalProfile(pid, { color: el.value });
          });
        });
        this.lobbyPlayers.querySelectorAll<HTMLInputElement>('.inline-name-input').forEach((el) => {
          el.addEventListener('change', () => {
            const pid = el.dataset.playerId;
            if (pid) this.handlers.onUpdateLocalProfile(pid, { name: el.value });
          });
          el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') el.blur();
          });
        });
      }
    } else {
      this.menuScreen.classList.add('hidden');
      this.lobbyScreen.classList.add('hidden');
      this.hud.classList.remove('hidden');
    }
  }

  public updateHUD(
    snapshot: GameSnapshot,
    localPlayerId: string | null,
    isHost: boolean,
    killFeed: KillFeedItem[],
    pingMs = 0,
    isP2PHost = false,
    isLocal = false,
    localPlayer2Id: string | null = null
  ): void {
    const mapDef = MAPS[snapshot.mapId];
    const pingText = isLocal
      ? ' · LOCAL 0ms'
      : isP2PHost
        ? ' · HOST 0ms'
        : pingMs > 0
          ? ` · UDP ${pingMs}ms`
          : '';
    this.hudMap.textContent = `Rodada ${snapshot.roundNumber} · ${mapDef.name}${pingText}`;

    // Scoreboard
    const sorted = [...snapshot.players].sort((a, b) => b.score - a.score);
    this.hudScores.innerHTML = sorted
      .map(
        (p) => `
        <div class="score-chip ${!p.alive ? 'dead' : ''}" style="border-color:${p.color}">
          <span class="dot" style="background:${p.color}"></span>
          <span class="sname">${this.escapeHtml(p.name)}</span>
          <span class="spts">${p.score}</span>
        </div>`
      )
      .join('');

    // Local player weapon & stamina
    const me = snapshot.players.find((p) => p.id === localPlayerId);
    if (me) {
      const wDef = WEAPONS[me.weapon];
      this.hudWeapon.textContent = localPlayer2Id ? `J1: ${wDef.name}` : wDef.name;
      this.hudAmmo.textContent =
        wDef.ammo === -1
          ? '∞'
          : me.ammo > 0
            ? `${me.ammo} / ${me.maxAmmo}`
            : localPlayer2Id
              ? 'VAZIA (F lança)'
              : 'VAZIA (Clique/Q lança)';
      this.hudStaminaBar.style.width = `${Math.max(0, Math.min(100, me.blockStamina))}%`;
    }

    // Local player 2 weapon & stamina (2P couch mode)
    const p2 = localPlayer2Id ? snapshot.players.find((p) => p.id === localPlayer2Id) : undefined;
    if (p2) {
      this.hudP2Panel.classList.remove('hidden');
      const wDef2 = WEAPONS[p2.weapon];
      this.hudP2Weapon.textContent = `J2: ${wDef2.name}`;
      this.hudP2Ammo.textContent =
        wDef2.ammo === -1 ? '∞' : p2.ammo > 0 ? `${p2.ammo} / ${p2.maxAmmo}` : 'VAZIA (Num 1 lança)';
      this.hudP2StaminaBar.style.width = `${Math.max(0, Math.min(100, p2.blockStamina))}%`;
    } else {
      this.hudP2Panel.classList.add('hidden');
    }

    // Kill feed
    this.hudKillFeed.innerHTML = killFeed
      .map((item) => `<div class="kf-item" style="border-left-color:${item.color}">${this.escapeHtml(item.text)}</div>`)
      .join('');

    // Phase banners
    if (snapshot.phase === 'countdown') {
      const secs = Math.ceil(snapshot.countdownMs / 1000);
      this.banner.innerHTML = `<div class="banner-title">${mapDef.name}</div><div class="banner-sub">${secs > 0 ? secs : 'LUTE!'}</div>`;
      this.banner.classList.remove('hidden');
      this.matchEndOverlay.classList.add('hidden');
    } else if (snapshot.phase === 'round_end') {
      const label =
        snapshot.roundWinnerName && snapshot.roundWinnerName !== 'Empate'
          ? `${this.escapeHtml(snapshot.roundWinnerName)} venceu a rodada!`
          : 'Empate!';
      this.banner.innerHTML = `<div class="banner-title">${label}</div><div class="banner-sub">Próxima arena carregando...</div>`;
      this.banner.classList.remove('hidden');
      this.matchEndOverlay.classList.add('hidden');
    } else if (snapshot.phase === 'match_end') {
      this.banner.classList.add('hidden');
      this.matchEndOverlay.classList.remove('hidden');
      this.winnerNameEl.textContent = `🏆 ${snapshot.matchWinnerName ?? 'Vencedor'} venceu a partida!`;
      this.finalScoresEl.innerHTML = sorted
        .map(
          (p, i) => `
          <div class="final-row">
            <span>#${i + 1}</span>
            <span class="color-dot" style="background:${p.color}"></span>
            <span class="player-name">${this.escapeHtml(p.name)}</span>
            <span class="spts">${p.score} pts</span>
          </div>`
        )
        .join('');
      this.btnRematch.classList.toggle('hidden', !isHost);
    } else {
      this.banner.classList.add('hidden');
      this.matchEndOverlay.classList.add('hidden');
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
