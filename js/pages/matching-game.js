/**
 * 蝶舞香港 — 配對遊戲邏輯（小三程度：5 張圖畫 + 5 組詞語）
 * ButterflyHK — Matching game logic (Primary 3: 5 pictures + 5 simple terms)
 *
 * 互動方式：跨裝置 Pointer Events 拖曳（支援 iPad/手機觸控 + 電腦滑鼠）+ 點擊配對。
 * Interaction: Cross-device Pointer Events drag-and-drop (iPad/mobile touch + desktop mouse) plus tap-to-match.
 */

import { buildMatchSet, shuffle } from '../data/matching.js';
import { getSupabase, getCurrentUser, queuePendingScore } from '../auth.js';

const state = {
  cards: [],
  matchedKeys: new Set(),
  wrongGuess: null,
  startTime: 0,
  attempts: 0,
  completed: false,
  toastTimer: null,
};

let els = {};
let timerId = null;

/** 初始化配對遊戲 / Initialise the matching game */
export function initMatchingGame() {
  els = {
    board: document.getElementById('matchBoard'),
    terms: document.getElementById('matchTerms'),
    score: document.getElementById('matchScore'),
    timer: document.getElementById('matchTimer'),
    attempts: document.getElementById('matchAttempts'),
    restart: document.getElementById('matchRestartBtn'),
    result: document.getElementById('matchResultCard'),
    resultBody: document.getElementById('matchResultBody'),
  };
  if (!els.board) return;

  els.restart?.addEventListener('click', startNewGame);

  startNewGame();
}

/** 開始新一局 / Start a new round */
export function startNewGame() {
  if (timerId) {
    clearTimeout(timerId);
    timerId = null;
  }
  state.cards = buildMatchSet();
  state.matchedKeys = new Set();
  state.wrongGuess = null;
  state.startTime = Date.now();
  state.attempts = 0;
  state.completed = false;

  els.result?.classList.add('hidden');
  document.getElementById('matchStageInfo')?.classList.add('hidden');
  renderBoard();
  renderTerms();
  updateHud();
}

/** 繪製 5 張圖畫區 / Render the 5 picture drop zones */
function renderBoard() {
  const pictures = shuffle(state.cards);
  els.board.innerHTML = pictures
    .map(card => `
      <div class="match-dropzone flex flex-col items-center justify-center gap-2.5 p-4 text-center"
           data-picture-id="${card.pictureId}" role="button" tabindex="0"
           aria-label="配對區 ${card.zh} ${card.en}">
        <img src="${card.icon}" alt="" class="w-16 h-16 sm:w-20 sm:h-20 object-contain pointer-events-none" />
        <div class="drop-target min-h-[2.75rem] w-full rounded-xl border-2 border-dashed border-slate-300 flex items-center justify-center px-2 py-1"
             data-drop-for="${card.pictureId}">
          <span class="text-xs text-slate-400 font-medium" data-placeholder>
            <span class="lang-zh">把詞語放在這裡</span>
            <span class="lang-en">Drop term here</span>
          </span>
        </div>
      </div>`)
    .join('');

  attachDropzoneListeners();
}

/** 繪製 5 張簡單詞語卡 / Render the 5 simple draggable term cards */
function renderTerms() {
  const terms = shuffle(state.cards);
  els.terms.innerHTML = terms
    .map(card => `
      <div class="match-card rounded-2xl border-2 border-emerald-200 bg-white px-4 py-3.5 shadow-sm flex items-center justify-between gap-2"
           data-term-id="${card.termId}" data-match-key="${card.matchKey}"
           role="button" tabindex="0"
           aria-pressed="false"
           aria-label="${card.zh} ${card.en}">
        <div class="min-w-0 pointer-events-none">
          <p class="lang-zh text-base sm:text-lg font-bold text-emerald-900 leading-snug">${card.zh}</p>
          <p class="lang-en text-xs sm:text-sm font-semibold text-slate-600 leading-snug mt-0.5">${card.en}</p>
        </div>
        <span class="text-emerald-400 text-lg shrink-0 pointer-events-none" aria-hidden="true">⠿</span>
      </div>`)
    .join('');

  attachTermListeners();
}

/** 綁定詞語卡 Pointer Events 拖曳 + 點擊事件 / Bind pointer drag & tap events */
function attachTermListeners() {
  els.terms.querySelectorAll('.match-card').forEach(card => {
    // 防止瀏覽器預設長按或文字選取干擾觸控拖曳
    card.addEventListener('dragstart', e => e.preventDefault());

    card.addEventListener('pointerdown', e => {
      if (e.button !== undefined && e.button !== 0) return;
      if (state.matchedKeys.has(card.dataset.matchKey)) return;

      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = card.getBoundingClientRect();
      const offsetX = startX - rect.left;
      const offsetY = startY - rect.top;

      let isDragging = false;
      let ghost = null;
      let hoveredZone = null;

      function startDrag(cx, cy) {
        isDragging = true;
        selectTermCard(null);
        card.classList.add('dragging');

        ghost = card.cloneNode(true);
        ghost.style.position = 'fixed';
        ghost.style.left = `${cx - offsetX}px`;
        ghost.style.top = `${cy - offsetY}px`;
        ghost.style.width = `${rect.width}px`;
        ghost.style.zIndex = '9999';
        ghost.style.pointerEvents = 'none';
        ghost.style.margin = '0';
        ghost.style.opacity = '0.95';
        ghost.style.transform = 'scale(1.04)';
        ghost.style.boxShadow = '0 18px 30px -8px rgba(5, 150, 105, 0.35)';
        ghost.classList.remove('dragging');
        document.body.appendChild(ghost);
      }

      function updateHover(cx, cy) {
        const el = document.elementFromPoint(cx, cy);
        const zone = el ? el.closest('.match-dropzone') : null;
        if (hoveredZone && hoveredZone !== zone) {
          hoveredZone.classList.remove('over');
        }
        if (zone && !zone.classList.contains('filled')) {
          zone.classList.add('over');
          hoveredZone = zone;
        } else {
          hoveredZone = null;
        }
      }

      function onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!isDragging && Math.hypot(dx, dy) > 6) {
          startDrag(ev.clientX, ev.clientY);
        }
        if (isDragging && ghost) {
          ghost.style.left = `${ev.clientX - offsetX}px`;
          ghost.style.top = `${ev.clientY - offsetY}px`;
          updateHover(ev.clientX, ev.clientY);
        }
      }

      function cleanup() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        card.classList.remove('dragging');
        if (hoveredZone) {
          hoveredZone.classList.remove('over');
          hoveredZone = null;
        }
        if (ghost && ghost.parentNode) {
          ghost.parentNode.removeChild(ghost);
          ghost = null;
        }
      }

      function onUp(ev) {
        const wasDragging = isDragging;
        cleanup();
        if (wasDragging) {
          const el = document.elementFromPoint(ev.clientX, ev.clientY);
          const zone = el ? el.closest('.match-dropzone') : null;
          if (zone && !zone.classList.contains('filled')) {
            const target = zone.querySelector('[data-drop-for]');
            attemptMatch(card, zone, target);
          }
        } else {
          // 短按 / 點擊：切換選取狀態（方便只用點擊的學生）
          if (card.dataset.selected === '1') {
            selectTermCard(null);
          } else {
            selectTermCard(card);
          }
        }
      }

      function onCancel() {
        cleanup();
      }

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    });

    // 鍵盤操作：Enter / 空白鍵選取詞語卡（讓學生不用滑鼠也能玩）
    card.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      if (state.matchedKeys.has(card.dataset.matchKey)) return;
      e.preventDefault();
      if (card.dataset.selected === '1') {
        selectTermCard(null);
      } else {
        selectTermCard(card);
      }
    });
  });
}

/** 選取一張詞語卡（同時取消其他卡的選取） */
function selectTermCard(card) {
  els.terms.querySelectorAll('.match-card').forEach(c => {
    const isSelected = c === card;
    c.dataset.selected = isSelected ? '1' : '0';
    c.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    c.classList.toggle('ring-2', isSelected);
    c.classList.toggle('ring-emerald-500', isSelected);
    c.classList.toggle('bg-emerald-50', isSelected);
  });
}

/** 綁定圖畫區點擊配對事件 / Bind drop zone tap-to-match events */
function attachDropzoneListeners() {
  els.board.querySelectorAll('.match-dropzone').forEach(zone => {
    const target = zone.querySelector('[data-drop-for]');
    zone.addEventListener('click', () => {
      if (zone.classList.contains('filled')) return;
      const selected = els.terms.querySelector('.match-card[data-selected="1"]');
      if (!selected) return;
      attemptMatch(selected, zone, target);
    });
    // 鍵盤操作：Enter / 空白鍵同樣可以完成配對
    zone.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      if (zone.classList.contains('filled')) return;
      const selected = els.terms.querySelector('.match-card[data-selected="1"]');
      if (!selected) return;
      e.preventDefault();
      attemptMatch(selected, zone, target);
    });
  });
}

/** 嘗試配對 / Attempt a match */
function attemptMatch(termEl, zone, target) {
  const matchKey = termEl.dataset.matchKey;
  if (state.matchedKeys.has(matchKey)) return;

  const card = state.cards.find(c => c.matchKey === matchKey);
  const expectedPictureId = card.pictureId;
  const isCorrect = zone.dataset.pictureId === expectedPictureId;

  state.attempts += 1;
  updateHud();

  if (isCorrect) {
    state.matchedKeys.add(matchKey);
    updateHud();
    termEl.classList.add('matched');
    selectTermCard(null);

    zone.classList.add('filled');
    zone.classList.remove('over');
    target.innerHTML = `
      <div class="flex flex-col items-center gap-0.5 py-0.5">
        <span class="text-sm font-bold text-emerald-800">
          <span class="lang-zh">${card.zh}</span>
          <span class="lang-en block text-xs">${card.en}</span>
        </span>
        <span class="text-[11px] font-semibold text-emerald-600">✓ <span class="lang-zh">配對成功！</span> <span class="lang-en">Matched!</span></span>
      </div>`;

    showStageInfo(card);

    if (state.matchedKeys.size === state.cards.length) finishGame();
  } else {
    zone.classList.add('error');
    setTimeout(() => zone.classList.remove('error'), 450);
    flashWrong(termEl);
    selectTermCard(null);
  }
}

/** 錯誤提示 / Flash a wrong answer */
function flashWrong(termEl) {
  termEl.classList.add('border-rose-400', 'bg-rose-50');
  setTimeout(() => termEl.classList.remove('border-rose-400', 'bg-rose-50'), 500);
}

/** 顯示小知識 / Show kid-friendly fact for the matched card */
function showStageInfo(card) {
  const infoBox = document.getElementById('matchStageInfo');
  if (!infoBox) return;
  const durationLine = card.durationZh
    ? `<p class="text-xs font-bold text-amber-700 mt-1.5">
         ⏱ <span class="lang-zh">大約時間：${card.durationZh}</span>
         <span class="lang-en"> · Duration: ${card.durationEn}</span>
       </p>`
    : '';
  infoBox.innerHTML = `
    <div class="flex items-start gap-3">
      <img src="${card.icon}" alt="" class="w-12 h-12 shrink-0" />
      <div class="min-w-0">
        <p class="font-bold text-emerald-900 text-base">
          <span class="lang-zh">${card.zh}</span>
          <span class="lang-en text-sm ml-1">${card.en}</span>
        </p>
        <p class="lang-zh text-sm text-slate-700 mt-1 leading-relaxed">${card.zhDesc}</p>
        <p class="lang-en text-xs text-slate-600 mt-1 leading-relaxed">${card.enDesc}</p>
        ${durationLine}
      </div>
    </div>`;
  infoBox.classList.remove('hidden');
}

/** 更新分數／時間／次數 / Update HUD */
function updateHud() {
  if (els.score) {
    els.score.textContent = `${state.matchedKeys.size} / ${state.cards.length}`;
  }
  if (els.attempts) {
    els.attempts.textContent = state.attempts;
  }
  if (els.timer && !state.completed) {
    const secs = Math.floor((Date.now() - state.startTime) / 1000);
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    els.timer.textContent = `${mm}:${ss}`;
    if (timerId) clearTimeout(timerId);
    timerId = setTimeout(() => {
      if (!state.completed && els.timer) updateHud();
    }, 1000);
  }
}

/** 完成遊戲 / Finish the round */
async function finishGame() {
  state.completed = true;
  if (timerId) {
    clearTimeout(timerId);
    timerId = null;
  }
  const seconds = Math.floor((Date.now() - state.startTime) / 1000);
  const score = state.matchedKeys.size;
  const total = state.cards.length;

  const stars = state.attempts <= total ? '⭐⭐⭐' : state.attempts <= total + 2 ? '⭐⭐' : '⭐';
  const msgZh =
    state.attempts <= total
      ? '太厲害了！全部一次就配對成功，你是小小蝴蝶專家！'
      : state.attempts <= total + 2
        ? '做得很好！只錯了一兩次，再玩一次挑戰三顆星吧！'
        : '恭喜完成！你已經認識蝴蝶的生長過程了！';
  const msgEn =
    state.attempts <= total
      ? 'Amazing! You matched all 5 on your first try — Little Butterfly Expert!'
      : state.attempts <= total + 2
        ? 'Great job! Only a couple of misses — play again for 3 stars!'
        : 'Well done! You finished all 5 butterfly matches!';

  if (els.result) {
    els.result.classList.remove('hidden');
    els.resultBody.innerHTML = `
      <div class="text-center space-y-2">
        <p class="text-4xl">${stars}</p>
        <p class="text-lg font-bold text-white">
          <span class="lang-zh">配對完成！</span> <span class="lang-en">Matching Complete!</span>
        </p>
        <p class="text-sm text-violet-100">
          <span class="lang-zh">配對 ${score} / ${total} 項，用時 ${seconds} 秒，共嘗試 ${state.attempts} 次</span>
          <span class="lang-en">Matched ${score} / ${total} in ${seconds}s with ${state.attempts} attempts</span>
        </p>
        <p class="text-sm text-white font-medium lang-zh">${msgZh}</p>
        <p class="text-xs text-violet-100 lang-en">${msgEn}</p>
      </div>`;
  }

  try {
    const user = await getCurrentUser();
    const sb = await getSupabase();
    if (user && sb) {
      const { error } = await sb.from('matching_scores').insert({
        user_id: user.id,
        score,
        total,
        seconds,
      });
      if (error) throw error;
    } else {
      // 學生可能先玩遊戲、之後才輸入姓名 —— 先暫存，輸入姓名後自動補存，
      // 否則這次的配對成績會白白流失，老師只會看到 0。
      queuePendingScore({ kind: 'matching', score, total, seconds });
      console.info('尚未輸入姓名，配對成績暫存待補存。/ Matching score queued until the student name is entered.');

      // 提醒學生輸入姓名，讓這次的成績歸屬到他/她名下
      const toast = document.getElementById('toastNotice');
      if (toast) {
        const span = toast.querySelector('span:last-child');
        if (span) {
          span.innerHTML =
            '🎒 <span class="lang-zh">輸入你的英文姓名，這次配對成績就會記錄給老師！</span>' +
            '<span class="lang-en">Enter your English name to save this matching score for your teacher!</span>';
        }
        toast.classList.remove('hidden');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => toast.classList.add('hidden'), 6000);
      }
    }
  } catch (e) {
    console.warn('無法儲存配對成績 / Could not save matching score:', e);
  }
}
