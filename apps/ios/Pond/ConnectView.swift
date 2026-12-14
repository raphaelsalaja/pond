import PondSync
import SwiftUI

/// Connects to the bucket a computer already syncs, then unlocks the Library with its sync password.
struct ConnectView: View {
  @Environment(AppModel.self) private var model
  @State private var form = BucketForm()
  @State private var checked: BucketSettings?
  @State private var busy = false
  @State private var failure: ConnectFailure?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("Open the Library your computer syncs. Turn on sync in Pond on your computer, in Settings → Sync, then enter the same bucket here.")
            .foregroundStyle(.secondary)
        }
        BucketFields(form: $form, disabled: busy, submit: connect)
        if let failure {
          Section { Label(failure.message, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
        }
      }
      .navigationTitle("Connect a Bucket")
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView()
          } else {
            Button("Connect", action: connect)
          }
        }
      }
      .navigationDestination(item: $checked) { bucket in
        UnlockView(bucket: bucket)
      }
    }
  }

  private func connect() {
    form.submitted = true
    guard let bucket = form.settings else { return }
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do throws(ConnectFailure) {
        _ = try await Connection.check(bucket)
        checked = bucket
      } catch {
        failure = error
      }
    }
  }
}

/// The bucket fields, checked on submit. Each missing field shows its own error.
struct BucketForm: Equatable {
  var endpoint = ""
  var region = "auto"
  var bucket = ""
  var accessKeyId = ""
  var secretAccessKey = ""
  var submitted = false

  enum Field: CaseIterable { case region, bucket, accessKeyId, secretAccessKey }

  func missing(_ field: Field) -> String? {
    guard submitted else { return nil }
    switch field {
    case .region: return region.trimmed.isEmpty ? "Enter the bucket's region." : nil
    case .bucket: return bucket.trimmed.isEmpty ? "Enter the bucket's name." : nil
    case .accessKeyId: return accessKeyId.trimmed.isEmpty ? "Enter the access key ID." : nil
    case .secretAccessKey: return secretAccessKey.trimmed.isEmpty ? "Enter the secret access key." : nil
    }
  }

  /// Nil while a required field is empty.
  var settings: BucketSettings? {
    guard Field.allCases.allSatisfy({ field in
      var checked = self
      checked.submitted = true
      return checked.missing(field) == nil
    }) else { return nil }
    return BucketSettings(
      endpoint: endpoint.trimmed, region: region.trimmed, bucket: bucket.trimmed,
      accessKeyId: accessKeyId.trimmed, secretAccessKey: secretAccessKey.trimmed)
  }
}

extension String {
  var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

private struct BucketFields: View {
  @Binding var form: BucketForm
  let disabled: Bool
  let submit: () -> Void

  var body: some View {
    Section {
      field("Endpoint", text: $form.endpoint, prompt: "https://abc123.r2.cloudflarestorage.com", url: true)
    } header: {
      Text("Endpoint")
    } footer: {
      Text("Leave empty for Amazon S3.")
    }
    Section {
      field("Region", text: $form.region, prompt: "auto")
      error(.region)
    } header: {
      Text("Region")
    } footer: {
      Text("Use auto for Cloudflare R2.")
    }
    Section("Bucket") {
      field("Bucket", text: $form.bucket, prompt: "pond-library")
      error(.bucket)
    }
    Section("Keys") {
      field("Access Key ID", text: $form.accessKeyId, prompt: "Access Key ID")
      error(.accessKeyId)
      SecretField(title: "Secret Access Key", text: $form.secretAccessKey, onSubmit: submit)
        .disabled(disabled)
      error(.secretAccessKey)
    }
  }

  private func field(_ title: String, text: Binding<String>, prompt: String, url: Bool = false) -> some View {
    TextField(title, text: text, prompt: Text(prompt))
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .keyboardType(url ? .URL : .asciiCapable)
      .textContentType(url ? .URL : nil)
      .disabled(disabled)
  }

  @ViewBuilder
  private func error(_ field: BucketForm.Field) -> some View {
    if let message = form.missing(field) {
      Text(message).font(.footnote).foregroundStyle(.red)
    }
  }
}

/// A secure field with a Show button, so a pasted key can be checked.
struct SecretField: View {
  let title: String
  @Binding var text: String
  var contentType: UITextContentType? = nil
  var onSubmit: () -> Void = {}
  @State private var revealed = false

  var body: some View {
    HStack {
      Group {
        if revealed {
          TextField(title, text: $text)
        } else {
          SecureField(title, text: $text)
        }
      }
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .textContentType(contentType)
      .submitLabel(.go)
      .onSubmit(onSubmit)
      Button(revealed ? "Hide \(title)" : "Show \(title)", systemImage: revealed ? "eye.slash" : "eye") {
        revealed.toggle()
      }
      .labelStyle(.iconOnly)
      .buttonStyle(.borderless)
      .foregroundStyle(.secondary)
    }
  }
}

/// The second step: the sync password, or the recovery code instead.
struct UnlockView: View {
  let bucket: BucketSettings
  @Environment(AppModel.self) private var model
  @State private var secret = ""
  @State private var kind = WrappedKey.Kind.password
  @State private var submitted = false
  @State private var busy = false
  @State private var failure: ConnectFailure?

  private var label: String { kind == .password ? "Sync Password" : "Recovery Code" }

  var body: some View {
    Form {
      Section {
        Text("Enter the sync password you chose when you turned on sync. Pond needs it once on this iPhone.")
          .foregroundStyle(.secondary)
      }
      Section {
        SecretField(
          title: label, text: $secret, contentType: kind == .password ? .password : nil, onSubmit: unlock
        )
        .disabled(busy)
        if submitted, secret.trimmed.isEmpty {
          Text(kind == .password ? "Enter the sync password." : "Enter the recovery code.")
            .font(.footnote).foregroundStyle(.red)
        }
      } header: {
        Text(label)
      }
      Section {
        Button(kind == .password ? "Use Recovery Code Instead" : "Use Sync Password Instead") {
          kind = kind == .password ? .recovery : .password
          secret = ""
          submitted = false
          failure = nil
        }
        .disabled(busy)
      }
      if let failure {
        Section { Label(failure.message, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
      }
    }
    .onChange(of: secret) { failure = nil }
    .navigationTitle("Open Library")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        if busy {
          ProgressView()
        } else {
          Button("Open", action: unlock)
        }
      }
    }
  }

  private func unlock() {
    submitted = true
    guard !secret.trimmed.isEmpty else { return }
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do throws(ConnectFailure) {
        let saved = try await Connection.unlock(bucket, secret: secret, kind: kind)
        try? model.open(saved)
      } catch {
        failure = error
      }
    }
  }
}
