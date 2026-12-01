/**
 * 教師登入流程驗證 / Teacher sign-in flow verification
 * 驗證：教師用 email + 密碼登入 → 進入教師儀表板
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import http from 'node:http';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765';
const PORT = 9345;

const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--user-data-dir=/tmp/cdp-teacher', '--window-size=1280,900', 'about:blank',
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

// 模擬 Auth（讓教師帳號回傳 role='teacher'）
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `
  (() => {
    const accounts = new Map();
    // 預置一個教師帳號，模擬「老師已在 Auth 後台建立」
    accounts.set('teacher@school.edu.hk', {
      id: 'uid-teacher01', email: 'teacher@school.edu.hk', password: 'TeacherPass123!',
      meta: { username: 'teacher01', display_name: '陳老師', role: 'teacher' }
    });
    const origFetch = window.fetch;
    const json = (o,s) => new Response(JSON.stringify(o), {status:s, headers:{'Content-Type':'application/json'}});
    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : (input&&input.url)||'';
      if (url.includes('/auth/v1/signup') || url.includes('/auth/v1/token') || url.includes('/auth/v1/user')) {
        if (url.includes('/signup')) {
          const b = JSON.parse(init&&init.body||'{}');
          const uid = 'uid-'+btoa(b.email).replace(/[^a-z0-9]/gi,'').slice(0,24);
          accounts.set(b.email,{id:uid,email:b.email,password:b.password,meta:b.data||{}});
          const a = accounts.get(b.email);
          return json({access_token:'tok-'+uid,refresh_token:'ref-'+uid,token_type:'bearer',expires_in:3600,
            expires_at:Math.floor(Date.now()/1000)+3600,provider:'email',
            user:{id:uid,email:b.email,aud:'authenticated',role:'authenticated',
              email_confirmed_at:new Date().toISOString(),user_metadata:b.data||{},identities:[]}},200);
        }
        if (url.includes('/token')) {
          const b = JSON.parse(init&&init.body||'{}');
          const a = accounts.get(b.email);
          if (!a || a.password!==b.password) return json({msg:'Invalid login credentials'},400);
          return json({access_token:'tok-'+a.id,refresh_token:'ref-'+a.id,token_type:'bearer',expires_in:3600,
            expires_at:Math.floor(Date.now()/1000)+3600,provider:'email',
            user:{id:a.id,email:a.email,aud:'authenticated',role:'authenticated',
              email_confirmed_at:new Date().toISOString(),user_metadata:a.meta,identities:[]}},200);
        }
        const h=(init&&init.headers)||{};
        const t=String(h['Authorization']||h['authorization']||'').replace(/^Bearer\\s+/i,'');
        const a=[...accounts.values()].find(x=>'tok-'+x.id===t);
        if(!a) return json({msg:'Invalid JWT'},401);
        return json({id:a.id,email:a.email,aud:'authenticated',role:'authenticated',
          email_confirmed_at:new Date().toISOString(),user_metadata:a.meta},200);
      }
      if (url.includes('/rest/v1/profiles') && (init.method||'GET')==='GET') {
        return json([{id:'uid-1',username:'teacher01',display_name:'陳老師',role:'teacher',created_at:'2026-01-01'}],200);
      }
      return origFetch.apply(this,arguments);
    };
  })();
  `,
});

await send('Page.navigate', { url: BASE + '/' });
await new Promise(r => setTimeout(r, 3500));

let failures = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { failures++; console.log('  ✗ ' + m); } };

console.log('\n▶ 教師登入流程 (Teacher sign-in)');

const teacher = await evaluate(`(async () => {
  document.getElementById('loginBtn').click();
  await new Promise(r => setTimeout(r, 300));
  document.querySelector('[data-auth-tab="teacher"]').click();
  await new Promise(r => setTimeout(r, 300));
  const f = document.getElementById('teacherAuthForm');
  f.querySelector('#teacherEmail').value = 'teacher@school.edu.hk';
  f.querySelector('#teacherPassword').value = 'TeacherPass123!';
  f.requestSubmit();
  await new Promise(r => setTimeout(r, 2500));
  const err = f.querySelector('[data-auth-error]');
  return {
    errorText: err && !err.classList.contains('hidden') ? err.textContent : null,
    overlayHidden: document.getElementById('authOverlay').classList.contains('hidden'),
    chipVisible: !document.getElementById('userChip').classList.contains('hidden'),
    chipName: document.querySelector('[data-user-name]')?.textContent,
    chipRole: document.querySelector('[data-role-badge]')?.textContent,
    teacherPanelBtnVisible: !document.getElementById('teacherPanelBtn')?.classList.contains('hidden'),
  };
})()`);

ok(teacher.errorText === null, `沒有錯誤訊息${teacher.errorText ? '（' + teacher.errorText + '）' : ''}`);
ok(teacher.overlayHidden === true, '登入視窗已關閉');
ok(teacher.chipVisible === true, '使用者名牌已顯示');
ok(/老師/.test(teacher.chipName || ''), `名牌標示老師身份（${teacher.chipName}）`);
ok(teacher.chipRole === '👩‍🏫 Teacher', `角色徽章為 Teacher（${teacher.chipRole}）`);
ok(teacher.teacherPanelBtnVisible === true, '「教師儀表板」按鈕已顯示');

console.log('\n' + '═'.repeat(56));
console.log(failures === 0 ? '✅ 教師流程測試通過！' : `❌ ${failures} 個測試失敗`);
console.log('═'.repeat(56));

ws.close(); chrome.kill('SIGKILL');
process.exit(failures ? 1 : 0);
