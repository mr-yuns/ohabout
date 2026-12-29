// 봇을 부른 글에 붙인 파일 가운데 봇이 읽을 수 있는 것. 보내기 전에 허용을 묻는 화면(Mac·폰)과 실제로 읽는 Mac 이 같은 답을 내게 이름과 크기로만 정해요.
// 봇은 도구 없이 글만 받아 답하므로 글자 파일만 읽어요. 그림·PDF 등은 아직 읽지 못해요.
export const BOT_FILE_BYTES = 1024 * 1024;
const TEXT_NAME = /\.(?:txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|css|log|sql|sh|m?js|cjs|jsx|tsx?|java|kts?|swift|go|py|rb|rs|php|c|h|cc|cpp|hpp|cs|toml|diff|patch|srt|vtt)$/i;

const textFile = (f) => !f?.image && TEXT_NAME.test(String(f?.name || ''));
export const botTooBig = (f) => textFile(f) && (Number(f?.size) || 0) > BOT_FILE_BYTES;
export const botReadable = (f) => textFile(f) && !botTooBig(f);
