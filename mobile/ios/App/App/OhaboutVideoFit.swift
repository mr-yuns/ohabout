import Foundation
import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// 웹 화면에 넘기는 까닭(OhaboutPhotosPlugin.swift)
enum PhotoProblem: String, Error {
    case tooLarge = "too_large"
    case offline
    case cancelled
    case noSpace = "no_space"
    case interrupted // 앱이 뒤로 가 iOS 가 멈춤. 앞으로 오면 다시 하면 돼요
    case failed
}

// 20MB 가 넘는 동영상 하나를 한도 안으로 줄이기(D-27). 크기는 웹 화면이 길이로 정해 줘요(app/core/videoFit.mjs).
// 정한 크기에서 시작해, 그래도 넘으면 1080 → 720 → 540 으로 내려가요. 찍은 자리·기기 같은 적힌 것은 옮기지 않고, 결과를 다시 읽어 남았으면 내보내지 않아요.
// 원본은 읽기만 해요. Capacitor 에 기대지 않아 같은 파일을 Mac 에서 실제 동영상으로 돌려 봐요(test/videoFitNative.test.mjs).
final class VideoFit {
    private static let sides: [(Int, String)] = [(1080, AVAssetExportPreset1920x1080), (720, AVAssetExportPreset1280x720), (540, AVAssetExportPreset960x540)]
    private static let tries = 4
    private static let away = [-11847, -11819] // operationInterrupted, mediaServicesWereReset: 이름은 iOS 에만 있어, Mac 에서도 시험하게 번호로 써요(AVError.h)

    /// 원본에 적힌 것(찍은 자리·때·기기) 대신 적을 빈칸. 나눔용 거르개(forSharing)만으로는 때와 기기가 남고, 빈 목록을 주면 주지 않은 것과 같아요.
    private static let blank: AVMetadataItem = {
        let item = AVMutableMetadataItem()
        item.identifier = .commonIdentifierSoftware
        item.value = " " as NSString
        item.dataType = kCMMetadataBaseDataType_UTF8 as String
        return item
    }()

    private let asset: AVAsset
    private let limit: Int
    private let target: Int
    private let output: URL
    private let work: DispatchQueue
    private var step: Int
    private var count = 0
    private var shown = 0.0
    private var session: AVAssetExportSession?
    private var stopped = false

    /// side: 처음 해 볼 크기(1080·720·540), limit: 넘으면 안 되는 바이트, target: 부품에 줄 한도(조금 넘길 수 있어 낮춘 값), output: 만들 파일. 이름의 확장자대로 만들어요. work: 부르는 쪽의 줄
    init(asset: AVAsset, side: Int, limit: Int, target: Int, output: URL, work: DispatchQueue) {
        self.asset = asset
        self.limit = limit
        self.target = target
        self.output = output
        self.work = work
        step = Self.sides.firstIndex { $0.0 <= side } ?? Self.sides.count - 1
    }

    /// 만들 자리가 있는지. extra: 그 앞에 함께 둘 것(원본을 옮겨 오는 양)
    static func roomy(_ folder: URL, for size: Int) -> Bool {
        guard let free = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage else { return true } // 알 수 없으면 해 보고, 모자라면 그때 멈춰요
        return free > Int64(size) + 50 * 1024 * 1024
    }

    static func problem(_ error: Error?) -> PhotoProblem {
        guard let error = error as NSError? else { return .failed }
        for cause in [error] + error.underlyingErrors.map({ $0 as NSError }) {
            if cause.domain == AVFoundationErrorDomain, cause.code == AVError.diskFull.rawValue { return .noSpace }
            if cause.domain == NSCocoaErrorDomain, cause.code == NSFileWriteOutOfSpaceError { return .noSpace }
            if cause.domain == NSPOSIXErrorDomain, cause.code == Int(ENOSPC) { return .noSpace }
            if cause.domain == AVFoundationErrorDomain, Self.away.contains(cause.code) { return .interrupted }
        }
        return .failed
    }

    func stop() {
        stopped = true
        session?.cancelExport()
        session = nil
        try? FileManager.default.removeItem(at: output)
    }

    /// work 줄에서 불러요. progress·done 도 그 줄에서 와요. 성공하면 만든 파일의 크기
    func start(progress: @escaping (Double) -> Void, done: @escaping (Result<Int, PhotoProblem>) -> Void) { attempt(target, progress, done) }

    private func attempt(_ target: Int, _ progress: @escaping (Double) -> Void, _ done: @escaping (Result<Int, PhotoProblem>) -> Void) {
        if stopped { done(.failure(.cancelled)); return }
        count += 1
        try? FileManager.default.removeItem(at: output)
        guard Self.roomy(output.deletingLastPathComponent(), for: limit * 2) else { done(.failure(.noSpace)); return }
        guard let session = AVAssetExportSession(asset: asset, presetName: Self.sides[step].1) else { done(.failure(.failed)); return }
        session.outputURL = output
        session.outputFileType = output.pathExtension.lowercased() == "mov" ? .mov : .mp4
        session.metadata = [Self.blank]
        session.metadataItemFilter = .forSharing()
        session.shouldOptimizeForNetworkUse = true
        session.fileLengthLimit = Int64(target) // 자르지 않고 화질을 낮춰 맞춰요(길이는 아래에서 다시 봐요)
        self.session = session
        let from = shown
        follow(session, from: from, progress) { [weak self] in self?.end(.failure(.failed), done) }
        session.exportAsynchronously { [self] in // 그만둬 버려진 뒤에도 답은 꼭 가게 붙들어요
            work.async {
                if self.stopped { done(.failure(.cancelled)); return }
                guard self.session === session else { return }
                self.session = nil
                guard session.status == .completed else { self.end(.failure(session.status == .cancelled ? .interrupted : Self.problem(session.error)), done); return }
                let made = AVURLAsset(url: self.output)
                let (was, now) = (self.asset.duration.seconds, made.duration.seconds)
                guard let size = try? FileManager.default.attributesOfItem(atPath: self.output.path)[.size] as? Int, size > 0, made.isPlayable, !PhotoFile.placed(made), abs(was - now) < max(1, was * 0.02) else { self.end(.failure(.failed), done); return }
                if size <= self.limit { progress(1); done(.success(size)); return }
                guard self.count < Self.tries else { self.end(.failure(.tooLarge), done); return }
                self.step = min(self.step + 1, Self.sides.count - 1)
                self.attempt(Int(Double(target) * Double(self.limit) / Double(size) * 0.95), progress, done)
            }
        }
    }

    private func end(_ result: Result<Int, PhotoProblem>, _ done: (Result<Int, PhotoProblem>) -> Void) {
        try? FileManager.default.removeItem(at: output)
        done(result)
    }

    /// 0.2초마다 어디까지 했는지 알려요. 다시 하게 되면 남은 고리를 나눠 써서 뒤로 가지 않아요. 30초 동안 조금도 나아가지 않으면 그만둬요.
    private func follow(_ session: AVAssetExportSession, from: Double, since: (part: Float, at: Date) = (0, Date()), _ progress: @escaping (Double) -> Void, stuck: @escaping () -> Void) {
        work.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self, self.session === session, !self.stopped else { return }
            let part = session.progress
            let moved = part > since.part ? (part, Date()) : since
            if Date().timeIntervalSince(moved.1) > 30 { self.session = nil; session.cancelExport(); stuck(); return }
            self.shown = max(self.shown, from + (1 - from) * 0.9 * Double(part))
            progress(self.shown)
            self.follow(session, from: from, since: moved, progress, stuck: stuck)
        }
    }

    /// 첫 장면 그림(JPEG). 줄이기를 기다리는 동안 보여요.
    static func poster(_ asset: AVAsset, edge: CGFloat = 480) -> Data? {
        let maker = AVAssetImageGenerator(asset: asset)
        maker.appliesPreferredTrackTransform = true
        maker.maximumSize = CGSize(width: edge, height: edge)
        guard let image = try? maker.copyCGImage(at: CMTime(value: 1, timescale: 10), actualTime: nil) else { return nil }
        let out = NSMutableData()
        guard let target = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        return CGImageDestinationFinalize(target) ? out as Data : nil
    }
}
