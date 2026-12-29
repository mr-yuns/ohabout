// execFile 과 같지만 제 프로세스 묶음으로 띄워, 시간을 넘기면 그 묶음을 함께 끝내요: git 만 끝내면 git 이 부른 필터(암호화 도구 등)와 그 아래의 것이 남아요.
// 끝내는 것은 여기서 띄운 묶음뿐이에요. 스스로 묶음을 떠난 것(gpg-agent 같은 상주 프로그램)과 사람이 켠 것은 그 묶음에 없어 건드리지 않아요.
import { spawn } from 'node:child_process';

const KILL_MS = 1000; // TERM 뒤 git 이 잠금 파일을 치우고 끝나기를 기다리는 때

/** execFile(file, args, opts, cb) 와 같은 답(error.code·killed·signal). opts: cwd·env·timeout·maxBuffer·encoding('buffer' 면 Buffer) */
export function execGroup(file, args, { cwd, env, timeout = 0, maxBuffer = 1024 * 1024, encoding = 'utf8' } = {}, cb) {
  const child = spawn(file, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const out = [], err = [];
  const sizes = new Map([[out, 0], [err, 0]]);
  let over = null, killed = false, done = false, term = null, hard = null;
  const kill = (sig) => { if (child.pid) try { process.kill(-child.pid, sig); } catch { /* 이미 끝남 */ } };
  const stop = () => {
    if (hard) return;
    kill('SIGTERM');
    hard = setTimeout(() => { kill('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); }, KILL_MS);
  };
  const finish = (error) => {
    if (done) return;
    done = true;
    clearTimeout(term);
    clearTimeout(hard);
    const text = (list) => (encoding === 'buffer' ? Buffer.concat(list) : Buffer.concat(list).toString(encoding));
    cb(error, text(out), text(err));
  };
  for (const [stream, list] of [[child.stdout, out], [child.stderr, err]]) {
    stream.on('data', (b) => {
      if (over) return;
      sizes.set(list, sizes.get(list) + b.length);
      if (sizes.get(list) > maxBuffer) { over = Object.assign(new RangeError('maxBuffer'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }); stop(); } else list.push(b);
    });
  }
  if (timeout > 0) term = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { killed = true; stop(); } else { child.stdout.destroy(); child.stderr.destroy(); } }, timeout);
  child.on('error', finish);
  child.on('exit', () => { if (hard) kill('SIGKILL'); }); // 멈춘 것이면 묶음에 남은 것도
  child.on('close', (code, signal) => finish(over || (code === 0 && !signal && !killed ? null : Object.assign(new Error(`Command failed: ${file}`), { code, killed, signal }))));
  return child;
}
