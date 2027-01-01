import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, Menu, MenuItem, PickBox, RetryButton, RoomTile } from '../ui.jsx';
import { aiChoices, initial, agoText, shortWhen } from '../lib/format.js';
import { approveLabel } from '../lib/aiParts.js';
import { showUnseen } from '../../core/askParts.mjs';
import { askTitle, providerIcon, saidLabel, saidText, shownText, whyText } from '../lib/serviceBots.js';
import { extAskTitle, extProviderName } from '../lib/svcText.js';
import { extLabelText, extWho } from '../../core/serviceBotText.mjs';
import { splitList } from '../lib/ruleText.js';
import { dangerRanges } from '../lib/approvalView.js';
import { Marked } from './AskBody.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { plainPreview } from '../../core/notificationPreview.mjs';
import { useT } from '../lib/i18n.jsx';

// 줄 머리의 때: 한 시간 안은 "3분 전", 그 뒤는 좁은 줄 규칙("오후 3:20"·"어제"·"12월 5일"). 긴 날짜·시각이 보낸 사람을 세 줄로 꺾지 않게요.
const askWhen = (iso, now) => (iso && now - new Date(iso).getTime() < 3600e3 ? agoText(iso, now) : shortWhen(iso, now));

// 서비스 봇 화면 여러 곳이 함께 쓰는 작은 부품: 봇 얼굴(사진 또는 첫 글자 + 오른쪽 아래 번개), 아이콘, 방 칩.

// 봇 사진: GET /api/svc-bots/:id/photo(주인·봇을 둔 곳의 구성원만). 판(photoV)마다 한 번만 받아 둬요.
const photos = new Map();
const waiting = new Map();
function fetchPhoto(id, v) {
  const key = `${id}:${v}`;
  if (photos.has(key)) return Promise.resolve(photos.get(key));
  if (!waiting.has(key)) {
    waiting.set(key, window.room.api('GET', `/api/svc-bots/${id}/photo`).then((r) => { photos.set(key, r?.photo || ''); return r?.photo || ''; }, () => { photos.set(key, ''); return ''; })
      .finally(() => waiting.delete(key)));
  }
  return waiting.get(key);
}
export const putSvcPhoto = (id, v, src) => photos.set(`${id}:${v}`, src);
export function useSvcPhoto(id, v) {
  const key = `${id}:${v}`;
  const [src, setSrc] = useState(() => (v ? photos.get(key) || '' : ''));
  useEffect(() => {
    if (!id || !v) { setSrc(''); return undefined; }
    let live = true;
    void fetchPhoto(id, v).then((s) => { if (live) setSrc(s); });
    return () => { live = false; };
  }, [id, v, key]);
  return src;
}

/** 봇 얼굴: 둥근 네모 + 오른쪽 아래 번개(서비스 봇 표시). tone 은 봇 번호로 */
export function SvcAvatar({ bot, size = 28, photo, bolt = true }) {
  const fetched = useSvcPhoto(photo === undefined ? bot?.id : 0, bot?.photoV || 0);
  const src = photo ?? fetched;
  const badge = Math.max(11, Math.round(size * 0.42));
  return (
    <span className={`svc-av tone-${(Number(bot?.id) || 0) % 6}${src ? ' photo' : ''}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.44), borderRadius: Math.round(size * 0.3) }} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initial(bot?.name)}
      {bolt && <i className="svc-av-bolt" style={{ width: badge, height: badge }}><Icon.Bolt size={Math.max(8, Math.round(size * 0.28))} /></i>}
    </span>
  );
}

/** 서비스 봇 아이콘(목록 비었을 때·템플릿) */
export function SvcGlyph({ kind = 'ServiceBot', size = 16 }) {
  const G = Icon[kind] || Icon.ServiceBot;
  return <G size={size} />;
}

/** 트리거 종류 아이콘 */
export function TriggerIcon({ kind, size = 14 }) {
  const G = kind === 'schedule' ? Icon.Clock : kind === 'webhook' ? Icon.Hook : kind === 'mention' ? Icon.At : kind === 'github' || kind === 'gitlab' ? Icon.Branch : kind === 'jira' ? Icon.Ticket : kind === 'slack' ? Icon.Hash : kind === 'gmail' ? Icon.Mail : kind === 'calendar' ? Icon.Calendar : Icon.Bolt;
  return <span className={`svc-kind svc-kind-${kind}`} aria-hidden="true"><G size={size} /></span>;
}

/** 방 칩: 색 타일 + 이름(결과 올릴 곳·둔 곳). onClick 을 주면 누를 수 있는 칩(봇 설정의 둔 곳 → 그 채널) */
export function SvcRoomChip({ id, title, mini = false, onClick = null }) {
  if (mini) return <span className="svc-room-mini" title={title}><RoomTile id={id} title={title} size={14} /></span>;
  if (onClick) return <button type="button" className="svc-room as-btn" title={title} onClick={onClick}><RoomTile id={id} title={title} size={16} /><span>{title}</span></button>;
  return <span className="svc-room" title={title}><RoomTile id={id} title={title} size={16} /><span>{title}</span></span>;
}

/** 단추 하나로 비동기 일을 하고, 도는 동안 막아요 */
export function useBusy() {
  const [busy, setBusy] = useState('');
  const run = async (key, fn) => {
    if (busy) return undefined;
    setBusy(key);
    try { return await fn(); } finally { setBusy(''); }
  };
  return [busy, run];
}

/** 이 Mac에서 연결한 대화형 플랫폼(Claude·Codex·ACP). 봇 만들기·설정 탭의 플랫폼 선택. → null(확인 중) | [id] */
export function useChatPlatforms() {
  const [ids, setIds] = useState(null);
  useEffect(() => {
    let live = true;
    const read = () => window.room.checkAi(false).then((check) => { if (live) setIds(aiChoices(check)); }, () => { if (live) setIds((now) => now || []); });
    void read();
    const off = window.room.onAiChanged?.(() => void read()); // 설정에서 연결하고 돌아오면 바로 고를 수 있게
    return () => { live = false; off?.(); };
  }, []);
  return ids;
}

/** 칸보다 글이 길어 잘렸는지. deps 가 바뀌거나 칸 크기가 바뀌면 다시 재요 */
function useCut(box, deps) {
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setCut(el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2);
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, deps);
  return cut;
}

/**
 * 내 확인 필요의 외부 요청 한 줄(설계안 6.2.1·7.7, 목업 27): 목록 밖 사람의 부르기 → [무시] [이번만 실행] ⋯[늘 허용],
 * 고리 한도에서 멈춘 요청 → [무시] [이어서 실행]. 요청 첫 줄은 남의 글이라 회색 상자에 "지시가 아닌 자료"로 보여요.
 * 기다림(24시간)이 끝난 것은 7일 동안 [다시 보내기](= 이번만 실행)로 되살려요.
 * 접힌 줄에 다 보이지 않으면 [모두 보기]로 봇이 받는 글(text·context)을 그대로, 끝까지 펼쳐요.
 * 글이 빈 요청(blank: 이름만 부름·파일만 보냄)은 스레드의 앞 글이나 파일 이름을 보여 주고 승인을 받아요.
 * 부탁한 글을 읽지 못했으면(preview 도 blank 도 없음) 무엇을 허락하는지 모르니 [무시]와 [원본 보기]만 있어요. 메인 프로세스도 승인을 받지 않아요(ipc extAct).
 */
export function ExtAskRow({ a, onAct, compact = false, primary = true, now = Date.now() }) {
  const { t } = useT();
  const [busy, run] = useBusy();
  const [menu, setMenu] = useState(null);
  const G = Icon[providerIcon(a.provider)] || Icon.Plug;
  const loop = a.reason === 'loop';
  const expired = a.state === 'expired';
  const unread = !a.preview && !a.blank;
  const names = a.files || [];
  const [open, setOpen] = useState(false);
  const context = a.context || [];
  const box = useRef(null);
  const cut = useCut(box, [a.preview, open]);
  const more = open || cut || context.length > 0 || names.length > 3 || (!!a.preview && a.text !== undefined && a.text.trim() !== a.preview);
  const named = open ? names : names.slice(0, 3);
  const files = names.length ? t('bots.ext.files', { names: named.join(', '), n: names.length + (a.moreFiles || 0), more: names.length - named.length + (a.moreFiles || 0) }) : '';
  const before = a.blank?.before;
  const head = unread ? t('bots.ext.noText') : a.preview || files ? '' : t(a.blank.named ? 'bots.ext.nameOnly' : 'bots.ext.noWords');
  const reads = context.length ? t('bots.ext.reads', { n: context.length }) : '';
  const missing = a.missing ? t('bots.ext.beforeUnread') : '';
  const act = (action) => run(action, () => onAct(a, action));
  const from = [extWho(a.extUser), [extProviderName(a), extLabelText(a.ref, t)].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const sub = [loop ? t('home.svc.loopReason') : t('home.svc.outsideList'), askWhen(a.createdAt, now)].filter(Boolean).join(' · ');
  return (
    <div className={`svc-ask svc-ext-ask${compact ? ' compact' : ''}`} data-ext-ask={a.id}>
      <span className="svc-ask-icon gray"><G size={15} /></span>
      {compact ? (
        <div className="svc-ask-text"><b>{extAskTitle(a)}</b><small>{sub}</small></div>
      ) : (
        <div className="svc-ask-text">
          <b className="svc-ask-from"><span>{loop ? extAskTitle(a) : from}</span><time>{askWhen(a.createdAt, now)}</time></b>
          {/* 부탁한 글(남의 글이라 지시가 아닌 자료): 접으면 두 줄까지, 펼치면 봇이 받는 글 그대로. 원본은 늘 열 수 있어요 */}
          {!open && a.preview && <p ref={box} className="svc-ask-said" title={t('home.svc.quoteTitle')}>{a.preview}</p>}
          {open && (
            <div className="svc-ask-all selectable" title={t('home.svc.quoteTitle')}>
              {context.map((c, i) => <p key={i}>{`${c.author}: ${c.text}`}</p>)}
              {a.preview && <p>{a.text}</p>}
            </div>
          )}
          {(head || files || reads || missing || a.ref?.url) && (
            <p className="svc-ask-said none">
              {[head, files, reads, missing].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
              {a.ref?.url && <a href={a.ref.url} target="_blank" rel="noreferrer">{t('bots.ext.openOriginal')} <Icon.Out size={11} /></a>}
            </p>
          )}
          {!open && before && <p className="svc-ask-said" title={t('home.svc.quoteTitle')}>{[before.author, before.text].filter(Boolean).join(': ')}</p>}
          {more && <button type="button" className="svc-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Right size={13} />{t('home.board.viewAll')}</button>}
          {loop && <small>{t('home.svc.loopReason')}</small>}
          {expired && !unread && <small className="svc-mut">{t('bots.ext.expired')}</small>}
        </div>
      )}
      <div className="svc-ask-btns">
        {/* 알림 목록의 낮은 줄(compact)도 [무시] [이번만 승인] + ⋯(항상 승인) 한 줄(소유자 결정 MX-P08: 좁은 칸에서 [항상 승인]이 혼자 둘째 줄로 꺾였음) */}
        <button type="button" className={`btn sm${compact ? ' text' : ''}`} disabled={!!busy} onClick={() => act('ignore')}>{t('home.svc.ignore')}</button>
        {!unread && !compact && !loop && !expired && <button type="button" className="btn sm" title={t('bots.ext.alwaysTitle')} disabled={!!busy} onClick={() => act('always')}>{t('home.svc.allowAlways')}</button>}
        {unread ? null : expired
          ? <RetryButton className={`btn sm${!compact && primary ? ' primary' : ''}`} disabled={!!busy} onClick={() => act('once')}>{t('home.svc.resend')}</RetryButton>
          : <button type="button" className={`btn sm${!compact && primary ? ' primary' : ''}`} disabled={!!busy} onClick={() => act('once')}>{loop ? t('home.svc.runLoop') : t('home.svc.runOnce')}</button>}
        {!unread && !loop && (compact || expired) && (
          <>
            <button type="button" className="icon-btn sm" aria-label={t('bots.ext.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={14} /></button>
            {menu && (
              <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label={t('home.svc.extMenu')}>
                <MenuItem icon={<Icon.Shield size={14} />} hint={t('home.svc.allowHint')} title={t('bots.ext.alwaysTitle')} onClick={() => { setMenu(null); act('always'); }}>{t('home.svc.allowAlways')}</MenuItem>
              </Menu>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * 실행기가 기다리는 주인 확인 한 줄(svc.asks, 설계안 7.7): [거절]·[승인]. 홈 탭의 확인 필요와 대화 탭의 대화 안 카드가 함께 써요.
 * 어느 쪽에서 답해도 같은 확인(askId → approvalId)에 답하고, 답하면 실행기가 목록에서 빼므로 두 곳이 함께 닫혀요.
 * sub: 이름 아래 줄(홈: 어디·까닭 첫 줄·언제), full: 까닭을 줄 수 제한 없이(대화 안 카드)
 */
// 확인 한 줄(홈 탭·봇 대화): 제목·단추·위험 표시는 승인 카드(ApprovalAsk)와 같은 말이에요(DM-187). 앱이 요청에서 꺼낸 명령·대상(target)과 앱이 붙인 까닭(why)을 먼저, 에이전트가 적은 까닭은 이름표를 달아 따로 보여요(보안 검토 L2).
// 바깥 글은 제어·글 방향 문자를 빼고 잘라 보여요(shownText). 나눠 오지 않은 옛 확인은 reason 을 그대로(full) 보여요.
// 이 줄에 다 보이지 않는 내용이 있으면(잘린 명령·여러 줄·쓸 파일 글 등, a.partial 은 실행기가 알려 줌) [승인] 대신 [끝까지 보기]가 확인 창을 열어요.
const NO_NAMES = [];
/** 봇을 부른 사람이 쓴 글: 이름표를 달아 봇이 옮긴 말과 나누고, 두 줄까지 보이다가 [모두 보기]로 펼쳐요(ExtAskRow 와 같은 모양) */
function Said({ said }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const cut = useCut(box, [said.text, open]);
  return (
    <div className="svc-ask-by">
      <span className="svc-ask-agent-l">{saidLabel(said)}</span>
      {open ? <div className="svc-ask-all selectable"><p>{said.text}</p></div> : <p ref={box} className="svc-ask-said">{said.text}</p>}
      {(open || cut) && <button type="button" className="svc-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Right size={13} />{t('home.board.viewAll')}</button>}
    </div>
  );
}

export function SvcAskRow({ a, sub, busy = false, primary = true, full = false, onReply, onOpen = null }) {
  const { t } = useT();
  const settings = a.kind === 'svcSettings'; // 봇 설정 확인: 여기서도 전문을 글자 그대로 보고 답해요(승인 창과 같은 글)
  const prose = a.kind === 'svcRun'; // PC 작업 확인: 봇이 쓴 글(명령이 아님)이라 창·폰 시트와 같게 꾸며 보여요. 홈 줄은 서식을 뺀 한 줄. 답은 늘 창에서 전문을 보고
  const max = full ? 600 : 120;
  const target = shownText(full ? showUnseen(a.target) : prose ? plainPreview(a.target) : a.target, max); // 대화 안 카드: 보이지 않는 글자도 창·폰과 같게 ⟨U+…⟩로
  const risk = a.act === 'command' || a.kind === 'command' || a.tool === 'Bash' ? dangerRanges(target) : []; // 승인 카드와 같은 위험 표시
  const box = useRef(null);
  const cut = useCut(box, [target, full, a.detail]);
  // 봇 설정은 전문 칸이 다 보이는지만 재요(대상 줄은 그 글의 요약이에요)
  const split = a.why !== undefined || a.agentReason !== undefined;
  const whole = full ? whyText(split ? a.why : a.reason) : '';
  const said = full && split ? saidText(a.agentReason) : '';
  const whyBox = useRef(null), saidBox = useRef(null);
  const more = [useCut(whyBox, [whole]), useCut(saidBox, [said]), whole.length > 600, said.length > 300].includes(true); // 까닭도 이 줄에 다 보여야 여기서 답해요
  const hides = more || (settings ? cut : a.partial === true || prose || cut || String(a.target ?? '').trim().length > max || (!full && String(a.target ?? '').trim().includes('\n')));
  const why = shownText(whole, 600);
  const agent = shownText(said, 300);
  return (
    <div className={`svc-ask${full ? ' full' : ''}`} data-svc-ask={a.id}>
      <span className="svc-ask-icon"><Icon.Shield size={15} /></span>
      <div className="svc-ask-text">
        <b>{askTitle(a)}</b>
        {a.said && <Said said={a.said} />}
        {risk.length > 0 && <small className="svc-ask-risk">{t('ai.permit.danger')}</small>}
        {target && prose && <div ref={box} className={`svc-ask-target prose${full ? ' selectable' : ''}`}>{full ? <Markdown exact text={target} names={NO_NAMES} /> : target}</div>}
        {target && !prose && <code ref={settings ? null : box} className={`svc-ask-target${full ? ' selectable' : ''}`}>{risk.length ? <Marked text={target} ranges={risk} /> : target}</code>}
        {why && <small ref={whyBox} className="selectable">{why}</small>}
        {settings && cut && <small>{t('chat.approval.allLines', { n: String(a.detail || '').split('\n').length })}</small>}
        {settings && <pre ref={box} className="code-block selectable">{a.detail}</pre>}
        {agent && <small ref={saidBox} className="svc-ask-agent selectable"><span className="svc-ask-agent-l">{t('bots.svcChat.agentWrote')}</span>{agent}</small>}
        {sub && <small className={full ? 'selectable' : undefined}>{sub}</small>}
      </div>
      <div className="svc-ask-btns">
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => onReply(a, 'deny')}>{t(settings ? 'ai.question.svcSettingsSafe' : 'ai.permit.deny')}</button>
        {hides
          ? <button type="button" className={primary ? 'btn sm primary' : 'btn sm'} disabled={!!busy || !onOpen || !Number.isSafeInteger(a.approvalId)} onClick={() => onOpen(a)}>{t('ai.permit.review')}</button>
          : <button type="button" className={primary ? 'btn sm primary' : 'btn sm'} disabled={!!busy || !Number.isSafeInteger(a.approvalId)} onClick={() => onReply(a, 'once')}>{settings ? t('ai.question.svcSettingsUse') : approveLabel(a)}</button>}
      </div>
    </div>
  );
}

/** 어떤 일: 자주 쓰는 것 먼저, 나머지는 접어 둔 체크 목록. options: [{ id, label }] */
export function EventChecks({ options, value, onChange, first = 4 }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const head = options.slice(0, first);
  const rest = options.slice(first);
  const shown = all ? options : [...head, ...rest.filter((o) => value.includes(o.id))];
  return (
    <div className="svc-checks">
      {shown.map((o) => <CheckLine key={o.id} checked={value.includes(o.id)} onChange={(on) => onChange(on ? [...value, o.id] : value.filter((x) => x !== o.id))}>{o.label}</CheckLine>)}
      {options.length > shown.length && <button type="button" className="svc-more-btn" onClick={() => setAll(true)}>{t('bots.autos.moreEvents', { n: options.length - shown.length })}<Icon.Right size={12} /></button>}
    </div>
  );
}
export function CheckLine({ checked, onChange, children, disabled = false }) {
  return (
    <label className="svc-check"><PickBox state={checked} /><input type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
  );
}

/**
 * 쉼표로 여럿 적는 칸(라벨·브랜치·상태·낱말). 적는 동안에는 적은 그대로 두고 값만 나눠 알려요:
 * 칠 때마다 나눠서 다시 그리면 마지막 쉼표와 빈칸이 바로 사라져 둘째 값을 적을 수 없어요(MA6b-01).
 */
export function ListInput({ label, value, onChange, placeholder = '', note = '' }) {
  const [text, setText] = useState(() => value.join(', '));
  const given = value.join('\n');
  // 바깥에서 값이 바뀜(최신 내용만 쓰기 등): 적던 글과 다른 값이면 그 값으로
  useEffect(() => { setText((cur) => (splitList(cur).join('\n') === given ? cur : value.join(', '))); }, [given]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="svc-q-in"><span>{label}</span>
      <input className="input" value={text} placeholder={placeholder} aria-label={label} onChange={(e) => { setText(e.target.value); onChange(splitList(e.target.value)); }} onBlur={() => setText(splitList(text).join(', '))} />
      {note ? <small>{note}</small> : null}
    </label>
  );
}
/** 규칙이 볼 곳 고르기(저장소·프로젝트·채널·라벨·캘린더): 누르면 켜지는 알약 */
export function PickChips({ title, hint = '', items, value, onChange, none = null }) {
  return (
    <div className="svc-q-f"><b>{title}{hint ? <> <small>{hint}</small></> : null}</b>
      {items.length ? (
        <div className="svc-pick-chips">
          {items.map((x) => { const on = value.includes(x.id); return <button key={x.id} type="button" aria-pressed={on} title={x.name} onClick={() => onChange(on ? value.filter((y) => y !== x.id) : [...value, x.id])}>{on ? <Icon.Check size={12} /> : null}<span>{x.name}</span></button>; })}
        </div>
      ) : none}
    </div>
  );
}

/**
 * 이 봇에서 켠 바깥 서비스 연결(GET /api/svc-bots/:id/connectors). 연결이 바뀌면(다른 창·기기 포함) 다시 읽어요.
 * failed: 읽지 못함. 연결이 없는 것으로 보이지 않게 앞에 읽은 목록은 그대로 둬요(MA6a-17·MA6b-04).
 */
export function useBotLinks(bot, on) {
  const [got, setGot] = useState({ botId: 0, list: [], failed: false, loaded: false });
  const seq = useRef(0);
  const load = async () => {
    if (!on) return;
    const n = ++seq.current;
    try {
      const r = await window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`);
      if (n === seq.current) setGot({ botId: bot.id, list: r?.connectors || [], failed: false, loaded: true });
    } catch { if (n === seq.current) setGot((g) => ({ ...(g.botId === bot.id ? g : { botId: bot.id, list: [], loaded: false }), failed: true })); }
  };
  useEffect(() => {
    void load();
    const off = window.room.onEvent?.((msg) => { if ((msg?.type === 'svc.changed' && msg.botId === bot.id) || msg?.type === 'svc.connections') void load(); });
    return () => { seq.current++; off?.(); };
  }, [bot.id, on]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = got.botId === bot.id;
  return { list: mine ? got.list : [], failed: mine && got.failed, loaded: !on || (mine && got.loaded), load };
}
