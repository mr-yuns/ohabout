// 신고 관리(폰 ReportsBlocks · Mac ReportHistory)의 처리 양식과, 신고된 사람의 사용을 중지하고 되돌리는 일.
import { useCallback, useEffect, useRef, useState } from 'react';
import { freshReport, markTarget, noteOf, refused, reviewChanged, sendReport } from './reports.js';
import { useQuietRetry } from './appNotice.js';
import { useT } from './i18n.jsx';

const seen = (item, me) => ({ status: item.status, note: noteOf(item), own: item.reviewerId === me });
/**
 * 양식의 값 { base, status, note, theirs } 를 지금 신고(item)에 맞춰요. base 는 이 값이 나온 신고라, 사람이 고친 칸(base 와 다름)만 남기고 손대지 않은 칸은 item 을 따라가요.
 * theirs: 고친 것이 남아 있는데 그사이 다른 관리자가 저장한 것(없으면 null). 내(me)가 저장한 것이면 못 본 메모를 덮게 되는 때만 알려요.
 */
export function rebase(form, item, me) {
  const { base } = form;
  if (base === item) return form;
  const typed = !item.targetDeleted && form.note !== noteOf(base) && form.note.trim() !== noteOf(item); // 탈퇴한 사람의 신고에는 메모를 두지 않아요. 서버는 앞뒤 빈칸을 빼고 저장해요
  const note = typed ? form.note : noteOf(item);
  if (!reviewChanged(base, item)) return { ...form, base: item, note };
  const theirs = seen(item, me);
  const used = theirs.own && base.targetStatus !== item.targetStatus; // 내가 사용을 중지했거나 되돌림: 신고의 상태도 함께 정해졌어요
  const status = used || form.status === base.status ? item.status : form.status;
  const kept = status !== item.status || note !== noteOf(item);
  const unseen = typed && theirs.note !== noteOf(base) && !note.startsWith(theirs.note); // 못 본 채 덮게 되는 메모
  return { base: item, status, note, theirs: kept && (!theirs.own || unseen) ? theirs : null };
}

/**
 * 신고 하나의 처리 양식 값. 접었다 펴도 저장하지 않은 메모는 drafts 에 남고, 상태와 저장된 메모는 늘 지금 신고의 것이에요.
 * drafts: 목록이 들고 있는 Map(신고 번호 → 양식). me: 보는 앱 관리자의 번호.
 * → [{ status, note, theirs }, 고치기({ status } · { note }), 부딪힘(다시 읽은 신고: 고르던 상태는 두고, 내 것과 같아도 알림)]
 */
export function useReviewForm(item, drafts, me) {
  const [form, setForm] = useState(() => {
    const kept = drafts.get(item.id);
    return kept ? rebase({ ...kept, status: kept.base.status }, item, me) : { base: item, status: item.status, note: noteOf(item), theirs: null };
  });
  const now = rebase(form, item, me);
  if (now !== form) setForm(now);
  useEffect(() => { if (now.note !== noteOf(now.base)) drafts.set(item.id, now); else drafts.delete(item.id); }, [drafts, item.id, now]);
  const moved = (fresh) => setForm((x) => ({ ...rebase(x, fresh, me), status: x.status === x.base.status ? fresh.status : x.status, theirs: seen(fresh, me) }));
  return [now, (change) => setForm((x) => ({ ...x, ...change })), moved];
}
/** 저장됐으면 남겨 둔 양식에서 저장된 메모를 지워요(그 뒤에 새로 적던 것은 둠). 두면 다음에 열 때 옛 저장값이 고친 것처럼 채워져요. */
export function settleDraft(drafts, report) {
  if (drafts.get(report.id)?.note.trim() === noteOf(report)) drafts.delete(report.id);
}

/**
 * setResult: 목록 상태({ items, next, overdue })를 바꾸는 함수. onItem(item, report, status): 따로 펼쳐 둔 신고가 있으면 맞추라고 알려요(report 가 null 이면 정리된 신고).
 * → { suspend(item, note), reuse(item), put(item, { report, overdue }: 바뀐 신고를 목록에), read(읽기), lose(item: 저장했는지 알 수 없는 신고. 이어지면 다시 읽음), saving(번호), setSaving(번호, 참·거짓) }
 * saving: 저장 중인 신고. 목록이 들고 있어 양식을 접었다 펴도 저장 중으로 보이고, 그사이 고치거나 또 보내지 않아요.
 * read: 목록을 읽는 사이 저장·중지가 끝났으면 다시 읽어요(먼저 떠난 답이 방금 한 일을 옛 값으로 덮지 않게).
 * suspend 는 { changed, text(알릴 말), undo } 를 돌려줘요. undo 는 이 요청으로 실제로 중지했을 때만 있고, { changed, text } 를 돌려줘요.
 */
export function useTargetUse({ api, drafts, setResult, onItem }) {
  const { t } = useT();
  const [busy, setBusy] = useState(() => new Set());
  const [lost, setLost] = useState(null); // 답도, 다시 읽은 것도 받지 못한 신고: 이어지면 조용히 다시 읽어요
  const wrote = useRef(0);
  const read = useCallback(async (ask) => {
    for (;;) {
      const at = wrote.current;
      const page = await ask();
      if (at === wrote.current) return page;
    }
  }, []);
  const put = (item, { report, overdue }) => {
    wrote.current += 1;
    const status = report ? report.targetStatus : item.targetStatus;
    onItem?.(item, report, status);
    setResult((prior) => ({
      ...prior, overdue: overdue ?? prior.overdue,
      items: markTarget(prior.items.flatMap((x) => (x.id !== item.id ? [x] : report ? [report] : [])), item.targetUserId, status),
    }));
  };
  useQuietRetry(lost, async () => {
    const report = await freshReport(api, lost.id);
    put(lost, { report });
    setLost(null);
  });
  const send = async (item, path, body, done) => {
    try {
      const out = await sendReport(api, item, 'POST', path, body, done);
      setLost(null);
      if (out.changed) settleDraft(drafts, out.report);
      put(item, out);
      return out;
    } catch (error) {
      if (error.report !== undefined) put(item, { report: error.report });
      else if (!refused(error)) setLost(item);
      throw error;
    }
  };
  const suspend = async (item, note) => {
    const out = await send(item, '/suspend', { version: item.version, resolutionNote: note }, (x) => x.targetStatus === 'disabled' && x.status === 'resolved' && noteOf(x) === note.trim());
    const { changed, report } = out;
    if (!changed) return { changed, text: report.targetStatus === 'disabled' ? t('settings.users.alreadyOff', { name: item.targetName }) : t('report.history.suspendMoved') };
    const undo = out.undo && (async () => {
      const back = await send(report, '/suspend/undo', { version: report.version, status: item.status, undo: out.undo }, (x) => x.targetStatus === 'active' && x.status === item.status);
      return { changed: back.changed, text: back.changed ? '' : t('errors.undo_moved') };
    });
    return { changed, text: t('settings.users.disabledDone', { name: item.targetName }), undo: undo || null };
  };
  // 다시 사용: 사람만 바꾸고 신고는 건드리지 않아요
  const reuse = async (item) => {
    try {
      await api('POST', `/api/admin/users/${item.targetUserId}`, { status: 'active' });
      put(item, { report: { ...item, targetStatus: 'active' } });
    } catch (error) {
      const report = await freshReport(api, item.id).catch(() => undefined);
      if (report !== undefined) put(item, { report });
      else if (!refused(error)) setLost(item);
      if (refused(error) || report?.targetStatus !== 'active') throw error;
    }
  };
  const setSaving = (id, on) => setBusy((prior) => { const next = new Set(prior); if (on) next.add(id); else next.delete(id); return next; });
  return { suspend, reuse, put, read, lose: setLost, saving: (id) => busy.has(id), setSaving };
}
