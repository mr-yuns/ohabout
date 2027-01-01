// 대화 위에 뜨는 판(WorkSheet.jsx)을 여는 길. 대화 안의 줄(도는 답·끝난 답·할 일 카드·상태 줄)과 판 안의 줄이 같은 이름으로 써요:
// 대화에서 누르면 판이 올라오고, 판 안에서 누르면 그 위로 옆에서 밀려 들어와요.
//  · AgentOpen(ref): 보조 에이전트(ref 는 @app/lib/agentPane.js)  · StepOpen(view): 한 일 { step } · 파일 { file, turn }
import { createContext } from 'react';

export const AgentOpen = createContext(null);
export const StepOpen = createContext(null);
// 도구 결과 그림 줄(AiParts.jsx 의 ToolImages, 대화가 줌): 흐름·단계 줄·보조 에이전트 판이 낸 일의 자리에 그려요. props { refs, line(접은 줄의 오른쪽 끝에 작게) }
export const PicStrip = createContext(null);
export const scopeName = (scope) => (scope?.kind === 'room' ? `room:${scope.roomId}` : `solo:${scope?.key}`);
