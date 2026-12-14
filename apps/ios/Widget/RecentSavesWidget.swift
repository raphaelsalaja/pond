import SwiftUI
import WidgetKit

@main
struct PondWidgets: WidgetBundle {
  var body: some Widget { RecentSavesWidget() }
}

struct RecentSavesEntry: TimelineEntry {
  let date: Date
  let saves: [WidgetSave]
}

struct RecentSavesProvider: TimelineProvider {
  func placeholder(in context: Context) -> RecentSavesEntry { RecentSavesEntry(date: .now, saves: []) }

  func getSnapshot(in context: Context, completion: @escaping (RecentSavesEntry) -> Void) {
    completion(RecentSavesEntry(date: .now, saves: WidgetStore.read()))
  }

  /// The app reloads the widget when its Saves change, so one entry is enough.
  func getTimeline(in context: Context, completion: @escaping (Timeline<RecentSavesEntry>) -> Void) {
    completion(Timeline(entries: [RecentSavesEntry(date: .now, saves: WidgetStore.read())], policy: .never))
  }
}

struct RecentSavesWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: WidgetStore.kind, provider: RecentSavesProvider()) { entry in
      RecentSavesView(entry: entry)
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Recent Saves")
    .description("The latest Saves in your Library.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

struct RecentSavesView: View {
  let entry: RecentSavesEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let saves = entry.saves.filter(\.hasImage)
    if saves.isEmpty {
      VStack(spacing: 6) {
        Image(systemName: "photo.on.rectangle")
          .font(.title2)
        Text("Open Pond to Show Your Saves")
          .font(.caption)
          .multilineTextAlignment(.center)
      }
      .foregroundStyle(.secondary)
    } else {
      switch family {
      case .systemSmall:
        SaveImage(save: saves[0])
          .widgetURL(WidgetStore.link(saves[0].id))
      case .systemMedium:
        JustifiedRow(saves: Array(saves.prefix(4)))
      default:
        VStack(spacing: 6) {
          JustifiedRow(saves: Array(saves.prefix(3)))
          JustifiedRow(saves: Array(saves.dropFirst(3).prefix(3)))
        }
      }
    }
  }
}

/// Images side by side at one height, each at its own shape, filling the width like a photo strip.
struct JustifiedRow: View {
  let saves: [WidgetSave]
  let spacing: CGFloat = 6

  var body: some View {
    GeometryReader { geometry in
      let aspects = saves.map { max(0.3, min(3, $0.aspect)) }
      let total = aspects.reduce(0, +)
      let gaps = spacing * CGFloat(max(0, saves.count - 1))
      let height = min(geometry.size.height, (geometry.size.width - gaps) / max(total, 0.01))
      HStack(spacing: spacing) {
        ForEach(Array(zip(saves, aspects)), id: \.0.id) { save, aspect in
          Link(destination: WidgetStore.link(save.id)) {
            SaveImage(save: save).frame(width: aspect * height, height: height)
          }
        }
      }
      .frame(width: geometry.size.width, height: geometry.size.height)
    }
  }
}

/// One Save's image at its own shape, never cropped.
struct SaveImage: View {
  let save: WidgetSave

  var body: some View {
    if let image = UIImage(contentsOfFile: WidgetStore.imageURL(save.id).path(percentEncoded: false)) {
      Image(uiImage: image)
        .resizable()
        .scaledToFit()
        .clipShape(.rect(cornerRadius: 8))
        .accessibilityLabel(save.title ?? "Save")
    } else {
      RoundedRectangle(cornerRadius: 8).fill(.quaternary)
    }
  }
}
