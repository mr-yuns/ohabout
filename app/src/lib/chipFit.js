// 입력칸 도구 줄의 칩 맞추기(순수 함수, 설계 agent-activity 단계 C G3).
// 좁은 폭에서 칩 글을 말줄임으로 자르면 "Codex ᄀ"처럼 글자 가운데가 잘려요. 대신 글자 폭을 어림해, 남는 폭에 들어가지 않으면
// 덜 중요한 조각부터 통째로 빼요: 추론 강도 → 승인 방식 글(방패만 남김) → 그래도 모자라면 모델 글(2026-12-20 소유자 결정: 모델 이름을 더 오래 보여요).
// 모델 글까지 빠져 자리가 생기면 승인 방식 글은 다시 넣어 봐요. 아이콘·자물쇠·▾ 는 늘 남아요(누르면 시트에 모두 있고, 화면 읽기는 승인 방식 전체 이름을 읽어요).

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

// 글을 뺀 칩의 고정 폭(px): 승인 방식 칩 = 좌우 여백 16 + 방패 13 + ▾ 12 + 틈 4×2, 플랫폼 칩 = 여백 16 + 아이콘 14 + 자물쇠 11 + ▾ 10 + 틈 4×3,
// gap = 칩 안 조각 사이 틈(모델 글이 붙을 때 하나 더). 칩 사이 틈은 room 을 잴 때 이미 뺐어요.
export const CHIP_FIXED = { mode: 49, platform: 63, gap: 4 };

/**
 * room: 두 칩이 함께 쓸 수 있는 폭(px, 도구 줄 폭에서 다른 단추·줄 틈을 뺀 값, 모르면 Infinity), mode: 승인 방식 짧은 이름, model: 모델 이름, effort: 추론 강도 이름, px: 칩 글자 크기
 * fixed: 글을 뺀 칩 폭(모르면 폰 값 CHIP_FIXED, Mac 은 자기 칩 모양으로 잰 값) · measure(text): 글 폭을 재는 함수(Mac 은 실제 글꼴로 잼, 없으면 textWidth 어림)
 * → { mode, model, effort }: 각 조각을 보일지(true) — 빼는 차례는 추론 강도 → 승인 방식 글 → 모델 글
 */
export function fitChips({ room = Infinity, mode = '', model = '', effort = '', px = 14, platform = true, fixed = CHIP_FIXED, measure = null } = {}) {
  const width = (text) => (measure ? Math.ceil(measure(text)) : textWidth(text, px));
  const show = { mode: !!mode, model: !!model, effort: !!(model && effort) };
  const w = { mode: width(mode), model: width(model) + fixed.gap, effort: width(` · ${effort}`) };
  const need = () => (mode !== null ? fixed.mode : 0) + (platform ? fixed.platform : 0)
    + (show.mode ? w.mode : 0) + (show.model ? w.model : 0) + (show.effort ? w.effort : 0);
  for (const k of ['effort', 'mode', 'model']) {
    if (need() <= room) break;
    show[k] = false;
    if (k === 'model') show.effort = false;
  }
  if (mode && !show.mode && !show.model) {
    show.mode = true;
    if (need() > room) show.mode = false;
  }
  return show;
}

// 승인 방식 값 → 칩의 짧은 이름 키(사전 ai.modeShort). 긴 이름과 설명은 메뉴·시트에 있어요. Mac 입력칸과 폰 작업 화면이 함께 써요.
const SHORT = {
  claude: { default: 'ask', acceptEdits: 'acceptEdits', auto: 'auto', plan: 'plan', bypassPermissions: 'bypass', dontAsk: 'dontAsk' },
  codex: { 'read-only': 'readOnly', auto: 'auto', 'full-access': 'fullAccess', plan: 'plan', 'by-trust': 'byTrust', 'write-ask': 'writeAsk', profile: 'profile' },
  acp: { '': 'ask', acceptEdits: 'acceptEdits', bypassPermissions: 'bypass' },
};
/** 승인 방식 값(Claude permission·Codex approval/내 설정·ACP approval) → 짧은 이름 키. 모르는 Codex 값은 'unknown', 모르는 Claude·ACP 값은 ''(긴 이름을 써요). */
export function modeShortKey(ai, value) {
  const kind = ai === 'claude' || ai === 'codex' ? ai : 'acp';
  return SHORT[kind][value ?? ''] || (kind === 'codex' ? 'unknown' : '');
}
