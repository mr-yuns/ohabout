// 입력칸 도구 줄의 칩 맞추기(순수 함수, 설계 agent-activity 단계 C G3).
// 좁은 폭에서 칩 글을 말줄임으로 자르면 "Codex ᄀ"처럼 글자 가운데가 잘려요. 대신 글자 폭을 어림해, 남는 폭에 들어가지 않으면
// 덜 중요한 조각부터 통째로 빼요: 승인 방식 글(방패만 남김) → 추론 강도 → 그래도 모자라면 모델 글(2026-12-20 소유자 결정: 모델 이름을 더 오래 보여요).
// 그래도 모자라면 플랫폼 이름 → 컨텍스트 링의 퍼센트 글 → 링 차례로 빼요(첨부·보내기를 누르거나 이름 위에 겹치지 않게).
// 모델 글까지 빠져 자리가 생기면 승인 방식 글은 다시 넣어 봐요. 아이콘·▾ 는 늘 남아요(누르면 시트에 모두 있고, 화면 읽기는 승인 방식 전체 이름을 읽어요).

// 글자 하나의 어림 폭(글자 크기 1 기준, 폰 글꼴로 잰 값): 한글·한자·전각 .88, 대문자·숫자 .62, 좁은 글자 .3, 빈칸 .28, 그 밖 라틴 .55
// (375pt 폰에서 '매번 묻기' 14px 가 51.8px 로 그려짐 → 한글 한 자 약 .86em)
const WIDE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const NARROW = /[ilj.,·:;'!|()[\]/-]/;
const UPPER = /[A-Z0-9]/;

/** 글의 어림 폭(px). 실제보다 조금 넉넉하게(4%) 셉니다. */
export function textWidth(text, px = 14) {
  let n = 0;
  for (const ch of String(text || '')) n += WIDE.test(ch) ? 0.88 : ch === ' ' ? 0.28 : NARROW.test(ch) ? 0.3 : UPPER.test(ch) ? 0.62 : 0.55;
  return Math.ceil(n * px * 1.04);
}

/** 칩 글꼴(CSS font 글)로 실제 글 폭을 재는 함수. 화면이 없으면 null(그때는 textWidth 어림). Mac 입력칸과 폰 작업 화면이 함께 써요. */
let chipCanvas = null;
export function textMeasure(font) {
  chipCanvas = chipCanvas || (typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null);
  if (!chipCanvas) return null;
  return (text) => { chipCanvas.font = font; return chipCanvas.measureText(String(text || '')).width; };
}

// 글을 뺀 칩의 고정 폭(px): 승인 방식 칩 = 좌우 여백 8 + 방패 13 + ▾ 12 + 틈 4×2(글이 빠지면 누르는 칸 icon 만큼), 플랫폼 칩 = 여백 16 + 아이콘 14 + ▾ 10 + 틈 4×2,
// gap = 칩 안 조각 사이 틈(모델 글이 붙을 때 하나 더). 칩 사이 틈은 room 을 잴 때 이미 뺐어요.
export const CHIP_FIXED = { mode: 41, icon: 44, platform: 48, gap: 4 };

/**
 * room: 두 칩이 함께 쓸 수 있는 폭(px, 도구 줄 폭에서 다른 단추·줄 틈을 뺀 값, 모르면 Infinity), mode: 승인 방식 짧은 이름, model: 모델 이름, effort: 추론 강도 이름, px: 칩 글자 크기
 * fixed: 글을 뺀 칩 폭(모르면 폰 값 CHIP_FIXED, Mac 은 자기 칩 모양으로 잰 값) · measure(text): 글 폭을 재는 함수(Mac 은 실제 글꼴로 잼, 없으면 textWidth 어림)
 * fixed.name: platform 에 든 플랫폼 이름의 폭(칩이 이름을 보일 때만). 다른 글을 다 빼도 모자라면 이름도 빼고 아이콘만 남겨요
 * pin: 승인 방식 글을 빼지 않고, 그래도 들어가는지(fits)를 함께 알려요. 이때는 플랫폼 이름보다 링의 퍼센트 글을 먼저 빼요
 * ring: 컨텍스트 링의 폭 { full: 퍼센트 글까지, icon: 원만 }(앞 틈 포함, 링이 없으면 null). 글을 다 빼도 모자라면 퍼센트 글을, 그래도 모자라면 링을 빼요
 * → { mode, model, effort, name?, ring?: 'full'|'icon'|'' }: 각 조각을 보일지(true) — 빼는 차례는 승인 방식 글(방패만) → 추론 강도 → 모델 글. 지금 무슨 모델·강도로 일하는지는 늘 보이게(확정 시안 진행 화면)
 */
export function fitChips({ room = Infinity, mode = '', model = '', effort = '', px = 14, platform = true, fixed = CHIP_FIXED, measure = null, ring = null, pin = false } = {}) {
  const width = (text) => (measure ? Math.ceil(measure(text)) : textWidth(text, px));
  const show = { mode: !!mode, model: !!model, effort: !!(model && effort) };
  let ringNow = ring ? 'full' : '';
  let named = true;
  const w = { mode: width(mode), model: width(model) + fixed.gap, effort: width(` · ${effort}`) };
  const need = () => (mode === null ? 0 : show.mode ? fixed.mode : Math.max(fixed.mode, fixed.icon || 0)) + (platform ? fixed.platform : 0)
    + (show.mode ? w.mode : 0) + (show.model ? w.model : 0) + (show.effort ? w.effort : 0)
    + (ringNow ? ring[ringNow] : 0) - (named ? 0 : fixed.name);
  for (const k of pin ? ['effort', 'model'] : ['mode', 'effort', 'model']) {
    if (need() <= room) break;
    show[k] = false;
    if (k === 'model') show.effort = false;
  }
  if (mode && !show.mode && !show.model) {
    show.mode = true;
    if (need() > room) show.mode = false;
  }
  if (pin && ring && need() > room) ringNow = 'icon';
  const fits = need() <= room;
  if (fixed.name && need() > room) named = false;
  if (ring && need() > room) ringNow = 'icon';
  if (ring && need() > room) ringNow = '';
  return { ...show, ...(fixed.name ? { name: named } : {}), ...(ring ? { ring: ringNow } : {}), ...(pin ? { fits } : {}) };
}

/**
 * fitChips + 승인 방식 칩에 쓸 글(modeText). later: 좁힌 방식이 다음 답부터 적용될 때 덧붙일 말(Codex, 없으면 '').
 * 그때는 어느 방식인지가 먼저라 좁아도 방패만 남기지 않아요: 추론 강도 → 모델 글 → 덧붙인 말 차례로 빼고 방식 이름을 남겨요.
 */
export function fitMode({ mode = '', ...rest }, later = '') {
  if (later && mode) {
    for (const modeText of [`${mode} · ${later}`, mode]) {
      const { fits, ...show } = fitChips({ ...rest, mode: modeText, pin: true });
      if (fits) return { ...show, modeText };
    }
  }
  return { ...fitChips({ ...rest, mode }), modeText: mode || '' };
}

// 승인 방식 값 → 칩의 짧은 이름 키(사전 ai.modeShort). 긴 이름과 설명은 메뉴·시트에 있어요. Mac 입력칸과 폰 작업 화면이 함께 써요.
const SHORT = {
  claude: { default: 'ask', acceptEdits: 'acceptEdits', auto: 'auto', plan: 'plan', bypassPermissions: 'bypass', dontAsk: 'dontAsk' },
  codex: { 'read-only': 'readOnly', auto: 'auto', 'full-access': 'fullAccess', plan: 'plan', 'by-trust': 'byTrust', 'write-ask': 'writeAsk', profile: 'profile' },
  acp: { '': 'ask', acceptEdits: 'acceptEdits', bypassPermissions: 'bypass' },
};
/** 승인 방식 값(Claude permission·Codex approval/내 설정·ACP approval) → 짧은 이름 키. 모르는 Codex 값(설정을 읽지 못함)은 'unknown'(값을 지어내지 않고 단추 이름 "승인 방식"만), 모르는 Claude·ACP 값은 ''(긴 이름을 써요). */
export function modeShortKey(ai, value) {
  const kind = ai === 'claude' || ai === 'codex' ? ai : 'acp';
  return SHORT[kind][value ?? ''] || (kind === 'codex' ? 'unknown' : '');
}
