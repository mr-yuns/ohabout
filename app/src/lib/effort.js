// 추론 강도 막대: 고를 수 있는 단계 목록 <-> 막대(range) 위치 변환. 저장되는 값은 그대로 단계 값('' 은 기본값)입니다.

// optionChoices 의 effort 목록에서 기본값('')을 뺀 단계들
export const effortSteps = (list = []) => list.filter((c) => c.value !== '');

// 막대 위치(0부터). 기본값('')이면 모델 기본 단계 자리, 모르면 가운데가 아니라 첫 단계.
export function effortIndex(steps, value, modelDefault = '') {
  const at = steps.findIndex((s) => s.value === (value || modelDefault));
  return at < 0 ? 0 : at;
}

// 막대 위치 -> 단계 값(범위 밖이면 가까운 끝으로)
export function effortAt(steps, index) {
  if (!steps.length) return '';
  const i = Math.max(0, Math.min(steps.length - 1, Math.round(Number(index) || 0)));
  return steps[i].value;
}

// 막대 위에 보일 이름
export function effortName(steps, value, modelDefault = '') {
  const s = steps.find((x) => x.value === (value || modelDefault));
  return s ? s.label : '';
}

// 기본값('')인데 그 기본이 어느 단계인지 모르는 경우(Claude 는 모델 기본 강도를 알려 주지 않음).
// 이때는 막대에 손잡이를 그리지 않습니다(맨 앞 "낮음"에 놓이면 낮음을 고른 것처럼 보이므로).
export function effortUnknown(steps, value, modelDefault = '') {
  return !value && !steps.some((s) => s.value === modelDefault);
}

// 지금 추론 강도 글(막대 머리·내 봇 선택 창의 추론 강도 줄): 고른 단계 이름, 기본값이면 "기본값 · 모델 기본 단계"(모르면 "기본값"만).
// defaultWord: 보는 사람 언어의 "기본값"(t('ai.chat.default'))
export function effortNowText(steps, value, modelDefault = '', defaultWord = '') {
  const name = effortName(steps, value, modelDefault);
  if (value) return name || value;
  return name ? `${defaultWord} · ${name}` : defaultWord;
}
