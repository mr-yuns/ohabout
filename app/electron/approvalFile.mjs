// 너무 길어 승인 카드에 다 못 보이는 요청의 내용 전체를 파일로 열어 봐요([파일로 열어 보기]).
// 보기만 해요: 이런 요청은 파일을 봤어도 승인할 수 없고(main.mjs askApproval), 거절하거나 나눠 달라고 할 수 있어요.
// 파일은 누른 때에만 나만 읽을 수 있게 임시 폴더에 만들고, 요청이 끝나거나 앱을 끄면 지워요(명령에 비밀값이 있을 수 있음).
// 앱이 갑자기 꺼져 남은 폴더는 다음에 켤 때 지워요(sweepApprovalFiles). 폴더 이름에 만든 앱의 프로세스 번호를 적어, 지금 켜져 있는 다른 앱의 것은 두어요.
import { lstatSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PREFIX = 'ohabout-request-';
const NAME = /^ohabout-(?:request|cline)-(?:(\d+)-)?[A-Za-z0-9]{6}$/; // cline: 비밀값이 들 수 있는 그 실행의 MCP 설정(ai/clineMcp.mjs)
const NO_OWNER_MS = 6 * 3600e3; // 번호가 없는 폴더(이 표시를 넣기 전 앱의 것)는 이만큼 지난 것만
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };

/** 앱을 켤 때 남은 폴더를 지워요. 만든 앱이 아직 켜져 있으면 두고, 내 것인 진짜 폴더만(링크·남의 것은 두어요). → 지운 수 */
export function sweepApprovalFiles({ base = tmpdir(), self = process.pid, isAlive = alive, now = Date.now() } = {}) {
  let names = [];
  let n = 0;
  try { names = readdirSync(base); } catch { return 0; }
  for (const name of names) {
    const m = NAME.exec(name);
    if (!m) continue;
    const dir = join(base, name);
    try {
      const st = lstatSync(dir);
      if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) continue;
      const owner = Number(m[1] || 0);
      if (owner ? owner !== self && isAlive(owner) : now - st.mtimeMs < NO_OWNER_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      n++;
    } catch { /* 이미 없거나 지우지 못한 것은 넘김 */ }
  }
  return n;
}

export class ApprovalFiles {
  constructor({ base = tmpdir(), open }) {
    Object.assign(this, { base, openPath: open, dir: '' });
    this.full = new Map(); // 요청 번호 → 내용 전체
  }

  keep(id, text) { this.full.set(id, String(text ?? '')); }

  /** 파일로 만들어 기본 앱으로 열어요. 내용이 없으면(끝난 요청) false */
  async open(id) {
    if (!this.full.has(id)) return false;
    if (!this.dir) this.dir = mkdtempSync(join(this.base, `${PREFIX}${process.pid}-`)); // mkdtemp: 나만 열 수 있는 폴더
    const file = join(this.dir, `request-${id}.txt`);
    writeFileSync(file, this.full.get(id), { mode: 0o600 });
    const problem = await this.openPath(file);
    if (problem) throw new Error(problem);
    return true;
  }

  drop(id) {
    if (!this.full.delete(id) || !this.dir) return;
    try { rmSync(join(this.dir, `request-${id}.txt`), { force: true }); } catch { /* 앱을 끌 때 폴더째 다시 지움 */ }
  }

  clear() {
    this.full.clear();
    if (this.dir) { try { rmSync(this.dir, { recursive: true, force: true }); } catch { /* 임시 폴더라 macOS 가 비움 */ } }
    this.dir = '';
  }
}
