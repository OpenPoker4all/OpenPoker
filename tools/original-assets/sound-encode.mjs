// ffmpeg helpers shared by the sound generators: filter, level and encode mono samples.
import { spawnSync } from 'node:child_process';
import { SR } from './sound-dsp.mjs';

export function run(cmd, args, input) {
  const res = spawnSync(cmd, args, { input, maxBuffer: 1 << 30 });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed:\n${res.stderr?.toString().slice(-800)}`);
  return res.stdout;
}

const toBuf = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
export const fromBuf = (buf) => new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const RAW_IN = ['-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', 'pipe:0'];
export const RAW_OUT = ['-f', 'f32le', '-ar', String(SR), '-ac', '1', 'pipe:1'];

/** Run samples through an ffmpeg filter chain and get samples back. */
export const ffFilter = (data, filter) => fromBuf(run('ffmpeg', [...RAW_IN, '-af', filter, ...RAW_OUT], toBuf(data)));

export function normalise(data, { rms, peak }) {
  const win = Math.round(SR * 0.05);
  let maxRms = 0;
  let maxPeak = 0;
  for (let s = 0; s < data.length; s += Math.floor(win / 2)) {
    let sum = 0;
    const end = Math.min(data.length, s + win);
    for (let i = s; i < end; i++) sum += data[i] * data[i];
    maxRms = Math.max(maxRms, Math.sqrt(sum / Math.max(1, end - s)));
  }
  for (const x of data) maxPeak = Math.max(maxPeak, Math.abs(x));
  if (maxPeak === 0) throw new Error('silent render');
  const db = (x) => 20 * Math.log10(x);
  const gainDb = Math.min(rms - db(maxRms), peak - db(maxPeak));
  const g = 10 ** (gainDb / 20);
  return data.map((x) => x * g);
}

export function encode(file, data, bitrate) {
  run('ffmpeg', [...RAW_IN, '-c:a', 'libmp3lame', '-b:a', bitrate, '-ar', String(SR), '-ac', '1',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-y', file], toBuf(data));
}
