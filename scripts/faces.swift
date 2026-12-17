// Finds the speaker's face in a video with Apple's Vision framework, on this Mac.
//
//   faces <video> <seconds> <seconds> …
//
// Prints a JSON array, one entry per moment: the largest face as fractions of
// the frame from the top left ({eyes: [x, y], chin, top, width}), or null.
// `top` estimates the top of the head, hair included: Vision's face box stops at the brows.
// Built and called by scripts/lib/face.ts.

import AVFoundation
import Foundation
import Vision

let args = CommandLine.arguments
guard args.count >= 3 else {
    FileHandle.standardError.write("usage: faces <video> <seconds>…\n".data(using: .utf8)!)
    exit(2)
}
let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
let frames = AVAssetImageGenerator(asset: asset)
frames.appliesPreferredTrackTransform = true
frames.requestedTimeToleranceBefore = CMTime(seconds: 0.1, preferredTimescale: 600)
frames.requestedTimeToleranceAfter = CMTime(seconds: 0.1, preferredTimescale: 600)

func r(_ v: CGFloat) -> Double { (Double(v) * 1000).rounded() / 1000 }

var out: [Any] = []
for text in args.dropFirst(2) {
    guard let seconds = Double(text),
          let image = try? frames.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil) else {
        out.append(NSNull())
        continue
    }
    let request = VNDetectFaceLandmarksRequest()
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    guard let face = (request.results ?? []).max(by: { $0.boundingBox.width < $1.boundingBox.width }),
          let marks = face.landmarks,
          let left = marks.leftEye?.normalizedPoints, let right = marks.rightEye?.normalizedPoints,
          let contour = marks.faceContour?.normalizedPoints, !left.isEmpty, !right.isEmpty, !contour.isEmpty else {
        out.append(NSNull())
        continue
    }
    // Landmarks are fractions of the face box, from its bottom left; the box is a fraction of the image.
    let box = face.boundingBox
    func x(_ p: CGPoint) -> CGFloat { box.minX + p.x * box.width }
    func y(_ p: CGPoint) -> CGFloat { 1 - (box.minY + p.y * box.height) }
    let eyes = left + right
    let eyeX = eyes.map(x).reduce(0, +) / CGFloat(eyes.count)
    let eyeY = eyes.map(y).reduce(0, +) / CGFloat(eyes.count)
    let chin = contour.map(y).max()!
    let top = max(0, (1 - box.maxY) - box.height * 0.6)
    out.append(["eyes": [r(eyeX), r(eyeY)], "chin": r(chin), "top": r(top), "width": r(box.width)])
}
let data = try JSONSerialization.data(withJSONObject: out)
FileHandle.standardOutput.write(data)
