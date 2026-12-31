// 도구 화면에서 앞에 세우는 도구들(Mac·폰 함께). 여기에는 차례와 장면의 뼈대만 있고, 글은 모두 사전 tools.picks·tools.scene 에 있어요.
// 이름(key)은 공식 목록에 실제로 있는 것만: anthropics/claude-plugins-official, openai/plugins 의 marketplace.json (2026-12-31 확인).

/** 둘러보기 맨 위 무대에 차례로 서는 넷 */
export const STAGE = ['linear', 'notion', 'sentry', 'github'];
/** 추천 도구. 둘러보기에는 앞의 PICKS_HOME 개, [모두 보기]에는 전부 */
export const PICKS = ['github', 'notion', 'sentry', 'linear', 'atlassian', 'vercel', 'figma', 'slack', 'supabase', 'stripe', 'airtable', 'canva', 'cloudflare', 'expo'];
export const PICKS_HOME = 6;
/** 함께 쓰면 좋은 도구 */
export const PAIRS = [
  { id: 'ship', keys: ['figma', 'github', 'vercel'] },
  { id: 'fix', keys: ['linear', 'sentry', 'github'] },
];

/**
 * 고른 도구의 이름과 장면. 목록을 아직 받지 못했어도 이름과 자리를 먼저 그려요.
 * scene.kind: rows(점 · 번호 · 제목 · 언제) | todo(제목과 체크 칸) | trend(막대와 까닭) | design(시안이 화면으로) | points(제목과 글머리)
 */
export const PICKED = {
  figma: { title: 'Figma', category: 'design', scene: { kind: 'design', rows: [{}, {}, {}] } },
  github: { title: 'GitHub', category: 'dev', scene: { kind: 'rows', rows: [{ tone: 'ok' }, { tone: 'ok' }, { tone: 'ok' }, { tone: 'wait' }] } },
  notion: { title: 'Notion', category: 'productivity', scene: { kind: 'todo', rows: [{}, {}, {}, {}], short: true } },
  sentry: { title: 'Sentry', category: 'dev', scene: { kind: 'trend', bars: [3, 4, 3, 5, 4, 4, 6, 5, 7, 6, 14, 21, 18, 24, 20, 9, 5, 3, 2, 2], rows: [{}, {}, {}] } },
  slack: { title: 'Slack', category: 'chat', scene: { kind: 'points', rows: [{}, {}, {}] } },
  vercel: { title: 'Vercel', category: 'dev', scene: { kind: 'rows', rows: [{ tone: 'ok' }, { tone: 'ok' }, { tone: 'ok' }, { tone: 'wait' }] } },
  linear: { title: 'Linear', category: 'productivity', scene: { kind: 'rows', rows: [{ tone: 'high', id: 'SHOP-214' }, { tone: 'mid', id: 'SHOP-198' }, { tone: 'mid', id: 'SHOP-187' }, { tone: 'wait', id: 'SHOP-176' }], short: true } },
  supabase: { title: 'Supabase', category: 'data' },
  atlassian: { title: 'Atlassian', category: 'productivity' },
  stripe: { title: 'Stripe', category: 'dev' },
  airtable: { title: 'Airtable', category: 'data' },
  canva: { title: 'Canva', category: 'design' },
  cloudflare: { title: 'Cloudflare', category: 'dev' },
  expo: { title: 'Expo', category: 'dev' },
};
/** 고른 도구마다 부탁 글 수(tools.picks.<key>.ask1 …) */
export const ASKS = 3;

export const isPicked = (key) => Object.hasOwn(PICKED, key);

/** 고른 도구의 글(고르지 않은 도구면 null). t: 그 화면의 번역 함수 */
export function pickText(t, key) {
  if (!isPicked(key)) return null;
  const at = `tools.picks.${key}`;
  return { short: t(`${at}.short`), long: t(`${at}.long`), asks: Array.from({ length: ASKS }, (_, i) => t(`${at}.ask${i + 1}`)) };
}

/** 고른 도구의 장면을 그릴 것(없으면 null). small: 폰처럼 좁은 곳의 짧은 글 */
export function pickScene(t, key, { small = false } = {}) {
  const scene = isPicked(key) ? PICKED[key].scene : null;
  if (!scene) return null;
  const at = `tools.scene.${key}`;
  const say = (k) => t(`${at}.${small && scene.short ? `${k}Short` : k}`);
  const rows = (scene.rows || []).map((r, i) => ({ ...r, text: t(`${at}.row${i + 1}`), side: scene.kind === 'rows' || scene.kind === 'trend' ? t(`${at}.side${i + 1}`) : '' }));
  return { kind: scene.kind, bars: scene.bars || null, ask: say('ask'), did: say('did'), title: ['todo', 'trend', 'points', 'design'].includes(scene.kind) ? t(`${at}.title`) : '', rows };
}
