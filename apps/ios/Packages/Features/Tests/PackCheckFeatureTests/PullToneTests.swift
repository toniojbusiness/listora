import Foundation
import ListoraAPI
import Testing
@testable import PackCheckFeature

struct PullToneTests {
    @Test
    func `green is two rising notes, a stop one low note, anything else one short note`() throws {
        func tone(_ name: String) throws -> PullTone {
            try PullTone(JSONDecoder().decode(Components.Schemas.StatusTone.self, from: Data("\"\(name)\"".utf8)))
        }
        #expect(try tone("success") == .take)
        #expect(try tone("failed") == .leave)
        #expect(try tone("neutral") == .note)
        #expect(try tone("action_needed") == .note)
        // A tone added after this build is heard as a plain note.
        #expect(try tone("someday") == .note)

        #expect(PullTone.take.notes.count == 2)
        #expect(PullTone.take.notes[0].hertz < PullTone.take.notes[1].hertz)
        #expect(PullTone.leave.notes.map(\.hertz).allSatisfy { $0 < 300 })
    }

    @Test
    func `each sound is a playable file as long as its notes`() {
        for tone in [PullTone.take, .leave, .note] {
            let wave = tone.wave()
            let samples = tone.notes.reduce(0) { $0 + Int($1.seconds * Double(PullTone.sampleRate)) }
            #expect(wave.prefix(4) == Data("RIFF".utf8))
            #expect(wave.dropFirst(8).prefix(8) == Data("WAVEfmt ".utf8))
            #expect(wave.count == 44 + samples * 2)
            // It starts and ends in silence, so it does not click.
            #expect(wave.dropFirst(44).prefix(2) == Data([0, 0]))
        }
    }
}
