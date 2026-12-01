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

  public mouseScreenX = window.innerWidth / 2;
  public mouseScreenY = window.innerHeight / 2;
  private seq = 0;
  public enabled = false;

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

    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ'].includes(code)) {
      e.preventDefault();
    }

    if (!wasDown) {
      if (code === 'KeyW' || code === 'Space' || code === 'ArrowUp') this.latchedJump = true;
      if (code === 'KeyE') this.latchedPickup = true;
      if (code === 'KeyQ') this.latchedThrow = true;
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
    if (!this.enabled) return;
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
  };

  public peekInput(aimAngle: number): PlayerInput {
    return {
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      jump: this.keys.has('KeyW') || this.keys.has('Space') || this.keys.has('ArrowUp') || this.latchedJump,
      crouch: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      attack: this.mouseLeft || this.latchedAttack,
      block: this.mouseRight,
      pickup: this.keys.has('KeyE') || this.latchedPickup,
      throwWeapon: this.keys.has('KeyQ') || this.latchedThrow,
      aimAngle,
      seq: this.seq,
    };
  }

  public consumeInput(aimAngle: number): PlayerInput {
    this.seq += 1;
    const input: PlayerInput = {
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      jump: this.keys.has('KeyW') || this.keys.has('Space') || this.keys.has('ArrowUp') || this.latchedJump,
      crouch: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      attack: this.mouseLeft || this.latchedAttack,
      block: this.mouseRight,
      pickup: this.keys.has('KeyE') || this.latchedPickup,
      throwWeapon: this.keys.has('KeyQ') || this.latchedThrow,
      aimAngle,
      seq: this.seq,
    };
    this.latchedJump = false;
    this.latchedAttack = false;
    this.latchedPickup = false;
    this.latchedThrow = false;
    return input;
  }
}
