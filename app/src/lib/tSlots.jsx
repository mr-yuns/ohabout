// 번역한 문장 한 줄 속에 굵은 글·링크 같은 요소를 끼워 넣어요: 문장은 사전에 통째로 두고, 요소 자리는 자리표시자로 둬요.
// 사용: tSlots(t, 'chat.msg.replyTo', { name: <b>{who}</b> }) → ['', <b>…</b>, '에게 답장']
import React from 'react';

const mark = (name) => `${name}`;

export function tSlots(t, key, nodes, params = {}) {
  const marks = Object.fromEntries(Object.keys(nodes).map((k) => [k, mark(k)]));
  const text = String(t(key, { ...params, ...marks }));
  return text.split(/(\w+)/).map((part, i) => (i % 2 ? <React.Fragment key={i}>{nodes[part]}</React.Fragment> : part));
}
