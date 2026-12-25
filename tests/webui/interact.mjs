// Interaction test for the SwapLoom WebUI using the stubbed ksu bridge.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, launchBrowser } from '../../scripts/playwright.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(__dirname, '..', '..', 'webroot');
const { chromium } = loadPlaywright();

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(WEB, p);
  if (!file.startsWith(WEB) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await launchBrowser(chromium);
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, locale: 'zh-CN', colorScheme: 'light' });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
await ctx.addInitScript({ path: path.join(__dirname, 'stub.js') });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); }
}
const text = sel => page.locator(sel).first().innerText();
async function toastTexts() { return page.locator('.toast .toast-text').allInnerTexts(); }
async function waitToast(substr, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const t = await toastTexts();
    if (t.some(x => x.includes(substr))) return t;
    await page.waitForTimeout(60);
  }
  return null;
}
async function waitModal() {
  await page.waitForFunction(() => { const b = document.querySelector('#modalBackdrop'); return b && !b.hidden; }, null, { timeout: 2500 });
  await page.waitForTimeout(80);
}
async function confirmModal() { await waitModal(); const t = await text('#modalTitle'); await page.locator('#modalConfirm').click(); await page.waitForTimeout(60); return t; }
async function clickTab(name) {
  await page.evaluate(n => {
    const el = [...document.querySelectorAll(`[data-tab="${n}"]`)].find(e => e.offsetParent !== null);
    el.click();
  }, name);
  await page.waitForTimeout(250);
}
async function setInput(sel, value, evt = 'input') {
  await page.evaluate(([s, v, e]) => {
    const el = document.querySelector(s);
    el.value = v;
    el.dispatchEvent(new Event(e, { bubbles: true }));
  }, [sel, value, evt]);
}

await page.goto(base + '/index.html?scenario=full&fast=1', { waitUntil: 'load' });
await page.waitForFunction(() => { const el = document.querySelector('#bootScreen'); return el && (el.hidden || el.classList.contains('is-done')); }, null, { timeout: 6000 });
await page.waitForTimeout(500);

console.log('== initial overview ==');
check('title shows overview', (await text('#overviewContent')).includes('内存交换总览'));
check('memory used pct 60%', (await text('#memoryUsedPct')) === '60%');
check('hero memory value', (await text('.memory-main b')).replace(/\s/g, '').startsWith('4.47'));
check('swap pill 运行中', (await page.locator('#overviewContent').innerText()).includes('运行中'));
check('overview has exactly two module summaries', await page.locator('#overviewContent .module-card').count() === 2);
check('overview has no duplicate full swap diagnostics', await page.locator('#overviewContent .swaps-card').count() === 0);
check('mobile uses bottom navigation', await page.locator('.dock').isVisible() && !(await page.locator('.tabs').isVisible()));
check('no duplicate DOM ids', await page.evaluate(() => {
  const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
  return ids.length === new Set(ids).size;
}));

console.log('== zram tab ==');
await clickTab('zram');
check('zram size input 6144', await page.inputValue('#zramSizeNum') === '6144');
check('zram algo lz4 selected', await page.locator('#zramAlgoChips .is-selected').getAttribute('data-zalgo') === 'lz4');
check('zram status pill 运行中', (await text('#zramStatusPill')).includes('运行中'));
await page.locator('#zramPresetChips [data-zsize="4096"]').click();
await page.waitForTimeout(120);
check('preset sets 4096', await page.inputValue('#zramSizeNum') === '4096');
check('apply button enabled when dirty', !(await page.locator('#zramApplyBtn').isDisabled()));
check('dirty badge visible', await page.locator('#zramDirty').isVisible());
await page.locator('#zramApplyBtn').click();
const zTitle = await confirmModal();
check('zram reconfig modal title', zTitle.includes('重新配置 ZRAM'), zTitle);
check('zram apply toast', !!(await waitToast('ZRAM 已应用：4096MB lz4')));
await page.waitForTimeout(500);
check('zram size persisted in UI', await page.inputValue('#zramSizeNum') === '4096');
check('apply button stays available for re-apply', !(await page.locator('#zramApplyBtn').isDisabled()));
check('dirty badge hidden after apply', !(await page.locator('#zramDirty').isVisible()));

console.log('== zram compact ==');
await page.locator('#zramCompactBtn').click();
check('compact start toast is immediate', !!(await waitToast('已开始压缩整理 ZRAM')));
check('compact completion toast', !!(await waitToast('ZRAM 压缩整理已完成')));
check('modal not opened for compact', await page.locator('#modalBackdrop').isHidden());

console.log('== zram release ==');
await page.waitForTimeout(300);
await page.locator('#zramReleaseBtn').click();
const rTitle = await confirmModal();
check('release modal title', rTitle.includes('释放 ZRAM'), rTitle);
check('release toast', !!(await waitToast('已释放 zram0')));
await page.waitForTimeout(500);
const zText = await page.locator('#view-zram').innerText();
check('zram pill shows 已释放', (await text('#zramStatusPill')).includes('已释放'), await text('#zramStatusPill'));
check('release shows restart restore note', await page.locator('#zramRestartNote').isVisible());
check('zram displayed 0 B / 0 B', zText.replace(/\s/g, '').includes('0B/0B'), zText.slice(0, 180));
check('zramEnabled still checked', await page.locator('#zramEnabled').isChecked());
await page.locator('#zramApplyBtn').click();
check('re-apply after release has no modal', await page.locator('#modalBackdrop').isHidden());
check('re-apply toast', !!(await waitToast('ZRAM 已应用：4096MB lz4')));
await page.waitForTimeout(500);
check('zram pill back to 运行中', (await text('#zramStatusPill')).includes('运行中'));
check('restart note hidden after re-apply', await page.locator('#zramRestartNote').isHidden());

console.log('== zram validation ==');
await setInput('#zramSizeNum', '12');
await page.locator('#zramApplyBtn').click();
check('invalid size toast', !!(await waitToast('64')));
check('invalid input marked', await page.locator('#zramSizeNum.is-invalid').count() === 1);
await page.locator('#zramResetBtn').click();
await page.waitForTimeout(100);
check('reset restores 4096', await page.inputValue('#zramSizeNum') === '4096');
check('mem_limit is a single real input', await page.locator('input#zramMemLimit').count() === 1);
await setInput('#zramMemLimit', '256');
check('mem_limit edit marks form dirty', await page.locator('#zramDirty').isVisible());
await page.locator('#zramResetBtn').click();
await page.waitForTimeout(100);
check('mem_limit reset restores saved zero', await page.inputValue('#zramMemLimit') === '0');
check('mem_limit runtime stat remains independent', (await page.locator('#zramMemLimitStat').textContent()) === '不限');

console.log('== loop tab ==');
await clickTab('loop');
check('loop size 2048', await page.inputValue('#loopSizeNum') === '2048');
check('loop pill Loop 映射', (await text('#loopStatusPill')).includes('Loop 映射'));
check('loop stat mode Loop 映射', (await text('#loopStatMode')) === 'Loop 映射');
check('loop stat dev loop32', (await text('#loopStatDev')) === 'loop32');
await page.locator('#loopPresetChips [data-lsize="4096"]').click();
await page.waitForTimeout(120);
check('loop dirty visible', await page.locator('#loopDirty').isVisible());
await page.locator('#loopApplyBtn').click();
const lTitle = await confirmModal();
check('loop reconfig modal title', lTitle.includes('重新配置 Loop Swap'), lTitle);
check('loop apply toast', !!(await waitToast('Loop Swap 已应用：4096MB')));
await page.waitForTimeout(500);
check('loop size persisted', await page.inputValue('#loopSizeNum') === '4096');

console.log('== loop stop ==');
await page.locator('#loopStopBtn').click();
const sTitle = await confirmModal();
check('loop stop modal title', sTitle.includes('停用并释放 Loop Swap'), sTitle);
check('loop stop toast', !!(await waitToast('Loop Swap 已停用')));
await page.waitForTimeout(500);
const lText = await page.locator('#view-loop').innerText();
check('loop pill 已停用', (await text('#loopStatusPill')).includes('已停用'));
check('loop stat mode dash', (await text('#loopStatMode')) === '—');
check('loop stat dev dash', (await text('#loopStatDev')) === '—');
check('loop stat file kept 4 GB', (await text('#loopStatFile')) === '4 GB');
check('loop flow swap not active', !(await page.locator('#flowSwap').getAttribute('class')).includes('is-active'));

console.log('== loop purge ==');
await page.locator('#loopPurgeBtn').click();
const pTitle = await confirmModal();
check('loop purge modal title', pTitle.includes('删除交换文件'), pTitle);
check('loop purge toast', !!(await waitToast('删除交换文件')));
await page.waitForTimeout(500);
check('loop stat file 未创建', (await text('#loopStatFile')) === '未创建');
check('flow file sub 未创建', (await text('#flowFileSub')).includes('未创建'));
check('loop disabled checkbox reflected', !(await page.locator('#loopEnabled').isChecked()));

console.log('== loop re-enable after purge ==');
await page.locator('#loopEnabled').click();
await page.waitForTimeout(80);
await page.locator('#loopApplyBtn').click();
await page.waitForTimeout(250);
check('no modal when re-enabling inactive loop', await page.locator('#modalBackdrop').isHidden());
check('loop re-apply toast', !!(await waitToast('Loop Swap 已应用：4096MB')));
await page.waitForTimeout(500);
check('loop pill Loop 映射 again', (await text('#loopStatusPill')).includes('Loop 映射'));

console.log('== loop modal cancel ==');
await page.locator('#loopPresetChips [data-lsize="2048"]').click();
await page.waitForTimeout(100);
await page.locator('#loopApplyBtn').click();
await waitModal();
const cTitle = await text('#modalTitle');
await page.locator('#modalCancel').click();
await page.waitForTimeout(350);
check('cancel modal title', cTitle.includes('重新配置 Loop Swap'), cTitle);
check('cancel hides modal', await page.locator('#modalBackdrop').isHidden());
check('cancel does not apply', (await text('#loopStatFile')) === '4 GB');
check('cancel keeps form dirty', !(await page.locator('#loopResetBtn').isDisabled()));
await page.locator('#loopResetBtn').click();
await page.waitForTimeout(100);
check('reset form back to 4096', await page.inputValue('#loopSizeNum') === '4096');

console.log('== modal escape key ==');
await page.locator('#loopPresetChips [data-lsize="2048"]').click();
await page.waitForTimeout(80);
await page.locator('#loopApplyBtn').click();
await waitModal();
await page.keyboard.press('Escape');
await page.waitForTimeout(350);
check('escape closes modal', await page.locator('#modalBackdrop').isHidden());
check('escape does not apply', (await text('#loopStatFile')) === '4 GB');
await page.locator('#loopResetBtn').click();
await page.waitForTimeout(100);

console.log('== settings ==');
await clickTab('settings');
check('settings auto checked', await page.locator('#settingsAuto').isChecked());
check('swappiness 100', await page.inputValue('#swappinessRange') === '100');
check('logs rendered', (await text('#logView')).includes('ZRAM 应用完成'));
await page.locator('#settingsAuto').click();
await setInput('#swappinessRange', '80');
await page.waitForTimeout(100);
check('swappiness out 80', (await text('#swappinessOut')) === '80');
check('settings save enabled', !(await page.locator('#settingsSaveBtn').isDisabled()));
await page.locator('#settingsSaveBtn').click();
const setToast = await waitToast('设置已保存');
check('settings save toast', !!setToast, setToast);
await page.waitForTimeout(500);
check('swappiness runtime updated to 80', (await text('#swappinessRuntime')) === '当前运行值 80');
check('settings dirty badge hidden', !(await page.locator('#settingsDirty').isVisible()));
check('settings reset disabled', await page.locator('#settingsResetBtn').isDisabled());
check('auto now unchecked', !(await page.locator('#settingsAuto').isChecked()));
const infoText = await page.locator('.info-card').innerText();
check('info version v1.0.0', infoText.includes('v1.0.0'));
check('info framework APatch', infoText.includes('APatch'));
check('info kernel shown', infoText.includes('4.19.325'));
check('caps row has 5 caps', await page.locator('#capRow .cap').count() === 5);
check('full swap diagnostics moved to settings', (await text('#swapDiagnostics')).includes('/dev/block/zram0') && (await text('#swapDiagnostics')).includes('/dev/block/loop32'));

console.log('== theme ==');
const t0 = await page.evaluate(() => document.documentElement.dataset.theme);
await page.locator('[data-theme-choice="dark"]').click();
await page.waitForTimeout(120);
check('theme dark applied', await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
check('theme stored', await page.evaluate(() => localStorage.getItem('swaploom.theme')) === 'dark');
await page.locator('#themeToggle').click();
await page.waitForTimeout(150);
check('toggle switches to light', await page.evaluate(() => document.documentElement.dataset.theme) === 'light');
await page.locator('[data-theme-choice="auto"]').click();
await page.waitForTimeout(120);
check('auto resolves to light under light scheme', await page.evaluate(() => document.documentElement.dataset.theme) === 'light');
check('auto stored', await page.evaluate(() => localStorage.getItem('swaploom.theme')) === 'auto');

console.log('== error path ==');
await clickTab('loop');
await page.evaluate(() => window.__stub.failNext('loop_apply'));
await page.locator('#loopStopBtn').click();
await confirmModal();
const errToast = await waitToast('模拟失败');
check('error toast shown', !!errToast, errToast);
await page.waitForTimeout(500);
check('state unchanged after error', (await text('#loopStatusPill')).includes('Loop 映射'));

console.log('== async job UI and continuous editing ==');
await page.evaluate(() => window.__stub.holdJob(12));
await page.locator('#loopPresetChips [data-lsize="2048"]').click();
await page.waitForTimeout(100);
await page.locator('#loopApplyBtn').click();
const aTitle = await confirmModal();
check('async reconfig modal title', aTitle.includes('重新配置 Loop Swap'), aTitle);
await page.waitForFunction(() => { const el = document.querySelector('#busyNotice'); return el && !el.hidden; }, null, { timeout: 2200 });
check('busy notice visible while job running', !(await page.locator('#busyNotice').isHidden()));
check('busy notice names action', (await text('#busyNoticeText')).includes('Loop Swap'), await text('#busyNoticeText'));
check('apply stays enabled during job', !(await page.locator('#loopApplyBtn').isDisabled()));
await clickTab('settings');
check('page responds while job running', (await page.locator('#view-settings').getAttribute('class')).includes('is-active'));
await clickTab('loop');
check('job notice persists across tabs', !(await page.locator('#busyNotice').isHidden()));

await clickTab('zram');
await setInput('#zramSizeNum', '5120');
await page.locator('#zramApplyBtn').click();
await confirmModal();
check('second partition can be queued', !!(await waitToast('ZRAM 配置已加入队列')));
check('queued form remains editable', !(await page.locator('#zramSizeNum').isDisabled()));
await setInput('#zramSizeNum', '6144');
await page.locator('#zramApplyBtn').click();
await confirmModal();
check('latest queued config replaces older one', !!(await waitToast('只保留最新提交')));
check('queue notice has one pending config', (await text('#busyNoticeText')).includes('待执行 1 项'), await text('#busyNoticeText'));

await clickTab('settings');
if (!(await page.locator('#settingsAuto').isChecked())) await page.locator('#settingsAuto').click();
await setInput('#swappinessRange', '90');
await page.locator('#settingsSaveBtn').click();
check('settings can queue behind device jobs', !!(await waitToast('设置已加入保存队列')));
await clickTab('loop');
check('queue notice counts both pending operations', (await text('#busyNoticeText')).includes('待执行 2 项'), await text('#busyNoticeText'));
const ajToast = await waitToast('Loop Swap 已应用：2048MB', 15000);
check('async job toast', !!ajToast, ajToast);
check('latest queued zram config applied', !!(await waitToast('ZRAM 已应用：6144MB lz4', 15000)));
await page.waitForFunction(() => window.__stub.state.zSize === 6144 && window.__stub.state.swap === 90, null, { timeout: 10000 });
await page.waitForFunction(() => { const el = document.querySelector('#busyNotice'); return el && el.hidden; }, null, { timeout: 5000 });
check('busy notice hidden after queue drains', await page.locator('#busyNotice').isHidden());
check('async job result rendered', (await text('#loopStatFile')) === '2 GB', await text('#loopStatFile'));
check('queued settings applied', await page.evaluate(() => window.__stub.state.auto === 1 && window.__stub.state.swap === 90));

console.log('== logs refresh ==');
await clickTab('settings');
await page.locator('#logRefreshBtn').click();
await page.waitForTimeout(400);
check('log view still populated', (await text('#logView')).includes('loop: swapon'));

console.log('== save for reboot without swapoff ==');
await clickTab('zram');
const zRuntimeBeforeSave = await page.evaluate(() => window.__stub.state.zDisksize);
await setInput('#zramSizeNum', '5120');
await page.locator('#zramSaveBtn').click();
check('zram save-only opens no reconfig modal', await page.locator('#modalBackdrop').isHidden());
check('zram save-only confirms reboot apply', !!(await waitToast('ZRAM 配置已保存，重启后自动应用')));
await page.waitForTimeout(350);
check('zram save-only persists target', await page.evaluate(() => window.__stub.state.zSize === 5120));
check('zram save-only leaves runtime device unchanged', await page.evaluate(v => window.__stub.state.zDisksize === v, zRuntimeBeforeSave));
check('zram save-only shows pending restart note', await page.locator('#zramRestartNote').isVisible());
check('zram runtime snapshot still shows 6 GB', (await text('#zramTotalBig')).includes('6 GB'), await text('#zramTotalBig'));

await clickTab('loop');
const lRuntimeBeforeSave = await page.evaluate(() => window.__stub.state.fileBytes);
await setInput('#loopSizeNum', '3072');
await page.locator('#loopSaveBtn').click();
check('loop save-only confirms reboot apply', !!(await waitToast('Loop Swap 配置已保存，重启后自动应用')));
await page.waitForTimeout(350);
check('loop save-only persists target', await page.evaluate(() => window.__stub.state.lSize === 3072));
check('loop save-only leaves swapfile unchanged', await page.evaluate(v => window.__stub.state.fileBytes === v, lRuntimeBeforeSave));
check('loop save-only shows pending restart note', await page.locator('#loopRestartNote').isVisible());
check('loop runtime file still shows 2 GB', (await text('#loopStatFile')) === '2 GB', await text('#loopStatFile'));
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(120);
const mobileActions = await page.evaluate(() => {
  const button = document.querySelector('#loopApplyBtn').getBoundingClientRect();
  const dock = document.querySelector('.dock').getBoundingClientRect();
  return { buttonBottom: button.bottom, dockTop: dock.top };
});
check('bottom navigation does not cover form actions', mobileActions.buttonBottom <= mobileActions.dockTop, mobileActions);

console.log('== landscape busy notice ==');
await clickTab('zram');
const compactedBefore = await page.evaluate(() => window.__stub.state.zCompacted);
await page.evaluate(() => window.__stub.holdJob(4));
await page.locator('#zramCompactBtn').click();
await page.waitForFunction(() => { const el = document.querySelector('#busyNotice'); return el && !el.hidden; }, null, { timeout: 2500 });
await page.setViewportSize({ width: 915, height: 412 });
await page.waitForTimeout(180);
const landscapeLayout = await page.evaluate(() => {
  const notice = document.querySelector('#busyNotice').getBoundingClientRect();
  const header = document.querySelector('.topbar').getBoundingClientRect();
  return { noticeTop: notice.top, noticeLeft: notice.left, noticeRight: notice.right, headerBottom: header.bottom, width: innerWidth };
});
check('landscape notice stays below topbar', landscapeLayout.noticeTop >= landscapeLayout.headerBottom, landscapeLayout);
check('landscape notice stays inside viewport', landscapeLayout.noticeLeft >= 0 && landscapeLayout.noticeRight <= landscapeLayout.width, landscapeLayout);
const railLayout = await page.evaluate(() => {
  const rail = document.querySelector('.tabs').getBoundingClientRect();
  const shell = document.querySelector('.shell').getBoundingClientRect();
  return { railRight: rail.right, shellLeft: shell.left, railVisible: getComputedStyle(document.querySelector('.tabs')).display !== 'none' && rail.width > 0 };
});
check('landscape tablet uses navigation rail', railLayout.railVisible);
check('navigation rail does not overlap content', railLayout.shellLeft >= railLayout.railRight, railLayout);
await page.waitForFunction(v => window.__stub.state.zCompacted > v, compactedBefore, { timeout: 8000 });
await page.waitForFunction(() => document.querySelector('#busyNotice').hidden, null, { timeout: 4000 });

console.log('== console/page errors ==');
check('no console/page errors', errors.length === 0, errors.slice(0, 5));

await browser.close();
server.close();
console.log(`\nRESULT pass=${pass} fail=${fail}`);
if (fail) process.exitCode = 1;
