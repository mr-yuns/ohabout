// 에이전트에게 글을 쓰는 입력칸의 "/" 목록. 에이전트 대화(AiChat.jsx)는 줄 모양(SlashRows)과 자리 맞춤(FitMenu)만 쓰고,
// 다른 입력칸(서비스 봇 대화·예약 작업)은 useAgentSlash 로 목록 전체를 붙여요. 무엇이 뜨고 어떻게 바뀌는지는 lib/agentSlash.js·lib/slashPick.js.
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Leave } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { agentSlashAt } from '../lib/agentSlash.js';
import { keepSlashOff, pickSlash, slashOpens, slashShown, slashTitle } from '../lib/slashPick.js';
import { SLASH_MAX, listFit } from '../lib/composerLists.js';
import { aiLabelOf } from '../lib/format.js';
import { composerTokens } from '../lib/composerToken.js';
import { plainMarks } from '../lib/slashMark.js';
import { learnSlash, useSlashWanted } from '../lib/slashKnown.js';
import ComposerToken, { useMarks } from './ComposerToken.jsx';
import { SlashMark, slashGroup, slashLogoKeys } from './SlashMark.jsx';
import { toolStore, useLogos } from '../lib/tools.js';

// 보통은 위로 열고, 위가 모자라면(새 작업 화면은 입력칸이 위쪽에 있음) 넓은 쪽으로 열어 그 높이 안에서 굴려요.
function fitList(el) {
  const box = el?.offsetParent?.getBoundingClientRect();
  const area = el?.closest('.ai-panel, .svc-chat, .modal-body')?.getBoundingClientRect();
  if (!box || !area) return;
  const { below, maxHeight } = listFit(box, area, window.innerHeight, el.classList.contains('ai-slash') ? SLASH_MAX : undefined);
  el.classList.toggle('below', below);
  el.style.maxHeight = `${maxHeight}px`;
}
/** 입력칸의 / · @ · 지난 요청 목록 칸: 열릴 때 한 번 맞추고, 닫힐 때는 다른 메뉴와 같은 움직임으로 사라져요. */
export function FitMenu(props) {
  const box = useRef(null);
  useLayoutEffect(() => { fitList(box.current); }, []);
  return <Leave kind="menu" boxRef={box} {...props} />;
}

/** 목록의 줄들: 묶음 이름, 그림과 이름과 회색 설명 한 줄, 도구에서 온 스킬이면 오른쪽에 그 도구. waiting: 아직 읽는 중이면 보일 글 */
export function SlashRows({ id, items, pick, onPick, onChoose, waiting = '' }) {
  const { t } = useT();
  const logos = useLogos(toolStore(), slashLogoKeys(items));
  return <>
    {items.map((c, i) => (
      <React.Fragment key={`${c.group}:${c.kind}:${c.name}`}>
        {(i === 0 || items[i - 1].group !== c.group) && <div className="menu-label" role="presentation">{slashGroup(c.group, t)}</div>}
        <button type="button" role="option" id={`${id}-${i}`} tabIndex={-1} aria-selected={i === pick} className={`mention-item slash-item${i === pick ? ' on' : ''}`} title={[c.hint && `/${c.name} ${c.hint}`, c.desc].filter(Boolean).join('\n')}
          ref={i === pick ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          onMouseEnter={() => onPick(i)} onMouseDown={(e) => { e.preventDefault(); onChoose(c); }}>
          <SlashMark item={c} logos={logos} size={28} />
          <span className="slash-name">{slashTitle(c)}</span>
          <span className="slash-desc">{c.desc}</span>
          {c.group !== 'tool' && c.tool?.title && <span className="slash-from">{c.tool.title}</span>}
        </button>
      </React.Fragment>
    ))}
    {waiting && <div className="menu-label" role="presentation">{waiting}</div>}
  </>;
}

/**
 * 글 한 칸에 "/" 목록을 붙여요. 목록은 처음 칠 때 읽고, 읽지 못하면(null) 다음에 칠 때 다시 읽어요.
 * @param {{ ai: string, scope: string, load: (() => Promise<Array|null>)|null, text: string, setText: (v: string) => void, input: object, lead?: boolean }} o
 *   scope: 이것이 바뀌면 목록을 새로 읽음 · lead: 글 맨 앞에서만 되는 명령도 보일지(보낸 글이 다른 글 뒤에 붙는 곳은 false)
 * @returns {{ menu: any, layer: any, className: string, props: object, change: (el: HTMLTextAreaElement) => void, key: (e: any) => boolean }} key: 목록이 쓴 키면 true · 입력칸은 className 을 준 칸으로 감싸고 그 안 앞쪽에 layer 를 둬요(고른 이름을 그림과 색으로)
 */
export function useAgentSlash({ ai, scope, load, text, setText, input, lead = true }) {
  const { t } = useT();
  const id = useId();
  const [at, setAt] = useState(null);
  const [pick, setPick] = useState(0);
  const [items, setItems] = useState(null);
  const off = useRef(-1);
  const asked = useRef('');
  useEffect(() => { setItems(null); setAt(null); asked.current = ''; off.current = -1; }, [scope]);
  const read = () => {
    if (asked.current === scope || !load) return;
    asked.current = scope;
    load().catch(() => null).then((list) => {
      if (asked.current !== scope) return;
      setItems(Array.isArray(list) ? list : []);
      learnSlash(ai, list);
      if (!Array.isArray(list)) asked.current = '';
    });
  };
  // 적어 둔 글(고치는 되풀이)이나 보낸 말풍선에 이미 이름이 있으면 열자마자 읽어 색을 입혀요
  const said = useSlashWanted(ai);
  const named = said || /(?:^|\s)\/[\p{L}\p{N}]/u.test(text);
  useEffect(() => { if (named) read(); }, [named, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const tokens = useMemo(() => composerTokens(text, items), [text, items]);
  const marks = useMarks({ text, tokens, input, setText });
  const look = (el, before = plainMarks(el.value)) => {
    const words = plainMarks(el.value);
    off.current = keepSlashOff(off.current, before, words);
    const found = load ? agentSlashAt(words, el.selectionStart) : null;
    const next = found && found.start !== off.current ? { ...found, lead: found.lead && lead } : null;
    if (next) read();
    setAt(next);
    setPick(0);
  };
  const shown = slashShown(items || [], at);
  const waiting = lead && items === null && asked.current === scope; // 되는 것이 없을 수도 있는 곳(lead 아님)은 읽고 나서만 열어요
  const open = slashOpens(at, shown, waiting);
  const on = Math.min(pick, Math.max(0, shown.length - 1));
  const choose = (item) => {
    const r = pickSlash(text, at, item, items);
    setAt(null);
    setText(r.text);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(r.caret, r.caret); } });
  };
  const key = (e) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return false;
    if (marks.erase(e)) return true;
    if (!open) return false;
    const n = shown.length;
    if (e.key === 'Escape') { off.current = at.start; setAt(null); }
    else if (n && e.key === 'ArrowDown') setPick((on + 1) % n);
    else if (n && e.key === 'ArrowUp') setPick((on - 1 + n) % n);
    else if (n && ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab')) choose(shown[on]);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    key,
    layer: <ComposerToken tokens={tokens} text={marks.value} input={input} />,
    className: `token-field${tokens.length ? ' has-token' : ''}`,
    change: (el) => { setText(plainMarks(el.value)); look(el, text); },
    menu: open && (
      <FitMenu className="mention-list slash-list ai-slash tools-ui" id={id} role="listbox" aria-label={t('ai.chat.commands')}>
        <SlashRows id={id} items={shown} pick={on} onPick={setPick} onChoose={choose} waiting={waiting ? t('ai.chat.commandsChecking', { name: aiLabelOf(ai) }) : ''} />
      </FitMenu>
    ),
    props: { value: marks.value, ...marks.props, ...(load ? {
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': open, 'aria-controls': open ? id : undefined, 'aria-activedescendant': open && shown.length ? `${id}-${on}` : undefined,
      onKeyUp: (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) look(e.target); },
      onClick: (e) => look(e.target),
      onBlur: () => setAt(null),
    } : {}) },
  };
}
