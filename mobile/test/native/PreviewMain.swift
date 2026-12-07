import Foundation

// JS의 실제 암호화 출력으로 Swift AES-GCM과 표시 결과를 검증합니다.
let input = FileHandle.standardInput.readDataToEndOfFile()
let fixtures = try JSONSerialization.jsonObject(with: input) as! [[String: Any]]
let output: [String] = fixtures.map { fixture in
    if let saved = fixture["saved"] as? [String: Any], let delivery = fixture["delivery"] as? [String: Any] {
        return PreviewMessage.matchesNotificationSession(saved, delivery: delivery, token: fixture["token"] as? String) ? "matched" : ""
    }
    do {
        let result = try PreviewMessage.open(fixture["message"] as! [String: Any], keys: fixture["keys"] as! [String: String],
            roomId: fixture["roomId"] as! Int, messageId: fixture["messageId"] as! Int)
        guard let result else { return "" }
        return fixture["withSender"] as? Bool == true ? result.sender + " · " + result.body : result.body
    } catch { return "" }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output))
