export class BubbleAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private holdGain: GainNode | null = null;
  private holdFilter: BiquadFilterNode | null = null;
  private holdOscA: OscillatorNode | null = null;
  private holdOscB: OscillatorNode | null = null;
  private muted = false;

  get isMuted(): boolean {
    return this.muted;
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.9;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.buildHoldVoice(ctx, master);
    }
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.03);
    }
  }

  bloop(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(180, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + 0.24);

    const noise = this.noiseBuffer(ctx, 0.08);
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const nGain = ctx.createGain();
    src.buffer = noise;
    filter.type = "bandpass";
    filter.frequency.value = 900;
    nGain.gain.setValueAtTime(0.05, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    src.connect(filter);
    filter.connect(nGain);
    nGain.connect(master);
    src.start(now);
  }

  setHold(active: boolean, stretch: number, tension: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.holdGain || !this.holdFilter || !this.holdOscA || !this.holdOscB) return;
    const now = ctx.currentTime;
    const target = active ? 0.012 + Math.max(0, stretch - 1) * 0.01 + tension * 0.012 : 0;
    this.holdGain.gain.setTargetAtTime(target, now, 0.1);
    const pitch = 146 + stretch * 18 + tension * 22;
    this.holdOscA.frequency.setTargetAtTime(pitch, now, 0.1);
    this.holdOscB.frequency.setTargetAtTime(pitch * 1.47, now, 0.1);
    this.holdFilter.frequency.setTargetAtTime(980 + stretch * 420 + tension * 640, now, 0.12);
  }

  pop(energy: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    this.setHold(false, 1, 0);
    const now = ctx.currentTime;
    const punch = 0.11 + energy * 0.08;

    const drop = ctx.createOscillator();
    const dropGain = ctx.createGain();
    drop.type = "triangle";
    drop.frequency.setValueAtTime(260 + energy * 80, now);
    drop.frequency.exponentialRampToValueAtTime(42, now + 0.16);
    dropGain.gain.setValueAtTime(punch, now);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    drop.connect(dropGain);
    dropGain.connect(master);
    drop.start(now);
    drop.stop(now + 0.2);

    const burst = ctx.createBufferSource();
    const burstFilter = ctx.createBiquadFilter();
    const burstGain = ctx.createGain();
    burst.buffer = this.noiseBuffer(ctx, 0.22);
    burstFilter.type = "highpass";
    burstFilter.frequency.value = 700;
    burstGain.gain.setValueAtTime(0.12 + energy * 0.08, now);
    burstGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    burst.connect(burstFilter);
    burstFilter.connect(burstGain);
    burstGain.connect(master);
    burst.start(now);

    for (let i = 0; i < 6; i += 1) {
      const chime = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      const start = now + 0.02 + i * 0.018;
      chime.type = "sine";
      chime.frequency.value = 1280 + Math.random() * 1600;
      chimeGain.gain.setValueAtTime(0.0001, start);
      chimeGain.gain.exponentialRampToValueAtTime(0.018, start + 0.01);
      chimeGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      chime.connect(chimeGain);
      chimeGain.connect(master);
      chime.start(start);
      chime.stop(start + 0.18);
    }
  }

  dispose(): void {
    this.setHold(false, 1, 0);
    void this.ctx?.close();
    this.ctx = null;
  }

  private buildHoldVoice(ctx: AudioContext, master: GainNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 980;
    filter.Q.value = 4.2;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const shimmer = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    oscA.type = "sine";
    oscB.type = "sine";
    oscA.frequency.value = 118;
    oscB.frequency.value = 178;
    shimmer.type = "sine";
    shimmer.frequency.value = 0.23;
    shimmerGain.gain.value = 180;
    shimmer.connect(shimmerGain);
    shimmerGain.connect(filter.frequency);
    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    oscA.start();
    oscB.start();
    shimmer.start();
    this.holdFilter = filter;
    this.holdGain = gain;
    this.holdOscA = oscA;
    this.holdOscB = oscB;
  }

  private noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}
