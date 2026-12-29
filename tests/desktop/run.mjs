// Exercise an isolated Tauri NSIS installation, with a fresh WebView2 profile.
// No IPC replacement, browser file APIs or changes to the user's main window.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { testWorkbench } from './workbench.mjs';
import { testReaders } from './readers.mjs';
import { testSpreadsheets } from './spreadsheets.mjs';

const exe = resolve(process.argv.slice(2).find((s) => !s.startsWith('--')) || 'src-tauri/target/desktop-qa/installed/paperlight-qa050.exe');
assert.equal(basename(exe), 'paperlight-qa050.exe', 'Use a QA build with a distinct application identifier');
const dir = await mkdtemp(join(tmpdir(), 'paperlight-desktop-'));
const profile = join(dir, 'user-data');
const env = { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1' };
const check = (label) => console.log('PASS  ' + label);
const start = (...files) => spawn(exe, files, { cwd: dir, env, windowsHide: true, stdio: 'ignore' });
const failures = [];
let proc, browser, page;

async function until(fn, message, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw new Error(message);
}

async function launch(...paths) {
  proc = start(...paths);
  const endpoint = await until(async () => {
    if (proc.exitCode !== null) throw new Error('Window exited with code ' + proc.exitCode);
    for (const folder of [profile, join(profile, 'EBWebView')]) {
      const port = Number((await readFile(join(folder, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]);
      if (!port) continue;
      const url = 'http://127.0.0.1:' + port;
      const version = await fetch(url + '/json/version').then((res) => res.json()).catch(() => null);
      if (version) { console.log('WebView2', version.Browser); return url; }
    }
  }, 'WebView2 did not expose the test profile', 20000);
  browser = await chromium.connectOverCDP(endpoint, { timeout: 12000 });
  page = await until(() => browser.contexts().flatMap((c) => c.pages()).find((p) =>
    p.url().startsWith('http://tauri.localhost') || p.url().startsWith('https://tauri.localhost')), 'No local Tauri page');
  page.setDefaultTimeout(10000);
  page.on('pageerror', (err) => failures.push(err.message));
  await page.locator('#pl-launch').waitFor({ state: 'detached' });
  await page.locator('.pl-shell').waitFor();
  await page.bringToFront();
  assert.equal(await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__)), true);
  console.log('Window', page.url(), await page.title());
}

const active = () => page.locator('.pl-tab.is-active');
async function openFile(path) {
  const second = start(path);
  await until(() => second.exitCode !== null, 'The second instance did not forward ' + basename(path));
  assert.equal(second.exitCode, 0);
  await active().filter({ hasText: basename(path) }).waitFor();
  await page.locator('.pl-viewer-pending').waitFor({ state: 'detached' });
}
async function save() {
  await active().locator('.pl-tab-dirty').waitFor();
  await page.keyboard.press('Control+s');
  await active().locator('.pl-tab-dirty').waitFor({ state: 'detached' });
}
async function closeWindow(discard = false) {
  await page.locator('.pl-win-btn.is-close').click();
  if (discard) await page.getByRole('dialog').getByText('放弃更改').click();
  await until(() => proc.exitCode !== null, 'Desktop did not exit');
  assert.equal(proc.exitCode, 0);
  await browser.close().catch(() => {});
}

const file = join(dir, '编辑 与恢复.md');
const json = join(dir, '大整数.json');
console.log('Test directory', dir);
try {
  await writeFile(file, 'desktop');
  await writeFile(json, '{"id":123456789012345678}');
  await launch(file);
  await page.locator('.ProseMirror').getByText('desktop', { exact: true }).waitFor();
  await page.locator('.pl-status-btn').filter({ hasText: '0.5.0' }).waitFor();
  check('安装版 0.5.0、系统传入中文路径、真实 WebView2 启动');
  if (process.argv.includes('--smoke')) {
    await closeWindow();
  } else {
    const visual = page.locator('main .ProseMirror');
    await visual.focus();
    await page.keyboard.press('Control+Home');
    await page.keyboard.insertText('Edited-');
    await save();
    assert.equal((await readFile(file, 'utf8')).trim(), 'Edited-desktop');
    assert.ok(!(await readdir(dir)).some((n) => n.endsWith('.tmp')));
    check('Markdown 实际写盘、同目录临时文件清理');
    await openFile(json);
    await page.getByText('格式化', { exact: true }).click();
    await save();
    assert.match(await readFile(json, 'utf8'), /123456789012345678/);
    check('单实例转发、JSON 格式化长数字无损');
    await page.keyboard.press('Control+w');
    await page.keyboard.press('Control+Shift+t');
    await active().filter({ hasText: basename(json) }).waitFor();
    await page.keyboard.press('Control+w');
    await visual.focus();
    await page.keyboard.press('Control+Home');
    await page.keyboard.insertText('Recovery-');
    await writeFile(file, 'externally changed');
    await page.keyboard.press('Control+s');
    await page.locator('.pl-toast').filter({ hasText: '磁盘文件已改变' }).waitFor();
    assert.equal(await readFile(file, 'utf8'), 'externally changed');
    await page.locator('.pl-win-btn.is-close').click();
    await page.getByRole('dialog').getByText('取消').click();
    assert.ok(visual && (await visual.innerText()).startsWith('Recovery-'));
    check('重新打开已关闭标签、外部写入冲突拦截、取消关闭');
    await delay(700);
    proc.kill();
    await until(() => proc.exitCode !== null || proc.signalCode, 'Could not stop isolated test instance');
    await browser.close().catch(() => {});
    await delay(1100);
    await launch();
    await visualAfterRestart();
    await page.keyboard.press('Control+w');
    await page.getByRole('dialog').getByText('放弃更改').click();
    await active().waitFor({ state: 'detached' });
    await openFile(json);
    check('强制结束测试进程后恢复草稿，放弃更改保留外部文件');
    if (!process.argv.includes('--workbench')) {
      await testSpreadsheets({ page, dir, openFile, check });
      await testReaders({ page, dir, openFile, check });
    }
    await testWorkbench({ page, dir, openFile, check, save, until, browser });
    await closeWindow();
    check('关闭已保存窗口并正常退出');
    assert.deepEqual(failures, []);
  }
} catch (err) {
  console.error(err);
  console.error('Page errors', failures);
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText({ timeout: 2000 }).catch(() => '')).slice(-650));
    await page.screenshot({ path: join(dir, 'failure.png'), timeout: 2500 }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  if (proc && proc.exitCode === null) proc.kill();
  await browser?.close().catch(() => {});
}
async function visualAfterRestart() {
  await page.locator('.ProseMirror').getByText('Recovery-Edited-desktop').waitFor();
  await active().locator('.pl-tab-dirty').waitFor();
  assert.equal(await readFile(file, 'utf8'), 'externally changed');
}
