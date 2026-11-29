/**
 * 蝶舞香港 — 小三程度配對遊戲資料（5 張簡單圖畫 + 5 組簡單詞語）
 * ButterflyHK — Primary 3 Matching Game Data (5 simple pictures + 5 simple terms)
 *
 * 遊戲概念：小學三年級學生把 5 個簡單詞語卡拖到（或點擊放到）對應的 5 張圖畫上。
 * Game concept: Primary 3 students drag or tap 5 simple term cards onto 5 matching pictures.
 */

/** 5 組小三程度配對項目 / 5 Primary-3 friendly matching items */
export const MATCH_ITEMS_P3 = [
  {
    kind: 'stage',
    id: 'egg',
    zh: '卵',
    en: 'Egg',
    zhDesc: '蝴蝶媽媽把細小的卵產在樹葉上，過幾天就會孵化！',
    enDesc: 'Mother butterflies lay tiny eggs on leaves. They hatch in a few days!',
    durationZh: '約 3 – 5 日',
    durationEn: 'About 3 – 5 days',
    icon: 'assets/svg/stage-egg.svg',
  },
  {
    kind: 'stage',
    id: 'larva',
    zh: '毛毛蟲（幼蟲）',
    en: 'Caterpillar (Larva)',
    zhDesc: '毛毛蟲最愛吃樹葉，吃得飽飽就會慢慢長大！',
    enDesc: 'Caterpillars love eating leaves so they can grow big and strong!',
    durationZh: '約 2 – 3 星期',
    durationEn: 'About 2 – 3 weeks',
    icon: 'assets/svg/stage-larva.svg',
  },
  {
    kind: 'stage',
    id: 'pupa',
    zh: '蛹',
    en: 'Chrysalis (Pupa)',
    zhDesc: '毛毛蟲變成蛹後會靜靜掛在樹枝上，準備變成蝴蝶！',
    enDesc: 'The caterpillar turns into a chrysalis and rests quietly before becoming a butterfly!',
    durationZh: '約 1 – 2 星期',
    durationEn: 'About 1 – 2 weeks',
    icon: 'assets/svg/stage-pupa.svg',
  },
  {
    kind: 'stage',
    id: 'adult',
    zh: '蝴蝶（成蟲）',
    en: 'Butterfly (Adult)',
    zhDesc: '蝴蝶破蛹而出，展開漂亮的翅膀在空中飛舞！',
    enDesc: 'The butterfly comes out, spreads its pretty wings, and flies in the sky!',
    durationZh: '可存活數星期至數月',
    durationEn: 'Lives weeks to months',
    icon: 'assets/svg/stage-adult.svg',
  },
  {
    kind: 'eco',
    id: 'pollination',
    zh: '採花蜜（授粉）',
    en: 'Sipping Nectar',
    zhDesc: '蝴蝶喜歡停在花朵上吸食甜美的花蜜，還會幫花兒傳播花粉！',
    enDesc: 'Butterflies land on flowers to drink sweet nectar and help pollinate them!',
    durationZh: '',
    durationEn: '',
    icon: 'assets/svg/eco-pollination.svg',
  },
];

/** 保留匯出以相容其他模組 / Keep LIFE_STAGES export for compatibility */
export const LIFE_STAGES = MATCH_ITEMS_P3.filter(item => item.kind === 'stage');

/** 取得 5 組配對卡片 / Build the 5-card matching set */
export function buildMatchSet() {
  return MATCH_ITEMS_P3.map((card, i) => ({
    ...card,
    pictureId: `pic-${card.kind}-${card.id}-${i}`,
    termId: `term-${card.kind}-${card.id}-${i}`,
    matchKey: `${card.kind}:${card.id}`,
  }));
}

/** 打亂陣列 / Shuffle an array */
export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
