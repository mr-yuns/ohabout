import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AutoTextarea, Confirm, ErrorLine, FailRow, Icon, LoadFail, LoadingText, Menu, MenuItem, PickBox, Select, Toggle, radioFocusKeys, radioTabs } from '../ui.jsx';
import { SvcAvatar, SvcRoomChip, putSvcPhoto, useBusy } from './ServiceBotParts.jsx';
import { cropPhoto, keepPeople, loadPhoto } from '../lib/profiles.js';
import { NAME_MAX, WHO, handleProblem, shortPath } from '../lib/serviceBots.js';
import { logLine } from '../lib/svcLog.js';
import { PermissionChip, PlatformModelChip, useSaveBotSettings } from './ServiceBotChips.jsx';
import { MoveHere } from './ServiceBots.jsx';
import { saveBotPatch, saveFailText } from '../lib/svcSave.js';
import { hostMac } from '../lib/svcText.js';
import { useReread } from '../lib/useReread.js';
import { useT } from '../lib/i18n.jsx';
import { agoText } from '../lib/format.js';
import { useLeaveSave, worthTelling } from '../lib/leaveSave.js';

// 봇 설정의 "봇 정보": 봇이 어떻게 일하는지(사진·이름·하는 일·일할 AI·승인 방식·Mac·폴더·저장소)와 부를 수 있는 사람. 자동 실행·기억·기록은 다른 묶음이에요.
// [저장] 단추 없이 글 칸은 떠날 때, 고르는 것은 고른 순간 저장하고 이름표 옆에 "저장했어요"를 잠깐 보여요.
// 일할 AI·승인 방식은 대화 입력칸의 칩과 같은 부품이라 어느 쪽에서 바꿔도 같아요(ServiceBotChips.jsx).
// 이름·영어 이름·부를 수 있는 사람은 서버 평문, 하는 일·폴더·저장소는 주인 열쇠로 잠근 설정(svcBotSaveSettings, 판이 다르면 stale).

const placesOf = (bot) => (bot.places || []).slice(0, 10).map((p) => p.roomId);
// members: null 은 못 읽은 채널이에요(0명이라고 말하지 않게)
const readPeople = (bot) => Promise.all(placesOf(bot).map((roomId) => window.room.api('GET', `/api/rooms/${roomId}?limit=1`).then(keepPeople).then((r) => ({ roomId, members: (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot) }), () => ({ roomId, members: null }))));
const namesOf = (people) => new Map((people || []).flatMap((p) => (p.members || []).map((m) => [m.userId, m.name])));
/** 봇이 있는 채널의 사람 수(두 채널에 함께 있는 사람은 한 번만). 다 읽지 못했거나 채널이 없으면 null: 모르는 수는 말하지 않아요 */
const reachOf = (bot, people) => (people?.length && people.length === bot.places.length && people.every((p) => p.members) ? namesOf(people).size : null);

function Row({ title, sub, saved = false, error = '', onMine = null, children }) {
  const { t } = useT();
  return (
    <div className="svc-set-row">
      <div className="svc-set-k"><b>{title}</b>{saved ? <small className="svc-saved" role="status"><Icon.Check size={12} /><span className="sr-only">{t('bots.st.saved')}</span></small> : sub && <small>{sub}</small>}</div>
      <div className="svc-set-v">{children}{error && <p className="svc-new-err" role="alert">{error}{onMine && <> <button type="button" className="link-btn" onClick={onMine}>{t('bots.st.useMine')}</button></>}</p>}</div>
    </div>
  );
}

function Who({ on, label, sub, onClick, disabled, tabIndex }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} tabIndex={tabIndex} className="svc-callers-row" onClick={onClick}>
      <span className="svc-radio" aria-hidden="true" /><span><b>{label}</b>{sub && <small>{sub}</small>}</span>
    </button>
  );
}

const HOLD_MS = 300; // 적는 "하는 일"을 글자마다 보내지 않고 모으는 시간

/** 봇 하나의 글 칸에 적는 것. 화면을 떠나도 저장이 끝날 때까지 남아, 그 전에 돌아오면 보낸 글이 보이고 다음 저장이 그 뒤를 이어요. */
function typingOf(all, bot) {
  if (!all.has(bot.id)) all.set(bot.id, { live: 0, line: Promise.resolve(), bot, name: {}, handle: {}, purpose: {} });
  return all.get(bot.id);
}
const savedText = (bot, field) => (field === 'name' || field === 'handle' ? bot[field] : bot.settings?.[field]) || '';

/**
 * 글 칸 하나. rec: { mine: 적었지만 아직 저장되지 않은 글, known: 적기 시작할 때의 값과 그 뒤 내가 보낸 값, sent: 마지막으로 보낸 값, busy: 가는 저장 수 }
 * 저장된 값(now)이 바뀌면(내 저장이 끝남·다른 기기에서 고침) 적지 않은 칸만 따라가고, 적던 글은 덮지 않아요.
 */
function useTyped(rec, now) {
  const [value, setValue] = useState(rec.mine ?? now);
  useEffect(() => {
    if (rec.mine === undefined) setValue(now);
    else if (rec.mine.trim() === now) rec.mine = undefined;
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  const type = (next, saved) => {
    if (rec.mine === undefined) rec.known = [saved];
    rec.mine = next.trim() === saved && !rec.busy ? undefined : next;
    setValue(next);
  };
  return [value, type, setValue];
}

export default function ServiceBotSettings({ bot, svc, roomTitle, onToast, onOpenRoom = null, view = null }) {
  const { t } = useT();
  const s = bot.settings || {};
  const [typing] = useState(() => svc.typing || new Map());
  const [box] = useState(() => typingOf(typing, bot));
  box.bot = bot; // 앞 저장의 답까지 든 지금 봇
  const [name, typeName, showName] = useTyped(box.name, bot.name);
  const [handle, typeHandle, showHandle] = useTyped(box.handle, bot.handle);
  const [purpose, typeJob, showPurpose] = useTyped(box.purpose, s.purpose || '');
  const texts = { name: [typeName, showName], handle: [typeHandle, showHandle], purpose: [typeJob, showPurpose] };
  const [saved, setSaved] = useState(''); // 방금 저장한 줄
  const [bad, setBad] = useState({}); // 칸마다 저장하지 못한 까닭: { [field]: { text, mine: 되살릴 내 글 } }
  const [more, setMore] = useState(false);
  const [toHandle, setToHandle] = useState(0); // 접어 둔 영어 이름을 펴고 그 칸으로 감
  const [photoMenu, setPhotoMenu] = useState(null);
  const [choosingPeople, setChoosingPeople] = useState(false);
  const [moving, setMoving] = useState(false);
  const [placed, setPlaced] = useState(null); // 봇을 둔 곳의 사람(선택한 사람 고르기·닿는 범위): { at 읽은 곳, people }
  const placedAt = `${bot.id}:${placesOf(bot).join(',')}`;
  const people = placed?.at === placedAt ? placed.people : null; // 봇을 채널에 넣거나 뺀 뒤에는 다시 읽을 때까지 모름(S2B-24)
  const [maxRuns, setMaxRuns] = useState(null);
  const [widen, setWiden] = useState(null); // 부를 수 있는 사람을 넓히기 전 확인: { kind: 'who', value, n 사람 수(모르면 null) }
  const [busy, run] = useBusy();
  const file = useRef(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const tell = (field, why) => setBad((b) => ({ ...b, [field]: why }));
  // 저장한 칸의 까닭은 지워요. 되살릴 글이나 아직 저장되지 않은 글이 있는 다른 칸은 그대로
  const settle = (field) => setBad((b) => Object.fromEntries(Object.entries(b).filter(([f, why]) => f !== field && why && (why.mine !== undefined || box[f]?.mine !== undefined))));
  const mark = (field) => { if (gone.current) return; settle(field); setSaved(field); clearTimeout(timer.current); timer.current = setTimeout(() => setSaved(''), 1500); };
  // 봇 메뉴의 [이름 바꾸기]는 이 칸으로 와서 이름 입력에 초점을 둬요(view.field, U-052). [플랫폼 정하기]는 대화 탭의 칩으로 가요(U-053).
  const nameInput = useRef(null);
  useEffect(() => {
    const el = view?.field === 'name' ? nameInput.current : null;
    if (!el) return undefined;
    const timer = setTimeout(() => { el.focus({ preventScroll: false }); if (view.field === 'name') el.select?.(); }, 60);
    return () => clearTimeout(timer);
  }, [view?.field, view?.jump]); // eslint-disable-line react-hooks/exhaustive-deps
  const handleInput = useRef(null);
  useEffect(() => { if (toHandle) handleInput.current?.focus(); }, [toHandle]);
  const again = useReread();
  useEffect(() => {
    let live = true;
    const places = readPeople(bot).then((list) => { if (live) setPlaced({ at: placedAt, people: list }); });
    const most = window.room.svcBotsMaxRuns().then((n) => live && setMaxRuns(n), () => live && setMaxRuns((n) => n ?? false));
    void Promise.all([places, most]).then(() => { if (live) again.done(); });
    return () => { live = false; };
  }, [placedAt, bot.updatedAt, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveChip = useSaveBotSettings(bot, svc, onToast);
  // 글 칸은 떠날 때, 고르는 것은 고른 순간 저장해요. 비우거나 틀린 값은 저장하지 않고 그 칸 아래에서 말해요.
  // 앞의 저장이 끝난 뒤 다음 것을 보내요(이름을 고치고 바로 다른 칸을 고쳐도 하나가 사라지거나 판이 어긋나지 않게).
  const inOrder = (fn) => { const job = box.line.then(fn); box.line = job.catch(() => {}); return job; };
  // 저장 답을 바로 최신으로 써요: 다시 읽기가 늦거나 실패해도(또는 화면이 이미 사라져도) 다음 저장이 내 앞선 저장을 다른 기기의 것으로 보지 않게
  const learn = (saved) => { box.bot = { ...box.bot, ...saved }; svc.setBot(box.bot); };
  const putSettings = async (patch) => { const out = await saveBotPatch(box.bot, patch); if (out?.settings) learn({ settings: out.settings, rev: out.rev }); };
  // 적는 "하는 일"을 메인이 받아 두게 보내요: 적고 한참 뒤에 창을 닫거나 알림으로 떠나며 저장해도, 사람이 적은 그 글이면 받아 줘요(electron/serviceBots/typedPurpose.mjs)
  const holding = useRef({ timer: 0, text: null });
  const holdNow = () => {
    const { timer, text } = holding.current;
    clearTimeout(timer);
    holding.current = { timer: 0, text: null };
    if (text !== null) void Promise.resolve(window.room.svcBotHoldPurpose?.(bot.id, text)).catch(() => {});
  };
  const typeText = (field, value) => texts[field][0](value, savedText(box.bot, field));
  const typePurpose = (value) => { typeText('purpose', value); clearTimeout(holding.current.timer); holding.current = { timer: setTimeout(holdNow, HOLD_MS), text: value.trim() }; };
  // 같은 칸을 다른 기기에서 먼저 바꿨으면 그 값을 보여 주고, 내가 쓴 글은 한 번 눌러 되살려요
  const showTheirs = (field, value, text) => {
    const rec = box[field];
    if (gone.current) return onToast(text, null, 'error');
    if (!rec) return tell(field, { text });
    const moved = rec.mine !== undefined && rec.mine.trim() !== value; // 보내는 사이 더 적음: 그 글은 칸에 두고, 다음 저장 때 다시 견줘요
    if (!moved) { rec.mine = undefined; texts[field][1](savedText(box.bot, field)); }
    tell(field, { text, ...(moved ? {} : { mine: value }) });
  };
  /** → 저장했거나 저장할 것이 없으면 true */
  const saveField = (field, value) => {
    const rec = box[field]; // 폴더·저장소는 글 칸이 아니라 없어요
    if (rec) { rec.sent = value; rec.busy = (rec.busy || 0) + 1; }
    if (field === 'purpose') holdNow();
    return inOrder(async () => {
      const bot = box.bot; // eslint-disable-line no-shadow -- 앞 저장 뒤의 판
      const plain = field === 'name' || field === 'handle';
      const now = savedText(bot, field);
      const done = () => { if (rec?.mine?.trim() === value) rec.mine = undefined; };
      if (value === now) { done(); setBad((b) => (b[field] && b[field].mine === undefined ? { ...b, [field]: undefined } : b)); return true; }
      if (field === 'name' && !value) { rec.mine = undefined; showName(bot.name); return true; }
      const wrong = field === 'handle' ? handleProblem(value) : '';
      if (wrong) { tell(field, { text: wrong }); return false; }
      if (rec?.known && !rec.known.includes(now)) { showTheirs(field, value, t('bots.st.stale')); return false; }
      rec?.known?.push(value);
      try {
        if (plain) {
          const out = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { [field]: value });
          if (out?.bot) learn({ [field]: out.bot[field] });
        } else await putSettings({ [field]: value });
        rec?.known?.push(savedText(box.bot, field)); // 서버가 다듬은 값일 수 있어요
        done();
        void svc.reloadBot(bot.id); // 기다리지 않아요: 다시 읽기가 늦으면 이어서 고친 칸의 저장이 밀려, 방금 누른 것으로 치는 시간(4초)을 넘겨 거절돼요
        if (rec) mark(field); else if (!gone.current) settle(field); // 고른 폴더는 그 칸에 바로 보여요
        return true;
      } catch (e) {
        const text = saveFailText(e, t);
        if (rec && gone.current) rec.sent = undefined; // 그사이 돌아온 화면이 이 글을 다시 보낼 수 있게
        if (e.code === 'stale') {
          await svc.reloadBot(bot.id);
          if (rec?.known) rec.known = rec.known.filter((x) => x !== value);
          showTheirs(field, value, text);
        } else if (!gone.current) tell(field, { text });
        else if (worthTelling(gone, e)) onToast(text, null, 'error');
        return false;
      }
    }).finally(() => { if (rec) rec.busy -= 1; });
  };
  useEffect(() => { box.live += 1; return () => { box.live -= 1; }; }, [box]);
  // 글 칸에 초점이 있는 채 다른 탭·봇으로 가면(단축키·알림) 칸을 떠난 것과 같이 저장해요(MA6a-15)
  // asked: 앱을 끄거나 창을 닫기 전. 화면이 남아 있으니, 앞서 저장하지 못한 것도 다시 보내 보고 쓸 수 없는 이름이면 까닭을 그 칸에 보여요.
  // 영어 이름이 접혀 있으면 펴요. 까닭이 거기뿐이면 그 칸으로 가고, 다른 칸에도 있으면 보던 자리에 둬요(되살릴 글을 지나치지 않게)
  const gone = useLeaveSave(async (asked) => {
    const jobs = [], failed = [];
    for (const [field, text] of [['name', name], ['purpose', purpose], ['handle', handle]]) {
      const value = text.trim();
      if ((value === savedText(box.bot, field) && !box[field].busy) || (!value && field !== 'purpose')) continue;
      if (asked || (value !== box[field].sent && !(field === 'handle' && handleProblem(value)))) jobs.push(saveField(field, value).then((ok) => { if (!ok) failed.push(field); return ok; }));
    }
    if (!asked) clearTimeout(holding.current.timer);
    const done = await Promise.all([...jobs, box.line]); // 앞서 보내던 것까지
    if (asked && failed.includes('handle') && !more) { setMore(true); if (failed.length === 1) setToHandle((n) => n + 1); }
    if (!box.live && typing.get(bot.id) === box) typing.delete(bot.id);
    return done.every((ok) => ok !== false);
  });
  // 한 줄 칸은 Enter 로도 저장해요(한글을 조합하는 중의 Enter 는 빼고)
  const onEnter = (save) => (e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing && e.keyCode !== 229) void save(); };
  const row = (field) => ({ saved: saved === field, error: bad[field]?.text || '', onMine: bad[field]?.mine !== undefined ? () => { const { mine } = bad[field]; typeText(field, mine); if (field === 'purpose') holding.current.text = mine; return saveField(field, mine); } : null });
  // 남이 부른 외부 요청의 원본 답은 보내기 전에 내 확인(M3, 기본 켬). 연결 규칙은 규칙마다 따로 정해요.
  const setReplyConfirm = (replyConfirm) => run('confirm', () => inOrder(async () => {
    try { await putSettings({ replyConfirm }); void svc.reloadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  }));
  const setWho = (whoCanAsk, askList) => run('who', async () => {
    try {
      await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk, ...(askList ? { askList } : {}) });
      await svc.reloadBot(bot.id);
      setChoosingPeople(false);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  // 부를 수 있는 사람을 넓히는 고르기(둔 곳의 구성원 모두)는 확인을 받고 바꿔요. 좁히는 것은 바로. 승인 방식은 대화 탭의 칩에서(넓히면 거기서 확인).
  const pickWho = (id) => {
    if (id === 'list') return setChoosingPeople(true);
    if (id === bot.whoCanAsk) return setChoosingPeople(false);
    if (id === 'room') void run('who', async () => { const list = await readPeople(bot); if (!gone.current) setWiden({ kind: 'who', value: id, n: reachOf(bot, list) }); }); // 지금 구성원을 다 읽고 물어요
    else setWho(id);
  };
  // Oh! About 안에서 @이름으로 부르기. 멘션 트리거가 없으면 서버는 기본으로 받아요. 연결이 아니라 봇 정보에 있어요.
  const mention = (svc.triggers?.[bot.id] || []).find((x) => x.kind === 'mention');
  const mentionOn = !mention || mention.state === 'on';
  const setMention = (on) => run('mention', async () => {
    const state = on ? 'on' : 'paused';
    const patch = (id) => window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${id}`, { state });
    try {
      if (mention) await patch(mention.id);
      else {
        // 아직 멘션 트리거가 없는 봇을 끌 때는 멈춘 멘션 트리거를 만들어요(서버는 paused 면 받지 않음, 점검 MF-15)
        try { await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention', state }); } catch (e) {
          // 그사이 다른 창·기기가 만들었으면(봇마다 하나, 409) 다시 읽어 그 트리거를 바꿔요
          if (e?.code !== 'svc_mention_exists') throw e;
          const fresh = (await window.room.svcBotTriggers(bot.id) || []).find((x) => x.kind === 'mention');
          if (!fresh) throw e;
          await patch(fresh.id);
        }
      }
      await svc.loadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const pickPhoto = async (f) => {
    if (!f) return;
    try {
      const img = await loadPhoto(f);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const src = cropPhoto(img, { sx: (img.naturalWidth - side) / 2, sy: (img.naturalHeight - side) / 2, side });
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/photo`, { photo: src });
      putSvcPhoto(bot.id, r.photoV, src);
      await svc.reloadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  const dropPhoto = () => run('photo', async () => { try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/photo`, { photo: '' }); await svc.reloadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); } });
  const pick = async (set) => { try { const p = await window.room.pickFolder(); if (p) set(p); } catch (e) { onToast(e.message, null, 'error'); } };
  const everyone = namesOf(people);
  const list = bot.whoCanAsk === 'list' ? (bot.askList || []) : [];
  const whoSelected = choosingPeople ? 'list' : bot.whoCanAsk;
  const whoDisabled = (w) => !!busy || (w.id === 'list' && !everyone.size);
  const tabWho = radioTabs(WHO.map((w) => whoSelected === w.id), WHO.map(whoDisabled));
  const unread = (people || []).some((p) => !p.members);
  const roomReach = reachOf(bot, people);
  return (
    <div className="svc-scroll">
      {moving && <MoveHere bot={bot} svc={svc} toast={onToast} onClose={() => setMoving(false)} />}
      {widen && (
        <Confirm title={t('bots.st.widen.room', { n: widen.n })}
          confirmLabel={t('bots.setup.action.change')} onClose={() => setWiden(null)}
          onConfirm={async () => { const w = widen; setWiden(null); await setWho(w.value); }} />
      )}
      <section className="svc-set flat">
        <Row title={t('bots.st.nameRow')} {...row('name')}>
          <div className="svc-set-line">
            <button type="button" className="svc-photo-btn" aria-label={t('bots.st.photoOf')} aria-haspopup={bot.photoV > 0 ? 'menu' : undefined} title={t('bots.st.photo')} onClick={(e) => (bot.photoV > 0 ? setPhotoMenu(e.currentTarget) : file.current?.click())}><SvcAvatar bot={bot} size={40} bolt={false} /></button>
            <input ref={nameInput} className="input" value={name} maxLength={NAME_MAX} aria-label={t('bots.dlg.name')} onChange={(e) => typeText('name', e.target.value)} onBlur={() => saveField('name', name.trim())} onKeyDown={onEnter(() => saveField('name', name.trim()))} />
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            {photoMenu && (
              <Menu anchor={photoMenu} width={170} label={t('bots.st.photoOf')} onClose={() => setPhotoMenu(null)}>
                <MenuItem icon={<Icon.Image size={14} />} onClick={() => { setPhotoMenu(null); file.current?.click(); }}>{t('bots.st.photo')}</MenuItem>
                <MenuItem icon={<Icon.Close size={14} />} onClick={() => { setPhotoMenu(null); void dropPhoto(); }}>{t('bots.st.photoRemove')}</MenuItem>
              </Menu>
            )}
          </div>
        </Row>
        <Row title={t('bots.st.job')} {...row('purpose')}>
          <AutoTextarea className="input svc-textarea" min={60} max={160} value={purpose} maxLength={300} aria-label={t('bots.st.job')} placeholder={t('bots.dlg.whatPh')} onChange={(e) => typePurpose(e.target.value)} onBlur={() => saveField('purpose', purpose.trim())} />
        </Row>
        <Row title={t('bots.st.runsWith')}><PlatformModelChip bot={bot} save={saveChip} onToast={onToast} openKey={view?.field === 'platform' ? view.jump || 0 : 0} /></Row>
        <Row title={t('bots.st.permMode')}><PermissionChip bot={bot} save={saveChip} /></Row>
        <Row title={t('bots.st.runMac')} sub={t('bots.st.macNote')}>
          <div className="svc-new-pick"><span>{bot.thisMac === false ? hostMac(bot) : t('bots.st.thisMacIs')}</span>{bot.thisMac === false && <button type="button" className="btn sm" onClick={() => setMoving(true)}>{t('bots.head.runHere')}</button>}</div>
        </Row>
        {[['folder', 'workFolder', 'ownFolder'], ['repo', 'codeRepo', 'noRepo']].map(([key, label, none]) => (
          <Row key={key} title={t(`bots.dlg.${label}`)} sub={key === 'repo' ? t('bots.dlg.repoHint') : ''} {...row(key)}>
            <div className="svc-new-pick">
              <span title={s[key] || undefined}>{s[key] ? shortPath(s[key]) : t(`bots.dlg.${none}`)}</span>
              {s[key] && <button type="button" className="btn sm text" onClick={() => saveField(key, '')}>{t('bots.dlg.remove')}</button>}
              <button type="button" className="btn sm" onClick={() => pick((v) => saveField(key, v))}>{t('bots.dlg.pickBtn')}</button>
            </div>
          </Row>
        ))}
        <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.autos.more')}</button>
        {more && (
          <>
            <Row title={t('bots.dlg.engName')} sub={t('bots.dlg.engHint', { handle: handle || bot.handle })} {...row('handle')}>
              <input ref={handleInput} className="input" value={handle} maxLength={30} aria-label={t('bots.dlg.engName')} onChange={(e) => typeText('handle', e.target.value.toLowerCase())} onBlur={() => saveField('handle', handle.trim())} onKeyDown={onEnter(() => saveField('handle', handle.trim()))} />
            </Row>
            <Row title={t('bots.st.atOnce')}>
              {maxRuns === false && <ErrorLine text={t('bots.st.maxRunsFailed')} onRetry={again.reread} />}
              {maxRuns !== null && maxRuns !== false && <Select value={String(maxRuns)} aria-label={t('bots.st.maxRunsAria')} onChange={(v) => run('max', async () => { try { setMaxRuns(await window.room.svcBotsSetMaxRuns(Number(v))); } catch (e) { onToast(e.message, null, 'error'); } })}
                options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: t('bots.st.maxRunsOpt', { n }) }))} />}
            </Row>
          </>
        )}
      </section>

      <section className="svc-set flat">
        <h3 className="svc-set-t">{t('bots.st.canCall')}</h3>
        <div className="svc-callers" role="radiogroup" aria-label={t('bots.st.canCall')} onKeyDown={radioFocusKeys}>
          {WHO.map((w, i) => (
            <React.Fragment key={w.id}>
              <Who on={whoSelected === w.id} label={w.label} tabIndex={tabWho(i)} disabled={whoDisabled(w)} onClick={() => pickWho(w.id)}
                sub={w.id === 'room' ? (!(bot.places || []).length ? t('bots.st.nobody') : roomReach === null ? '' : t('bots.st.roomMembers', { n: roomReach })) : w.id === 'list' && list.length ? list.map((id) => everyone.get(id)).filter(Boolean).join(', ') : w.sub} />
              {w.id === 'list' && whoSelected === 'list' && (
                <div className="svc-people">
                  {[...everyone].map(([id, n]) => (
                    <label key={id} className="svc-check"><PickBox state={list.includes(id)} />
                      <input type="checkbox" className="sr-only" checked={list.includes(id)} disabled={!!busy || (list.length === 1 && list.includes(id))} onChange={() => { const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id]; if (next.length) setWho('list', next); }} /><span>{n}</span></label>
                  ))}
                </div>
              )}
            </React.Fragment>
          ))}
        </div>
        {unread && <ErrorLine text={t('bots.svcChat.peopleFailed')} onRetry={again.reread} />}
        {bot.whoCanAsk !== 'me' && <p className="svc-q-note">{t('bots.svcChat.reachBody')}</p>}
        <div className="svc-set-row sw">
          <div className="svc-set-k"><b>{t('bots.st.mention')}</b><small>{t('bots.st.mentionNote', { name: bot.name })}</small></div>
          <Toggle checked={mentionOn} label={t('bots.st.mention')} disabled={!!busy} onChange={setMention} />
        </div>
        <div className="svc-set-row sw">
          <div className="svc-set-k"><b>{t('bots.st.preview')}</b><small>{t('bots.st.previewNote')}</small></div>
          <Toggle checked={s.replyConfirm !== false} label={t('bots.st.preview')} disabled={!!busy} onChange={setReplyConfirm} />
        </div>
        {/* 봇이 있는 곳은 보기만(r3 결정 D6): 넣고 빼기는 채널 머리의 봇 단추에서. 누르면 그 채널로 가요 */}
        <Row title={t('bots.st.inPlaces')}>
          <div className="svc-set-line wrap">
            {(bot.places || []).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} onClick={onOpenRoom ? () => onOpenRoom(p.roomId) : null} />)}
            {!(bot.places || []).length && <span className="svc-mut">{t('bots.st.nobody')}</span>}
          </div>
        </Row>
      </section>
    </div>
  );
}

/** 기록: 이 봇에게 있었던 일(감사 기록, 내용은 남기지 않아요). 한 줄의 말은 lib/svcLog.js */
export function ServiceBotLog({ bot, roomTitle }) {
  const { t } = useT();
  const [audit, setAudit] = useState(null);
  const [failed, setFailed] = useState(false); // 못 읽은 것을 "기록이 없어요"로 보이지 않게
  const turn = useRef(0);
  const load = useCallback(() => {
    const n = ++turn.current;
    return window.room.api('GET', `/api/svc-bots/${bot.id}/audit?limit=50`).then((r) => { if (n === turn.current) { setAudit(r.entries || []); setFailed(false); } }, () => { if (n === turn.current) setFailed(true); });
  }, [bot.id]);
  useEffect(() => { void load(); return () => { turn.current += 1; }; }, [load, bot.updatedAt]);
  const lines = (audit || []).map((a) => [a, logLine(a)]).filter(([, line]) => line);
  return (
    <div className="svc-scroll">
      {failed && (lines.length ? <FailRow later onRetry={load} /> : <LoadFail onRetry={load} />)}
      <div className="svc-audit">
        {audit === null && !failed && <LoadingText text={t('common.loading')} />}
        {audit && !lines.length && !failed && <small className="svc-mut">{t('bots.st.noLog')}</small>}
        {lines.map(([a, line]) => {
          const note = [a.roomId ? roomTitle(a.roomId) : '', line.note].filter(Boolean).join(' · ');
          return (
            <div key={a.id} className="svc-audit-row">
              <span><b>{line.text}</b>{note && <small title={note}>{note}</small>}</span>
              <time dateTime={a.at}>{agoText(a.at)}</time>
            </div>
          );
        })}
      </div>
    </div>
  );
}
