// A player confirms an email address, forgets the password and gets back in by a mailed link. Disposable local account and mail service only.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { startServer } from '../server/test-helpers.js';

const OLD = 'forgotten-password', NEW = 'remembered-password', ADDRESS = 'forgetful@mail.example';
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/account-email');
await mkdir(artifacts, { recursive: true });
const outbox = [], errors = [];
let srv, web, browser, page;
const mail = http.createServer((req, res) => {
  let text = '';
  req.on('data', (part) => { text += part; });
  req.on('end', () => { outbox.push(JSON.parse(text)); res.end('{}'); });
});
try {
  await new Promise((resolve) => mail.listen(0, '127.0.0.1', resolve));
  const webPort = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const origin = `http://127.0.0.1:${webPort}`;
  srv = await startServer({ env: { GGPOKER_PUBLIC_ORIGIN: origin, OPENPLAYERS_LINK_ORIGIN: origin, RESEND_API_KEY: 'local-only', OPENPLAYERS_MAIL_FROM: 'test@mail.example', RESEND_API_URL: `http://127.0.0.1:${mail.address().port}/` } });
  const account = (await srv.post('/api/auth/register', { body: { login: 'forgetful', nick: 'Forgetful', password: OLD } })).data;
  const app = path.resolve(import.meta.dirname, '..');
  web = await createServer({ root: app, configFile: path.join(app, 'vite.config.ts'), envDir: srv.dataDir, cacheDir: path.join(srv.dataDir, 'vite'),
    plugins: [{ name: 'dev-version', configureServer: (server) => { server.middlewares.use('/api/version', (_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"version":"dev","build":"dev"}'); }); } }],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': { target: srv.base, changeOrigin: true }, '/ws': { target: srv.base.replace('http:', 'ws:'), ws: true, changeOrigin: true } } } });
  await web.listen();
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  // `entered` is false for a link opened in a fresh browser, as from a mail program.
  const open = async (url, { token = null, entered = true, width = 1280 } = {}) => {
    page = await (await browser.createBrowserContext()).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width, height: 900, ...(width < 768 ? { isMobile: true, hasTouch: true } : {}) });
    await page.evaluateOnNewDocument((token, entered) => {
      if (token) localStorage.setItem('ggpoker.token', token);
      if (entered) { sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }
    }, token, entered);
    await page.goto(url);
    await page.waitForSelector('.ls', { hidden: true }); // The loading screen takes no typing behind it.
  };
  const press = async (text) => {
    const found = await page.waitForFunction((text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text && !b.disabled && b.checkVisibility()), { polling: 100 }, text);
    await found.asElement().evaluate((b) => b.click());
  };
  const fill = async (selector, value) => {
    await page.waitForFunction((selector) => {
      const field = document.querySelector(selector);
      if (!field || window.steady?.field !== field) { window.steady = { field, since: performance.now() }; return false; }
      return performance.now() - window.steady.since > 700;
    }, { polling: 100 }, selector);
    await page.$eval(selector, (input) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.type(selector, value);
  };
  const says = (selector, text) => page.waitForFunction((selector, text) => document.querySelector(selector)?.textContent.includes(text), { polling: 100 }, selector, text);
  const shot = async (name) => {
    for (const width of [320, 390, 1280]) {
      await page.setViewport({ width, height: 900 });
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} fits at ${width}px`);
      await page.screenshot({ path: path.join(artifacts, `${name}-${width}.png`) });
    }
  };
  const mailedLink = async (count) => {
    for (let i = 0; i < 100 && outbox.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(outbox.length, count);
    assert.deepEqual(outbox.at(-1).to, [ADDRESS]);
    return outbox.at(-1).text.match(/http:\S+/)[0];
  };

  await open(`${origin}/#/my-page?tab=security`, { token: account.token });
  await fill('.account-email-panel input[type="email"]', ADDRESS);
  await fill('.account-email-panel input[type="password"]', OLD);
  await press('Send confirmation link');
  await says('.account-email-panel', 'We sent a link');
  await page.$eval('.account-email-panel', (e) => e.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(artifacts, 'panel-1280.png') });

  await open(await mailedLink(1), { entered: false, width: 390 });
  await page.waitForSelector('.email-link .login2-cta');
  assert.equal((await srv.get('/api/account/email', { token: account.token })).data.confirmed, false, 'opening the link alone confirms nothing');
  await shot('confirm');
  await fill('#email-link-password', OLD);
  await press('Confirm this address');
  await says('.email-link', 'You can now use this address');

  await open(`${origin}/#/login`);
  await press('Forgot password?');
  await fill('#forgot-id', 'forgetful');
  await shot('ask');
  await press('Email me a link');
  await says('.login2-modal', 'a link is on its way');
  await press('Use a recovery code instead');
  await page.waitForSelector('#recover-code');

  const link = await mailedLink(2);
  await open(link, { entered: false, width: 390 });
  await page.waitForSelector('#email-link-password');
  await shot('reset');
  await fill('#email-link-password', NEW);
  await press('Set new password');
  await page.waitForFunction(() => !document.querySelector('.email-link') && localStorage.getItem('ggpoker.token'), { polling: 100 });
  const signIn = async (password) => (await srv.post('/api/auth/login', { body: { login: 'forgetful', password } })).status;
  assert.deepEqual([await signIn(OLD), await signIn(NEW)], [400, 200]);

  await open(link, { entered: false });
  await fill('#email-link-password', 'third-password');
  await press('Set new password');
  await says('.email-link [role="alert"]', 'no longer works');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, artifacts }));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser?.close(); await web?.close(); await srv?.stop(); mail.closeAllConnections(); mail.close();
}
// Only a passed run gets here. The page server can leave its compiler connected, which would keep this process open.
process.exit(0);
