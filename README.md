# 蝶舞香港 · 部署說明 / Deployment Guide

香港小六蝴蝶保育教育網站，含登入系統、配對遊戲、AI 生態導師。

---

## 一、專案結構 / Project Structure

```
ButterflyHK/
├── index.html                     # 主頁（單頁應用，6 個分頁）
├── css/
│   └── styles.css                 # 全站樣式
├── js/
│   ├── app.js                     # 分頁切換、語言切換、圖鑑、測驗
│   ├── auth.js                    # 學生免註冊登入（英文姓名）／教師登入
│   ├── config.js                  # ⚠️ 需要你填寫 Supabase 設定
│   ├── data/
│   │   ├── butterflies.js         # 5 種常見蝴蝶資料
│   │   ├── quiz.js                # 10 題中英雙語測驗
│   │   └── matching.js            # 配對遊戲卡片資料
│   └── pages/
│       ├── matching-game.js       # 配對遊戲引擎
│       ├── chatbot.js             # AI 導師前端
│       ├── teacher-dashboard.html # 教師儀表板頁面
│       └── teacher-dashboard.js   # 教師儀表板邏輯
├── assets/
│   ├── img/                       # 5 種蝴蝶相片（已壓縮，約 150KB/張）
│   └── svg/                       # 生長階段／生態特徵插圖
├── supabase/
│   ├── schema.sql                 # ⭐ 資料表 + RLS 安全政策
│   └── functions/chatbot/index.ts # AI 導師 Edge Function
└── vendor/supabase/supabase.js    # 本地化的 Supabase JS（避免 CDN 被封）
```

---

## 二、Supabase 設定步驟 / Supabase Setup

### 步驟 1：建立專案
1. 到 [supabase.com](https://supabase.com) 建立帳號及新專案
2. 記下 **Project URL** 及 **anon public key**

### 步驟 2：建立資料表
在 Supabase 後台 → **SQL Editor** → 新增查詢 → 貼上 `supabase/schema.sql` 全文 → 執行。

這會建立：
| 資料表 | 用途 |
|---|---|
| `profiles` | 用戶暱稱、角色（student / teacher） |
| `quiz_attempts` | 每次測驗的分數**及答錯題目明細** |
| `matching_scores` | 配對遊戲成績 |
| `chat_messages` | 向 AI 導師提問的記錄 |

以及 `is_teacher()` 函數與所有 RLS 政策：
- 學生只能讀寫**自己的**記錄
- 教師（`profiles.role = 'teacher'`）可讀取**全班**記錄

> **⚠️ 如果 API 回傳 `permission denied for table profiles` (42501)**
> 表示 RLS 政策雖然寫好了，但**缺少表級 GRANT 授權** ——
> RLS 只在角色「已有基本存取權限」時才生效。
> 執行 `supabase/fix-permissions.sql`（SQL Editor 貼上全文 → Run）即可修好，
> 這個腳本可以重複執行，不會有副作用。
> 症狀：學生成績完全寫不進去、老師讀不到任何資料。

### 步驟 3：填寫前端設定
打開 `js/config.js`，填入：

```js
export const SUPABASE_URL = 'https://你的專案.ref.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJ...你的anon key...';
```

### 步驟 4：部署 AI 導師 Edge Function

```bash
npm install -g supabase
supabase login
supabase link --project-ref 你的專案ref
supabase functions deploy chatbot --no-verify-jwt
```

然後在 Supabase 後台 → **Edge Functions → chatbot → Secrets** 加入：

| 名稱 | 值 |
|---|---|
| `GEMINI_API_KEY` | 你的 [Google AI Studio](https://aistudio.google.com/app/apikey) API key |
| `GEMINI_MODEL` | `gemini-2.0-flash`（免費額度） |

> **⚠️ 請先開啟「確認電郵」或「自動確認電郵」設定**
> Supabase 後台 → **Authentication → Sign In / Providers → Email**
> 學生首次輸入姓名時，系統會在後台自動建立帳號。
> 若 `Confirm email` 保持開啟而沒有真實信箱可收信，帳號會一直卡在「待確認」狀態。
> **建議開啟 `Auto Confirm User`（自動確認使用者）** —— 學生本來就沒有信箱，
> 內部帳號也不需要寄確認信。
>
> 另請留意 Supabase 的 `email rate limit`：短時間內大量建立新帳號會收到
> `email rate limit exceeded`。前端已將此情況轉成友善提示，課堂使用時
> 建議錯開學生首次輸入的時間。

> **為什麼要用 Edge Function？**
> 1. API key 不會暴露在公開的靜態網站原始碼中
> 2. 主題範圍限制（只答蝴蝶／生態）在**伺服器端**執行，學生繞過不了
> 3. 學生的 session token 可以驗證後才呼叫 AI

### 步驟 5：建立教師帳號（白名單）

教師註冊並不是開放的，老師帳號需要手動加入白名單。流程分 **兩步**：

**步驟 5.1 — 建立 Auth 帳號**

方式一：用專案附上的腳本（會自動驗證登入並印出下一步的 SQL）：

```bash
node scripts/create-teacher.mjs teacher@school.edu.hk "你的密碼" "陳老師" teacher01
```

方式二：到 Supabase 後台 → **Authentication → Users → Add user → Create a new user**，
自行設定 email、密碼，並把 **Auto Confirm User** 打勾。

> ⚠️ 兩種方式都必須讓 email 處於「已確認」狀態，否則老師無法登入。
> 後台建立帳號時勾選 Auto Confirm 即可。

**步驟 5.2 — 提升為教師角色**

到 Supabase 後台 → **SQL Editor** → 貼上以下 SQL → Run：

```sql
UPDATE public.profiles
SET role = 'teacher'
WHERE id = (
  SELECT id FROM auth.users WHERE email = 'teacher@example.com'
);
```

完成後，該帳號在網站上按 **教師** 分頁就能登入並看到全班資料。

> **如果 SQL 執行後仍顯示 0 rows updated**：代表該帳號的 `profiles` 資料列尚未建立
> （`handle_new_user` 觸發器未安裝）。請改用這個版本，它會自行補建資料列：
> ```sql
> INSERT INTO public.profiles (id, username, display_name, role)
> SELECT id, 'teacher01', '陳老師', 'teacher'
> FROM auth.users WHERE email = 'teacher@example.com'
> ON CONFLICT (id) DO UPDATE SET role = 'teacher';
> ```
>
> 想確認是否成功，可執行這段檢查：
> ```sql
> SELECT u.email, p.username, p.display_name, p.role
> FROM auth.users u
> JOIN public.profiles p ON p.id = u.id
> WHERE u.email = 'teacher@example.com';
> ```
> 看到 `role = teacher` 就成了。

> **為什麼要分兩步？**
> `profiles.role` 預設固定為 `'student'`，而 `protect_profile_role` 觸發器會刻意
> **擋下任何來自前端 API 的 role 修改**（防止學生把自己升級成老師、偷看全班成績）。
> 只有用管理員身份（SQL Editor / service_role）執行的 SQL 才能改動 role。

> **如果 SQL 執行後仍看到 `role` 沒變化**：代表該帳號的 `profiles` 資料列尚未建立
> （`handle_new_user` 觸發器未安裝）。請改用這個版本，它會自行補建：
> ```sql
> INSERT INTO public.profiles (id, username, display_name, role)
> SELECT id, 'teacher01', '陳老師', 'teacher'
> FROM auth.users WHERE email = 'teacher@example.com'
> ON CONFLICT (id) DO UPDATE SET role = 'teacher';
> ```

---

## 三、本地測試 / Local Testing

```bash
# 需要在專案根目錄
python3 -m http.server 8899 --bind 0.0.0.0
# 開啟 http://127.0.0.1:8899/index.html
```

⚠️ 必須用 `http://` 開啟，不能用 `file://`（ES module 需經 HTTP 伺服器）。

---

## 四、測試 / Tests

```bash
node tests/run-tests.mjs          # 資料完整性檢查
node tests/interaction-tests.mjs   # 互動測試（需 Chrome）
node tests/flow-tests.mjs          # 學生免註冊流程測試（需 Chrome）
node tests/teacher-flow-tests.mjs  # 教師登入流程測試（需 Chrome）
node tests/score-tests.mjs         # 成績記錄回歸測試（需 Chrome）
node tests/sticky-tests.mjs        # 頂部固定橫欄測試（需 Chrome）
```

> **⚠️ 修改 CSS 時請注意：不要把 `overflow-x: clip` 改回 `overflow-x: hidden`**
>
> 最頂的橫欄是用 `position: sticky` 固定在頂部的。
> 但 `overflow-x: hidden` 會讓 `html` / `body` **成為滾動容器** ——
> 在 Safari 與 Firefox 上，這會令 `position: sticky` **完全失效**（Chrome 反而正常，
> 所以很容易漏測）。`overflow-x: clip` 只裁剪、不建立滾動容器，才是安全的做法。
>
> 兩種寫法都保留是刻意的：`clip` 給支援的瀏覽器，`hidden` 是舊瀏覽器的 fallback。
> `tests/sticky-tests.mjs` 會檢查這一點，避免日後不小心改回去。

---

## 五、已完成的三大功能 / Feature Summary

### 1️⃣ 學生記錄系統 + 教師分析
- **學生**：只需輸入**英文姓名**即可開始 —— **無需註冊、無需密碼**
  - 系統會自動把姓名映射成一個固定的內部帳號，同一個姓名永遠對應同一份成績記錄
  - 首次輸入時自動建立帳號；之後再次輸入相同姓名即自動登入（大小寫／空格不影響）
  - 密碼由姓名在內部自動推導，學生從不需要輸入，也不會忘記
  - **答題／玩遊戲的次序自由**：先答題再輸姓名、或先玩配對再輸姓名都可以 ——
    成績會暫存在瀏覽器裡，輸入姓名後自動補寫入資料庫，老師一樣看得到
    （暫存記錄也會存進 sessionStorage，學生中途重新整理頁面也不會遺失）
- **教師**：email + 密碼登入，白名單驗證（教師權限必須保留，否則無法分辨全班資料）
- **測驗記錄**：每次測驗自動儲存分數 + 每道答錯題目的題目、學生答案、正確答案、解析
- **教師儀表板** (`js/pages/teacher-dashboard.html`)：
  - 學生人數 / 測驗次數 / 平均分
  - **全班輔導重點**：最常答錯的題目排行，直接用於課堂講解
  - 學生記錄列表，點擊可看個別學生的完整答錯詳情
  - AI 導師提問記錄

> **⚠️ 首次使用前必須調整 Supabase 設定**
> 後台 → **Authentication → Sign In / Providers → Email**：
> 1. 開啟 **Auto Confirm User**（學生沒有信箱，內部帳號不需要確認信）
> 2. 勾選 **Allow manual registration**，讓系統可自動建立內部帳號
>
> 不做第 1 步，學生首次輸入姓名會卡在「需要電郵確認」而無法進入。

### 2️⃣ 生長過程配對遊戲
- 4 個生命階段（卵 → 幼蟲 → 蛹 → 成蟲）+ 2 張生態特徵卡
- 支援**拖放**（桌面）及**點擊選取**（觸控板）
- 圖畫區只顯示插圖（不顯示答案），詞語卡不顯示插圖 —— 真正的配對題
- 即時回饋、配對後顯示該階段的生態小知識
- 計時、嘗試次數、星星評級；登入學生自動儲存成績

### 3️⃣ AI 生態導師「小蝶」
- 主題嚴格限定於**蝴蝶與生態環境**
- 範圍外的問題（數學、歷史、遊戲等）一律禮貌婉拒
- 範圍檢查在 Edge Function **伺服器端**執行
- 支援中英雙語，追問建議 chips，未設定時優雅降級並提示

---

## 六、常見問題 / Troubleshooting

| 症狀 | 原因 | 解決 |
|---|---|---|
| AI 導師回覆「系統尚未設定」 | `js/config.js` 未填 | 填入 URL 與 anon key |
| 教師登入後看不到資料 | 老師未加白名單 | 執行步驟 5 的 SQL |
| 學生成績沒有被儲存 | 學生未輸入姓名 | 遊戲／測驗仍可玩，只是不會記錄 |
| 學生輸入姓名後顯示「伺服器目前為於忙碌」 | Supabase `email rate limit` | 稍候再試；課堂上建議錯開學生首次輸入的時間 |
| 學生輸入姓名後無法進入，提示需要電郵確認 | Supabase 開啟了 `Confirm email` | 後台 → Authentication → Email → 開啟 `Auto Confirm User` |
| 同一班有兩位同學英文姓名相同 | 內部帳號會合併記錄 | 請同學加上班別或數字，例如 `Chan Tai Man 6A` |
| 圖片顯示不出 | 直接用 `file://` 開啟 | 改用本地 HTTP 伺服器 |
