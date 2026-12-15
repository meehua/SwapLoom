// Render assets/icon.svg -> icon/icon.png (512x512) with Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPlaywright, launchBrowser } from './playwright.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const svg = fs.readFileSync(path.join(ROOT, 'assets', 'icon.svg'), 'utf8');
const out = path.join(ROOT, 'icon', 'icon.png');
if (!fs.existsSync(path.dirname(out))) fs.mkdirSync(path.dirname(out), { recursive: true });

const { chromium } = loadPlaywright();
const browser = await launchBrowser(chromium);
const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
await page.waitForTimeout(150);
await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 512, height: 512 }, omitBackground: true });
await browser.close();
console.log('written', out, fs.statSync(out).size);
