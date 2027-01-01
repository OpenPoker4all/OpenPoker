// A player makes a recovery code, forgets the password and gets back in. Disposable local account only.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { startServer } from '../server/test-helpers.js';

const OLD = 'forgotten-password', NEW = 'remembered-password';
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/account-recovery');
await mkdir(artifacts, { recursive: true });
let srv, web, browser, page;
const errors = [];
try {
  const webPort = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  srv = await startServer({ env: { GGPOKER_PUBLIC_ORIGIN: `http://127.0.0.1:${webPort}` } });
  const account = (await srv.post('/api/auth/register', { body: { login: 'forgetful', nick: 'Forgetful', password: OLD } })).data;
  const app = path.resolve(import.meta.dirname, '..');
  web = await createServer({ root: app, configFile: path.join(app, 'vite.config.ts'), envDir: srv.dataDir, cacheDir: path.join(srv.dataDir, 'vite'),
    // An earlier build in this checkout must not make the page update itself halfway.
    plugins: [{ name: 'dev-version', configureServer: (server) => { server.middlewares.use('/api/version', (_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"version":"dev","build":"dev"}'); }); } }],
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': { target: srv.base, changeOrigin: true }, '/ws': { target: srv.base.replace('http:', 'ws:'), ws: true, changeOrigin: true } } } });
  await web.listen();
  const url = web.resolvedUrls.local[0], mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const open = async (route, token, width = 1280, remembered = '', standalone = false) => {
    page = await (await browser.createBrowserContext()).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    // Before the page script is set: changing to a phone loads the empty page again, where storage is refused.
    await page.setViewport({ width, height: 900, ...(width < 768 ? { isMobile: true, hasTouch: true } : {}) });
    await page.evaluateOnNewDocument((token) => { if (token) localStorage.setItem('ggpoker.token', token); sessionStorage.setItem('ggpoker.entered', '1'); }, token);
    if (standalone) await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    if (remembered) await page.evaluateOnNewDocument((id) => localStorage.setItem('ggpoker.rememberLogin', id), remembered);
    await page.goto(url + '#' + route);
    await page.waitForSelector('.ls', { hidden: true }); // The loading screen takes no typing behind it.
  };
  const press = async (text) => {
    const found = await page.waitForFunction((text) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text && !b.disabled && b.checkVisibility()), { polling: 100 }, text);
    await found.asElement().evaluate((b) => b.click());
  };
  // Pages can build their panels again just after loading: type only once the field has stayed the same for a while.
  const fill = async (selector, value) => {
    await page.waitForFunction((selector) => {
      const field = document.querySelector(selector);
      if (!field || window.steady?.field !== field) { window.steady = { field, since: performance.now() }; return false; }
      return performance.now() - window.steady.since > 700;
    }, { polling: 100 }, selector);
    await page.$eval(selector, (input) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.type(selector, value);
    assert.equal(await page.$eval(selector, (input) => input.value), value);
  };
  // A free Club request asks for an account, without sending a request or looping through guest play.
  await open('/login?returnTo=c%2Fplayers-room&form=register', null, 320, 'ReturningPlayer');
  await page.setViewport({ width: 320, height: 640, isMobile: true, hasTouch: true });
  await page.waitForSelector('#signup-name-rule');
  assert.match(await page.$eval('.login2-cta', el => el.textContent), /return to club/i);
  assert.equal(await page.$eval('.login2-cta', el => el.getBoundingClientRect().bottom <= innerHeight), true);
  assert.equal(await page.$('#login-email'), null);
  await page.type('#login-id', 'Jo');
  await page.keyboard.press('Tab');
  assert.equal(await page.$eval('#login-id', el => el.getAttribute('aria-invalid')), 'true');
  await press('Back to club');
  await page.waitForFunction(() => location.hash === '#/c/players-room');
  await page.browserContext().close();

  const credentials = () => page.$$eval('#login-id,#login-password', fields => fields.map(field => field.value));
  for (const [width, route] of [[390, '/login'], [1280, '/login?form=register']]) {
    await open(route, null, width, 'ReturningPlayer');
    if (width === 390) await press('Create account');
    await page.waitForSelector('#signup-name-rule');
    assert.deepEqual(await credentials(), ['', ''], 'signup starts blank with a remembered login');
    await press('Log in');
    assert.deepEqual(await credentials(), ['ReturningPlayer', '']);
    await page.type('#login-password', OLD);
    await press('Create account');
    assert.deepEqual(await credentials(), ['', ''], 'no sign-in details carry over to signup');
    await page.type('#login-id', 'NewPlayer');
    await press('Create account');
    assert.deepEqual(await credentials(), ['NewPlayer', ''], 'reselecting the active tab keeps typed text');
    if (width === 390) {
      await fill('#login-id', 'forgetful'); // Already registered in this sandbox.
      await page.type('#login-password', OLD);
      const rejected = page.waitForResponse(r => r.url().endsWith('/api/auth/register'));
      await press('Create account & play→');
      assert.equal((await rejected).ok(), false);
      assert.equal(await page.evaluate(() => localStorage.getItem('ggpoker.rememberLogin')), 'ReturningPlayer');
    }
    await press('Log in');
    assert.deepEqual(await credentials(), ['ReturningPlayer', '']);
    await page.browserContext().close();
  }

  const shot = async (name) => {
    for (const width of [320, 390, 1280]) {
      await page.setViewport({ width, height: 900 });
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} fits at ${width}px`);
      await page.screenshot({ path: path.join(artifacts, `${name}-${width}.png`) });
    }
  };

  await open('/my-page?tab=security', account.token);
  await page.waitForSelector('.recovery-panel input');
  assert.match(await page.$eval('.recovery-panel', (e) => e.textContent), /Not set/);
  await fill('.recovery-panel input', OLD);
  await press('Create recovery code');
  await page.waitForSelector('.recovery-code');
  const code = await page.$eval('.recovery-code', (e) => e.textContent);
  await page.$eval('.recovery-panel', (e) => e.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(artifacts, 'new-code-1280.png') });
  await press('I have saved it');
  await page.waitForFunction(() => /Ready/.test(document.querySelector('.recovery-panel')?.textContent || ''), { polling: 100 });

  await open('/login');
  await press('Forgot password?');
  await page.waitForSelector('#recover-code');
  await shot('reset');
  await fill('#recover-id', 'forgetful');
  await fill('#recover-code', 'AAAAA-AAAAA-AAAAA-AAAAA');
  await fill('#recover-password', NEW);
  await press('Set new password');
  await page.waitForFunction(() => /do not match/.test(document.querySelector('.login2-modal [role="alert"]')?.textContent || ''), { polling: 100 });
  await fill('#recover-code', code.toLowerCase());
  await press('Set new password');
  await press('Make a new recovery code');
  await page.waitForSelector('.recovery-code');
  assert.notEqual(await page.$eval('.recovery-code', (e) => e.textContent), code);
  await shot('changed');
  await press('I have saved it, continue');
  await page.waitForFunction(() => !document.querySelector('.login2') && localStorage.getItem('ggpoker.token'), { polling: 100 });
  const signIn = async (password) => (await srv.post('/api/auth/login', { body: { login: 'forgetful', password } })).status;
  assert.deepEqual([await signIn(OLD), await signIn(NEW)], [400, 200]);

  // A new account is shown its code once, before anything else, and the code works.
  for (const [name, width, from] of [['desktopnew', 1280, '/login'], ['phonenew', 390, '/login'], ['installednew', 390, '/login'], ['marketnew', 1280, '/login?returnTo=marketplace']]) {
    await open(from, null, width, '', name === 'installednew');
    if (width < 768) await press('Create account');
    else await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.trim() === 'Create account').click());
    await fill('#login-id', name); await fill('#login-password', OLD);
    await press('Create account & play→');
    await page.waitForSelector('.signup-recovery .recovery-code');
    const first = await page.$eval('.signup-recovery .recovery-code', (e) => e.textContent);
    // The page fades in after signing up; picture it at rest.
    await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'), { polling: 100 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await page.screenshot({ path: path.join(artifacts, `signup-${name}.png`) });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `sign-up code fits at ${width}px`);
    await press('I have saved it, continue');
    await page.waitForFunction(() => !document.querySelector('.signup-recovery'), { polling: 100 });
    assert.equal(await page.$('.install-screen, .welcome-screen'), null, 'registration never blocks play on installation or a welcome dialog');
    if (width === 390) await page.waitForSelector('.mg');
    if (name === 'installednew') {
      assert.ok(await page.$('.mg details.welcome-tips-inline:not([open])'), 'tips start collapsed in the installed lobby');
      assert.equal(await page.$('.mg .install-screen'), null);
    }
    if (from.includes('marketplace')) assert.equal(await page.evaluate(() => location.hash), '#/marketplace');
    const back = await srv.post('/api/auth/recover', { body: { login: name, code: first, password: NEW } });
    assert.equal(back.status, 200, JSON.stringify(back.data));
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, artifacts }));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser?.close(); await web?.close(); await srv?.stop();
}
// Only a passed run gets here. The page server can leave its compiler connected, which would keep this process open.
process.exit(0);
