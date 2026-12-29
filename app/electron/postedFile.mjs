// A cached download alone cannot prove that this account can still read the original.
import { authorLabelOf } from '../core/botName.mjs';
import { t } from '../core/i18n/index.mjs';
import { blockedAttachNotice } from './fileKinds.mjs';
import { localError } from './localError.mjs';

const unavailable = () => { throw localError(t('chat.attachUi.postUnavailable')); };

async function original(ctx, { messageId, fileId }) {
  if (!ctx.current()) unavailable();
  const { message } = await ctx.read(`/api/rooms/${ctx.roomId}/messages/${messageId}`);
  if (!ctx.current() || message?.roomId !== ctx.roomId || message.id !== messageId || message.locked || message.deleted || message.blockedByViewer || message.concealed) unavailable();
  const file = message.meta?.files?.find(f => f.id === fileId);
  if (!file?.name) unavailable();
  return { message, file };
}

export async function stagePostedFile(ctx, ref) {
  if (!ctx.current() || !await ctx.checkMember()) unavailable();
  const { message, file } = await original(ctx, ref);
  const name = ctx.label(file.name);
  const blocked = blockedAttachNotice(name);
  if (blocked) throw localError(blocked);
  const downloaded = await ctx.download(ctx.roomId, ref.fileId);
  if (!ctx.current() || ctx.label(downloaded.name) !== name) unavailable();
  const posted = { ...ref, author: authorLabelOf(message, null, t), at: message.createdAt };
  return ctx.files.receive(ctx.roomId, { name, bytes: downloaded.bytes, posted }, ctx.checkPlace);
}

// Bind the target before any asynchronous lookup. Access is rechecked at the
// head of the queue so a later request cannot overtake a slow network read.
export function postedGuard(orch, roomId) {
  const active = orch.roomGuard(roomId);
  const workspace = orch.workspaces?.get(roomId);
  const platform = orch.workspaceAi(roomId);
  const session = workspace?.sessions?.[platform]?.id;
  const current = () => {
    const live = orch.workspaces?.get(roomId);
    return active() && !!workspace && !!live && !live.elsewhere && live.id === workspace.id
      && !orch.switching?.has(roomId) && !orch.workspaces.isBusy(roomId)
      // 붙일 때 아직 세션이 없었으면(작업 공간을 막 열어 첫 차례가 도는 중) 그 첫 세션이 생기는 것은 같은 대화로 봐요.
      // 이미 있던 세션이 다른 것으로 바뀌면 막아요.
      && orch.workspaceAi(roomId) === platform && (session === undefined || live.sessions?.[platform]?.id === session);
  };
  if (!current()) unavailable();
  return current;
}

export function commitPostedFiles(ctx, ids) {
  const records = ids.map(id => ctx.files.staged.get(id));
  if (!ctx.current() || records.some(rec => rec?.roomId !== ctx.roomId)) unavailable();
  const batch = ctx.files.commit(ctx.roomId, ids);
  const scope = ctx.files.scope;
  const discardPosted = () => {
    if (ctx.files.scope === scope) ctx.files.removeBatch(ctx.roomId, batch.batch);
  };
  async function revalidatePosted(signal) {
    signal?.addEventListener('abort', discardPosted, { once: true });
    try {
      if (signal?.aborted || !ctx.current() || !await ctx.checkMember()) unavailable();
      for (const rec of records) {
        if (!rec.posted) continue;
        if (signal?.aborted) unavailable();
        const { file } = await original(ctx, rec.posted);
        if (ctx.label(file.name) !== rec.name) unavailable();
      }
      if (signal?.aborted || !ctx.current()) unavailable();
    } catch (error) {
      discardPosted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', discardPosted);
    }
  }
  return { ...batch, revalidatePosted, discardPosted };
}
