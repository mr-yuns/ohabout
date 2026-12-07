import { t, getLocale } from '../../core/i18n/index.mjs';
import { attachNotice } from './attachNotice.js';
import { FILE_MAX, FILES_PER_MESSAGE } from './format.js';

async function upload(memo, ticket, source, item) {
  let uploaded;
  try {
    if (!memo.valid(ticket)) return;
    const bytes = await item.file.arrayBuffer();
    if (!memo.valid(ticket)) return;
    uploaded = await source.upload({ name: item.name, mime: item.file.type || 'application/octet-stream', bytes, uploadId: item.uploadId });
  } catch (err) {
    if (!memo.end(ticket, [], { ...item, error: err.message || t('chat.attach.uploadFailed') }) && memo.sameEpoch(ticket)) source.cancelDraft?.(item.uploadId);
    return;
  }
  if (!memo.end(ticket, [{ ...uploaded, draftOrder: item.order }]) && memo.sameEpoch(ticket)) source.discard?.(uploaded);
}

// 채널·스레드별로 자리를 먼저 잡아 연속 드롭이나 채널 이동 중에도 5개 제한과 순서를 지킵니다.
// 파일 고르기 창으로 고른 묶음도 끌어다 놓은 것과 같게, 걸린 파일만 빼고 나머지는 붙입니다(안내는 빠진 파일만 알림).
export async function addDraftFiles(memo, key, source, files) {
  const free = Math.max(0, FILES_PER_MESSAGE - memo.occupied(key));
  const big = [];
  const over = [];
  const problems = [];
  const jobs = [];
  for (const file of files) {
    if (file.size > FILE_MAX) { big.push(file.name); continue; }
    const reason = source.check?.(file);
    if (reason) { problems.push(reason); continue; }
    if (jobs.length >= free) { over.push(file.name); continue; }
    const name = file.name === 'image.png' ? t('chat.attach.pastedImage', { time: new Date().toLocaleTimeString(getLocale() === 'en' ? 'en-US' : 'ko-KR', { hour: '2-digit', minute: '2-digit' }) }) : file.name || t('chat.attach.fileFallback');
    const uploadId = crypto.randomUUID();
    const ticket = memo.begin(key, { uploadId, name });
    jobs.push({ ticket, item: { uploadId, file, name, size: file.size, order: ticket.order, cancel: () => source.cancelDraft?.(uploadId) } });
  }
  for (const { ticket, item } of jobs) await upload(memo, ticket, source, item);
  return attachNotice({ maxBytes: FILE_MAX, maxFiles: FILES_PER_MESSAGE, big, over, problems });
}

export async function retryDraftFile(memo, key, source, uploadId) {
  const item = memo.failed(key).find(f => f.uploadId === uploadId);
  if (!item) return;
  const ticket = memo.begin(key, { uploadId, name: item.name });
  memo.takeFailure(key, uploadId);
  await upload(memo, ticket, source, item);
}
