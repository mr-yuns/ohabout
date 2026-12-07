// 텍스트 첨부를 AI 요청 본문에 넣을 때의 규칙: 질문 조사(orchestrator.investigate)가 짧은 Markdown 첨부를 Claude·Codex 요청에 바로 넣을 때 씁니다.
// 허용 확장자·크기(파일당 1MB, 전체 4MB)·민감한 경로·UTF-8·비밀값처럼 보이는 내용을 확인한 뒤에만 데이터 블록으로 만듭니다.
import { readFileSync, lstatSync } from 'node:fs';
import { looksSensitive } from './secrets.mjs';
import { isSensitivePath as protectedPath } from './ai/sensitive.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const TEXT_MAX_BYTES = 1024 * 1024;
export const TEXT_MAX_TOTAL = 4 * TEXT_MAX_BYTES;
export const TEXT_EXTENSIONS = ['txt', 'md', 'csv', 'json', 'log', 'js', 'jsx', 'ts', 'tsx', 'java', 'go', 'py'];
const TEXT_NAME = new RegExp(`\\.(${TEXT_EXTENSIONS.join('|')})$`, 'i');
const SENSITIVE_SEGMENTS = new Set(['.ssh', '.aws', '.kube', '.gnupg', '.config', '.claude', '.codex', '.docker', '.azure']);
const SENSITIVE_CONTENT = /(BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|(?:password|passwd|secret|api[_-]?key|token)\s*[:=])/i;

/** 넣을 수 있는 텍스트 파일인지: 이미지가 아니고, 형식이 text/* 이거나 이름이 허용한 확장자로 끝납니다. */
export function textAllowed({ name = '', mime = '', image = false } = {}) {
  if (image) return false;
  return /^text\//.test(String(mime || '')) || TEXT_NAME.test(String(name || ''));
}

export function isSensitivePath(path) {
  const value = String(path || '');
  const segments = value.split(/[\\/]/).filter(Boolean).map((x) => x.toLowerCase());
  return protectedPath(value) || segments.some((x) => SENSITIVE_SEGMENTS.has(x)) || /(^|[\\/])\.env(?:\.|$)/i.test(value);
}

// 붙인 UTF-8 텍스트 파일만 데이터 블록으로 만듭니다. 하나라도 규칙에 맞지 않으면 까닭을 담은 오류를 던집니다.
export function textAttachments(attach) {
  const saved = Array.isArray(attach?.saved) ? attach.saved : [];
  let total = 0;
  return saved.map((file) => {
    const label = file.name || t('main.textAttachment.attachment');
    if (isSensitivePath(file.name) || isSensitivePath(file.path)) throw localError(t('main.textAttachment.sensitivePathSoCant', { label }));
    if (!textAllowed({ name: file.name, mime: file.mime, image: file.image })) throw localError(t('main.textAttachment.onlyUtf8Text', { label }));
    const st = lstatSync(file.path);
    if (!st.isFile() || st.size > TEXT_MAX_BYTES || total + st.size > TEXT_MAX_TOTAL) throw localError(t('main.textAttachment.fileLargeFormatCant'));
    const bytes = readFileSync(file.path);
    if (bytes.length > TEXT_MAX_BYTES || (total += bytes.length) > TEXT_MAX_TOTAL) throw localError(t('main.textAttachment.textAttachments1Mb'));
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw localError(t('main.textAttachment.isntUtf8Text', { label })); }
    if (text.includes('\u0000')) throw localError(t('main.textAttachment.hasBinaryContentCant', { label }));
    if (looksSensitive(text) || SENSITIVE_CONTENT.test(text)) throw localError(t('main.textAttachment.hasSomethingLooksLike', { label }));
    return `--- 첨부 파일: ${String(file.name || '파일').replace(/[\r\n]/g, ' ')} ---\n${text}\n--- 첨부 끝 ---`; // hangul-ok: AI-facing attachment wrapper
  }).join('\n\n');
}
