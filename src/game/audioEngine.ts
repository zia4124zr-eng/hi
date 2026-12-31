// Procedural Web Audio API supercar engine, turbo, tire screech, and wind synthesizer

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private muted = false;
  private started = false;
  private lastGear = 0;
  private sirenTimer = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.34;
      master.connect(ctx.destination);
      this.masterGain = master;

      // V10-inspired dual detuned sawtooth + sub bass through warm waveshaper + lowpass filter
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 128) - 1;
        curve[i] = Math.tanh(x * 1.85);
      }
      shaper.curve = curve;

      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 340;
      engineFilter.Q.value = 2.4;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.08;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 62;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 124;

      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = 31;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.5;

      osc1.connect(shaper);
      osc2.connect(shaper);
      sub.connect(subGain);
      subGain.connect(engineFilter);
      shaper.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      osc1.start();
      osc2.start();
      sub.start();

      // Turbocharger subtle high-RPM spool whine
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 1100;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turboOsc.connect(turboGain);
      turboGain.connect(master);
      turboOsc.start();

      // Shared white-noise buffer for tire screech & wind rush
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuffer;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1350;
      screechFilter.Q.value = 5.2;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuffer;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.8;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.subOsc = sub;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.started = true;
    } catch {
      // Ignore audio errors on restricted environments
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.34, this.ctx.currentTime, 0.04);
    }
  }

  public update(
    rpmNorm: number,
    speedKmh: number,
    throttleActive: boolean,
    driftIntensity: number,
    gearIndex: number,
    active: boolean,
    nitroActive = false,
    wantedStars = 0
  ): void {
    if (!this.started || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    if (!active) {
      this.engineGain?.gain.setTargetAtTime(0.03, now, 0.12);
      this.turboGain?.gain.setTargetAtTime(0, now, 0.08);
      this.screechGain?.gain.setTargetAtTime(0, now, 0.06);
      this.windGain?.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const boostMul = nitroActive ? 1.18 : 1.0;
    const baseFreq = (46 + rpmNorm * 195) * boostMul;
    this.engineOsc1?.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineOsc2?.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.04);
    this.subOsc?.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.04);

    const cutoff = 260 + rpmNorm * 1650 + (throttleActive ? 520 : 0) + (nitroActive ? 900 : 0);
    this.engineFilter?.frequency.setTargetAtTime(cutoff, now, 0.05);
    const eVol = (throttleActive ? 0.24 : 0.11) + rpmNorm * 0.1 + (nitroActive ? 0.06 : 0);
    this.engineGain?.gain.setTargetAtTime(eVol, now, 0.06);

    // Subtle turbo spool whine above 40% RPM (or louder on Nitro!)
    const tVol = nitroActive
      ? 0.095
      : throttleActive
        ? Math.max(0, (rpmNorm - 0.38) * 0.065)
        : 0;
    this.turboOsc?.frequency.setTargetAtTime(980 + rpmNorm * 1650 + (nitroActive ? 680 : 0), now, 0.06);
    this.turboGain?.gain.setTargetAtTime(tVol, now, 0.08);

    // Tire screech during drift or heavy lateral slip
    this.screechGain?.gain.setTargetAtTime(driftIntensity * 0.22, now, 0.04);
    this.screechFilter?.frequency.setTargetAtTime(1150 + driftIntensity * 480, now, 0.05);

    // High-speed wind rush (+ nitro jet whoosh)
    const windAmt = Math.min(1, speedKmh / 240);
    this.windGain?.gain.setTargetAtTime(windAmt * windAmt * 0.16 + (nitroActive ? 0.12 : 0), now, 0.06);
    this.windFilter?.frequency.setTargetAtTime(300 + windAmt * 900 + (nitroActive ? 1100 : 0), now, 0.06);

    // Distant police siren whoop when Wanted Heat >= 2 stars
    if (wantedStars >= 2 && !this.muted) {
      if (now >= this.sirenTimer) {
        this.sirenTimer = now + Math.max(1.35, 2.8 - wantedStars * 0.28);
        this.playSirenWhoop(wantedStars);
      }
    }

    // Crisp upshift exhaust pop
    if (gearIndex > this.lastGear && this.lastGear > 0 && throttleActive) {
      this.playExhaustPop();
    }
    this.lastGear = gearIndex;
  }

  private playSirenWhoop(stars: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.linearRampToValueAtTime(980, now + 0.42);
    osc.frequency.linearRampToValueAtTime(620, now + 0.85);
    const vol = Math.min(0.055, 0.02 + stars * 0.007);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.18);
    g.gain.linearRampToValueAtTime(0.001, now + 0.88);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.9);
  }

  private playExhaustPop(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playCheckpointChime(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [587.33, 880].forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.07);
      g.gain.setValueAtTime(0.14, now + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.32);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.35);
    });
  }

  public playImpactThud(strength: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.42, 0.08 + strength * 0.32);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
