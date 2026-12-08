import React, { useCallback, useEffect, useRef, useState } from 'react';
import AiLoginButton from './AiLogin.jsx';
import { BusyButton, HelpTip, Icon, Menu, MenuItem, Toggle } from '../ui.jsx';
import { aiLabelOf, ROLE_PRESETS, aiCheckLabel, aiChoices } from '../lib/format.js';
import { pathParts } from '../lib/pathParts.js';
import { sentenceLines } from '../lib/lines.js';
import { ChipChoice } from '../dialogs/RoomDialogs.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { withJosa } from '../../core/botName.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { roleLabel } from '../lib/stages.js';
import { botFollowState } from '../lib/roomAi.js';

// 내 AI 선택 창: 내 AI 창 머리글의 AI 이름을 누르면 뜨는 창에서 이 방의 AI(Claude·Codex·안 씀), 내 역할, 참고 폴더·추가 폴더,
// 남의 질문에 내 AI 바로 쓰기, 올리기 전 확인을 바로 바꿉니다. 고르는 즉시 저장합니다(저장 단추 없음).
// 역할·AI 저장은 onMine({ role, ai })(lib/roomAi.js 의 saveMine 과 방 다시 읽기), 폴더·스위치는 메인 프로세스가 확인 창·위험 폴더 차단을 그대로 거칩니다.

const EXTRA_MAX = 5;
const helpOf = (name) => t(`ai.setup.help.${name}`);

// 보관된 방에서 AI·역할 칸을 막은 까닭(한 줄)
export const archivedNote = () => t('ai.setup.archived');

/**
 * 참고 폴더 고르기: 시스템 폴더 고르기 창 → 메인 프로세스의 확인 창(이 폴더의 내용이 답으로 방에 나갈 수 있어요)과 위험 폴더 차단을 거쳐 연결합니다.
 * 내 AI 선택 창과 내 AI 창의 "폴더 고르기" 줄이 함께 씁니다. busy: 고르는 중, error: 고르지 못한 까닭(취소는 조용히 넘어감).
 */
export function useFolderPick(roomId, onLocal) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // 방을 바꾸면 앞 방의 오류 글을 지웁니다.
  useEffect(() => { setError(''); }, [roomId]);
  const run = useCallback(async (job) => {
    setError('');
    setBusy(true);
    try {
      const next = await job();
      if (next) onLocal?.(next);
      return next || null;
    } catch (e) {
      // 확인 창에서 취소한 것은 오류로 보이지 않습니다.
      if (alive.current && e?.code !== 'cancelled' && !/연결하지 않았어요/.test(String(e?.message))) setError(e.message); // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
      return null;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [onLocal]);
  const pick = useCallback(() => run(async () => {
    const p = await window.room.pickFolder();
    return p ? window.room.setFolder(roomId, p, false) : null;
  }), [roomId, run]);
  return { busy, error, setError, run, pick };
}

const FolderPath = ({ path }) => (
  <span className="folder-path mono" title={path}><span className="folder-dir">{pathParts(path).dir}</span><span className="folder-base">{pathParts(path).base}</span></span>
);

// 구획 제목: 글자 + 도움말(? 말풍선)
export const Head = ({ label, help, children }) => (
  <div className="mode-head"><span className="menu-label">{label}</span>{children}{help && <HelpTip label={label} text={help} />}</div>
);

/**
 * AI 고르기 줄(Claude·Codex·연결한 ACP 에이전트): 지금 쓰는 것은 "지금", 아니면 쓸 수 있는지(설치·로그인 안내)를 보입니다. 채널의 내 AI 선택 창과 홈의 세션이 함께 씁니다.
 * busyReason: 지금 바꿀 수 없는 까닭(일하는 중·승인 대기·대기 중인 요청) · blocked: 아예 바꿀 수 없는 까닭(보관된 채널 등)
 * children: 두 줄 뒤에 붙일 줄(채널의 "안 씀")
 */
// following: 이 대화의 봇이 기본 플랫폼을 따르는 중이면 true(위의 "기본 따르기" 줄에 표시하고, 지금 플랫폼 줄은 '지금'만 보이며 다시 누르면 그 플랫폼에 고정)
export function AiRows({ ai, check, checking = false, saving = false, busyReason = '', blocked = '', following = false, onPick, onRecheck, onLoginError, children = null }) {
  const { t } = useT();
  // 이 Mac 에서 연결한 대화용 에이전트 모두(Claude·Codex·ACP, 설정 › 에이전트 연결과 같은 아이콘·상태). 지금 쓰는 것은 연결을 끊었어도 보입니다.
  const ids = aiChoices(check);
  if (ai && ai !== 'none' && !ids.includes(ai)) ids.push(ai);
  const rows = ids.map((k) => ({ k, s: aiCheckLabel(check && (check[k] || { available: false }), aiLabelOf(k)) }));
  return (
    <>
      {rows.map(({ k, s }) => (
        // 앞머리는 플랫폼 아이콘(설정 › 에이전트 연결과 같은 것). 상태는 오른쪽 작은 글자(hint)로 알려요.
        <MenuItem key={k} icon={<AgentIcon icon={agentIconOf(k)} label={aiLabelOf(k)} size={15} />} checked={!following && k === ai} hint={k === ai ? (s.tone === 'ok' ? t('ai.setup.now') : t('ai.setup.nowWith', { text: s.text })) : s.text}
          disabled={saving || !!blocked || (k !== ai && (!!busyReason || !s.ok || !!s.pending))} onClick={() => onPick(k)}>{aiLabelOf(k)}</MenuItem>
      ))}
      {children}
      {blocked && <div className="menu-label ai-switch-note">{blocked}</div>}
      {!blocked && busyReason && <div className="menu-label ai-switch-note">{sentenceLines(busyReason)}</div>}
      {/* 쓸 수 없는 까닭은 줄 오른쪽(연결할 수 없어요 등)에만 짧게 두고, 자세한 확인은 설정에서 합니다. 다시 확인은 제목 줄의 새로고침으로.
          로그인만 하면 되는 에이전트는(어느 플랫폼이든) 그 자리에서 로그인할 수 있게 단추를 둡니다. */}
      {!blocked && !busyReason && rows.some(({ s }) => s.login) && (
        <div className="ai-setup-row">
          {rows.filter(({ s }) => s.login).map(({ k }) => <AiLoginButton key={k} ai={k} label={t('ai.setup.signIn', { name: aiLabelOf(k) })} onChecked={onRecheck} onError={onLoginError} />)}
        </div>
      )}
    </>
  );
}

/**
 * @param {object} p
 * @param {Element} p.anchor 연 단추 @param {object} p.snap 방 내용 @param {object} p.local 이 Mac 의 방 상태(room:local)
 * @param {string} p.busyReason AI 를 바꿀 수 없는 까닭(없으면 '') @param {(mine: { role: string, ai: string }) => Promise<void>} p.onMine
 * @param {(local: object) => void} p.onLocal 폴더·스위치를 바꾼 뒤의 새 방 상태 @param {(text: string, roomId?: number|null, tone?: string) => void} p.onToast
 */
// prefs·features·onFollow: 봇 기본 플랫폼(설정 › 봇)을 따르는 "기본 따르기" 줄. 서버가 내 구성원 줄에 고정 여부(aiPinned)를 주고 features.botPlatform 이 켜진 때만 보여요(채널 정보의 봇 플랫폼 줄과 같은 규칙).
export default function AiSetupMenu({ anchor, snap, local, prefs = null, features = null, busyReason, onMine, onFollow, onLocal, onToast, onClose }) {
  const { t } = useT();
  const { room, me } = snap;
  const kind = roomKind(room);
  const whereOf = thisRoom(room, '의', t); const whereIn = thisRoom(room, '에서는', t); const whereOnly = thisRoom(room, '만', t); // hangul-ok: josa args of the core helper
  const ai = me.ai || 'none';
  const usesAi = ai !== 'none';
  // 기본 따르기(docs/features.md "봇"): 고정하지 않은 대화(aiPinned false)는 설정의 봇 기본 플랫폼을 따라요. 기본값이 없거나 봇 쉬기면 고를 수 없어요.
  // 고정 여부는 스냅숏의 me 가 아니라 내 구성원 줄에 있어요(lib/roomAi.js botFollowState).
  const follow = botFollowState({ me, members: snap.members, prefs, features });
  const showFollow = !!onFollow && follow.known;
  const { def, following } = follow;
  const defLabel = def === 'none' ? t('room.info.botRest') : aiLabelOf(def) || def || t('room.info.notSet');
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [role, setRole] = useState(me.role || '');
  const [roleError, setRoleError] = useState('');
  const savedRole = useRef(me.role || '');
  // 보관된 방은 읽기 전용이라 방 서버가 AI·역할 변경을 받지 않습니다. 그 칸을 막고 까닭을 한 줄로 알립니다.
  const archived = !!room.archived;
  const aiRef = useRef(ai); // 창이 닫히며 역할을 저장할 때도 지금의 AI 값을 씁니다
  aiRef.current = ai;
  const folders = useFolderPick(room.id, onLocal);
  // 확인 창(폴더 연결·확인 끄기)이나 시스템 폴더 고르기 창이 떠 있는 동안에는 바깥을 눌러도·Esc 를 눌러도 닫지 않습니다(확인 창의 단추가 이 창 바깥이라서).
  const pending = useRef(0);
  const hold = async (job) => {
    pending.current += 1;
    try { return await job(); } finally { setTimeout(() => { pending.current -= 1; }, 0); }
  };
  const close = useCallback(() => { if (!pending.current) onClose(); }, [onClose]);
  const runCheck = (refresh) => {
    setChecking(true);
    // 확인 결과를 다른 곳(AiPanel 등)에도 알립니다.
    window.room.checkAi(refresh).then((c) => { setCheck(c); window.dispatchEvent(new CustomEvent('ohabout-ai-check', { detail: c })); }).catch(() => setCheck({})).finally(() => setChecking(false));
  };
  useEffect(() => { runCheck(false); }, []);
  // 에이전트를 연결하거나 끊으면 다시 읽습니다. 창을 먼저 열고 연결이 나중에 바뀌어도 보이게.
  useEffect(() => window.room.onAiChanged?.(() => runCheck(false)), []);

  // AI 바꾸기와 역할 저장은 차례대로 보냅니다(응답 순서가 뒤바뀌어 옛 값으로 되돌아가지 않게).
  const chain = useRef(Promise.resolve());
  // patch 가 함수면 차례가 왔을 때 만들어요(앞 요청 뒤 다시 읽은 지금의 봇 플랫폼으로 보내, 기본 따르기 직후 역할 저장이 옛 플랫폼으로 다시 고정하지 않게).
  const sendMine = (patch) => (chain.current = chain.current.catch(() => {}).then(() => onMine(typeof patch === 'function' ? patch() : patch)));
  const pickAi = async (next) => {
    // 기본 따르기 중에 지금 플랫폼을 다시 누르면 그 플랫폼을 이 대화에 고정해요(기본값을 바꿔도 따라가지 않게).
    if ((next === ai && !(following && next !== 'none')) || saving || archived) return;
    setSaving(true);
    try {
      await sendMine({ role: savedRole.current, ai: next, ...(next === ai ? { pinned: true } : {}) });
      onToast(next === 'none' ? t('ai.setup.rests', { where: whereIn, kind }) : t('ai.setup.switched', { where: whereOf, kind, name: aiLabelOf(next), ko: withJosa(aiLabelOf(next), '으로로') })); // hangul-ok: josa arg of the core helper
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setSaving(false);
    }
  };
  const pickFollow = async () => {
    if (following || saving || archived || !showFollow || !follow.canFollow) return;
    setSaving(true);
    try {
      // 역할 저장과 같은 줄에 세워 보내요(순서가 뒤집혀 다시 고정되지 않게). 봇이 쉬던 대화는 고정 풀기만으로는 켜지지 않아
      // 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기인 대화를 그대로 둠).
      if (usesAi) await (chain.current = chain.current.catch(() => {}).then(() => onFollow()));
      else await sendMine({ role: savedRole.current, ai: def, pinned: false });
      onToast(t('ai.setup.followed', { where: whereOf, kind, name: defLabel }));
    } catch (e) {
      onToast(e.message, null, 'error');
    } finally {
      setSaving(false);
    }
  };
  // 역할: 칩을 누르면 바로, 직접 적으면 칸을 벗어나거나 Enter 를 누를 때 저장합니다.
  const saveRole = async (value, { closing = false } = {}) => {
    const next = String(value || '').trim();
    if (next === savedRole.current || archived) return;
    const before = savedRole.current;
    savedRole.current = next;
    if (!closing) setRoleError('');
    try {
      await sendMine(() => ({ role: next, ai: aiRef.current }));
    } catch (e) {
      savedRole.current = before;
      // 창을 닫으며 저장하다 실패하면 칸이 없어 알림으로 보입니다(저장된 줄 알고 넘어가지 않게).
      if (closing) onToast(t('ai.setup.roleFailed', { reason: e.message }), null, 'error');
      else setRoleError(e.message);
    }
  };
  // 창이 닫힐 때 적다 만 역할도 저장합니다(바깥을 눌러 닫으면 칸의 blur 가 오지 않을 수 있음).
  const roleRef = useRef(role);
  roleRef.current = role;
  useEffect(() => () => { saveRole(roleRef.current, { closing: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const folder = local?.folderState === 'missing' ? '' : local?.folder || '';
  const extras = Array.isArray(local?.extraFolders) ? local.extraFolders : [];
  const setExtras = (list) => hold(() => folders.run(() => window.room.setExtraFolders(room.id, list)));
  const addExtra = () => hold(() => folders.run(async () => {
    const p = await window.room.pickFolder();
    if (!p) return null;
    if (p === folder) throw new Error(t('ai.setup.sameFolder'));
    if (extras.includes(p)) return null;
    return window.room.setExtraFolders(room.id, [...extras, p]);
  }));

  // 남의 질문·판정에 내 AI 바로 쓰기: 스위치는 지금 적용되는 값. 기본값과 같게 돌리면 "기본값 따름"으로 되돌리고, 다르면 이 방만의 값으로 둡니다.
  const autoOn = !!local?.autoAnswerOn;
  const autoOwn = typeof local?.autoAnswer === 'boolean';
  const setAuto = async (value) => {
    try { onLocal?.(await window.room.setRoomAutoAnswer(room.id, value)); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const toggleAuto = (v) => setAuto(v === !!local?.autoAnswerDefault ? null : v);
  const setReview = (v) => hold(async () => {
    try { onLocal?.(await window.room.setRoomReview(room.id, v)); } catch (e) { onToast(e.message, null, 'error'); }
  });

  return (
    <Menu anchor={anchor} align="right" onClose={close} width={320} reflow={`${check ? 1 : 0}:${ai}:${following}:${extras.length}:${folder}:${folders.error}:${autoOwn}:${roleError}`}>
      <div className="ai-setup">
        <Head label={t('ai.setup.platformOf', { where: whereOf, kind })}>
          {/* AI 상태 새로고침: 확인 결과는 잠깐 다시 쓰므로(빨리 열리게), 설치·로그인·네트워크를 바꾼 뒤에는 여기서 새로 확인합니다. */}
          <button type="button" className="mode-refresh" onClick={() => runCheck(true)} disabled={checking} aria-busy={checking || undefined} aria-label={checking ? t('flow.startDialog.checkingNow') : t('flow.startDialog.refresh')} title={t('flow.startDialog.refresh')}>{checking ? <i className="spin sm" aria-hidden="true" /> : <Icon.Refresh size={14} />}</button>
        </Head>
        {showFollow && (
          <MenuItem icon={<AgentIcon icon={agentIconOf(def && def !== 'none' ? def : 'none')} label={defLabel} size={15} />} checked={following}
            hint={following ? t('ai.setup.nowWith', { text: defLabel }) : defLabel}
            disabled={saving || archived || !follow.canFollow || (!following && def !== ai && !!busyReason)} onClick={pickFollow}>{t('bots.core.followDefault')}</MenuItem>
        )}
        <AiRows ai={ai} check={check} checking={checking} saving={saving} busyReason={busyReason} blocked={archived ? archivedNote() : ''} following={following} onPick={pickAi} onRecheck={() => runCheck(true)} onLoginError={(m) => onToast(m, null, 'error')}>
          <MenuItem icon={<AgentIcon icon="none" label={t('ai.setup.none')} size={15} />} checked={!usesAi} hint={usesAi ? t('ai.setup.byMe') : t('ai.setup.now')} disabled={saving || archived || (usesAi && !!busyReason)} onClick={() => pickAi('none')}>{t('ai.setup.none')}</MenuItem>
        </AiRows>

        <hr />
        <Head label={t('ai.setup.myRole')} help={helpOf('role')} />
        <div className="ai-setup-block" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) saveRole(role); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.target.matches?.('input')) { e.preventDefault(); saveRole(role); } }}>
          <ChipChoice value={role} presets={ROLE_PRESETS} labelOf={(r) => roleLabel(r, t)} disabled={archived || saving} onChange={(v) => { setRole(v); if (ROLE_PRESETS.includes(v)) saveRole(v); }} />
          {roleError && <span className="hint warn" role="alert">{sentenceLines(roleError)}</span>}
        </div>

        {usesAi && !room.archived && (
          <>
            <hr />
            <Head label={t('flow.startDialog.folder')} help={helpOf('folder')} />
            <div className="ai-setup-block">
              <div className="folder-pick">
                <Icon.Folder size={16} />
                {folder ? <FolderPath path={folder} /> : <span className="folder-path unset">{t('flow.startDialog.folderUnset')}</span>}
                <button type="button" className="btn sm" disabled={folders.busy} onClick={() => hold(folders.pick)}>{folder ? t('flow.startDialog.change') : t('flow.startDialog.choose')}</button>
              </div>
              {local?.folderState === 'missing' && <span className="hint warn">{sentenceLines(t('flow.startDialog.folderMissing', { folder: local.folder }))}</span>}
              {!folder && local?.folderState !== 'missing' && <span className="hint">{t('flow.startDialog.folderNeeded')}</span>}
            </div>
            {folder && (
              <>
                <Head label={t('ai.setup.extra')} />
                <div className="ai-setup-block">
                  {extras.length > 0 && (
                    <ul className="folder-extra-list">
                      {extras.map((f) => (
                        <li key={f} className="folder-pick">
                          <Icon.Folder size={16} />
                          <FolderPath path={f} />
                          <button type="button" className="btn sm" disabled={folders.busy} aria-label={t('ai.setup.extraRemove', { name: pathParts(f).base })} onClick={() => setExtras(extras.filter((x) => x !== f))}>{t('ai.setup.remove')}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {extras.length < EXTRA_MAX
                    ? <button type="button" className="btn sm" disabled={folders.busy} onClick={addExtra}>{t('ai.setup.add')}</button>
                    : <span className="hint">{t('ai.setup.extraMax')}</span>}
                </div>
              </>
            )}
            {folders.error && <div className="ai-setup-block"><span className="hint warn" role="alert">{sentenceLines(folders.error)}</span></div>}

            <hr />
            <div className="ai-setup-switch">
              <span className="ai-setup-title">{t('ai.setup.auto')}</span>
              <Toggle checked={autoOn} onChange={toggleAuto} label={t('ai.setup.auto')} />
            </div>
            {autoOwn && (
              <div className="ai-setup-own">
                <span>{t(autoOn ? 'ai.setup.autoOwnOn' : 'ai.setup.autoOwnOff', { where: whereOnly, kind })}</span>
                <BusyButton type="button" className="btn text sm" onClick={() => setAuto(null)}>{t('ai.setup.followDefault')}</BusyButton>
              </div>
            )}
            <div className="ai-setup-switch">
              <span className="ai-setup-title">{t('ai.setup.review')}</span>
              <Toggle checked={!!local?.reviewBeforeShare} onChange={setReview} label={t('ai.setup.reviewLabel', { where: whereIn, kind })} />
            </div>
          </>
        )}
      </div>
    </Menu>
  );
}
