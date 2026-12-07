import Capacitor
import UserNotifications

@objc(OhaboutNotificationPreviewPlugin)
public class OhaboutNotificationPreviewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutNotificationPreviewPlugin"
    public let jsName = "OhaboutNotificationPreview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearSession", returnType: CAPPluginReturnPromise)
    ]
    // session.locale: 앱에서 고른 언어 코드(선택). 알림 확장이 알림 글의 언어를 고르는 데 씁니다(PreviewText).
    @objc func setSession(_ call: CAPPluginCall) {
        guard let session = call.getObject("session"), session["serverUrl"] as? String == PreviewMessage.serverOrigin,
              let token = session["token"] as? String, !token.isEmpty,
              let userId = session["userId"] as? Int, userId > 0,
              PreviewMessage.validNotificationSession(session["notificationSession"]), session["keys"] is [String: String] else {
            call.reject("Could not save the notification preview session.", "preview_session_invalid"); return
        }
        do { try PreviewStore.save(session); call.resolve(["version": 1]) }
        catch { call.reject("Could not save the notification preview session.", "preview_save_failed") }
    }
    @objc func clearSession(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        do { try PreviewStore.clear(); call.resolve() }
        catch { call.reject("Could not clear the notification preview session.", "preview_clear_failed") }
    }
}
