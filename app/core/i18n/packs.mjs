// 언어 팩 등록표. 언어 팩은 이 폴더의 <언어 코드>/ 폴더 하나예요(BCP 47: ko, en, pt-BR, zh-Hant).
// 팩의 index.mjs 는 영역별 사전(default)과 meta 를 내보내요. 언어 목록·설정값 검사·언어 고르기·설정 화면 목록이 모두 여기서 나와요.
// 새 언어: `node ci/i18n-new.mjs <코드> --name <그 언어 이름> --english <영어 이름>` 이 폴더를 만들고 아래 두 곳에 한 줄씩 더해요.
// 정적 import 만 써요(Node·Electron main·Vite 화면·서버 사본이 같은 파일을 읽음). 폴더가 있는데 여기 빠지면 app/test/i18nPacks.test.mjs 가 실패해요.
import * as pack_en from './en/index.mjs';
import * as pack_ko from './ko/index.mjs';

const ALL = [pack_en, pack_ko];

/** 기준 언어: 빠진 키를 대신 보여 주고, 모르는 언어 코드는 이 언어가 돼요. */
export const DEFAULT_LOCALE = 'en';

/** 코드 → { dict, meta } */
export const PACKS = Object.freeze(Object.fromEntries(ALL.map((p) => [p.meta.code, Object.freeze({ dict: p.default, meta: Object.freeze({ ...p.meta }) })])));

/** 등록된 언어 코드(en 먼저, 나머지는 코드 순). */
export const LOCALES = Object.freeze([DEFAULT_LOCALE, ...Object.keys(PACKS).filter((c) => c !== DEFAULT_LOCALE).sort()]);

/** 등록된 언어 코드인지(대소문자까지 같아야 해요. 기기 언어 맞추기는 locale.mjs 의 matchLocale). */
export const isLocale = (code) => typeof code === 'string' && Object.hasOwn(PACKS, code);

/** 팩 정보(code, name, englishName, dir, fallback, status). 모르는 코드는 null. */
export const packMeta = (code) => (isLocale(code) ? PACKS[code].meta : null);

/** 팩의 사전(index.mjs 의 loadLocale 이 부름). 여기서는 이미 실어 왔어요. 화면 빌드는 이 파일 대신 따로 받는 판을 써요(app/scripts/i18nPacks.mjs). */
export const loadPackDict = async (code) => (isLocale(code) ? PACKS[code].dict : undefined);
