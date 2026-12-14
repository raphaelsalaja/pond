#if DEBUG
import OSLog
import UIKit

/// Scrolls the Library grid by itself and counts late frames, for measuring scroll smoothness.
/// Launch with `-PondScrollMeter <seconds>`; the result is logged and written to Caches/scroll-meter.txt.
@MainActor
final class ScrollMeter: NSObject {
  static let shared = ScrollMeter()
  private var link: CADisplayLink?
  private weak var scrollView: UIScrollView?
  private var last: CFTimeInterval = 0
  private var started: CFTimeInterval = 0
  private var seconds: Double = 0
  private var frames = 0
  private var late = 0
  private var hitched: Double = 0
  private var worst: Double = 0
  private var speed: CGFloat = 5000
  private var direction: CGFloat = 1
  /// How long each tile waited for its image, in seconds.
  private var waits: [Double] = []

  /// Records how long a tile waited from asking for its image to showing it.
  func recordWait(_ seconds: Double) {
    guard link != nil else { return }
    waits.append(seconds)
  }

  /// Starts once the grid has content, if the launch arguments ask for it.
  func startIfAsked() {
    let arguments = ProcessInfo.processInfo.arguments
    guard let flag = arguments.firstIndex(of: "-PondScrollMeter"), arguments.count > flag + 1,
      let value = Double(arguments[flag + 1])
    else { return }
    seconds = value
    if let at = arguments.firstIndex(of: "-PondScrollSpeed"), arguments.count > at + 1,
      let value = Double(arguments[at + 1])
    {
      speed = CGFloat(value)
    }
    Task {
      for _ in 0..<120 {
        try? await Task.sleep(for: .milliseconds(500))
        if let found = Self.gridScrollView(), found.contentSize.height > found.bounds.height * 20 {
          scrollView = found
          try? await Task.sleep(for: .seconds(2))
          begin()
          return
        }
      }
      Logger(subsystem: "so.pond.ios", category: "meter").error("ScrollMeter: no grid found")
    }
  }

  private func begin() {
    let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  @objc private func tick(_ link: CADisplayLink) {
    guard let scrollView else { return finish() }
    let now = link.timestamp
    if started == 0 {
      started = now
      last = now
      return
    }
    let expected = link.targetTimestamp - link.timestamp
    let delta = now - last
    last = now
    frames += 1
    if delta > expected * 1.5 {
      late += 1
      hitched += delta - expected
    }
    worst = max(worst, delta)
    var offset = scrollView.contentOffset.y + speed * direction * CGFloat(delta)
    let bottom = scrollView.contentSize.height - scrollView.bounds.height
    if offset > bottom { offset = bottom; direction = -1 }
    if offset < 0 { offset = 0; direction = 1 }
    scrollView.contentOffset.y = offset
    if now - started >= seconds { finish() }
  }

  private func finish() {
    link?.invalidate()
    link = nil
    let duration = max(last - started, 0.001)
    let sorted = waits.sorted()
    func percentile(_ p: Double) -> Double {
      sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * p))] * 1000
    }
    let line = String(
      format:
        "SCROLL_METER frames=%d late=%d hitch_ms_per_s=%.1f worst_ms=%.1f fps=%.1f images=%d wait_p50_ms=%.1f wait_p95_ms=%.1f instant=%.0f%%",
      frames, late, hitched * 1000 / duration, worst * 1000, Double(frames) / duration,
      sorted.count, percentile(0.5), percentile(0.95),
      sorted.isEmpty ? 0 : Double(sorted.filter { $0 < 0.017 }.count) * 100 / Double(sorted.count))
    Logger(subsystem: "so.pond.ios", category: "meter").notice("\(line, privacy: .public)")
    print(line)
    let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appending(path: "scroll-meter.txt")
    try? Data(line.utf8).write(to: file)
  }

  /// The tallest vertical scroll view in the key window.
  private static func gridScrollView() -> UIScrollView? {
    let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
    var best: UIScrollView?
    func visit(_ view: UIView) {
      if let scroll = view as? UIScrollView, scroll.contentSize.height > (best?.contentSize.height ?? 0),
        !(scroll is UITextView)
      {
        best = scroll
      }
      view.subviews.forEach(visit)
    }
    windows.forEach(visit)
    return best
  }
}
#endif
