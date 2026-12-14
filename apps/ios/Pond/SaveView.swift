import AVKit
import PondSync
import SwiftUI

/// One Save: its image or video, then what it is and where it came from.
struct SaveView: View {
  let library: LibraryModel
  let save: SaveSummary
  @State private var media: Media = .loading
  @Environment(\.displayScale) private var scale
  @Environment(\.openURL) private var openURL

  enum Media {
    case loading
    case none
    case image(UIImage)
    case video(AVPlayer)
    case failed(String)
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        mediaView
        VStack(alignment: .leading, spacing: 6) {
          if let title = save.title {
            Text(title).font(.title2.weight(.semibold))
          }
          if let byline {
            Text(byline).font(.subheadline).foregroundStyle(.secondary)
          }
        }
        if let rating = save.rating, rating > 0 {
          HStack(spacing: 2) {
            ForEach(0..<5, id: \.self) { index in
              Image(systemName: index < rating ? "star.fill" : "star")
            }
          }
          .foregroundStyle(.yellow)
          .accessibilityElement()
          .accessibilityLabel("Rated \(rating) of 5")
        }
        if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
          Button("Open Link", systemImage: "safari") { openURL(url) }
            .buttonStyle(.bordered)
        }
        if let summary = save.summary, !summary.isEmpty {
          Text(summary).font(.body)
        }
        if !save.tags.isEmpty {
          Tags(tags: save.tags)
        }
        if let notes = save.notes, !notes.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            Text("Notes").font(.headline)
            Text(notes)
          }
        }
        if let savedAt = save.savedAt {
          Text("Saved \(savedAt.formatted(date: .abbreviated, time: .shortened))")
            .font(.footnote).foregroundStyle(.secondary)
        }
      }
      .padding()
    }
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
        ToolbarItem(placement: .topBarTrailing) {
          ShareLink(item: url)
        }
      }
    }
    .task(id: save.folder) { await load() }
  }

  private var byline: String? {
    let parts = [save.siteName, save.author].compactMap { $0 }.filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  @ViewBuilder
  private var mediaView: some View {
    switch media {
    case .loading:
      ProgressView("Downloading")
        .frame(maxWidth: .infinity, minHeight: 240)
    case .none:
      EmptyView()
    case .image(let image):
      Image(uiImage: image)
        .resizable()
        .scaledToFit()
        .clipShape(.rect(cornerRadius: 12))
        .accessibilityLabel(save.title ?? "Image")
    case .video(let player):
      VideoPlayer(player: player)
        .aspectRatio(
          (save.original?.width ?? 16) / max(1, save.original?.height ?? 9), contentMode: .fit
        )
        .clipShape(.rect(cornerRadius: 12))
    case .failed(let message):
      Label(message, systemImage: "exclamationmark.triangle")
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, minHeight: 120)
    }
  }

  private func load() async {
    guard let file = save.original else {
      media = .none
      return
    }
    let isVideo = SaveSummary.isVideo(file)
    let isImage = SaveSummary.isImage(file)
    guard isVideo || isImage else {
      media = .none
      return
    }
    do {
      let url = try await library.fileURL(save, file)
      if isVideo {
        media = .video(AVPlayer(url: url))
      } else {
        let pixels = 1600 * scale / 2
        let image = await Task.detached { LibraryModel.downsample(url, maxPixels: pixels) }.value
        media = image.map { .image($0) } ?? .failed("Couldn't show this image.")
      }
    } catch {
      media = .failed("Couldn't download this file. Pull to refresh the Library and try again.")
    }
  }
}

private struct Tags: View {
  let tags: [String]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 6) {
        ForEach(tags, id: \.self) { tag in
          Text(tag)
            .font(.footnote)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(.quaternary, in: .capsule)
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Tags: \(tags.joined(separator: ", "))")
  }
}
