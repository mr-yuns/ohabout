import Foundation
import CryptoKit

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

    static func activityLabel(_ payload: String) -> String {
        guard let found = payload.range(of: #""kind"\s*:\s*"(poll|ladder|game)""#, options: .regularExpression) else { return "\n[투표·사다리 제안]\n" }
        if payload[found].hasSuffix("\"game\"") { return "\n[게임 제안]\n" }
        return payload[found].hasSuffix("\"poll\"") ? "\n[투표 제안]\n" : "\n[사다리 제안]\n"
    }

    // app/core/notificationPreview.mjs 의 splitActivityFences 와 같음: 줄 중간에서 시작한 블록과 닫는 울타리 뒤에 바로 이어 쓴 글(줄 맨 앞의 "``` 뒤 글" 포함)을 제 줄로 뗍니다.
    static func splitActivityFences(_ text: String) -> String {
        text.replacingOccurrences(of: #"([^ \t\r\n`~])[ \t]*((?:`{3,}|~{3,})[ \t]*(?:[A-Za-z0-9_+.-]+[ \t]+)?(?i:ohabout[-_ ]?activity))"#, with: "$1\n$2", options: .regularExpression)
            .replacingOccurrences(of: #"([}\]])[ \t]*(`{3,}|~{3,})[ \t]*(?=[^ \t\r\n`~])"#, with: "$1$2\n", options: .regularExpression)
            .replacingOccurrences(of: #"(?im)^([ \t]*(?:`{3,}|~{3,}))[ \t]*(?=[^ \t\r\n`~])(?=[^\n]*(?:[^ \t\r\n][ \t]+[^ \t\r\n]|[^\x00-\x7f]))(?![^\n]*ohabout[-_ ]?activity)"#, with: "$1\n", options: .regularExpression)
    }

    static func activityPlain(_ value: String) -> String {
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
                    out += activityLabel(body + "\n" + close[1])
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
                out += activityLabel(inline[1])
                continue
            }
            mark = String(fence.prefix(1))
            size = fence.count
            payload = hit[2]
        }
        if let body = payload { out += activityLabel(body) }
        return out
    }

    static func line(_ text: String) -> String {
        var out = activityPlain(text)
        let replacements = [
            (#"```[^\n`]*\n?"#, ""), (#"`([^`\n]+)`"#, "$1"),
            (#"\[([^\]\n]+)\]\((https?://[^\s)]+)\)"#, "$1"),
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

    static func open(_ message: [String: Any], keys: [String: String], roomId: Int, messageId: Int) throws -> (sender: String, body: String)? {
        guard message["deleted"] as? Bool != true,
              message["id"] as? Int == messageId, message["roomId"] as? Int == roomId,
              let version = message["keyVersion"] as? Int, version > 0,
              let kind = message["kind"] as? String,
              ["chat", "question", "ai_draft", "ai_note", "redraft", "decision_request"].contains(kind),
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
        let title = ["ai_draft", "decision_request"].contains(kind) ? content["title"] as? String : nil
        var body = line((title?.isEmpty == false ? title : content["text"] as? String) ?? "")
        if body.isEmpty, let files = content["files"] as? [[String: Any]], !files.isEmpty {
            body = files.allSatisfy { ($0["mime"] as? String ?? "").hasPrefix("image/") } ? "사진 \(files.count)장" : "첨부 파일 \(files.count)개"
        }
        guard !body.isEmpty else { return nil }
        return (senderName(message), body)
    }

    /// 알림의 보낸 사람: 서비스 봇 글이면 봇 이름(meta.svcBot.name), 사람의 봇 글이면 봇 이름(서버가 실은 별칭 authorBotAlias, 없으면 "○○님의 봇", 앱의 core/botName.mjs 와 같은 규칙), 사람 글이면 이름.
    static func senderName(_ message: [String: Any]) -> String {
        let name = message["authorName"] as? String ?? ""
        guard message["authorIsAi"] as? Bool == true else { return line(name) }
        // 서비스 봇 글(서버가 확인한 meta.svcBot)은 봇 이름 그대로("CI 지킴이", 주인 이름·별칭을 쓰지 않음)
        if let svc = (message["meta"] as? [String: Any])?["svcBot"] as? [String: Any], let svcName = svc["name"] as? String {
            let n = line(svcName)
            if !n.isEmpty { return n }
        }
        let alias = line(message["authorBotAlias"] as? String ?? "")
        if !alias.isEmpty { return alias }
        let person = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return line((person.isEmpty ? "알 수 없음" : person) + "님의 봇")
    }
}
