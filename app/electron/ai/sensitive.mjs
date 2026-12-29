// 질문 조사 세션이 읽으면 안 되는 파일(비밀값이 들어 있기 쉬운 이름)을 가리는 곳입니다. 순수 함수만 둡니다.
// 남이 보낸 질문을 조사한 답은 방에 올라가므로, 이런 파일은 조사 세션에서 아예 읽지 못하게 막습니다.
//
// 목록은 여기 한 곳(SENSITIVE_FILES·SENSITIVE_DIRS·SENSITIVE_PATHS)에만 둡니다. 아래가 모두 이 목록에서 만들어집니다.
// - isSensitivePath / isSensitivePattern : 앱이 Read·Grep·Glob 호출을 판단할 때(대소문자 가리지 않음)
// - claudeDenyRules                       : Claude Code 의 읽기 거절 규칙(파일 읽기, 내용 찾기·파일 찾기 결과에서 빠짐)
// - codexDenyGlobs                        : Codex 샌드박스의 읽기 거절 패턴
// 한쪽에만 이름을 더해 서로 달라지는 일이 없게, 시험이 "목록의 모든 항목 × 모든 도구"를 돕니다.

// 파일 이름(어느 폴더에 있든). * 는 "/" 를 뺀 글자 여러 개입니다.
export const SENSITIVE_FILES = [
  // 환경 변수 파일
  '.env', '.env.*', '.env-*', '*.env', '.envrc', '.flaskenv', 'env.local', 'env.development', 'env.production', 'env.staging', 'env.test', 'local.settings.json',
  // 키·인증서·키 저장소
  '*.pem', '*.key', '*.der', '*.p8', '*.p12', '*.pfx', '*.jks', '*.keystore', '*.kdbx', '*.ovpn', '*.ppk', '*.asc', '*.gpg', '*.token',
  'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*', 'authorized_keys',
  // 자격 증명·로그인 설정
  '*credential*', '.npmrc', '.yarnrc.yml', '.netrc', '.pypirc', '.pgpass', '.my.cnf', '.git-credentials', '.htpasswd',
  '.dockercfg', '.dockerconfigjson', '.boto', '.s3cfg', '.vault-token', '*kubeconfig*',
  '*service-account*.json', '*service_account*.json', '*serviceaccount*.json', '*-adminsdk-*.json', '*-adminsdk.json',
  // 이름에 비밀값이라고 적힌 자료 파일(아래 SECRET_NAMED 에서 만들어 더합니다)
  // 인프라 상태·변수
  '*.tfvars', '*.tfvars.json', '*.tfstate', '*.tfstate.backup',
  // 브라우저의 쿠키·저장된 로그인(이름의 띄어쓰기는 도구마다 규칙 해석이 달라 ? 로 둡니다)
  'Cookies', 'Cookies-journal', 'Login?Data', 'Login?Data-journal', 'Login?Data?For?Account', 'Web?Data', 'cookies.sqlite', 'logins.json', 'key3.db', 'key4.db',
  // 셸 기록(명령에 든 비밀번호가 남습니다)
  '.bash_history', '.zsh_history', '.sh_history', '.psql_history', '.mysql_history', '.node_repl_history', '.python_history',
];

// 이름이 secret·token·password 인 "자료 파일"만 막습니다(token.ts, password.tsx 같은 소스 파일은 읽을 수 있어야 조사가 됩니다).
const DATA_EXT = ['txt', 'json', 'yml', 'yaml', 'toml', 'ini', 'conf', 'cfg', 'properties', 'xml', 'csv', 'dat', 'bak', 'enc', 'env', 'list'];
const SECRET_BASES = ['secret', 'secrets', 'token', 'tokens', 'password', 'passwords', 'passwd', 'creds', 'cred', 'apikey', 'apikeys', 'api_key', 'api_keys', 'api-key', 'api-keys', 'key', 'keyfile', 'private_key', 'private-key', 'auth'];
const SECRET_BARE_BASES = SECRET_BASES.filter(base => !['key', 'auth'].includes(base));
const SECRET_SUFFIXES = ['*.secret', '*.secrets', 'secret_key*', 'secret-key*'];
const SECRET_NAMED = [
  ...SECRET_BASES.flatMap((base) => [...(['key', 'auth'].includes(base) ? [] : [base]), ...DATA_EXT.map((ext) => `${base}.${ext}`)]),
  // app.secret.yml, db-secrets.json, values_secret.yaml
  ...DATA_EXT.flatMap((ext) => ['.', '-', '_'].flatMap((sep) => [`*${sep}secret.${ext}`, `*${sep}secrets.${ext}`])),
  ...SECRET_SUFFIXES,
];
SENSITIVE_FILES.push(...SECRET_NAMED);

// 폴더 이름(그 아래 전부)
export const SENSITIVE_DIRS = ['.ssh', '.aws', '.kube', '.gnupg', '.azure', '.gcloud', '.docker', '.vault', 'secrets', '.secrets',
  // 키체인 파일과 이 앱의 자료 폴더(로그인 토큰·열쇠, 보안 검토 4). 절대 경로로 물어도 isSensitivePath 가 알아봐요(띄어쓰기는 ? 로).
  'Library/Keychains', 'Library/Application?Support/ohabout', 'Library/Application?Support/협업방', '.config/ohabout*']; // hangul-ok: 옛 앱 자료 폴더 이름(dataDir.mjs OLD_DATA_DIR_NAME)

// 폴더와 파일을 함께 보는 경로
export const SENSITIVE_PATHS = ['.git/config', '.git/credentials', '.git/modules/*/config', '.git/modules/*/*/config',
  // 명령줄 도구의 로그인 토큰(gh 등)
  '.config/gh/hosts.yml', '.config/hub', '.config/glab-cli/config.yml'];

/** 작업 폴더 기준의 거절 패턴(모든 깊이). Claude 거절 규칙과 Codex 샌드박스가 그대로 씁니다. */
export const SENSITIVE_GLOBS = [
  ...SENSITIVE_FILES.map((name) => `**/${name}`),
  ...SENSITIVE_DIRS.map((dir) => `**/${dir}/**`),
  ...SENSITIVE_PATHS.map((path) => `**/${path}`),
];

// 패턴 하나를 정규식으로 바꿉니다. "**/" 는 아무 깊이, "/**" 는 그 아래 전부, "*" 는 "/" 를 뺀 글자들, "?" 는 한 글자.
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const rest = glob.slice(i);
    if (rest.startsWith('**/')) { re += '(?:.*/)?'; i += 2; }
    else if (rest === '/**') { re += '(?:/.*)?'; i += 2; } // 폴더 자신도 포함
    else if (glob[i] === '*') re += '[^/]*';
    else if (glob[i] === '?') re += '[^/]';
    else re += glob[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i'); // 대소문자를 가리지 않습니다(.ENV, Id_RSA).
}
const MATCHERS = SENSITIVE_GLOBS.map(globToRegExp);

/** 패턴 하나가 이름·경로에 맞는지(시험에서 목록과 규칙이 같은지 견줄 때도 씁니다). */
export function globMatches(glob, path) {
  return globToRegExp(glob).test(String(path || '').replace(/^\.?\/+/, ''));
}

/** 경로가 민감한 파일·폴더를 가리키는지 봅니다. 대소문자는 가리지 않습니다. */
export function isSensitivePath(path) {
  const clean = String(path || '').normalize('NFC').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.').join('/');
  if (!clean) return false;
  return MATCHERS.some((re) => re.test(clean));
}

/** 찾기 패턴(glob)이 민감한 파일을 겨냥하는지 봅니다: 패턴을 조각으로 나눠 이름 규칙에 맞는지 확인합니다. */
export function isSensitivePattern(pattern) {
  const text = String(pattern || '').replace(/^!/, '');
  if (!text) return false;
  // 중괄호 묶음({a,b})은 풀어서 하나씩 봅니다. 대괄호 한 글자([.]env, .[e]nv)는 그 글자로 봅니다.
  const plain = text.replace(/\[([^\]!^-])\]/g, '$1');
  const alts = new Set([plain]);
  const m = /\{([^{}]*)\}/.exec(plain);
  if (m) for (const part of m[1].split(',')) alts.add(plain.replace(m[0], part));
  for (const p of [...alts]) {
    // 별표·물음표는 아무 글자나 될 수 있으므로, 없앤 꼴과 한 글자로 채운 꼴을 모두 봅니다.
    // 물음표는 한 글자라, 이름에 올 수 있는 글자를 하나씩 넣어 봅니다(.en? → .env, *.p?m → *.pem).
    const filled = p.includes('?') ? [...'abcdefghijklmnopqrstuvwxyz0123456789._-'].map((ch) => p.replace(/\?/g, ch)) : [p];
    for (const f of filled) {
      for (const q of [f.replace(/\*+/g, ''), f.replace(/\*+/g, 'x')]) {
        if (isSensitivePath(q)) return true;
      }
    }
  }
  return false;
}

// 대소문자만 바꾼 이름(.ENV, Secrets.YML)도 걸리게, 글자마다 [eE] 꼴로 풀어 줍니다(밖의 도구는 대소문자를 가려 맞춥니다).
const foldCase = (glob) => glob.replace(/[a-z]/gi, (ch) => (ch.toLowerCase() === ch.toUpperCase() ? ch : `[${ch.toLowerCase()}${ch.toUpperCase()}]`));

/** Claude Code 의 읽기 거절 규칙. 파일 읽기뿐 아니라 내용 찾기·파일 찾기 결과에서도 빠지게 합니다. */
export const claudeDenyRules = () => SENSITIVE_GLOBS.map((g) => `Read(${foldCase(g)})`);

// 홈 기준 경로(보안 검토 4): 위 패턴(**/)은 Claude·Codex 에서 작업 폴더 기준이라, 작업 폴더 밖의 로그인·열쇠 폴더와 이 앱의 자료 폴더는 따로 막아요.
export const HOME_SENSITIVE = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gh', 'Library/Keychains', ...appDataPaths()];
// 이 앱의 자료 폴더(로그인 토큰·열쇠·대화 보관소).
function appDataPaths() { return ['Library/Application Support/ohabout', 'Library/Application Support/협업방', '.config/ohabout*']; } // hangul-ok: 옛 앱 자료 폴더 이름(dataDir.mjs OLD_DATA_DIR_NAME)
// 지금 앱 자료 폴더(개발 실행은 다른 곳일 수 있음). main.mjs 가 켤 때 정해요.
let appDataDir = '';
/** 지금 앱 자료 폴더(절대 경로)를 거절 규칙에 더해요. */
export function setAppDataDir(dir) { appDataDir = typeof dir === 'string' && dir.startsWith('/') ? dir : ''; }
/**
 * Claude Code 의 홈 기준 거절 규칙(`~/…`, 절대 경로는 `//…`). 읽기(Read·Grep·Glob)와 고치기(Edit)를 함께 막아요.
 * 내 대화(작업 공간·홈 폴더 세션)는 내 Claude 설정 그대로라 여기 규칙을 더하지 않아요.
 */
export const claudeHomeDenyRules = () => [
  ...HOME_SENSITIVE.map((p) => `~/${p}/**`),
  ...[appDataDir].filter((d) => typeof d === 'string' && d.startsWith('/')).map((d) => `/${d.replace(/\/+$/, '')}/**`),
].flatMap((g) => [`Read(${foldCase(g)})`, `Edit(${foldCase(g)})`]);
/** 질문 조사·기준 문서·안전 실행의 Claude 거절 규칙 전부(작업 폴더 기준 + 홈 기준). */
export const claudeReadDeny = () => [...claudeDenyRules(), ...claudeHomeDenyRules()];

/** Codex 샌드박스의 읽기 거절 패턴(작업 폴더 기준). */
// Codex의 macOS seatbelt 프로필에는 규칙이 command 실행 환경으로 전달됩니다.
// SECRET_NAMED의 basename×확장자 조합을 brace glob 하나로 묶으면 같은 보호 집합을
// 유지하면서 프로필 크기를 줄일 수 있습니다. Codex glob은 brace와 대소문자
// character class를 실제 sandbox에서 지원합니다.
const CODEX_COMPACT_SECRET = [
  `**/{${SECRET_BASES.join(',')}}.{${DATA_EXT.join(',')}}`,
  `**/{${SECRET_BARE_BASES.join(',')}}`,
  `**/*[._-]{secret,secrets}.{${DATA_EXT.join(',')}}`,
  ...SECRET_SUFFIXES.map(name => `**/${name}`),
].map(foldCase);

export const codexDenyGlobs = ({ compact = false } = {}) => {
  if (!compact) return SENSITIVE_GLOBS.map(foldCase);
  const generated = new Set(SECRET_NAMED.map((name) => `**/${name}`));
  return [...SENSITIVE_GLOBS.filter((glob) => !generated.has(glob)).map(foldCase), ...CODEX_COMPACT_SECRET];
};

/**
 * 도구 결과(내용 찾기·파일 찾기의 출력)에 민감한 파일이 섞여 나왔는지 봅니다.
 * 거절 규칙이 빼 주지만, 빠지지 않고 나온 경우를 알아채 답을 확인 대기로 보내는 데 씁니다.
 * @returns {string} 처음 찾은 민감한 경로(없으면 빈 글자)
 */
export function sensitiveInOutput(text, limit = 4000) {
  const lines = String(text || '').split('\n');
  for (const line of lines.slice(0, limit)) {
    const t = line.trim();
    if (!t) continue;
    // 결과 줄의 "파일 경로 칸"만 봅니다. 내용 칸은 보지 않습니다("docs/setup.md:12:cp .env.example .env" 는 평범한 줄).
    // - "경로:줄번호:내용", "경로:개수" → 첫 ":" 앞
    // - "경로-줄번호-내용"(앞뒤 줄) → "-줄번호-" 앞
    // - ":" 가 없는 줄 → 줄 전체가 경로(파일 목록)
    const context = /^(.+?)-\d+-/.exec(t);
    const cand = t.includes(':') ? t.split(':')[0] : context ? context[1] : t;
    if (cand && cand.length < 600 && isSensitivePath(cand)) return cand;
  }
  return '';
}
