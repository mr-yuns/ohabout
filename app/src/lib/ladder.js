// 사다리 게임 만들기 창(components/Ladder.jsx)의 도움 함수. 순수 함수(시험: test/ladder.test.mjs).
import { LADDER_MAX, LADDER_MIN } from '../../core/ladder.mjs';
import { t } from '../../core/i18n/index.mjs';

/** 처음 채워 둘 참가자와 결과: 나를 맨 앞에, 대화 구성원 이름을 차례로(최대 10명). 결과는 첫 줄만 "당첨", 나머지는 "꽝". */
export function ladderDefaults(members, me) {
  const names = [];
  for (const name of [me?.name, ...(members || []).filter((m) => !m?.disabled && m?.userId !== me?.id).map((m) => m?.name)]) {
    const v = String(name ?? '').trim();
    if (v && !names.includes(v) && names.length < LADDER_MAX) names.push(v);
  }
  while (names.length < LADDER_MIN) names.push('');
  return names.map((player, i) => ({ player, result: i === 0 ? t('chat.ladder.win') : t('chat.ladder.miss') }));
}

/** [0, 1) 난수. 사다리 모양을 아무도 미리 맞히지 못하게 암호용 난수를 씁니다. */
export function secureRandom() {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}
