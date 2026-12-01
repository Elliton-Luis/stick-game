import type { PlayerInput } from '../shared/types.js';

export class InputManager {
  private keys: Set<string> = new Set();
  private mouseLeft = false;
  private mouseRight = false;
  public mouseScreenX = window.innerWidth / 2;
  public mouseScreenY = window.innerHeight / 2;
  private seq = 0;
  public enabled = false;

  constructor(private canvas: HTMLCanvasElement, private onFirstInteraction: () => void) {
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
    // Ignore when typing in an input field
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const code = e.code;
    this.keys.add(code);
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ'].includes(code)) {
      e.preventDefault();
    }
    this.onFirstInteraction();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleMouseMove = (e: MouseEvent): void => {
    this.mouseScreenX = e.clientX;
    this.mouseScreenY = e.clientY;
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (!this.enabled) return;
    this.onFirstInteraction();
    if (e.button === 0) this.mouseLeft = true;
    if (e.button === 2) this.mouseRight = true;
  };

  private handleMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseLeft = false;
    if (e.button === 2) this.mouseRight = false;
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.mouseLeft = false;
    this.mouseRight = false;
  };

  public getInput(aimAngle: number): PlayerInput {
    this.seq += 1;
    return {
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      jump: this.keys.has('KeyW') || this.keys.has('Space') || this.keys.has('ArrowUp'),
      crouch: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      attack: this.mouseLeft,
      block: this.mouseRight,
      pickup: this.keys.has('KeyE'),
      throwWeapon: this.keys.has('KeyQ'),
      aimAngle,
      seq: this.seq,
    };
  }
}
