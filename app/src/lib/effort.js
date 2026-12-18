// 추론 강도 막대: 고를 수 있는 단계 목록 <-> 막대(range) 위치 변환. 저장되는 값은 그대로 단계 값이에요.
// "기본값" 단계는 없어요(2026-12-18 소유자 결정): 고르지 않은 값('')은 부른 쪽이 topAiOptions 로 실제 단계(모델 기본 단계, 모르면 첫 단계)로 바꿔 넘겨요.
// 여기서도 ''를 받으면 첫 단계로 봐요(목록 맨 위).

// 단계 목록(옛 목록의 '' 줄이 섞여 와도 뺌)
export const effortSteps = (list = []) => list.filter((c) => c.value !== '');

// 막대 위치(0부터). 목록에 없는 값·''는 첫 단계.
export function effortIndex(steps, value) {
  const at = steps.findIndex((s) => s.value === value);
  return at < 0 ? 0 : at;
}

// 막대 위치 -> 단계 값(범위 밖이면 가까운 끝으로)
export function effortAt(steps, index) {
  if (!steps.length) return '';
  const i = Math.max(0, Math.min(steps.length - 1, Math.round(Number(index) || 0)));
  return steps[i].value;
}

// 막대 위·칩에 보일 이름: 고른 단계 이름(''면 첫 단계), 목록에 없는 값은 그 값 그대로
export function effortName(steps, value) {
  const s = value ? steps.find((x) => x.value === value) : steps[0];
  return s ? s.label : value || '';
}
