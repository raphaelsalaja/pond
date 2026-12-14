import BackgroundTasks
import SwiftUI

@main
struct PondApp: App {
  @State private var model = AppModel()
  @Environment(\.scenePhase) private var scenePhase

  nonisolated static let refreshTask = "so.pond.ios.refresh"

  init() {
    Allo.styleBars()
  }

  var body: some Scene {
    WindowGroup {
      RootView()
        .allo(.body)
        .tint(DS.accent)
        .environment(model)
        .task {
          model.start()
          #if DEBUG
            ScrollMeter.shared.startIfAsked()
          #endif
        }
        .onOpenURL { url in
          /// `pond://save/<id>` from the widget, or a pairing code.
          if url.host() == "save" {
            Router.shared.openSave = url.lastPathComponent
          } else {
            model.pair(url.absoluteString)
          }
        }
    }
    .onChange(of: scenePhase) { _, phase in
      switch phase {
      case .active: Task { await model.library?.refresh() }
      case .background: Self.scheduleRefresh()
      default: break
      }
    }
    .backgroundTask(.appRefresh(Self.refreshTask)) {
      Self.scheduleRefresh()
      await model.library?.refresh()
    }
  }

  /// Asks iOS to wake Pond to read the bucket. iOS decides when, from how often Pond is used.
  nonisolated static func scheduleRefresh() {
    let request = BGAppRefreshTaskRequest(identifier: refreshTask)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
    try? BGTaskScheduler.shared.submit(request)
  }
}

struct RootView: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    switch model.phase {
    case .starting:
      ProgressView()
    case .connect:
      ConnectView()
    case .library(let library):
      LibraryView(library: library)
        .alert(
          "Couldn't Open That Library",
          isPresented: Binding(
            get: { model.pairingFailure != nil },
            set: { if !$0 { model.pairingFailure = nil } }
          )
        ) {
          Button("OK") {}
        } message: {
          Text(model.pairingFailure?.message ?? "")
        }
    }
  }
}
