import PondSync
import SwiftUI

/// Signs in to Pond Sync with an emailed code, then picks the Library to open.
/// The sync password comes last, in `UnlockView`, the same as for a bucket.
struct PondSyncSignInView: View {
  private enum Step: Hashable {
    case email
    case code
  }

  @State private var step = Step.email
  @State private var email = ""
  @State private var code = ""
  @State private var submitted = false
  @State private var busy = false
  @State private var failure: ConnectFailure?
  @State private var signedIn: SignedIn?
  @FocusState private var focused: Bool

  struct SignedIn: Hashable {
    var email: String
    var token: String
  }

  private var missing: String? {
    guard submitted else { return nil }
    switch step {
    case .email: return email.trimmed.isEmpty ? "Enter your email address." : nil
    case .code: return code.filter(\.isNumber).count == 6 ? nil : "Enter the 6-digit code from the email."
    }
  }

  var body: some View {
    Form {
      Section {
        Text(
          step == .email
            ? "Pond Sync keeps your Library, encrypted, so it opens on any device. Sign in with the email you use in Pond on your computer."
            : "Pond sent a 6-digit code to \(email.trimmed). It lasts 10 minutes."
        )
        .foregroundStyle(.secondary)
      }
      Section {
        switch step {
        case .email:
          TextField("Email", text: $email, prompt: Text(verbatim: "name@example.com"))
            .keyboardType(.emailAddress)
            .textContentType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.send)
            .onSubmit(submit)
        case .code:
          TextField("Code", text: $code, prompt: Text(verbatim: "123456"))
            .keyboardType(.numberPad)
            .textContentType(.oneTimeCode)
            .onSubmit(submit)
        }
        if let missing {
          Text(missing).allo(.footnote).foregroundStyle(DS.dangerForeground)
        }
      } header: {
        Text(step == .email ? "Email" : "Code")
      }
      .disabled(busy)
      .focused($focused)
      if step == .code {
        Section {
          Button("Send a New Code") { send() }
            .disabled(busy)
          Button("Use Another Email") {
            step = .email
            code = ""
            submitted = false
            failure = nil
          }
          .disabled(busy)
        }
      }
      if let failure {
        Section { Label(failure.message, systemImage: "exclamationmark.triangle").foregroundStyle(DS.dangerForeground) }
      }
    }
    .onChange(of: email) { failure = nil }
    .onChange(of: code) { failure = nil }
    .navigationTitle("Pond Sync")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        if busy {
          ProgressView()
        } else {
          Button(step == .email ? "Send Code" : "Sign In", action: submit)
        }
      }
    }
    .navigationDestination(item: $signedIn) { account in
      PondSyncLibrariesView(email: account.email, token: account.token)
    }
  }

  private func submit() {
    submitted = true
    guard missing == nil else { return }
    switch step {
    case .email: send()
    case .code: signIn()
    }
  }

  private func send() {
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do throws(ConnectFailure) {
        try await Connection.requestCode(email: email.trimmed)
        step = .code
        code = ""
        submitted = false
        focused = true
      } catch {
        failure = error
      }
    }
  }

  private func signIn() {
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do throws(ConnectFailure) {
        let result = try await Connection.signIn(email: email.trimmed, code: code)
        signedIn = SignedIn(email: result.email, token: result.token)
      } catch {
        failure = error
      }
    }
  }
}

/// The Libraries the account keeps in Pond Sync. Picking one asks for its sync password.
struct PondSyncLibrariesView: View {
  let email: String
  let token: String
  @State private var libraries: [PondSyncLibrary]?
  @State private var failure: ConnectFailure?
  @State private var picked: PondSyncLibrary?

  var body: some View {
    List {
      Section {
        Text("Signed in as \(email). Choose the Library to open on this iPhone.")
          .foregroundStyle(.secondary)
      }
      if let libraries {
        if libraries.isEmpty {
          Section { Text(ConnectFailure.pondSyncEmpty.message) }
        } else {
          Section("Libraries") {
            ForEach(libraries) { library in
              Button {
                picked = library
              } label: {
                LabeledContent {
                  Image(systemName: "chevron.forward").foregroundStyle(.tertiary)
                } label: {
                  Text("Library")
                  Text(Self.detail(library))
                }
              }
              .foregroundStyle(.primary)
            }
          }
        }
      } else if failure == nil {
        Section {
          HStack {
            Spacer()
            ProgressView()
            Spacer()
          }
        }
      }
      if let failure {
        Section {
          Label(failure.message, systemImage: "exclamationmark.triangle").foregroundStyle(DS.dangerForeground)
          Button("Try Again") { Task { await load() } }
        }
      }
    }
    .navigationTitle("Choose a Library")
    .navigationBarTitleDisplayMode(.inline)
    .task { await load() }
    .refreshable { await load() }
    .navigationDestination(item: $picked) { library in
      UnlockView(
        place: .pondSync(
          PondSyncSettings(
            server: Connection.pondSyncServer, email: email, token: token, libraryId: library.id)))
    }
  }

  private func load() async {
    failure = nil
    do throws(ConnectFailure) {
      libraries = try await Connection.libraries(token: token)
    } catch {
      failure = error
    }
  }

  /// Such as "Changed Dec 14, 2026, 777 KB".
  static func detail(_ library: PondSyncLibrary) -> String {
    let size = ByteCountFormatter.string(fromByteCount: Int64(library.usedBytes), countStyle: .file)
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let date = parser.date(from: library.updatedAt) else { return size }
    return "Changed \(date.formatted(date: .abbreviated, time: .omitted)), \(size)"
  }
}
