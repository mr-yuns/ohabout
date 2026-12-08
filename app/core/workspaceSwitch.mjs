// 작업 공간 플랫폼 전환(docs/ACP.md "작업 공간 플랫폼 전환")의 화면 글. Mac(WorkspacePanel·WorkspaceParts)과 폰(WorkspaceScreen)이 같은 말·모양을 써요.
// 구분 줄은 작업 공간 기록(type 'session')에 남아 앱을 다시 켜도 그 자리에 보여요.
// 방 핵심(core)이라 플랫폼 표(electron/agentPlatforms.mjs)를 부르지 않고, 플랫폼 이름은 부르는 쪽이 넘겨요(platformName).
import { koT } from './i18n/index.mjs';

/**
 * 화면 글 모음. t 를 넘기면 그 언어로, 안 넘기면 한국어(기본 koT)예요. 읽을 때마다 t 를 불러서 불러오는 때에는 번역하지 않아요.
 * 화면은 useT 의 t 로 switchText(t) 를 만들어 쓰고, 메인 프로세스는 SWITCH_TEXT(한국어)를 써요.
 */
export const switchText = (t = koT) => Object.freeze({
  get pickLabel() { return t('core.switch.pickLabel'); },
  get pickHelp() { return t('core.switch.pickHelp'); },
  get busy() { return t('core.switch.busy'); },
  get failed() { return t('core.switch.failed'); },
  notReady: (why) => t('core.switch.notReady', why && typeof why === 'object' ? why : { why }), // why: 준비 안 된 까닭의 코드({ code, name, room }, notReadyWhy)나 옛 글("…해서"로 끝남)
  get oldMac() { return t('core.switch.oldMac'); },
  get elsewhere() { return t('core.switch.elsewhere'); },
  changed: (name) => t('core.switch.changed', { name }),
  // 내 대화 차례에 넘길 그사이 한 일에 다른 사람의 글이 든 차례가 있을 때 뜨는 확인 카드(흐름 작업과 같은 카드)의 이름 줄
  get cardTitle() { return t('core.switch.cardTitle'); },
  get cardCancelled() { return t('core.switch.cardCancelled'); },
});
export const SWITCH_TEXT = switchText(koT);

/**
 * 구분 줄(순수): "Claude로 바꿨어요 · 그사이 한 일 3개를 넘겨요". 넘길 것이 없으면 앞부분만.
 * name: 새 플랫폼 이름(platformName(id)), count: 다음 차례에 넘길 그사이 한 일의 수. t 를 안 주면 한국어(기록에 남는 글).
 */
export function switchLine({ name, count = 0 } = {}, t = koT) {
  return t('core.switch.line', { name: String(name || ''), count: Number.isSafeInteger(count) && count > 0 ? count : 0 });
}
