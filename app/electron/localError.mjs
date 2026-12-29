// 이 앱이 직접 만든 오류(t 로 쓴 안내 글)에 다는 표시. 화면은 이 표시가 있는 글만 그대로 보여 주고,
// 라이브러리·시스템이 낸 오류 글은 일반 안내로 바꿔요(언어와 무관). 한국어 출력은 그대로입니다.
import { t } from '../core/i18n/index.mjs';

const LOW_STORAGE = 'main.app.lowStorage';

export const localError = (message, props = {}) => Object.assign(new Error(message), { local: true }, props);

/** 화면에 그대로 보여 줘도 되는 오류인가: 우리가 만든 것만 true(라이브러리·시스템 오류는 false). */
export const isLocalError = (e) => e?.local === true;

/** 디스크의 공간이 부족해서 난 시스템 오류인가(작업 폴더가 외장 디스크일 수 있고 쓰다 난 오류에는 자리가 없어, 글은 어느 디스크인지 말하지 않아요) */
const noSpace = (e) => typeof e?.syscall === 'string' && ['ENOSPC', 'EDQUOT'].includes(e.code);

/**
 * 사람에게 보일 오류 글. 파일·프로세스 일에서 시스템이 낸 오류(영어와 이 Mac 의 경로)는 빈 글이라 부른 쪽이 일반 안내를 써요.
 * 저장 공간 부족만은 사람이 고칠 수 있어 우리 글로 말해요.
 */
export const saidError = (e) => (isLocalError(e) || typeof e?.syscall !== 'string' ? e?.message || '' : noSpace(e) ? t(LOW_STORAGE) : '');

/** 저장 공간 부족이면 그 글의 사전 열쇠(다른 언어의 폰이 다시 그림, ipcErrorKey) */
export const spaceKey = (e) => (!isLocalError(e) && noSpace(e) ? { key: LOW_STORAGE } : {});
