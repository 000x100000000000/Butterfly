/**
 * 蝶舞香港 — 認證模組
 * ButterflyHK — Authentication module
 *
 * 學生：只需輸入英文姓名即可進入網站 —— 無需註冊、無需密碼。
 *   系統在內部把姓名映射成固定不變的帳號，讓同一個姓名的成績
 *   累積在同一份記錄，老師可看到每位學生的歷次成績。
 *   Students enter with just their English name — no sign-up, no password.
 *
 * 教師：以電郵 + 密碼登入（帳號由管理員在 Supabase 後台預先建立），
 *   以便區分老師與學生，讀取全班紀錄。
 *   Teachers sign in with accounts you pre-create in Supabase.
 *
 * 註 / Note: supabase-js 以 UMD 形式在本機載入（vendor/supabase/supabase.js），
 * 令網站在沒有外部 CDN 的情況下也能運作（課室網絡較穩陣）。
 */

import { SUPABASE_URL, SUPABASE_ANON_KEY, isSupabaseConfigured } from './config.js';

/**
 * 待儲存成績的共用佇列 / Shared queue of scores awaiting a student identity.
 *
 * 學生可能先答題（或先玩配對遊戲）、之後才輸入英文姓名。
 * 若在身份確定前直接把成績丟棄，學生就永遠拿不���來 —— 老師只會看到一片空白。
 * 因此先把成績存在這裡，等身份確定後統一補寫入資料庫。
 *
 * 放在 auth.js 是因為 app.js 與 matching-game.js 都需要用到它。
 *
 * 同時寫入 sessionStorage：學生若在輸入姓名之前重新整理頁面，
 * 暫存的成績也不會消失。
 */
const PENDING_STORAGE_KEY = 'butterflyhk:pendingScores';

/** 讀取暫存的成績 / Load queued scores (survives a page reload) */
function loadPendingScores() {
  try {
    const raw = sessionStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 持久化暫存的成績 / Persist queued scores */
function savePendingScores(list) {
  try {
    sessionStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* sessionStorage 不可用（例如隱私模式）時忽略即可 */
  }
}

export const pendingScores = loadPendingScores();

/** 把一筆成績加入待存佇列 / Queue a score for later saving */
export function queuePendingScore(item) {
  pendingScores.push(item);
  savePendingScores(pendingScores);
}

/**
 * 補存暫存的成績 / Flush pending scores now that the identity is known.
 * 呼叫時機：學生輸入姓名成功、或老師登入成功之後。
 *
 * @param {{id: string}} user 已登入的使用者
 * @returns {Promise<number>} 成功補存的筆數
 */
export async function flushPendingScores(user) {
  if (!user || pendingScores.length === 0) return 0;

  const sb = await getSupabase();
  if (!sb) return 0;

  const queued = pendingScores.splice(0, pendingScores.length);
  savePendingScores(pendingScores);
  let saved = 0;

  for (const item of queued) {
    try {
      if (item.kind === 'quiz') {
        const { error } = await sb.from('quiz_attempts').insert({
          user_id: user.id,
          score: item.score,
          total: item.total,
          answers: item.answers || [],
        });
        if (error) throw error;
      } else if (item.kind === 'matching') {
        const { error } = await sb.from('matching_scores').insert({
          user_id: user.id,
          score: item.score,
          total: item.total,
          seconds: item.seconds,
        });
        if (error) throw error;
      }
      saved += 1;
    } catch (err) {
      console.error('無法補存成績 / Could not save pending score:', err);
    }
  }

  return saved;
}

/** 等待 Supabase UMD 全域載入完成 / Wait for the Supabase UMD global */
function waitForSupabaseGlobal(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (window.supabase?.createClient) return resolve(window.supabase);
    const started = Date.now();
    const timer = setInterval(() => {
      if (window.supabase?.createClient) {
        clearInterval(timer);
        resolve(window.supabase);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('SUPABASE_LIB_LOAD_FAILED'));
      }
    }, 50);
  });
}

/** Supabase 客戶端 / The Supabase client (null when not configured) */
let supabase = null;
/** 初始化狀態 / Initialisation state */
let initPromise = null;

/** 初始化 Supabase 連線 / Initialise the Supabase connection */
export function initSupabase() {
  if (!isSupabaseConfigured()) return Promise.resolve(null);
  if (supabase) return Promise.resolve(supabase);
  if (!initPromise) {
    initPromise = waitForSupabaseGlobal()
      .then(lib => {
        supabase = lib.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
          },
        });
        return supabase;
      })
      .catch(err => {
        console.warn('Supabase 未能載入 / Supabase failed to load:', err);
        return null;
      });
  }
  return initPromise;
}

/** 取得 Supabase 客戶端（若未初始化則嘗試初始化） */
export async function getSupabase() {
  if (supabase) return supabase;
  return initSupabase();
}

/** 登入錯誤訊息中文化 / Localised auth error messages */
const AUTH_ERROR_MESSAGES = {
  'Invalid login credentials': '密碼或帳號不正確，請再試一次。',
  'User already registered': '這個姓名已被使用，請換一個。',
  'Email not confirmed': '帳號尚未確認，請先完成驗證。',
  'Password should be at least 6 characters': '密碼最少需要 6 個字元。',
  'Unable to validate email address': '電郵格式不正確。',
  'A user with this email address has already been registered':
    '這個帳號已存在，請直接登入。',
  'User already exists': '這個姓名已被使用，請換一個。',
  'Email rate limit exceeded': '伺服器目前為於忙碌，請稍候再試。',
  'over_email_send_rate_limit': '伺服器目前為於忙碌，請稍候再試。',
};

function translateError(err) {
  if (!err) return '發生未知錯誤，請稍後再試。';
  const zh = AUTH_ERROR_MESSAGES[err.message];
  if (zh) return zh;
  if (/fetch|network|Failed to fetch/i.test(err.message || '')) {
    return '無法連接伺服器，請檢查網絡後再試。';
  }
  return err.message || '發生未知錯誤，請稍後再試。';
}

/**
 * 规范化英文姓名 / Normalise an English name.
 * 大小寫與多餘空格不影響身份，同一個姓名永遠對應同一份成績記錄。
 */
export function normalizeStudentName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * 產生穩定的短雜湊 / Stable short hash (FNV-1a based)
 */
function hashNickname(value) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c + i, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 10);
}

/**
 * 由英文姓名推導內部帳號 / Derive the internal account from an English name.
 *
 * 設計理念 / Design rationale:
 *   學生不需要註冊，也不需要記住密碼 —— 但系統必須有一個穩定的身份，
 *   否則每次測驗都會變成「另一個學生」，老師根本無法分辨。
 *   因此把英文姓名映射成一個固定不變的內部帳號：
 *     · 同一個姓名 → 同一個帳號 → 同一份成績記錄（老師看得到歷次紀錄）
 *     · 首次輸入時自動建立，之後自動登入，學生全程只感知「輸入姓名」
 *   密碼由姓名推導，學生從不需要輸入，也不會忘記。
 *
 * ⚠️ 網域必須是 Supabase 接受的合法網域：
 *   `.local` 會被 Supabase 判為 "Email address is invalid"（註冊 100% 失敗），
 *   故改用保留測試網域 `.example.com`（RFC 2606 保留，永不會被真實註冊）。
 *
 * @param {string} name 英文姓名
 * @returns {{ email: string, password: string, accountKey: string }}
 */
export function buildStudentAccount(name) {
  const key = normalizeStudentName(name);
  const slug = key.replace(/[^a-z0-9]+/g, '').slice(0, 20);
  const hash = hashNickname(key);
  const accountKey = `${slug || 'student'}.${hash}`;
  return {
    email: `${accountKey}@students.butterflyhk.example.com`,
    // 內部帳號識別碼（唯一，用於 profiles.username）
    accountKey,
    password: derivePassword(key),
  };
}

/** 推導內部密碼（混合大小寫、數字及符號，以符合 Supabase 的密碼強度要求） */
function derivePassword(key) {
  const a = hashNickname(key + ':a');
  const b = hashNickname(key + ':b');
  return `Bd!${a}${b}7X`;
}

/** 判斷 Supabase 錯誤是否代表「帳號已註冊」/ Detect "already registered" errors */
function isAlreadyRegistered(error) {
  const msg = error?.message || '';
  return /already (registered|exists|been registered)/i.test(msg);
}

/** 判斷是否為「電郵發送速率限制」/ Detect email send rate-limit errors */
function isEmailRateLimited(error) {
  const msg = error?.message || error?.code || '';
  return /rate limit|over_email_send_rate_limit|too many/i.test(msg);
}

/**
 * 學生以英文姓名進入網站（無需註冊、無需密碼）
 * Student enters with just an English name — no sign-up, no password.
 *
 * 流程 / Flow:
 *   1. 先嘗試登入 → 之前已用過這個姓名，直接進入
 *   2. 未有紀錄 → 自動建立內部帳號（學生全程無感）再登入
 *
 * @param {string} name 英文姓名
 */
export async function signInStudentByName(name) {
  const sb = await getSupabase();
  if (!sb) throw new Error('SUPABASE_NOT_CONFIGURED');

  const displayName = String(name || '').trim().replace(/\s+/g, ' ');
  if (!displayName) throw new Error('請輸入你的英文姓名。 / Please enter your English name.');
  if (displayName.length < 2) {
    throw new Error('英文姓名請最少 2 個字元。 / Please enter at least 2 characters.');
  }
  if (displayName.length > 24) {
    throw new Error('英文姓名請控制在 24 個字元以內。 / Please keep your name under 24 characters.');
  }
  if (!/^[A-Za-z][A-Za-z '\-.]*$/.test(displayName)) {
    throw new Error(
      '請輸入英文姓名（只限英文字母、空格、連字號或撇號）。 / Please use English letters, spaces, hyphens or apostrophes only.'
    );
  }

  const { email, password, accountKey } = buildStudentAccount(displayName);

  // 1) 先嘗試直接登入（之前已用過這個姓名）
  const { error: signInErr } = await sb.auth.signInWithPassword({ email, password });
  if (!signInErr) return getCurrentUser();

  // 2) 首次使用 → 自動建立帳號
  const { error: signUpErr } = await sb.auth.signUp({
    email,
    password,
    options: {
      data: {
        // username 必須唯一，故使用內部識別碼；同學姓名則存於 display_name
        username: accountKey,
        display_name: displayName,
        role: 'student',
      },
      emailRedirectTo: window.location.origin,
    },
  });

  if (signUpErr) {
    if (isEmailRateLimited(signUpErr)) {
      throw new Error(
        '伺服器目前為於忙碌，請稍候再試。 / The server is busy right now. Please try again in a moment.'
      );
    }
    if (/email not confirmed/i.test(signUpErr.message)) {
      throw new Error(
        '帳號需要電郵確認，請聯絡老師協助。 / This account requires email confirmation. Please ask your teacher for help.'
      );
    }
    if (!isAlreadyRegistered(signUpErr)) {
      throw new Error(translateError(signUpErr));
    }
  }

  // 3) 建立後登入（若 session 未自動建立，例如已關閉電郵確認）
  const { error: retryErr } = await sb.auth.signInWithPassword({ email, password });
  if (retryErr) {
    if (isEmailRateLimited(retryErr)) {
      throw new Error(
        '伺服器目前為於忙碌，請稍候再試。 / The server is busy right now. Please try again in a moment.'
      );
    }
    throw new Error(translateError(retryErr));
  }

  return getCurrentUser();
}

/**
 * 老師登入（使用由你在 Supabase 手動建立的帳號）
 * Teacher sign-in using an account you pre-created in Supabase.
 */
export async function signIn(email, password) {
  const sb = await getSupabase();
  if (!sb) throw new Error('SUPABASE_NOT_CONFIGURED');
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(translateError(error));
  return getCurrentUser();
}

/** 取得目前登入者及其角色 / Get current user with role */
export async function getCurrentUser() {
  const sb = await getSupabase();
  if (!sb) return null;
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;

  const { data: profile } = await sb
    .from('profiles')
    .select('id, username, display_name, role')
    .eq('id', user.id)
    .maybeSingle();

  // 學生的 profile 由資料庫觸發器建立；若尚未建立（例如觸發器未安裝），
  // 就以 Auth metadata 補上，確保老師儀表板不會顯示內部電郵。
  const meta = user.user_metadata || {};
  const fallbackName = meta.display_name || meta.username || '學生';

  return {
    id: user.id,
    email: user.email,
    username: profile?.username || meta.username || user.email,
    displayName: profile?.display_name || fallbackName,
    role: profile?.role || meta.role || 'student',
  };
}

/** 登出 / Sign out */
export async function signOut() {
  const sb = await getSupabase();
  if (!sb) return;
  await sb.auth.signOut();
}

/** 綁定登入狀態監聽（在 Supabase 已就緒後呼叫） */
export async function bindAuthStateChange(callback) {
  const sb = await getSupabase();
  if (!sb) return;
  sb.auth.onAuthStateChange((_event, session) => {
    callback(session ? session.user : null);
  });
}
