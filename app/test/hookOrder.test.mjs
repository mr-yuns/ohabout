// 훅이 이른 반환 뒤에 있으면, 불러오는 중이던 화면이 내용을 그리는 순간 훅의 수가 달라져 React 가 그 화면을 통째로 내려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 들여쓰기 두 칸(컴포넌트의 바로 안쪽) 줄만 봐요: 돌아가는 줄 뒤에 나오는 훅 */
export function lateHooks(source) {
  const found = [];
  let out = 0;
  source.split('\n').forEach((line, i) => {
    if (/^[^\s)}\]/]/.test(line)) out = 0; // 다음 함수
    if (/^ {2}(?:if \(.*\) return\b|return\b)/.test(line)) out ||= i + 1;
    else if (out && /^ {2}(?:(?:const|let) .*= )?(?:React\.)?use[A-Z]\w*\(/.test(line)) found.push(i + 1);
  });
  return found;
}

test('훅은 돌아가는 줄보다 앞에 있어요(Mac·폰 화면 모두)', () => {
  assert.deepEqual(lateHooks('function A() {\n  if (!x) return null;\n  const [a] = useState(0);\n  return <p />;\n}'), [3]);
  assert.deepEqual(lateHooks('function A() {\n  const [a] = useState(0);\n  if (!x) return null;\n}\nfunction B() {\n  useEffect(() => {}, []);\n}'), []);
  const bad = [];
  for (const dir of ['../src', '../../mobile/src']) {
    const root = fileURLToPath(new URL(dir, import.meta.url));
    for (const file of readdirSync(root, { recursive: true })) {
      if (/\.jsx?$/.test(file)) for (const line of lateHooks(readFileSync(`${root}/${file}`, 'utf8'))) bad.push(`${dir}/${file}:${line}`);
    }
  }
  assert.deepEqual(bad, []);
});
