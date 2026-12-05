// Codex가 보낸 시점의 이미지 사본만 복원합니다. 메시지에 적힌 원본 파일은 열지 않습니다.
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { sessionImageData, PAGE_IMAGE_CHARS } from './sessionImages.mjs';

// Codex 홈 자체가 심볼릭 링크인 설치도 허용하되, 저장 디렉터리 아래의 링크는 따라가지 않습니다.
async function openRollout(codexHome, path, threadId) {
  if (!path || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(threadId)) return null;
  if (!basename(path).startsWith('rollout-') || !basename(path).endsWith('-' + threadId + '.jsonl')) return null;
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
async function* records(file) {
  const stream = file.createReadStream({ autoClose: false });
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

export async function codexStoredImages({ threadId, rolloutPath, requests, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex') }) {
  const out = new Map();
  if (!requests.length) return out;
  let file;
  try {
    file = await openRollout(codexHome, rolloutPath, threadId);
    if (!file) return out;
    const pending = new Set(requests);
    let first = true, turnId = '', chars = 0;
    for await (const line of records(file)) {
      if (!first && !line.includes('"turn_context"') && !(line.includes('"input_image"') && line.includes('"response_item"'))) continue;
      let record;
      try { record = JSON.parse(line); } catch { if (first) break; continue; }
      const p = record.payload;
      if (first) {
        if (record.type !== 'session_meta' || p?.id !== threadId) break;
        first = false;
      } else if (record.type === 'turn_context') {
        turnId = p?.turn_id || '';
      } else if (record.type === 'response_item' && p?.type === 'message' && p.role === 'user' && Array.isArray(p.content)) {
        const turn = record.metadata?.retained_source?.id?.turn_id || turnId;
        const {text, images} = userImages(p.content);
        for (const [index, image] of images.entries()) {
          const request = [...pending].find(r => r.turnId === turn && r.text === text && r.imageIndex === index && (!image.path || r.path === image.path));
          if (!request) continue;
          pending.delete(request);
          const src = sessionImageData(image.url);
          if (src && chars + src.length <= PAGE_IMAGE_CHARS) { out.set(request.key, src); chars += src.length; }
        }
        if (!pending.size) break;
      }
    }
  } catch { /* 보관 기록이 사라졌거나 아직 기록 중이면 첨부 이름을 표시합니다. */ }
  finally { await file?.close().catch(() => {}); }
  return out;
}
