import Foundation
import AVFoundation

// 동영상 줄이기 부품(ios/App/App/OhaboutVideoFit.swift)을 실제 동영상으로 돌려 보는 작은 프로그램. 부르는 쪽: test/videoFitNative.test.mjs
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let work = DispatchQueue(label: "work")

/// 위쪽에서 잔무늬가 움직이는 동영상. 위치·기기·찍은 때를 머리에, 위치를 시간마다 적는 줄에도 적어요.
/// 이 Mac 의 동영상 부품을 다른 프로그램이 쓰고 있으면 쓰기가 도중에 멈춰요(24 Mbps 로 만드는 이 시험만의 일). 쉬었다 다시 해요.
func movie(_ url: URL, seconds: Int, turned: Bool = false) {
    for tried in 1...5 {
        try? FileManager.default.removeItem(at: url)
        guard let why = write(url, seconds: seconds, turned: turned) else { return }
        FileHandle.standardError.write(Data("시험 동영상을 만들지 못함(\(tried)): \(why)\n".utf8))
        sleep(UInt32(tried * 2))
    }
    exit(3)
}

/// → 만들지 못한 까닭
private func write(_ url: URL, seconds: Int, turned: Bool) -> String? {
    let writer = try! AVAssetWriter(outputURL: url, fileType: .mov)
    let size = (1920, 1080)
    let film = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.0, AVVideoHeightKey: size.1, AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 24_000_000]])
    if turned { film.transform = CGAffineTransform(rotationAngle: .pi / 2) }
    let frames = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: film, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: size.0, kCVPixelBufferHeightKey as String: size.1])
    writer.add(film)
    func item(_ id: AVMetadataIdentifier, _ value: String, _ type: CFString = kCMMetadataBaseDataType_UTF8) -> AVMutableMetadataItem {
        let item = AVMutableMetadataItem()
        item.identifier = id; item.value = value as NSString; item.dataType = type as String
        return item
    }
    writer.metadata = [item(.quickTimeMetadataLocationISO6709, "+37.5666+126.9780/"), item(.quickTimeMetadataMake, "MakerMark"), item(.quickTimeMetadataModel, "ModelMark"), item(.quickTimeMetadataCreationDate, "2021-03-04T05:06:07+0900")]
    var made: CMFormatDescription?
    CMMetadataFormatDescriptionCreateWithMetadataSpecifications(allocator: nil, metadataType: kCMMetadataFormatType_Boxed, metadataSpecifications: [[kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier: AVMetadataIdentifier.quickTimeMetadataLocationISO6709.rawValue, kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType: kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709] as CFDictionary] as CFArray, formatDescriptionOut: &made)
    let notes = AVAssetWriterInputMetadataAdaptor(assetWriterInput: AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: made!))
    writer.add(notes.assetWriterInput)
    guard writer.startWriting() else { return String(describing: writer.error) }
    writer.startSession(atSourceTime: .zero)
    notes.append(AVTimedMetadataGroup(items: [item(.quickTimeMetadataLocationISO6709, "+37.5666+126.9780/", kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709)], timeRange: CMTimeRange(start: .zero, duration: CMTime(value: 1, timescale: 2))))
    notes.assetWriterInput.markAsFinished()
    var seed = UInt64(7)
    let noise = (0..<(size.0 * 4 * 64)).map { _ -> UInt8 in seed = seed &* 6364136223846793005 &+ 1442695040888963407; return UInt8(truncatingIfNeeded: seed >> 40) }
    for i in 0..<(seconds * 15) {
        while !film.isReadyForMoreMediaData && writer.status == .writing { usleep(1000) }
        guard writer.status == .writing, let pool = frames.pixelBufferPool else { return String(describing: writer.error) } // 쓰기가 멈추면 pool 이 없어져요
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer)
        CVPixelBufferLockBaseAddress(buffer!, [])
        let base = CVPixelBufferGetBaseAddress(buffer!)!, row = CVPixelBufferGetBytesPerRow(buffer!)
        noise.withUnsafeBytes { from in for y in 0..<size.1 { if y < size.1 / 4 { memcpy(base + y * row, from.baseAddress! + ((y * 97 + i * 1013) % (noise.count - size.0 * 4)), size.0 * 4) } else { memset(base + y * row, Int32((y + i) % 200), size.0 * 4) } } }
        CVPixelBufferUnlockBaseAddress(buffer!, [])
        frames.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 15))
    }
    film.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    return writer.status == .completed ? nil : String(describing: writer.error)
}

func facts(_ url: URL) -> [String: Any] {
    let asset = AVURLAsset(url: url)
    let bytes = (try? Data(contentsOf: url)) ?? Data()
    let track = asset.tracks(withMediaType: .video).first
    let shape = track.map { $0.naturalSize.applying($0.preferredTransform) } ?? .zero
    return ["size": bytes.count, "seconds": (asset.duration.seconds * 10).rounded() / 10, "width": Int(abs(shape.width)), "height": Int(abs(shape.height)), "playable": asset.isPlayable,
            "h264": track.map { ($0.formatDescriptions as! [CMFormatDescription]).allSatisfy { CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 } } ?? false,
            "place": PhotoFile.placed(asset), "marks": ["+37.5666", "MakerMark", "ModelMark", "2021-03-04"].filter { bytes.range(of: Data($0.utf8)) != nil }]
}

var out: [String: Any] = [:]
func fit(_ name: String, _ source: URL, side: Int, limit: Int, target: Int, ext: String, stopAfter: Double? = nil) {
    let output = folder.appendingPathComponent("out-\(name).\(ext)")
    let one = VideoFit(asset: AVURLAsset(url: source), side: side, limit: limit, target: target, output: output, work: work)
    let done = DispatchSemaphore(value: 0)
    var row: [String: Any] = [:]
    var parts: [Double] = []
    work.async {
        one.start(progress: { parts.append($0) }, done: { result in
            switch result {
            case .success(let size): row["ok"] = size
            case .failure(let problem): row["problem"] = problem.rawValue
            }
            done.signal()
        })
    }
    if let stopAfter { work.asyncAfter(deadline: .now() + stopAfter) { one.stop() } }
    if done.wait(timeout: .now() + 60) == .timedOut { row["problem"] = "timeout" }
    row["parts"] = parts
    row["left"] = FileManager.default.fileExists(atPath: output.path)
    if row["ok"] != nil { row["after"] = facts(output) }
    out[name] = row
    try? FileManager.default.removeItem(at: output)
}

let (wide, tall, broken) = (folder.appendingPathComponent("wide.mov"), folder.appendingPathComponent("tall.mov"), folder.appendingPathComponent("broken.mov"))
movie(wide, seconds: 5); movie(tall, seconds: 2, turned: true)
try! Data("not a movie".utf8).write(to: broken)
out["wide"] = facts(wide); out["tall"] = facts(tall)
fit("mov", wide, side: 1080, limit: 6_000_000, target: 5_200_000, ext: "MOV")
fit("mp4", wide, side: 720, limit: 5_000_000, target: 4_400_000, ext: "mp4")
fit("m4v", tall, side: 540, limit: 2_000_000, target: 1_700_000, ext: "m4v")
fit("again", wide, side: 1080, limit: 1_500_000, target: 4_400_000, ext: "mov") // 처음 것은 넘침
fit("never", wide, side: 540, limit: 2_000, target: 1_700, ext: "mov")
fit("stopped", wide, side: 1080, limit: 5_000_000, target: 4_400_000, ext: "mov", stopAfter: 0.3)
fit("broken", broken, side: 1080, limit: 5_000_000, target: 4_400_000, ext: "mov")
out["untouched"] = (facts(wide)["marks"] as! [String]).count
out["poster"] = VideoFit.poster(AVURLAsset(url: tall)).flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }.flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) }.map { [$0.width, $0.height] } ?? []
out["full"] = VideoFit.problem(NSError(domain: AVFoundationErrorDomain, code: AVError.diskFull.rawValue)).rawValue
out["full2"] = VideoFit.problem(NSError(domain: AVFoundationErrorDomain, code: -11800, userInfo: [NSUnderlyingErrorKey: NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))])).rawValue
out["behind"] = VideoFit.problem(NSError(domain: AVFoundationErrorDomain, code: -11847)).rawValue
out["roomy"] = [VideoFit.roomy(folder, for: 1), VideoFit.roomy(folder, for: Int.max / 4)]
print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
