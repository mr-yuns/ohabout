import { t as tNow } from '../../core/i18n/index.mjs';
// 찾기 창 맨 위 "AI에게 묻기" 줄의 상태. 메인 프로세스(window.room.askStatus)가 알려 준 값으로 정해요.
//   'on'      기본 에이전트가 이 Mac 에 연결돼 있고 설정이 켜져 있음 → 줄이 맨 위에 나오고 기본으로 골라져요(입력이 없을 땐 물어볼 만한 예시)
//   'noagent' 물을 에이전트가 없음 → 줄 대신 안내와 단추. 연결한 에이전트가 없으면 [에이전트 연결], 연결은 했는데 기본 에이전트를 정하지 않았으면(connected) [기본 에이전트 정하기]
//   'check'   기본 에이전트(ACP)의 안전 실행 확인이 필요함 → 줄 대신 안내와 [확인하러 가기](설정 › 봇)
//   'blocked' 기본 에이전트가 묻지 않고 도구를 써서 묻기에 쓰지 않음 → 줄 대신 안내와 [기본 에이전트 바꾸기]
//   'off'     설정에서 껐거나 아직 모름 → 아무것도 보이지 않아요
// ready 가 없는 옛 Mac 은 'on' 으로 봐요.
export const askState = (status) => (!status || status.enabled === false ? 'off' : !status.agent ? 'noagent' : status.ready === 'check' ? 'check' : status.ready === 'blocked' ? 'blocked' : 'on');
export const askAvailable = (status) => askState(status) === 'on';

// 입력이 없을 때 보이는 물어볼 만한 예시
export const askExamples = () => [tNow('misc.ask.ex1'), tNow('misc.ask.ex2'), tNow('misc.ask.ex3')];
