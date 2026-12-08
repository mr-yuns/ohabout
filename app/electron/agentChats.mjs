// ACP 에이전트(Cursor·Copilot 등) 홈 대화의 기록: 이 Mac 에만 세션마다 JSON Lines 파일 하나로 둡니다(방 서버로 보내지 않음).
// Claude·Codex 는 각 플랫폼이 대화 원본을 들고 있어 거기서 읽지만, ACP 는 지난 대화를 읽어 오는 표준 방법이 없어 ohabout 이 주고받은 줄을 남깁니다.
// 줄 모양은 soloSessions.mjs 의 기록 줄과 같습니다: { id, type: 'me'|'ai'|'error', text, at, took?, parts?, files?, usage?, history: true }
// took: 그 차례에 걸린 시간(ms, 접은 줄의 "작업함 · 3분 12초"). 내 말과 답을 차례가 끝난 뒤 함께 남겨 시각으로는 셀 수 없어 따로 둡니다.
// Electron 을 쓰지 않습니다(시험: test/agentChats.test.mjs).
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { finalParts } from './ai/feed.mjs';

export const CHAT_FILE_MAX = 20 * 1024 * 1024; // 기록 파일 하나의 상한(넘으면 오래된 줄부터 덜어 냄)
const KEEP_LINES = 2000;

const fileName = (key) => `${createHash('sha256').update(String(key)).digest('hex').slice(0, 32)}.jsonl`;

export class AgentChats {
  constructor(dir) {
    this.dir = dir;
  }
  path(key) { return join(this.dir, fileName(key)); }

  /** 세션의 기록 줄(오래된 것부터). 깨진 줄은 넘깁니다. */
  read(key) {
    const p = this.path(key);
    if (!existsSync(p)) return [];
    const out = [];
    let n = 0;
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (!e || !['me', 'ai', 'error'].includes(e.type)) continue;
        out.push({ ...e, id: `h-${e.n ?? ++n}`, history: true });
      } catch { /* 깨진 줄 */ }
    }
    return out;
  }

  /** 줄 하나를 덧붙입니다. ai 줄의 조각은 기록용으로 줄입니다(finalParts). */
  append(key, entry) {
    if (!entry || !['me', 'ai', 'error'].includes(entry.type)) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const p = this.path(key);
    const n = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    const at = entry.at || new Date().toISOString();
    const row = entry.type === 'ai'
      ? { n, type: 'ai', text: String(entry.text || ''), at, ...(Number(entry.took) > 0 ? { took: Math.round(Number(entry.took)) } : {}), ...(entry.parts?.length ? { parts: finalParts(entry.parts, entry.text) } : {}), ...(entry.usage ? { usage: entry.usage } : {}) }
      : { n, type: entry.type, text: String(entry.text || ''), at, ...(entry.files?.length ? { files: entry.files } : {}), ...(entry.stopped ? { stopped: true } : {}) };
    appendFileSync(p, `${JSON.stringify(row)}\n`, { mode: 0o600 });
    try { if (statSync(p).size > CHAT_FILE_MAX) this.trim(key); } catch { /* 크기 확인 실패는 넘김 */ }
  }

  trim(key) {
    const p = this.path(key);
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    writeFileSync(p, `${lines.slice(-KEEP_LINES).join('\n')}\n`, { mode: 0o600 });
  }

  /** 마지막 내 말(목록의 미리보기용) */
  lastPrompt(key) {
    const rows = this.read(key);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].type === 'me' && rows[i].text) return rows[i].text;
    return '';
  }

  remove(key) { rmSync(this.path(key), { force: true }); }

  /** 다른 키로 옮깁니다(갈래 만들기). */
  copy(from, to) {
    const p = this.path(from);
    if (!existsSync(p)) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.path(to), readFileSync(p), { mode: 0o600 });
  }
}
