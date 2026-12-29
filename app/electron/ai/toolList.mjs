// 연결된 도구 목록을 기억합니다. Codex 는 목록을 물으면(mcpServerStatus/list) 내 도구 서버를 모두 띄웠다가 닫아서, 화면을 열 때마다 묻지 않습니다.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { codexSourceHome } from '../serviceBots/botCodexHome.mjs';

/** Codex 설정(도구 서버·플러그인을 켜고 끈 것)이나 로그인(Codex·도구 서버)이 바뀌었는지 가리는 값. 파일의 시각만 보고 내용은 읽지 않습니다. */
export function codexConfigStamp(home = codexSourceHome()) {
  return ['config.toml', 'auth.json', '.credentials.json'].map((f) => { try { return statSync(join(home, f)).mtimeMs; } catch { return ''; } }).join(':');
}

/**
 * read(): 목록을 읽음({ failed } 면 기억하지 않음). stamp(): 이 값이 바뀌면 다시 읽음.
 * get({ refresh }): 기억한 목록(없거나 바뀌었으면 읽음, 읽는 중이면 함께 기다림). refresh 면 이미 도는 읽기와 상관없이 새로 읽음. forget(): 연결·도구를 바꾼 뒤 부름.
 */
export function toolList({ read, stamp = () => '' }) {
  let kept = null; // { stamp, value }
  let load = null; // 도는 읽기 { stamp, run }
  const start = (at) => {
    const mine = { stamp: at };
    load = mine;
    return (mine.run = (async () => read())().then((value) => {
      if (load === mine && !value?.failed) kept = { stamp: at, value };
      return value;
    }).finally(() => { if (load === mine) load = null; }));
  };
  return {
    get({ refresh = false } = {}) {
      const now = stamp();
      if (!refresh && kept?.stamp === now) return Promise.resolve(kept.value);
      kept = null;
      return !refresh && load?.stamp === now ? load.run : start(now);
    },
    forget() { kept = load = null; },
  };
}
