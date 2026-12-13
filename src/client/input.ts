import type { PlayerInput } from '../shared/types.js';

export class InputManager {
  private keys: Set<string> = new Set();
  private mouseLeft = false;
  private mouseRight = false;

  // Latched one-shot triggers so quick clicks/taps are never lost between frames
  private latchedJump = false;
  private latchedAttack = false;
  private latchedPickup = false;
  private latchedThrow = false;

  // Player 2 latched triggers (used in 2-player local mode)
  private latchedP2Jump = false;
  private latchedP2Attack = false;
  private latchedP2Pickup = false;
  private latchedP2Throw = false;

  public mouseScreenX = window.innerWidth / 2;
  public mouseScreenY = window.innerHeight / 2;
  private seq = 0;
  private p2Seq = 0;
  public enabled = false;
  public twoPlayerLocal = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private onFirstInteraction: () => void,
    private onImmediateAction?: () => void
  ) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);

    this.canvas.addEventListener('mousemove', this.handleMouseMove);
    this.canvas.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const code = e.code;
    const wasDown = this.keys.has(code);
    this.keys.add(code);

    if (
      [
        'Space',
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'KeyE',
        'KeyQ',
        'KeyF',
        'KeyG',
        'KeyK',
        'KeyL',
        'KeyO',
        'KeyP',
        'Numpad0',
        'Numpad1',
        'Numpad2',
        'Numpad3',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
      ].includes(code)
    ) {
      e.preventDefault();
    }

    if (!wasDown) {
      if (this.twoPlayerLocal) {
        if (code === 'KeyW' || code === 'Space') this.latchedJump = true;
        if (code === 'KeyF') this.latchedAttack = true;
        if (code === 'KeyE') this.latchedPickup = true;
        if (code === 'KeyQ') this.latchedThrow = true;

        if (code === 'ArrowUp') this.latchedP2Jump = true;
        if (code === 'Numpad1') this.latchedP2Attack = true;
        if (code === 'Numpad3' || code === 'Numpad0') this.latchedP2Pickup = true;
      } else {
        if (code === 'KeyW' || code === 'Space' || code === 'ArrowUp') this.latchedJump = true;
        if (code === 'KeyF') this.latchedAttack = true;
        if (code === 'KeyE') this.latchedPickup = true;
        if (code === 'KeyQ') this.latchedThrow = true;
      }
      this.onFirstInteraction();
      this.onImmediateAction?.();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const had = this.keys.delete(e.code);
    if (had && this.enabled) {
      this.onImmediateAction?.();
    }
  };

  private handleMouseMove = (e: MouseEvent): void => {
    this.mouseScreenX = e.clientX;
    this.mouseScreenY = e.clientY;
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (!this.enabled || this.twoPlayerLocal) return;
    this.onFirstInteraction();
    if (e.button === 0) {
      this.mouseLeft = true;
      this.latchedAttack = true;
      this.onImmediateAction?.();
    }
    if (e.button === 2) {
      this.mouseRight = true;
      this.onImmediateAction?.();
    }
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0 && this.mouseLeft) {
      this.mouseLeft = false;
      if (this.enabled) this.onImmediateAction?.();
    }
    if (e.button === 2 && this.mouseRight) {
      this.mouseRight = false;
      if (this.enabled) this.onImmediateAction?.();
    }
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.mouseLeft = false;
    this.mouseRight = false;
    this.latchedJump = false;
    this.latchedAttack = false;
    this.latchedPickup = false;
    this.latchedThrow = false;
    this.latchedP2Jump = false;
    this.latchedP2Attack = false;
    this.latchedP2Pickup = false;
    this.latchedP2Throw = false;
  };

  public computeKeyboardAim(player: 1 | 2, fallbackFacing: 1 | -1): number {
    const left = player === 1 ? this.keys.has('KeyA') : this.keys.has('ArrowLeft');
    const right = player === 1 ? this.keys.has('KeyD') : this.keys.has('ArrowRight');
    const up = player === 1 ? this.keys.has('KeyW') : this.keys.has('ArrowUp');
    const down = player === 1 ? this.keys.has('KeyS') : this.keys.has('ArrowDown');

    let dx = (right ? 1 : 0) - (left ? 1 : 0);
    const dy = (down ? 1 : 0) - (up ? 1 : 0);

    if (dx === 0 && dy === 0) {
      return fallbackFacing === 1 ? 0 : Math.PI;
    }
    if (dx === 0) {
      dx = fallbackFacing * 0.6;
    }
    return Math.atan2(dy, dx);
  }

  public peekInput(aimAngle: number): PlayerInput {
    const useArrows = !this.twoPlayerLocal;
    const useMouse = !this.twoPlayerLocal;
    return {
      left: this.keys.has('KeyA') || (useArrows && this.keys.has('ArrowLeft')),
      right: this.keys.has('KeyD') || (useArrows && this.keys.has('ArrowRight')),
      jump: this.keys.has('KeyW') || this.keys.has('Space') || (useArrows && this.keys.has('ArrowUp')) || this.latchedJump,
      crouch: this.keys.has('KeyS') || (useArrows && this.keys.has('ArrowDown')),
      attack: (useMouse && this.mouseLeft) || this.keys.has('KeyF') || this.latchedAttack,
      block: (useMouse && this.mouseRight) || this.keys.has('KeyG'),
      pickup: this.keys.has('KeyE') || this.latchedPickup,
      throwWeapon: this.keys.has('KeyQ') || this.latchedThrow,
      aimAngle,
      seq: this.seq,
    };
  }

  public consumeInput(aimAngle: number): PlayerInput {
    this.seq += 1;
    const input = this.peekInput(aimAngle);
    this.latchedJump = false;
    this.latchedAttack = false;
    this.latchedPickup = false;
    this.latchedThrow = false;
    return input;
  }

  public peekPlayer2Input(aimAngle: number): PlayerInput {
    return {
      left: this.keys.has('ArrowLeft'),
      right: this.keys.has('ArrowRight'),
      jump: this.keys.has('ArrowUp') || this.latchedP2Jump,
      crouch: this.keys.has('ArrowDown'),
      attack: this.keys.has('Numpad1') || this.latchedP2Attack,
      block: this.keys.has('Numpad2'),
      pickup: this.keys.has('Numpad3') || this.keys.has('Numpad0') || this.latchedP2Pickup,
      throwWeapon: this.latchedP2Throw,
      aimAngle,
      seq: this.p2Seq,
    };
  }

  public consumePlayer2Input(aimAngle: number): PlayerInput {
    this.p2Seq += 1;
    const input = this.peekPlayer2Input(aimAngle);
    this.latchedP2Jump = false;
    this.latchedP2Attack = false;
    this.latchedP2Pickup = false;
    this.latchedP2Throw = false;
    return input;
  }
}
