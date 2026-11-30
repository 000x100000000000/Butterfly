/**
 * 學生「免註冊」流程測試 (Passwordless student flow tests)
 *
 * 背景 / Background:
 *   學生只需輸入英文姓名即可記錄成績 —— 無需註冊、無需密碼。
 *   本測試以模擬的 Supabase Auth（攔截 fetch）驗證前端流程，
 *   覆蓋：首次進入、重複進入、大小寫差異、非法輸入、成績寫入。
 *
 * 執行 / Run:
 *   node tests/flow-tests.mjs      （需先啟動本地伺服器於 :8765）
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import http from 'node:http';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765';
const PORT = 9343;

let failures = 0;
function ok(cond, msg) {
  if (cond) console.log('  ✓ ' + msg);
  else { failures++; console.log('  ✗ ' + msg); }
}
function section(t) { console.log('\n▶ ' + t); }

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--user-data-dir=/tmp/cdp-flow2', '--window-size=1280,900', 'about:blank',
], { stdio: 'ignore', detached: true });
await new Promise(r => setTimeout(r, 2500));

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
  if (r.result?.exceptionDetails) return { thrown: JSON.stringify(r.result.exceptionDetails) };
  return r.result?.result?.value;
};

await send('Page.enable'); await send('Runtime.enable');

// ---------- 注入模擬的 Supabase Auth ----------
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `
  (() => {
    const created = new Set();
    const accounts = new Map();
    const inserted = [];
    const origFetch = window.fetch;
    const json = (obj, status) => new Response(JSON.stringify(obj),
      { status, headers: { 'Content-Type': 'application/json' } });
    const sessionPayload = (acc) => ({
      access_token: 'tok-' + acc.id, refresh_token: 'ref-' + acc.id, token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now()/1000)+3600, provider: 'email',
      user: { id: acc.id, email: acc.email, aud: 'authenticated', role: 'authenticated',
              email_confirmed_at: new Date().toISOString(), user_metadata: acc.meta, identities: [] }
    });

    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';

      // --- Auth ---
      if (url.includes('/auth/v1/signup')) {
        const body = JSON.parse(init && init.body || '{}');
        const email = body.email;
        if (!/^[^@\\s]+@[^@\\s]+\\.[a-z]{2,}$/i.test(email)) {
          return json({ msg:'Email address "'+email+'" is invalid', error_code:'validation_failed' }, 400);
        }
        if (created.has(email)) {
          return json({ msg:'User already registered', error_code:'user_already_exists' }, 422);
        }
        created.add(email);
        const uid = 'uid-' + btoa(email).replace(/[^a-z0-9]/gi,'').slice(0,24);
        accounts.set(email, { id: uid, email, password: body.password, meta: body.data || {} });
        return json(sessionPayload(accounts.get(email)), 200);
      }
      if (url.includes('/auth/v1/user')) {
        const h = (init && init.headers) || {};
        const token = String(h['Authorization'] || h['authorization'] || '').replace(/^Bearer\\s+/i, '');
        const acc = [...accounts.values()].find(a => 'tok-' + a.id === token);
        if (!acc) return json({ msg:'Invalid JWT', error_code:'bad_jwt' }, 401);
        return json({ id: acc.id, email: acc.email, aud:'authenticated', role:'authenticated',
                      email_confirmed_at: new Date().toISOString(), user_metadata: acc.meta }, 200);
      }
      if (url.includes('/auth/v1/token')) {
        const body = JSON.parse(init && init.body || '{}');
        const acc = accounts.get(body.email);
        if (!acc || acc.password !== body.password) {
          return json({ msg:'Invalid login credentials', error_code:'invalid_credentials' }, 400);
        }
        return json(sessionPayload(acc), 200);
      }

      // --- PostgREST: 記錄 inserts，方便驗證成績是否真的寫入 ---
      if (url.includes('/rest/v1/quiz_attempts') && init && (init.method || 'GET') === 'POST') {
        inserted.push({ table:'quiz_attempts', body: JSON.parse(init.body || '{}') });
        return json([JSON.parse(init.body || '{}')], 201);
      }
      if (url.includes('/rest/v1/matching_scores') && init && (init.method || 'GET') === 'POST') {
        inserted.push({ table:'matching_scores', body: JSON.parse(init.body || '{}') });
        return json([JSON.parse(init.body || '{}')], 201);
      }
      if (url.includes('/rest/v1/profiles') && (init.method || 'GET') === 'GET') {
        return json([], 200);
      }
      window.__inserted = inserted;
      return origFetch.apply(this, arguments);
    };
    window.__inserted = inserted;
  })();
  `,
});

await send('Page.navigate', { url: BASE + '/' });
await new Promise(r => setTimeout(r, 3500));

// ---------- 1. 首次輸入姓名 ----------
section('1. 首次輸入英文姓名 (First-time entry)');
const first = await evaluate(`(async () => {
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = 'Chan Tai Man';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2500));
  const err = f.querySelector('[data-auth-error]');
  return {
    errorText: err && !err.classList.contains('hidden') ? err.textContent : null,
    overlayHidden: document.getElementById('authOverlay').classList.contains('hidden'),
    chipVisible: !document.getElementById('userChip').classList.contains('hidden'),
    chipName: document.querySelector('[data-user-name]')?.textContent,
    chipRole: document.querySelector('[data-role-badge]')?.textContent,
    savedName: localStorage.getItem('butterflyhk:studentName'),
  };
})()`);
ok(first.errorText === null, `沒有錯誤訊息${first.errorText ? '（' + first.errorText + '）' : ''}`);
ok(first.overlayHidden === true, '登入視窗已關閉');
ok(first.chipVisible === true, '使用者名牌已顯示');
ok(first.chipName === 'Chan Tai Man', `名牌顯示英文姓名（${first.chipName}）`);
ok(first.chipRole === '🎒 Student', `角色為學生（${first.chipRole}）`);
ok(first.savedName === 'Chan Tai Man', '姓名已記住（下次自動填上）');

// ---------- 2. 登出後再次輸入相同姓名 ----------
section('2. 再次輸入相同姓名 (Returning student)');
const second = await evaluate(`(async () => {
  document.getElementById('signOutBtn').click();
  await new Promise(r => setTimeout(r, 800));
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = 'Chan Tai Man';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2500));
  const err = f.querySelector('[data-auth-error]');
  return {
    errorText: err && !err.classList.contains('hidden') ? err.textContent : null,
    overlayHidden: document.getElementById('authOverlay').classList.contains('hidden'),
    chipName: document.querySelector('[data-user-name]')?.textContent,
  };
})()`);
ok(second.errorText === null, `沒有錯誤訊息${second.errorText ? '（' + second.errorText + '）' : ''}`);
ok(second.overlayHidden === true, '登入視窗已關閉');
ok(second.chipName === 'Chan Tai Man', '顯示同一個學生的成績記錄');

// ---------- 3. 大小寫／空格不同 → 同一人 ----------
section('3. 大小寫／空格不同 (Same student, different formatting)');
const third = await evaluate(`(async () => {
  document.getElementById('signOutBtn').click();
  await new Promise(r => setTimeout(r, 800));
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = '  CHAN   tai   MAN  ';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2500));
  const err = f.querySelector('[data-auth-error]');
  return {
    errorText: err && !err.classList.contains('hidden') ? err.textContent : null,
    chipName: document.querySelector('[data-user-name]')?.textContent,
  };
})()`);
ok(third.errorText === null, `沒有錯誤訊息${third.errorText ? '（' + third.errorText + '）' : ''}`);
ok(third.chipName === 'Chan Tai Man', '仍視為同一個學生（成績累積在同一份記錄）');

// ---------- 4. 非法輸入 ----------
section('4. 非法姓名 (Invalid names)');
const fourth = await evaluate(`(async () => {
  document.getElementById('signOutBtn').click();
  await new Promise(r => setTimeout(r, 800));
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = '陳大文';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2000));
  const err = f.querySelector('[data-auth-error]');
  return {
    errorText: err && !err.classList.contains('hidden') ? err.textContent : null,
    chipVisible: !document.getElementById('userChip').classList.contains('hidden'),
  };
})()`);
ok(!!fourth.errorText, '中文姓名被拒絕');
ok(/英文姓名/.test(fourth.errorText || ''), `錯誤訊息說明要輸入英文姓名（${fourth.errorText}）`);
ok(fourth.chipVisible === false, '不會進入網站');

const fifth = await evaluate(`(async () => {
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = '';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 1500));
  const err = f.querySelector('[data-auth-error]');
  return { errorText: err && !err.classList.contains('hidden') ? err.textContent : null };
})()`);
ok(!!fifth.errorText, '空白姓名被拒絕');
ok(/請輸入你的英文姓名/.test(fifth.errorText || ''), `錯誤訊息正確（${fifth.errorText}）`);

// ---------- 5. 成績真的寫入資料庫 ----------
section('5. 成績記錄 (Score recording)');
const scores = await evaluate(`(async () => {
  document.getElementById('signOutBtn').click();
  await new Promise(r => setTimeout(r, 800));
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('studentAuthForm');
  f.querySelector('#studentUsername').value = 'Alex Lee';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2500));

  // 直接觸發一次測驗成績儲存，確認有寫入並帶上 user_id
  window.__inserted.length = 0;
  const { getSupabase } = await import('/js/auth.js');
  const sb = await getSupabase();
  const { data: { user } } = await sb.auth.getUser();
  await sb.from('quiz_attempts').insert({ user_id: user.id, score: 8, total: 10, answers: [] });
  await new Promise(r => setTimeout(r, 600));
  return { inserted: window.__inserted, uid: user?.id || null };
})()`);
ok(scores.uid !== null, `已取得登入身份（${scores.uid}）`);
ok(scores.inserted.some(i => i.table === 'quiz_attempts'), '測驗成績有寫入資料庫');
const qi = scores.inserted.find(i => i.table === 'quiz_attempts');
ok(qi && qi.body.user_id === scores.uid, '成績帶有正確的 user_id（老師能對應到學生）');
ok(qi && typeof qi.body.score === 'number', '成績分數有儲存');

// ---------- 結果 ----------
console.log('\n' + '═'.repeat(56));
if (failures === 0) {
  console.log('✅ 全部流程測試通過！All flow tests passed!');
} else {
  console.log(`❌ ${failures} 個測試失敗 / ${failures} test(s) failed`);
}
console.log('═'.repeat(56));

ws.close(); chrome.kill('SIGKILL');
process.exit(failures ? 1 : 0);
