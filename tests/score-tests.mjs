/**
 * 成績記錄回歸測試 / Score-recording regression tests
 *
 * 涵蓋學生可能出現的兩種操作次序：
 *   1. 先答測驗 → 後輸入姓名
 *   2. 先玩配對 → 後輸入姓名
 *   3. 先輸入姓名 → 玩遊戲（原本就正常的路徑）
 *
 * 這兩種情況下，成績都必須在輸入姓名後被補存到資料庫，
 * 否則老師在儀表板只會看到 0 分。
 *
 * ⚠️ 每個情境用獨立的瀏覽器實例 —— 情境之間必須互不影響，
 *    否則前一個情境的登入狀態會讓後一個情境直接寫入而非暫存。
 */
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import http from 'node:http';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765';
const PORT = Number(process.env.CDP_PORT || 9369);

/** 純英文亂數後綴（姓名不接受數字） */
const randLetters = n =>
  Array.from({ length: n }, () =>
    'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]
  ).join('');

let failures = 0;
const ok = (c, m) => { if (c) console.log('  ✓ ' + m); else { failures++; console.log('  ✗ ' + m); } };
const section = t => console.log('\n▶ ' + t);

/** 派發真實指標事件（卡片用 pointerdown/pointerup 監聽） */
const TAP_HELPER = `
  const tap = async (el) => {
    const r = el.getBoundingClientRect();
    const o = { bubbles:true, cancelable:true, clientX:r.left+r.width/2, clientY:r.top+r.height/2,
                pointerId:1, pointerType:'mouse', button:0, isPrimary:true };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    await new Promise(r => setTimeout(r, 60));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    await new Promise(r => setTimeout(r, 120));
  };
`;

/** 開啟一個乾淨的瀏覽器工作階段 */
async function newSession() {
  const profile = '/tmp/cdp-score-' + randLetters(8);
  const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run',
    `--user-data-dir=${profile}`, '--window-size=1440,1000', 'about:blank',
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
    if (r.result?.exceptionDetails) return { thrown: JSON.stringify(r.result.exceptionDetails).slice(0, 400) };
    return r.result?.result?.value;
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: BASE + '/' });
  await new Promise(r => setTimeout(r, 3500));

  return {
    evaluate,
    async close() {
      ws.close();
      chrome.kill('SIGKILL');
      await new Promise(r => setTimeout(r, 800));
    },
  };
}

// ==================== 情境 1：先答測驗，後輸入姓名 ====================
section('1. 先答測驗 → 後輸入姓名（成績必須補存）');
{
  const s = await newSession();

  const before = await s.evaluate(`(async () => {
    const { getCurrentUser } = await import('/js/auth.js');
    const u = await getCurrentUser();
    document.querySelector('[data-tab="quiz"]').click();
    await new Promise(r => setTimeout(r, 700));
    const seen = new Set();
    for (let round = 0; round < 12; round++) {
      for (const b of [...document.querySelectorAll('.option-btn')]) {
        const q = b.getAttribute('data-qidx');
        if (!seen.has(q)) { seen.add(q); b.click(); }
      }
      await new Promise(r => setTimeout(r, 150));
      if (document.getElementById('quizAnsweredCount')?.textContent === '10') break;
    }
    await new Promise(r => setTimeout(r, 2000));
    const m = await import('/js/auth.js');
    return {
      userBefore: u ? u.displayName : null,
      answered: document.getElementById('quizAnsweredCount')?.textContent,
      pendingCount: m.pendingScores.length,
      pendingKinds: m.pendingScores.map(p => p.kind),
    };
  })()`);

  ok(before.userBefore === null, '答題前未登入（無身份）');
  ok(before.answered === '10', `測驗已答完 10 題（${before.answered}）`);
  ok(before.pendingCount === 1, `成績已暫存在待存佇列（${before.pendingCount} 筆）`);
  ok((before.pendingKinds || []).includes('quiz'), `待存佇列包含測驗成績（${JSON.stringify(before.pendingKinds)}）`);

  const name = 'Score Reg Quiz ' + randLetters(6);
  const after = await s.evaluate(`(async () => {
    const NAME = ${JSON.stringify(name)};
    document.getElementById('loginBtn').click();
    await new Promise(r => setTimeout(r, 400));
    const f = document.getElementById('studentAuthForm');
    f.querySelector('#studentUsername').value = NAME;
    f.requestSubmit();
    await new Promise(r => setTimeout(r, 4500));

    const { getSupabase } = await import('/js/auth.js');
    const sb = await getSupabase();
    const { data: { user } } = await sb.auth.getUser();
    const attempts = await sb.from('quiz_attempts').select('*').eq('user_id', user?.id);
    const m = await import('/js/auth.js');
    return {
      errorText: f.querySelector('[data-auth-error]')?.textContent || null,
      chipName: document.querySelector('[data-user-name]')?.textContent,
      rows: attempts.data?.length ?? null,
      answersLen: attempts.data?.[0]?.answers?.length ?? null,
      pendingAfter: m.pendingScores.length,
    };
  })()`);

  ok(!after.errorText, `輸入姓名無錯誤${after.errorText ? '：' + after.errorText : ''}`);
  ok(after.chipName === name, `名牌顯示學生姓名（${after.chipName}）`);
  ok(after.rows === 1, `補存測驗成績到資料庫（${after.rows} 筆）`);
  ok(after.answersLen === 10, `答題明細完整（${after.answersLen} 題）`);
  ok(after.pendingAfter === 0, '待存佇列已清空');

  await s.close();
}

// ==================== 情境 2：先玩配對，後輸入姓名 ====================
section('2. 先玩配對 → 後輸入姓名（成績必須補存）');
{
  const s = await newSession();

  const before = await s.evaluate(`(async () => {
    ${TAP_HELPER}
    const { getCurrentUser } = await import('/js/auth.js');
    const u = await getCurrentUser();
    document.querySelector('[data-tab="matching"]').click();
    await new Promise(r => setTimeout(r, 900));
    const cards = [...document.querySelectorAll('#matchTerms .match-card')];
    const zones = [...document.querySelectorAll('#matchBoard .match-dropzone')];
    const { buildMatchSet } = await import('/js/data/matching.js');
    const byKey = new Map(buildMatchSet().map(c => [c.matchKey, c]));
    for (const card of cards) {
      const info = byKey.get(card.getAttribute('data-match-key'));
      const zone = zones.find(z => z.getAttribute('data-picture-id') === info?.pictureId);
      if (!zone) continue;
      await tap(card);
      zone.click();
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 2500));
    const m = await import('/js/auth.js');
    return {
      userBefore: u ? u.displayName : null,
      scoreHud: document.getElementById('matchScore')?.textContent,
      pendingCount: m.pendingScores.length,
      pendingKinds: m.pendingScores.map(p => p.kind),
    };
  })()`);

  ok(before.userBefore === null, '玩遊戲前未登入（無身份）');
  ok(before.scoreHud === '5 / 5', `配對完成 5/5（${before.scoreHud}）`);
  ok(before.pendingCount === 1, `配對成績已暫存（${before.pendingCount} 筆）`);
  ok((before.pendingKinds || []).includes('matching'), `待存佇列包含配對成績（${JSON.stringify(before.pendingKinds)}）`);

  const name = 'Score Reg Match ' + randLetters(6);
  const after = await s.evaluate(`(async () => {
    const NAME = ${JSON.stringify(name)};
    document.getElementById('loginBtn').click();
    await new Promise(r => setTimeout(r, 400));
    const f = document.getElementById('studentAuthForm');
    f.querySelector('#studentUsername').value = NAME;
    f.requestSubmit();
    await new Promise(r => setTimeout(r, 4500));

    const { getSupabase } = await import('/js/auth.js');
    const sb = await getSupabase();
    const { data: { user } } = await sb.auth.getUser();
    const scores = await sb.from('matching_scores').select('*').eq('user_id', user?.id);
    const m = await import('/js/auth.js');
    return {
      errorText: f.querySelector('[data-auth-error]')?.textContent || null,
      chipName: document.querySelector('[data-user-name]')?.textContent,
      rows: scores.data?.length ?? null,
      score: scores.data?.[0]?.score ?? null,
      total: scores.data?.[0]?.total ?? null,
      pendingAfter: m.pendingScores.length,
    };
  })()`);

  ok(!after.errorText, `輸入姓名無錯誤${after.errorText ? '：' + after.errorText : ''}`);
  ok(after.chipName === name, `名牌顯示學生姓名（${after.chipName}）`);
  ok(after.rows === 1, `補存配對成績到資料庫（${after.rows} 筆）`);
  ok(after.score === 5 && after.total === 5, `配對成績正確（${after.score}/${after.total}）`);
  ok(after.pendingAfter === 0, '待存佇列已清空');

  await s.close();
}

// ==================== 情境 3：先輸入姓名，玩遊戲 ====================
section('3. 先輸入姓名 → 玩遊戲（原本正常的路徑）');
{
  const s = await newSession();
  const name = 'Score Reg Direct ' + randLetters(6);

  const res = await s.evaluate(`(async () => {
    ${TAP_HELPER}
    const NAME = ${JSON.stringify(name)};
    document.getElementById('loginBtn').click();
    await new Promise(r => setTimeout(r, 400));
    const f = document.getElementById('studentAuthForm');
    f.querySelector('#studentUsername').value = NAME;
    f.requestSubmit();
    await new Promise(r => setTimeout(r, 4500));

    document.querySelector('[data-tab="matching"]').click();
    await new Promise(r => setTimeout(r, 900));
    const cards = [...document.querySelectorAll('#matchTerms .match-card')];
    const zones = [...document.querySelectorAll('#matchBoard .match-dropzone')];
    const { buildMatchSet } = await import('/js/data/matching.js');
    const byKey = new Map(buildMatchSet().map(c => [c.matchKey, c]));
    for (const card of cards) {
      const info = byKey.get(card.getAttribute('data-match-key'));
      const zone = zones.find(z => z.getAttribute('data-picture-id') === info?.pictureId);
      if (!zone) continue;
      await tap(card);
      zone.click();
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 2500));

    const { getSupabase } = await import('/js/auth.js');
    const sb = await getSupabase();
    const { data: { user } } = await sb.auth.getUser();
    const scores = await sb.from('matching_scores').select('*').eq('user_id', user?.id);
    return {
      chipName: document.querySelector('[data-user-name]')?.textContent,
      rows: scores.data?.length ?? null,
      score: scores.data?.[0]?.score ?? null,
    };
  })()`);

  ok(res.chipName === name, `名牌顯示學生姓名（${res.chipName}）`);
  ok(res.rows === 1, `即時記錄配對成績（${res.rows} 筆）`);
  ok(res.score === 5, `配對滿分（${res.score}）`);

  await s.close();
}

console.log('\n' + '═'.repeat(56));
console.log(failures === 0 ? '✅ 成績記錄測試通過！' : `❌ ${failures} 個測試失敗`);
console.log('═'.repeat(56));
process.exit(failures ? 1 : 0);
