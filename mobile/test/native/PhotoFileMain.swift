import Foundation
import AVFoundation
import CoreMedia
import ImageIO
import UniformTypeIdentifiers

// OhaboutPhotoFile.swift 를 실제 사진·동영상으로 돌려요(photoFileNative.test.mjs).
// 인자: 견본·결과를 둘 폴더. 그 안의 in/ 에 놓인 사진과, 여기서 만드는 JPEG·PNG·HEIC·TIFF·동영상을 하나씩 바꿔 out/ 에 두고 읽은 것을 JSON 으로 적어요.
// 폴더 뒤에 read 를 주면 만들지 않고 그 폴더의 것을 읽기만 해요(app/core/placeless.mjs 가 고친 것).
let root = URL(fileURLWithPath: CommandLine.arguments[1])
let given = root.appendingPathComponent("in"), made = root.appendingPathComponent("out"), plain = root.appendingPathComponent("plain")

// ---------- 견본 만들기

func canvas(_ w: Int, _ h: Int) -> CGImage {
    let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    for i in 0..<w { c.setFillColor(red: CGFloat(i) / CGFloat(w), green: 0.4, blue: 0.7, alpha: 1); c.fill(CGRect(x: i, y: 0, width: 1, height: h)) }
    return c.makeImage()!
}

/// place: exif(카메라) · xmp(편집 앱이 XMP 로만) · city(도시·동네 이름만, IPTC·XMP) · hdr(카메라 + 밝기 그림) · none
func picture(_ type: UTType, _ place: String) -> Data {
    let out = NSMutableData()
    let target = CGImageDestinationCreateWithData(out, type.identifier as CFString, 1, nil)!
    let meta = CGImageMetadataCreateMutable()
    CGImageMetadataSetValueWithPath(meta, nil, "tiff:Orientation" as CFString, "6" as CFString)
    CGImageMetadataSetValueMatchingImageProperty(meta, kCGImagePropertyExifDictionary, kCGImagePropertyExifDateTimeOriginal, "2026:12:01 09:30:00" as CFString)
    if place == "exif" || place == "hdr" {
        for (key, value) in [(kCGImagePropertyGPSLatitude, 37.5666 as CFNumber), (kCGImagePropertyGPSLongitude, 126.9778 as CFNumber), (kCGImagePropertyGPSLatitudeRef, "N" as CFString), (kCGImagePropertyGPSLongitudeRef, "E" as CFString)] as [(CFString, CFTypeRef)] {
            CGImageMetadataSetValueMatchingImageProperty(meta, kCGImagePropertyGPSDictionary, key, value)
        }
    }
    if place == "city" { for (key, value) in [("photoshop:City", "Seoul"), ("Iptc4xmpCore:Location", "Jongno"), ("photoshop:Country", "Korea"), ("dc:creator", "Dara")] { CGImageMetadataSetValueWithPath(meta, nil, key as CFString, value as CFString) } }
    if place == "xmp" { for (key, value) in [("exif:GPSLatitude", "37,33.9960N"), ("exif:GPSLongitude", "126,58.6680E")] { CGImageMetadataSetValueWithPath(meta, nil, key as CFString, value as CFString) } }
    CGImageDestinationAddImageAndMetadata(target, canvas(64, 48), meta, [kCGImagePropertyOrientation: 6] as CFDictionary)
    if place == "hdr" {
        let shape: [CFString: Any] = [kCGImagePropertyWidth: 32, kCGImagePropertyHeight: 24, kCGImagePropertyBytesPerRow: 32, kCGImagePropertyPixelFormat: kCVPixelFormatType_OneComponent8]
        let note = CGImageMetadataCreateMutable()
        CGImageMetadataRegisterNamespaceForPrefix(note, "http://ns.apple.com/HDRGainMap/1.0/" as CFString, "HDRGainMap" as CFString, nil)
        CGImageMetadataSetValueWithPath(note, nil, "HDRGainMap:HDRGainMapVersion" as CFString, "65536" as CFString)
        CGImageDestinationAddAuxiliaryDataInfo(target, kCGImageAuxiliaryDataTypeHDRGainMap, [kCGImageAuxiliaryDataInfoData: Data((0..<768).map { UInt8($0 % 256) }), kCGImageAuxiliaryDataInfoDataDescription: shape, kCGImageAuxiliaryDataInfoMetadata: note] as CFDictionary)
    }
    precondition(CGImageDestinationFinalize(target))
    return out as Data
}

func spot() -> AVMutableMetadataItem {
    let item = AVMutableMetadataItem()
    item.identifier = .quickTimeMetadataLocationISO6709
    item.dataType = kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String
    item.value = "+37.5666+126.9778+030.000/" as NSString
    return item
}

/// iPhone 카메라처럼 머리(head)나 시간마다 적는 줄(timed)에 위치를 적은 동영상
func movie(_ url: URL, _ codec: AVVideoCodecType, head: Bool, timed: Bool) {
    let writer = try! AVAssetWriter(outputURL: url, fileType: url.pathExtension == "mp4" ? .mp4 : .mov)
    if head { writer.metadata = [spot()] }
    let film = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: codec, AVVideoWidthKey: 320, AVVideoHeightKey: 180])
    let frames = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: film, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 180])
    writer.add(film)
    var notes: AVAssetWriterInputMetadataAdaptor?
    if timed {
        var shape: CMFormatDescription?
        CMMetadataFormatDescriptionCreateWithMetadataSpecifications(allocator: nil, metadataType: kCMMetadataFormatType_Boxed, metadataSpecifications: [[kCMMetadataFormatDescriptionMetadataSpecificationKey_Identifier as String: AVMetadataIdentifier.quickTimeMetadataLocationISO6709.rawValue, kCMMetadataFormatDescriptionMetadataSpecificationKey_DataType as String: kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String]] as CFArray, formatDescriptionOut: &shape)
        let input = AVAssetWriterInput(mediaType: .metadata, outputSettings: nil, sourceFormatHint: shape)
        writer.add(input)
        notes = AVAssetWriterInputMetadataAdaptor(assetWriterInput: input)
    }
    precondition(writer.startWriting())
    writer.startSession(atSourceTime: .zero)
    for i in 0..<15 {
        while !film.isReadyForMoreMediaData { usleep(2000) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, frames.pixelBufferPool!, &buffer)
        CVPixelBufferLockBaseAddress(buffer!, [])
        memset(CVPixelBufferGetBaseAddress(buffer!)!, Int32(i * 16), CVPixelBufferGetDataSize(buffer!))
        CVPixelBufferUnlockBaseAddress(buffer!, [])
        frames.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: 30))
    }
    if let notes { notes.append(AVTimedMetadataGroup(items: [spot()], timeRange: CMTimeRange(start: .zero, duration: CMTime(value: 1, timescale: 2)))); notes.assetWriterInput.markAsFinished() }
    film.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    precondition(writer.status == .completed, "\(url.lastPathComponent) \(String(describing: writer.error))")
}

// ---------- 읽기

/// 풀어 본 그림이 같은지 볼 값
func sum(_ image: CGImage?) -> String {
    guard let image, let data = image.dataProvider?.data as Data? else { return "" }
    return String(data.reduce(into: UInt64(5381)) { $0 = $0 &* 33 &+ UInt64($1) }, radix: 16)
}

func hex(_ data: Data, _ text: String) -> Bool { data.range(of: Data(text.utf8)) != nil }

func facts(picture data: Data) -> [String: Any] {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return ["open": false] }
    let read = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
    var tags = false, names = false
    if let meta = CGImageSourceCopyMetadataAtIndex(source, 0, nil) {
        CGImageMetadataEnumerateTagsUsingBlock(meta, nil, nil) { path, _ in if (path as String).contains("GPS") { tags = true }; if ["City", "Location", "Country"].contains(where: { (path as String).hasSuffix($0) }) { names = true }; return true }
    }
    let exif = read[kCGImagePropertyExifDictionary] as? [CFString: Any]
    if ["Seoul", "Jongno", "Korea"].contains(where: { hex(data, $0) }) { names = true }
    let bright = CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, kCGImageAuxiliaryDataTypeHDRGainMap) != nil
    return ["names": names, "bright": bright, "sum": sum(CGImageSourceCreateImageAtIndex(source, 0, nil)), "place": read[kCGImagePropertyGPSDictionary] != nil || tags || hex(data, "GPSLatitude") || hex(data, "37,33.99"), "turn": read[kCGImagePropertyOrientation] as? Int ?? 0,
            "taken": exif?[kCGImagePropertyExifDateTimeOriginal] as? String ?? "", "frames": CGImageSourceGetCount(source), "width": read[kCGImagePropertyPixelWidth] as? Int ?? 0, "alpha": read[kCGImagePropertyHasAlpha] as? Bool ?? false]
}

func facts(movie url: URL) -> [String: Any] {
    let asset = AVURLAsset(url: url)
    let codecs = asset.tracks(withMediaType: .video).flatMap { $0.formatDescriptions.map { CMFormatDescriptionGetMediaSubType($0 as! CMFormatDescription) } }
    return ["place": hex((try? Data(contentsOf: url)) ?? Data(), "+37.5666"), "h264": codecs == [kCMVideoCodecType_H264], "seconds": (asset.duration.seconds * 10).rounded() / 10, "playable": asset.isPlayable, "sum": sum(try? AVAssetImageGenerator(asset: asset).copyCGImage(at: .zero, actualTime: nil)), "kept": PhotoFile.placed(asset)]
}

// ---------- 돌리기

var out: [String: Any] = [:]
if CommandLine.arguments.last == "read" {
    for name in try! FileManager.default.contentsOfDirectory(atPath: root.path) where !name.hasPrefix(".") {
        let url = root.appendingPathComponent(name)
        out[name] = name.hasPrefix("26") ? facts(movie: url) : facts(picture: try! Data(contentsOf: url))
    }
    print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
    exit(0)
}
var pictures: [(String, Data)] = []
for (kind, type) in [("jpeg", UTType.jpeg), ("png", .png), ("heic", .heic), ("tiff", .tiff)] { for place in ["exif", "xmp", "city", "none"] { pictures.append(("\(kind)-\(place)", picture(type, place))) } }
for (kind, type) in [("jpeg", UTType.jpeg), ("heic", .heic)] { pictures.append(("\(kind)-hdr", picture(type, "hdr"))) }
for name in (try! FileManager.default.contentsOfDirectory(atPath: given.path)).sorted() where !name.hasPrefix(".") { pictures.append((name, try! Data(contentsOf: given.appendingPathComponent(name)))) }
for (name, data) in pictures {
    var row: [String: Any] = ["before": facts(picture: data)]
    try! data.write(to: plain.appendingPathComponent(name))
    if let file = PhotoFile.picture(data) {
        let saved = "\(name).\(file.ext)"
        try! file.data.write(to: made.appendingPathComponent(saved))
        row["file"] = saved; row["mime"] = file.mime; row["same"] = file.data == data; row["after"] = facts(picture: file.data)
    }
    out[name] = row
}
for (name, codec, head, timed) in [("264-none.mp4", .h264, false, false), ("264-head.mov", .h264, true, false), ("264-timed.mov", .h264, false, true), ("264-both.mov", .h264, true, true), ("265-head.mov", .hevc, true, false), ("265-timed.mov", .hevc, false, true)] as [(String, AVVideoCodecType, Bool, Bool)] {
    let source = plain.appendingPathComponent(name)
    movie(source, codec, head: head, timed: timed)
    let asset = AVURLAsset(url: source)
    let film = PhotoFile.film(asset, from: source)
    let url = made.appendingPathComponent("\((name as NSString).deletingPathExtension).\(film.ext)")
    let session = PhotoFile.session(asset, whole: film.whole, to: url)!
    let done = DispatchSemaphore(value: 0)
    session.exportAsynchronously { done.signal() }
    done.wait()
    var row: [String: Any] = ["before": facts(movie: source), "file": url.lastPathComponent, "mime": film.mime, "after": facts(movie: url)]
    row["seen"] = PhotoFile.placed(asset)
    out[name] = row
}
print(String(data: try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), encoding: .utf8)!)
