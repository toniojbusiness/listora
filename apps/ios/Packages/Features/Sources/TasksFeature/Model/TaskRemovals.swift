import DesignSystem

extension TaskPresentation {
    /// The question before a task is dismissed, answered with the word typed
    /// (``DesignSystem/RemovalConfirmation``). An offer's task is hidden, not dismissed.
    var dismissConfirmation: RemovalConfirmation {
        let hides = kind == .answerOffer
        return RemovalConfirmation(
            id: "task.dismiss.confirm",
            title: hides ? "Hide this offer?" : "Dismiss this task?",
            message: dismissMessage,
            confirm: hides ? "Hide this offer" : "Dismiss task",
            keep: "Keep it",
        )
    }
}
