import React, { useRef } from 'react';
import { Icon, Kbd } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// 목록 머리 바로 아래의 찾기 칸: 대화 목록(Sidebar.jsx)과 에이전트 목록(Home.jsx 의 SessionList)이 같은 자리·같은 모양(shell.css 의 .side-find)으로 씁니다.
//  - onOpen 을 주면 누르면 찾기 창을 여는 단추(대화 목록: ⌘K 검색 창, 대화와 메시지를 찾음)
//  - value·onChange 를 주면 그 자리에서 바로 치는 입력칸(에이전트 목록: 대화 이름·내용으로 목록을 거름)
// kbd: 이 찾기에 실제로 걸린 단축키가 있을 때만 오른쪽 글쇠로 보입니다(없으면 비워 둠).
// from: 막대로 목록을 바꾼 직후 바뀌기 전 자리 글(lib/listSwap.js). 칸 테두리는 그대로 두고 글자만 겹쳐 흐려요.
export default function ListFind({ placeholder: given, label: givenLabel, kbd = '', keyshortcuts, onOpen, value, onChange, onKeyDown, className = '', from = '' }) {
  const { t } = useT();
  const placeholder = given ?? t('nav.topBar.search');
  const label = givenLabel ?? placeholder;
  const input = useRef(null);
  const swap = from ? ' list-swap-new' : '';
  const old = from ? <span className="list-swap-old" aria-hidden="true">{from}</span> : null;
  if (onOpen) {
    return (
      <button type="button" className={`side-find${className ? ` ${className}` : ''}`} onClick={onOpen} aria-keyshortcuts={keyshortcuts}>
        <Icon.Search size={14} /><span className={`grow${swap}`}>{placeholder}</span>{kbd && <Kbd keys={kbd} />}{old}
      </button>
    );
  }
  return (
    <label className={`side-find side-find-input${className ? ` ${className}` : ''}`}>
      <Icon.Search size={14} />
      {old}
      <input ref={input} className={swap.trim() || undefined} value={value} placeholder={placeholder} aria-label={label} aria-keyshortcuts={keyshortcuts} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
      {value && <button type="button" className="side-find-clear" aria-label={t('misc.find.clear')} onClick={() => { onChange(''); input.current?.focus(); }}><Icon.Close size={12} /></button>}
      {kbd && <Kbd keys={kbd} />}
    </label>
  );
}
