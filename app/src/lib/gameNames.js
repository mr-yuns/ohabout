// 게임 화면에 보이는 이름·알약 글자(Mac·폰 공용). core/games 가 이름·맵·규칙·주제·알약을 읽는 순간에 사전(games.*)에서 풀어 주므로
// (언어를 바꾸면 바로 따라가요, 모듈을 읽을 때 풀지 않음) 여기서는 core 값을 그대로 돌려줘요. 화면은 이 파일에서 가져다 써요.
import { catalogState, gameName, gamePill } from '../../core/games/index.mjs';
import { liarCategory } from '../../core/games/liarWords.mjs';
import { MAPS, mapInfo } from '../../core/games/marble/maps.mjs';
import { MARBLE_RULE_NAMES } from '../../core/games/marble.mjs';

export { MAPS, MARBLE_RULE_NAMES, gameName, gamePill, mapInfo };

/** 고르기 창 묶음 이름 */
export const groupLabel = (group) => group?.label || '';
/** 고르기 창 칸의 인원·시간 */
const unbroken = (text) => String(text || '').replace(/ /g, '\u00a0'); // "30 / sec"처럼 단위만 다음 줄로 넘어가지 않게
export const catalogLine = (entry) => [entry?.people, entry?.time].filter(Boolean).map(unbroken).join(' · ');
/** 고르기 창 칸이 흐린 까닭 */
export const catalogReason = (entry, opts) => catalogState(entry, opts).reason;
/** 라이어 주제 이름 */
export const topicName = (id) => liarCategory(id)?.name || '';
