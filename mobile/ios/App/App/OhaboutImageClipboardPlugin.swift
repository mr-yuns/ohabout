import UIKit
import WebKit
import UniformTypeIdentifiers
import Capacitor

// 클립보드 이미지 붙여넣기.
// iOS 의 웹 화면은 글자 입력칸(textarea)에 이미지만 복사돼 있으면 '붙여넣기' 메뉴를 보이지 않고, 붙여 넣어도 웹 쪽 paste 이벤트에 이미지가 오지 않습니다.
// 그래서 메시지 입력칸에 포커스가 있을 때만(setPasteTarget) 웹 화면(OhaboutWebView)이 붙여넣기를 받아 이미지를 직접 읽고 'imagePaste' 로 화면에 넘깁니다.
// 사용자가 붙여넣기를 누른 그 순간에만 읽으므로 iOS 의 "붙여넣기 허용" 확인 창이 뜨지 않습니다.
@objc(OhaboutImageClipboardPlugin)
public class OhaboutImageClipboardPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "OhaboutImageClipboardPlugin"
    public let jsName = "OhaboutImageClipboard"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "readImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPasteTarget", returnType: CAPPluginReturnPromise)
    ]

    static let maxBytes = 20 * 1024 * 1024

    /// 메시지 입력칸에 포커스가 있는지(웹 화면이 알려 줌). 메인 스레드에서만 읽고 씁니다.
    private(set) var pasteTargetActive = false
    /// 붙여넣은 이미지 파일 이름(확장자 없이). 웹 화면이 앱 언어로 알려 주고(setPasteTarget·readImage 의 name), 없으면 기본 이름입니다.
    private(set) var pasteName: String?

    static let defaultName = "붙여넣은 이미지" // 웹 화면이 name 을 주지 않을 때(옛 화면)만 쓰는 기본 이름

    /// 웹 화면이 준 이름을 파일 이름으로 쓸 수 있게 다듬습니다(경로 문자 제거, 60자까지). 비면 nil.
    static func cleanName(_ value: String?) -> String? {
        guard let value = value else { return nil }
        let text = String(value.replacingOccurrences(of: "/", with: " ").trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        return text.isEmpty ? nil : text
    }

    @objc func setPasteTarget(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        let name = Self.cleanName(call.getString("name"))
        DispatchQueue.main.async {
            self.pasteTargetActive = active
            if let name = name { self.pasteName = name }
            call.resolve()
        }
    }

    @objc func readImage(_ call: CAPPluginCall) {
        switch Self.readPasteboardImage(baseName: Self.cleanName(call.getString("name"))) {
        case .image(let payload): call.resolve(payload)
        case .tooLarge: call.reject("The clipboard image is larger than 20 MB.", "image_too_large")
        case .none: call.reject("There is no image on the clipboard.", "clipboard_empty")
        }
    }

    /// 붙여넣기에서 읽은 이미지를 화면에 넘깁니다.
    func emitPaste(_ payload: [String: Any]) {
        notifyListeners("imagePaste", data: payload)
    }

    /// code 는 웹 화면이 자기 언어 글로 바꿉니다(bridge/imageClipboard.js).
    func emitPasteError(_ code: String) {
        notifyListeners("imagePaste", data: ["error": code])
    }

    enum PasteboardImage {
        case image([String: Any])
        case tooLarge
        case none
    }

    static func readPasteboardImage(baseName: String? = nil) -> PasteboardImage {
        let base = baseName ?? defaultName
        let pasteboard = UIPasteboard.general
        let candidates: [(String, String, String)] = [
            (UTType.gif.identifier, "image/gif", "\(base).gif"),
            (UTType.png.identifier, "image/png", "\(base).png"),
            (UTType.jpeg.identifier, "image/jpeg", "\(base).jpg"),
            (UTType.webP.identifier, "image/webp", "\(base).webp"),
            (UTType.heic.identifier, "image/heic", "\(base).heic")
        ]

        for (uti, mime, name) in candidates {
            guard let data = pasteboard.data(forPasteboardType: uti) else { continue }
            guard data.count <= maxBytes else { return .tooLarge }
            return .image(["mime": mime, "name": name, "data": data.base64EncodedString()])
        }

        // UIImage 로만 내놓는 앱도 있습니다. 이때는 GIF 움직임을 지킬 수 없어 원본 표현이 없을 때만 씁니다.
        if let image = pasteboard.image, let data = image.pngData() {
            guard data.count <= maxBytes else { return .tooLarge }
            return .image(["mime": "image/png", "name": "\(base).png", "data": data.base64EncodedString()])
        }
        return .none
    }
}

/// 메시지 입력칸에서 이미지 붙여넣기를 받는 웹 화면. 붙여넣기 메뉴를 보일지(canPerformAction)와 붙여넣기(paste)만 바꿉니다.
final class OhaboutWebView: WKWebView {
    weak var clipboard: OhaboutImageClipboardPlugin?

    private var imagePasteReady: Bool {
        guard let clipboard, clipboard.pasteTargetActive else { return false }
        return UIPasteboard.general.hasImages
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(UIResponderStandardEditActions.paste(_:)) && imagePasteReady { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        guard imagePasteReady, let clipboard else {
            super.paste(sender)
            return
        }
        // 글자도 함께 복사돼 있으면(예: 웹 페이지의 그림과 주소) 글자는 웹 화면이 평소처럼 붙여 넣습니다.
        let hasText = UIPasteboard.general.hasStrings
        switch OhaboutImageClipboardPlugin.readPasteboardImage(baseName: clipboard.pasteName) {
        case .image(let payload): clipboard.emitPaste(payload)
        case .tooLarge: clipboard.emitPasteError("paste_too_large")
        case .none: break
        }
        if hasText { super.paste(sender) }
    }
}
