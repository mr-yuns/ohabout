import UIKit
import UserNotifications
import Capacitor

// 앱 아이콘 배지와 알림 센터 정리(src/bridge/badge.js).
// 배지 수는 JS 가 서버의 안 읽은 수(GET /api/me/badge)를 받아 넘겨줍니다. 알림에 실려 온 배지는 읽어도 그대로 남기 때문입니다.
@objc(OhaboutBadgePlugin)
public class OhaboutBadgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutBadgePlugin"
    public let jsName = "OhaboutBadge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setCount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearThread", returnType: CAPPluginReturnPromise)
    ]

    // 아이콘 배지를 count 로 둡니다(0 이면 지움).
    @objc func setCount(_ call: CAPPluginCall) {
        let count = max(0, call.getInt("count") ?? 0)
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(count) { error in
                if let error = error {
                    call.reject("Could not set the badge: \(error.localizedDescription)", "badge_failed")
                } else {
                    call.resolve()
                }
            }
        } else {
            DispatchQueue.main.async {
                UIApplication.shared.applicationIconBadgeNumber = count
                call.resolve()
            }
        }
    }

    // 알림 센터에 남은 알림 가운데 thread-id 가 같은 것(같은 채널, room-<번호>)을 지웁니다.
    @objc func clearThread(_ call: CAPPluginCall) {
        guard let threadId = call.getString("threadId"), !threadId.isEmpty else {
            call.reject("threadId is required.", "thread_id_required")
            return
        }
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { delivered in
            let ids = delivered
                .filter { $0.request.content.threadIdentifier == threadId }
                .map { $0.request.identifier }
            if !ids.isEmpty {
                center.removeDeliveredNotifications(withIdentifiers: ids)
            }
            call.resolve(["removed": ids.count])
        }
    }
}
