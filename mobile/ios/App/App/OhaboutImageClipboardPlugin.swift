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

    @objc func setPasteTarget(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        DispatchQueue.main.async {
            self.pasteTargetActive = active
            call.resolve()
        }
    }

    @objc func readImage(_ call: CAPPluginCall) {
        switch Self.readPasteboardImage() {
        case .image(let payload): call.resolve(payload)
        case .tooLarge: call.reject("클립보드 이미지가 20MB를 넘어요.")
        case .none: call.reject("클립보드에 붙여 넣을 이미지가 없어요.")
        }
    }

    /// 붙여넣기에서 읽은 이미지를 화면에 넘깁니다.
    func emitPaste(_ payload: [String: Any]) {
        notifyListeners("imagePaste", data: payload)
    }

    func emitPasteError(_ message: String) {
        notifyListeners("imagePaste", data: ["error": message])
    }

    enum PasteboardImage {
        case image([String: Any])
        case tooLarge
        case none
    }

    static func readPasteboardImage() -> PasteboardImage {
        let pasteboard = UIPasteboard.general
        let candidates: [(String, String, String)] = [
            (UTType.gif.identifier, "image/gif", "붙여넣은 이미지.gif"),
            (UTType.png.identifier, "image/png", "붙여넣은 이미지.png"),
            (UTType.jpeg.identifier, "image/jpeg", "붙여넣은 이미지.jpg"),
            (UTType.webP.identifier, "image/webp", "붙여넣은 이미지.webp"),
            (UTType.heic.identifier, "image/heic", "붙여넣은 이미지.heic")
        ]

        for (uti, mime, name) in candidates {
            guard let data = pasteboard.data(forPasteboardType: uti) else { continue }
            guard data.count <= maxBytes else { return .tooLarge }
            return .image(["mime": mime, "name": name, "data": data.base64EncodedString()])
        }

        // UIImage 로만 내놓는 앱도 있습니다. 이때는 GIF 움직임을 지킬 수 없어 원본 표현이 없을 때만 씁니다.
        if let image = pasteboard.image, let data = image.pngData() {
            guard data.count <= maxBytes else { return .tooLarge }
            return .image(["mime": "image/png", "name": "붙여넣은 이미지.png", "data": data.base64EncodedString()])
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
        switch OhaboutImageClipboardPlugin.readPasteboardImage() {
        case .image(let payload): clipboard.emitPaste(payload)
        case .tooLarge: clipboard.emitPasteError("이미지는 20MB까지 붙일 수 있어요.")
        case .none: break
        }
        if hasText { super.paste(sender) }
    }
}
