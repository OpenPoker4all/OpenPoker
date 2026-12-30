// Starts a built app and looks at its window over the DevTools protocol.
//   node smoke.mjs <app>          without a network: the retry page must appear
//   node smoke.mjs <app> --live   the operator's site must open
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const app = path.resolve(process.argv[2]);
const live = process.argv.includes('--live');
const PORT = 9444;
const child = spawn(path.join(app, 'Contents/MacOS', path.basename(app, '.app')), [
  `--remote-debugging-port=${PORT}`, ...(live ? [] : ['--host-resolver-rules=MAP * ~NOTFOUND']),
], {
  // The first two are switches the player app must ignore; the last one must not turn it into Node.
  env: { ...process.env, GGPOKER_SERVER_URL: 'http://127.0.0.1:9', GGPOKER_DEV: '1', ELECTRON_RUN_AS_NODE: '1' },
  stdio: 'inherit',
});
let exited = false;
child.once('exit', () => { exited = true; });

async function evaluate(target, expression) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const answer = (id) => new Promise((resolve) => {
    socket.addEventListener('message', ({ data }) => { const message = JSON.parse(data); if (message.id === id) resolve(message.result); });
  });
  try {
    const value = answer(1);
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    const shot = answer(2);
    socket.send(JSON.stringify({ id: 2, method: 'Page.captureScreenshot' }));
    return { value: (await value).result.value, png: Buffer.from((await shot).data, 'base64') };
  } finally {
    socket.close();
  }
}

try {
  // A profile that has been online shows the site's own saved retry page, a new one shows the app's.
  const wanted = live ? /^(?![\s\S]*Can.t reach)[\s\S]{50}/ : /Try again/;
  let page;
  let png;
  for (let i = 0; i < 60 && !page; i += 1) {
    await sleep(1000);
    assert.equal(exited, false, 'the app quit');
    const targets = await fetch(`http://127.0.0.1:${PORT}/json`).then((res) => res.json(), () => []);
    const target = targets.find((item) => item.type === 'page' && (!live || item.url.startsWith('https://')));
    if (!target) continue;
    // A page replaced while it is being read never answers.
    const seen = await Promise.race([sleep(5000), evaluate(target, `JSON.stringify({
      text: document.body?.innerText ?? '', bridge: Object.keys(window.ggDesktop ?? {}), node: typeof require + typeof process,
    })`).catch(() => null)]);
    const found = seen?.value && JSON.parse(seen.value);
    if (found && wanted.test(found.text)) [page, png] = [found, seen.png];
  }
  assert.ok(page, `no window showed ${wanted}`);
  fs.writeFileSync(path.join(path.dirname(app), live ? 'live.png' : 'offline.png'), png);
  assert.ok(page.bridge.includes('updateStatus'), 'the window controls are connected');
  assert.equal(page.node, 'undefinedundefined', 'the page has no access to Node');
  console.log(`${live ? 'Live' : 'Offline'} start verified.`);
} finally {
  child.kill();
}
