// Shared Playwright resolver for local WebUI tests and icon rendering.
// Run `npm install` once (devDependency: playwright), or set NODE_PATH to an
// existing Playwright installation. CHROME_PATH can point at a browser binary.
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function loadPlaywright() {
  try {
    return require('playwright');
  } catch (e) {
    throw new Error('未找到 playwright：请在仓库根目录执行 npm install，或设置 NODE_PATH 指向已安装的 playwright。');
  }
}

export function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p)) || null;
}

export async function launchBrowser(chromium, options = {}) {
  const executablePath = findBrowser();
  return chromium.launch(executablePath ? { ...options, executablePath, headless: true } : { ...options, headless: true });
}
