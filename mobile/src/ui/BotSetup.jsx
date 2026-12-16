// 폰 채널 입력칸의 내 봇 칩과 내 봇 시트(Mac BotChip.jsx · AiOptionsPanel.jsx 의 두 칸과 같은 차례·같은 말·같은 요청, 2026-12-15 소유자).
// 채팅방에서 쓰는 내 봇은 이 시트 한곳에서 정해요. 채널 정보에는 봇 줄을 두지 않아요(작업 공간의 에이전트와 헷갈리지 않게).
//   칩: 입력칸 아래 줄 오른쪽, 보내기 바로 앞. "내 봇 · 플랫폼"(굵게) + 모델 · 추론 강도(흐리게), 봇을 쓰지 않으면 "봇 사용 안 함".
//   시트: 1. {where} 봇 플랫폼: 기본 따르기 · 켜진 Mac 이 알려 준 플랫폼(상태 글) · 구분선 · 사용 안 함("내가 직접 답해요"). 새로고침은 시트를 아래로 당겨요(U-119)
//         2. 그 봇의 모델 목록과 추론 강도 막대: 이 방 봇 전용 칸(Mac 의 botOptions, remote.botOptions). 사용 안 함이면 "봇이 답하지 않아요" 한 줄
//         끝으로 내 봇이 이곳에서 기억하는 것(봇 기억 화면으로)
// 부르기(다른 사람이 내 봇 부르기·봇끼리 서로 부르기)는 늘 켜져 있어 고르는 줄이 없어요(2026-12-15).
// 보관한 곳은 읽기 전용이라 고르는 칸을 막고 까닭(ai.setup.archived)을 한 줄로 알려요.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf, aiCheckLabel } from '@app/lib/format.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { withJosa, botMemoryName } from '@core/botName.mjs';
import { roomKind, thisRoom } from '@core/roomTerms.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelText, useMacAis } from './AiChip.jsx';
import './botSetup.css';

/**
 * 이 방 봇의 모델·추론 강도(Mac 의 botOptions). enabled 일 때만 켜진 Mac 에 묻고, 옛 Mac 은 요청을 몰라요(error 'old').
 * → { opts: null(읽는 중·안 읽음) | { model, effort } | { error }, save(patch, note), reload() }
 */
export function useBotOptions(room, roomId, ai, enabled, toast) {
  const { t } = useT();
  const [opts, setOpts] = useState(null);
  const [again, setAgain] = useState(0);
  const optsFor = useRef('');
  useEffect(() => {
    // 다른 곳·플랫폼이면 비우고 다시 읽고, 당겨서 다시 읽을 때(again)는 보이던 값을 둔 채 바꿔 끼워요
    const key = JSON.stringify([roomId, ai, !!enabled]);
    if (optsFor.current !== key) { optsFor.current = key; setOpts(null); }
    if (!enabled || !room.remote?.botOptions) return undefined;
    let live = true;
    room.remote.botOptions(roomId, ai).then((v) => { if (live) setOpts({ model: v?.model || '', effort: v?.effort || '' }); },
      (e) => { if (live) setOpts({ error: e?.code === 'bad_op' ? 'old' : errorText(e) }); });
    return () => { live = false; };
  }, [room, roomId, ai, enabled, again]);
  const save = async (patch, note) => {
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
  return { opts, save, reload: () => setAgain((n) => n + 1) };
}

/**
 * 입력칸 아래 줄의 내 봇 칩. 보관한 곳도 누를 수 있어요(막힌 시트에서 까닭을 읽어요).
 * @param {{ ai: string, ais: Array|'off'|null, opts: object|null, open: boolean, onOpen: () => void }} p
 */
export function BotChip({ ai, ais = null, opts = null, open = false, onOpen }) {
  const { t } = useT();
  const usesAi = !!ai && ai !== 'none';
  const name = usesAi ? t('chat.room.botChip', { name: aiLabelOf(ai) || ai }) : t('ai.setup.offChip');
  return <AiChip icon={usesAi ? ai : 'none'} name={name} detail={usesAi && opts && !opts.error ? modelText(ais, ai, opts) : ''} open={open} onOpen={onOpen} />;
}

/**
 * 내 봇 시트. 열려 있을 때만 안 칸(BotSetupBody)이 그려져 켜진 Mac 에 묻습니다.
 * @param {object} p
 * @param {object} p.room 다리(room.api·room.remote) @param {number} p.roomId @param {object} p.info 방 줄(dm·archived)
 * @param {object} p.mine 내 구성원 줄(ai·aiPinned·role) @param {string} p.botPlatform 봇 기본 플랫폼(설정 › 봇)
 * @param {object} [p.options] 칩과 함께 쓰는 봇 모델·추론 강도(useBotOptions). 없으면 시트가 직접 읽어요
 * @param {(() => void)|null} p.onMemory 이곳의 봇 기억 화면으로 @param {() => Promise<void>} p.onChanged 서버 값이 바뀐 뒤 방 머리를 다시 읽기
 */
export default function BotSetupSheet({ open, onClose, ...rest }) {
  const { t } = useT();
  const ai = rest.mine?.ai || 'none';
  const title = ai === 'none' ? t('ai.setup.offChip') : t('chat.room.botChip', { name: aiLabelOf(ai) || ai });
  // 시트를 아래로 당기면 켜진 Mac 에 플랫폼 상태·모델을 다시 물어요(↻ 단추 대신, U-119). 실패하면 앱 맨 위 안내 띠 + ↻.
  const reload = useRef(null);
  return (
    // 제목의 플랫폼 이름 앞에도 아이콘(D12: 플랫폼은 어디서나 아이콘과 함께, 입력칸 칩과 같은 모양)
    <Sheet open={open} onClose={onClose} title={title} titleLead={<PlatformIcon id={ai} label={title} size={20} />} onPull={() => reload.current?.()}>
      <BotSetupBody {...rest} onClose={onClose} pullRef={reload} />
    </Sheet>
  );
}

// pullRef: 시트를 당길 때 부를 다시 읽기(실패하면 던짐)를 여기에 넣어 둬요.
export function BotSetupBody({ room, roomId, info, mine, botPlatform = '', options = null, onMemory = null, onChanged, onClose, toast, ais: givenAis, pullRef = null }) {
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
  const ais = givenAis !== undefined ? givenAis : fresh ?? macAis;
  // 모델·추론 강도: 칩과 함께 쓰는 값(options)이 있으면 그것을, 없으면 여기서 읽어요.
  const own = useBotOptions(room, roomId, ai, !options && usesAi && !archived && Array.isArray(ais), toast);
  const botOpts = options || own;
  const recheck = async () => {
    if (!room.remote) return;
    try {
      const v = await room.remote.info();
      setFresh(Array.isArray(v?.ais) ? v.ais : []);
      botOpts.reload();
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
  const { opts } = botOpts;
  const ready = !!opts && !opts.error;

  return (
    <div className="bot-setup" aria-busy={!!saving || undefined}>
      <PaneHead label={t('ai.setup.platformOf', { where: whereOf, kind })} />
      <div role="radiogroup" aria-label={t('ai.setup.platformOf', { where: whereOf, kind })}>
        {/* 기본 따르기 중이면 '지금'은 이 줄에만(아래 플랫폼 줄에는 상태 글만, '지금'이 두 번 보이지 않게). 고른 줄은 누를 일이 없어도 흐리게 그리지 않아요 */}
        {known ? (
          <PickRow role="radio" icon={<PlatformIcon id={def && def !== 'none' ? def : 'none'} label={defLabel} size={18} />} label={t('bots.core.followDefault')} checked={following}
            hint={following ? t('ai.setup.nowWith', { text: defLabel }) : defLabel} disabled={!!saving || archived || (!following && !canFollow)} onClick={pickFollow} />
        ) : null}
        {rows.map(({ k, s }) => (
          <PickRow key={k} role="radio" icon={<PlatformIcon id={k} label={aiLabelOf(k) || k} size={18} />} label={aiLabelOf(k) || k} checked={!following && k === ai}
            hint={k === ai && !following ? (s.tone === 'ok' || !s.text ? t('ai.setup.now') : t('ai.setup.nowWith', { text: s.text })) : s.text}
            disabled={!!saving || archived || (k !== ai && (!s.ok || !!s.pending))} onClick={() => pickAi(k)} />
        ))}
        <hr className="bs-sep" />
        <PickRow role="radio" icon={<PlatformIcon id="none" label={t('ai.setup.none')} size={18} />} label={t('ai.setup.none')} checked={!usesAi}
          hint={t('ai.setup.byMe')} disabled={!!saving || archived} onClick={() => pickAi('none')} />
      </div>
      {archived ? <p className="bs-note" role="note">{t('ai.setup.archived')}</p> : null}
      {!archived && ais === null ? <p className="bs-note"><Spinner small /> {t('common.loading')}</p> : null}
      {!archived && ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p> : null}
      {!archived && needLogin.length ? <p className="bs-note">{t('mobile.botSetup.signInOnMac', { names: needLogin.join(', ') })}</p> : null}

      {/* 모델 칸 앞 선은 그 아래 그릴 것(끈 안내·모델 칸)이 있을 때만: 플랫폼 목록을 읽는 중이면 아래 기억 줄 앞 선과 두 줄이 겹쳤어요 */}
      {!archived && (!usesAi || Array.isArray(ais)) ? <hr className="bs-sep" /> : null}
      {!archived && !usesAi ? <p className="bs-note" role="note">{t('ai.setup.offNote', { where: whereIn, kind })}</p> : null}
      {usesAi && !archived && Array.isArray(ais) ? (
        opts?.error ? <p className="bs-note">{opts.error === 'old' ? t('mobile.botSetup.oldMac') : opts.error}</p>
          : ready ? <ModelPane ai={ai} ais={ais} opts={opts} save={botOpts.save} name="bot-model" />
            : <p className="bs-note"><Spinner small /> {t('ai.chat.modelCheckingShort')}</p>
      ) : null}

      {onMemory && mine ? (
        <>
          <hr className="bs-sep" />
          <PickRow icon={<Icon.Bookmark size={18} />} label={botMemoryName(place, t)} sub={t('mobile.details.memorySub', { where: thisRoom(place, '에서', t) })} more // hangul-ok: josa arg of the core helper
            onClick={() => { onClose(); onMemory(); }} />
        </>
      ) : null}
    </div>
  );
}
