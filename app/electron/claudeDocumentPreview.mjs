// 미리볼 수 있는 문서의 바이트는 파일 칩을 눌렀을 때만 SDK 기록에서 꺼냅니다.
import { AI_FILE_MAX } from './aiFiles.mjs';
import { previewKind } from './previewKind.mjs';

export function canPreviewClaudeDocument(block) {
  if (block?.type !== 'document' && block?.type !== 'file') return false;
  const source = block.source;
  if (typeof source?.data !== 'string' || typeof source.media_type !== 'string') return false;
  const kind = previewKind({ mime: source.media_type });
  if (kind !== 'text' && kind !== 'pdf') return false;
  if (source.type === 'text') return kind === 'text' && source.data.length <= AI_FILE_MAX && Buffer.byteLength(source.data) <= AI_FILE_MAX;
  return source.type === 'base64' && source.data.length <= 4 * Math.ceil(AI_FILE_MAX / 3) && Buffer.byteLength(source.data, 'base64') <= AI_FILE_MAX;
}

export function claudeDocumentBytes(block) {
  if (!canPreviewClaudeDocument(block)) return null;
  const { type, data, media_type: mime } = block.source;
  if (type === 'base64' && (!/^[a-zA-Z0-9+/]*={0,2}$/.test(data) || data.length % 4 === 1)) return null;
  return { bytes: Buffer.from(data, type === 'base64' ? 'base64' : 'utf8'), mime };
}
