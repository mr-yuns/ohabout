import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, FailRow, Icon, IconButton, LoadFail, LoadingText, Menu, MenuItem } from '../ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { UpkeepCard, UpkeepDiff } from './ServiceBotAuto.jsx';
import { useKept } from '../lib/keptDraft.js';
import { hostMac } from '../lib/svcText.js';
import { PressGuard } from '../lib/pressGuard.js';
import { useT } from '../lib/i18n.jsx';

// 봇 설정의 성격과 기억(서비스 봇 설계안 5절, 7.3): 봇 폴더의 SOUL.md(성격과 규칙)·MEMORY.md(기억)와 기억 정리 기록.
// 두 글은 적던 것을 따로 들고 있고(MA6a-03), 다른 화면에 다녀와도 남아요. 실행이 끝나면 다시 읽고,
// 고치는 사이 봇이 바꿨으면 저장할 때 알려 줘요(MA6a-11, main 이 base 와 견줘 code 'changed_since').

/** 기억 파일은 제목 줄로 시작해요: 그것뿐이면 아직 기억한 것이 없어요 */
const onlyTitle = (text) => !String(text || '').replace(/^#.*$/gm, '').trim();

/** 글 하나: 읽을 때는 앱 답과 같은 모양, [수정]을 누르면 글 칸 */
function FileCard({ name, title, sub, text, draft, setDraft, onSave, actions = null, band = null, busy, onReveal }) {
  const { t } = useT();
  const [leave, setLeave] = useState(false);
  const [menu, setMenu] = useState(null);
  const editing = draft !== null;
  const dirty = editing && draft.text !== draft.base;
  const moved = editing && draft.moved === true; // 고치는 사이 봇이 바꿈: 바뀐 글을 보여 주고 한 번 더 눌러야 저장
  const cancel = () => (dirty ? setLeave(true) : setDraft(null));
  return (
    <div className="svc-file">
      <div className="svc-file-h">
        <div><b>{title}</b><small>{sub}</small></div>
        <span className="grow" />
        {actions}
        {!editing && <button type="button" className="btn sm" onClick={() => setDraft({ text, base: text })}>{t('common.edit')}</button>}
        <IconButton size="sm" label={t('bots.mem.more', { title })} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={14} /></IconButton>
        {menu && <Menu anchor={menu} align="right" width={220} label={t('bots.mem.more', { title })} onClose={() => setMenu(null)}><MenuItem icon={<Icon.Folder size={14} />} hint={name} onClick={() => { setMenu(null); onReveal(name); }}>{t('bots.mem.reveal')}</MenuItem></Menu>}
      </div>
      {band}
      {editing
        ? (
          <div className="svc-file-edit">
            <AutoTextarea className="svc-file-input" min={120} max={520} value={draft.text} onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...(d || { base: text }), text: v })); }} aria-label={t('bots.mem.editAria', { title })} />
            {moved && (
              <div className="svc-file-moved" role="alert">
                <span>{t('bots.mem.moved')}</span>
                <details className="fold-line"><summary>{t('bots.mem.seeLatest')}</summary><Markdown className="svc-file-body msg-body selectable" text={text || t('bots.mem.empty')} /></details>
              </div>
            )}
            <div className="svc-file-f">
              <button type="button" className="btn sm text" disabled={!!busy} onClick={cancel}>{t('common.cancel')}</button>
              <BusyButton className="btn sm primary" busy={busy === `save:${name}`} busyText={t('bots.mem.saving')} disabled={!!busy || !dirty} onClick={onSave}>{moved ? t('bots.mem.saveMine') : t('common.save')}</BusyButton>
            </div>
          </div>
        )
        : (name === 'MEMORY.md' ? onlyTitle(text) : !text.trim()) ? <p className="svc-file-none">{t(name === 'SOUL.md' ? 'bots.mem.soulNone' : 'bots.mem.memNone')}</p> : <Markdown className="svc-file-body msg-body selectable" text={text} />}
      {leave && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} confirmLabel={t('common.close')} danger onClose={() => setLeave(false)} onConfirm={async () => { setLeave(false); setDraft(null); }} />}
    </div>
  );
}

export function ServiceBotMemory({ bot, svc, onToast, onDirty, now }) {
  const { t } = useT();
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [soul, setSoul] = useKept(`mem:${svc.scope}:${bot.id}:soul`, null);
  const [memory, setMemory] = useKept(`mem:${svc.scope}:${bot.id}:memory`, null);
  const changed = [soul, memory].some((d) => d && d.text !== d.base);
  useEffect(() => { onDirty?.(changed); }, [changed]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, run] = useBusy();
  const seq = useRef(0);
  const load = () => {
    if (bot.thisMac === false) return undefined; // 봇 폴더는 일하는 Mac 에만 있어요: 여기에 빈 폴더를 만들지 않아요
    const n = ++seq.current;
    // 아직 한 번도 일하지 않은 봇은 폴더가 없어요: 말투를 바로 적을 수 있게 먼저 만들어 둬요
    const read = async () => { const f = await window.room.svcBotFiles(bot.id); if (f.exists) return f; await window.room.svcBotPrepare(bot.id); return window.room.svcBotFiles(bot.id); };
    return read().then((f) => { if (n === seq.current) { setFiles(f); setError(''); } }, (e) => { if (n === seq.current) setError(e.message); });
  };
  // 실행이 끝날 때마다 다시 읽어요(기억 정리·봇이 실행 끝에 고친 기억이 바로 보이게)
  const last = (svc.runs[bot.id] || []).find((r) => ['done', 'failed', 'cancelled'].includes(r.state));
  useEffect(() => { void load(); return () => { seq.current++; }; }, [bot.id, bot.thisMac, last?.id, last?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = (key, fn) => run(key, async () => {
    try { await fn(); } catch (e) { onToast(e.message, null, 'error'); if (e?.code !== 'changed_since') return; } // 그사이 바뀜: 지금 것을 다시 보여요
    await load();
    void svc?.reloadBot(bot.id);
  });
  const reveal = async (name) => { try { await window.room.svcBotRevealFile(bot.id, name); } catch (e) { onToast(e.message, null, 'error'); } };
  const revert = () => act('revert', () => window.room.svcBotRevertMemory(bot.id));
  const memoryOk = () => act('ok', () => window.room.svcBotMemoryOk(bot.id, files.review?.mark, files.memoryLost === true)); // 여기 보인 것만 답해요. 그사이 또 바뀌었으면 표시를 남기고 새 글을 다시 보여요(act)
  const save = (name, draft, setDraft, write) => run(`save:${name}`, async () => {
    try {
      await write(bot.id, draft.text, draft.base);
      setDraft(null);
      await load();
      void svc?.reloadBot(bot.id);
    } catch (e) {
      if (e?.code !== 'changed_since') { onToast(e.message, null, 'error'); return; }
      // 그 사이 바뀜: 적던 글은 그대로 두고, 바뀐 글을 읽어 그 위에 저장할지 다시 물어요
      const f = await window.room.svcBotFiles(bot.id).catch(() => null);
      if (!f) { onToast(e.message, null, 'error'); return; }
      setFiles(f);
      setDraft((d) => (d ? { ...d, base: name === 'SOUL.md' ? f.soul : f.memory, moved: true } : d));
    }
  });
  if (bot.thisMac === false) {
    return <div className="svc-scroll"><div className="svc-note"><Icon.Info size={14} /><span>{t('bots.mem.remoteNote', { mac: hostMac(bot) })}</span></div></div>;
  }
  if (!files) return error ? <div className="svc-scroll"><LoadFail local text={error} onRetry={load} /></div> : <div className="svc-loading" role="status"><LoadingText text={t('common.loading')} /></div>;
  const asking = files.memoryReview || files.memoryLost;
  const undo = files.canRevert && <BusyButton className="btn sm" busy={busy === 'revert'} busyText={t('bots.mem.reverting')} disabled={!!busy || memory !== null} onClick={revert}>{t('bots.undo')}</BusyButton>;
  return (
    <div className="svc-scroll">
      {error && <FailRow local text={error} onRetry={load} />}
      <FileCard name="SOUL.md" title={t('bots.mem.soulTitle')} sub={t('bots.mem.soulSub')} text={files.soul} draft={soul} setDraft={setSoul} busy={busy} onReveal={reveal}
        onSave={() => save('SOUL.md', soul, setSoul, window.room.svcBotWriteSoul)} />
      <FileCard name="MEMORY.md" title={t('bots.mem.memTitle')} sub={t('bots.mem.memSub')} text={files.memory} draft={memory} setDraft={setMemory} busy={busy} onReveal={reveal}
        onSave={() => save('MEMORY.md', memory, setMemory, window.room.svcBotWriteMemory)}
        actions={!asking && undo}
        band={asking && (
          <PressGuard ids={`${files.review?.mark || ''}:${files.memoryLost}`}><div className="svc-band warn">
            {files.memoryLost && <span>{t('bots.mem.lost')}</span>}
            {files.memoryReview && <span>{t('bots.mem.warn')}</span>}
            {files.review?.lines?.length > 0 && <div className="svc-band-diff"><UpkeepDiff u={files.review} /></div>}
            <span className="grow" />
            {undo}
            {(!files.memoryReview || files.review?.mark) && <BusyButton className="btn sm primary" busy={busy === 'ok'} busyText={t('bots.mem.checking')} disabled={!!busy} onClick={memoryOk}>{t('bots.mem.ok')}</BusyButton>}
          </div></PressGuard>
        )} />
      <UpkeepCard bot={bot} svc={svc} onToast={onToast} onReload={load} now={now} />
    </div>
  );
}
