// AI 답의 언어 규칙(Task 3.4). 프롬프트 글은 한국어로 두고, 답할 언어만 이 한 문장으로 정해요.
// 사람이 쓴 언어로 답하고, 언어를 알 수 없을 때만 fallbackLocale 의 언어(팩 meta.englishName: 영어 이름이라 모델이 헷갈리지 않아요)로 답해요.
// 요청 글에는 보낸 사람의 앱 언어가 실리지 않아서(봉투에 새 칸을 만들지 않음) 부르는 쪽은 지금 Mac 앱 언어를 넘겨요. 안 넘기면 getLocale() 을 불러 읽어요(모듈을 읽을 때가 아니라 부를 때).
import { getLocale } from '../core/i18n/index.mjs';
import { DEFAULT_LOCALE, packMeta } from '../core/i18n/packs.mjs';

export function replyLanguageRule(fallbackLocale = getLocale()) {
  const name = (packMeta(fallbackLocale) || packMeta(DEFAULT_LOCALE)).englishName;
  return `사람이 쓴 언어로 답하세요. 언어를 알 수 없으면 ${name} 언어로 답하세요.`; // hangul-ok: AI-facing prompt
}
