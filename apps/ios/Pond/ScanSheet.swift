import PondSync
import SwiftUI
import VisionKit

/// Scans the code Pond on a computer shows in Settings → Sync, and hands back the first pairing
/// link it sees. Other QR codes are ignored.
struct ScanSheet: View {
  let onLink: (String) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Group {
        if DataScannerViewController.isSupported, DataScannerViewController.isAvailable {
          CodeScanner(onLink: onLink)
            .ignoresSafeArea(edges: .bottom)
        } else {
          ContentUnavailableView(
            "Camera Unavailable",
            systemImage: "camera",
            description: Text("Open the Camera app and point it at the code instead, then tap Open in Pond.")
          )
        }
      }
      .navigationTitle("Scan Code")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
  }
}

private struct CodeScanner: UIViewControllerRepresentable {
  let onLink: (String) -> Void

  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])],
      qualityLevel: .balanced,
      isHighlightingEnabled: true
    )
    scanner.delegate = context.coordinator
    DispatchQueue.main.async { try? scanner.startScanning() }
    return scanner
  }

  func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {}

  static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
    scanner.stopScanning()
  }

  func makeCoordinator() -> Coordinator { Coordinator(onLink: onLink) }

  final class Coordinator: NSObject, DataScannerViewControllerDelegate {
    let onLink: (String) -> Void
    private var handled = false

    init(onLink: @escaping (String) -> Void) { self.onLink = onLink }

    func dataScanner(
      _ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]
    ) {
      guard !handled else { return }
      for item in items {
        if case .barcode(let code) = item, let link = code.payloadStringValue,
          link.hasPrefix(Pairing.prefix)
        {
          handled = true
          UINotificationFeedbackGenerator().notificationOccurred(.success)
          onLink(link)
          return
        }
      }
    }
  }
}
