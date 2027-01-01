import UIKit
import WebKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        // 웹 화면이 첫 그림을 그리기 전까지 보이는 바탕: 기기 밝기가 아니라 앱에서 고른 테마(밝게·어둡게)를 따라요(OhaboutLaunchTheme).
        window?.backgroundColor = OhaboutLaunchTheme.background()
        window?.rootViewController = OhaboutBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

final class OhaboutBridgeViewController: CAPBridgeViewController {
    // 메시지 입력칸에 이미지를 붙여 넣을 수 있게 웹 화면을 OhaboutWebView 로 만듭니다(OhaboutImageClipboardPlugin.swift).
    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        OhaboutWebView(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        // 웹 화면이 첫 그림 전까지 앱 바탕과 같은 색이게 해요(밝게 흰색, 어둡게 앱 바탕 #0b0d12).
        // 시스템 기본(systemBackground)은 어둡게에서 순수 검정이라 첫 그림 때 바탕이 한 번 바뀌어 보였어요.
        // 앱에서 밝게·어둡게를 골랐으면 기기 밝기와 달라도 그 테마의 바탕을 써요(시스템 따르기면 기기 밝기).
        // 시작 화면(LaunchScreen.storyboard)은 앱 코드가 돌기 전에 시스템이 그려서 앱 테마를 알 수 없어요(기기 밝기 그대로).
        if let launch = OhaboutLaunchTheme.background() {
            view.backgroundColor = launch
            webView?.backgroundColor = launch
            webView?.scrollView.backgroundColor = launch
        }
        let clipboard = OhaboutImageClipboardPlugin()
        bridge?.registerPluginInstance(clipboard)
        (webView as? OhaboutWebView)?.clipboard = clipboard
        bridge?.registerPluginInstance(OhaboutBadgePlugin())
        bridge?.registerPluginInstance(OhaboutNotificationPreviewPlugin())
        bridge?.registerPluginInstance(OhaboutMotionPlugin())
        bridge?.registerPluginInstance(OhaboutThemePlugin())
        bridge?.registerPluginInstance(OhaboutAppIconPlugin())
        bridge?.registerPluginInstance(OhaboutPhotosPlugin())
        bridge?.registerPluginInstance(OhaboutPickPlugin())
    }
}

// 앱 테마의 밝기('light'·'dark'·'system'): 웹 화면(ui/theme.js)이 계정 설정의 테마를 그릴 때마다 남기고, 다음 실행의 첫 바탕색에 써요.
enum OhaboutLaunchTheme {
    static let key = "ohabout.theme.mode"

    static func style() -> UIUserInterfaceStyle {
        switch UserDefaults.standard.string(forKey: key) {
        case "light": return .light
        case "dark": return .dark
        default: return .unspecified
        }
    }

    // 시스템 따르기(또는 아직 남긴 값이 없음)면 기기 밝기를 따르는 색 그대로, 밝게·어둡게면 그 밝기로 정한 색.
    static func background() -> UIColor? {
        guard let color = UIColor(named: "LaunchBackground") else { return nil }
        let style = style()
        return style == .unspecified ? color : color.resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
    }
}

@objc(OhaboutThemePlugin)
public final class OhaboutThemePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutThemePlugin"
    public let jsName = "OhaboutTheme"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "setLaunchTheme", returnType: CAPPluginReturnPromise)]

    @objc func setLaunchTheme(_ call: CAPPluginCall) {
        let mode = call.getString("mode") ?? "system"
        guard ["light", "dark", "system"].contains(mode) else {
            call.reject("unknown mode")
            return
        }
        UserDefaults.standard.set(mode, forKey: OhaboutLaunchTheme.key)
        // 지금 실행에서도 웹 화면 뒤 바탕(끝을 넘겨 당길 때 보이는 곳)을 같은 색으로 맞춰요.
        DispatchQueue.main.async { [weak self] in
            guard let color = OhaboutLaunchTheme.background(), let webView = self?.bridge?.webView else { return }
            webView.backgroundColor = color
            webView.scrollView.backgroundColor = color
            webView.superview?.backgroundColor = color
        }
        call.resolve()
    }
}

@objc(OhaboutMotionPlugin)
public final class OhaboutMotionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutMotionPlugin"
    public let jsName = "OhaboutMotion"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "getPreference", returnType: CAPPluginReturnPromise)]

    public override func load() {
        let notifications = NotificationCenter.default
        notifications.addObserver(self, selector: #selector(preferenceChanged),
                                  name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        notifications.addObserver(self, selector: #selector(preferenceChanged),
                                  name: UIAccessibility.voiceOverStatusDidChangeNotification, object: nil)
        notifications.addObserver(self, selector: #selector(preferenceChanged),
                                  name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc func getPreference(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(Self.preferences()) }
    }

    @objc private func preferenceChanged() {
        DispatchQueue.main.async { [weak self] in
            self?.notifyListeners("changed", data: Self.preferences())
        }
    }

    private static func preferences() -> [String: Bool] {
        ["reduced": UIAccessibility.isReduceMotionEnabled, "voiceOver": UIAccessibility.isVoiceOverRunning]
    }
}

// 홈 화면 아이콘 고르기(설정 › 화면, src/bridge/appIcon.js). 고를 수 있는 색은 app/core/appIcon.mjs, 그림은 Assets 의 AppIcon-<색> 이에요.
// 바꾸면 iOS 가 "아이콘을 변경했습니다" 창을 스스로 띄워요(앱이 끌 수 없음).
@objc(OhaboutAppIconPlugin)
public final class OhaboutAppIconPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutAppIconPlugin"
    public let jsName = "OhaboutAppIcon"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise)
    ]
    private static let standard = "sea"
    private static let others = ["blue", "violet", "sunset", "candy", "aurora", "forest", "ink"]

    @objc func get(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let name = UIApplication.shared.alternateIconName ?? ""
            call.resolve(["icon": name.hasPrefix("AppIcon-") ? String(name.dropFirst("AppIcon-".count)) : Self.standard])
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        let icon = call.getString("icon") ?? ""
        guard icon == Self.standard || Self.others.contains(icon) else {
            call.reject("unknown icon")
            return
        }
        let name = icon == Self.standard ? nil : "AppIcon-\(icon)"
        DispatchQueue.main.async {
            guard UIApplication.shared.alternateIconName != name else { call.resolve(); return }
            UIApplication.shared.setAlternateIconName(name) { error in
                if let error = error { call.reject("Could not change the icon: \(error.localizedDescription)", "icon_failed") } else { call.resolve() }
            }
        }
    }
}
