import Foundation
import AVFoundation
import ImageIO
import UniformTypeIdentifiers

// 고르기 창이 준 것처럼 파일을 만들어 PickedFile 로 옮기고, 웹 화면에 알릴 것을 JSON 으로 적어요(pickedFileNative.test.mjs).
let room = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let manager = FileManager.default
var out: [String: Any] = [:]

func given(_ name: String, _ data: Data) -> URL {
    let home = room.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try! manager.createDirectory(at: home, withIntermediateDirectories: true)
    let url = home.appendingPathComponent(name)
    try! data.write(to: url)
    return url
}
func here(_ url: URL?) -> Bool { url.map { manager.fileExists(atPath: $0.path) } ?? false }

func film(_ url: URL) {
    let writer = try! AVAssetWriter(outputURL: url, fileType: .mov)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 320, AVVideoHeightKey: 180])
    let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 180])
    writer.add(input)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    for i in 0..<20 {
        while !input.isReadyForMoreMediaData { usleep(1000) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
        pixels.append(buffer!, withPresentationTime: CMTime(value: Int64(i), timescale: 10))
    }
    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
}
func photo(place: Bool, _ type: UTType) -> Data {
    let context = CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    let data = NSMutableData()
    let target = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil)!
    let gps: [CFString: Any] = [kCGImagePropertyGPSLatitude: 37.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 127.0, kCGImagePropertyGPSLongitudeRef: "E"]
    CGImageDestinationAddImage(target, context.makeImage()!, place ? [kCGImagePropertyGPSDictionary: gps] as CFDictionary : nil)
    CGImageDestinationFinalize(target)
    return data as Data
}

// 보통 파일: 옮겨 오고(원래 자리에는 없음) 내용이 같고, 지우면 사라짐
let text = given("회의록.txt".decomposedStringWithCanonicalMapping, Data("가나다".utf8))
let kept = PickedFile.keep(text, as: text.lastPathComponent)!
out["text"] = kept.told(100)
out["textMoved"] = [here(text), (try? Data(contentsOf: PickedFile.url(kept.id)!)) == Data("가나다".utf8)]
PickedFile.drop(kept.id)
out["textGone"] = PickedFile.url(kept.id) == nil

// 모르는 형식, 빈 파일
out["odd"] = PickedFile.keep(given("자료.zzz9", Data([1])), as: "자료.zzz9").told(100)
out["empty"] = PickedFile.keep(given("빈.txt", Data()), as: "빈.txt").told(100)

// 한도를 넘는 것: 동영상은 남기고 길이와 첫 장면을, 나머지는 크기만 알리고 지움
let big = PickedFile.keep(given("묶음.zip", Data(count: 200)), as: "묶음.zip")!
out["big"] = big.told(100)
out["bigGone"] = PickedFile.url(big.id) == nil
let zipLater = PickedFile.keep(given("자료.csv", Data(count: 200)), as: "자료.csv")!
out["held"] = zipLater.told(100, keep: 200)
out["heldKept"] = [here(PickedFile.url(zipLater.id)), PickedFile.keep(given("b.csv", Data(count: 201)), as: "b.csv").told(100, keep: 200)?["held"] == nil]
let movie = room.appendingPathComponent("IMG_1.mov")
film(movie)
let held = PickedFile.keep(movie, as: "IMG_1.mov")!
var told = held.told(100)!
told["poster"] = !(told["poster"] as! String).isEmpty
out["movie"] = told
out["movieKept"] = here(PickedFile.url(held.id))

// 폴더로 된 문서는 zip 하나로
let pack = room.appendingPathComponent("메모.rtfd", isDirectory: true)
try! manager.createDirectory(at: pack, withIntermediateDirectories: true)
try! Data("글".utf8).write(to: pack.appendingPathComponent("TXT.rtf"))
let zipped = PickedFile.keep(pack, as: "메모.rtfd")!
out["pack"] = zipped.told(100000)
out["packZip"] = [(try? Data(contentsOf: zipped.url))?.prefix(2) == Data("PK".utf8), here(pack)]

// 사진: 어디서나 열리는 형식으로, 찍은 자리는 빼고
let heic = PickedFile.picture(given("a.heic", photo(place: true, .heic)), "IMG_7")!
out["photo"] = heic.told(100000)
out["photoPlace"] = [PhotoFile.placed(photo(place: true, .heic)), PhotoFile.placed(try! Data(contentsOf: heic.url))]
out["notPhoto"] = PickedFile.picture(given("b.jpg", Data([1, 2])), "IMG_8") == nil

// 이름의 / 는 폴더가 되지 않고, 번호가 아닌 글로는 다른 자리를 읽거나 지울 수 없음
out["slash"] = PickedFile.keep(given("c.txt", Data([1])), as: "a/../b.txt").told(100)?["name"]
let other = room.appendingPathComponent("other", isDirectory: true)
try! manager.createDirectory(at: other, withIntermediateDirectories: true)
try! Data([1]).write(to: other.appendingPathComponent("x"))
let up = "../" + String(repeating: "../", count: 20) + other.path.dropFirst()
PickedFile.drop(up); PickedFile.drop(".."); PickedFile.drop("")
out["outside"] = [PickedFile.url(up) == nil, PickedFile.url("") == nil, here(other.appendingPathComponent("x")), here(PickedFile.folder)]
out["missing"] = PickedFile.keep(room.appendingPathComponent("없음"), as: "없음") == nil

// 모두 지우기: 폴더째 사라지고(없을 때 또 지워도 됨), 그 뒤에 고른 것은 그대로 받음
PickedFile.clear(); PickedFile.clear()
let empty = !here(PickedFile.folder)
let later = PickedFile.keep(given("d.txt", Data([1])), as: "d.txt")
out["cleared"] = [empty, here(later.flatMap { PickedFile.url($0.id) }), here(other.appendingPathComponent("x"))]
PickedFile.clear()

// 가져오는 중에 모두 지우기: 받던 것을 멈추고, 뒤늦게 온 것은 그때마다 들이지 않아요. 그 뒤에 고른 것은 받아요
let intake = PickedIntake()
let first = intake.begin()
let icloud = Progress(totalUnitCount: 10), late = Progress(totalUnitCount: 10), fresh = Progress(totalUnitCount: 10)
intake.hold(icloud, first)
let early = intake.take(first) { PickedFile.keep(given("e.txt", Data([1])), as: "e.txt") }
let before = here(early.flatMap { PickedFile.url($0.id) })
intake.stop()
intake.hold(late, first)
var opened = false
let refused = intake.take(first) { opened = true; return PickedFile.keep(given("f.txt", Data([1])), as: "f.txt") }
let second = intake.begin()
intake.hold(fresh, second)
let during = intake.take(second) { let one = PickedFile.keep(given("g.txt", Data([1])), as: "g.txt"); intake.stop(); return one } // 옮기는 사이에 지움
out["stopped"] = [before, icloud.isCancelled, late.isCancelled, refused == nil && !opened, during == nil, fresh.isCancelled]
let left = (try? manager.contentsOfDirectory(atPath: PickedFile.folder.path)) ?? []
out["stoppedLeft"] = left == [early!.id]
let third = intake.begin()
out["afterStop"] = here(intake.take(third) { PickedFile.keep(given("h.txt", Data([1])), as: "h.txt") }.flatMap { PickedFile.url($0.id) })
PickedFile.clear()
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
