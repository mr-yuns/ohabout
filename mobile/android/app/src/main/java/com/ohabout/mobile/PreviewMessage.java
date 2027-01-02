package com.ohabout.mobile;

import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

final class PreviewMessage {
    /** 알림에 쓰는 글. 앱에서는 PreviewText(res 의 values 폴더들), 시험에서는 values-ko 를 읽는 구현이 옵니다. kind: poll·ladder·game, 그 밖이면 종류를 모름. */
    interface Text {
        String activity(String kind);
        String count(boolean images, int n);
        /** 번역 칸 notes.files.count 를 lang 언어로(null 이면 보는 사람 언어). 이 앱에 없는 언어면 null. */
        String files(String lang, int n);
        /** 실패 카드의 머리("❌ 실행하지 못했어요: ")를 lang 언어로. 이 앱에 없는 언어면 null. */
        String failedHead(String lang);
        String botOf(String name);
        String botNameless();
    }
    private static byte[] decode(String value) { return Base64.decode(value, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING); }
    // app/core/activityRequest.mjs 의 activityPlainText 와 같은 규칙: AI 가 붙인 투표·사다리 블록(```ohabout-activity)을
    // JSON 대신 "[투표 제안]"·"[사다리 제안]"·"[게임 제안]"(종류를 모르면 "[투표·사다리 제안]")으로 바꿉니다. 닫히지 않은 블록은 글 끝까지입니다.
    private static final Pattern ACTIVITY_WORD = Pattern.compile("(?i)ohabout[-_ ]?activity");
    private static final Pattern ACTIVITY_OPEN = Pattern.compile("^[ \\t]*(`{3,}|~{3,})[ \\t]*(?:[A-Za-z0-9_+.-]+[ \\t]+)?(?i:ohabout[-_ ]?activity)\\b(.*)$");
    private static final Pattern ACTIVITY_KIND = Pattern.compile("\"kind\"\\s*:\\s*\"(poll|ladder|game)\"");
    private static String activityLabel(CharSequence payload, Text text) {
        Matcher kind = ACTIVITY_KIND.matcher(payload);
        return "\n" + text.activity(kind.find() ? kind.group(1) : null) + "\n";
    }
    // app/core/notificationPreview.mjs 의 splitActivityFences 와 같음: 줄 중간에서 시작한 블록과 닫는 울타리 뒤에 바로 이어 쓴 글(줄 맨 앞의 "``` 뒤 글" 포함)을 제 줄로 뗍니다.
    private static final Pattern MIDLINE_OPEN = Pattern.compile("([^ \\t\\r\\n`~])[ \\t]*((?:`{3,}|~{3,})[ \\t]*(?:[A-Za-z0-9_+.-]+[ \\t]+)?(?i:ohabout[-_ ]?activity))");
    private static final Pattern GLUED_CLOSE = Pattern.compile("([}\\]])[ \\t]*(`{3,}|~{3,})[ \\t]*(?=[^ \\t\\r\\n`~])");
    private static final Pattern LEADING_CLOSE = Pattern.compile("(?im)^([ \\t]*(?:`{3,}|~{3,}))[ \\t]*(?=[^ \\t\\r\\n`~])(?=[^\\n]*(?:[^ \\t\\r\\n][ \\t]+[^ \\t\\r\\n]|[^\\x00-\\x7f]))(?![^\\n]*ohabout[-_ ]?activity)");
    static String activityPlain(String source, Text text) {
        if (!ACTIVITY_WORD.matcher(source).find()) return source;
        String value = LEADING_CLOSE.matcher(GLUED_CLOSE.matcher(MIDLINE_OPEN.matcher(source).replaceAll("$1\n$2")).replaceAll("$1$2\n")).replaceAll("$1\n");
        StringBuilder out = new StringBuilder();
        StringBuilder payload = null;
        String mark = "`";
        int size = 3;
        for (String raw : value.split("\n", -1)) {
            String line = raw.endsWith("\r") ? raw.substring(0, raw.length() - 1) : raw;
            if (payload != null) {
                Matcher close = Pattern.compile("^(.*?)(" + mark + "{" + size + ",})[ \\t]*$").matcher(line);
                if (close.matches() && (close.group(1).trim().isEmpty() || close.group(1).matches(".*[}\\]]\\s*$"))) {
                    out.append(activityLabel(payload.append('\n').append(close.group(1)), text));
                    payload = null;
                } else payload.append('\n').append(line);
                continue;
            }
            Matcher hit = ACTIVITY_OPEN.matcher(line);
            if (!hit.matches()) { out.append(raw).append('\n'); continue; }
            String fence = hit.group(1);
            String rest = hit.group(2);
            Matcher inline = Pattern.compile("^(.*?)" + fence.charAt(0) + "{3,}[ \\t]*$").matcher(rest);
            if (inline.matches()) { out.append(activityLabel(inline.group(1), text)); continue; }
            mark = String.valueOf(fence.charAt(0));
            size = fence.length();
            payload = new StringBuilder(rest);
        }
        if (payload != null) out.append(activityLabel(payload, text));
        return out.toString();
    }
    static String line(String value, Text strings) {
        String text = activityPlain(value, strings).replaceAll("```[^\\n`]*\\n?", "").replaceAll("`([^`\\n]+)`", "$1")
            // 짝이 맞지 않는 [ 는 닫는 자리까지 한꺼번에 읽고 그대로 둬요(마지막 묶음): [ 마다 줄 끝까지 다시 읽으면 긴 글에서 알림이 늦어요
            .replaceAll("!\\[([^\\]\\n]*)\\]\\([^)\\n]*\\)|(!\\[[^\\]\\n]*(?:\\]\\([^)\\n]*)?)", "$1$2")
            .replaceAll("\\[([^\\]\\n]+)\\]\\((https?://[^\\s)]+)\\)|(\\[[^\\]\\n]+\\]\\(https?://[^\\s)]*|\\[[^\\]\\n]*\\]?)", "$1$3")
            .replaceAll("\\*\\*([^*\\n]+)\\*\\*", "$1").replaceAll("~~([^~\\n]+)~~", "$1")
            .replaceAll("(?<![\\w*])\\*([^*\\s][^*\\n]*)\\*(?![\\w*])", "$1")
            .replaceAll("(?m)^[ \\t]*(#{1,6}|>)[ \\t]+", "").replaceAll("(?m)^[ \\t]*[-*][ \\t]+", "")
            .replaceAll("[\\x00-\\x1f\\x7f-\\x9f\\u202a-\\u202e\\u2066-\\u2069]", " ").replaceAll("\\s+", " ").trim();
        return text.codePointCount(0, text.length()) > 120 ? text.substring(0, text.offsetByCodePoints(0, 119)) + "…" : text;
    }
    // 글 속의 사람 번호 표시(U+E000 번호 U+E001)를 서버가 글에 실은 지금 이름(names)으로 그립니다. app/core/people.mjs 의 drawText 와 같은 규칙.
    private static final Pattern PERSON = Pattern.compile("\uE000([0-9]{1,15})\uE001");
    static String drawPeople(String text, JSONObject names) {
        Matcher m = PERSON.matcher(text);
        StringBuffer out = new StringBuffer();
        while (m.find()) {
            String name = names == null ? "" : names.optString(m.group(1)).trim();
            m.appendReplacement(out, Matcher.quoteReplacement(name.isEmpty() ? "…" : name));
        }
        return m.appendTail(out).toString();
    }
    // app/core/l10n.mjs 의 renderL10n 과 같은 결과: 이 앱이 아는 키(notes.files.count)이고 칸의 언어(lang, 없으면 ko)로 그린 글이 잠긴 text 와 같으면(l10nMatches)
    // 보는 사람 언어로 다시 그려요. 모르는 키, 앱에 없는 언어, text 와 맞지 않는 칸은 text 그대로(앱이 모르는 키를 받을 때와 같은 폴백)예요.
    static String l10nText(String text, Object value, Text strings) {
        if (!(value instanceof JSONObject)) return text;
        JSONObject l10n = (JSONObject) value;
        // 실패 카드는 앱이 다른 키(notes.svc.cardFailed, l10n.mjs SHOWN)로 보여 "실행하지 못했어요: " 머리를 빼요. 까닭 글은 쓴 언어 그대로예요.
        if ("notes.svc.card.failed".equals(l10n.opt("key"))) {
            Object lang = l10n.has("lang") ? l10n.opt("lang") : "ko";
            String head = lang instanceof String ? strings.failedHead((String) lang) : null;
            return head != null && text.startsWith(head) ? "❌ " + text.substring(head.length()) : text;
        }
        JSONObject params = l10n.optJSONObject("params");
        Object n = params == null ? null : params.opt("n");
        if (!"notes.files.count".equals(l10n.opt("key")) || params == null || params.length() != 1 || !(n instanceof Number) || n instanceof Double && ((Double) n) % 1 != 0) return text;
        int count = ((Number) n).intValue();
        if (count < 1 || count > 999 || ((Number) n).doubleValue() != count) return text;
        Object lang = l10n.has("lang") ? l10n.opt("lang") : "ko";
        String writer = lang instanceof String ? strings.files((String) lang, count) : null;
        return writer != null && writer.equals(text) ? strings.files(null, count) : text;
    }
    // app/core/notificationPreview.mjs 의 cardLine 과 같은 규칙: 서비스 봇 진행 카드면 머리 그림 없이 상태만(도는 중이면 지금 하는 일까지).
    // 앱은 잠긴 text 와 맞는 번역 칸의 키만 보지만, 여기서는 키 모양만 봐요(맞지 않는 칸이어도 줄을 합치기만 하고 글은 그대로예요).
    private static final Pattern CARD_KEY = Pattern.compile("^notes\\.svc\\.card\\.(?:running|needsOwner|cancelled|requeued|failed)$");
    // 번역 칸이 없던 옛 카드의 머리글(앱의 OLD_CARD, 한글은 유니코드 이스케이프로 적음: "⏳ 일하는 중|🟠 주인의 확인을 기다려요|⏹ 실행을 멈췄어요|⏸ 주인 Mac이 실행을 멈춰|❌ 실행하지 못했어요"). 옛 앱이 남긴 한국어 글을 알아보는 데만 써요.
    private static final Pattern OLD_CARD = Pattern.compile("^(?:\u23F3 \uC77C\uD558\uB294 \uC911|\uD83D\uDFE0 \uC8FC\uC778\uC758 \uD655\uC778\uC744 \uAE30\uB2E4\uB824\uC694|\u23F9 \uC2E4\uD589\uC744 \uBA48\uCDC4\uC5B4\uC694|\u23F8 \uC8FC\uC778 Mac\uC774 \uC2E4\uD589\uC744 \uBA48\uCDB0|\u274C \uC2E4\uD589\uD558\uC9C0 \uBABB\uD588\uC5B4\uC694)");
    private static final Pattern CARD_SPLIT = Pattern.compile("(?U)(?:(?<=^|\\S|· )\\s+)?\\n\\s*|(?<=^|\\S|· )\\s+· ");
    static String cardLine(String text, String key, boolean svc) {
        if (!(key != null && CARD_KEY.matcher(key).matches()) && !(svc && OLD_CARD.matcher(text).find())) return text;
        String[] parts = CARD_SPLIT.split(text.replaceFirst("^[^\\p{L}\\p{N}]+", ""), -1);
        if (text.startsWith("\u23F3")) return parts.length > 1 ? parts[0] + " · " + parts[1] : parts[0];
        if (text.startsWith("\uD83D\uDFE0")) return parts[0];
        return String.join(" · ", parts);
    }
    static String[] open(JSONObject message, JSONObject keys, long room, long id, Text strings) throws Exception {
        if (message.optBoolean("deleted") || message.optLong("id") != id || message.optLong("roomId") != room) return null;
        int version = message.getInt("keyVersion");
        long author = message.getLong("authorId");
        String kind = message.getString("kind");
        if (version <= 0 || author <= 0 || !Arrays.asList("chat", "question", "ai_draft", "ai_note", "redraft", "decision_request", "decision").contains(kind)) return null;
        String raw = message.getString("body");
        if (raw.length() > 65536) return null;
        String[] parts = raw.split("\\.", -1);
        if (parts.length != 3 || !"v1".equals(parts[0])) return null;
        byte[] key = decode(keys.getString(room + ":" + version));
        byte[] nonce = decode(parts[1]);
        byte[] sealed = decode(parts[2]);
        if (key.length != 32 || nonce.length != 12 || sealed.length < 16) return null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        cipher.updateAAD(("ohabout/e2ee/v1/content|room=" + room + "|kind=msg." + kind + "|key=" + version).getBytes(StandardCharsets.UTF_8));
        JSONObject content = new JSONObject(new String(cipher.doFinal(sealed), StandardCharsets.UTF_8));
        if (content.getLong("by") != author || content.optString("mid").isEmpty()) return null;
        // 앱의 messagePreview 와 같은 순서: 판정 요청·판정·답 초안은 제목, 없으면 보는 사람 언어의 본문(판정은 메모나 결과, 판정 요청은 빈 글)을 카드 한 줄로
        JSONObject meta = message.optJSONObject("meta");
        String title = Arrays.asList("ai_draft", "decision_request", "decision").contains(kind) ? content.optString("title") : "";
        boolean decision = kind.equals("decision") || kind.equals("decision_request");
        String text = kind.equals("decision") ? (content.optString("note").isEmpty() ? (meta == null ? "" : meta.optString("outcome")) : content.optString("note"))
            : kind.equals("decision_request") ? "" : l10nText(content.optString("text"), content.opt("l10n"), strings);
        JSONObject l10n = decision ? null : content.optJSONObject("l10n");
        String shown = title.isEmpty() ? cardLine(text, l10n == null ? null : l10n.opt("key") instanceof String ? l10n.getString("key") : null, meta != null && meta.has("svcBot")) : title;
        String body = line(drawPeople(shown, message.optJSONObject("names")), strings);
        JSONArray files = content.optJSONArray("files");
        if (body.isEmpty() && files != null && files.length() > 0) {
            boolean images = true;
            for (int i = 0; i < files.length(); i++) images &= files.getJSONObject(i).optString("mime").startsWith("image/");
            body = strings.count(images, files.length());
        }
        if (body.isEmpty()) return null;
        return new String[] { senderName(message, strings), body };
    }

    /** 알림의 보낸 사람: 서비스 봇 글이면 봇 이름(meta.svcBot.name), 사람의 봇 글이면 봇 이름(서버가 실은 별칭 authorBotAlias, 없으면 "○○님의 봇", 앱의 core/botName.mjs 와 같은 규칙), 사람 글이면 이름. */
    static String senderName(JSONObject message, Text strings) {
        String name = message.optString("authorName");
        if (!message.optBoolean("authorIsAi")) return line(name, strings);
        // 서비스 봇 글(서버가 확인한 meta.svcBot)은 봇 이름 그대로("CI 지킴이", 주인 이름·별칭을 쓰지 않음)
        JSONObject meta = message.optJSONObject("meta");
        JSONObject svc = meta == null ? null : meta.optJSONObject("svcBot");
        String svcName = svc == null ? "" : line(svc.optString("name"), strings);
        if (!svcName.isEmpty()) return svcName;
        String alias = line(message.optString("authorBotAlias"), strings);
        if (!alias.isEmpty()) return alias;
        String person = name.trim();
        return line(person.isEmpty() ? strings.botNameless() : strings.botOf(person), strings);
    }
}
