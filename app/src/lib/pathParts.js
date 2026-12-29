// 폴더 경로를 "앞쪽 경로"와 "마지막 폴더 이름"으로 나눕니다.
// 긴 경로는 앞쪽 경로만 말줄임하고 마지막 이름은 항상 보이게 합니다(direction: rtl 을 쓰지 않으려는 것).
export function pathParts(path) {
  const p = String(path || '');
  const trimmed = p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
  const i = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (i < 0) return { dir: '', base: trimmed };
  return { dir: trimmed.slice(0, i + 1), base: trimmed.slice(i + 1) };
}
