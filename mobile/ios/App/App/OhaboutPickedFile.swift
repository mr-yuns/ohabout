import Foundation
import AVFoundation
import UniformTypeIdentifiers

// 고르기 창에서 받은 파일을 웹 화면이 읽어 갈 때까지 두는 자리(OhaboutPickPlugin.swift 가 씀).
// Capacitor 에 기대지 않아 같은 파일을 Mac 에서 실제 파일로 돌려 봐요(test/pickedFileNative.test.mjs).

/// 고른 파일 하나. 자기 폴더에 두고 번호(폴더 이름)로 찾아요. 큰 동영상은 사진 부품이 번호로 바로 읽어 줄여요(OhaboutPhotosPlugin.fit 의 picked).
struct PickedFile {
    static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("ohabout-picks", isDirectory: true)

    let id: String
    let url: URL

    static func url(_ id: String) -> URL? {
        guard UUID(uuidString: id) != nil else { return nil } // 번호가 아닌 글로 다른 자리를 읽지 못하게
        return try? FileManager.default.contentsOfDirectory(at: folder.appendingPathComponent(id), includingPropertiesForKeys: nil).first
    }

    static func drop(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        try? FileManager.default.removeItem(at: folder.appendingPathComponent(id))
    }

    static func clear() { try? FileManager.default.removeItem(at: folder) }

    private static func place(_ name: String) -> PickedFile? {
        let id = UUID().uuidString
        let home = folder.appendingPathComponent(id, isDirectory: true)
        guard (try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)) != nil else { return nil }
        return PickedFile(id: id, url: home.appendingPathComponent(name.replacingOccurrences(of: "/", with: "_"))) // 이름 하나가 폴더로 나뉘지 않게
    }

    /// 받은 파일을 옮겨 둬요. 폴더로 된 문서(.rtfd·옛 .pages 등)는 iOS 가 묶어 주는 zip 으로
    static func keep(_ given: URL, as name: String) -> PickedFile? {
        let folded = (try? given.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true
        guard let kept = place(folded ? "\(name).zip" : name) else { return nil }
        var moved = false
        if folded {
            NSFileCoordinator().coordinate(readingItemAt: given, options: .forUploading, error: nil) { moved = (try? FileManager.default.moveItem(at: $0, to: kept.url)) != nil }
            try? FileManager.default.removeItem(at: given)
        } else { moved = (try? FileManager.default.moveItem(at: given, to: kept.url)) != nil }
        if !moved { drop(kept.id) }
        return moved ? kept : nil
    }

    /// 사진은 최근 사진에서 고른 것과 같게: 어디서나 열리는 형식으로, 찍은 자리는 빼고(OhaboutPhotoFile.swift)
    static func picture(_ given: URL, _ name: String) -> PickedFile? {
        guard let data = try? Data(contentsOf: given), let picture = PhotoFile.picture(data), let kept = place("\(name).\(picture.ext)") else { return nil }
        guard (try? picture.data.write(to: kept.url)) != nil else { drop(kept.id); return nil }
        return kept
    }

    /// 웹 화면에 알릴 것. keep: 한도를 넘는 것도 이 크기까지는 남겨 둬요(held). 웹 화면이 줄이거나 묶어 보내요
    func told(_ limit: Int, keep: Int = 0) -> [String: Any]? {
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { Self.drop(id); return nil }
        let type = UTType(filenameExtension: url.pathExtension)
        var out: [String: Any] = ["id": id, "name": url.lastPathComponent, "mime": type?.preferredMIMEType ?? "", "size": size]
        guard size > limit else { return out }
        out["big"] = true
        if type?.conforms(to: .movie) == true {
            let movie = AVURLAsset(url: url)
            out["seconds"] = movie.duration.seconds.isFinite ? movie.duration.seconds : 0
            out["poster"] = VideoFit.poster(movie)?.base64EncodedString() ?? ""
        } else if size <= keep { out["held"] = true } else { Self.drop(id) }
        return out
    }
}

/// 사진 고르기 창에서 가져오는 중인 것들(iCloud 에서 받는 것 포함). 멈추면(stop) 받던 것을 취소하고, 그 앞에 고른 것은 뒤늦게 와도 들이지 않아요. 어느 줄에서 불러도 돼요
final class PickedIntake {
    private let lock = NSLock()
    private var round = 0
    private var coming: [Progress] = []

    /// 새로 고른 묶음의 차례
    func begin() -> Int { lock.withLock { round } }

    /// 받는 중인 것을 멈출 수 있게 들고 있어요. 이미 멈춘 차례면 바로 취소해요
    func hold(_ progress: Progress, _ mine: Int) {
        let late = lock.withLock {
            coming.removeAll { $0.isFinished || $0.isCancelled }
            if mine == round { coming.append(progress) }
            return mine != round
        }
        if late { progress.cancel() }
    }

    /// 온 것을 옮겨 둬요(make). 멈춘 차례면 옮기지 않고, 옮기는 사이에 멈췄으면 바로 지워요
    func take(_ mine: Int, _ make: () -> PickedFile?) -> PickedFile? {
        guard begin() == mine else { return nil }
        let kept = make()
        guard let kept, begin() == mine else { kept.map { PickedFile.drop($0.id) }; return nil }
        return kept
    }

    func stop() {
        let old: [Progress] = lock.withLock { round += 1; defer { coming = [] }; return coming }
        for progress in old { progress.cancel() } // 취소하면 바로 끝남을 알려 오기도 해서 자물쇠 밖에서
    }
}

extension Optional where Wrapped == PickedFile {
    func told(_ limit: Int, keep: Int = 0) -> [String: Any]? { flatMap { $0.told(limit, keep: keep) } }
}
