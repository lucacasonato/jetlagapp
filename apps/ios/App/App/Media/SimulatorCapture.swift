#if targetEnvironment(simulator)
import AVFoundation
import CoreVideo
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Stand-in for the camera on the iOS simulator, which has none. The output
/// deliberately carries GPS, EXIF and TIFF data (photo) and a location item
/// (video), as a real capture would, so the strip pipeline has something to
/// remove. Compiled for simulators only.
enum SimulatorCapture {
    /// `noisy` makes a large frame of random pixels, which compresses badly, for
    /// testing uploads that need several parts.
    static func photo(noisy: Bool) throws -> Data {
        let size = noisy ? CGSize(width: 3000, height: 3000) : CGSize(width: 3024, height: 4032)
        let renderer = UIGraphicsImageRenderer(size: size)
        let image = renderer.image { context in
            if noisy {
                var generator = SystemRandomNumberGenerator()
                let bytes = (0..<Int(size.width) * Int(size.height) * 4).map { _ in UInt8.random(in: 0...255, using: &generator) }
                let provider = CGDataProvider(data: Data(bytes) as CFData)!
                let frame = CGImage(
                    width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bitsPerPixel: 32,
                    bytesPerRow: Int(size.width) * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: provider,
                    decode: nil, shouldInterpolate: false, intent: .defaultIntent
                )!
                context.cgContext.draw(frame, in: CGRect(origin: .zero, size: size))
                return
            }
            let colors = [UIColor.systemTeal.cgColor, UIColor.systemOrange.cgColor] as CFArray
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1])!
            context.cgContext.drawLinearGradient(
                gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: []
            )
        }
        guard let cgImage = image.cgImage else { throw MediaError.failed("no frame") }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw MediaError.failed("cannot encode frame")
        }
        let properties: [CFString: Any] = [
            kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 47.3769, kCGImagePropertyGPSLatitudeRef: "N",
                kCGImagePropertyGPSLongitude: 8.5417, kCGImagePropertyGPSLongitudeRef: "E",
            ],
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: "simulator frame"],
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "Simulator", kCGImagePropertyTIFFModel: "Camera"],
            kCGImagePropertyOrientation: 6,
        ]
        CGImageDestinationAddImage(destination, cgImage, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw MediaError.failed("cannot encode frame") }
        return data as Data
    }

    static func video(seconds: Double) async throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("sim-\(UUID().uuidString).mov")
        let width = 640, height = 480, fps = 15
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let location = AVMutableMetadataItem()
        location.identifier = .quickTimeMetadataLocationISO6709
        location.dataType = kCMMetadataDataType_QuickTimeMetadataLocation_ISO6709 as String
        location.value = "+47.3769+008.5417/" as NSString
        let model = AVMutableMetadataItem()
        model.identifier = .quickTimeMetadataModel
        model.value = "Simulator" as NSString
        writer.metadata = [location, model]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: input,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
            ]
        )
        writer.add(input)
        guard writer.startWriting() else { throw MediaError.failed("writer did not start") }
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<Int(seconds * Double(fps)) {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw MediaError.failed("no buffer") }
            CVPixelBufferLockBaseAddress(buffer, [])
            // Random pixels, like a busy scene: the encoder has to work to meet its bitrate.
            arc4random_buf(CVPixelBufferGetBaseAddress(buffer)!, CVPixelBufferGetDataSize(buffer))
            _ = frame
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: CMTimeScale(fps)))
        }
        input.markAsFinished()
        // The async overload of `finishWriting` crashes in the simulator.
        nonisolated(unsafe) let finishing = writer
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            finishing.finishWriting { continuation.resume() }
        }
        guard writer.status == .completed else { throw MediaError.failed("writer failed") }
        return url
    }
}
#endif
