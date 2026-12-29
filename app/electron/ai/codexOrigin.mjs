// Codex 보조 에이전트가 어떤 차례에서 나왔는지(남의 글·승인 방식·폴더). 앞 차례가 끝난 뒤 다른 실행이 이어 맡거나 끝난 것에게 일을 더 시켜도 이 표시를 따라가요.
// 규칙 하나: 처음보다 넓어지지 않아요.
// - 남의 글이 든 차례를 한 번이라도 거쳤으면(foreign·work) 뒤에 내 차례가 데려가도 그대로예요(오래 남는 허락 없음, 컴퓨터 사용은 물음).
// - 보조 에이전트의 샌드박스·승인 방식은 처음 열린 그대로라(0.180.0 send_input 은 글만 넘김), 일을 시키는 차례보다 넓으면 그 일을 하지 않게 멈춰요.
// - 어디서 나왔는지 모르면 남의 글로 봐요.
// foreign 은 합치기만 하고 풀지 않아서, 저절로 답해도 되는지(컴퓨터 사용·오래 남는 허락·넓힌 방식)는 이것으로만 봐요. work 는 처음 열린 샌드박스의 종류라 일을 더 시켜도 바뀌지 않아요(widerThan).
import { narrowsLater } from './modeSwitch.mjs';

const MAX = 2000;

/** 보조 에이전트(from)가 이 차례(run)보다 넓게 열렸는지(순수 함수). 둘 다 { access: { sandbox, approvalPolicy }, follows: 내 설정 따르기, plan, auto: 자동 검토자가 답함, work: 흐름 작업 프로필 } */
export const widerThan = (from, run) => narrowsLater(from, run) || (from.auto === true && run.auto === false) || (run.work === true && from.work === false);

export class ChildOrigins {
  map = new Map(); // 보조 에이전트의 대화 번호 → { root: 부모 대화, foreign, work, access, plan, auto, cwd }

  of(child) { return this.map.get(child) || null; }
  clear() { this.map.clear(); }

  put(child, origin) {
    this.map.delete(child);
    this.map.set(child, origin);
    if (this.map.size > MAX) this.map.delete(this.map.keys().next().value);
    return origin;
  }

  /** 이 차례(run)가 새로 띄움. by: 띄운 보조 에이전트(그 표시를 물려받음) */
  made(child, run, by = '') {
    const from = by ? this.of(by) || this.unknown(run) : run, old = this.of(child);
    return this.put(child, old ? { ...old, foreign: old.foreign || from.foreign, work: old.work || from.work } : { ...from, root: run.root });
  }

  /** 이 차례(run)가 일을 더 시킴 → 시켜도 되는지(이 차례보다 넓게 열렸으면 false) */
  given(child, run) {
    const old = this.of(child);
    if (!old) { this.put(child, this.unknown(run)); return true; } // 내려간 것을 다시 열면 이 차례의 방식으로 열려요
    this.put(child, { ...old, foreign: old.foreign || run.foreign });
    return !widerThan(old, run);
  }

  unknown(run) { return { ...run, foreign: true, work: true }; }

  /** 다른 대화의 보조 에이전트인지 */
  elsewhere(child, root) { return ![undefined, root].includes(this.of(child)?.root); }
}
