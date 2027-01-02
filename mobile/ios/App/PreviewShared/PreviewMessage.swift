import Foundation
import CryptoKit

/// 알림에 쓰는 글(Localizable.strings·stringsdict, NotificationService/<언어>.lproj).
/// 앱이 저장해 둔 언어(미리 보기 정보의 locale)가 ko 면 한국어, 다른 언어 코드는 영어, 저장한 언어가 없으면 기기 언어를 따릅니다.
/// 언어를 더하려면 lproj 폴더를 만들고 `supported`에 코드를 더합니다(docs/i18n/README.md).
struct PreviewText {
    static let supported = ["en", "ko"]
    static let system = PreviewText(locale: nil)
    let bundle: Bundle
    /// 복수형을 고르는 언어(bundle 이 고른 언어). nil 이면 기기 언어.
    let code: String?
    /// lproj 폴더들이 든 곳(다른 언어로 그려 볼 때 씀, in(_:)).
    let resources: Bundle

    init(bundle: Bundle, code: String?, resources: Bundle? = nil) {
        self.bundle = bundle
        self.code = code
        self.resources = resources ?? bundle
    }

    init(locale: String?, resources: Bundle = .main) {
        guard let locale = locale, !locale.isEmpty else { self.init(bundle: resources, code: resources.preferredLocalizations.first, resources: resources); return }
        let code = Self.supported.contains(locale) ? locale : "en"
        if let path = resources.path(forResource: code, ofType: "lproj"), let picked = Bundle(path: path) {
            self.init(bundle: picked, code: code, resources: resources)
        } else {
            self.init(bundle: resources, code: nil, resources: resources)
        }
    }

    /// 이 확장이 가진 언어(supported)면 그 언어의 글, 아니면 nil.
    func `in`(_ lang: String) -> PreviewText? {
        guard Self.supported.contains(lang), let path = resources.path(forResource: lang, ofType: "lproj"), let picked = Bundle(path: path) else { return nil }
        return PreviewText(bundle: picked, code: lang, resources: resources)
    }

    func string(_ key: String) -> String { bundle.localizedString(forKey: key, value: nil, table: nil) }

    func count(_ key: String, _ n: Int) -> String {
        String(format: string(key), locale: code.map { Locale(identifier: $0) } ?? Locale.current, n)
    }
}

// app/core/e2ee.mjs의 v1 AES-256-GCM 형식. 개인·서명 열쇠는 필요 없습니다.
enum PreviewMessage {
    static let serverOrigin = "https://www.ohabout.com"

    static func validNotificationSession(_ value: Any?) -> Bool {
        guard let sid = value as? String, sid.utf8.count == 24 else { return false }
        return sid.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func matchesNotificationSession(_ saved: [String: Any], delivery: [AnyHashable: Any], token: String? = nil) -> Bool {
        guard let origin = saved["serverUrl"] as? String, origin == serverOrigin,
              let userId = saved["userId"] as? Int, userId > 0,
              String(describing: delivery["recipientId"] ?? "") == String(userId),
              validNotificationSession(saved["notificationSession"]),
              let sid = saved["notificationSession"] as? String, delivery["notificationSession"] as? String == sid,
              let currentToken = saved["token"] as? String, !currentToken.isEmpty else { return false }
        return token == nil || token == currentToken
    }

    static func base64(_ text: String) -> Data? {
        let value = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: value + String(repeating: "=", count: (4 - value.count % 4) % 4))
    }

    // app/core/activityRequest.mjs 의 activityPlainText 와 같은 규칙: AI 가 붙인 투표·사다리 블록(```ohabout-activity)을
    // JSON 대신 "[투표 제안]"·"[사다리 제안]"·"[게임 제안]"(종류를 모르면 "[투표·사다리 제안]")으로 바꿉니다. 닫히지 않은 블록은 글 끝까지입니다.
    static func wholeMatch(_ pattern: String, _ text: String) -> [String]? {
        let ns = text as NSString
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)),
              m.range.location == 0, m.range.length == ns.length else { return nil }
        return (0..<m.numberOfRanges).map { i in
            let r = m.range(at: i)
            return r.location == NSNotFound ? "" : ns.substring(with: r)
        }
    }

    static func activityLabel(_ payload: String, _ strings: PreviewText) -> String {
        guard let found = payload.range(of: #""kind"\s*:\s*"(poll|ladder|game)""#, options: .regularExpression) else { return "\n" + strings.string("preview.activity.unknown") + "\n" }
        if payload[found].hasSuffix("\"game\"") { return "\n" + strings.string("preview.activity.game") + "\n" }
        return "\n" + strings.string(payload[found].hasSuffix("\"poll\"") ? "preview.activity.poll" : "preview.activity.ladder") + "\n"
    }

    // app/core/notificationPreview.mjs 의 splitActivityFences 와 같음: 줄 중간에서 시작한 블록과 닫는 울타리 뒤에 바로 이어 쓴 글(줄 맨 앞의 "``` 뒤 글" 포함)을 제 줄로 뗍니다.
    static func splitActivityFences(_ text: String) -> String {
        text.replacingOccurrences(of: #"([^ \t\r\n`~])[ \t]*((?:`{3,}|~{3,})[ \t]*(?:[A-Za-z0-9_+.-]+[ \t]+)?(?i:ohabout[-_ ]?activity))"#, with: "$1\n$2", options: .regularExpression)
            .replacingOccurrences(of: #"([}\]])[ \t]*(`{3,}|~{3,})[ \t]*(?=[^ \t\r\n`~])"#, with: "$1$2\n", options: .regularExpression)
            .replacingOccurrences(of: #"(?im)^([ \t]*(?:`{3,}|~{3,}))[ \t]*(?=[^ \t\r\n`~])(?=[^\n]*(?:[^ \t\r\n][ \t]+[^ \t\r\n]|[^\x00-\x7f]))(?![^\n]*ohabout[-_ ]?activity)"#, with: "$1\n", options: .regularExpression)
    }

    static func activityPlain(_ value: String, _ strings: PreviewText) -> String {
        guard value.range(of: "ohabout[-_ ]?activity", options: [.regularExpression, .caseInsensitive]) != nil else { return value }
        let text = splitActivityFences(value)
        var out = ""
        var payload: String? = nil
        var mark = "`"
        var size = 3
        for raw in (text as NSString).components(separatedBy: "\n") {
            let line = raw.hasSuffix("\r") ? String(raw.dropLast()) : raw
            if let body = payload {
                if let close = wholeMatch("^(.*?)(" + mark + "{\(size),})[ \\t]*$", line),
                   close[1].trimmingCharacters(in: .whitespaces).isEmpty || close[1].range(of: #"[}\]]\s*$"#, options: .regularExpression) != nil {
                    out += activityLabel(body + "\n" + close[1], strings)
                    payload = nil
                } else {
                    payload = body + "\n" + line
                }
                continue
            }
            guard let hit = wholeMatch(#"^[ \t]*(`{3,}|~{3,})[ \t]*(?:[A-Za-z0-9_+.-]+[ \t]+)?(?i:ohabout[-_ ]?activity)\b(.*)$"#, line) else {
                out += raw + "\n"
                continue
            }
            let fence = hit[1]
            if let inline = wholeMatch("^(.*?)" + String(fence.prefix(1)) + "{3,}[ \\t]*$", hit[2]) {
                out += activityLabel(inline[1], strings)
                continue
            }
            mark = String(fence.prefix(1))
            size = fence.count
            payload = hit[2]
        }
        if let body = payload { out += activityLabel(body, strings) }
        return out
    }

    static func line(_ text: String, _ strings: PreviewText = .system) -> String {
        var out = activityPlain(text, strings)
        let replacements = [
            (#"```[^\n`]*\n?"#, ""), (#"`([^`\n]+)`"#, "$1"),
            // 짝이 맞지 않는 [ 는 닫는 자리까지 한꺼번에 읽고 그대로 둬요(마지막 묶음): [ 마다 줄 끝까지 다시 읽으면 긴 글에서 알림이 늦어요
            (#"!\[([^\]\n]*)\]\([^)\n]*\)|(!\[[^\]\n]*(?:\]\([^)\n]*)?)"#, "$1$2"),
            (#"\[([^\]\n]+)\]\((https?://[^\s)]+)\)|(\[[^\]\n]+\]\(https?://[^\s)]*|\[[^\]\n]*\]?)"#, "$1$3"),
            (#"\*\*([^*\n]+)\*\*"#, "$1"), (#"~~([^~\n]+)~~"#, "$1"),
            (#"(?<![\w*])\*([^*\s][^*\n]*)\*(?![\w*])"#, "$1"),
            (#"(?m)^[ \t]*(#{1,6}|>)[ \t]+"#, ""), (#"(?m)^[ \t]*[-*][ \t]+"#, ""),
            (#"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]"#, " "), (#"\s+"#, " ")
        ]
        for (pattern, replacement) in replacements {
            out = out.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
        }
        out = out.trimmingCharacters(in: .whitespacesAndNewlines)
        let chars = Array(out.unicodeScalars)
        return chars.count > 120 ? String(String.UnicodeScalarView(chars.prefix(119))) + "…" : out
    }

    /// 글 속의 사람 번호 표시(U+E000 번호 U+E001)를 서버가 글에 실은 지금 이름(names)으로 그립니다. app/core/people.mjs 의 drawText 와 같은 규칙.
    static func drawPeople(_ text: String, _ names: [String: Any]?) -> String {
        guard text.contains("\u{E000}"), let re = try? NSRegularExpression(pattern: "\u{E000}([0-9]{1,15})\u{E001}") else { return text }
        var out = text
        for m in re.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            guard let all = Range(m.range, in: text), let id = Range(m.range(at: 1), in: text) else { continue }
            let name = (names?[String(text[id])] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            out = out.replacingOccurrences(of: String(text[all]), with: name.isEmpty ? "…" : name)
        }
        return out
    }

    /// 번역 칸(l10n)으로 보는 사람 언어로 그릴 수 있는 키: 키 → 그 글의 복수형 이름(Localizable.stringsdict). 수 칸은 n 하나예요.
    /// 사전 글(core/i18n/<언어>/notes.mjs)과 같은지는 mobile/test/native-strings.test.mjs 가 봐요.
    static let l10nCounts = ["notes.files.count": "l10n.notes.files.count"]

    /// app/core/l10n.mjs 의 renderL10n 과 같은 결과: 이 확장이 아는 키이고 칸의 언어(lang, 없으면 ko)로 그린 글이 잠긴 text 와 같으면(l10nMatches)
    /// 보는 사람 언어로 다시 그려요. 모르는 키, 확장에 없는 언어, text 와 맞지 않는 칸은 text 그대로(앱이 모르는 키를 받을 때와 같은 폴백)예요.
    static func l10nText(_ text: String, _ value: Any?, _ strings: PreviewText) -> String {
        // 실패 카드는 앱이 다른 키(notes.svc.cardFailed, l10n.mjs SHOWN)로 보여 "실행하지 못했어요: " 머리를 빼요. 까닭 글은 쓴 언어 그대로예요.
        if let l10n = value as? [String: Any], l10n["key"] as? String == "notes.svc.card.failed",
           let writer = strings.in(l10n["lang"] == nil ? "ko" : (l10n["lang"] as? String ?? "")) {
            let head = writer.string("preview.card.failedHead")
            return text.hasPrefix(head) ? "❌ " + text.dropFirst(head.count) : text
        }
        guard let l10n = value as? [String: Any], let key = l10n["key"] as? String, let name = l10nCounts[key],
              let params = l10n["params"] as? [String: Any], params.count == 1,
              let number = params["n"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue == Double(number.intValue), (1...999).contains(number.intValue) else { return text }
        let lang = l10n["lang"] == nil ? "ko" : (l10n["lang"] as? String ?? "")
        guard let writer = strings.in(lang), writer.count(name, number.intValue) == text else { return text }
        return strings.count(name, number.intValue)
    }

    // app/core/notificationPreview.mjs 의 cardLine 과 같은 규칙: 서비스 봇 진행 카드면 머리 그림 없이 상태만(도는 중이면 지금 하는 일까지).
    // 앱은 잠긴 text 와 맞는 번역 칸의 키만 보지만, 확장은 키 모양만 봐요(맞지 않는 칸이어도 줄을 합치기만 하고 글은 그대로예요).
    static let cardKeys: Set<String> = ["notes.svc.card.running", "notes.svc.card.needsOwner", "notes.svc.card.cancelled", "notes.svc.card.requeued", "notes.svc.card.failed"]
    // 번역 칸이 없던 옛 카드의 머리글(앱의 OLD_CARD, 한글은 유니코드 이스케이프로 적음: "⏳ 일하는 중|🟠 주인의 확인을 기다려요|⏹ 실행을 멈췄어요|⏸ 주인 Mac이 실행을 멈춰|❌ 실행하지 못했어요"). 옛 앱이 남긴 한국어 글을 알아보는 데만 써요.
    static let oldCard = "^(?:\u{23F3} \u{C77C}\u{D558}\u{B294} \u{C911}|\u{1F7E0} \u{C8FC}\u{C778}\u{C758} \u{D655}\u{C778}\u{C744} \u{AE30}\u{B2E4}\u{B824}\u{C694}|\u{23F9} \u{C2E4}\u{D589}\u{C744} \u{BA48}\u{CDC4}\u{C5B4}\u{C694}|\u{23F8} \u{C8FC}\u{C778} Mac\u{C774} \u{C2E4}\u{D589}\u{C744} \u{BA48}\u{CDB0}|\u{274C} \u{C2E4}\u{D589}\u{D558}\u{C9C0} \u{BABB}\u{D588}\u{C5B4}\u{C694})"

    static func cardLine(_ text: String, key: String?, svc: Bool) -> String {
        guard cardKeys.contains(key ?? "") || (svc && text.range(of: oldCard, options: .regularExpression) != nil) else { return text }
        let head = text.replacingOccurrences(of: #"^[^\p{L}\p{N}]+"#, with: "", options: .regularExpression)
        let ns = head as NSString
        var parts: [String] = []
        var at = 0
        if let re = try? NSRegularExpression(pattern: #"(?:(?<=^|\S|· )\s+)?\n\s*|(?<=^|\S|· )\s+· "#) {
            for m in re.matches(in: head, range: NSRange(location: 0, length: ns.length)) {
                parts.append(ns.substring(with: NSRange(location: at, length: m.range.location - at)))
                at = m.range.location + m.range.length
            }
        }
        parts.append(ns.substring(from: at))
        switch text.unicodeScalars.first {
        case "\u{23F3}": return parts.prefix(2).joined(separator: " · ")
        case "\u{1F7E0}": return parts[0]
        default: return parts.joined(separator: " · ")
        }
    }

    static func open(_ message: [String: Any], keys: [String: String], roomId: Int, messageId: Int, strings: PreviewText = .system) throws -> (sender: String, body: String)? {
        guard message["deleted"] as? Bool != true,
              message["id"] as? Int == messageId, message["roomId"] as? Int == roomId,
              let version = message["keyVersion"] as? Int, version > 0,
              let kind = message["kind"] as? String,
              ["chat", "question", "ai_draft", "ai_note", "redraft", "decision_request", "decision"].contains(kind),
              let author = message["authorId"] as? Int, author > 0,
              let raw = message["body"] as? String, raw.utf8.count <= 65536,
              let keyText = keys["\(roomId):\(version)"], let key = base64(keyText), key.count == 32 else { return nil }
        let parts = raw.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0] == "v1", let nonce = base64(String(parts[1])), nonce.count == 12,
              let sealed = base64(String(parts[2])), sealed.count >= 16 else { return nil }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonce), ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
        let aad = Data("ohabout/e2ee/v1/content|room=\(roomId)|kind=msg.\(kind)|key=\(version)".utf8)
        let plain = try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad)
        guard let content = try JSONSerialization.jsonObject(with: plain) as? [String: Any],
              content["by"] as? Int == author, let mid = content["mid"] as? String, !mid.isEmpty else { return nil }
        // 앱의 messagePreview 와 같은 순서: 판정 요청·판정·답 초안은 제목, 없으면 보는 사람 언어의 본문(판정은 메모나 결과, 판정 요청은 빈 글)을 카드 한 줄로
        let meta = message["meta"] as? [String: Any]
        let title = ["ai_draft", "decision_request", "decision"].contains(kind) ? content["title"] as? String ?? "" : ""
        let text: String
        switch kind {
        case "decision":
            let note = content["note"] as? String ?? ""
            text = note.isEmpty ? (meta?["outcome"] as? String ?? "") : note
        case "decision_request": text = ""
        default: text = l10nText(content["text"] as? String ?? "", content["l10n"], strings)
        }
        let l10nKey = kind == "decision" || kind == "decision_request" ? nil : (content["l10n"] as? [String: Any])?["key"] as? String
        let shown = title.isEmpty ? cardLine(text, key: l10nKey, svc: meta?["svcBot"] != nil) : title
        var body = line(drawPeople(shown, message["names"] as? [String: Any]), strings)
        if body.isEmpty, let files = content["files"] as? [[String: Any]], !files.isEmpty {
            body = strings.count(files.allSatisfy { ($0["mime"] as? String ?? "").hasPrefix("image/") } ? "preview.photos" : "preview.attachments", files.count)
        }
        guard !body.isEmpty else { return nil }
        return (senderName(message, strings), body)
    }

    /// 알림의 보낸 사람: 서비스 봇 글이면 봇 이름(meta.svcBot.name), 사람의 봇 글이면 봇 이름(서버가 실은 별칭 authorBotAlias, 없으면 "○○님의 봇", 앱의 core/botName.mjs 와 같은 규칙), 사람 글이면 이름.
    static func senderName(_ message: [String: Any], _ strings: PreviewText = .system) -> String {
        let name = message["authorName"] as? String ?? ""
        guard message["authorIsAi"] as? Bool == true else { return line(name, strings) }
        // 서비스 봇 글(서버가 확인한 meta.svcBot)은 봇 이름 그대로("CI 지킴이", 주인 이름·별칭을 쓰지 않음)
        if let svc = (message["meta"] as? [String: Any])?["svcBot"] as? [String: Any], let svcName = svc["name"] as? String {
            let n = line(svcName, strings)
            if !n.isEmpty { return n }
        }
        let alias = line(message["authorBotAlias"] as? String ?? "", strings)
        if !alias.isEmpty { return alias }
        let person = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return line(person.isEmpty ? strings.string("preview.botNameless") : String(format: strings.string("preview.botOf"), person), strings)
    }
}
