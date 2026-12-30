import UIKit
import AVFoundation
import Photos
import PhotosUI
import Capacitor

// 최근 사진 보여 주기(＋ 단추의 사진 판, src/bridge/recentPhotos.js).
// 읽기만 해요: 사진을 더하거나 고치거나 지우는 길, 찍은 자리(위치)를 읽는 길은 두지 않아요. 앱 밖으로 보내는 것도 없어요(보내기는 웹 화면이 지금까지의 첨부와 같은 길로 해요).
// 허용은 웹 화면이 ＋ 판을 처음 열 때(request)만 물어요. 사진 목록과 작은 그림은 그때그때 만들고 파일로 남기지 않아요.
// 고른 사진만 임시 폴더에 온전한 파일로 꺼내(prepare) 웹 화면이 조각으로 읽어 가고(read), 고르기를 그만두거나 다 읽으면 지워요(release·close).
// 20MB 가 넘는 동영상은 보낼 때 줄여요(fit, OhaboutVideoFit.swift): 보관함의 것은 번호로, 다른 데서 고른 것은 웹 화면이 조각으로 넘겨줘요(fitOpen·fitWrite). 판을 닫아도 이어서 해요.
@objc(OhaboutPhotosPlugin)
public final class OhaboutPhotosPlugin: CAPPlugin, CAPBridgedPlugin, PHPhotoLibraryChangeObserver {
    public let identifier = "OhaboutPhotosPlugin"
    public let jsName = "OhaboutPhotos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "albums", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "thumb", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "release", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fitOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fitWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fit", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    // 아래 값들은 모두 이 줄(work)에서만 읽고 써요. 사진이 수만 장이어도 화면 쪽 줄은 기다리지 않아요.
    private let work = DispatchQueue(label: "com.ohabout.photos", qos: .userInitiated)
    private let draw = DispatchQueue(label: "com.ohabout.photos.draw", qos: .userInitiated, attributes: .concurrent)
    private let images = PHCachingImageManager()
    private var found: PHFetchResult<PHAsset>?
    private var foundAlbum = ""
    private var assets: [String: PHAsset] = [:]
    private var watching = false
    private var jobs: [String: PhotoJob] = [:]
    private var fits: [String: FitJob] = [:]

    private static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("ohabout-photos", isDirectory: true)

    public override func load() {
        work.async { try? FileManager.default.removeItem(at: Self.folder) } // 지난번에 앱이 꺼지며 남은 것
    }

    // ---------- 허용

    private static func word(_ status: PHAuthorizationStatus) -> String {
        switch status {
        case .authorized: return "all"
        case .limited: return "limited"
        case .notDetermined: return "ask"
        case .restricted: return "blocked" // 자녀 보호 등으로 막혀 설정에서도 켤 수 없음
        default: return "off"
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["status": Self.word(PHPhotoLibrary.authorizationStatus(for: .readWrite)), "camera": Self.cameraWord()])
    }

    /// 카메라 허용(읽기만, 묻는 것은 iOS 가 카메라를 처음 열 때). 거절된 채 열면 iOS 는 까닭 없이 창을 닫아 웹 화면이 먼저 알려요.
    private static func cameraWord() -> String {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return "all"
        case .notDetermined: return "ask"
        case .restricted: return "blocked"
        default: return "off"
        }
    }

    // .readWrite: 사진을 읽을 수 있는 단 하나의 단계예요(iOS 에는 읽기만 하는 단계가 없음).
    @objc func request(_ call: CAPPluginCall) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in call.resolve(["status": Self.word(status)]) }
    }

    /// 일부만 허용했을 때 보여 줄 사진을 더 고르는 iOS 창
    @objc func pickMore(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let view = self?.bridge?.viewController else { call.reject("unavailable", "unavailable"); return }
            PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: view) { _ in
                self?.work.async { self?.found = nil; call.resolve() }
            }
        }
    }

    /// 설정 앱의 이 앱 자리(사진 권한). page 가 "notifications" 면 그 안의 알림 화면을 바로 열고, 열지 못하면 첫 자리로
    @objc func openSettings(_ call: CAPPluginCall) {
        let pages = (call.getString("page") == "notifications" ? [UIApplication.openNotificationSettingsURLString] : []) + [UIApplication.openSettingsURLString]
        DispatchQueue.main.async { Self.open(pages.compactMap { URL(string: $0) }, call) }
    }

    private static func open(_ pages: [URL], _ call: CAPPluginCall) {
        guard let url = pages.first else { call.reject("unavailable", "unavailable"); return }
        UIApplication.shared.open(url) { opened in
            if opened { call.resolve() } else { open(Array(pages.dropFirst()), call) }
        }
    }

    // ---------- 목록과 작은 그림

    private static func photosAndVideos() -> PHFetchOptions {
        let options = PHFetchOptions()
        options.predicate = NSPredicate(format: "mediaType == %d || mediaType == %d", PHAssetMediaType.image.rawValue, PHAssetMediaType.video.rawValue)
        return options
    }

    /// 앨범 하나의 사진(오래된 것부터). 맨 뒤가 가장 최근이라 뒤에서부터 읽어요.
    private static func fetch(_ album: String) -> PHFetchResult<PHAsset> {
        let options = photosAndVideos()
        if !album.isEmpty {
            guard let picked = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [album], options: nil).firstObject else { return PHFetchResult<PHAsset>() }
            return PHAsset.fetchAssets(in: picked, options: options)
        }
        // 사진 앱의 '최근 항목'과 같은 차례(찍은 날이 아니라 보관함에 들어온 차례)
        if PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized,
           let recents = PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: .smartAlbumUserLibrary, options: nil).firstObject {
            return PHAsset.fetchAssets(in: recents, options: options)
        }
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        return PHAsset.fetchAssets(with: options)
    }

    private var readable: Bool {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        return status == .authorized || status == .limited
    }

    /// 가장 최근 것부터 from 번째에서 count 장. { total, items: [{ id, at, seconds? }] } seconds 는 동영상만.
    @objc func list(_ call: CAPPluginCall) {
        let album = call.getString("album") ?? ""
        let from = max(0, call.getInt("from") ?? 0)
        let count = min(300, max(1, call.getInt("count") ?? 60))
        work.async { [self] in
            guard readable else { call.reject("denied", "denied"); return }
            if !watching { watching = true; PHPhotoLibrary.shared().register(self) }
            if found == nil || foundAlbum != album {
                found = Self.fetch(album)
                foundAlbum = album
            }
            guard let found else { call.resolve(["total": 0, "items": []]); return }
            let total = found.count
            var items: [[String: Any]] = []
            for i in from..<max(from, min(total, from + count)) {
                let asset = found.object(at: total - 1 - i)
                assets[asset.localIdentifier] = asset
                var item: [String: Any] = ["id": asset.localIdentifier]
                if let date = asset.creationDate { item["at"] = Int(date.timeIntervalSince1970 * 1000) }
                if asset.mediaType == .video { item["seconds"] = Int(asset.duration.rounded()) }
                items.append(item)
            }
            call.resolve(["total": total, "items": items])
        }
    }

    /// 큰 목록의 제목에서 고르는 앨범. key 가 있으면 웹 화면이 앱 언어로 이름을 붙이고, 없으면 사용자가 지은 이름(title)
    @objc func albums(_ call: CAPPluginCall) {
        work.async { [self] in
            guard readable else { call.reject("denied", "denied"); return }
            let options = Self.photosAndVideos()
            var out: [[String: Any]] = []
            let smart: [(PHAssetCollectionSubtype, String)] = [(.smartAlbumFavorites, "favorites"), (.smartAlbumVideos, "videos"), (.smartAlbumScreenshots, "screenshots")]
            for (subtype, key) in smart {
                guard let album = PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: subtype, options: nil).firstObject else { continue }
                let count = PHAsset.fetchAssets(in: album, options: options).count
                if count > 0 { out.append(["id": album.localIdentifier, "key": key, "count": count]) }
            }
            PHAssetCollection.fetchAssetCollections(with: .album, subtype: .albumRegular, options: nil).enumerateObjects { album, _, _ in
                let count = PHAsset.fetchAssets(in: album, options: options).count
                if count > 0, let title = album.localizedTitle { out.append(["id": album.localIdentifier, "title": title, "count": count]) }
            }
            call.resolve(["albums": out])
        }
    }

    private func asset(_ id: String) -> PHAsset? {
        if let known = assets[id] { return known }
        let found = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject
        if let found { assets[id] = found }
        return found
    }

    /// 정사각형 작은 그림(JPEG). 기기에 있는 것으로만 만들어요: 원본이 iCloud 에만 있어도 기기에 남은 흐린 그림을 써요.
    @objc func thumb(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("missing id", "failed"); return }
        let side = CGFloat(min(600, max(60, call.getInt("px") ?? 300)))
        work.async { [self] in
            guard readable, let asset = asset(id) else { call.reject("gone", "gone"); return }
            let options = PHImageRequestOptions()
            options.deliveryMode = .opportunistic
            options.resizeMode = .fast
            options.isNetworkAccessAllowed = false
            var best: UIImage?
            var done = false
            images.requestImage(for: asset, targetSize: CGSize(width: side, height: side), contentMode: .aspectFill, options: options) { [draw] image, info in
                if let image { best = image }
                if done || (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
                done = true
                let picked = best
                draw.async {
                    guard let picked, let data = Self.square(picked, side: side) else { call.reject("failed", "failed"); return }
                    call.resolve(["data": data.base64EncodedString()])
                }
            }
        }
    }

    private static func square(_ image: UIImage, side: CGFloat) -> Data? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let scale = side / max(1, min(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).jpegData(withCompressionQuality: 0.72) { context in
            UIColor.white.setFill() // 비치는 그림(PNG)의 바탕
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }
    }

    // ---------- 고른 사진 꺼내기

    /// 고른 사진 하나를 온전한 파일로 꺼내요. iCloud 에만 있으면 받는 동안 photoProgress { id, part(0~1) } 를 알려요.
    /// → { name, mime, size }. 결과는 iOS 의 [사진] 고르기가 웹 화면에 넘기는 것과 같게: HEIC·RAW 는 JPEG 로, Live Photo 는 사진만, HEVC 동영상은 H.264 로.
    /// 동영상이 max 를 넘으면 꺼내지 않고 { big: true, name, mime, size, seconds, poster(첫 장면 JPEG) } 만 알려요. 줄이기는 보낼 때 따로 해요(fit).
    /// keepMax: 사진은 이 크기까지 꺼내 줘요. 웹 화면이 줄여 보내요(src/bridge/videoFit.js).
    /// 찍은 자리(위치)는 빼요: iOS 의 고르기 창은 '위치가 포함됨'이라고 알리고 끄게 해 주지만 우리 판에는 그 표시가 없어서, 모르는 사이에 나가지 않게요.
    @objc func prepare(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("missing id", "failed"); return }
        let most = call.getInt("max") ?? Int.max
        let keep = call.getInt("keepMax") ?? most
        work.async { [self] in
            guard readable, let asset = asset(id) else { call.reject("gone", "gone"); return }
            drop(id)
            let limit = asset.mediaType == .video ? most : max(most, keep)
            let job = PhotoJob(asset: asset, folder: Self.folder, limit: limit, images: images, work: work)
            jobs[id] = job
            job.start(progress: { [weak self] part in
                self?.notifyListeners("photoProgress", data: ["id": id, "part": part])
            }, done: { [weak self] result in
                switch result {
                case .success(let file):
                    guard self?.jobs[id] === job else { job.stop(); call.reject("cancelled", "cancelled"); return }
                    call.resolve(["name": file.name, "mime": file.mime, "size": file.size])
                case .failure(.tooLarge) where job.big != nil:
                    let big = job.big ?? [:]
                    if self?.jobs[id] === job { self?.drop(id) }
                    call.resolve(big)
                case .failure(let problem):
                    if self?.jobs[id] === job { self?.drop(id) }
                    call.reject(problem.rawValue, problem.rawValue)
                }
            })
        }
    }

    /// 꺼낸 파일을 조각으로 읽어 가요(한 번에 크게 넘기면 화면이 멈칫해서).
    @objc func read(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("missing id", "failed"); return }
        let from = max(0, call.getInt("from") ?? 0)
        let count = min(2 * 1024 * 1024, max(1, call.getInt("count") ?? 0))
        work.async { [self] in
            guard let url = jobs[id]?.file?.url ?? fits[id]?.made, let handle = try? FileHandle(forReadingFrom: url) else { call.reject("gone", "gone"); return }
            defer { try? handle.close() }
            do {
                try handle.seek(toOffset: UInt64(from))
                call.resolve(["data": (try handle.read(upToCount: count) ?? Data()).base64EncodedString()])
            } catch { call.reject("failed", "failed") }
        }
    }

    private func drop(_ id: String) {
        jobs.removeValue(forKey: id)?.stop()
        fits.removeValue(forKey: id)?.stop()
    }

    // ---------- 큰 동영상 줄이기. id 는 웹 화면이 정한 번호(사진의 번호와 겹치지 않음)

    /// 보관함 밖에서 고른 동영상(iOS 고르기 창·파일·카메라)을 받을 자리를 만들어요. size: 원본의 크기
    @objc func fitOpen(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let name = call.getString("name"), let size = call.getInt("size"), size > 0 else { call.reject("missing id", "failed"); return }
        work.async { [self] in
            drop(id)
            guard let job = try? FitJob(folder: Self.folder, name: name) else { call.reject("failed", "failed"); return }
            guard VideoFit.roomy(job.home, for: size) else { job.stop(); call.reject("no_space", "no_space"); return }
            fits[id] = job
            call.resolve()
        }
    }

    @objc func fitWrite(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        let text = call.getString("data") ?? ""
        work.async { [self] in
            guard let job = fits[id] else { call.reject("cancelled", "cancelled"); return }
            guard let data = Data(base64Encoded: text) else { call.reject("failed", "failed"); return }
            do { try job.add(data); call.resolve() } catch {
                let why = VideoFit.problem(error).rawValue
                call.reject(why, why)
            }
        }
    }

    /// 줄이기: photo 가 있으면 보관함의 그 동영상(iCloud 에만 있으면 받아서), picked 가 있으면 고르기 창에서 받아 둔 것(OhaboutPickPlugin.swift), 없으면 fitOpen 으로 받아 둔 것. 어디까지 했는지 photoProgress { id, part } 로 알려요.
    /// side·max·target: 처음 해 볼 크기, 넘으면 안 되는 크기, 부품에 줄 한도(app/core/videoFit.mjs) → { size }. 만든 것은 read 로 읽어 가고 release 로 지워요.
    @objc func fit(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let side = call.getInt("side"), let max = call.getInt("max"), let target = call.getInt("target") else { call.reject("missing id", "failed"); return }
        let photo = call.getString("photo")
        let picked = call.getString("picked")
        let name = call.getString("name") ?? "video.mov"
        work.async { [self] in
            var found: PHAsset?
            if let photo {
                drop(id)
                guard readable, let asset = asset(photo), let job = try? FitJob(folder: Self.folder, name: name) else { call.reject("gone", "gone"); return }
                found = asset
                fits[id] = job
            } else if let picked {
                drop(id)
                guard let source = PickedFile.url(picked), let job = try? FitJob(folder: Self.folder, name: name, from: source) else { call.reject("gone", "gone"); return }
                fits[id] = job
            }
            guard let job = fits[id] else { call.reject("cancelled", "cancelled"); return }
            job.begin()
            job.start(photo: found, images: images, side: side, max: max, target: target, work: work, progress: { [weak self] part in
                self?.notifyListeners("photoProgress", data: ["id": id, "part": part])
            }, done: { [weak self] result in
                job.finish()
                switch result {
                case .success(let size):
                    guard self?.fits[id] === job else { job.stop(); call.reject("cancelled", "cancelled"); return }
                    call.resolve(["size": size])
                case .failure(let problem):
                    if photo != nil || picked != nil || problem != .interrupted, self?.fits[id] === job { self?.drop(id) } // 넘겨받은 원본은 앱이 앞으로 오면 다시 써요
                    call.reject(problem.rawValue, problem.rawValue)
                }
            })
        }
    }

    @objc func release(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        work.async { [self] in drop(id); call.resolve() }
    }

    /// 모두 그만두고 지우기: 로그인이 바뀌었거나 웹 화면이 다시 시작함(앞 화면이 줄이던 동영상이 남아 있음)
    @objc func clear(_ call: CAPPluginCall) {
        work.async { [self] in
            for id in Array(jobs.keys) + Array(fits.keys) { drop(id) }
            call.resolve()
        }
    }

    /// 판을 닫음: 받던 것을 멈추고, 꺼낸 파일과 기억해 둔 목록을 모두 버려요.
    @objc func close(_ call: CAPPluginCall) {
        work.async { [self] in
            for id in Array(jobs.keys) { drop(id) }
            if watching { watching = false; PHPhotoLibrary.shared().unregisterChangeObserver(self) }
            images.stopCachingImagesForAllAssets()
            assets = [:]
            found = nil
            foundAlbum = ""
            call.resolve()
        }
    }

    public func photoLibraryDidChange(_ changeInstance: PHChange) {
        work.async { [self] in
            guard let old = found, let change = changeInstance.changeDetails(for: old) else { return }
            guard change.hasIncrementalChanges == false || !change.insertedObjects.isEmpty || !change.removedObjects.isEmpty || change.hasMoves || !change.changedObjects.isEmpty else { return }
            found = change.fetchResultAfterChanges
            for asset in change.changedObjects { assets[asset.localIdentifier] = asset }
            notifyListeners("photosChanged", data: [:])
        }
    }
}

/// 고른 사진 하나를 꺼내는 일. work 줄에서만 불러요.
private final class PhotoJob {
    struct File { let url: URL; let name: String; let mime: String; let size: Int }

    private let asset: PHAsset
    private let folder: URL
    private let limit: Int
    private let images: PHImageManager
    private let work: DispatchQueue
    private var request: PHImageRequestID?
    private var export: AVAssetExportSession?
    private var stopped = false
    private var home: URL? // 이 사진 하나만의 임시 폴더
    private(set) var file: File?
    private var movie: AVAsset?
    private(set) var big: [String: Any]? // 한도를 넘는 동영상이면 웹 화면에 알릴 것

    init(asset: PHAsset, folder: URL, limit: Int, images: PHImageManager, work: DispatchQueue) {
        self.asset = asset
        self.folder = folder
        self.limit = limit
        self.images = images
        self.work = work
    }

    func stop() {
        stopped = true
        if let request { images.cancelImageRequest(request) }
        export?.cancelExport()
        if let home { try? FileManager.default.removeItem(at: home) }
        home = nil
        file = nil
    }

    /// 한도를 넘는 동영상: 줄일 수 있는지 웹 화면이 정하게 길이와 첫 장면을 알려요
    private func tell() {
        guard let movie, asset.mediaType == .video else { return }
        let source = (movie as? AVURLAsset)?.url
        let film = PhotoFile.film(movie, from: source)
        let size = source.flatMap { try? $0.resourceValues(forKeys: [.fileSizeKey]).fileSize } ?? file?.size ?? 0
        big = ["big": true, "name": "\(baseName).\(film.ext)", "mime": film.mime, "size": size, "seconds": movie.duration.seconds, "poster": VideoFit.poster(movie)?.base64EncodedString() ?? ""]
    }

    func start(progress: @escaping (Double) -> Void, done: @escaping (Result<File, PhotoProblem>) -> Void) {
        let finish: (Result<File, PhotoProblem>) -> Void = { [weak self] result in
            guard let self else { return }
            if case .failure(.tooLarge) = result, !self.stopped { self.tell(); self.stop(); done(result); return }
            if case .success(let file) = result {
                self.file = file
                if self.stopped { self.stop(); done(.failure(.cancelled)); return }
                if file.size > self.limit { self.tell(); self.stop(); done(.failure(.tooLarge)); return } // H.264 로 바꾸니 넘친 것도
            } else if self.stopped { done(.failure(.cancelled)); return }
            done(result)
        }
        if asset.mediaType == .video { video(progress, finish) } else { image(progress, finish) }
    }

    /// 보관함에 적힌 파일 이름(확장자 없이). 고친 사진도 처음 이름을 써요.
    private var baseName: String {
        let all = PHAssetResource.assetResources(for: asset)
        let main = all.first { $0.type == .photo || $0.type == .video } ?? all.first
        let name = ((main?.originalFilename ?? "") as NSString).deletingPathExtension
        return name.isEmpty ? "IMG" : name
    }

    static func problem(_ info: [AnyHashable: Any]?) -> PhotoProblem {
        if (info?[PHImageCancelledKey] as? Bool) == true { return .cancelled }
        guard let error = info?[PHImageErrorKey] as? NSError else { return .failed }
        let causes = [error] + error.underlyingErrors.map { $0 as NSError }
        if (info?[PHImageResultIsInCloudKey] as? Bool) == true || causes.contains(where: { $0.domain == NSURLErrorDomain || $0.domain == "CKErrorDomain" || ($0 as? PHPhotosError)?.code == .networkAccessRequired || ($0 as? PHPhotosError)?.code == .networkError }) { return .offline }
        return .failed
    }

    private func place(_ name: String) throws -> URL {
        let home = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        self.home = home
        return home.appendingPathComponent(name)
    }

    private func made(_ url: URL, _ name: String, _ mime: String) -> Result<File, PhotoProblem> {
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0 else { return .failure(.failed) }
        return .success(File(url: url, name: name, mime: mime, size: size))
    }

    // ---------- 사진

    private func image(_ progress: @escaping (Double) -> Void, _ done: @escaping (Result<File, PhotoProblem>) -> Void) {
        let options = PHImageRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        options.progressHandler = { part, _, _, _ in progress(part) }
        request = images.requestImageDataAndOrientation(for: asset, options: options) { [weak self] data, _, _, info in
            guard let self else { return }
            self.work.async {
                guard let data else { done(.failure(Self.problem(info))); return }
                guard let picture = PhotoFile.picture(data) else { done(.failure(.failed)); return }
                do {
                    let name = "\(self.baseName).\(picture.ext)"
                    let url = try self.place(name)
                    try picture.data.write(to: url, options: .completeFileProtection)
                    done(self.made(url, name, picture.mime))
                } catch { done(.failure(.failed)) }
            }
        }
    }

    // ---------- 동영상

    private func video(_ progress: @escaping (Double) -> Void, _ done: @escaping (Result<File, PhotoProblem>) -> Void) {
        let options = PHVideoRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        // 받기(iCloud)와 바꾸기(H.264)를 한 고리로 이어 보여요: 받았으면 0~0.8 이 받기, 나머지가 바꾸기
        let got = Fetched()
        options.progressHandler = { part, _, _, _ in // 폰에 이미 있는 것도 한 번 1 을 알려요. 그것은 받은 것이 아니에요
            if part > 0, part < 1 { got.some = true }
            if got.some { progress(part * 0.8) }
        }
        request = images.requestAVAsset(forVideo: asset, options: options) { [weak self] found, _, info in
            guard let self else { return }
            self.work.async {
                guard let found else { done(.failure(Self.problem(info))); return }
                if self.stopped { done(.failure(.cancelled)); return }
                self.movie = found
                let source = (found as? AVURLAsset)?.url
                // HEVC 를 H.264 로 바꾸면 더 커져요. 원본부터 한도를 넘으면 바꾸지 않고 바로 알려요(줄이기는 보낼 때).
                if let source, let size = try? source.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > self.limit { done(.failure(.tooLarge)); return }
                self.write(found, from: source, start: got.some ? 0.8 : 0, progress, done)
            }
        }
    }

    /// 어디서나 재생되는 형식으로, 찍은 자리를 빼고 옮겨요. again: 그대로 옮기지 못해 H.264 로 다시 만드는 것
    private func write(_ found: AVAsset, from source: URL?, start: Double, again: Bool = false, _ progress: @escaping (Double) -> Void, _ done: @escaping (Result<File, PhotoProblem>) -> Void) {
        let film = PhotoFile.film(found, from: source)
        let whole = film.whole && !again
        let name = "\(baseName).\(film.ext)"
        let retry = { [self] in
            if let home { try? FileManager.default.removeItem(at: home) }
            home = nil
            if whole { write(found, from: source, start: start, again: true, progress, done) } else { done(.failure(.failed)) }
        }
        guard let url = try? place(name) else { done(.failure(.failed)); return }
        guard let session = PhotoFile.session(found, whole: whole, to: url) else { retry(); return }
        export = session
        follow(session, from: start, progress, stuck: { done(.failure(.failed)) })
        session.exportAsynchronously { [weak self] in
            self?.work.async {
                guard let self, self.export === session else { return }
                self.export = nil
                if self.stopped || session.status == .cancelled { done(.failure(.cancelled)); return }
                if session.status == .completed, !PhotoFile.placed(AVURLAsset(url: url)) { done(self.made(url, name, film.mime)); return }
                retry()
            }
        }
    }

    fileprivate final class Fetched { var some = false }

    /// 바꾸는 동안 0.2초마다 어디까지 했는지 알려요. 30초 동안 조금도 나아가지 않으면 끝없이 기다리지 않고 가져오지 못한 것으로 끝내요(그 사진에서 다시 받을 수 있음).
    private func follow(_ session: AVAssetExportSession, from: Double, since: (part: Float, at: Date) = (0, Date()), _ progress: @escaping (Double) -> Void, stuck: @escaping () -> Void) {
        work.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self, self.export === session, !self.stopped else { return }
            let part = session.progress
            let moved = part > since.part ? (part, Date()) : since
            if Date().timeIntervalSince(moved.1) > 30 { self.export = nil; session.cancelExport(); stuck(); return }
            progress(from + (1 - from) * Double(part))
            self.follow(session, from: from, since: moved, progress, stuck: stuck)
        }
    }
}

/// 줄이는 동영상 하나. work 줄에서만 불러요. 자기 폴더에 원본(넘겨받은 것)과 만든 것을 두고, 끝나면(stop) 폴더째 지워요.
private final class FitJob {
    let home: URL
    private let source: URL
    private let output: URL
    private var fit: VideoFit?
    private var request: PHImageRequestID?
    private weak var images: PHImageManager?
    private var stopped = false
    private var done = false
    private var night = UIBackgroundTaskIdentifier.invalid

    /// 다 만든 파일
    var made: URL? { done ? output : nil }

    /// from: 이미 폰에 있는 원본(읽기만 하고 지우지 않아요)
    init(folder: URL, name: String, from: URL? = nil) throws {
        home = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let ext = (name as NSString).pathExtension.lowercased()
        let kind = ["mov", "mp4", "m4v"].contains(ext) ? ext : "mov"
        source = from ?? home.appendingPathComponent("in.\(kind)")
        output = home.appendingPathComponent("out.\(kind)")
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    }

    func add(_ data: Data) throws {
        if !FileManager.default.fileExists(atPath: source.path) {
            guard FileManager.default.createFile(atPath: source.path, contents: nil, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]) else { throw CocoaError(.fileWriteUnknown) }
        }
        let handle = try FileHandle(forWritingTo: source)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
    }

    /// 앱이 뒤로 가도 iOS 가 주는 만큼(30초쯤)은 이어서 해요. 더 걸리면 멈췄다가 앞으로 오면 다시 해요(interrupted).
    func begin() {
        DispatchQueue.main.async {
            guard self.night == .invalid else { return }
            self.night = UIApplication.shared.beginBackgroundTask { self.finish() }
        }
    }

    func finish() {
        DispatchQueue.main.async {
            guard self.night != .invalid else { return }
            UIApplication.shared.endBackgroundTask(self.night)
            self.night = .invalid
        }
    }

    func stop() {
        stopped = true
        if let request { images?.cancelImageRequest(request) }
        fit?.stop()
        fit = nil
        try? FileManager.default.removeItem(at: home)
        finish()
    }

    func start(photo: PHAsset?, images: PHImageManager, side: Int, max: Int, target: Int, work: DispatchQueue, progress: @escaping (Double) -> Void, done: @escaping (Result<Int, PhotoProblem>) -> Void) {
        let run = { [weak self] (movie: AVAsset, from: Double) in
            guard let self, !self.stopped else { done(.failure(.cancelled)); return }
            let fit = VideoFit(asset: movie, side: side, limit: max, target: target, output: self.output, work: work)
            self.fit = fit
            fit.start(progress: { progress(from + (1 - from) * $0) }, done: { result in
                if case .success = result { self.done = true }
                done(result)
            })
        }
        guard let photo else { run(AVURLAsset(url: source), 0); return }
        self.images = images
        let options = PHVideoRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        let got = PhotoJob.Fetched()
        options.progressHandler = { part, _, _, _ in // 폰에 이미 있는 것도 한 번 1 을 알려요. 그것은 받은 것이 아니에요
            if part > 0, part < 1 { got.some = true }
            if got.some { progress(part * 0.5) }
        }
        request = images.requestAVAsset(forVideo: photo, options: options) { found, _, info in
            work.async {
                guard let found else { done(.failure(PhotoJob.problem(info))); return }
                run(found, got.some ? 0.5 : 0)
            }
        }
    }
}
