#!/usr/bin/env node
/**
 * 建立教師帳號 / Create a teacher account
 *
 * 用法 / Usage:
 *   node scripts/create-teacher.mjs <email> <password> "<顯示名稱>" [username]
 *
 * 例 / Example:
 *   node scripts/create-teacher.mjs teacher@school.edu.hk "MySecurePass123!" "陳老師" teacher01
 *
 * 做了什麼 / What it does:
 *   1. 透過 Supabase Auth 建立帳號（自助註冊）
 *   2. 嘗試直接登入，確認帳號可用
 *   3. 提示你在 Supabase SQL Editor 執行一次「提升為教師」的 SQL
 *
 * ⚠️ 為什麼第 3 步要手動？
 *    profiles.role 由資料庫觸發器固定為 'student'，而 `protect_profile_role`
 *    觸發器刻意阻止前端 API 修改 role（防止學生提權）。
 *    只有用管理員身份（SQL Editor / service_role）才能把 role 改成 'teacher'。
 */

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bcjogntscxdipdvqdmde.supabase.co';
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY || 'sb_publishable_PxAJs9NibqvnmUNFsi4GYQ_QAJS4OHn';

const [email, password, displayName, username] = process.argv.slice(2);

if (!email || !password || !displayName) {
  console.error('用法: node scripts/create-teacher.mjs <email> <password> "<顯示名稱>" [username]');
  console.error('例:   node scripts/create-teacher.mjs teacher@school.edu.hk "Pass123456!" "陳老師" teacher01');
  process.exit(1);
}

const key = username || email.split('@')[0].replace(/[^a-z0-9]/gi, '').toLowerCase() || 'teacher';

if (password.length < 8) {
  console.error('❌ 密碼請至少 8 個字元（建議同時包含大小寫、數字、符號）');
  process.exit(1);
}

const headers = {
  apikey: SUPABASE_ANON_KEY,
  'Content-Type': 'application/json',
};

async function post(path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

(async () => {
  console.log(`\n🦋 建立教師帳號 / Creating teacher account`);
  console.log(`   email : ${email}`);
  console.log(`   name  : ${displayName}`);
  console.log(`   user  : ${key}\n`);

  // 1) 建立 Auth 帳號
  let { res, json } = await post('/signup', {
    email,
    password,
    data: { username: key, display_name: displayName, role: 'teacher' },
  });

  if (!res.ok) {
    const msg = json.msg || json.message || JSON.stringify(json);
    if (/already registered|already been registered|already exists/i.test(msg)) {
      console.log('ℹ️  帳號已存在 — 改為直接嘗試登入。');
    } else if (/rate limit/i.test(msg)) {
      console.error('❌ 觸發 Supabase email rate limit，請稍候再試（登入功能不受影響）。');
      process.exit(1);
    } else {
      console.error(`❌ 建立失敗：${msg}`);
      process.exit(1);
    }
  } else {
    console.log('✅ Auth 帳號已建立');
    console.log(`   uid: ${json.user?.id || '(待登入後取得)'}`);
  }

  // 2) 驗證可以登入
  const login = await post('/token?grant_type=password', { email, password });
  if (!login.res.ok) {
    console.error(`❌ 登入失敗：${login.json.msg || login.json.message}`);
    console.error('   （若提示需要電郵確認，請在 Supabase 後台開啟 Auto Confirm User）');
    process.exit(1);
  }

  const uid = login.json.user?.id;
  console.log('✅ 登入測試通過');
  console.log(`   uid: ${uid}\n`);

  // 3) 提示執行提升角色的 SQL
  console.log('────────────────────────────────────────────────');
  console.log('步驟 A：在 Supabase 後台 → SQL Editor 執行以下 SQL');
  console.log('（把 ' + email + ' 換成你的教師電郵）\n');
  console.log('-- 方式 1：直接更新（profile 資料列已存在時）');
  console.log("UPDATE public.profiles");
  console.log("SET role = 'teacher'");
  console.log("WHERE id = (");
  console.log(`  SELECT id FROM auth.users WHERE email = '${email}'`);
  console.log(');');
  console.log('\n-- 方式 2：資料列不存在時用這個（會自動補建）');
  console.log('INSERT INTO public.profiles (id, username, display_name, role)');
  console.log(`SELECT id, '${key}', '${displayName}', 'teacher'`);
  console.log(`FROM auth.users WHERE email = '${email}'`);
  console.log('ON CONFLICT (id) DO UPDATE SET role = \'teacher\';');
  console.log('\n-- 驗證：');
  console.log('SELECT u.email, p.username, p.display_name, p.role');
  console.log('FROM auth.users u JOIN public.profiles p ON p.id = u.id');
  console.log(`WHERE u.email = '${email}';`);
  console.log('\n看到 role = teacher 就成功了。');
  console.log('然後在網站按「教師」分頁登入，即可看到全班資料。');
  console.log('────────────────────────────────────────────────\n');
})();
