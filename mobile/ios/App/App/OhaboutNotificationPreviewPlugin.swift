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
    @objc func setSession(_ call: CAPPluginCall) {
        guard let session = call.getObject("session"), session["serverUrl"] as? String == PreviewMessage.serverOrigin,
              let token = session["token"] as? String, !token.isEmpty,
              let userId = session["userId"] as? Int, userId > 0,
              PreviewMessage.validNotificationSession(session["notificationSession"]), session["keys"] is [String: String] else {
            call.reject("알림 미리 보기 정보를 저장하지 못했어요."); return
        }
        do { try PreviewStore.save(session); call.resolve(["version": 1]) }
        catch { call.reject("알림 미리 보기 정보를 저장하지 못했어요.") }
    }
    @objc func clearSession(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        do { try PreviewStore.clear(); call.resolve() }
        catch { call.reject("알림 미리 보기 정보를 지우지 못했어요.") }
    }
}
