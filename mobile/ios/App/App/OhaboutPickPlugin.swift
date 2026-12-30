import UIKit
import PhotosUI
import UniformTypeIdentifiers
import Capacitor

// ＋ 판의 [파일]·[사진]이 바로 여는 iOS 고르기 창(src/bridge/pickFile.js). 웹 화면의 파일 칸은 "사진 보관함·찍기·파일 선택"을 한 번 더 물어서 써요.
// 두 창 모두 iOS 가 따로 띄우는 것이라 사진 허용을 묻지 않고, 앱은 고른 것만 받아요. 앱 밖으로 보내는 것도, 기록에 남기는 것도 없어요.
// 고른 것은 임시 폴더에 두고 웹 화면이 조각으로 읽어 가면(read) 지워요(release). 한도를 넘는 것은 읽지 않게 크기만 알려요: 동영상이나 keepMax 안의 것이면 줄여 보낼 수 있어 남겨 두고(held), 아니면 바로 지워요.
@objc(OhaboutPickPlugin)
public final class OhaboutPickPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    public let identifier = "OhaboutPickPlugin"
    public let jsName = "OhaboutPick"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "files", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "photos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    private let work = DispatchQueue(label: "com.ohabout.pick", qos: .userInitiated)
    private var waiting: CAPPluginCall? // 창이 떠 있는 동안의 부탁. 화면 줄(main)에서만 읽고 써요
    private weak var shown: UIViewController? // 떠 있는 창. 화면 줄에서만
    private var fetching: [String: CAPPluginCall] = [:] // 골랐고 가져오는 중인 부탁. 화면 줄에서만
    private let intake = PickedIntake()

    public override func load() {
        work.async { PickedFile.clear() } // 지난번에 앱이 꺼지며 남은 것
    }

    // ---------- 창 열기. 두 창 모두 → { files: [{ id, name, mime, size } | { …, big: true, held?, seconds?, poster? } | { name, failed: true }] }, 그만두면 빈 목록

    /// 파일 앱의 창. iCloud 에만 있는 것은 이 창이 받는 동안을 보여 주고, 다 받은 사본을 줘요. max: 이보다 크면 크기만 알림 · keepMax: 그래도 이 크기까지는 남겨 둠
    @objc func files(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
            picker.allowsMultipleSelection = (call.getInt("many") ?? 1) > 1
            picker.delegate = self
            self.show(picker, call)
        }
    }

    /// iOS 의 사진 고르기 창. many: 고를 수 있는 수. HEIC·HEVC 는 어디서나 열리는 형식으로 받아요
    @objc func photos(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            var config = PHPickerConfiguration()
            config.filter = .any(of: [.images, .videos])
            config.selectionLimit = max(1, call.getInt("many") ?? 1)
            config.selection = .ordered
            config.preferredAssetRepresentationMode = .compatible
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.show(picker, call)
        }
    }

    private func show(_ picker: UIViewController, _ call: CAPPluginCall) {
        guard let view = bridge?.viewController, view.presentedViewController == nil else { call.reject("unavailable", "unavailable"); return }
        done([])
        waiting = call
        shown = picker
        picker.presentationController?.delegate = self
        view.present(picker, animated: true)
    }

    private func done(_ files: [[String: Any]]) {
        waiting?.resolve(["files": files])
        waiting = nil
    }

    /// 창을 끌어내려 닫음
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { done([]) }
    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done([]) }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = take(urls.count) else { // 그사이 모두 지웠음(clear): iOS 가 준 사본도 남기지 않아요
            work.async { for url in urls { try? FileManager.default.removeItem(at: url) } }
            return
        }
        work.async {
            let limit = call.getInt("max") ?? Int.max
            let keep = call.getInt("keepMax") ?? 0
            call.resolve(["files": urls.map { url in PickedFile.keep(url, as: url.lastPathComponent).told(limit, keep: keep) ?? Self.failed(url.lastPathComponent) }])
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard !results.isEmpty else { done([]); return }
        guard let call = take(results.count) else { return }
        let limit = call.getInt("max") ?? Int.max
        let keep = call.getInt("keepMax") ?? 0
        var out = [[String: Any]?](repeating: nil, count: results.count) // work 줄에서만 써요. 고른 차례 그대로
        let mine = intake.begin()
        fetching[call.callbackId] = call
        let all = DispatchGroup()
        for (i, result) in results.enumerated() {
            let source = result.itemProvider
            let name = source.suggestedName ?? "IMG"
            let still = source.hasItemConformingToTypeIdentifier(UTType.image.identifier) // Live Photo 는 사진만
            all.enter()
            // iCloud 에만 있으면 여기서 받아요. 준 파일은 이 안에서만 있어, 나가기 전에 옮겨요
            intake.hold(source.loadFileRepresentation(forTypeIdentifier: (still ? UTType.image : UTType.movie).identifier) { url, _ in
                let kept = url.flatMap { url in self.intake.take(mine) { still ? PickedFile.picture(url, name) : PickedFile.keep(url, as: "\(name).\(url.pathExtension)") } }
                self.work.async {
                    out[i] = kept.told(limit, keep: keep) ?? Self.failed(name)
                    all.leave()
                }
            }, mine)
        }
        all.notify(queue: .main) {
            guard let call = self.fetching.removeValue(forKey: call.callbackId) else { return } // 가져오는 사이에 모두 지웠고 이미 답했음
            call.resolve(["files": out.compactMap { $0 }])
        }
    }

    /// 골랐음: 가져오기가 오래 걸리면 웹 화면이 알릴 수 있게 먼저 말해요
    private func take(_ count: Int) -> CAPPluginCall? {
        let call = waiting
        waiting = nil
        if call != nil { notifyListeners("taken", data: ["count": count]) }
        return call
    }

    private static func failed(_ name: String) -> [String: Any] { ["name": name, "failed": true] }

    // ---------- 읽어 가기

    @objc func read(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let from = max(0, call.getInt("from") ?? 0)
        let count = min(2 * 1024 * 1024, max(1, call.getInt("count") ?? 0))
        work.async {
            guard let url = PickedFile.url(id), let handle = try? FileHandle(forReadingFrom: url) else { call.reject("gone", "gone"); return }
            defer { try? handle.close() }
            do {
                try handle.seek(toOffset: UInt64(from))
                call.resolve(["data": (try handle.read(upToCount: count) ?? Data()).base64EncodedString()])
            } catch { call.reject("failed", "failed") }
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        work.async { PickedFile.drop(id); call.resolve() }
    }

    /// 모두 지우기: 로그인이 바뀌었거나 웹 화면이 다시 시작함(앞 화면이 번호를 잃음). 떠 있는 창은 닫고, 가져오던 것은 멈추고 빈 답을 줘요
    @objc func clear(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.shown?.presentingViewController?.dismiss(animated: true)
            self.done([])
            self.intake.stop()
            for call in self.fetching.values { call.resolve(["files": []]) }
            self.fetching = [:]
            self.work.async { PickedFile.clear(); call.resolve() }
        }
    }
}
