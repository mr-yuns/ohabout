import Foundation
import AVFoundation
import ImageIO
import UniformTypeIdentifiers

// 고른 사진·동영상을 보낼 파일로 바꾸기(OhaboutPhotosPlugin.swift 가 씀): 받는 쪽 어디서나 열리는 형식으로, 찍은 자리(위치)는 빼고.
// 뺀 뒤에는 결과를 다시 읽어, 위치가 남았으면 내보내지 않아요(nil). 원본을 대신 보내는 길은 없어요.
// Capacitor 에 기대지 않아 같은 파일을 Mac 에서 실제 사진·동영상으로 돌려 봐요(test/photoFileNative.test.mjs).
enum PhotoFile {
    struct Picture { let data: Data; let mime: String; let ext: String }

    // ---------- 사진

    /// 그대로 보내는 형식. 나머지(HEIC·RAW 등)는 받는 쪽 어디서나 열리게 JPEG 로 바꿔요.
    private static let asIs: [(UTType, String, String)] = [(.jpeg, "image/jpeg", "jpeg"), (.png, "image/png", "png"), (.gif, "image/gif", "gif"), (.webP, "image/webp", "webp")]

    /// 뺄 것이 없는 사진은 한 바이트도 바꾸지 않아요. 이름과 종류는 처음 형식이 아니라 만들어진 내용대로예요.
    static func picture(_ data: Data) -> Picture? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = kind(source) else { return nil }
        guard asIs.contains(where: { type.conforms(to: $0.0) }) else { return rebuilt(source, as: .jpeg) }
        if !placed(data) { return named(data) }
        return edited(source) ?? rebuilt(source, as: type)
    }

    private static func kind(_ source: CGImageSource) -> UTType? { CGImageSourceGetType(source).flatMap { UTType($0 as String) } }

    private static func named(_ data: Data) -> Picture? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let type = kind(source), let (_, mime, ext) = asIs.first(where: { type.conforms(to: $0.0) }) else { return nil }
        return Picture(data: data, mime: mime, ext: ext)
    }

    /// 만든 것을 다시 읽어 위치가 없을 때만
    private static func checked(_ data: NSMutableData) -> Picture? { placed(data as Data) ? nil : named(data as Data) }

    /// 위치만 빼요. 그림은 다시 만들지 않아 화질이 그대로예요. 형식에 따라 빼라는 말이 듣지 않기도 해서(PNG) 결과를 꼭 다시 읽어요.
    private static func edited(_ source: CGImageSource) -> Picture? {
        let out = NSMutableData()
        // 적힌 것(방향·찍은 때 등)을 함께 넘겨야 그대로 남아요. 위치만 빼라고 하면 방향까지 사라져 사진이 누워 보여요.
        var options: [CFString: Any] = [kCGImageMetadataShouldExcludeGPS: true]
        if let written = CGImageSourceCopyMetadataAtIndex(source, 0, nil) { options[kCGImageDestinationMetadata] = written }
        guard let type = CGImageSourceGetType(source), let target = CGImageDestinationCreateWithData(out, type, CGImageSourceGetCount(source), nil),
              CGImageDestinationCopyImageSource(target, source, options as CFDictionary, nil) else { return nil }
        return checked(out)
    }

    /// 위치 없이 다시 만들어요(방향·찍은 때·HDR 밝기 그림은 그대로, 움직이는 그림은 장면마다). 폰이 만들지 못하는 형식(WebP)은 JPEG, 바탕이 비치면 PNG 로.
    private static func rebuilt(_ source: CGImageSource, as type: UTType) -> Picture? {
        let writable = (CGImageDestinationCopyTypeIdentifiers() as? [String] ?? []).contains(type.identifier)
        let main = CGImageSourceGetPrimaryImageIndex(source)
        let clear = (CGImageSourceCopyPropertiesAtIndex(source, main, nil) as? [CFString: Any])?[kCGImagePropertyHasAlpha] as? Bool == true
        let shape = writable ? type : clear ? .png : .jpeg
        let frames = shape == .gif || shape == .png && type == .png ? Array(0..<CGImageSourceGetCount(source)) : [main]
        let out = NSMutableData()
        guard !frames.isEmpty, let target = CGImageDestinationCreateWithData(out, shape.identifier as CFString, frames.count, nil) else { return nil }
        if frames.count > 1, let whole = CGImageSourceCopyProperties(source, nil) { CGImageDestinationSetProperties(target, whole) } // 되풀이 횟수
        for i in frames { CGImageDestinationAddImageFromSource(target, source, i, [kCGImageDestinationLossyCompressionQuality: 0.9, kCGImageDestinationPreserveGainMap: true, kCGImagePropertyGPSDictionary: kCFNull as Any] as CFDictionary) }
        return CGImageDestinationFinalize(target) ? checked(out) : nil
    }

    /// 찍은 자리가 적힌 사진인지: 카메라가 적은 칸(EXIF)과 편집 앱이 적은 글(XMP) 모두. 읽는 부품이 모르는 자리에 적힌 것도 글자로 찾아요.
    static func placed(_ data: Data) -> Bool {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return false }
        for i in 0..<CGImageSourceGetCount(source) {
            if (CGImageSourceCopyPropertiesAtIndex(source, i, nil) as? [CFString: Any])?[kCGImagePropertyGPSDictionary] != nil { return true }
            var found = false
            if let written = CGImageSourceCopyMetadataAtIndex(source, i, nil) {
                CGImageMetadataEnumerateTagsUsingBlock(written, nil, nil) { path, _ in
                    found = (path as String).contains("GPS")
                    return !found
                }
            }
            if found { return true }
        }
        return data.range(of: Data("GPSLatitude".utf8)) != nil
    }

    // ---------- 동영상

    /// 보낼 모양: H.264 는 그림·소리를 그대로 옮기고(whole), HEVC 등은 어디서나 재생되는 H.264 로 바꿔요.
    static func film(_ asset: AVAsset, from source: URL?) -> (whole: Bool, mime: String, ext: String) {
        let whole = plays(asset)
        return whole && source?.pathExtension.lowercased() == "mp4" ? (whole, "video/mp4", "mp4") : (whole, "video/quicktime", "mov")
    }

    /// 어느 쪽이든 찍은 자리를 빼며 옮겨요(forSharing). 위치가 있는지 먼저 묻고 없으면 그대로 베끼는 길은 두지 않아요: 시간마다 적는 위치 줄은 머리만 읽어서는 보이지 않아요.
    static func session(_ asset: AVAsset, whole: Bool, to url: URL) -> AVAssetExportSession? {
        guard let session = AVAssetExportSession(asset: asset, presetName: whole ? AVAssetExportPresetPassthrough : AVAssetExportPresetHighestQuality) else { return nil }
        session.outputURL = url
        session.outputFileType = url.pathExtension == "mp4" ? .mp4 : .mov
        session.metadataItemFilter = .forSharing()
        session.fileLengthLimit = 0
        return session
    }

    /// 찍은 자리가 적힌 동영상인지: 머리, 줄마다 적힌 것, 시간마다 적는 줄
    static func placed(_ asset: AVAsset) -> Bool {
        let isPlace = { (id: String) in id.lowercased().contains("location") || id.contains("xyz") || id.contains("loci") }
        let tracks = asset.tracks
        if (asset.metadata + asset.commonMetadata + tracks.flatMap { $0.metadata }).contains(where: { $0.identifier.map { isPlace($0.rawValue) } == true }) { return true }
        return tracks.contains { track in
            track.mediaType == .metadata && track.formatDescriptions.contains { (CMMetadataFormatDescriptionGetIdentifiers($0 as! CMMetadataFormatDescription) as? [String] ?? []).contains(where: isPlace) }
        }
    }

    /// 바꾸지 않고 그대로 보내도 어디서나 재생되는 동영상(H.264)인지
    private static func plays(_ asset: AVAsset) -> Bool {
        let codecs = asset.tracks(withMediaType: .video).flatMap { track in track.formatDescriptions.map { CMFormatDescriptionGetMediaSubType($0 as! CMFormatDescription) } }
        return !codecs.isEmpty && codecs.allSatisfy { $0 == kCMVideoCodecType_H264 }
    }
}
