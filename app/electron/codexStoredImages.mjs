// Codex가 보낸 시점의 이미지 사본만 복원합니다. 메시지에 적힌 원본 파일은 열지 않습니다.
import { constants } from 'node:fs';
import { open, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { sessionImageData, PAGE_IMAGE_CHARS } from './sessionImages.mjs';

const ID = '[a-f\\d]{8}(?:-[a-f\\d]{4}){3}-[a-f\\d]{12}';
const NAME = new RegExp(`^rollout-.*?(${ID})(?:_(${ID}))?\\.jsonl$`, 'i'); // 되감은 뒤에 이어 쓰는 파일은 <대화>_<조각>.jsonl
const FILES_MAX = 50; // 거슬러 올라가며 읽는 앞 기록 파일 수
const DAY_MS = 864e5;

// Codex 홈 자체가 심볼릭 링크인 설치도 허용하되, 저장 디렉터리 아래의 링크는 따라가지 않습니다.
async function openRollout(codexHome, path) {
  if (!path || !NAME.test(basename(path))) return null;
  const root = await realpath(codexHome);
  const given = resolve(path);
  const rel = relative(given.startsWith(root + sep) ? root : resolve(codexHome), given);
  if (!['sessions','archived_sessions'].includes(rel.split(sep)[0])) return null;
  const canonical = join(root, rel);
  if (await realpath(given) !== canonical) return null;
  const file = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (stat.isFile() && stat.nlink === 1) return file;
  } catch { /* 닫은 뒤 이름으로 표시합니다. */ }
  await file.close();
  return null;
}

// 이미지가 많거나 큰 도구 출력이 있는 차례도 한 줄 전체를 무제한으로 쌓지 않습니다.
async function* records(file, size = Infinity) {
  const stream = file.createReadStream({ autoClose: false, start: 0, end: size - 1 });
  let chunks = [], length = 0;
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const piece = chunk.subarray(start, end < 0 ? chunk.length : end);
      length += piece.length;
      if (length <= PAGE_IMAGE_CHARS) chunks.push(piece);
      else chunks = [];
      if (end < 0) break;
      if (chunks.length) yield Buffer.concat(chunks, length).toString('utf8');
      chunks = []; length = 0; start = end + 1;
    }
  }
  if (chunks.length) yield Buffer.concat(chunks, length).toString('utf8');
}

function userImages(content) {
  const images = [], text = [];
  for (let i = 0; i < content.length; i++) {
    const block = content[i];
    if (block?.type === 'input_text' && content[i + 1]?.type === 'input_image' && content[i + 2]?.text === '</image>') {
      const tag = /^<image name=\[Image #\d+\] path="([^"]+)">$/.exec(block.text);
      if (tag) { images.push({path:tag[1], url:content[i + 1].image_url}); i += 2; continue; }
    }
    if (block?.type === 'input_image') images.push({url:block.image_url});
    else if (block?.type === 'input_text') text.push(block.text);
  }
  return { images, text: text.join('\n') };
}

/** 갈라 내거나 되감은 기록이 가리키는 앞 기록 파일(번호는 UUIDv7 이라 만든 날의 폴더를 알 수 있음). 없으면 '' */
async function earlierFile(codexHome, id) {
  const at = parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  const days = [0, -1, 1].map((d) => new Date(at + d * DAY_MS)).filter((d) => Number.isFinite(d.getTime())).map((d) => join('sessions', ...d.toISOString().slice(0, 10).split('-')));
  for (const dir of [...days, 'archived_sessions']) {
    const names = await readdir(join(codexHome, dir)).catch(() => []);
    const name = names.find((n) => { const m = NAME.exec(n); return m && (m[2] || m[1]) === id; });
    if (name) return join(codexHome, dir, name);
  }
  return '';
}

/**
 * 붙인 그림의 사본: 이 대화의 기록 파일부터, 갈라 내거나 되감은 대화면 앞 차례가 적힌 원래 파일로 거슬러 올라가며 찾아요.
 * (Codex 는 앞 기록을 복사하지 않고 history_base 로 원래 파일의 어디까지인지만 적어 둠, 0.180.0 에서 확인)
 */
export async function codexStoredImages({ threadId, rolloutPath, requests, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex') }) {
  const out = new Map(), pending = new Set(requests), read = new Set();
  let chars = 0;
  const take = (key, src) => { if (src && chars + src.length <= PAGE_IMAGE_CHARS) { out.set(key, src); chars += src.length; } };
  let at = { path: rolloutPath, thread: threadId };
  while (at?.path && pending.size && !read.has(at.path) && read.size < FILES_MAX) {
    read.add(at.path);
    const base = await fileImages(codexHome, at, pending, take);
    const { thread_id: id, end_byte_offset: size } = base || {}; // 망가진 기록이면 여기까지 찾은 그림만
    at = typeof id === 'string' && NAME.test(`rollout-${id}.jsonl`) && Number.isSafeInteger(size) && size > 0 ? { path: await earlierFile(codexHome, id), size } : null;
  }
  return out;
}

/** 기록 파일 하나에서 pending 의 그림을 찾아 take 로 넘겨요. at: { path, thread(이 대화의 번호, 앞 기록 파일이면 없음), size(여기까지만) } → 앞 기록의 자리(history_base) */
async function fileImages(codexHome, at, pending, take) {
  let file, base = null;
  try {
    file = await openRollout(codexHome, at.path);
    if (!file) return null;
    let first = true, turnId = '';
    for await (const line of records(file, at.size)) {
      if (!first && !line.includes('"turn_context"') && !(line.includes('"input_image"') && line.includes('"response_item"'))) continue;
      let record;
      try { record = JSON.parse(line); } catch { if (first) break; continue; }
      const p = record.payload;
      if (first) {
        if (record.type !== 'session_meta' || !p?.id || p.id !== NAME.exec(basename(at.path))[1] || (at.thread && p.id !== at.thread)) break;
        first = false;
        base = p.history_base;
      } else if (record.type === 'turn_context') {
        turnId = p?.turn_id || '';
      } else if (record.type === 'response_item' && p?.type === 'message' && p.role === 'user' && Array.isArray(p.content)) {
        const turn = record.metadata?.retained_source?.id?.turn_id || turnId;
        const {text, images} = userImages(p.content);
        for (const [index, image] of images.entries()) {
          const request = [...pending].find(r => r.turnId === turn && r.text === text && r.imageIndex === index && (!image.path || r.path === image.path));
          if (!request) continue;
          pending.delete(request);
          take(request.key, sessionImageData(image.url));
        }
        if (!pending.size) break;
      }
    }
  } catch { /* 보관 기록이 사라졌거나 아직 기록 중이면 첨부 이름을 표시합니다. */ }
  finally { await file?.close().catch(() => {}); }
  return base;
}
