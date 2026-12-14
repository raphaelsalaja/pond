import AVFoundation
import PondSync
import SwiftUI
import VisionKit

/// Scans the code Pond on a computer shows in Settings → Sync, and hands back the first pairing
/// link it sees. Other QR codes are ignored.
struct ScanSheet: View {
  let onLink: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @State private var camera = CameraState.checking

  enum CameraState { case checking, ready, denied, unsupported }

  var body: some View {
    NavigationStack {
      Group {
        switch camera {
        case .checking:
          ProgressView()
        case .ready:
          CodeScanner(onLink: onLink)
            .ignoresSafeArea(edges: .bottom)
        case .denied:
          ContentUnavailableView {
            Label("Camera Access Off", systemImage: "camera")
          } description: {
            Text("Turn on Camera for Pond in Settings, or point the Camera app at the code and tap Open in Pond.")
          } actions: {
            Button("Open Settings") {
              if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
          }
        case .unsupported:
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
    .task { camera = await Self.checkCamera() }
  }

  /// The scanner reports itself unavailable until the camera is allowed, so ask first.
  private static func checkCamera() async -> CameraState {
    guard DataScannerViewController.isSupported else { return .unsupported }
    var status = AVCaptureDevice.authorizationStatus(for: .video)
    if status == .notDetermined {
      status = await AVCaptureDevice.requestAccess(for: .video) ? .authorized : .denied
    }
    guard status == .authorized else { return .denied }
    return DataScannerViewController.isAvailable ? .ready : .unsupported
  }
}

private struct CodeScanner: UIViewControllerRepresentable {
  let onLink: (String) -> Void

  func makeUIViewController(context: Context) -> ScannerHost {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])],
      qualityLevel: .balanced,
      isHighlightingEnabled: true
    )
    scanner.delegate = context.coordinator
    return ScannerHost(scanner: scanner)
  }

  func updateUIViewController(_ host: ScannerHost, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator(onLink: onLink) }

  /// Starts scanning once the camera view is on screen: before that, `startScanning` fails.
  final class ScannerHost: UIViewController {
    let scanner: DataScannerViewController

    init(scanner: DataScannerViewController) {
      self.scanner = scanner
      super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
      super.viewDidLoad()
      addChild(scanner)
      scanner.view.frame = view.bounds
      scanner.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      view.addSubview(scanner.view)
      scanner.didMove(toParent: self)
    }

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      try? scanner.startScanning()
    }

    override func viewWillDisappear(_ animated: Bool) {
      super.viewWillDisappear(animated)
      scanner.stopScanning()
    }
  }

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
