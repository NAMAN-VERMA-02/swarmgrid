/**
 * Warehouse ambience made with Web Audio, no sound files: a low building hum, a soft
 * motor whir that rises with how many robots are moving, and a short chime per delivery.
 * Browsers only allow audio after a click, so start() is called from the "Clock in" button.
 */
export class Ambience {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private whir!: GainNode;
  private lastChime = 0;
  muted = false;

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

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.2);
  }
}
