// 떠나기 전에 묻는 화면 하나(leaveAsk.jsx 가 걸어 둠)와, 떠나려는 쪽이 부르는 함수. React 없이 시험에서 바로 불러요.
let held = null;
/** ask: 떠나도 되는지 묻고, 그러자고 하면 넘겨받은 함수를 불러요. on: 그 화면이 지금 맨 위인지. → 풀기 */
export function holdLeave(ask) { held = ask; return () => { if (held === ask) held = null; }; }
/** 방금 저장해 물을 것이 없음(저장하고 바로 뒤로 가는 화면) */
export function leaveSaved() { held = null; }
export const leaveAsks = () => !!held?.on();
/** 물을 것이 있으면 묻고, 없으면 바로 가요. */
export function leaveThen(go) { if (leaveAsks()) held.ask(go); else go(); }
