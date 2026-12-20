// 보조 에이전트 상세 화면(설계 agent-activity P4, AgentDetail.jsx)으로 가는 길과, 그 화면이 기대는 대화의 지금 모습.
// AgentOpen: 대화 안 보조 에이전트 줄·작업 시트의 보조 에이전트 줄·"‘X’ 끝남" 줄이 여는 함수(없으면 누르는 줄이 아님).
// 상세 화면은 대화 위에 밀어 들어가요. 아래에 남은 대화(AiChat)가 자기 기록·진행·작업판을 여기 적어 두고, 상세 화면이 그것을 읽어
// Mac 이 상세를 못 읽을 때(ACP·옛 Mac) 대화 조각으로 채우고 [멈추기]·[검토]에 써요.
import { createContext } from 'react';

export const AgentOpen = createContext(null);

const snaps = new Map(); // 범위 이름 → { entries, parts, tasks, send, ready }
export const scopeName = (scope) => (scope?.kind === 'room' ? `room:${scope.roomId}` : `solo:${scope?.key}`);
export function rememberScope(scope, snap) { snaps.set(scopeName(scope), snap); }
export const scopeSnap = (scope) => snaps.get(scopeName(scope)) || null;
