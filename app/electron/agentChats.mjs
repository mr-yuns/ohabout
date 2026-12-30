// ACP 에이전트(Cursor·Copilot 등) 홈 대화의 기록: 이 Mac 에만 세션마다 JSON Lines 파일 하나로 둡니다(방 서버로 보내지 않음).
// Claude·Codex 는 각 플랫폼이 대화 원본을 들고 있어 거기서 읽지만, ACP 는 지난 대화를 읽어 오는 표준 방법이 없어 ohabout 이 주고받은 줄을 남깁니다.
// 줄 모양은 soloSessions.mjs 의 기록 줄과 같습니다: { id, type: 'me'|'ai'|'error', text, at, took?, parts?, files?, usage?, history: true }
// login: 로그인이 풀려 난 실패의 플랫폼(화면이 [로그인]을 둠)
// files·batch: 붙였던 파일. 마지막 요청의 것만 사본을 기록 옆 <기록 이름>.files/<요청 번호>/ 에 둬요(다시 켠 뒤 [다시 하기]가 같은 파일로 보내게).
//   사본도 기록과 함께 살아요: 다음 말을 적으면 앞의 것을 지우고, 기록을 지우거나(remove) 폴더째 지울 때 함께 사라져요.
//   사본이 하나라도 없으면 읽을 때 batch 를 빼고 이름만 줘요(imported). 그러면 화면은 이름만 보이고 [다시 하기]를 두지 않아요(aiParts.js entryFlags).
// took: 그 차례에 걸린 시간(ms, 접은 줄의 "작업함 · 3분 12초"). 내 말과 답을 차례가 끝난 뒤 함께 남겨 시각으로는 셀 수 없어 따로 둡니다.
// Electron 을 쓰지 않습니다(시험: test/agentChats.test.mjs).
import { appendFileSync, chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { finalParts } from './ai/feed.mjs';
import { RESUME_PROMPT } from './askWords.mjs';
import { kept } from './keptSave.mjs';
import { t } from '../core/i18n/index.mjs';

export const CHAT_FILE_MAX = 20 * 1024 * 1024; // 기록 파일 하나의 상한(넘으면 오래된 줄부터 덜어 냄)
const KEEP_LINES = 2000;
export const CHAT_COPIES_MAX = 2 * 1024 * 1024 * 1024; // 모든 대화의 파일 사본을 더한 상한(fileKeep.mjs 와 같음, 넘으면 오래된 대화의 것부터 지움)
const BATCH = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const plainName = (file) => typeof file === 'string' && !!file && file === basename(file) && !file.startsWith('.');

const fileName = (key) => `${createHash('sha256').update(String(key)).digest('hex').slice(0, 32)}.jsonl`;

/** 줄들을 끝에 덧붙여요. 디스크가 가득 차 다 적지 못하면 적기 전으로 돌려놓고 던져요(반쯤 쓴 줄에 다음 줄이 붙어 깨지지 않게) */
function addLines(p, lines) {
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  const size = existsSync(p) ? statSync(p).size : 0;
  try { appendFileSync(p, `${lines.join('\n')}\n`, { mode: 0o600 }); } catch (e) {
    try { if (size) truncateSync(p, size); else rmSync(p, { force: true }); } catch {}
    throw e;
  }
}
/** 파일을 통째로 바꿔요. 못 적으면 있던 것을 그대로 두고 던져요 */
function rewrite(p, text) {
  try { writeFileSync(`${p}.tmp`, text, { mode: 0o600 }); renameSync(`${p}.tmp`, p); } catch (e) {
    try { rmSync(`${p}.tmp`, { force: true }); } catch {}
    throw e;
  }
}

export class AgentChats {
  constructor(dir, { copiesMax = CHAT_COPIES_MAX } = {}) {
    this.dir = dir;
    this.copiesMax = copiesMax;
  }
  path(key) { return join(this.dir, fileName(key)); }
  filesDir(key) { return this.path(key).replace(/\.jsonl$/, '.files'); }

  /** 붙였던 파일의 사본이 있는 자리. 없으면 '' */
  filePath(key, { batch, file } = {}) {
    if (!BATCH.test(String(batch || '')) || !plainName(file)) return '';
    const p = join(this.filesDir(key), batch, file);
    return existsSync(p) ? p : '';
  }

  /** 마지막 요청의 파일을 기록 옆에 복사합니다. 하나라도 남기지 못하면(찍은 위치를 묻지 못한 사진 포함) 아무것도 두지 않습니다. @returns 모두 남겼는지 */
  keepFiles(key, { files, batch, dir }) {
    if (!dir || !BATCH.test(String(batch || '')) || !files.every((f) => plainName(f.file) && f.placeOk !== null)) return false;
    const home = this.filesDir(key);
    try {
      const to = join(home, batch);
      mkdirSync(to, { recursive: true, mode: 0o700 });
      for (const { file } of files) {
        if (!lstatSync(join(dir, file)).isFile()) throw new Error('not a file'); // 링크 너머의 파일은 복사하지 않아요
        copyFileSync(join(dir, file), join(to, file), constants.COPYFILE_FICLONE);
        chmodSync(join(to, file), 0o600);
      }
      this.limitCopies(home);
      return existsSync(to);
    } catch {
      rmSync(home, { recursive: true, force: true });
      return false;
    }
  }

  /** 사본이 상한을 넘으면 오래된 대화의 것부터 지웁니다. now: 방금 만든 사본(시계가 뒤로 갔어도 맨 나중. 혼자 상한을 넘으면 그것만 두지 않아요). 읽지 못하는 자리는 세지 않고 넘겨요. */
  limitCopies(now) {
    const all = readdirSync(this.dir).filter((n) => n.endsWith('.files')).flatMap((n) => {
      const home = join(this.dir, n);
      try {
        const size = readdirSync(home, { recursive: true, withFileTypes: true }).reduce((sum, f) => sum + (f.isFile() ? statSync(join(f.parentPath, f.name)).size : 0), 0);
        return [{ home, size, at: home === now ? Infinity : statSync(home).mtimeMs }];
      } catch { return []; }
    }).sort((a, b) => a.at - b.at);
    if (all.at(-1)?.home === now && all.at(-1).size > this.copiesMax) return void rmSync(now, { recursive: true, force: true });
    let left = all.reduce((sum, x) => sum + x.size, 0);
    for (const x of all) {
      if (left <= this.copiesMax) return;
      try { rmSync(x.home, { recursive: true, force: true }); } catch { continue; }
      left -= x.size;
    }
  }

  /** 기록 줄의 파일: 사본이 모두 있으면 그대로, 아니면 이름만 */
  filesOf(key, { files, batch, ...e }, id) {
    if (batch && files.every((f) => this.filePath(key, { batch, file: f.file }))) return { ...e, files, batch };
    return { ...e, files: files.map(({ name, size, mime, image }, i) => ({ id: `${id}/${i}`, name, size, mime, image, imported: true })) };
  }

  /** 적힌 줄과, 디스크가 가득 차 아직 적지 못한 줄 */
  lines(key) {
    const p = this.path(key);
    return [...(existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()) : []), ...(kept.value(p) || [])];
  }

  /** 세션의 기록 줄(오래된 것부터). 깨진 줄은 넘깁니다. */
  read(key) {
    const out = [];
    let n = 0;
    let asked = ''; // 바로 앞의 내 말
    let resumed = false; // 바로 앞이 스스로 이어 간 말
    for (const line of this.lines(key)) {
      try {
        const e = JSON.parse(line);
        if (!e || !['me', 'ai', 'error'].includes(e.type)) continue;
        const id = `h-${e.n ?? ++n}`;
        // 한도가 풀려 스스로 이어 간 말: 내 말풍선이 아니라 켜 둔 창과 같은 안내 줄
        if (e.type === 'me' && e.text === RESUME_PROMPT) { out.push({ id, type: 'session', resume: { at: Date.parse(e.at) || 0, n: 0 }, text: t('ai.limitWait.resumed'), at: e.at, history: true }); asked = ''; resumed = true; continue; }
        if (resumed && e.type === 'ai') e.auto = 'resume';
        resumed = false;
        // 실패는 늘 그 요청 바로 뒤에 적어요: 어느 요청의 실패인지 알아야 [다시 하기]·[로그인]을 둘 수 있어요(aiParts.js entryFlags)
        out.push({ ...(Array.isArray(e.files) ? this.filesOf(key, e, id) : e), id, history: true, ...(e.type === 'error' && asked ? { userEntryId: asked } : {}) });
        asked = e.type === 'me' ? id : '';
      } catch { /* 깨진 줄 */ }
    }
    return out;
  }

  /** 줄 하나를 덧붙입니다(→ 줄 번호). 디스크가 가득 차도 던지지 않고 들고 있다가 다시 적어요(keptSave.mjs). ai 줄의 조각은 기록용으로 줄입니다(finalParts). 내 말의 파일은 { files, batch, dir }(dir: 보낸 파일이 있는 폴더)로 받아 사본을 둡니다. */
  append(key, entry) {
    if (!entry || !['me', 'ai', 'error'].includes(entry.type)) return;
    const p = this.path(key);
    const n = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    if (entry.type === 'me') rmSync(this.filesDir(key), { recursive: true, force: true }); // 앞 요청의 사본
    const copied = entry.type === 'me' && !!entry.files?.length && this.keepFiles(key, entry);
    const at = entry.at || new Date().toISOString();
    const row = entry.type === 'ai'
      ? { n, type: 'ai', ...(entry.auto === true ? { auto: true } : {}), text: String(entry.text || ''), at, ...(Number(entry.took) > 0 ? { took: Math.round(Number(entry.took)) } : {}), ...(entry.parts?.length ? { parts: finalParts(entry.parts, entry.text) } : {}), ...(entry.usage ? { usage: entry.usage } : {}) }
      : { n, type: entry.type, text: String(entry.text || ''), at, ...(entry.type === 'error' && Number(entry.took) > 0 ? { took: Math.round(Number(entry.took)) } : {}), ...(entry.type === 'error' && entry.parts?.length ? { parts: finalParts(entry.parts, '') } : {}), ...(entry.files?.length ? { files: entry.files, ...(copied ? { batch: entry.batch } : {}) } : {}), ...(entry.stopped ? { stopped: true } : {}), ...(entry.login ? { login: String(entry.login) } : {}) };
    const late = [...(kept.value(p) || []), JSON.stringify(row)];
    kept.keep(p, () => addLines(p, late), { value: late });
    try { if (statSync(p).size > CHAT_FILE_MAX) this.trim(key); } catch { /* 크기 확인 실패는 넘김 */ }
    return n;
  }

  /** 적어 둔 줄(append 가 돌려준 번호)의 글을 고쳐요(앱을 끄며 멈췄다고 적었는데 끄지 않음) */
  retext(key, n, text) {
    const p = this.path(key), late = kept.value(p);
    const change = (lines) => {
      const i = lines.findLastIndex((l) => l.includes(`"n":${n},`));
      if (i >= 0) lines[i] = JSON.stringify({ ...JSON.parse(lines[i]), text });
      return i >= 0;
    };
    if ((late && change(late)) || !existsSync(p)) return;
    const lines = readFileSync(p, 'utf8').split('\n');
    if (change(lines)) try { rewrite(p, lines.join('\n')); } catch { /* 앞서 적은 글이 남아요 */ }
  }

  trim(key) {
    const p = this.path(key);
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    rewrite(p, `${lines.slice(-KEEP_LINES).join('\n')}\n`);
  }

  /** 마지막 내 말(목록의 미리보기용) */
  lastPrompt(key) {
    const rows = this.read(key);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].type === 'me' && rows[i].text) return rows[i].text;
    return '';
  }

  /** 기록을 적기 시작한 때(ms). 파일을 만든 때와 첫 줄의 때 가운데 앞의 것(옮겨 온 Mac 에서는 만든 때가 달라져요). 기록이 없거나 알 수 없으면 0 */
  since(key) {
    try {
      const p = this.path(key);
      return Math.min(lstatSync(p).birthtimeMs, Date.parse(JSON.parse(readFileSync(p, 'utf8').split('\n', 1)[0]).at)) || 0;
    } catch { return 0; }
  }
  has(key) { return existsSync(this.path(key)) || !!kept.value(this.path(key)) || existsSync(this.filesDir(key)); }

  remove(key) {
    kept.drop(this.path(key));
    for (const p of [this.path(key), `${this.path(key)}.tmp`]) rmSync(p, { force: true }); // .tmp: 고쳐 쓰다 꺼짐(rewrite)
    rmSync(this.filesDir(key), { recursive: true, force: true });
  }

  /** 다른 키로 이어 씁니다(세션 번호가 바뀜). 파일 사본은 새 키 하나에만 둬요(옛 키의 것이 주인 없이 남지 않게). */
  copy(from, to) {
    const lines = this.lines(from), p = this.path(to);
    if (from === to || !lines.length) return;
    kept.drop(p);
    rmSync(p, { force: true });
    kept.keep(p, () => addLines(p, lines), { value: lines });
    rmSync(this.filesDir(to), { recursive: true, force: true });
    if (existsSync(this.filesDir(from))) renameSync(this.filesDir(from), this.filesDir(to));
  }
}
