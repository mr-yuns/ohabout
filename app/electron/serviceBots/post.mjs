// 서비스 봇이 방에 올리는 글(서비스 봇 설계안 7.6 진행 카드, 4.1 그대로 올리기, 6.3 비밀값 검사). 순수 함수예요.
// 카드의 색·스피너·단추는 화면이 실행 상태(svc_bot_runs.state, 실시간 svc.run)로 그리고, 여기서는 잠긴 본문(사람이 읽을 글)만 만들어요.
// 그래서 옛 화면·폰에서도 카드가 읽히는 글로 보여요. 봇 이름·"서비스 봇" 꼬리표·"△△님의 요청"은 서버가 단 meta(svcBot·svcAskedBy)로 화면이 붙여요.
// 시험: test/serviceBotPolicy.test.mjs (카드·그대로 올리기·비밀값)
import { screenBotAnswer } from '../secretText.mjs';

export const CARD_TEXT_MAX = 12000;
export const STEPS_SHOWN = 3;

// 실패 까닭 문구는 화면(진행 카드·홈 탭)과 함께 써서 core 에 둬요.
import { FAIL_TEXT, failText } from '../../core/serviceBotText.mjs';

export { FAIL_TEXT, failText };

/** 걸린 시간 "6분"·"40초"·"1시간 5분" */
export function took(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return `${s}초`; // hangul-ok: run card text posted to the room / PR text that leaves the device
  const m = Math.round(s / 60);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`; // hangul-ok: run card text posted to the room / PR text that leaves the device
}

/** 끝 카드의 칩 줄: PR #128 · 파일 4개 바뀜 · 6분 */
export function chips({ pr = null, files = 0, ms = 0, branch = '' } = {}) {
  return [pr?.number ? `PR #${pr.number} ${pr.url}` : branch ? `브랜치 ${branch}` : '', files ? `파일 ${files}개 바뀜` : '', ms ? took(ms) : ''].filter(Boolean).join(' · '); // hangul-ok: run card text posted to the room / PR text that leaves the device
}

/**
 * 진행 카드의 본문.
 * @param {{ state:'running'|'needs_owner'|'done'|'failed'|'cancelled'|'requeued', step?:string, steps?:string[], waitFor?:string, result?:string, error?:string, note?:string, chipLine?:string }} c
 */
export function cardText(c) {
  const clip = (t) => (t.length > CARD_TEXT_MAX ? `${t.slice(0, CARD_TEXT_MAX)}\n…(나머지는 봇 실행 기록에서 볼 수 있어요)` : t); // hangul-ok: run card text posted to the room / PR text that leaves the device
  switch (c.state) {
    case 'running': {
      const steps = (c.steps || []).filter(Boolean).slice(-STEPS_SHOWN);
      return [`⏳ 일하는 중 · ${c.step || '준비하는 중'}`, ...steps.map((s) => `· ${s}`)].join('\n'); // hangul-ok: run card text posted to the room / PR text that leaves the device
    }
    case 'needs_owner':
      return `🟠 주인의 확인을 기다려요${c.waitFor ? ` · ${c.waitFor}` : ''}`; // hangul-ok: run card text posted to the room / PR text that leaves the device
    case 'done':
      return clip([c.result || '끝났어요.', c.note ? `(${c.note})` : '', c.chipLine ? `— ${c.chipLine}` : ''].filter(Boolean).join('\n\n')); // hangul-ok: run card text posted to the room / PR text that leaves the device
    case 'cancelled':
      return '⏹ 실행을 멈췄어요.'; // hangul-ok: run card text posted to the room / PR text that leaves the device
    case 'requeued':
      return '⏸ 주인 Mac이 실행을 멈춰 다시 기다려요.'; // hangul-ok: run card text posted to the room / PR text that leaves the device
    default:
      return `❌ 실행하지 못했어요: ${c.error ? failText(c.error) : failText('run_error')}`; // hangul-ok: run card text posted to the room / PR text that leaves the device
  }
}

/**
 * 올리기 전 비밀값 검사(secretText.mjs, 설계안 6.3): 가린 글을 돌려주고, 가린 뒤에도 남으면 withheld(올리지 않음).
 * known: 이번 안전 실행들이 옮긴 로그인 값(ai/isolation.mjs knownSecrets)
 */
export function screen(text, known = []) {
  return screenBotAnswer(String(text ?? ''), { known });
}

/** PR 본문: 결과 요약 + 출처 한 줄(경로·비밀값은 이미 검사한 글만 넣어요) */
export function prBody({ result, botName, runId }) {
  return `${String(result || '').trim()}\n\n---\nohabout 서비스 봇 ‘${String(botName || '').slice(0, 60)}’ 실행 #${runId}`; // hangul-ok: run card text posted to the room / PR text that leaves the device
}

/** PR 제목: 결과의 첫 줄(꾸밈 표시 뺌) */
export function prTitle(result, botName) {
  const first = String(result || '').split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) || '';
  return (first || `${botName} 작업`).slice(0, 72); // hangul-ok: run card text posted to the room / PR text that leaves the device
}
