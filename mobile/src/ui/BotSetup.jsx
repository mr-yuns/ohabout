// 폰 방 머리글의 내 봇 칩과 내 봇 시트(Mac BotChip.jsx · AiSetup.jsx AiSetupMenu 와 같은 차례·같은 말·같은 요청, 2026-12-13 소유자).
// 채팅방에서 쓰는 내 봇은 이 시트 한곳에서 정해요. 채널 정보에는 봇 줄을 두지 않아요(작업 공간의 에이전트와 헷갈리지 않게).
//   1. 내 봇 부르기: 입력칸 앞에 "@내 봇"을 넣어요(봇이 쉬거나 보관한 곳이면 없음)
//   2. {where} 봇 플랫폼: 기본 따르기 · 켜진 Mac 이 알려 준 플랫폼(상태 글) · 사용 안 함. 새로고침은 시트를 아래로 당겨요(U-119)
//   3. 모델과 추론 강도: 이 방 봇 전용 칸(Mac 의 botOptions, remote.botOptions). 목록은 켜진 Mac 이 알려 줘요
//   4. 부르기: 다른 사람이 내 봇 부르기(기본값 따르기·켜기·끄기) · 봇끼리 서로 부르기(채널만)
//   끝으로 내 봇이 이곳에서 기억하는 것(봇 기억 화면으로)
// 보관한 곳은 읽기 전용이라 고르는 칸을 막고 까닭(ai.setup.archived)을 한 줄로 알려요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf, aiCheckLabel } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { withJosa, botMemoryName } from '@core/botName.mjs';
import { roomKind, thisRoom } from '@core/roomTerms.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { Choice, Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { ModelSheet, useMacAis } from './BotChat.jsx';
import './botSetup.css';

const effortName = (v, t) => (v ? EFFORT_LABEL[v] || v : t('ai.chat.default'));

/**
 * 머리글의 내 봇 칩: "내 봇 · Claude" 를 줄여 아이콘 + 플랫폼 이름(쉬면 "봇 쉬는 중") + ▾ 로 보여요(Mac 칩의 'short'). 아주 좁으면 아이콘과 ▾ 만(CSS).
 * 화면 읽기 프로그램에는 늘 "내 봇 · 이름" 전체를 읽어요. 보관한 곳은 흐리게 두고, 누르면 막힌 시트에서 까닭을 읽어요.
 */
export function BotHeadChip({ ai, archived = false, open = false, onOpen }) {
  const { t } = useT();
  const rest = !ai || ai === 'none';
  const name = rest ? t('chat.room.botChipRest') : aiLabelOf(ai) || ai;
  return (
    <button type="button" className={`bot-head-chip${archived ? ' locked' : ''}`} aria-haspopup="dialog" aria-expanded={open}
      aria-label={t('chat.room.botChip', { name })} onClick={() => { haptic('tap'); onOpen(); }}>
      <span className="chip">
        <PlatformIcon id={rest ? 'none' : ai} label={name} size={14} />
        <span className="bot-head-chip-text">{rest ? t('chat.room.botChipRestShort') : name}</span>
        <Icon.Down size={10} />
      </span>
    </button>
  );
}

// 시트의 한 줄(Mac 메뉴 줄 모양): 앞 아이콘 · 이름 · 오른쪽 작은 글(hint) · 고른 줄이면 체크
function Row({ icon, label, hint, checked, disabled, onClick, more = false, role, sub }) {
  return (
    <button type="button" className={`sheet-item bs-row${sub ? ' has-sub' : ''}`} role={role} aria-checked={role === 'radio' ? !!checked : undefined} disabled={disabled}
      onClick={() => { haptic(role === 'radio' ? 'select' : 'tap'); onClick(); }}>
      {icon ? <span className="bs-icon" aria-hidden="true">{icon}</span> : null}
      {sub ? <span className="sheet-item-text"><span>{label}</span><small>{sub}</small></span> : <span className="bs-label">{label}</span>}
      {hint ? <span className="bs-hint">{hint}</span> : null}
      {checked ? <Icon.Check size={16} className="bs-check" /> : null}
      {more ? <Icon.Right size={14} className="bs-more" /> : null}
    </button>
  );
}

const Head = ({ label, children }) => <div className="bs-head"><h3>{label}</h3>{children}</div>;

/**
 * 내 봇 시트. 열려 있을 때만 안 칸(BotSetupBody)이 그려져 켜진 Mac 에 묻습니다.
 * @param {object} p
 * @param {object} p.room 다리(room.api·room.remote) @param {number} p.roomId @param {object} p.info 방 줄(dm·archived·botChain)
 * @param {object} p.mine 내 구성원 줄(ai·aiPinned·botOthers·role) @param {string} p.botDefault 다른 사람이 내 봇 부르기 기본값('members'·'off')
 * @param {string} p.botPlatform 봇 기본 플랫폼(설정 › 봇) @param {(() => void)|null} p.onAskBot 입력칸에 "@내 봇" 넣기(글을 쓸 수 없으면 null)
 * @param {(() => void)|null} p.onMemory 이곳의 봇 기억 화면으로 @param {() => Promise<void>} p.onChanged 서버 값이 바뀐 뒤 방 머리를 다시 읽기
 */
export default function BotSetupSheet({ open, onClose, ...rest }) {
  const { t } = useT();
  const ai = rest.mine?.ai || 'none';
  const name = ai === 'none' ? t('chat.room.botChipRest') : aiLabelOf(ai) || ai;
  // 시트를 아래로 당기면 켜진 Mac 에 플랫폼 상태·모델을 다시 물어요(↻ 단추 대신, U-119). 실패하면 시트 맨 위에 한 줄 + [다시 시도].
  const reload = useRef(null);
  return (
    <Sheet open={open} onClose={onClose} title={t('chat.room.botChip', { name })} onPull={() => reload.current?.()}>
      <BotSetupBody {...rest} onClose={onClose} pullRef={reload} />
    </Sheet>
  );
}

// pullRef: 시트를 당길 때 부를 다시 읽기(실패하면 던짐)를 여기에 넣어 둬요.
export function BotSetupBody({ room, roomId, info, mine, botDefault = 'members', botPlatform = '', onAskBot = null, onMemory = null, onChanged, onClose, toast, ais: givenAis, pullRef = null }) {
  const { t } = useT();
  const place = roomKind(info);
  const kind = place;
  const whereOf = thisRoom(info, '의', t); const whereIn = thisRoom(info, '에서는', t); // hangul-ok: josa args of the core helper
  const ai = mine?.ai || 'none';
  const usesAi = ai !== 'none';
  const archived = !!info?.archived;
  // 기본 따르기(Mac lib/roomAi.js botFollowState 와 같은 규칙): 고정하지 않은 곳(aiPinned false)은 설정 › 봇의 기본 플랫폼을 따라요.
  const known = !!mine && 'aiPinned' in mine;
  const def = botPlatform || '';
  const following = known && mine.aiPinned === false && usesAi;
  const canFollow = known && !!def && def !== 'none';
  const defLabel = def === 'none' ? t('room.info.botRest') : aiLabelOf(def) || def || t('room.info.notSet');
  // 켜진 Mac 이 알려 준 플랫폼(상태·모델 목록). null 읽는 중 · 'off' 켜진 Mac 없음. 시트를 당기면(pullRef) Mac 에 다시 물어요.
  const macAis = useMacAis(room);
  const [fresh, setFresh] = useState(null);
  const [again, setAgain] = useState(0); // 당길 때 올라 이 곳 봇의 모델·추론 강도도 다시 읽어요
  const ais = givenAis !== undefined ? givenAis : fresh ?? macAis;
  const recheck = async () => {
    if (!room.remote) return;
    try {
      const v = await room.remote.info();
      setFresh(Array.isArray(v?.ais) ? v.ais : []);
      setAgain((n) => n + 1);
    } catch (e) { setFresh('off'); throw e; }
  };
  if (pullRef) pullRef.current = recheck;
  const [saving, setSaving] = useState('');
  // 플랫폼 바꾸기와 기본 따르기는 차례대로 보내요(응답 순서가 뒤바뀌어 옛 값으로 되돌아가지 않게, Mac 과 같음).
  const chain = useRef(Promise.resolve());
  const run = (key, fn, note) => {
    setSaving(key);
    const done = (chain.current = chain.current.catch(() => {}).then(fn));
    return done.then(async () => { haptic('ok'); if (note) toast?.(note); await onChanged?.(); }, (e) => { haptic('bad'); toast?.(errorText(e) || t('room.info.failedChange'), 'bad'); }).finally(() => setSaving(''));
  };
  const join = (next, pinned) => room.api('POST', `/api/rooms/${roomId}/join`, { role: String(mine?.role || ''), ai: next, pinned });
  const pickAi = (next) => {
    // 기본 따르기 중에 지금 플랫폼을 다시 누르면 그 플랫폼을 이곳에 고정해요(기본값을 바꿔도 따라가지 않게).
    if ((next === ai && !(following && next !== 'none')) || saving || archived) return;
    const label = aiLabelOf(next) || next;
    void run('ai', () => join(next, true), next === 'none' ? t('ai.setup.rests', { where: whereIn, kind }) : t('ai.setup.switched', { where: whereOf, kind, name: label, ko: withJosa(label, '으로로') })); // hangul-ok: josa arg of the core helper
  };
  const pickFollow = () => {
    if (following || saving || archived || !canFollow) return;
    // 봇이 쉬던 곳은 고정 풀기만으로는 켜지지 않아 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기를 그대로 둠).
    void run('ai', () => (usesAi ? room.api('POST', '/api/me/bot/unpin', { roomIds: [roomId] }) : join(def, false)), t('ai.setup.followed', { where: whereOf, kind, name: defLabel }));
  };

  // 플랫폼 줄: 켜진 Mac 이 알려 준 것(지금 쓰는 것은 끊겼어도 보임). Mac 이 꺼져 있으면 고를 수 있는 플랫폼을 모두 두고 상태 글은 비워요(서버가 받음).
  const list = Array.isArray(ais) ? ais : [];
  const ids = Array.isArray(ais) ? list.map((a) => a.id) : ais === 'off' ? [...CHAT_PLATFORM_IDS] : [];
  if (usesAi && !ids.includes(ai)) ids.push(ai);
  const rows = ids.map((k) => {
    const s = Array.isArray(ais) ? aiCheckLabel(list.find((a) => a.id === k) || { connected: false }, aiLabelOf(k)) : { text: '', ok: true, tone: 'ok' };
    return { k, s };
  });
  const needLogin = rows.filter(({ s }) => s.login).map(({ k }) => aiLabelOf(k) || k);

  // 모델·추론 강도: 이 방 봇 전용 칸(Mac 의 botOptions). 켜진 Mac 이 있을 때만 읽고 바꿔요. 옛 Mac 은 요청을 몰라요(oldMac).
  const [opts, setOpts] = useState(null);
  const [modelOpen, setModelOpen] = useState(false);
  const optsFor = useRef('');
  useEffect(() => {
    // 다른 곳·플랫폼이면 비우고 다시 읽고, 당겨서 다시 읽을 때(again)는 보이던 값을 둔 채 바꿔 끼워요
    const key = JSON.stringify([roomId, ai, usesAi, archived, Array.isArray(ais)]);
    if (optsFor.current !== key) { optsFor.current = key; setOpts(null); }
    if (!usesAi || archived || !Array.isArray(ais) || !room.remote?.botOptions) return undefined;
    let live = true;
    room.remote.botOptions(roomId, ai).then((v) => { if (live) setOpts({ model: v?.model || '', effort: v?.effort || '' }); },
      (e) => { if (live) setOpts({ error: e?.code === 'bad_op' ? 'old' : errorText(e) }); });
    return () => { live = false; };
  }, [room, roomId, ai, usesAi, archived, Array.isArray(ais), again]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveOpts = async (patch, note) => {
    try {
      const v = await room.remote.botOptions(roomId, ai, patch);
      setOpts({ model: v?.model || '', effort: v?.effort || '' });
      haptic('ok');
      if (note) toast?.(note);
      return true;
    } catch (e) {
      haptic('bad');
      toast?.(e?.code === 'bad_op' ? t('mobile.botSetup.oldMac') : errorText(e), 'bad');
      return false;
    }
  };
  const models = list.find((a) => a.id === ai)?.choices || [];
  const ready = !!opts && !opts.error;
  const shown = ready ? (opts.model ? models.find((m) => m.id === opts.model) : models[0]) : null;
  const efforts = Array.isArray(shown?.efforts) ? shown.efforts : [];
  const modelValue = !Array.isArray(ais) ? '' : !opts ? t('ai.chat.modelCheckingShort') : opts.error ? '' : opts.model ? models.find((m) => m.id === opts.model)?.name || opts.model : t('ai.chat.defaultModel');

  // 부르기: 다른 사람이 내 봇 부르기(내 구성원 줄의 botOthers, 옛 서버면 줄 없음) · 봇끼리 서로 부르기(채널만, 방 줄의 botChain)
  const showOthers = !!mine && 'botOthers' in mine;
  const showChain = !!info && !info.dm && 'botChain' in info;
  const others = mine?.botOthers === 'members' || mine?.botOthers === 'off' ? mine.botOthers : '';
  const fallback = botDefault === 'off' ? t('room.info.off') : t('room.info.on');
  const othersNow = others === 'members' ? t('room.info.on') : others === 'off' ? t('room.info.off') : t('room.info.followDefault', { fallback });
  const [othersOpen, setOthersOpen] = useState(false);
  const setOthers = (next) => {
    setOthersOpen(false);
    if (next !== others) void run('others', () => room.api('PUT', `/api/rooms/${roomId}/me/bot-others`, { value: next || null }));
  };
  const chainOn = info?.botChain !== false;

  return (
    <div className="bot-setup" aria-busy={!!saving || undefined}>
      {usesAi && onAskBot && !archived ? (
        <>
          <Row icon={<Icon.At size={18} />} label={t('ai.setup.askBot')} hint={t('ai.setup.askBotHint')} onClick={() => { onClose(); onAskBot(); }} />
          <hr className="bs-sep" />
        </>
      ) : null}
      <Head label={t('ai.setup.platformOf', { where: whereOf, kind })} />
      <div role="radiogroup" aria-label={t('ai.setup.platformOf', { where: whereOf, kind })}>
        {known ? (
          <Row role="radio" icon={<PlatformIcon id={def && def !== 'none' ? def : 'none'} label={defLabel} size={18} />} label={t('bots.core.followDefault')} checked={following}
            hint={following ? t('ai.setup.nowWith', { text: defLabel }) : defLabel} disabled={!!saving || archived || !canFollow} onClick={pickFollow} />
        ) : null}
        {rows.map(({ k, s }) => (
          <Row key={k} role="radio" icon={<PlatformIcon id={k} label={aiLabelOf(k) || k} size={18} />} label={aiLabelOf(k) || k} checked={!following && k === ai}
            hint={k === ai ? (s.tone === 'ok' || !s.text ? t('ai.setup.now') : t('ai.setup.nowWith', { text: s.text })) : s.text}
            disabled={!!saving || archived || (k !== ai && (!s.ok || !!s.pending))} onClick={() => pickAi(k)} />
        ))}
        <Row role="radio" icon={<PlatformIcon id="none" label={t('ai.setup.none')} size={18} />} label={t('ai.setup.none')} checked={!usesAi}
          hint={usesAi ? t('ai.setup.byMe') : t('ai.setup.now')} disabled={!!saving || archived} onClick={() => pickAi('none')} />
      </div>
      {archived ? <p className="bs-note" role="note">{t('ai.setup.archived')}</p> : null}
      {!archived && ais === null ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : null}
      {!archived && ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p> : null}
      {!archived && needLogin.length ? <p className="bs-note">{t('mobile.botSetup.signInOnMac', { names: needLogin.join(', ') })}</p> : null}

      {usesAi && !archived ? (
        <>
          <hr className="bs-sep" />
          <Head label={t('ai.setup.model')} />
          <Row icon={<Icon.Layers size={18} />} label={t('ai.chat.model')} hint={modelValue} more={ready} disabled={!ready} onClick={() => setModelOpen(true)} />
          {ready && efforts.length ? <Row icon={<Icon.Bulb size={18} />} label={t('bots.setup.row.effort')} hint={effortName(opts.effort, t)} more onClick={() => setModelOpen(true)} /> : null}
          {ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p> : null}
          {opts?.error ? <p className="bs-note">{opts.error === 'old' ? t('mobile.botSetup.oldMac') : opts.error}</p> : null}
          {ready ? <ModelSheet open={modelOpen} bot={{ platform: ai, settings: { platform: ai, model: opts.model, effort: opts.effort } }} ais={ais} save={saveOpts} onClose={() => setModelOpen(false)} /> : null}
        </>
      ) : null}

      {showOthers || showChain ? (
        <>
          <hr className="bs-sep" />
          <Head label={t('ai.setup.calling')} />
          {showOthers ? <Row icon={<Icon.PersonAdd size={18} />} label={t('settings.bot.cOthers')} hint={othersNow} more disabled={archived || saving === 'others'} onClick={() => setOthersOpen(true)} /> : null}
          {showChain ? (
            <label className={`switch-row sheet-item bs-row bs-toggle${archived || saving === 'chain' ? ' disabled' : ''}`}>
              <span className="bs-icon" aria-hidden="true"><Icon.Swap size={18} /></span>
              <span className="sheet-item-text"><span>{t('settings.bot.chain')}</span><small>{t('mobile.me.chainHelp')}</small></span>
              <input type="checkbox" role="switch" className="switch" checked={chainOn} disabled={archived || saving === 'chain'}
                onChange={(e) => { haptic('select'); const v = e.target.checked; void run('chain', () => room.api('PATCH', `/api/rooms/${roomId}`, { botChain: v })); }} />
            </label>
          ) : null}
          <Sheet open={othersOpen} onClose={() => setOthersOpen(false)} title={t('settings.bot.cOthers')}>
            <p className="sheet-note confirm-note">{t('mobile.me.othersHelp')}</p>
            <div className="bs-choices">
              <Choice name="bot-others" checked={others === ''} label={t('room.info.followDefault', { fallback })} onChange={() => setOthers('')} />
              <Choice name="bot-others" checked={others === 'members'} label={t('room.info.turnOn')} onChange={() => setOthers('members')} />
              <Choice name="bot-others" checked={others === 'off'} label={t('room.info.turnOff')} onChange={() => setOthers('off')} />
            </div>
          </Sheet>
        </>
      ) : null}

      {onMemory && mine ? (
        <>
          <hr className="bs-sep" />
          <Row icon={<Icon.Bookmark size={18} />} label={botMemoryName(place, t)} sub={t('mobile.details.memorySub', { where: thisRoom(place, '에서', t) })} more // hangul-ok: josa arg of the core helper
            onClick={() => { onClose(); onMemory(); }} />
        </>
      ) : null}
    </div>
  );
}
