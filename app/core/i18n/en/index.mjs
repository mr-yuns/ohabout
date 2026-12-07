// 영어 사전. 구조는 ko/index.mjs 와 같아요.
import common from './common.mjs';
import settings from './settings.mjs';
import time from './time.mjs';

// 영어 값에 한글이 있어도 되는 키('<영역>.<경로>'). 언어 이름은 그 언어 글자로 보여 줘요.
export const I18N_EN_HANGUL_OK = new Set(['common.languageKo']);

export default { common, settings, time };
