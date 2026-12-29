import Foundation
import UserNotifications

final class NotificationService: UNNotificationServiceExtension, URLSessionTaskDelegate {
    private var handler: ((UNNotificationContent) -> Void)?
    private var fallback: UNNotificationContent?
    private var session: URLSession?
    private let lock = NSLock()

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        handler = contentHandler
        let stored = PreviewStore.read()
        // 앱이 저장해 둔 언어로 글을 고릅니다(없으면 기기 언어).
        let strings = PreviewText(locale: stored?["locale"] as? String)
        let hidden = anonymousContent(request.content, strings)
        fallback = hidden
        let info = request.content.userInfo
        guard let saved = stored, let token = saved["token"] as? String,
              PreviewMessage.matchesNotificationSession(saved, delivery: info) else { finish(hidden); return }
        let authorized = authorizedContent(request.content)
        guard String(describing: info["previewVersion"] ?? "") == "1",
              let room = Int(String(describing: info["roomId"] ?? "")), room > 0,
              let message = Int(String(describing: info["messageId"] ?? "")), message > 0,
              let keys = saved["keys"] as? [String: String], !keys.isEmpty else { finish(authorized); return }
        let url = URL(string: "\(PreviewMessage.serverOrigin)/api/rooms/\(room)/messages/\(message)")!
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("3", forHTTPHeaderField: "X-Room-Proto")
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = 6
        config.urlCache = nil
        let network = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        session = network
        network.dataTask(with: req) { [weak self] data, response, _ in
            guard let self = self else { return }
            defer { network.finishTasksAndInvalidate() }
            let deliver = { (content: UNNotificationContent) in
                let current = PreviewStore.read()
                let same = current.map { PreviewMessage.matchesNotificationSession($0, delivery: info, token: token) } ?? false
                self.finish(same ? content : hidden)
            }
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let data = data, data.count <= 131072,
                  let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = result["message"] as? [String: Any],
                  let preview = try? PreviewMessage.open(raw, keys: keys, roomId: room, messageId: message, strings: strings),
                  let content = authorized.mutableCopy() as? UNMutableNotificationContent else { deliver(authorized); return }
            // 다이렉트 메시지는 제목이 이미 보낸 사람 이름이라 부제를 비워요(같은 이름이 두 줄로 나오지 않게, DP-113)
            content.subtitle = preview.sender == content.title ? "" : preview.sender
            content.body = preview.body
            deliver(content)
        }.resume()
    }
    private func authorizedContent(_ original: UNNotificationContent) -> UNNotificationContent {
        guard let alert = original.userInfo["ohaboutAlert"] as? [String: String],
              let title = alert["title"], !title.isEmpty, let body = alert["body"], !body.isEmpty,
              let content = original.mutableCopy() as? UNMutableNotificationContent else { return original }
        content.title = title
        content.body = body
        return content
    }
    private func anonymousContent(_ original: UNNotificationContent, _ strings: PreviewText) -> UNNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = "Oh! About"
        content.body = strings.string("notify.fallback")
        content.userInfo = original.userInfo
        return content
    }
    // 로그인 토큰을 다른 호스트로 보내는 리다이렉트는 따르지 않습니다.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }

    private func finish(_ content: UNNotificationContent) {
        lock.lock()
        let done = handler
        handler = nil
        lock.unlock()
        done?(content)
    }
    override func serviceExtensionTimeWillExpire() {
        session?.invalidateAndCancel()
        if let content = fallback { finish(content) }
    }
}
