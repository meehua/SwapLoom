// Local WebUI verification: serves webroot with a stubbed ksu bridge and captures screenshots.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, launchBrowser } from '../../scripts/playwright.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const WEB = path.join(ROOT, 'webroot');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const { chromium } = loadPlaywright();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(WEB, p);
  if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await launchBrowser(chromium);

const problems = [];
async function open(ctxOpts, url) {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript({ path: path.join(__dirname, 'stub.js') });
  const page = await ctx.newPage();
  page.on('console', msg => { if (msg.type() === 'error') problems.push(`[console] ${url}: ${msg.text()}`); });
  page.on('pageerror', err => problems.push(`[pageerror] ${url}: ${err.message}`));
  page.on('requestfailed', req => problems.push(`[reqfail] ${req.url()} ${req.failure()?.errorText}`));
  await page.goto(base + url, { waitUntil: 'load' });
  await page.waitForFunction(() => { const el = document.querySelector('#bootScreen'); return el && (el.hidden || el.classList.contains('is-done')); }, null, { timeout: 8000 });
  await page.waitForTimeout(450);
  return { ctx, page };
}
async function tab(page, name) {
  await page.evaluate(n => {
    const el = [...document.querySelectorAll(`[data-tab="${n}"]`)].find(e => e.offsetParent !== null);
    el.click();
  }, name);
  await page.waitForTimeout(500);
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false });

const MOBILE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' };
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, locale: 'zh-CN' };

// 1. Mobile light: all tabs
{
  const { ctx, page } = await open({ ...MOBILE, colorScheme: 'light' }, '/index.html?scenario=full');
  for (const t of ['overview', 'zram', 'loop', 'settings']) {
    await tab(page, t);
    await shot(page, `mobile-light-${t}`);
  }
  // full-page captures for scroll-length inspection
  for (const t of ['overview', 'zram', 'loop', 'settings']) {
    await tab(page, t);
    await page.screenshot({ path: path.join(OUT, `mobile-light-${t}-full.png`), fullPage: true });
  }
  await ctx.close();
}
// 2. Mobile dark
{
  const { ctx, page } = await open({ ...MOBILE, colorScheme: 'dark' }, '/index.html?scenario=full');
  await shot(page, 'mobile-dark-overview');
  for (const t of ['overview', 'zram', 'loop', 'settings']) {
    await tab(page, t);
    await shot(page, `mobile-dark-${t}`);
  }
  await ctx.close();
}
// 3. Empty scenario (nothing configured/active)
{
  const { ctx, page } = await open({ ...MOBILE, colorScheme: 'light' }, '/index.html?scenario=empty');
  for (const t of ['overview', 'zram', 'loop']) {
    await tab(page, t);
    await shot(page, `empty-light-${t}`);
  }
  await ctx.close();
}
// 4. Direct-file fallback scenario
{
  const { ctx, page } = await open({ ...DESKTOP, colorScheme: 'light' }, '/index.html?scenario=direct');
  await tab(page, 'loop');
  await shot(page, 'desktop-light-loop-direct');
  await ctx.close();
}
// 5. Desktop light all tabs
{
  const { ctx, page } = await open({ ...DESKTOP, colorScheme: 'light' }, '/index.html?scenario=full');
  for (const t of ['overview', 'zram', 'loop', 'settings']) {
    await tab(page, t);
    await shot(page, `desktop-light-${t}`);
  }
  await ctx.close();
}
// 6. Desktop dark overview + settings
{
  const { ctx, page } = await open({ ...DESKTOP, colorScheme: 'dark' }, '/index.html?scenario=full');
  await shot(page, 'desktop-dark-overview');
  await tab(page, 'settings');
  await shot(page, 'desktop-dark-settings');
  await ctx.close();
}

await browser.close();
server.close();
console.log('shots written to', OUT);
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exitCode = 1; } else { console.log('no console/page errors'); }
