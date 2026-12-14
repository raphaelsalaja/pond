import SwiftUI

struct SettingsView: View {
  let library: LibraryModel
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var cacheSize: Int64?
  @State private var confirmingDisconnect = false

  var body: some View {
    NavigationStack {
      Form {
        Section("Library") {
          LabeledContent(library.locationLabel, value: library.locationLine)
          LabeledContent("Saves", value: library.total.formatted())
          LabeledContent("Last Refresh") {
            if let pulledAt = library.pulledAt {
              Text(pulledAt, format: .relative(presentation: .named))
            } else {
              Text("Not Yet")
            }
          }
        }
        Section {
          LabeledContent("Downloaded Files") {
            if let cacheSize {
              Text(ByteCountFormatter.string(fromByteCount: cacheSize, countStyle: .file))
            } else {
              ProgressView()
            }
          }
          Button("Clear Downloaded Files") {
            Task {
              await library.clearCache()
              cacheSize = await library.cacheSize()
            }
          }
        } footer: {
          Text("Images and videos download when you open them. Pond keeps up to 2 GB on this iPhone.")
        }
        Section {
          Toggle(
            "Keep Favorites on This iPhone",
            isOn: Binding(get: { library.keepFavorites }, set: { library.keepFavorites = $0 }))
        } footer: {
          Text("Your favorites' images and videos stay downloaded, so they open without a connection.")
        }
        Section {
          Button("Disconnect This iPhone", role: .destructive) { confirmingDisconnect = true }
        } footer: {
          Text(library.saved == nil
            ? "The Library stays in its folder and on your other devices."
            : "The Library stays in the bucket and on your other devices.")
        }
      }
      .navigationTitle("Settings")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .task { cacheSize = await library.cacheSize() }
      .confirmationDialog(
        "Disconnect This iPhone?", isPresented: $confirmingDisconnect, titleVisibility: .visible
      ) {
        Button("Disconnect", role: .destructive) {
          dismiss()
          model.disconnect()
        }
      } message: {
        Text(library.saved == nil
          ? "Pond removes its copy from this iPhone. The Library stays in its folder and on your other devices."
          : "Pond removes its copy from this iPhone. The Library stays in the bucket and on your other devices.")
      }
    }
  }
}
