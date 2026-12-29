import { EventKind, ReplayFrame, Team } from "../types";

/**
 * 100% procedural Web Audio API sound engine tuned for warm, physical studio/stadium acoustics.
 *
 * Anti-harshness architecture:
 * - Master warm low-pass tone shaper (3.1 kHz) + gentle stereo stadium room reverb (15% wet)
 * - Soft-knee dynamics compressor to keep stacked 3v3 collisions warm and non-clipping
 * - De-click attack ramps on every single sound (zero 0ms pops)
 * - Organic pitch jitter on ball kicks/bounces + playback-speed cooldown throttling
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private wetBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Velvety dual-layer rocket boost bed (low-passed air rush + warm low turbine hum)
  private boostNoiseSrc: AudioBufferSourceNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private boostNoiseGain: GainNode | null = null;
  private boostHumOsc: OscillatorNode | null = null;
  private boostHumGain: GainNode | null = null;

  private muted = false;
  private playbackSpeed = 1;
  private lastHitAt = 0;
  private lastJumpAt = 0;
  private lastAerialAt = 0;
  private prevBallVel: [number, number, number] | null = null;
  private prevJumpState = new Map<number, boolean>();

  constructor() {
    document.addEventListener("visibilitychange", this.handleVisibility);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isUnlocked(): boolean {
    return this.ctx?.state === "running";
  }

  /** Called when sound really starts or stops: phones do that a moment after the tap, or on a phone call. */
  public onReadyChange: ((ready: boolean) => void) | null = null;

  public setPlaybackSpeed(speed: number): void {
    this.playbackSpeed = Math.max(0.25, Math.min(4, speed));
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.44, this.ctx.currentTime, 0.035);
    }
    if (muted) {
      this.silenceContinuous();
    }
  }

  /**
   * Must be called from a user gesture (click / pointerdown / keydown) to unlock Web Audio.
   */
  public unlock(): boolean {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();
      this.ctx.onstatechange = () => this.onReadyChange?.(this.isUnlocked());

      // Master bus chain: dry+wet -> warm 3.1 kHz tilt low-pass -> gentle compressor -> masterGain -> out
      this.dryBus = this.ctx.createGain();
      this.dryBus.gain.value = 0.86;

      this.wetBus = this.ctx.createGain();
      this.wetBus.gain.value = 0.22;

      const reverb = this.ctx.createConvolver();
      reverb.buffer = this.createRoomImpulse(this.ctx, 0.52);

      const toneFilter = this.ctx.createBiquadFilter();
      toneFilter.type = "lowpass";
      toneFilter.frequency.value = 3100;
      toneFilter.Q.value = 0.55;

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 22;
      comp.ratio.value = 5;
      comp.attack.value = 0.008;
      comp.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.44;

      this.dryBus.connect(toneFilter);
      this.wetBus.connect(reverb);
      reverb.connect(toneFilter);
      toneFilter.connect(comp);
      comp.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createPinkNoiseBuffer(this.ctx);
      this.initBoostBed();
    }

    if (this.ctx.state !== "running") {
      this.ctx.resume().catch(() => {});
    }
    return this.isUnlocked();
  }

  private connectOutput(node: AudioNode, sendReverb = 0.35): void {
    if (!this.dryBus || !this.wetBus || !this.ctx) return;
    node.connect(this.dryBus);
    if (sendReverb > 0) {
      const send = this.ctx.createGain();
      send.gain.value = sendReverb;
      node.connect(send);
      send.connect(this.wetBus);
    }
  }

  /**
   * Warm stereo stadium room impulse (exponentially damped, low-passed pink noise)
   * so all impacts sit naturally in an airy acoustic space instead of dry oscillator beeps.
   */
  private createRoomImpulse(ctx: AudioContext, durationSecs: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSecs);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const decay = Math.pow(1 - i / length, 2.8);
        const white = Math.random() * 2 - 1;
        // One-pole low-pass inside IR so reverb tail stays dark and silky (never metallic/hissy)
        lp = lp * 0.84 + white * 0.16;
        data[i] = lp * decay;
      }
    }
    return impulse;
  }

  private createPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Smooth brown-pink noise (zero harsh HF crackle)
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      const pink = b0 + b1 + b2 + white * 0.07;
      lp = lp * 0.55 + pink * 0.45;
      data[i] = Math.max(-1, Math.min(1, lp * 1.5));
    }
    return buf;
  }

  private initBoostBed(): void {
    if (!this.ctx || !this.dryBus || !this.noiseBuffer) return;

    // Layer 1: Velvety low-passed rushing air (never hissy bandpass static)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 280;
    lp.Q.value = 0.7;

    const nGain = this.ctx.createGain();
    nGain.gain.value = 0;

    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.dryBus);
    src.start();

    // Layer 2: Soft low-frequency rocket turbine warmth
    const hum = this.ctx.createOscillator();
    hum.type = "sine";
    hum.frequency.value = 74;

    const hGain = this.ctx.createGain();
    hGain.gain.value = 0;

    hum.connect(hGain);
    hGain.connect(this.dryBus);
    hum.start();

    this.boostNoiseSrc = src;
    this.boostFilter = lp;
    this.boostNoiseGain = nGain;
    this.boostHumOsc = hum;
    this.boostHumGain = hGain;
  }

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.silenceContinuous();
    }
  };

  public silenceContinuous(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.boostNoiseGain?.gain.setTargetAtTime(0, t, 0.05);
    this.boostHumGain?.gain.setTargetAtTime(0, t, 0.05);
  }

  public resetFrameTracking(): void {
    this.prevBallVel = null;
    this.prevJumpState.clear();
    this.silenceContinuous();
  }

  private canPlay(): boolean {
    if (this.muted || document.hidden || !this.ctx || !this.masterGain) return false;
    return this.ctx.state === "running";
  }

  /**
   * Process a simulation frame to synthesize physics-driven audio (ball impacts, soft jumps, boost bed).
   */
  public processFrame(frame: ReplayFrame, isPlaying: boolean): void {
    if (!isPlaying || !this.canPlay()) {
      this.silenceContinuous();
      this.prevBallVel = frame.ball_vel;
      return;
    }

    const nowMs = performance.now();
    // Scale cooldowns slightly when fast-forwarding so 2x/4x never turns into rapid buzzing
    const speedDamp = this.playbackSpeed > 1.5 ? 0.72 : 1;
    const hitCooldownMs = this.playbackSpeed >= 2 ? 120 : 80;
    const jumpCooldownMs = this.playbackSpeed >= 2 ? 320 : 210;

    // 1. Detect ball impact via delta velocity impulse
    if (this.prevBallVel) {
      const dvx = frame.ball_vel[0] - this.prevBallVel[0];
      const dvy = frame.ball_vel[1] - this.prevBallVel[1];
      const dvz = frame.ball_vel[2] - this.prevBallVel[2];
      // Subtract expected gravity delta (~21.7 UU/tick at 30 Hz) so pure freefall doesn't trigger
      const dv = Math.hypot(dvx, dvy, dvz + 21.7);

      if (dv > 290 && nowMs - this.lastHitAt > hitCooldownMs) {
        this.lastHitAt = nowMs;
        let nearCar = false;
        for (const c of frame.cars) {
          if (c.is_demoed) continue;
          const d = Math.hypot(
            c.pos[0] - frame.ball_pos[0],
            c.pos[1] - frame.ball_pos[1],
            c.pos[2] - frame.ball_pos[2]
          );
          if (d < 340) {
            nearCar = true;
            break;
          }
        }
        const intensity = Math.min(1, (dv - 260) / 1750);
        if (nearCar) {
          this.playBallKick(intensity * speedDamp);
        } else {
          this.playSurfaceBounce(intensity * speedDamp);
        }
      }
    }
    this.prevBallVel = frame.ball_vel;

    // 2. Subtle pneumatic jump puff + smooth nearby rocket boost bed
    let boostActivity = 0;
    for (const c of frame.cars) {
      if (c.is_demoed) continue;
      const wasJumping = this.prevJumpState.get(c.id) ?? false;
      if (c.controls.jump && !wasJumping && nowMs - this.lastJumpAt > jumpCooldownMs) {
        const distToBall = Math.hypot(
          c.pos[0] - frame.ball_pos[0],
          c.pos[1] - frame.ball_pos[1]
        );
        if (distToBall < 1900) {
          this.lastJumpAt = nowMs;
          this.playJumpPuff(Math.max(0.25, 1 - distToBall / 2100) * speedDamp);
        }
      }
      this.prevJumpState.set(c.id, c.controls.jump);

      if (c.controls.boost && c.boost > 0.5) {
        const distToBall = Math.hypot(
          c.pos[0] - frame.ball_pos[0],
          c.pos[1] - frame.ball_pos[1]
        );
        boostActivity += Math.max(0.12, 1 - distToBall / 4200);
      }
    }

    if (this.boostNoiseGain && this.boostFilter && this.boostHumGain && this.boostHumOsc && this.ctx) {
      const t = this.ctx.currentTime;
      const normAct = Math.min(1, boostActivity * 0.42);
      const speedBedScale = this.playbackSpeed > 2 ? 0.55 : this.playbackSpeed < 0.75 ? 0.7 : 1;
      const targetNoiseGain = normAct * 0.085 * speedBedScale;
      const targetFreq = 220 + normAct * 290;
      const targetHumGain = normAct * 0.032 * speedBedScale;
      const targetHumFreq = 68 + normAct * 34 * Math.min(1.25, Math.max(0.75, this.playbackSpeed));

      this.boostNoiseGain.gain.setTargetAtTime(targetNoiseGain, t, 0.08);
      this.boostFilter.frequency.setTargetAtTime(targetFreq, t, 0.09);
      this.boostHumGain.gain.setTargetAtTime(targetHumGain, t, 0.08);
      this.boostHumOsc.frequency.setTargetAtTime(targetHumFreq, t, 0.1);
    }
  }

  public playEvent(kind: EventKind, team?: Team): void {
    if (!this.canPlay()) return;
    switch (kind) {
      case "goal":
        this.playGoalCelebration(team);
        break;
      case "save":
        this.playSaveThud();
        break;
      case "demo":
        this.playDemoBoom();
        break;
      case "aerial_touch":
        this.playAerialTouch();
        break;
      case "kickoff":
        this.playKickoffKnock();
        break;
      case "overtime":
        this.playOvertimeChord();
        break;
      case "match_end":
        this.playMatchEndHorn();
        break;
      default:
        break;
    }
  }

  /**
   * Warm, tactile soccer-ball leather/rubber impact (zero harsh high-frequency slap).
   */
  private playBallKick(intensity: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = 0.22 + intensity * 0.4;
    const jitter = 0.94 + Math.random() * 0.12;
    const pitchScale = this.playbackSpeed < 0.75 ? 0.85 : 1;

    // 1. Deep resonant ball body thump (pure sine -> rich, never buzzy)
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime((138 + intensity * 62) * jitter * pitchScale, t);
    osc.frequency.exponentialRampToValueAtTime(44 * pitchScale, t + 0.115);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.13);
    osc.connect(g);
    this.connectOutput(g, 0.28);
    osc.start(t);
    osc.stop(t + 0.14);

    // 2. Soft low-passed leather strike transient (warm, never crackly)
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(720 + intensity * 460, t);
      lp.frequency.exponentialRampToValueAtTime(240, t + 0.06);
      lp.Q.value = 0.8;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.linearRampToValueAtTime(vol * 0.34, t + 0.005);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.065);
      n.connect(lp);
      lp.connect(ng);
      this.connectOutput(ng, 0.22);
      n.start(t, Math.random() * 1.5);
      n.stop(t + 0.075);
    }
  }

  /**
   * Soft cushioned pitch/wall bounce.
   */
  private playSurfaceBounce(intensity: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = 0.07 + intensity * 0.18;
    const jitter = 0.95 + Math.random() * 0.1;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime((108 + intensity * 38) * jitter, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.09);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.1);
    osc.connect(g);
    this.connectOutput(g, 0.32);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  /**
   * Subtle pneumatic suspension jump puff (replaces cartoon sine bloop).
   */
  private playJumpPuff(proximity: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = 0.048 * proximity;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(125, t);
    osc.frequency.exponentialRampToValueAtTime(195, t + 0.055);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.075);
    osc.connect(g);
    this.connectOutput(g, 0.15);
    osc.start(t);
    osc.stop(t + 0.085);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 460;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.linearRampToValueAtTime(vol * 0.5, t + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.065);
      n.connect(lp);
      lp.connect(ng);
      this.connectOutput(ng, 0.12);
      n.start(t, Math.random() * 1.5);
      n.stop(t + 0.075);
    }
  }

  /**
   * Deep, cinematic stadium goal blast: chest-thump sub + air shockwave + velvety warm brass horn.
   */
  private playGoalCelebration(team?: Team): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    // 1. Sub-bass chest punch
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(112, t);
    sub.frequency.exponentialRampToValueAtTime(34, t + 0.38);
    subGain.gain.setValueAtTime(0.0001, t);
    subGain.gain.linearRampToValueAtTime(0.54, t + 0.014);
    subGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.48);
    sub.connect(subGain);
    this.connectOutput(subGain, 0.25);
    sub.start(t);
    sub.stop(t + 0.52);

    // 2. Warm low-passed net/air shockwave
    if (this.noiseBuffer) {
      const burst = this.ctx.createBufferSource();
      burst.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1100, t);
      lp.frequency.exponentialRampToValueAtTime(130, t + 0.52);
      lp.Q.value = 1.1;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.0001, t);
      bg.gain.linearRampToValueAtTime(0.36, t + 0.018);
      bg.gain.exponentialRampToValueAtTime(0.0008, t + 0.56);
      burst.connect(lp);
      lp.connect(bg);
      this.connectOutput(bg, 0.45);
      burst.start(t, Math.random());
      burst.stop(t + 0.6);
    }

    // 3. Velvety stadium brass chord (warm low-pass, smooth bloom)
    const root = team === "orange" ? 146.83 : 130.81; // D3 vs C3
    const hornVoices: [number, number][] = [
      [root, 0.14],
      [root * 1.0035, 0.11],
      [root * 1.5, 0.11],
      [root * 2.0, 0.075],
    ];
    for (const [freq, amp] of hornVoices) {
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq * 0.994, t + 0.05);
      osc.frequency.linearRampToValueAtTime(freq, t + 0.15);
      osc.frequency.linearRampToValueAtTime(freq * 0.99, t + 0.92);
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(580, t + 0.05);
      lp.frequency.exponentialRampToValueAtTime(290, t + 0.95);
      g.gain.setValueAtTime(0.0001, t + 0.04);
      g.gain.linearRampToValueAtTime(amp, t + 0.13);
      g.gain.setValueAtTime(amp * 0.88, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 1.02);
      osc.connect(lp);
      lp.connect(g);
      this.connectOutput(g, 0.55);
      osc.start(t + 0.04);
      osc.stop(t + 1.06);
    }

    // 4. Warm studio broadcast fifth (low-mid sine bells, never shrill)
    const bellNotes = team === "orange" ? [440.0, 659.25] : [392.0, 587.33];
    bellNotes.forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = t + 0.07 + idx * 0.11;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.085 : 0.105, start + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.48);
      osc.connect(g);
      this.connectOutput(g, 0.6);
      osc.start(start);
      osc.stop(start + 0.52);
    });
  }

  /**
   * Solid tactile save block + gentle warm harmonic confirmation (zero high-pitched beep).
   */
  private playSaveThud(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = "sine";
    thud.frequency.setValueAtTime(160, t);
    thud.frequency.exponentialRampToValueAtTime(58, t + 0.11);
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.linearRampToValueAtTime(0.24, t + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.0008, t + 0.13);
    thud.connect(tg);
    this.connectOutput(tg, 0.35);
    thud.start(t);
    thud.stop(t + 0.14);

    [392.0, 587.33].forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = t + 0.015 + idx * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.09, start + 0.016);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.3);
      osc.connect(g);
      this.connectOutput(g, 0.55);
      osc.start(start);
      osc.stop(start + 0.33);
    });
  }

  /**
   * Clean, resonant mid-air aerial touch shimmer (replaces shrill 1108 Hz triangle chirp).
   */
  private playAerialTouch(): void {
    if (!this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastAerialAt < 260) return;
    this.lastAerialAt = nowMs;

    const t = this.ctx.currentTime;
    // Soft harmonic fifth shimmer at warm mid frequency (392 + 587 Hz, gentle envelope)
    [392.0, 587.33].forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq * 0.98, t);
      osc.frequency.exponentialRampToValueAtTime(freq, t + 0.05);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.08 : 0.055, t + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);
      osc.connect(g);
      this.connectOutput(g, 0.5);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  /**
   * Deep cushioned demolition boom (zero harsh white-noise blast).
   */
  private playDemoBoom(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(118, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.35);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.44, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.4);
    osc.connect(g);
    this.connectOutput(g, 0.35);
    osc.start(t);
    osc.stop(t + 0.42);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(920, t);
      lp.frequency.exponentialRampToValueAtTime(150, t + 0.32);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0001, t);
      ng.gain.linearRampToValueAtTime(0.28, t + 0.014);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);
      n.connect(lp);
      lp.connect(ng);
      this.connectOutput(ng, 0.42);
      n.start(t, Math.random());
      n.stop(t + 0.38);
    }
  }

  /**
   * Subtle warm marimba-like kickoff cue (replaces sharp 880 Hz ping).
   */
  private playKickoffKnock(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(330, t);
    osc.frequency.exponentialRampToValueAtTime(440, t + 0.04);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.095, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.22);
    osc.connect(g);
    this.connectOutput(g, 0.45);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  /**
   * Warm low-mid rising broadcast triad for overtime.
   */
  private playOvertimeChord(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [293.66, 369.99, 440.0].forEach((freq, idx) => {
      if (!this.ctx) return;
      const start = t + idx * 0.09;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      lp.type = "lowpass";
      lp.frequency.value = 950;
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.11, start + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.4);
      osc.connect(lp);
      lp.connect(g);
      this.connectOutput(g, 0.55);
      osc.start(start);
      osc.stop(start + 0.44);
    });
  }

  /**
   * Warm stadium match-end horn & cadence (replaces piercing 2850 Hz referee screech!).
   */
  private playMatchEndHorn(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const voices: [number, number][] = [
      [196.0, 0.12],
      [293.66, 0.1],
      [392.0, 0.08],
    ];
    for (const [freq, amp] of voices) {
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.linearRampToValueAtTime(freq * 0.992, t + 0.72);
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(740, t);
      lp.frequency.exponentialRampToValueAtTime(320, t + 0.75);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(amp, t + 0.045);
      g.gain.setValueAtTime(amp * 0.85, t + 0.42);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.78);
      osc.connect(lp);
      lp.connect(g);
      this.connectOutput(g, 0.6);
      osc.start(t);
      osc.stop(t + 0.82);
    }
  }

  public dispose(): void {
    document.removeEventListener("visibilitychange", this.handleVisibility);
    try {
      this.boostNoiseSrc?.stop();
      this.boostHumOsc?.stop();
    } catch {
      // ignore
    }
    this.ctx?.close().catch(() => {});
  }
}
