import { t } from '../core/i18n/index.mjs';
// 에이전트 플랫폼 목록: Orca(stablyai/orca)가 연결하는 CLI 에이전트를 같은 이름·명령으로 둡니다. Mac 앱의 메인 프로세스와 화면이 함께 씁니다(순수 자료, Electron·node 를 쓰지 않음).
// 모두 사용자 Mac 에 설치·로그인된 CLI 를 그대로 씁니다(API 키를 받지 않음).
//   connect 'native'   : ohabout 이 플랫폼 전용 통로로 대화 화면에 그립니다(Claude Code: Agent SDK, Codex: app-server).
//   connect 'acp'      : Agent Client Protocol 로 대화 화면에 그립니다. CLI 를 백그라운드로 띄워 표준 입출력으로 구조화된 메시지만 주고받습니다(셸·터미널 창 없음).
//                        acp.args·acp.env 는 Orca 의 ACP 실행 명세(src/main/acp/launch/acp-launch-registry.ts 등)와 같습니다.
//   connect 'terminal' : ACP 를 내지 않는 CLI. Orca 처럼 그 폴더에서 터미널 탭으로 엽니다.
// cmd 는 설치 확인과 실행에 쓰는 실행 파일 이름, aliases 는 다른 이름으로 설치된 경우입니다.
// launch 는 터미널로 열 때의 명령(없으면 cmd). 아이콘은 화면(src/lib/agentCatalog.js)이 붙입니다.

const acp = (args, env = {}) => ({ args, env });
// 안전 실행(ai/isolation.mjs) 칸: auth(임시 홈에 복사할 로그인 정보), read(더 읽을 경로), link(임시 홈 같은 자리에 둘 읽기 전용 링크), exec(더 실행할 파일), env(덮어쓸 변수, $HOME 은 임시 홈·$TMP 는 임시 폴더·$SHORT 는 이 실행만 쓰는 짧은 폴더로, 쓰기와 그 안의 유닉스 소켓만 열려요), pass(바깥에서 넘길 변수 이름, 끝 * 는 앞부분), mach(더 열 서비스, 'keychain' 은 키체인), net(더 열 연결, 'localhost')
// launch(있을 때만): 셸 런처가 같은 폴더의 번들 런타임으로 스크립트를 띄우는 CLI 를 셸 없이 띄울 힌트 { runtime, entry, flags, env, exec }. 이름은 런처의 실제 폴더 기준 파일 이름 하나(경로·판 이름 없음). 확인은 isolation.mjs hintedLauncher.
const iso = ({ auth = [], read = [], link = [], exec = [], execDirs = [], env = {}, pass = [], mach = [], net = [], launch = null } = {}) => ({ auth, read, link, exec, execDirs, env, pass, mach, net, ...(launch ? { launch } : {}) });
// 로그인 파일 하나(없어도 실행은 해 보고, 플랫폼이 로그인이 필요하다고 알림). 이 Mac 에서 확인하지 않은 플랫폼은 공개 자료의 기본 위치예요.
// 터미널로 여는 CLI 는 봇·일회용 실행에 쓰이지 않아 격리 칸이 비어 있어요(안전 실행으로 띄우지 않음).
const TERMINAL_ISO = Object.freeze({ auth: [], read: [], link: [], exec: [], execDirs: [], env: {}, pass: [], mach: [], net: [], none: true });
const file = (from, more = {}) => ({ from, optional: true, ...more });

export const AGENT_PLATFORMS = [
  { id: 'claude', label: 'Claude Code', maker: 'Anthropic', cmd: 'claude', homepage: 'https://code.claude.com/docs', connect: 'native', login: 'claude',
    // 로그인은 키체인(Claude Code-credentials)에 있어요. 격리 안에서는 키체인을 찾지 못해 Claude Code 가 설정 폴더의 .credentials.json 을 대신 읽어요.
    // 그래서 접근 토큰과 만료 시각만(갱신 토큰·MCP 서버 토큰은 빼고) 임시 홈의 파일로 옮겨요. 갱신 토큰이 없어 격리 안에서 갱신하지 못하고,
    // 원래 로그인을 바꿀 길도 없어요(돌려놓지 않음). 토큰이 끝났으면(expires) 실행 전에 "한 번 실행하면 갱신돼요"로 끝내요(Claude Code 를 한 번 쓰면 갱신돼요).
    isolation: iso({ auth: [{ keychain: { service: 'Claude Code-credentials', account: '$USER' }, to: '.claude/.credentials.json', pick: ['claudeAiOauth.accessToken', 'claudeAiOauth.expiresAt', 'claudeAiOauth.scopes', 'claudeAiOauth.subscriptionType', 'claudeAiOauth.rateLimitTier'], expires: 'claudeAiOauth.expiresAt' }], env: { CLAUDE_CODE_TMPDIR: '$TMP' }, pass: ['ANTHROPIC_*', 'CLAUDE_CODE_USE_*', 'CLAUDE_CODE_OAUTH_TOKEN', 'AWS_REGION', 'AWS_PROFILE', 'CLOUD_ML_REGION'] }) },
  { id: 'codex', label: 'Codex', maker: 'OpenAI', cmd: 'codex', homepage: 'https://github.com/openai/codex', connect: 'native', login: 'codex login',
    // 로그인 파일(auth.json)만 임시 CODEX_HOME 에 옮겨요(config.toml·지난 세션·MCP 는 옮기지 않음). 갱신 토큰이 바뀌면(OpenAI 는 갱신 때 바꿈)
    // 원본 토큰과 새 토큰의 JWT 표지(sub·email·ChatGPT 계정·사용자 id)가 같을 때만 원본의 토큰 칸만 바꿔요(API 키·auth_mode·계정 칸은 그대로).
    isolation: iso({ auth: [{ from: '~/.codex/auth.json', to: '.codex/auth.json', rotate: 'tokens.refresh_token',
      // last_refresh(갱신 시각)는 격리 안에서 넣은 값을 받지 않고 앱이 지금 시각으로 넣어요(stamp).
      sync: { fields: ['tokens.id_token', 'tokens.access_token', 'tokens.refresh_token'], stamp: 'last_refresh',
        identity: { jwt: ['tokens.id_token', 'tokens.access_token'], claims: [['sub'], ['email'], ['https://api.openai.com/auth', 'chatgpt_account_id'], ['https://api.openai.com/auth', 'chatgpt_user_id'], ['https://api.openai.com/profile', 'email']] } } }], env: { CODEX_HOME: '$HOME/.codex' }, pass: ['OPENAI_*', 'AZURE_OPENAI_*'] }) },
  // ── 앱 대화(ACP)
  { id: 'cursor', label: 'Cursor', maker: 'Cursor', cmd: 'cursor-agent', homepage: 'https://cursor.com/cli', connect: 'acp', acp: acp(['--disable-auto-update', 'acp']), login: 'cursor-agent login',
    // cursor-agent 는 bash 런처가 같은 폴더의 번들 node 로 index.js 를 띄워요(exec "$SCRIPT_DIR/node" --disable-sigusr1 --use-system-ca "$SCRIPT_DIR/index.js"). launch 힌트로 셸 없이 띄우고,
    // 읽기·찾기 도구가 쓰는 번들 rg 만 실행을 열어요(cursor-askpass 등 나머지는 열지 않음).
    // 로그인은 키체인(account cursor-user, 접근·갱신 토큰)에만 있어요. 두 항목을 같은 임시 키체인 하나에 넣어요(로그인 상태는 두 토큰이 다 있어야 됨).
    // 토큰 모양·계정 표지를 확인하기 전이라 돌려놓지 않아요(sync 없음). 임시 키체인은 실행 뒤 읽지 않아요(Antigravity 칸과 같은 까닭).
    // 그래서 격리 안에서 갱신하지 않게, 접근 토큰(JWT)이 15분보다 적게 남았으면 실행하지 않아요(expiry; cursor-agent 는 5분 안 남으면 갱신해요).
    // 일꾼 프로세스 소켓은 CURSOR_DATA_DIR/projects → CURSOR_DATA_DIR → $TMPDIR/.cursor 가운데 83자 이하인 곳에 두고, 다 길면 /tmp/.cursor 로 물러나요.
    // 임시 홈·임시 폴더는 그보다 길어 짧은 폴더($SHORT)를 데이터 폴더로 줘요(/tmp/.cursor 는 열지 않음).
    isolation: iso({
      // 설정은 cursor-agent 가 읽는 자리(CURSOR_CONFIG_DIR → XDG_CONFIG_HOME/cursor → ~/.cursor; 격리 안에서는 XDG_CONFIG_HOME/cursor)로,
      // 모델 선택과 개인정보 모드(privacyCache)만 옮겨요. 승인 방식·샌드박스·권한 목록·계정 정보는 옮기지 않아요.
      auth: [file('~/.cursor/cli-config.json', { to: '.config/cursor/cli-config.json', pick: ['model', 'selectedModel', 'privacyCache'] }),
        { keychain: { service: 'cursor-access-token', account: 'cursor-user' }, store: 'keychain', to: 'Library/Keychains/login.keychain-db', expiry: { jwt: '', minSec: 900 } },
        { keychain: { service: 'cursor-refresh-token', account: 'cursor-user' }, store: 'keychain', to: 'Library/Keychains/login.keychain-db' }],
      launch: { runtime: 'node', entry: 'index.js', flags: ['--disable-sigusr1', '--use-system-ca'], env: { CURSOR_INVOKED_AS: 'cursor-agent' }, exec: ['rg'] },
      env: { CURSOR_DATA_DIR: '$SHORT' }, mach: ['keychain'], exec: ['/usr/bin/security'], pass: ['CURSOR_API_KEY'] }) },
  { id: 'copilot', label: 'GitHub Copilot', maker: 'GitHub', cmd: 'copilot', homepage: 'https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli', connect: 'acp', acp: acp(['--acp']), login: 'copilot', isolation: iso({ auth: [file('~/.copilot/config.json')], pass: ['GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_*'] }) },
  { id: 'gemini', label: 'Gemini CLI', maker: 'Google', cmd: 'gemini', homepage: 'https://github.com/google-gemini/gemini-cli', connect: 'acp', acp: acp(['--experimental-acp']), login: 'gemini', isolation: iso({ auth: [file('~/.gemini/oauth_creds.json'), file('~/.gemini/google_accounts.json')], pass: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_GENAI_USE_VERTEXAI'] }) },
  { id: 'antigravity', label: 'Antigravity', maker: 'Google', cmd: 'agy', homepage: 'https://antigravity.google/docs/getting-started?tab=cli', connect: 'acp', acp: acp(['acp'], { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }), login: 'agy',
    // 로그인은 키체인(go-keyring, security 명령)에만 있어요. 그 항목 하나만 든 임시 키체인을 임시 홈에 두고 security 실행·키체인 서비스를 열어요.
    // 자기 언어 서버와 localhost 로 이야기해 localhost 연결도 열어요.
    // Google 은 갱신 때 갱신 토큰을 바꾸지 않고, Antigravity 는 갱신한 토큰을 저장하지도 않아요(이 Mac 에서 확인). 돌려놓지 않아요.
    // 임시 키체인은 실행 뒤 읽지 않아요(security 가 경로의 링크를 따라가 격리 밖을 읽을 수 있어서, 2b 재검토 A). 그래서 갱신 토큰 바뀜 알림(rotate)도 없어요.
    isolation: iso({ auth: [{ keychain: { service: 'gemini', account: 'antigravity' }, store: 'keychain', to: 'Library/Keychains/login.keychain-db', format: 'go-keyring' }], mach: ['keychain'], exec: ['/usr/bin/security'], net: ['localhost'] }) },
  { id: 'grok', label: 'Grok', maker: 'xAI', cmd: 'grok', homepage: 'https://x.ai/cli', connect: 'acp', acp: acp(['agent', 'stdio']), login: 'grok login',
    // 로그인은 ~/.grok/auth.json 에 있어요(grok 1.0.104, 이 Mac 에서 확인: 이 파일만 있는 임시 홈에서 session/new 가 됨). 맨 위 키가 `https://auth.x.ai::<계정 id>` 라 '*' 로 가리켜요.
    // 접근 토큰(key, JWT)은 6시간이라 격리 안에서 갱신될 수 있어요. JWT 의 계정 표지(sub·principal_id·team_id)가 같을 때만 토큰 칸을 원본에 돌려놓아요.
    // grok 2.x(2.0.21, 이 Mac 에서 확인)는 세션마다 백그라운드 서비스를 띄워요:
    // - 소켓은 기본이 ~/.grok/agent-host/daemon-<pid>.sock 인데 임시 홈에서는 104바이트(SUN_LEN)를 넘어 GROK_AGENT_HOST_SOCKET 으로 짧은 폴더에 둬요.
    // - 그 서비스는 grok 이 ~/.grok/runtime/<해시>/node 에 풀어 둔 Node 로 돌아요. 임시 홈에 새로 풀면 실행이 막혀서(임시 홈은 쓰기만, 실행 금지),
    //   원래 ~/.grok/runtime 을 읽기·실행 전용으로 이어 둬요. 새 판이 런타임을 새로 풀어야 하면 grok 을 한 번 그냥 실행해 두면 돼요.
    // - 서비스를 감시하는 짧은 셸 스크립트(/bin/sh → macOS 에서는 /bin/bash)가 env·cat·sleep·rm 을 써서, Grok 에만 이 다섯 개를 실행 허용으로 더해요
    //   (2026-12-16 소유자 결정). 파일 읽기·쓰기 범위와 HTTPS 전용 네트워크는 다른 플랫폼과 같아요.
    isolation: iso({ auth: [file('~/.grok/auth.json', { rotate: '*.refresh_token',
      sync: { fields: ['*.key', '*.refresh_token', '*.expires_at', '*.create_time'], identity: { jwt: ['*.key'], claims: [['sub'], ['principal_id'], ['team_id']] } } })],
      read: ['~/.grok/runtime'], link: ['~/.grok/runtime'], execDirs: ['~/.grok/runtime'], exec: ['/bin/sh', '/bin/bash', '/usr/bin/env', '/bin/cat', '/bin/sleep', '/bin/rm'],
      env: { GROK_AGENT_HOST_SOCKET: '$SHORT/agent-host.sock' }, pass: ['GROK_API_KEY', 'XAI_API_KEY'] }) },
  { id: 'opencode', label: 'OpenCode', maker: 'SST', cmd: 'opencode', homepage: 'https://opencode.ai/docs/cli/', connect: 'acp', acp: acp(['acp'], { OPENCODE_CLIENT: 'acp', OPENCODE_ENABLE_QUESTION_TOOL: 'false' }), login: 'opencode auth login', isolation: iso({ auth: [file('~/.local/share/opencode/auth.json')], pass: ['OPENCODE_*', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] }) },
  { id: 'opencode2', label: 'OpenCode 2', maker: 'SST', cmd: 'opencode2', homepage: 'https://opencode.ai/v2/docs/', connect: 'acp', acp: acp(['acp'], { OPENCODE_CLIENT: 'acp', OPENCODE_ENABLE_QUESTION_TOOL: 'false' }), login: 'opencode2 auth login', isolation: iso({ auth: [file('~/.local/share/opencode/auth.json')], pass: ['OPENCODE_*', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] }) },
  { id: 'qwen-code', label: 'Qwen Code', maker: 'Alibaba', cmd: 'qwen', homepage: 'https://github.com/QwenLM/qwen-code', connect: 'acp', acp: acp(['--acp']), login: 'qwen', isolation: iso({ auth: [file('~/.qwen/oauth_creds.json'), file('~/.qwen/settings.json')], pass: ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_MODEL'] }) },
  { id: 'kimi', label: 'Kimi Code', maker: 'Moonshot AI', cmd: 'kimi', aliases: ['kimi-code'], homepage: 'https://www.kimi.com/code/docs/en/kimi-code-cli/getting-started.html', connect: 'acp', acp: acp(['acp'], { KIMI_CODE_NO_AUTO_UPDATE: '1' }), login: 'kimi', isolation: iso({ auth: [file('~/.kimi/credentials/kimi-code.json'), file('~/.kimi/config.toml')], pass: ['KIMI_API_KEY', 'MOONSHOT_API_KEY'] }) },
  { id: 'droid', label: 'Droid', maker: 'Factory', cmd: 'droid', homepage: 'https://docs.factory.ai/cli/getting-started/quickstart', connect: 'acp', acp: acp(['exec', '--output-format', 'acp'], { DROID_DISABLE_AUTO_UPDATE: 'true', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' }), login: 'droid', isolation: iso({ auth: [file('~/.factory/auth.json')], pass: ['FACTORY_API_KEY'] }) },
  { id: 'kiro', label: 'Kiro', maker: 'AWS', cmd: 'kiro-cli', homepage: 'https://kiro.dev/docs/cli/', connect: 'acp', acp: acp(['acp', '--agent-engine', 'v3', '--auth-method', 'cli']), login: 'kiro-cli login',
    // 로그인은 sqlite 의 auth_kv 표(+ 요청에 쓰는 프로필 줄, 표 판 기록)만 옮겨요(지난 대화 표는 모양만 있고 줄은 옮기지 않음). v3 엔진은 앱 데이터의 node·kas 번들로 돌아요.
    isolation: iso({
      // 갱신은 접근 토큰만 바꿔요(이 Mac 에서 확인: 갱신 토큰 그대로). 토큰이 불투명해 계정을 확인할 수 없어 돌려놓지 않고, 갱신 토큰이 바뀌면 알려요.
      auth: [{ from: '~/Library/Application Support/kiro-cli/data.sqlite3', kind: 'sqlite', tables: { auth_kv: null, state: ['api.codewhisperer.profile'], migrations: null, extracted_kas_versions: null }, key: 'key', rotate: { table: 'auth_kv', key: 'kirocli:social:token', path: 'refresh_token' } }],
      // kiro-cli 3.10 부터는 판마다 runtime/<판-해시>/ 에 node·kas 를 풀어 둬요(이 Mac 에서 확인). 원래 홈의 그 폴더를 읽기·실행 전용으로 이어 둬요.
      // 새 판이 아직 풀어 두지 않았으면 kiro-cli 를 한 번 그냥 실행하면 풀려요(임시 홈에 풀면 실행이 막혀요).
      read: ['~/Library/Application Support/kiro-cli/node', '~/Library/Application Support/kiro-cli/node.sha256', '~/Library/Application Support/kiro-cli/kas', '~/Library/Application Support/kiro-cli/runtime'],
      link: ['~/Library/Application Support/kiro-cli/node', '~/Library/Application Support/kiro-cli/node.sha256', '~/Library/Application Support/kiro-cli/kas', '~/Library/Application Support/kiro-cli/runtime'],
      exec: ['~/Library/Application Support/kiro-cli/node'], execDirs: ['~/Library/Application Support/kiro-cli/runtime'],
    }) },
  { id: 'goose', label: 'Goose', maker: 'Block', cmd: 'goose', homepage: 'https://goose-docs.ai/docs/quickstart/', connect: 'acp', acp: acp(['acp']), login: 'goose configure', isolation: iso({ auth: [file('~/.config/goose/config.yaml'), file('~/.config/goose/secrets.yaml')], pass: ['GOOSE_*', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] }) },
  { id: 'aug', label: 'Auggie', maker: 'Augment', cmd: 'auggie', homepage: 'https://docs.augmentcode.com/cli/overview', connect: 'acp', acp: acp(['--acp']), login: 'auggie login', isolation: iso({ auth: [file('~/.augment/session.json')], pass: ['AUGMENT_SESSION_AUTH'] }) },
  { id: 'cline', label: 'Cline', maker: 'Cline', cmd: 'cline', homepage: 'https://docs.cline.bot/cline-cli/overview', connect: 'acp', acp: acp(['--acp'], { CLINE_SESSION_BACKEND_MODE: 'local' }), login: 'cline auth', isolation: iso({ auth: [file('~/.cline/data/secrets.json'), file('~/.cline/data/globalState.json')], pass: ['CLINE_*'] }) },
  { id: 'kilo', label: 'Kilocode', maker: 'Kilo', cmd: 'kilo', homepage: 'https://kilo.ai/docs/cli', connect: 'acp', acp: acp(['acp'], { KILO_ENABLE_QUESTION_TOOL: 'false' }), login: 'kilo auth login', isolation: iso({ auth: [file('~/.local/share/kilo/auth.json')], pass: ['KILO_*'] }) },
  { id: 'hermes', label: 'Hermes', maker: 'Nous Research', cmd: 'hermes', homepage: 'https://hermes-agent.nousresearch.com/docs/', connect: 'acp', acp: acp(['acp']), login: 'hermes', isolation: iso({ auth: [file('~/.hermes/auth.json'), file('~/.hermes/.env')], pass: ['NOUS_API_KEY', 'OPENROUTER_API_KEY'] }) },
  { id: 'devin', label: 'Devin', maker: 'Cognition', cmd: 'devin', homepage: 'https://devin.ai/cli', connect: 'acp', acp: acp(['acp', '--process-model', 'in-process']), login: 'devin login', isolation: iso({ auth: [file('~/.config/devin/credentials.json')], pass: ['DEVIN_API_KEY'] }) },
  { id: 'codebuddy', label: 'CodeBuddy', maker: 'Tencent', cmd: 'codebuddy', aliases: ['cbc'], homepage: 'https://www.codebuddy.ai/cli', connect: 'acp', acp: acp(['--acp']), login: 'codebuddy', isolation: iso({ auth: [file('~/.codebuddy/.credentials.json')], pass: ['CODEBUDDY_API_KEY'] }) },
  { id: 'mimo-code', label: 'MiMo Code', maker: 'Xiaomi', cmd: 'mimo', homepage: 'https://mimo.xiaomi.com/coder', connect: 'acp', acp: acp(['acp'], { MIMOCODE_ENABLE_QUESTION_TOOL: 'false' }), login: 'mimo auth login', isolation: iso({ auth: [file('~/.local/share/mimo/auth.json')], pass: ['MIMO_*', 'XIAOMI_API_KEY'] }) },
  { id: 'omp', label: 'OMP', maker: 'omp.sh', cmd: 'omp', homepage: 'https://omp.sh', connect: 'acp', acp: acp(['acp'], { PI_NO_PTY: '1' }), login: 'omp', isolation: iso({ auth: [file('~/.omp/agent/auth.json')], pass: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] }) },
  // ── 터미널로 여는 CLI(ACP 없음)
  { id: 'amp', label: 'Amp', maker: 'Sourcegraph', cmd: 'amp', homepage: 'https://ampcode.com/manual#install', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'aider', label: 'Aider', maker: 'Aider', cmd: 'aider', homepage: 'https://aider.chat/docs/', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'crush', label: 'Charm', maker: 'Charm', cmd: 'crush', homepage: 'https://github.com/charmbracelet/crush', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'continue', label: 'Continue', maker: 'Continue', cmd: 'cn', homepage: 'https://docs.continue.dev/cli/quickstart', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'mistral-vibe', label: 'Mistral Vibe', maker: 'Mistral', cmd: 'vibe', aliases: ['mistral-vibe'], homepage: 'https://github.com/mistralai/mistral-vibe', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'rovo', label: 'Rovo Dev', maker: 'Atlassian', cmd: 'acli', launch: 'acli rovodev run', homepage: 'https://support.atlassian.com/rovo/docs/install-and-run-rovo-dev-cli-on-your-device/', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'pi', label: 'Pi', maker: 'pi.dev', cmd: 'pi', homepage: 'https://pi.dev', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'openclaude', label: 'OpenClaude', maker: 'Gitlawb', cmd: 'openclaude', homepage: 'https://openclaude.gitlawb.com/', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'qoder', label: 'Qoder CLI', maker: 'Qoder', cmd: 'qodercli', aliases: ['qoder'], homepage: 'https://docs.qoder.com/cli/overview', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'qoder-cn', label: 'Qoder CLI China', maker: 'Qoder', cmd: 'qoderclicn', aliases: ['qodercn'], homepage: 'https://docs.qoder.cn/cli/overview', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'trae', label: 'Trae', maker: 'ByteDance', cmd: 'traecli', homepage: 'https://docs.trae.cn/cli_get-started-with-trae-cli', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'codebuff', label: 'Codebuff', maker: 'Codebuff', cmd: 'codebuff', homepage: 'https://www.codebuff.com/docs/help/quick-start', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'freebuff', label: 'Freebuff', maker: 'Codebuff', cmd: 'freebuff', homepage: 'https://freebuff.com/cli', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'command-code', label: 'Command Code', maker: 'Command Code', cmd: 'command-code', launch: 'command-code --trust', homepage: 'https://commandcode.ai/docs/quickstart', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'autohand', label: 'Autohand Code', maker: 'Autohand', cmd: 'autohand', homepage: 'https://github.com/autohandai/code-cli', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'ante', label: 'Ante', maker: 'Antigma Labs', cmd: 'ante', homepage: 'https://github.com/AntigmaLabs/ante-preview', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'muse', label: 'Muse', maker: 'Meta', cmd: 'muse', launch: 'muse --trust-workspace', homepage: 'https://dev.meta.ai/docs/muse-code', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'zcode', label: 'ZCode', maker: 'Z.ai', cmd: 'zcode', homepage: 'https://zcode.z.ai/en/docs', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'dsh', label: 'DeepSeek Harness', maker: 'DeepSeek', cmd: 'dsh-tui', aliases: ['dst'], launch: 'dsh-tui .', homepage: 'https://github.com/ccch1mneyyy/dsh-TUI#quick-start', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'prime-agent', label: 'Prime Agent', maker: 'Prime Intellect', cmd: 'prime-agent', homepage: 'https://github.com/PrimeIntellect-ai/prime-agent', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'openclaw', label: 'OpenClaw', maker: 'OpenClaw', cmd: 'openclaw', homepage: 'https://github.com/openclaw/openclaw', connect: 'terminal', isolation: TERMINAL_ISO },
  { id: 'jcode', label: 'Jcode', maker: 'Jcode', cmd: 'jcode', homepage: 'https://github.com/1jehuang/jcode', connect: 'terminal', isolation: TERMINAL_ISO },
];

// 작업 기억 진입 방법(docs/ACP.md "작업 공간의 git과 작업 기억 파일"). 저장소를 덜 건드리는 방법부터 골라요.
//   parent  : 저장소 밖 상위 폴더(작업 공간 폴더 room-N)에 진입 파일. 그 폴더에서 위로 올라가며 지침을 읽는 플랫폼
//   config  : 설정·실행 인자로 파일을 가리킴(저장소에 파일을 두지 않음). 실행마다 따로 줄 수 있는 칸을 확인한 플랫폼이 아직 없어 지금은 쓰지 않아요.
//   exclude : 저장소 안 진입 파일 + 공통 info/exclude 묶음(이름을 추적하지 않음·원래 체크아웃에 없음·worktree 모드일 때만)
//   prompt  : 세션 첫 차례(와 작업 기억이 바뀐 뒤 차례)에 프롬프트로 넣기. direct 모드·조건이 안 될 때·확인하지 못한 플랫폼
// proof: 'live'(이 Mac 의 실제 CLI 로 확인) · 'docs'(공식 문서) · ''(확인 못 함 → prompt)
const entry = (method, name = '', proof = '') => Object.freeze({ method, name, proof });
const MEMORY_ENTRY = {
  // Claude Code 는 cwd 에서 위로 / 직전까지 CLAUDE.md 를 읽어요(code.claude.com/docs memory). worktree(room-N/repo)의 부모 room-N/CLAUDE.md.
  claude: entry('parent', 'CLAUDE.md', 'docs'),
  // Codex 는 프로젝트 루트(.git)에서 cwd 까지만 AGENTS.md 를 읽고, 파일 경로를 가리키는 칸은 기본 지침을 바꾸는 model_instructions_file 뿐이에요(0.172 실행 파일·config-reference).
  codex: entry('exclude', 'AGENTS.md', 'docs'),
  // kiro-cli 3.6.1: 저장소의 .kiro/steering/*.md 를 읽어요(이 Mac 에서 실제로 확인).
  kiro: entry('exclude', '.kiro/steering/ohabout-work.md', 'live'),
  // agy 1.5.20: 저장소 꼭대기의 GEMINI.md 를 읽어요(이 Mac 에서 실제로 확인).
  antigravity: entry('exclude', 'GEMINI.md', 'live'),
  // 공식 문서: 저장소 루트의 AGENTS.md 를 읽음
  copilot: entry('exclude', 'AGENTS.md', 'docs'),
  opencode: entry('exclude', 'AGENTS.md', 'docs'),
  opencode2: entry('exclude', 'AGENTS.md', 'docs'),
  droid: entry('exclude', 'AGENTS.md', 'docs'),
  goose: entry('exclude', 'AGENTS.md', 'docs'),
  aug: entry('exclude', 'AGENTS.md', 'docs'),
  cline: entry('exclude', 'AGENTS.md', 'docs'),
  // Gemini CLI 기본 지침 파일(.git 에서 멈춤)
  gemini: entry('exclude', 'GEMINI.md', 'docs'),
  // Devin 은 AGENTS.local.md 를 AGENTS.md 와 함께 읽어요(저장소의 AGENTS.md 를 가리지 않음).
  devin: entry('exclude', 'AGENTS.local.md', 'docs'),
  // CodeBuddy 는 실행 폴더에서 파일 시스템 루트 쪽으로 CODEBUDDY.md 를 찾아 올라가요.
  codebuddy: entry('parent', 'CODEBUDDY.md', 'docs'),
  // 확인하지 못함(prompt): hermes(하나만 읽어 저장소 AGENTS.md 를 가릴 수 있음), omp(우선 파일이 저장소 것을 가릴 수 있음), qwen-code(기본 이름 미확인),
  // cursor·grok·kimi·kilo·mimo-code(공식 문서에서 찾지 못함)
};
const PROMPT_ENTRY = entry('prompt');
for (const p of AGENT_PLATFORMS) p.memoryEntry = MEMORY_ENTRY[p.id] || PROMPT_ENTRY;

const BY_ID = new Map(AGENT_PLATFORMS.map((p) => [p.id, p]));

/** id 의 플랫폼(없으면 null) */
export const platformOf = (id) => BY_ID.get(String(id || '')) || null;
/** 대화 화면으로 쓰는 플랫폼인지(Claude·Codex·ACP) */
export const isChatPlatform = (id) => ['native', 'acp'].includes(platformOf(id)?.connect);
/** ACP 로 붙는 플랫폼인지 */
export const isAcpPlatform = (id) => platformOf(id)?.connect === 'acp';
/**
 * 에이전트 화면에서 하던 작업을 채널 작업 공간으로 이어 갈 수 있는 플랫폼인지(ai:homeSessions·ai:adoptSession, 작업 공간의 [기존 작업으로 열기]).
 * Claude·Codex 는 그 세션을 그대로 이어 가요. ACP 는 session/load(또는 resume)로 잇고, 못 하는 에이전트는 새 세션에 이전 대화를 넘겨요(orchestrator adoptedBlock).
 * 터미널로만 여는 CLI 는 에이전트 화면의 작업(세션 키)이 없어 아니에요.
 */
export const canContinueAgentTask = (id) => isChatPlatform(id);
/** 터미널로만 여는 플랫폼인지 */
export const isTerminalPlatform = (id) => platformOf(id)?.connect === 'terminal';
/** 대화 화면으로 쓰는 플랫폼 id 목록(정해 둔 순서) */
export const CHAT_PLATFORM_IDS = AGENT_PLATFORMS.filter((p) => p.connect !== 'terminal').map((p) => p.id);
/** ACP 플랫폼 id 목록 */
export const ACP_PLATFORM_IDS = AGENT_PLATFORMS.filter((p) => p.connect === 'acp').map((p) => p.id);
/** 알림·기록에 쓰는 짧은 AI 이름(Claude·Codex 는 'Claude'·'Codex', 그 밖은 플랫폼 이름). 모르는 id(constructor 등 포함)는 ''. */
export const shortAiName = (id) => (id === 'claude' ? 'Claude' : id === 'codex' ? 'Codex' : platformOf(id)?.label || '');
/** "고르지 않음"(그 플랫폼 설정을 따름)의 이름: 플랫폼이 주는 '기본'(Kiro 의 vibe 등)과 헷갈리지 않게 플랫폼 이름을 넣어요. 모든 메뉴·칩이 같은 말. */
// 플랫폼 설정을 그대로 따르는 칸의 이름: 칩·메뉴 폭이 좁아 잘리지 않게 플랫폼 이름 없이 '기본 설정'으로 통일해요(사용자 결정 2026-11-30).
export const followLabel = () => t('main.agentPlatforms.defaultSettings');
/** 플랫폼 이름(모르는 id 는 그대로) */
export const platformName = (id) => platformOf(id)?.label || String(id || '');
/** 안내 문장에 쓰는 CLI 이름: 이름이 이미 'CLI'로 끝나면 그대로("Gemini CLI CLI"가 되지 않게) */
export const cliName = (id) => { const l = platformName(id); return /\bCLI$/i.test(l) ? l : `${l} CLI`; };
/** 설치 확인에 쓰는 실행 파일 이름들 */
export const platformCommands = (id) => { const p = platformOf(id); return p ? [p.cmd, ...(p.aliases || [])] : []; };
/** 터미널로 열 때의 명령 */
export const platformLaunch = (id) => { const p = platformOf(id); return p ? (p.launch || p.cmd) : ''; };
