import SwiftUI

/// The one question Listora asks before anything that ends a listing on a shop, or deletes, hides,
/// or wipes something in Listora: what will happen and what will not, in plain sentences, and a
/// box where the seller types the word "remove". Only then does a button that goes ahead work.
/// Keeping things as they are takes one tap, or a swipe down.
///
/// Show it with ``SwiftUI/View/removalConfirmation(_:perform:)``. A screen never builds its own
/// confirmation for a removal.
public struct RemovalConfirmation: Identifiable, Equatable, Sendable {
    /// One way to go ahead, such as "End listing", or a way out that removes nothing.
    public struct Choice: Identifiable, Equatable, Sendable {
        /// What the caller tells the choices apart by. Also the button's accessibility identifier.
        public let id: String
        /// The button's words, which say what it does: "End listing", never "OK".
        public let title: String
        /// Whether the choice removes something, so it waits for the word. A choice that removes
        /// nothing ("Check the items" instead of discarding their photos) works at once.
        public let removes: Bool

        public init(id: String, title: String, removes: Bool = true) {
            self.id = id
            self.title = title
            self.removes = removes
        }
    }

    public let id: String
    /// The question: "End the Poshmark listing?".
    public let title: String
    /// What will happen on the shop and in Listora, and what will not.
    public let message: String
    public let choices: [Choice]
    /// The button that changes nothing, named for it: "Keep it for sale".
    public let keep: String

    public init(id: String, title: String, message: String, choices: [Choice], keep: String = "Cancel") {
        self.id = id
        self.title = title
        self.message = message
        self.choices = choices
        self.keep = keep
    }

    /// A removal with one way to go ahead.
    public init(id: String, title: String, message: String, confirm: String, keep: String = "Cancel") {
        self.init(id: id, title: title, message: message, choices: [Choice(id: id, title: confirm)], keep: keep)
    }

    /// The word the seller types. The server asks for the same word with the request.
    public static let word = "remove"

    /// How a removal the seller confirmed is run, given the word she typed.
    public typealias ConfirmedRun = @MainActor (_ word: String, _ removal: () -> Void) -> Void

    /// Runs a removal the seller confirmed, with the word she typed. The app sets it once at
    /// launch so that the removal's requests carry the word (AppFeature's `RootView`); until
    /// then, as in a preview, the removal just runs.
    @MainActor public static var whenConfirmed: ConfirmedRun = { _, removal in removal() }

    /// Whether `typed` is the word: any capitals, and spaces, quotes, or a full stop around it are
    /// fine (a keyboard capitalizes the first letter, and a label may show the word in quotes).
    public static func isTyped(_ typed: String) -> Bool {
        let quotes = CharacterSet(charactersIn: "\"'.\u{201C}\u{201D}\u{2018}\u{2019}")
        return typed.trimmingCharacters(in: .whitespacesAndNewlines.union(quotes)).lowercased() == word
    }
}

/// The sheet ``RemovalConfirmation`` is asked in.
struct RemovalConfirmationSheet: View {
    let confirmation: RemovalConfirmation
    let choose: (RemovalConfirmation.Choice) -> Void
    let keep: () -> Void
    @State private var typed = ""

    private var isTyped: Bool {
        RemovalConfirmation.isTyped(typed)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.md) {
                    Text(confirmation.title)
                        .font(Typography.title)
                        .foregroundStyle(Palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("removal.title")
                    Text(confirmation.message)
                        .font(Typography.body)
                        .foregroundStyle(Palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("removal.message")
                    ListoraTextField(
                        "Type the word remove to go ahead",
                        hint: "Nothing changes until you type it and tap the button.",
                    ) {
                        // The placeholder is never the word itself: an empty box must not look filled in.
                        TextField("Type remove here", text: $typed)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .accessibilityIdentifier("removal.word")
                    }
                }
                .padding(Spacing.md)
                .frame(maxWidth: Layout.readableWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .background(Palette.background)
            .bottomActionBar {
                ForEach(confirmation.choices) { choice in
                    Button(choice.title) { choose(choice) }
                        .buttonStyle(.listora(choice.removes ? .destructive : .secondary, size: .large))
                        .disabled(choice.removes && !isTyped)
                        .accessibilityHint(choice.removes && !isTyped ? "Type the word remove first" : "")
                        .accessibilityIdentifier(choice.id)
                }
                Button(confirmation.keep, action: keep)
                    .buttonStyle(.listoraPrimary)
                    .accessibilityIdentifier("removal.keep")
            }
            .navigationTitle("Are you sure?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", action: keep)
                        .accessibilityIdentifier("removal.cancel")
                }
            }
        }
        // Full height, never a half sheet: the sentence, the box, and the buttons under them
        // must all show at once, also where the sheet opens over another sheet.
        .presentationDetents([.large])
    }
}

private struct RemovalConfirmationModifier<Subject>: ViewModifier {
    @Binding var subject: Subject?
    let asking: (Subject) -> RemovalConfirmation
    let perform: (Subject, RemovalConfirmation.Choice) -> Void

    func body(content: Content) -> some View {
        let confirmation = Binding<RemovalConfirmation?> {
            subject.map(asking)
        } set: { shown in
            if shown == nil {
                subject = nil
            }
        }
        content.sheet(item: confirmation) { shown in
            RemovalConfirmationSheet(confirmation: shown) { choice in
                guard let removed = subject else { return }
                subject = nil
                // A choice that removes carries the word; one that removes nothing just runs.
                if choice.removes {
                    RemovalConfirmation.whenConfirmed(RemovalConfirmation.word) { perform(removed, choice) }
                } else {
                    perform(removed, choice)
                }
            } keep: {
                subject = nil
            }
        }
    }
}

extension View {
    /// Asks `confirmation` while it is set: the seller types the word "remove", then taps one of
    /// its choices, and `perform` runs with that choice. Cancel, the keep button, and a swipe down
    /// clear it and run nothing.
    public func removalConfirmation(
        _ confirmation: Binding<RemovalConfirmation?>,
        perform: @escaping (RemovalConfirmation.Choice) -> Void,
    ) -> some View {
        modifier(RemovalConfirmationModifier(
            subject: confirmation,
            asking: { $0 },
            perform: { _, choice in perform(choice) },
        ))
    }

    /// The same question about `subject` (the row she tapped) while it is set: `asking` words it,
    /// and `perform` runs with the subject and the choice once the word is typed.
    public func removalConfirmation<Subject>(
        for subject: Binding<Subject?>,
        asking: @escaping (Subject) -> RemovalConfirmation,
        perform: @escaping (Subject, RemovalConfirmation.Choice) -> Void,
    ) -> some View {
        modifier(RemovalConfirmationModifier(subject: subject, asking: asking, perform: perform))
    }
}

#Preview {
    @Previewable @State var confirmation: RemovalConfirmation? = RemovalConfirmation(
        id: "end",
        title: "End the Poshmark listing?",
        message: "Listora ends this listing on Poshmark, so buyers can no longer buy it there. "
            + "The item stays in Listora, and its other listings stay for sale.",
        choices: [
            .init(id: "end.soldElsewhere", title: "End: sold elsewhere"),
            .init(id: "end.notAvailable", title: "End: no longer available"),
        ],
        keep: "Keep it for sale",
    )
    Text("Item")
        .removalConfirmation($confirmation) { _ in }
}
