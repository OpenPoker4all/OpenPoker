// SPDX-License-Identifier: AGPL-3.0-only
// Loaded into the server under test (node --import). Reports how busy it is, once a second, over IPC.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { isMainThread } from 'node:worker_threads';
import { singleThreadSpeed } from './speed.mjs';

const REPORT_MS = 1000;
const NS_PER_MS = 1e6;

if (isMainThread && process.send && process.env.TABLE_LOAD_PROBE === '1') {
  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  let cpu = process.cpuUsage(), at = performance.now(), loop = performance.eventLoopUtilization();
  setInterval(() => {
    const used = process.cpuUsage(cpu), now = performance.now(), busy = performance.eventLoopUtilization(loop);
    process.send({
      kind: 'probe', at: Date.now(), upSeconds: process.uptime(),
      cpuPercent: (used.user + used.system) / 1000 / (now - at) * 100,
      loopBusyPercent: busy.utilization * 100,
      loopP99Ms: delay.percentile(99) / NS_PER_MS, loopMaxMs: delay.max / NS_PER_MS,
      rssMb: process.memoryUsage().rss / 1024 / 1024,
    });
    cpu = process.cpuUsage(); at = now; loop = performance.eventLoopUtilization(); delay.reset();
  }, REPORT_MS).unref();
  process.on('message', (message) => {
    if (message === 'speed') process.send({ kind: 'speed', opsPerSecond: singleThreadSpeed() });
  });
  // The channel must not keep a stopping server alive.
  process.channel.unref();
}
