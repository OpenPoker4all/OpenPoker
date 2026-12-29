// Casino sounds: decoded once on first use and played through Web Audio, so effects start on time, loops
// join without a gap and nothing is fetched until a casino game opens. Settings live in lib/sound.ts.
import { sound } from '../../lib/sound';
import type { Channel } from '../../lib/soundMix';
import { LOOP_PAD, LOOP_SECONDS } from './loops';

const BASE = '/assets/sounds/casino/';
const FADE = 0.12;

export type LoopName = keyof typeof LOOP_SECONDS;
export type World = 'olympus' | 'disco' | 'robo' | 'clover' | 'samurai' | 'jungle' | 'salon' | 'orbit';
export type Cue =
  | 'chip-place' | 'chip-stack' | 'card-slide' | 'card-flip' | 'ball-tick' | 'ball-drop' | 'dice-shake' | 'dice-roll'
  | 'reel-start' | 'reel-stop' | 'riser' | 'win-small' | 'win-medium' | 'win-big' | 'coin-shower' | 'cash-out'
  | 'lose' | 'push' | 'blackjack' | 'rocket-launch' | 'explosion'
  | `win-${'olympus' | 'disco' | 'robo' | 'clover' | 'samurai' | 'jungle'}` | `big-${'olympus' | 'disco' | 'robo' | 'clover' | 'samurai' | 'jungle'}`;
export type PlayOptions = Readonly<{ volume?: number; rate?: number; pan?: number; delay?: number }>;
export type LoopHandle = Readonly<{ setRate: (rate: number) => void; setVolume: (volume: number) => void; stop: (fadeSeconds?: number) => void }>;

const SILENT: LoopHandle = Object.freeze({ setRate: () => {}, setVolume: () => {}, stop: () => {} });
const THEME_VOLUME = 0.34;

class CasinoSound {
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();

  private context(): AudioContext | null {
    if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return null;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      // Browsers hold audio until the first gesture; any tap or key resumes it.
      const resume = () => { if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {}); };
      window.addEventListener('pointerdown', resume, { passive: true });
      window.addEventListener('keydown', resume);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private load(name: string): Promise<AudioBuffer | null> {
    const ctx = this.context();
    if (!ctx) return Promise.resolve(null);
    const known = this.buffers.get(name);
    if (known) return known;
    const loading = fetch(`${BASE}${name}.mp3`)
      .then((r) => { if (!r.ok) throw new Error(`Sound ${name}: ${r.status}`); return r.arrayBuffer(); })
      .then((data) => ctx.decodeAudioData(data))
      .catch(() => { this.buffers.delete(name); return null; }); // a missing sound never stops a game; the next play retries
    this.buffers.set(name, loading);
    return loading;
  }

  /** Fetches cues ahead of their first use. */
  warm(names: readonly (Cue | LoopName)[]) {
    if (sound.enabled) names.forEach((n) => { void this.load(n); });
  }

  play(name: Cue, { volume = 1, rate = 1, pan = 0, delay = 0 }: PlayOptions = {}) {
    const level = sound.level('sfx', volume);
    if (!level) return;
    const asked = performance.now();
    void this.load(name).then((buffer) => {
      const ctx = this.ctx;
      const late = (performance.now() - asked) / 1000;
      // A cue that arrives long after its moment is noise, so it is dropped.
      if (!buffer || !ctx || ctx.state !== 'running' || late > delay + 0.4) return;
      const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: rate });
      source.connect(new GainNode(ctx, { gain: level })).connect(new StereoPannerNode(ctx, { pan })).connect(ctx.destination);
      source.start(ctx.currentTime + Math.max(0, delay - late));
    });
  }

  loop(name: LoopName, { volume = 1, rate = 1, channel = 'sfx' as Channel, fadeIn = FADE } = {}): LoopHandle {
    const ctx = this.context();
    if (!ctx) return SILENT;
    let cue = volume;
    let speed = rate;
    let stopped = false;
    let source: AudioBufferSourceNode | null = null;
    const gain = new GainNode(ctx, { gain: 0 });
    const apply = (seconds: number) => gain.gain.setTargetAtTime(sound.level(channel, cue), ctx.currentTime, seconds / 3);
    const unsubscribe = sound.onChange(() => { if (!stopped) apply(FADE); });
    void this.load(name).then((buffer) => {
      if (!buffer || stopped) return;
      source = new AudioBufferSourceNode(ctx, {
        buffer, loop: true, loopStart: LOOP_PAD, loopEnd: LOOP_PAD + LOOP_SECONDS[name], playbackRate: speed,
      });
      source.connect(gain).connect(ctx.destination);
      source.start(0, LOOP_PAD);
      apply(fadeIn);
    });
    return {
      setRate: (next) => { speed = next; source?.playbackRate.setTargetAtTime(next, ctx.currentTime, 0.05); },
      setVolume: (next) => { cue = next; if (!stopped) apply(FADE); },
      stop: (fade = FADE) => {
        if (stopped) return;
        stopped = true;
        unsubscribe();
        gain.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
        source?.stop(ctx.currentTime + fade * 1.5);
      },
    };
  }

  /** A room's own music, on the Music channel. The lobby loop waits until the player leaves. */
  theme(world: World): () => void {
    const release = sound.holdMusic();
    const music = this.loop(`theme-${world}`, { volume: THEME_VOLUME, channel: 'music', fadeIn: 1.5 });
    return () => { music.stop(0.6); release(); };
  }
}

export const casinoSound = new CasinoSound();
