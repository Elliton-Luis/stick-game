import type { WeaponId } from '../shared/types.js';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureContext();
  }

  private playNoise(duration: number, gainVal: number, filterFreq: number, filterType: BiquadFilterType = 'lowpass'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start();
    src.stop(ctx.currentTime + duration);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainVal: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), ctx.currentTime + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + duration);
  }

  public playShoot(weapon: WeaponId): void {
    switch (weapon) {
      case 'pistol':
        this.playNoise(0.09, 0.22, 1800, 'bandpass');
        this.playTone(320, 80, 0.08, 'triangle', 0.18);
        break;
      case 'shotgun':
        this.playNoise(0.22, 0.4, 900, 'lowpass');
        this.playTone(160, 40, 0.18, 'sawtooth', 0.25);
        break;
      case 'machinegun':
        this.playNoise(0.06, 0.16, 2200, 'bandpass');
        this.playTone(420, 120, 0.05, 'square', 0.1);
        break;
      case 'sniper':
        this.playNoise(0.25, 0.38, 2800, 'highpass');
        this.playTone(540, 65, 0.22, 'sawtooth', 0.24);
        break;
      case 'rocket':
        this.playNoise(0.32, 0.26, 700, 'bandpass');
        this.playTone(180, 75, 0.28, 'sawtooth', 0.16);
        break;
      case 'banana_gun':
        this.playTone(520, 260, 0.12, 'sine', 0.2);
        this.playTone(280, 620, 0.1, 'triangle', 0.14);
        break;
      case 'blackhole':
        this.playTone(180, 52, 0.42, 'sine', 0.28);
        this.playNoise(0.35, 0.16, 400, 'bandpass');
        break;
      case 'minigun_recoil':
        this.playNoise(0.045, 0.14, 2400, 'bandpass');
        this.playTone(360, 110, 0.045, 'sawtooth', 0.12);
        break;
      case 'flamethrower':
        this.playNoise(0.08, 0.15, 750, 'bandpass');
        break;
      case 'snake_launcher':
        this.playNoise(0.14, 0.18, 3200, 'highpass');
        this.playTone(340, 180, 0.12, 'sawtooth', 0.14);
        break;
      case 'freeze_ray':
        this.playTone(1100, 520, 0.18, 'sine', 0.18);
        this.playTone(1650, 880, 0.16, 'triangle', 0.12);
        break;
      default:
        break;
    }
  }

  public playMelee(weapon: WeaponId): void {
    if (weapon === 'katana') {
      this.playNoise(0.11, 0.2, 3400, 'highpass');
      this.playTone(900, 300, 0.09, 'sine', 0.12);
    } else if (weapon === 'hammer') {
      this.playNoise(0.18, 0.28, 450, 'lowpass');
      this.playTone(140, 48, 0.18, 'triangle', 0.25);
    } else if (weapon === 'frying_pan') {
      // Iconic metallic BONK!
      this.playTone(620, 440, 0.22, 'triangle', 0.26);
      this.playTone(980, 710, 0.18, 'square', 0.12);
    } else {
      this.playNoise(0.07, 0.14, 1400, 'bandpass');
    }
  }

  public playHit(blocked: boolean): void {
    if (blocked) {
      this.playTone(680, 920, 0.09, 'triangle', 0.18);
    } else {
      this.playTone(220, 65, 0.1, 'square', 0.2);
      this.playNoise(0.07, 0.18, 1200, 'lowpass');
    }
  }

  public playExplosion(): void {
    this.playNoise(0.55, 0.5, 420, 'lowpass');
    this.playTone(110, 25, 0.45, 'sawtooth', 0.32);
  }

  public playJump(): void {
    this.playTone(190, 420, 0.1, 'sine', 0.1);
  }

  public playPickup(): void {
    this.playTone(440, 760, 0.11, 'triangle', 0.14);
  }

  public playThrow(): void {
    this.playTone(360, 180, 0.1, 'sine', 0.12);
  }

  public playKill(): void {
    this.playTone(300, 110, 0.26, 'sawtooth', 0.18);
    this.playNoise(0.16, 0.2, 800, 'lowpass');
  }

  public playBridgeBreak(): void {
    this.playNoise(0.28, 0.3, 650, 'lowpass');
    this.playTone(150, 45, 0.22, 'square', 0.16);
  }
}
