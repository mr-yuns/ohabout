// SDK가 돌려준 사용자 첨부만 다룹니다. 기록 목록·검색·내보내기에는 원본 데이터를 싣지 않습니다.
import { canPreviewClaudeDocument } from './claudeDocumentPreview.mjs';
import { PAGE_IMAGE_CHARS, sessionImageData } from './sessionImages.mjs';

const extensions = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'application/pdf': '.pdf', 'text/plain': '.txt' };
const types = new Set(['image', 'document', 'audio', 'file']);

export function claudeUserFiles(blocks, messageId) {
  const files = [];
  for (const [blockIndex, block] of blocks.entries()) {
    if (!types.has(block?.type)) continue;
    const image = block.type === 'image';
    const source = block.source;
    const ext = Object.hasOwn(extensions, source?.media_type) ? extensions[source.media_type] : '';
    const fallback = `${image ? '이미지' : '첨부'} ${files.length + 1}${ext}`; // hangul-ok: AI-facing attachment label
    const title = [block.filename, block.name, block.title].find(v => typeof v === 'string' && v.trim());
    const name = title?.trim().split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/gu, '').trim() || fallback;
    const file = { id: `h-${messageId}/${blockIndex}`, name, imported: true };
    if (image && source?.type === 'base64' && typeof source.data === 'string') file.imageBlockIndex = blockIndex;
    if (canPreviewClaudeDocument(block)) file.documentRef = { messageId, blockIndex };
    files.push(file);
  }
  return files;
}

// 캐시에는 파일명과 블록 위치만 둡니다. 화면에 보내는 쪽의 이미지에만 원본 사본을 결합합니다.
export function claudePageImages(entries, messages, budget = PAGE_IMAGE_CHARS) {
  const users = new Map(messages.filter(m => m?.type === 'user' && !m.parent_tool_use_id && !m.parent_agent_id).map(m => [m.uuid, m.message?.content]));
  return entries.map(entry => {
    if (!entry.files?.some(f => f.imageBlockIndex != null)) return entry;
    const blocks = users.get(entry.turnRef);
    const files = entry.files.map(file => {
      if (file.imageBlockIndex == null) return file;
      const block = blocks?.[file.imageBlockIndex];
      const source = block?.source;
      if (block?.type !== 'image' || source?.type !== 'base64' || typeof source.data !== 'string' || source.data.length > budget) return file;
      const src = sessionImageData(`data:${source.media_type};base64,${source.data}`);
      if (!src || src.length > budget) return file;
      budget -= src.length;
      return { ...file, image: true, src };
    });
    return { ...entry, files };
  });
}
