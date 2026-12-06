// 찾기 창 맨 위 "AI에게 묻기" 줄의 상태. 메인 프로세스(window.room.askStatus)가 알려 준 값으로 정해요.
//   'on'      기본 에이전트가 이 Mac 에 연결돼 있고 설정이 켜져 있음 → 줄이 맨 위에 나오고 기본으로 골라져요(입력이 없을 땐 물어볼 만한 예시)
//   'noagent' 연결한 에이전트가 없음 → 줄 대신 "에이전트를 연결하면 AI에게 물어볼 수 있어요"와 [에이전트 연결]
//   'off'     설정에서 껐거나 아직 모름 → 아무것도 보이지 않아요
export const askState = (status) => (!status || status.enabled === false ? 'off' : status.agent ? 'on' : 'noagent');
export const askAvailable = (status) => askState(status) === 'on';

// 입력이 없을 때 보이는 물어볼 만한 예시
export const ASK_EXAMPLES = ['이번 주 배포 일정 알려줘', '어제 디자인 고도화에서 정한 것만 요약해줘'];
