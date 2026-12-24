const BAR = 8; // seconds per chord
// A slow four-chord loop (Fmaj9, Cmaj7/E, Dm9, Bbmaj7), MIDI notes, bass first.
const CHORDS = [
  [41, 53, 57, 60, 64, 67],
  [40, 52, 55, 59, 64],
  [38, 50, 53, 57, 60, 64],
  [34, 50, 53, 57, 62],
];
const MELODY = [72, 74, 76, 79, 81, 84]; // C major pentatonic, so any note fits any chord
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/**
 * Warehouse ambience made with Web Audio, no sound files: a low building hum, a soft
 * motor whir that rises with how many robots are moving, a short chime per delivery,
 * and calm generated music (soft pad chords and sparse music-box notes in a long reverb).
 * Browsers only allow audio after a click, so start() is called from a button.
 */
export class Ambience {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private whir!: GainNode;
  private musicBus!: GainNode;
  private lastChime = 0;
  muted = false;
  musicOn = true;

  get started(): boolean {
    return this.ctx !== null;
  }

  start(): void {
    if (this.ctx) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 2.5);
    this.master.connect(ctx.destination);

    // Brown noise: the room tone of a big building.
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      data[i] = last * 3.5;
    }
    const noise = (cutoff: number, q: number, gain: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = cutoff;
      filter.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(filter).connect(g).connect(this.master);
      src.start();
      return g;
    };
    noise(90, 0.7, 0.5); // hum
    this.whir = noise(620, 4, 0); // electric drive whir, set by activity()
    this.startMusic(ctx);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 1.2);
  }

  private startMusic(ctx: AudioContext): void {
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0;
    this.musicBus.gain.setTargetAtTime(this.musicOn ? 1 : 0, ctx.currentTime, 2);
    // Long, soft reverb from a decaying noise impulse: the hall the music plays in.
    const len = Math.floor(ctx.sampleRate * 3.5);
    const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = impulse.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5;
    }
    const verb = ctx.createConvolver();
    verb.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = 0.6;
    this.musicBus.connect(this.master);
    this.musicBus.connect(verb).connect(wet).connect(this.master);
    let bar = 0;
    const next = () => this.playBar(ctx, CHORDS[bar++ % CHORDS.length], ctx.currentTime + 0.05);
    next();
    // shortcut: setInterval pauses in background tabs, so the music simply stops there.
    window.setInterval(next, BAR * 1000);
  }

  private playBar(ctx: AudioContext, chord: number[], t: number): void {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1100;
    lowpass.connect(this.musicBus);
    chord.forEach((note, k) => {
      // Two slightly detuned voices per note, slow swell in, slow fade out past the bar line.
      const g = ctx.createGain();
      const peak = k === 0 ? 0.05 : 0.016;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 2.5);
      g.gain.setValueAtTime(peak, t + BAR - 1);
      g.gain.linearRampToValueAtTime(0, t + BAR + 2);
      g.connect(lowpass);
      for (const [type, cents] of [['triangle', -5], ['sine', 6]] as const) {
        const o = ctx.createOscillator();
        o.type = k === 0 ? 'sine' : type;
        o.frequency.value = hz(note);
        o.detune.value = cents;
        o.connect(g);
        o.start(t);
        o.stop(t + BAR + 2.1);
      }
    });
    // Two or three music-box notes at unhurried, random moments in the bar.
    const count = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < count; i++) {
      const at = t + 0.6 + Math.random() * (BAR - 1.5);
      const f = hz(MELODY[Math.floor(Math.random() * MELODY.length)]);
      for (const [mult, level] of [[1, 0.03], [2, 0.006]]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f * mult;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(level, at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 2.8);
        o.connect(g).connect(this.musicBus);
        o.start(at);
        o.stop(at + 3);
      }
    }
  }

  /** 0..1 share of robots that moved this step. */
  activity(moving: number): void {
    if (!this.ctx) return;
    this.whir.gain.setTargetAtTime(0.05 + moving * 0.25, this.ctx.currentTime, 0.3);
  }

  /** Short two-note chime, at most a few per second however many deliveries land. */
  chime(): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.currentTime - this.lastChime < 0.35) return;
    this.lastChime = ctx.currentTime;
    const t = ctx.currentTime;
    for (const [f, at] of [[880, 0], [1318.5, 0.07]]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(0.035, t + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.35);
      o.connect(g).connect(this.master);
      o.start(t + at);
      o.stop(t + at + 0.4);
    }
  }

  /** A startled robot: a quick chirp up. Every robot has its own pitch. */
  squeak(robot: number): void {
    const pitch = 780 + (robot % 7) * 95;
    this.blip('triangle', pitch, pitch * 1.9, 0.13, 0.07);
  }

  /** Something heavy lands on the floor. */
  thud(): void {
    this.blip('sine', 130, 42, 0.2, 0.32);
  }

  private blip(type: OscillatorType, from: number, to: number, seconds: number, level: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + seconds + 0.02);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.2);
  }
}
