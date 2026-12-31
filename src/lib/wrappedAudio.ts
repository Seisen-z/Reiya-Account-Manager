/**
 * High-energy, slide-reactive Web Audio API synth-pop soundtrack for Reiya Wrapped.
 * Dynamically scales drums, bassline, filtered synth stabs, and soaring arpeggio melodies
 * based on the current Wrapped slide — from hype intro to peak drop and celebratory finale.
 */

// 4-bar celebratory synth-pop progression (D minor -> Bb major -> F major -> C major)
const PROGRESSION = [
  { root: 73.42, chord: [293.66, 349.23, 440.0, 523.25], melody: [587.33, 659.25, 698.46, 880.0] },
  { root: 58.27, chord: [233.08, 293.66, 349.23, 440.0], melody: [587.33, 698.46, 880.0, 932.33] },
  { root: 87.31, chord: [261.63, 349.23, 440.0, 523.25], melody: [698.46, 783.99, 880.0, 1046.5] },
  { root: 65.41, chord: [261.63, 329.63, 392.0, 523.25], melody: [659.25, 783.99, 880.0, 1174.66] },
];

export class WrappedSoundtrack {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private timer: number | null = null;
  private step = 0;
  private slide = 0;
  private muted = false;
  private running = false;

  start() {
    if (this.running) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();

      // Master compressor keeps the groove loud, punchy, and distortion-free
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-16, ctx.currentTime);
      comp.knee.setValueAtTime(14, ctx.currentTime);
      comp.ratio.setValueAtTime(4.5, ctx.currentTime);
      comp.attack.setValueAtTime(0.004, ctx.currentTime);
      comp.release.setValueAtTime(0.14, ctx.currentTime);
      comp.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.exponentialRampToValueAtTime(this.muted ? 0.0001 : 0.62, ctx.currentTime + 0.35);
      master.connect(comp);

      // Pre-generate crisp white noise buffer for hi-hats, claps & transition risers
      const buf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

      this.ctx = ctx;
      this.master = master;
      this.noiseBuf = buf;
      this.running = true;
      this.step = 0;
      if (ctx.state === "suspended") void ctx.resume().catch(() => {});

      // 124 BPM 16th-note clock (~121ms per step) for tight modern pop groove
      const stepMs = 121;
      this.tick();
      this.timer = window.setInterval(() => this.tick(), stepMs);
    } catch {
      // Audio unavailable
    }
  }

  unlock() {
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
  }

  setSlide(slideIndex: number) {
    this.slide = Math.max(0, Math.min(7, slideIndex));
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(muted ? 0.0001 : 0.62, now, 0.04);
  }

  isMuted() {
    return this.muted;
  }

  playSlideWhoosh(celebration = false) {
    if (this.muted || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Airy filtered noise sweep
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(550, now);
      bp.frequency.exponentialRampToValueAtTime(celebration ? 4200 : 2800, now + 0.18);
      bp.Q.setValueAtTime(1.8, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(celebration ? 0.24 : 0.16, now + 0.06);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.master);
      src.start(now);
      src.stop(now + 0.26);
    }

    // Punchy synth chime / fanfare hit
    const freqs = celebration ? [587.33, 698.46, 880.0, 1174.66] : [587.33, 880.0];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = celebration ? "sawtooth" : "triangle";
      const filt = ctx.createBiquadFilter();
      filt.type = "lowpass";
      filt.frequency.setValueAtTime(celebration ? 3200 : 2400, now);
      osc.frequency.setValueAtTime(f, now + idx * 0.04);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.04);
      gain.gain.linearRampToValueAtTime(celebration ? 0.18 : 0.14, now + idx * 0.04 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.04 + (celebration ? 0.55 : 0.26));
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(this.master!);
      osc.start(now + idx * 0.04);
      osc.stop(now + idx * 0.04 + (celebration ? 0.58 : 0.28));
    });
  }

  stop() {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ctx && this.master) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      try {
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0.0001, now, 0.04);
        window.setTimeout(() => { void ctx.close().catch(() => {}); }, 200);
      } catch {
        void ctx.close().catch(() => {});
      }
    }
    this.ctx = null;
    this.master = null;
  }

  /** Intensity tier (1..4) mapped to each Wrapped slide so energy builds to the drop & finale. */
  private intensity(): number {
    switch (this.slide) {
      case 0: return 1; // Cover: upbeat intro pulse
      case 1: return 2; // Playtime: build-up with arp + snare
      case 2: return 3; // Accounts Army: full groove + bassline
      case 3: return 4; // #1 Game: PEAK DROP!
      case 4: return 3; // Top 5 Games: high energy momentum
      case 5: return 2; // Play Rhythm: groovy syncopated breakdown
      case 6: return 3; // Archetype reveal: triumphant synth drive
      default: return 4; // Final Poster: grand celebration anthem
    }
  }

  private tick() {
    if (!this.ctx || !this.master || !this.running) return;
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const s = this.step++;
    const step16 = s % 16; // 16 sixteenth-notes per bar
    const barIdx = Math.floor(s / 16) % PROGRESSION.length;
    const bar = PROGRESSION[barIdx];
    const level = this.intensity();

    // 1) Punchy four-on-the-floor pop kick (beats 0, 4, 8, 12 + syncopated kick at high energy)
    const kickHit = step16 === 0 || step16 === 4 || step16 === 8 || step16 === 12 || (level >= 3 && step16 === 14);
    if (kickHit) {
      const kick = ctx.createOscillator();
      const kg = ctx.createGain();
      kick.type = "sine";
      kick.frequency.setValueAtTime(155, now);
      kick.frequency.exponentialRampToValueAtTime(42, now + 0.09);
      kg.gain.setValueAtTime(level >= 3 ? 0.44 : 0.34, now);
      kg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      kick.connect(kg);
      kg.connect(this.master);
      kick.start(now);
      kick.stop(now + 0.15);
    }

    // 2) Crisp clap / snare on beats 2 & 4 (steps 4 and 12) for intensity >= 2
    if (level >= 2 && (step16 === 4 || step16 === 12) && this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "bandpass";
      hp.frequency.setValueAtTime(1750, now);
      hp.Q.setValueAtTime(1.1, now);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(level >= 4 ? 0.28 : 0.2, now);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      src.connect(hp);
      hp.connect(sg);
      sg.connect(this.master);
      src.start(now);
      src.stop(now + 0.13);
    }

    // 3) Crispy hi-hats on off-beats (and driving 16ths on drop slides)
    const hatHit = step16 % 2 === 0 || level >= 4;
    if (hatHit && this.noiseBuf) {
      const openHat = step16 === 2 || step16 === 6 || step16 === 10 || step16 === 14;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(7500, now);
      const hg = ctx.createGain();
      const vol = openHat ? (level >= 3 ? 0.12 : 0.08) : 0.045;
      hg.gain.setValueAtTime(vol, now);
      hg.gain.exponentialRampToValueAtTime(0.0001, now + (openHat ? 0.075 : 0.032));
      src.connect(hp);
      hp.connect(hg);
      hg.connect(this.master);
      src.start(now);
      src.stop(now + 0.085);
    }

    // 4) Bouncy octave synth bassline (sidechain-pumped off the kick!)
    const bassPattern = level >= 3
      ? [0, 2, 3, 6, 8, 10, 11, 14]
      : [0, 3, 6, 8, 11, 14];
    if (bassPattern.includes(step16)) {
      const octaveUp = step16 === 2 || step16 === 6 || step16 === 10 || step16 === 14;
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const bg = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(octaveUp ? bar.root * 2 : bar.root, now);
      filt.type = "lowpass";
      filt.frequency.setValueAtTime(level >= 3 ? 620 : 440, now);
      filt.frequency.exponentialRampToValueAtTime(160, now + 0.18);
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.linearRampToValueAtTime(level >= 3 ? 0.28 : 0.22, now + 0.012);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      osc.connect(filt);
      filt.connect(bg);
      bg.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.21);
    }

    // 5) Lush rhythmic synth chord stabs (more energetic syncopation at level >= 3)
    const chordHit = step16 === 0 || (level >= 2 && step16 === 6) || (level >= 3 && (step16 === 10 || step16 === 12));
    if (chordHit) {
      const filt = ctx.createBiquadFilter();
      filt.type = "lowpass";
      const cutoff = level >= 4 ? 2600 : level >= 3 ? 2100 : 1500;
      filt.frequency.setValueAtTime(cutoff, now);
      filt.frequency.exponentialRampToValueAtTime(520, now + 0.34);
      filt.connect(this.master);

      bar.chord.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = idx % 2 === 0 ? "sawtooth" : "triangle";
        // Subtle detune for wide chorus shimmer
        osc.detune.setValueAtTime(idx % 2 === 0 ? -7 : 7, now);
        osc.frequency.setValueAtTime(freq, now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(level >= 4 ? 0.095 : 0.075, now + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, now + (step16 === 0 ? 0.42 : 0.24));
        osc.connect(g);
        g.connect(filt);
        osc.start(now);
        osc.stop(now + 0.45);
      });
    }

    // 6) Sparkling soaring lead / arpeggio on build-up, drop, and finale slides
    const leadHit = (level >= 2 && step16 % 4 === 2) || (level >= 4 && (step16 % 2 === 1));
    if (leadHit) {
      const note = bar.melody[(step16 + barIdx) % bar.melody.length];
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = level >= 4 ? "square" : "triangle";
      osc.frequency.setValueAtTime(level >= 4 && step16 >= 12 ? note * 2 : note, now);
      filt.type = "lowpass";
      filt.frequency.setValueAtTime(2800, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(level >= 4 ? 0.11 : 0.085, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(filt);
      filt.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.18);
    }
  }
}
