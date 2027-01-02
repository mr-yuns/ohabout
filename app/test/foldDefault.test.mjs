// 에이전트 대화의 생각·명령·고친 내용 줄은 보기 방식(간단히·자세히)과 상관없이 닫힌 채(>) 시작해요(2026-12-16 소유자: 열린 채 쌓이면 보기 어려움).
// 자세히 보기는 묶지 않고 도구마다 한 줄씩 보일 뿐 줄을 펼치지 않아요. 폰(mobile/src/ui/AiSteps.jsx Step)도 같아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Mac: 생각·고친 내용 줄은 자세히 보기에서도 처음에 펼치지 않음', () => {
  const parts = src('src/components/AiParts.jsx');
  const think = parts.slice(parts.indexOf('const ThinkingPart = memo('), parts.indexOf('const ThinkingPart = memo(') + 900);
  assert.match(think, /<Fold k=\{k\} match=\{useFound\(p\)\} className="part-think"/);
  assert.doesNotMatch(think, /initial=/);
  assert.doesNotMatch(parts, /initial=\{verbose/, '보기 방식으로 줄을 펼치지 않음');
  // 기다리는 승인은 접는 줄이 아니라 카드라 무엇을 허용하는지가 늘 보임(접힌 줄이 남으면 [끝까지 보기]가 먼저: approvalView 시험)
  const ask = src('src/components/ApprovalAsk.jsx');
  assert.match(parts, /<ApprovalAsk /);
  assert.match(ask, /<div ref=\{read\.box\} className="pm-scroll" tabIndex=\{-1\}>[\s\S]*?<AskBody v=\{v\} \/>/);
  assert.doesNotMatch(ask, /<Fold\b|<details/);
});

test('폰: 단계 줄은 자세히 보기에서도 닫힌 채 시작(펼친 모양은 StepsOpen 과, 도는 동안 내가 펼친 줄의 기억으로만)', () => {
  const steps = src('../mobile/src/ui/AiSteps.jsx');
  assert.match(steps, /const \[own, set\] = useState\(\(\) => \(\(initial \|\| openAll\) && !!\(kids \|\| body\)\) \|\| opened\.has\(stepName\(memo, p\)\)\);\n  const open = own \|\| found;/, '내가 펼친 것(own) 말고는 대화 안 찾기로 그 말이 든 줄(found)만 펼쳐요');
  assert.doesNotMatch(steps, /initial \|\| verbose/);
  assert.doesNotMatch(src('../mobile/src/ui/AiSteps.jsx').split('export const StepsOpen')[0], /StepsOpen\.Provider/);
});
