import Testing
@testable import ClientsFeature

/// The words a client is kept by, checked as the server checks them
/// (apps/api/src/clients/letters.test.ts): names, letters, phone and email, the payout note, and
/// a typed code stored the one way.
struct ClientRulesTests {
    @Test
    func `a name is stored trimmed with single spaces, and blank is refused`() {
        #expect(ClientRules.name("  Jane   Roe \n").value == "Jane Roe")
        #expect(ClientRules.name("   ").message == "Type the client's name.")
        #expect(ClientRules.name(String(repeating: "a", count: 120)).value != nil)
        #expect(ClientRules.name(String(repeating: "a", count: 121)).value == nil)
    }

    @Test(arguments: [("jr", "JR"), (" JRO ", "JRO"), ("abcd", "ABCD")])
    func `letters are stored in capitals`(typed: String, stored: String) {
        #expect(ClientRules.letters(typed).value == stored)
    }

    @Test(arguments: ["J", "JROEX", "J1", "J R", "", "ÉA"])
    func `letters that are not 2 to 4 plain letters are refused`(typed: String) {
        #expect(ClientRules.letters(typed).message == "Use 2 to 4 letters, such as JR.")
    }

    @Test
    func `a phone number is digits with the usual punctuation, and blank means none`() {
        #expect(ClientRules.phone("") == .valid(nil))
        #expect(ClientRules.phone("  ") == .valid(nil))
        #expect(ClientRules.phone(" +1 (555) 010-0199 ") == .valid("+1 (555) 010-0199"))
        #expect(ClientRules.phone("555.010.0199").value != nil)
        #expect(ClientRules.phone("call me").value == nil)
        #expect(ClientRules.phone("()-").value == nil)
        #expect(ClientRules.phone(String(repeating: "1", count: 33)).value == nil)
    }

    @Test
    func `an email needs something on each side of the at sign and of a dot`() {
        #expect(ClientRules.email("") == .valid(nil))
        #expect(ClientRules.email(" jane@example.com ") == .valid("jane@example.com"))
        for wrong in [
            "jane",
            "jane@",
            "@example.com",
            "jane@example",
            "jane@.com",
            "jane@example.",
            "ja ne@example.com",
            "jane@@example.com",
        ] {
            #expect(ClientRules.email(wrong).value == nil, "\(wrong) is not an email address")
        }
    }

    @Test
    func `a payout is a label with an optional handle, and a handle needs its label`() {
        #expect(ClientRules.payout(label: "", handle: " ") == .valid(nil))
        #expect(ClientRules.payout(label: " Venmo ", handle: "") == .valid(ClientPayout(label: "Venmo")))
        #expect(
            ClientRules.payout(label: "Venmo", handle: " @jane-roe ")
                == .valid(ClientPayout(label: "Venmo", handle: "@jane-roe")),
        )
        #expect(ClientRules.payout(label: "", handle: "@jane-roe").value == nil)
        #expect(ClientRules.payout(label: String(repeating: "v", count: 41), handle: "").value == nil)
        #expect(ClientRules.payout(label: "Venmo", handle: String(repeating: "h", count: 81)).value == nil)
    }

    @Test(arguments: [(1, "JR001"), (44, "JR044"), (999, "JR999"), (1000, "JR1000"), (999_999, "JR999999")])
    func `a code has at least three digits`(number: Int, code: String) {
        #expect(ClientRules.formatCode(letters: "JR", number: number) == code)
    }

    @Test(arguments: ["JR044", "jr 44", "JR-044", "JR0044", " jr044 ", "jr - 44"])
    func `a typed code is stored one way`(typed: String) {
        #expect(ClientRules.typedCode(typed, letters: "JR") == .valid("JR044"))
    }

    @Test
    func `a next code is a code in the client's letters or the number alone, and empty is none`() {
        #expect(ClientRules.nextCode("jr 15", letters: "JR") == .valid("JR015"))
        #expect(ClientRules.nextCode(" 15 ", letters: "JR") == .valid("JR015"))
        #expect(ClientRules.nextCode("1000", letters: "JR") == .valid("JR1000"))
        #expect(ClientRules.nextCode("   ", letters: "JR") == .valid(nil))
        #expect(ClientRules.nextCode("SP015", letters: "JR")
            == .invalid("This client's codes start with JR, such as JR044."))
        #expect(ClientRules.nextCode("0", letters: "JR") == .invalid("Use a number from 1 to 999999, such as JR044."))
        #expect(ClientRules.nextCode("soon", letters: "JR") == .invalid("Type letters and a number, such as JR044."))
    }

    @Test
    func `a typed code must be in the client's letters and have a number in range`() {
        #expect(ClientRules.typedCode("SP044", letters: "JR")
            .message == "This client's codes start with JR, such as JR044.")
        #expect(ClientRules.typedCode("JRO044", letters: "JR").value == nil)
        #expect(ClientRules.typedCode("JR1000", letters: "JR") == .valid("JR1000"))
        #expect(ClientRules.typedCode("JR999999", letters: "JR") == .valid("JR999999"))
        for wrong in ["", "JR", "044", "JR0", "JR1000000", "JR04A", "JR 0 44", "J044"] {
            #expect(ClientRules.typedCode(wrong, letters: "JR").value == nil, "\(wrong) is not a code")
        }
    }
}
