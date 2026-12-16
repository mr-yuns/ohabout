import UIKit
import WebKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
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
        // 시작 화면(LaunchScreen)과 웹 화면이 첫 그림 전까지 같은 바탕색이게 해요(밝게 흰색, 어둡게 앱 바탕 #0b0d12).
        // 시스템 기본(systemBackground)은 어둡게에서 순수 검정이라 첫 그림 때 바탕이 한 번 바뀌어 보였어요.
        if let launch = UIColor(named: "LaunchBackground") {
            webView?.backgroundColor = launch
            webView?.scrollView.backgroundColor = launch
        }
        let clipboard = OhaboutImageClipboardPlugin()
        bridge?.registerPluginInstance(clipboard)
        (webView as? OhaboutWebView)?.clipboard = clipboard
        bridge?.registerPluginInstance(OhaboutBadgePlugin())
        bridge?.registerPluginInstance(OhaboutNotificationPreviewPlugin())
        bridge?.registerPluginInstance(OhaboutMotionPlugin())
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
