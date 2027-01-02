// 폰의 서비스 봇 설정 시트(WP10, 2027-01-02 소유자 결정 "설정·자동 실행까지"): Mac 봇 설정의 "봇 정보"·대화 입력칸 칩과 같은 칸·같은 확인.
// 바꾸기는 모두 내 Mac 에 부탁해요(remote.svcBots.settings·trigger, app/electron/remoteSvc.mjs): Mac 이 같은 저장 길로 적고, 넓히는 바꾸기는 여기서 Mac 과 같은 글로 먼저 물어요.
// 사진·폴더·저장소·실행 Mac 옮기기·동시 실행 수·봇 만들기·연결은 Mac 에서만 해요. 기억(성격과 규칙·기억)은 폰에서 읽기만 해요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { useReread } from '@app/lib/useReread.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { aiLabelOf, aiPickLabel, aiPickNote } from '@app/lib/format.js';
import { NAME_MAX, PERMISSIONS, WHO, handleProblem, permissionLabel, weekUsage, widensPermission } from '@app/lib/serviceBots.js';
import { hostMac } from '@app/lib/svcText.js';
import { keepPeople } from '@app/lib/profiles.js';
import { namesAcross } from '@app/lib/members.js';
import { ModelPane, PaneHead, PickRow, modelText, useMacAis } from './AiChip.jsx';
import { macWhy } from './macWhy.js';
import { Choice, ConfirmSheet, Field, FailRow, Icon, KvRow, NavRow, Section, Sheet, Spinner, Switch, errorText, haptic } from './parts.jsx';
import { autoRows } from './svcBots.js';

/**
 * 봇 설정 저장: 차례대로 보내요(빠르게 여러 칸을 바꿔도 앞 저장 위에 다음 것이). 바꾼 뒤의 봇 값을 onBot 으로 → save(patch, widen) → 저장했는지
 */
export function useBotSave({ remote, botId, onBot, toast }) {
  const { t } = useT();
  const chain = useRef(Promise.resolve());
  return (patch, widen = false) => {
    const job = chain.current.catch(() => {}).then(async () => {
      try {
        const r = await remote.svcBots.settings(botId, patch, widen);
        if (r?.bot) onBot(r.bot);
        return true;
      } catch (e) {
        haptic('bad');
        toast(e?.code === 'stale' ? t('bots.st.stale') : errorText(e), 'bad');
        return false;
      }
    });
    chain.current = job;
    return job;
  };
}

/** 일할 AI·모델·추론 강도(Mac PlatformModelChip 과 같은 두 칸): 켜진 Mac 이 연결한 플랫폼 줄 + 고른 플랫폼의 모델 */
export function BotAiSheet({ open, onClose, room, bot, save, locked = false }) {
  const { t } = useT();
  const ais = useMacAis(room, bot?.platform || '');
  const plat = bot?.platform || '';
  const list = Array.isArray(ais) ? ais : [];
  const ids = list.map((a) => a.id);
  if (plat && !ids.includes(plat)) ids.push(plat);
  const pick = (k) => { if (k !== plat && !locked) void save({ platform: k }); };
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.platformPanel')} replace>
      <PaneHead label={t('ai.chat.platformHead')} />
      <div role="radiogroup" aria-label={t('bots.st.runsWith')}>
        {ids.map((k) => {
          const s = Array.isArray(ais) ? aiPickLabel(list.find((a) => a.id === k) || { connected: false }, aiLabelOf(k)) : { text: '', ok: true, tone: 'ok' };
          return <PickRow key={k} role="radio" icon={<PlatformIcon id={k} label={aiLabelOf(k) || k} size={18} />} label={aiLabelOf(k) || k} checked={k === plat}
            hint={k === plat ? t('ai.setup.now') : aiPickNote(s)} disabled={locked || (k !== plat && (!s.ok || !!s.pending))} onClick={() => pick(k)} />;
        })}
      </div>
      {ais === null ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="bs-note">{t(macWhy(room.remote))}</p> : null}
      {Array.isArray(ais) && !ids.length ? <p className="bs-note">{t('bots.chips.noPlatforms')}</p> : null}
      {plat && Array.isArray(ais) && !locked ? (
        <>
          <hr className="bs-sep" />
          <ModelPane remote={room.remote} ai={plat} ais={ais} opts={{ model: bot.model || '', effort: bot.effort || '' }} save={(patch) => save(patch)} name="svc-model" />
        </>
      ) : null}
    </Sheet>
  );
}

/** 승인 방식(Mac PermissionChip 과 같은 목록·같은 확인): 넓히는 바꾸기는 먼저 물어요 */
export function BotPermSheet({ open, onClose, bot, save, locked = false }) {
  const { t } = useT();
  const [widen, setWiden] = useState('');
  const now = bot?.permission || 'ask';
  const pick = (id) => {
    if (id === now || locked) return;
    if (widensPermission(now, id)) setWiden(id);
    else void save({ permission: id });
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.st.permMode')} replace>
      <p className="pick-sheet-note">{t('bots.chips.permTitle')}</p>
      <div className="pick-sheet-list">
        {PERMISSIONS.map((p) => <Choice key={p.id} name="svc-perm" checked={now === p.id} disabled={locked} danger={p.id === 'bypass'} label={p.label} hint={p.sub} onChange={() => pick(p.id)} onSame={onClose} />)}
      </div>
      {bot?.whoCanAsk && bot.whoCanAsk !== 'me' && ['auto', 'bypass'].includes(now) ? <p className="pick-sheet-note">{t('bots.chips.permNote')}</p> : null}
      <ConfirmSheet open={!!widen} onClose={() => setWiden('')} title={widen ? t(`bots.st.widen.${widen}`) : ''} confirm={t('bots.setup.action.change')} danger={widen === 'bypass'}
        onConfirm={async () => { const id = widen; setWiden(''); await save({ permission: id }, true); }} />
    </Sheet>
  );
}

/** 결과 올릴 곳(이번에 보내는 일만, Mac TargetChip 과 같음): 봇을 둔 채널 가운데 하나, 또는 봇 화면에만(null) */
export function BotTargetSheet({ open, onClose, places, value, onChange }) {
  const { t } = useT();
  const choose = (v) => { onChange(v); onClose(); };
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.svcChat.targetLabel')}>
      <p className="pick-sheet-note">{t('bots.chips.targetTitle')}</p>
      <div className="pick-sheet-list">
        <Choice name="svc-target" checked={value === null} label={t('bots.chips.targetNone')} onChange={() => choose(null)} onSame={onClose} />
        {places.map((p) => <Choice key={p.value} name="svc-target" checked={value === p.value} label={p.label} onChange={() => choose(p.value)} onSame={onClose} />)}
      </div>
    </Sheet>
  );
}

/** 봇을 둔 곳(처음 10곳)의 사람(주인·봇 빼고): Mac 설정의 "선택한 사람"·닿는 사람 수와 같은 목록. → { names: Map, reach: 수 | null, failed } | null(읽는 중) */
function usePlacePeople(room, bot, on) {
  const [got, setGot] = useState(null);
  const [tick, setTick] = useState(0);
  const ids = (bot?.rooms || []).slice(0, 10);
  const at = `${bot?.id}:${ids.join(',')}:${tick}`;
  useEffect(() => {
    if (!on || !bot) return undefined;
    let live = true;
    Promise.all(ids.map((roomId) => room.api('GET', `/api/rooms/${roomId}?limit=1`).then(keepPeople).then((r) => ({ company: r?.room?.companyPlace === true, members: (r?.members || []).filter((m) => m.userId !== room.user?.id && !m.bot) }), () => ({ members: null }))))
      .then((groups) => {
        if (!live) return;
        const names = namesAcross(groups.filter((g) => g.members));
        const whole = groups.length > 0 && groups.length === (bot.rooms || []).length && groups.every((g) => g.members);
        setGot({ at, names, reach: whole ? names.size : null, failed: groups.some((g) => !g.members) });
      });
    return () => { live = false; };
  }, [on, at]); // eslint-disable-line react-hooks/exhaustive-deps
  return { people: got?.at === at ? got : null, again: () => setTick((n) => n + 1) };
}

/** 글 칸 하나: 떠날 때 저장(Mac 설정 칸과 같음), 틀린 값은 저장하지 않고 칸 아래에서 말해요 */
function TextRow({ label, hint = '', value, max, multiline = false, check = null, required = false, disabled = false, onSave, lower = false }) {
  const [text, setText] = useState(value || '');
  const [why, setWhy] = useState('');
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(value || ''); }, [value]);
  const leave = async () => {
    typing.current = false;
    const v = text.trim();
    if (v === (value || '') || (required && !v)) { setText(value || ''); setWhy(''); return; } // 비운 이름은 저장하지 않고 저장된 이름으로(Mac 과 같음)
    const wrong = check ? check(v) : '';
    setWhy(wrong);
    if (wrong) return;
    if (!await onSave(v)) setText(value || '');
  };
  const props = { value: text, maxLength: max, disabled, 'aria-invalid': !!why || undefined, onChange: (e) => { typing.current = true; setText(lower ? e.target.value.toLowerCase() : e.target.value); }, onBlur: () => { void leave(); } };
  return (
    <>
      <Field label={label} hint={hint}>{multiline ? <textarea rows={3} {...props} /> : <input autoCapitalize={lower ? 'none' : undefined} autoCorrect={lower ? 'off' : undefined} enterKeyHint="done" onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} {...props} />}</Field>
      {why ? <p className="field-error" role="alert">{why}</p> : null}
    </>
  );
}

/**
 * 봇 설정 시트(Mac 봇 설정 "봇 정보" + 봇 홈 "스스로 하는 일"의 스위치 + @부르기·답 보내기 전 확인 + 이번 주 사용량 + [기억 보기]).
 * save: useBotSave · onTrigger(which, on): 자동 실행 켜고 끄기 · onMemory: 기억 시트
 */
export function BotSettingsSheet({ open, onClose, room, bot, triggers = [], runs = [], save, onTrigger, onMemory }) {
  const { t } = useT();
  const [pane, setPane] = useState(''); // 'ai' | 'perm'
  const [widenWho, setWidenWho] = useState(null); // { n } 채널 구성원 모두로 넓히기 전 확인
  const [busy, setBusy] = useState('');
  const { people, again } = usePlacePeople(room, bot, open);
  const ais = useMacAis(room, bot?.platform || '');
  if (!bot) return null;
  const locked = !!bot.locked;
  const work = async (id, fn) => { setBusy(id); try { await fn(); } finally { setBusy(''); } };
  const list = bot.whoCanAsk === 'list' ? bot.askList || [] : [];
  const picking = pane === 'list'; // "선택한 사람"을 펴 둔 동안(아직 저장하지 않음, Mac 과 같음)
  const setPicking = (v) => setPane(v ? 'list' : '');
  const whoNow = picking ? 'list' : bot.whoCanAsk || 'me';
  const pickWho = (id) => {
    if (id === 'list') { setPicking(true); return; }
    setPicking(false);
    if (id === bot.whoCanAsk) return;
    if (id === 'room') setWidenWho({ n: people?.reach ?? null });
    else void work('who', () => save({ whoCanAsk: id }));
  };
  const toggle = (id) => {
    const out = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    if (out.length) void work('who', () => save({ whoCanAsk: 'list', askList: out }));
  };
  const everyone = people ? [...people.names] : [];
  const platName = aiLabelOf(bot.platform) || bot.platform;
  const usage = weekUsage(runs);
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.tab.settings')} full>
      {locked ? <p className="sheet-note" role="note"><Icon.Shield size={14} /> {t('mobile.svcBots.confirmOnMac')}</p> : null}
      <Section>
        <div className="form-card">
          <TextRow label={t('bots.dlg.name')} value={bot.name} max={NAME_MAX} required onSave={(name) => save({ name })} />
          <TextRow label={t('bots.st.job')} value={bot.purpose} max={300} multiline disabled={locked} onSave={(purpose) => save({ purpose })} />
          <TextRow label={t('bots.dlg.engName')} hint={t('bots.dlg.engHint', { handle: bot.handle || '' })} value={bot.handle} max={30} lower check={handleProblem} onSave={(handle) => save({ handle })} />
        </div>
      </Section>
      <Section>
        <NavRow title={t('bots.st.runsWith')} value={bot.platform ? [platName, modelText(ais, bot.platform, { model: bot.model || '', effort: bot.effort || '' })].filter(Boolean).join(' · ') : t('bots.svcChat.pickPlat')} onClick={() => setPane('ai')} />
        <NavRow title={t('bots.st.permMode')} value={permissionLabel(bot.permission)} onClick={() => setPane('perm')} />
        {bot.thisMac === false ? <KvRow title={t('bots.st.runMac')} value={hostMac({ hostName: bot.host })} /> : null}
      </Section>
      <Section title={t('bots.st.canCall')} footer={bot.whoCanAsk && bot.whoCanAsk !== 'me' ? t('bots.svcChat.reachBody') : ''}>
        <div role="radiogroup" aria-label={t('bots.st.canCall')}>
          {WHO.map((w) => (
            <React.Fragment key={w.id}>
              <Choice name="svc-who" checked={whoNow === w.id} disabled={!!busy || (w.id !== 'me' && !(bot.rooms || []).length)} label={w.label}
                hint={w.id === 'room' ? (!(bot.rooms || []).length ? t('bots.st.nobody') : people?.reach == null ? '' : t('bots.st.roomMembers', { n: people.reach })) : w.id === 'list' && list.length && people ? list.map((id) => people.names.get(id)).filter(Boolean).join(', ') : w.sub}
                onChange={() => pickWho(w.id)} onSame={w.id === 'list' ? () => setPicking(!picking) : undefined} />
              {w.id === 'list' && whoNow === 'list' ? (
                people ? everyone.map(([id, n]) => <Choice key={id} multiple name="svc-who-list" checked={list.includes(id)} disabled={!!busy || (list.length === 1 && list.includes(id))} label={n} onChange={() => toggle(id)} />)
                  : <p className="bs-note"><Spinner small /> {t('common.loading')}</p>
              ) : null}
            </React.Fragment>
          ))}
        </div>
        {people?.failed ? <FailRow text={t('bots.svcChat.peopleFailed')} onRetry={again} /> : null}
      </Section>
      <Section>
        <Switch label={t('bots.st.mention')} hint={t('bots.st.mentionNote', { name: bot.name })} checked={bot.mention !== false} disabled={!!busy} onChange={(on) => work('mention', () => onTrigger({ kind: 'mention' }, on))} />
        <Switch label={t('bots.st.preview')} hint={t('bots.st.previewNote')} checked={bot.replyConfirm !== false} disabled={!!busy || locked} onChange={(on) => work('confirm', () => save({ replyConfirm: on }, !on))} />
      </Section>
      <Section>
        {autoRows(triggers).map((x) => <Switch key={x.id} label={x.title} hint={x.sub} checked={x.on} disabled={!!busy} onChange={(on) => work(x.id, () => onTrigger(x.which, on))} />)}
      </Section>
      <Section footer={usage.text}>
        <NavRow icon="Bookmark" title={t('mobile.svcBots.memoryTitle')} onClick={onMemory} />
      </Section>
      <BotAiSheet open={pane === 'ai'} onClose={() => setPane('')} room={room} bot={bot} save={save} locked={locked} />
      <BotPermSheet open={pane === 'perm'} onClose={() => setPane('')} bot={bot} save={save} locked={locked} />
      <ConfirmSheet open={!!widenWho} onClose={() => setWidenWho(null)} title={t('bots.st.widen.room', { n: widenWho?.n })} confirm={t('bots.setup.action.change')}
        onConfirm={async () => { setWidenWho(null); await work('who', () => save({ whoCanAsk: 'room' }, true)); }} />
    </Sheet>
  );
}

/** 봇 기억 보기(Mac 기억 탭의 성격과 규칙·기억, 폰은 읽기만). 실행 Mac 이 아니면 그 Mac 에 있다고만 */
export function MemorySheet({ open, onClose, remote, bot }) {
  const { t } = useT();
  const [got, setGot] = useState(null); // { soul, memory, lost } | { error }
  const again = useReread(); // 다시 시도: 읽기가 끝날 때까지 실패 줄을 그대로 두고 ↻ 가 돌아요
  useEffect(() => {
    if (!open || !bot) return undefined;
    let live = true;
    if (!again.again.current) setGot(null);
    remote.svcBots.memory(bot.id).then((v) => { if (live) setGot(v); }, (e) => { if (live) setGot({ error: e }); }).finally(again.done);
    return () => { live = false; };
  }, [open, bot?.id, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const elsewhere = got?.error?.code === 'not_host' || bot?.thisMac === false;
  const part = (title, sub, v, none) => (
    <Section title={title} footer={v?.cut ? t('mobile.svcBots.memCut') : ''}>
      <p className="svcb-mem-sub">{sub}</p>
      {v?.text?.trim() ? <div className="svcb-mem selectable">{v.text}</div> : <p className="svcb-mem-sub">{none}</p>}
    </Section>
  );
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.svcBots.memoryTitle')} full replace>
      {elsewhere ? <p className="sheet-note">{t('bots.mem.remoteNote', { mac: hostMac({ hostName: bot?.host }) })}</p>
        : got?.error ? <FailRow text={errorText(got.error)} onRetry={again.reread} />
          : !got ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : (
            <>
              {got.lost ? <p className="sheet-note" role="note">{t('bots.mem.lost')}</p> : null}
              {got.review ? <p className="sheet-note" role="note">{t('bots.mem.warn')}</p> : null}
              {part(t('bots.mem.soulTitle'), t('bots.mem.soulSub'), got.soul, t('bots.mem.soulNone'))}
              {part(t('bots.mem.memTitle'), t('bots.mem.memSub'), got.memory, t('bots.mem.memNone'))}
            </>
          )}
    </Sheet>
  );
}
