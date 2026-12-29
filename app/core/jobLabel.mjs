// 내 AI 일의 진행 이름표(대기열·진행 줄): 방에는 한국어 원본으로 알리고(평문 ai_progress 를 다른 구성원의 앱·옛 앱이 읽어요),
// 화면은 같은 열쇠(agents.job.*)로 보는 사람의 언어로 다시 그려요. Electron 메인(orchestrator·soloRunner·flowRunner)과 화면이 함께 써요.
import { koT, t } from './i18n/index.mjs';

const IDS = ['handoff', 'mention', 'redraft', 'investigate', 'reinvestigate', 'approval', 'resume', 'download', 'editedQuestion', 'processing',
  'command', 'background', 'catchUp', 'polish', 'tool', 'review', 'flowPlan', 'flowWork', 'soloWait'];

/** 방에 알리고 대기열에 두는 한국어 원본 이름표 */
export const jobLabel = (id) => koT(`agents.job.${id}`);

let byKo = null;
/** 한국어 원본 이름표 → 지금 언어의 글. 모르는 글(실행부가 알린 진행·옛 앱의 글)은 그대로 */
export function shownJobLabel(label) {
  byKo ||= new Map(IDS.map((id) => [jobLabel(id), id]));
  const id = byKo.get(label);
  return id ? t(`agents.job.${id}`) : label;
}
