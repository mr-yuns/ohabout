// 질문에 붙은 첨부를 내 AI 가 볼 수 있게 이 Mac 의 앱 전용 임시 폴더로 내려받습니다.
// - 폴더: <userData>/attachments/<질문 번호>/ (0700). 조사가 끝나면 지웁니다.
// - 첨부 이름은 방의 다른 사람이 정한 데이터라, 경로에 넣기 전에 안전한 이름으로 바꿉니다.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { svcNameOf } from '../core/botName.mjs';
import { heicMime } from '../core/imageBytes.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const ATTACH_MAX_FILES = 10; // 한 질문(스레드 포함)에서 내려받는 첨부 수
export const ATTACH_MAX_BYTES = 20 * 1024 * 1024; // 첨부 하나의 크기(서버 한도와 같음)
export const ATTACH_MAX_TOTAL = 50 * 1024 * 1024; // 한 질문에서 내려받는 전체 크기
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

/**
 * 첨부 이름을 경로에 써도 되는 파일 이름으로 바꿉니다.
 * - 폴더 구분자와 제어 문자, 공백·기호를 "_" 로 바꾸고 글자·숫자·"."·"-"·"_" 만 남깁니다.
 * - 앞의 "." 을 떼어 숨김 파일이나 ".." 이 되지 않게 하고, 앞에 순번을 붙여 같은 이름이 겹치지 않게 합니다.
 * - 이미지는 종류에 맞는 확장자를 붙입니다(AI 의 파일 읽기 도구가 확장자로 이미지를 알아봅니다).
 */
export function safeFileName(name, index = 0, mime = '') {
  let base = String(name ?? '').normalize('NFC').split(/[\\/]/).pop() || '';
  base = base.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/_{2,}/g, '_').replace(/^[._-]+/, '').replace(/(?<![._-])[._-]+$/, '');
  let ext = '';
  const dot = base.lastIndexOf('.');
  if (dot > 0 && base.length - dot <= 9) {
    ext = base.slice(dot).toLowerCase();
    base = base.slice(0, dot);
  }
  const want = IMAGE_EXT[String(mime).toLowerCase()];
  if (want && !(ext === want || (want === '.jpg' && ext === '.jpeg'))) ext = want;
  base = base.replace(/(?<![._-])[._-]+$/, '').slice(0, 60) || 'file';
  return `${String(index + 1).padStart(2, '0')}-${base}${ext}`;
}

/** 붙인 파일로 둔 사본(aiFiles.mjs 의 폴더)이면 사람이 붙인 이름: 겹치지 않게 앞에 단 순번을 빼요. 아니면 '' */
export const attachedName = (path) => /\/(?:ai-files|solo-files)\/(?:[^/]+\/)+[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/\d{2,}-([^/]+)$/.exec(String(path || ''))?.[1] || '';

// 질문 번호로 첨부 폴더 경로를 만듭니다. 번호가 아닌 값이면 만들지 않습니다(경로에 다른 글자가 끼지 않게).
export function attachmentDir(root, questionId) {
  const id = Number(questionId);
  if (!Number.isInteger(id) || id <= 0) throw localError(t('main.attachments.questionNumberIsntValid'));
  return join(root, String(id));
}

// 어떤 경로가 그 폴더 안에 있는지(폴더 자신 포함)
export function isInside(dir, path) {
  const root = resolve(dir);
  const full = resolve(path);
  return full === root || full.startsWith(root + sep);
}

/**
 * 질문과 그 스레드 댓글에 붙은 첨부를 모읍니다(지운 글의 첨부는 빼고, 수·크기 한도를 넘는 것은 건너뜀).
 * @returns {{ files: Array<{id, name, mime, size, image, from, where}>, skipped: Array<{name, reason}> }}
 */
export function collectAttachments(question, replies = []) {
  const files = [];
  const skipped = [];
  let total = 0;
  const seen = new Set();
  // HEIC 는 사람에게는 그림으로 보이지만 AI 는 그림으로 읽지 못해, 파일로 건네요
  const add = (m, where) => {
    if (!m || m.deleted) return;
    for (const f of m.meta?.files || []) {
      if (!f?.id || seen.has(f.id) || !/^[\w-]+$/.test(String(f.id))) continue;
      seen.add(f.id);
      const size = Number(f.size) || 0;
      if (files.length >= ATTACH_MAX_FILES) { skipped.push({ name: f.name, reason: `한 번에 ${ATTACH_MAX_FILES}개까지만 내려받아요` }); continue; } // hangul-ok: AI-facing attachment context / default attachment name
      if (size > ATTACH_MAX_BYTES || total + size > ATTACH_MAX_TOTAL) { skipped.push({ name: f.name, reason: '파일이 너무 커요' }); continue; } // hangul-ok: AI-facing attachment context / default attachment name
      total += size;
      files.push({ id: String(f.id), name: String(f.name || '파일'), mime: String(f.mime || ''), size, image: !!f.image && !heicMime(f.mime), from: svcNameOf(m) || `${m.authorName || ''}${m.authorIsAi ? '님의 봇' : ''}`, where }); // 서비스 봇 글은 봇 이름 // hangul-ok: AI-facing attachment context / default attachment name
    }
  };
  add(question, '질문에 붙음'); // hangul-ok: AI-facing attachment context / default attachment name
  for (const r of replies) add(r, '스레드 댓글에 붙음'); // hangul-ok: AI-facing attachment context / default attachment name
  return { files, skipped };
}

/**
 * 첨부를 내려받아 폴더에 둡니다. download(fileId) 는 { bytes } 를 돌려주는 함수입니다.
 * @returns {Promise<{ dir: string, saved: Array, failed: Array }>}
 */
export async function saveAttachments(root, questionId, files, download, skipped = []) {
  const dir = attachmentDir(root, questionId);
  rmSync(dir, { recursive: true, force: true }); // 지난 조사에서 남은 것이 있으면 지우고 시작합니다.
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const saved = [];
  const failed = [...skipped];
  for (const [i, f] of files.entries()) {
    const file = safeFileName(f.name, i, f.image ? f.mime : '');
    const path = join(dir, file);
    if (!isInside(dir, path)) { failed.push({ name: f.name, reason: '사용할 수 없는 이름이에요' }); continue; } // hangul-ok: AI-facing attachment context / default attachment name
    try {
      const { bytes } = await download(f.id);
      if (bytes.length > ATTACH_MAX_BYTES) throw new Error('파일이 너무 커요'); // hangul-ok: AI-facing attachment context / default attachment name
      writeFileSync(path, bytes, { mode: 0o600 });
      saved.push({ ...f, file, path });
    } catch (e) {
      failed.push({ name: f.name, reason: e?.message || '받지 못했어요' }); // hangul-ok: AI-facing attachment context / default attachment name
    }
  }
  return { dir, saved, failed };
}

// 조사가 끝나면 그 질문의 첨부 폴더를 지웁니다.
export function removeAttachments(root, questionId) {
  try { rmSync(attachmentDir(root, questionId), { recursive: true, force: true }); } catch {}
}

// 앱을 켤 때: 지난번에 지우지 못하고 남은 첨부를 모두 지웁니다.
export function clearAttachmentRoot(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch {}
}
