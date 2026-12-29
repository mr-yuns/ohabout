// 워크스페이스 이름을 문장에 넣는 말. 이름이 이미 "워크스페이스"(영어 workspace)로 끝나면 같은 말을 겹치지 않아요: ‘전체 워크스페이스’를 · ‘디자인’ 워크스페이스를.
// 어느 쪽이든 "워크스페이스"로 끝나 뒤의 조사(를·에·로)는 같아요.
const said = (name) => /(?:워크스페이스|workspaces?)$/i.test(String(name ?? '').trim());
/** 한국어: shown 은 따옴표까지 넣은 이름(없으면 이름 그대로) */
export const koSpace = (name, shown = name) => (said(name) ? `${shown}` : `${shown} 워크스페이스`);
/** English: 'the workspace "Design"' · '"Design workspace"' */
export const enSpace = (name) => (said(name) ? `"${name}"` : `the workspace "${name}"`);
/** English, name first: 'the Design workspace' · 'Design workspace' */
export const enNamed = (name, shown = name) => (said(name) ? `${shown}` : `the ${shown} workspace`);
