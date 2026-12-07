import Foundation

// JS의 실제 암호화 출력으로 Swift AES-GCM과 표시 결과를 검증합니다.
// 첫 인자: 알림 글 파일이 든 폴더(ios/App/NotificationService). 각 시험 값의 locale(없으면 ko)로 글의 언어를 고릅니다.
let resources = Bundle(path: CommandLine.arguments[1])!
let input = FileHandle.standardInput.readDataToEndOfFile()
let fixtures = try JSONSerialization.jsonObject(with: input) as! [[String: Any]]
let output: [String] = fixtures.map { fixture in
    if let saved = fixture["saved"] as? [String: Any], let delivery = fixture["delivery"] as? [String: Any] {
        return PreviewMessage.matchesNotificationSession(saved, delivery: delivery, token: fixture["token"] as? String) ? "matched" : ""
    }
    do {
        let result = try PreviewMessage.open(fixture["message"] as! [String: Any], keys: fixture["keys"] as! [String: String],
            roomId: fixture["roomId"] as! Int, messageId: fixture["messageId"] as! Int,
            strings: PreviewText(locale: fixture["locale"] as? String ?? "ko", resources: resources))
        guard let result else { return "" }
        return fixture["withSender"] as? Bool == true ? result.sender + " · " + result.body : result.body
    } catch { return "" }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output))
