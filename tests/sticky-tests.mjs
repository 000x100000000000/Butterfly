/**
 * 頂部固定橫欄測試 / Sticky top-bar tests
 *
 * 重點：最頂的橫欄必須「真正固定在頂部」。
 * 常見陷阱：body/html 用了 overflow-x: hidden —— 那會讓它們成為滾動容器，
 * 令 position: sticky 在 Safari / Firefox 上完全失效（只有 Chrome 正常）。
 * 正確做法是 overflow-x: clip（只裁剪、不建立滾動容器）。
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import http from 'node:http';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765';
const PORT = Number(process.env.CDP_PORT || 9390);

let failures = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { failures++; console.log('  ✗ ' + m); } };
const section = t => console.log('\n▶ ' + t);

/** 開啟瀏覽器工作階段 */
async function newSession(width = 1024, height = 768, url = BASE + '/') {
  const profile = '/tmp/cdp-sticky-' + Math.random().toString(36).slice(2, 8);
  const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run',
    `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore', detached: true });
  await new Promise(r => setTimeout(r, 2600));

  const list = await new Promise((res, rej) => {
    http.get(`http://127.0.0.1:${PORT}/json/list`, r => {
      let d = ''; r.on('data', c => (d += c)); r.on('end', () => res(JSON.parse(d)));
    }).on('error', rej);
  });
  const ws = new WebSocket(list.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.on('open', r));

  let id = 0; const pending = new Map();
  ws.on('message', m => {
    const j = JSON.parse(m);
    if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); }
  });
  const send = (method, params = {}) => new Promise(r => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evaluate = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return { thrown: JSON.stringify(r.result.exceptionDetails).slice(0, 300) };
    return r.result?.result?.value;
  };
  const screenshot = async file => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(s.result.data, 'base64'));
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 3500));

  return {
    evaluate, screenshot,
    async close() {
      ws.close(); chrome.kill('SIGKILL');
      await new Promise(r => setTimeout(r, 800));
    },
  };
}

// ==================== 1. CSS 層面 ====================
section('1. CSS 設定（避免 overflow 建立滾動容器）');
{
  const css = fs.readFileSync('css/styles.css', 'utf8');
  const html = fs.readFileSync('index.html', 'utf8');
  const dash = fs.readFileSync('js/pages/teacher-dashboard.html', 'utf8');

  // body/html 必須用 clip（允許 hidden 作為舊瀏覽器 fallback，但 clip 必須存在）
  ok(/overflow-x:\s*clip/.test(css), 'styles.css 有 overflow-x: clip');
  ok(
    /overflow-x:\s*clip[\s\S]{0,400}overflow-x:\s*clip/.test(css) ||
    (css.match(/overflow-x:\s*clip/g) || []).length >= 2,
    'html 與 body 都設定了 overflow-x: clip'
  );
  // clip 必須在 hidden 之後（作為 fallback 覆蓋）
  const clipIdx = css.indexOf('overflow-x: clip');
  const hiddenIdx = css.indexOf('overflow-x: hidden');
  ok(clipIdx > hiddenIdx, 'clip 宣告在 hidden 之後（舊瀏覽器 fallback 正確）');
  ok(/position:\s*-webkit-sticky/.test(css), '有 -webkit-sticky 前綴（Safari 支援）');
  ok(/#siteHeader/.test(css), '有 #siteHeader 樣式規則');

  // 兩頁的 header 都要 sticky top-0
  ok(
    /<header[^>]*id="siteHeader"[^>]*sticky[^>]*top-0/.test(html) ||
    /<header[^>]*sticky[^>]*top-0[^>]*id="siteHeader"/.test(html),
    '主站 header 是 sticky top-0 且有 id'
  );
  ok(
    /<header[^>]*id="siteHeader"[^>]*sticky[^>]*top-0/.test(dash) ||
    /<header[^>]*sticky[^>]*top-0[^>]*id="siteHeader"/.test(dash),
    '教師儀表板 header 是 sticky top-0 且有 id'
  );
}

// ==================== 2. 執行期：橫欄確實固定在頂部 ====================
for (const [w, h] of [[1440, 900], [1024, 768], [768, 900]]) {
  section(`2. 實際捲動（${w}×${h}）`);
  const s = await newSession(w, h);

  const r = await s.evaluate(`(async () => {
    const header = document.getElementById('siteHeader');
    if (!header) return { noHeader: true };

    // 記錄捲動前的狀態
    const cs = getComputedStyle(header);
    const before = {
      position: cs.position,
      top: cs.top,
      height: Math.round(header.getBoundingClientRect().height),
    };

    // 捲動到頁面中段
    window.scrollTo(0, 900);
    await new Promise(r => setTimeout(r, 800));
    const hr = header.getBoundingClientRect();

    // 捲動到最底
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise(r => setTimeout(r, 800));
    const hr2 = header.getBoundingClientRect();

    return {
      noHeader: false,
      before,
      afterMid: { top: Math.round(hr.top), stuck: Math.abs(hr.top) < 2 },
      afterBottom: { top: Math.round(hr2.top), stuck: Math.abs(hr2.top) < 2 },
      scrollY: window.scrollY,
      // body / html 不應成為滾動容器
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
      // 沒有橫向溢出
      hasHorizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  })()`);

  ok(!r.noHeader, '找到 #siteHeader');
  ok(r.before.position === 'sticky', `position 為 sticky（${r.before.position}）`);
  ok(r.before.top === '0px', `top 為 0px（${r.before.top}）`);
  ok(r.afterMid.stuck, `捲動到中段時固定在頂部（top=${r.afterMid.top}）`);
  ok(r.afterBottom.stuck, `捲動到底部時固定在頂部（top=${r.afterBottom.top}）`);
  ok(
    r.bodyOverflowY === 'visible' && r.htmlOverflowY === 'visible',
    `body/html 不是滾動容器（body=${r.bodyOverflowY}, html=${r.htmlOverflowY}）`
  );
  ok(!r.hasHorizontalOverflow, '沒有橫向溢出');
  // 桌面尺寸橫欄應精簡；768px 以下導覽列會換行佔第二行，容許較高
  ok(
    r.before.height <= (w <= 768 ? 200 : 120),
    `橫欄高度合理（${r.before.height}px，視窗 ${w}px）`
  );

  await s.close();
}

// ==================== 3. 切換分頁後仍固定 ====================
section('3. 切換分頁後仍固定在頂部');
{
  const s = await newSession(1024, 768);
  const r = await s.evaluate(`(async () => {
    const header = document.getElementById('siteHeader');
    const out = {};
    for (const tab of ['quiz', 'matching', 'conservation', 'resources', 'species']) {
      document.querySelector('[data-tab="' + tab + '"]').click();
      await new Promise(r => setTimeout(r, 700));
      window.scrollTo(0, 900);
      await new Promise(r => setTimeout(r, 600));
      const hr = header.getBoundingClientRect();
      out[tab] = Math.round(hr.top);
    }
    return out;
  })()`);

  for (const [tab, top] of Object.entries(r)) {
    ok(Math.abs(top) < 2, `切換至 ${tab} 分頁後仍固定在頂部（top=${top}）`);
  }

  await s.close();
}

// ==================== 4. 教師儀表板頁面 ====================
section('4. 教師儀表板頁面');
{
  const s = await newSession(1024, 768, BASE + '/js/pages/teacher-dashboard.html');
  const r = await s.evaluate(`(async () => {
    const header = document.getElementById('siteHeader');
    if (!header) return { noHeader: true };
    const cs = getComputedStyle(header);
    window.scrollTo(0, 600);
    await new Promise(r => setTimeout(r, 700));
    const hr = header.getBoundingClientRect();
    return {
      noHeader: false,
      position: cs.position,
      top: cs.top,
      stuck: Math.abs(hr.top) < 2,
      rectTop: Math.round(hr.top),
      height: Math.round(hr.height),
      bodyOverflowY: getComputedStyle(document.body).overflowY,
    };
  })()`);

  ok(!r.noHeader && !r.thrown, `找到 #siteHeader${r.thrown ? '（' + r.thrown + '）' : ''}`);
  ok(r.position === 'sticky', `position 為 sticky（${r.position}）`);
  ok(r.stuck, `捲動後固定在頂部（top=${r.rectTop}）`);
  ok(r.bodyOverflowY === 'visible', `body 不是滾動容器（${r.bodyOverflowY}）`);
  ok(r.height <= 120, `橫欄高度合理（${r.height}px）`);

  await s.close();
}

console.log('\n' + '═'.repeat(56));
console.log(failures === 0 ? '✅ 固定橫欄測試通過！' : `❌ ${failures} 個測試失敗`);
console.log('═'.repeat(56));
process.exit(failures ? 1 : 0);
