// 끊긴 채 로그아웃하면 서버에는 이 Mac 의 로그인이 그대로 남아요("로그인한 기기"에 계속 보임, PA7-08).
// 끝내지 못한 로그인만 적어 두었다가 다시 이어지면 스스로 끝내고 지워요. 같은 로그인을 여러 번 끝내도 결과는 하나예요.
// 토큰은 설정 파일에 키체인으로 잠가 둬요(configSecrets.mjs). 아직 풀지 못한 줄은 보내지도 지우지도 않고, 풀린 다음에 끝내요.
import { createRetry, mayWorkLater } from '../core/settingsWriter.mjs';
import { isSealed } from './configSecrets.mjs';

const MAX = 10;

export class LeftLogins {
  #running = null;

  /** read·write: 적어 둔 목록 [{ serverUrl, token }](read 는 잠긴 것도 그대로 줌), post(login, ms): 서버에 끝내기를 보내고 답 번호를 돌려줌(닿지 못하면 던짐) */
  constructor({ read, write, post, later = createRetry }) {
    this.read = () => { const list = read(); return (Array.isArray(list) ? list : []).filter((s) => s?.token && typeof s.serverUrl === 'string'); };
    this.write = write;
    this.post = post;
    this.again = later(() => this.flush());
  }

  /** 끝낼 로그인을 적어 둬요. 서버에 보내기 전에 먼저 적어, 답을 기다리는 사이 앱이 꺼져도 다음에 켤 때 끝내요. */
  note(login) {
    const list = this.read();
    if (login.token && typeof login.serverUrl === 'string' && !list.some((s) => s.token === login.token)) this.write([...list, { serverUrl: login.serverUrl, token: login.token }]);
  }

  async end(login, ms) {
    this.note(login);
    let done = false;
    // 잠긴 값은 서버로 보내지 않고 풀린 다음에 끝내요
    if (!isSealed(login.token)) try { done = !mayWorkLater({ status: await this.post(login, ms) || 0, code: 'network' }); } catch { done = false; }
    const list = this.read();
    if (done) { if (list.some((s) => s.token === login.token)) this.write(list.filter((s) => s.token !== login.token)); } else if (list.length > MAX) this.write(list.slice(-MAX));
    if (!done && !isSealed(login.token)) this.again.failed();
    return done;
  }

  /** 적어 둔 것을 다시 끝내요(앱을 켤 때·잠자기에서 깰 때·조금 뒤). 겹쳐 부르면 하나로 돌아요. */
  flush() {
    this.#running ??= (async () => {
      for (const s of this.read()) await this.end(s);
      if (!this.read().length) this.again.done(); // 모두 끝났으니 다음번은 처음 간격부터
    })().finally(() => { this.#running = null; });
    return this.#running;
  }
}
