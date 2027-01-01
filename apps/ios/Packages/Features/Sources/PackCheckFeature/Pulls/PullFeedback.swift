import AVFoundation
import DesignSystem
import Foundation
import ListoraAPI

/// How a pull's answer is heard and felt at the shelf, where the seller's eyes are on the bins:
/// two rising notes and a success tap for an item to take, one low note and a failure tap for
/// one to leave, and one short note for everything else.
@MainActor
enum PullFeedback {
    private static var player: AVAudioPlayer?

    static func play(_ scan: PullScan) {
        let kind = PullTone(scan.tone)
        switch kind {
        case .take: Haptics.play(.success)
        case .leave: Haptics.play(.failure)
        case .note: Haptics.play(.warning)
        }
        // Mixed with whatever plays, and silent when the device is: it is a cue, not an alarm.
        try? AVAudioSession.sharedInstance().setCategory(.ambient, options: .mixWithOthers)
        player = try? AVAudioPlayer(data: kind.wave())
        player?.play()
    }
}

/// The three sounds, as the notes they are made of.
enum PullTone: Equatable {
    /// An item to take from the shelf: the scan pulled it.
    case take
    /// An item to leave: it has not sold, or its sale was canceled.
    case leave
    /// Anything else: already pulled, already packed, not a sticker.
    case note

    init(_ tone: Components.Schemas.StatusTone) {
        switch tone.value1 {
        case .success: self = .take
        case .failed: self = .leave
        default: self = .note
        }
    }

    /// The notes, each a pitch in hertz and a length in seconds.
    var notes: [(hertz: Double, seconds: Double)] {
        switch self {
        case .take: [(880, 0.09), (1318.5, 0.14)]
        case .leave: [(196, 0.32)]
        case .note: [(659.3, 0.1)]
        }
    }

    static let sampleRate = 22050

    /// The sound as a WAV file in memory: 16-bit mono, each note eased in and out so it does not
    /// click.
    func wave() -> Data {
        var samples: [Int16] = []
        for note in notes {
            let count = Int(note.seconds * Double(Self.sampleRate))
            let fade = max(1, count / 8)
            for index in 0 ..< count {
                let ease = min(1, Double(min(index, count - 1 - index)) / Double(fade))
                let value = sin(2 * .pi * note.hertz * Double(index) / Double(Self.sampleRate))
                samples.append(Int16(value * ease * 0.6 * Double(Int16.max)))
            }
        }
        var data = Data()
        let bytes = UInt32(samples.count * 2)
        func append(_ value: some FixedWidthInteger) {
            withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
        }
        data.append(contentsOf: Array("RIFF".utf8))
        append(36 + bytes)
        data.append(contentsOf: Array("WAVEfmt ".utf8))
        append(UInt32(16))
        append(UInt16(1))
        append(UInt16(1))
        append(UInt32(Self.sampleRate))
        append(UInt32(Self.sampleRate * 2))
        append(UInt16(2))
        append(UInt16(16))
        data.append(contentsOf: Array("data".utf8))
        append(bytes)
        for sample in samples {
            append(sample)
        }
        return data
    }
}
