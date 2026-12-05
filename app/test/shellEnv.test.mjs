// Finder 에서 연 앱은 ~/.zshrc 등의 export 를 받지 못합니다. 로그인 셸에서 AI 로그인·연결 변수만 골라 자식 Claude·Codex 에 넘기는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickShellEnv } from '../electron/ai/locate.mjs';

test('로그인 셸 출력에서 표지 뒤의 AI 로그인·연결 변수만 고름(설정 파일이 찍은 잡음·다른 변수·상위 세션 표지는 버림)', () => {
  const out = 'oh-my-zsh 안내\n__OHABOUT_SHELL_ENV__\nPATH=/x\0HOME=/h\0ANTHROPIC_API_KEY=sk-1\0ANTHROPIC_BASE_URL=https://gw\0CLAUDE_CONFIG_DIR=/c\0CLAUDECODE=1\0CLAUDE_CODE_SESSION_ID=s\0AWS_PROFILE=p\0HTTPS_PROXY=http://proxy\0NODE_EXTRA_CA_CERTS=/ca.pem\0SECRET_TOKEN=x\0';
  assert.deepEqual(pickShellEnv(out), {
    ANTHROPIC_API_KEY: 'sk-1', ANTHROPIC_BASE_URL: 'https://gw', CLAUDE_CONFIG_DIR: '/c', AWS_PROFILE: 'p', HTTPS_PROXY: 'http://proxy', NODE_EXTRA_CA_CERTS: '/ca.pem',
  });
});

test('env -0 을 못 쓰는 셸이면 줄로 나뉜 출력도 읽고, 표지가 없으면(셸이 실패) 아무것도 받지 않음', () => {
  assert.deepEqual(pickShellEnv('__OHABOUT_SHELL_ENV__\nCLAUDE_CODE_USE_BEDROCK=1\nFOO=1\n'), { CLAUDE_CODE_USE_BEDROCK: '1' });
  assert.deepEqual(pickShellEnv('ANTHROPIC_API_KEY=sk-1'), {});
  assert.deepEqual(pickShellEnv(''), {});
});
