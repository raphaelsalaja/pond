import AVKit
import Photos
import PondSync
import SwiftUI
import VisionKit

/// One Save's screen, with arrows that move to the next or previous Save in the grid, as Mail does.
/// A swipe right stays the system's way back to the grid.
struct SavePager: View {
  let library: LibraryModel
  @State var current: SaveSummary
  @State private var edge: Edge = .bottom

  var body: some View {
    SaveView(library: library, save: current)
      .id(current.folder)
      .transition(.push(from: edge))
      .toolbar {
        ToolbarItemGroup(placement: .topBarTrailing) {
          Button("Previous Save", systemImage: "chevron.up") { step(-1) }
            .disabled(neighbor(-1) == nil)
            .tint(DS.foregroundPrimary)
          Button("Next Save", systemImage: "chevron.down") { step(1) }
            .disabled(neighbor(1) == nil)
            .tint(DS.foregroundPrimary)
        }
      }
  }

  private func neighbor(_ offset: Int) -> SaveSummary? {
    let saves = library.saves
    guard let index = saves.firstIndex(where: { $0.folder == current.folder }),
      saves.indices.contains(index + offset)
    else { return nil }
    return saves[index + offset]
  }

  private func step(_ offset: Int) {
    guard let next = neighbor(offset) else { return }
    library.loadMore(after: next)
    edge = offset > 0 ? .bottom : .top
    withAnimation(.snappy) { current = next }
  }
}

/// A Save's image or video, loaded from the cache or downloaded.
enum LoadedMedia {
  case loading
  case image(UIImage, URL)
  case video(AVPlayer, URL)
  case failed(String)

  var url: URL? {
    switch self {
    case .image(_, let url), .video(_, let url): url
    default: nil
    }
  }

  @MainActor
  static func load(_ library: LibraryModel, _ save: SaveSummary, _ file: SaveFile, maxPixels: CGFloat) async
    -> LoadedMedia
  {
    do {
      let url = try await library.fileURL(save, file)
      if SaveSummary.isVideo(file) { return .video(AVPlayer(url: url), url) }
      let image = await Task.detached(priority: .userInitiated) {
        LibraryModel.downsample(url, maxPixels: maxPixels)
      }.value
      guard let image else { return .failed("Couldn't show this image.") }
      return .image(image, url)
    } catch {
      return .failed("Couldn't download this file. Pull to refresh the Library and try again.")
    }
  }
}

/// Every image and video in a Save, full screen: swipe between them, pinch to zoom, select text in an image,
/// and share or save the one showing.
struct MediaViewer: View {
  let library: LibraryModel
  let save: SaveSummary
  @State var index: Int
  @State private var loaded: [Int: URL] = [:]
  @State private var saving = false
  @State private var savedToPhotos = false
  @State private var photosFailure: String?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL

  var body: some View {
    NavigationStack {
      TabView(selection: $index) {
        ForEach(Array(save.media.enumerated()), id: \.offset) { position, file in
          MediaPage(library: library, save: save, file: file) { url in loaded[position] = url }
            .tag(position)
        }
      }
      .tabViewStyle(.page(indexDisplayMode: save.media.count > 1 ? .automatic : .never))
      .background(.black)
      .ignoresSafeArea(edges: .bottom)
      .navigationTitle(save.media.count > 1 ? "\(index + 1) of \(save.media.count)" : "")
      .navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(.hidden, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("Close", systemImage: "xmark") { dismiss() }
        }
        if let url = loaded[index] {
          ToolbarItemGroup(placement: .topBarTrailing) {
            ShareLink(item: url)
            Button("Save to Photos", systemImage: savedToPhotos ? "checkmark" : "square.and.arrow.down") {
              Task { await saveToPhotos(url) }
            }
            .disabled(saving || savedToPhotos)
          }
        }
      }
      .onChange(of: index) { savedToPhotos = false }
      .alert(
        "Couldn't Save to Photos", isPresented: .constant(photosFailure != nil),
        presenting: photosFailure
      ) { _ in
        Button("Open Settings") {
          photosFailure = nil
          if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
        }
        Button("OK", role: .cancel) { photosFailure = nil }
      } message: { message in
        Text(message)
      }
    }
    .preferredColorScheme(.dark)
  }

  private func saveToPhotos(_ url: URL) async {
    saving = true
    defer { saving = false }
    let isVideo = SaveSummary.isVideo(save.media[index])
    switch await Self.addToPhotos(url, isVideo: isVideo) {
    case .added: savedToPhotos = true
    case .notAllowed: photosFailure = "Allow Pond to add to your photos in Settings, then try again."
    case .failed: photosFailure = "Photos couldn't open this file. Share it to another app instead."
    }
  }

  enum PhotosResult { case added, notAllowed, failed }

  /// Photos asks for access and makes its changes off the main thread, so this runs outside the view.
  nonisolated static func addToPhotos(_ url: URL, isVideo: Bool) async -> PhotosResult {
    let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
    guard status == .authorized || status == .limited else { return .notAllowed }
    do {
      try await PHPhotoLibrary.shared().performChanges {
        PHAssetCreationRequest.forAsset().addResource(with: isVideo ? .video : .photo, fileURL: url, options: nil)
      }
      return .added
    } catch {
      return .failed
    }
  }
}

/// One file in the full-screen viewer.
private struct MediaPage: View {
  let library: LibraryModel
  let save: SaveSummary
  let file: SaveFile
  let onLoad: (URL) -> Void
  @State private var media: LoadedMedia = .loading

  var body: some View {
    Group {
      switch media {
      case .loading:
        ProgressView().tint(.white)
      case .image(let image, _):
        ZoomableImage(image: image, label: save.title ?? "Image")
      case .video(let player, _):
        VideoPlayer(player: player)
      case .failed(let message):
        Label(message, systemImage: "exclamationmark.triangle").foregroundStyle(.secondary).padding()
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task {
      media = await LoadedMedia.load(library, save, file, maxPixels: 4096)
      if let url = media.url { onLoad(url) }
    }
    .onDisappear {
      if case .video(let player, _) = media { player.pause() }
    }
  }
}

/// An image that pinches and double-taps to zoom, with Live Text where the device supports it.
private struct ZoomableImage: UIViewRepresentable {
  let image: UIImage
  let label: String

  func makeUIView(context: Context) -> UIScrollView {
    let scroll = UIScrollView()
    scroll.delegate = context.coordinator
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 6
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    let view = UIImageView(image: image)
    view.contentMode = .scaleAspectFit
    view.isUserInteractionEnabled = true
    view.isAccessibilityElement = true
    view.accessibilityLabel = label
    view.accessibilityTraits = .image
    view.frame = scroll.bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scroll.addSubview(view)
    context.coordinator.imageView = view

    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.zoom(_:)))
    doubleTap.numberOfTapsRequired = 2
    scroll.addGestureRecognizer(doubleTap)

    if ImageAnalyzer.isSupported {
      let interaction = ImageAnalysisInteraction()
      interaction.preferredInteractionTypes = .automatic
      view.addInteraction(interaction)
      Task { @MainActor in
        let analysis = try? await ImageAnalyzer().analyze(image, configuration: .init([.text]))
        interaction.analysis = analysis
      }
    }
    return scroll
  }

  func updateUIView(_ scroll: UIScrollView, context: Context) {}

  func makeCoordinator() -> Coordinator { Coordinator() }

  final class Coordinator: NSObject, UIScrollViewDelegate {
    weak var imageView: UIImageView?

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    @objc func zoom(_ tap: UITapGestureRecognizer) {
      guard let scroll = tap.view as? UIScrollView else { return }
      if scroll.zoomScale > 1 {
        scroll.setZoomScale(1, animated: true)
      } else {
        let point = tap.location(in: imageView)
        let size = CGSize(width: scroll.bounds.width / 3, height: scroll.bounds.height / 3)
        scroll.zoom(
          to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height),
          animated: true)
      }
    }
  }
}
