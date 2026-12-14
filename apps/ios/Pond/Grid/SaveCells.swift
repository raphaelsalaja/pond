import PondSync
import UIKit

/// Loads a cell's image: at once from memory when it's there, else in the background, dropped if
/// the cell is reused for another Save before it arrives.
@MainActor
final class CellImageLoader {
  private var task: Task<Void, Never>?
  private(set) var folder: String?

  func load(
    _ save: SaveSummary, pixels: CGFloat, store: ThumbnailStore, into show: @escaping (UIImage?, Bool) -> Void
  ) {
    task?.cancel()
    folder = save.folder
    let found = store.cached(save, pixels: pixels)
    show(found?.image, false)
    guard save.thumbnail != nil, found?.exact != true else {
      #if DEBUG
        if found != nil { ScrollMeter.shared.recordWait(0) }
      #endif
      return
    }
    let asked = CACurrentMediaTime()
    task = Task { [weak self] in
      let image = await store.image(save, pixels: pixels)
      guard !Task.isCancelled, let self, self.folder == save.folder, let image else { return }
      #if DEBUG
        ScrollMeter.shared.recordWait(CACurrentMediaTime() - asked)
      #endif
      show(image, found == nil)
    }
  }

  func reset() {
    task?.cancel()
    task = nil
    folder = nil
  }
}

/// A tile in the grid, laid out as the desktop's: the image at its own shape with its file type in
/// the corner, a heart on favorites, and the title and date centered under it when the grid has
/// room. A Save with no image shows its site and title instead.
final class SaveGridCell: UICollectionViewCell {
  static let reuse = "SaveGridCell"

  private let imageView = UIImageView()
  private let card = UIView()
  private let cardSite = UILabel()
  private let cardTitle = UILabel()
  private let heart = UIImageView(image: UIImage(systemName: "heart.fill"))
  private let typeBadge = BadgeLabel()
  private let titleLabel = UILabel()
  private let dateLabel = UILabel()
  let loader = CellImageLoader()
  private var showsTitle = true

  override init(frame: CGRect) {
    super.init(frame: frame)
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    imageView.backgroundColor = DS.UI.surfaceSecondary
    imageView.layer.cornerCurve = .continuous
    imageView.accessibilityIgnoresInvertColors = true

    card.backgroundColor = DS.UI.backgroundTertiary
    cardSite.font = Allo.font(.caption1)
    cardSite.textColor = DS.UI.foregroundTertiary
    cardSite.adjustsFontForContentSizeCategory = true
    cardTitle.font = Allo.font(.subheadline, weight: DS.Weight.strong)
    cardTitle.textColor = DS.UI.foregroundPrimary
    cardTitle.adjustsFontForContentSizeCategory = true
    cardTitle.numberOfLines = 4
    card.addSubview(cardSite)
    card.addSubview(cardTitle)

    heart.tintColor = .white
    heart.preferredSymbolConfiguration = UIImage.SymbolConfiguration(textStyle: .caption1)
    heart.layer.shadowColor = UIColor.black.cgColor
    heart.layer.shadowOpacity = 0.4
    heart.layer.shadowRadius = 2
    heart.layer.shadowOffset = .zero

    titleLabel.font = SaveGridCell.titleFont
    titleLabel.adjustsFontForContentSizeCategory = true
    titleLabel.textColor = DS.UI.foregroundSecondary
    titleLabel.textAlignment = .center
    dateLabel.font = SaveGridCell.dateFont
    dateLabel.adjustsFontForContentSizeCategory = true
    dateLabel.textColor = DS.UI.foregroundTertiary
    dateLabel.textAlignment = .center

    contentView.addSubview(imageView)
    imageView.addSubview(card)
    imageView.addSubview(typeBadge)
    imageView.addSubview(heart)
    contentView.addSubview(titleLabel)
    contentView.addSubview(dateLabel)

    isAccessibilityElement = true
    accessibilityTraits = .button
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func configure(_ save: SaveSummary, density: GridDensity, titleHeight: CGFloat, store: ThumbnailStore, scale: CGFloat) {
    showsTitle = density.showsTitles
    self.titleHeight = showsTitle ? titleHeight : 0
    imageView.layer.cornerRadius = density.cornerRadius
    titleLabel.isHidden = !showsTitle
    dateLabel.isHidden = !showsTitle
    titleLabel.text = save.title ?? save.siteName ?? save.url
    dateLabel.text = save.savedAt.map(SaveFormat.date)
    typeBadge.text = save.typeLabel
    typeBadge.isHidden = !showsTitle || save.typeLabel == nil
    heart.isHidden = !save.favorite
    let hasImage = save.thumbnail != nil
    card.isHidden = hasImage
    if !hasImage {
      cardSite.text = save.siteName ?? URL(string: save.url)?.host() ?? "Link"
      cardTitle.text = save.title ?? save.url
    }
    accessibilityLabel = [save.title ?? save.siteName ?? "Untitled Save", save.typeLabel].compactMap { $0 }
      .joined(separator: ", ")
    accessibilityValue = save.favorite ? "Favorite" : nil

    let width = bounds.width
    let imageHeight = bounds.height - self.titleHeight
    let pixels = max(width, imageHeight) * scale
    loader.load(save, pixels: pixels, store: store) { [weak self] image, fade in
      guard let self else { return }
      if fade, image != nil {
        UIView.transition(with: imageView, duration: 0.12, options: .transitionCrossDissolve) {
          self.imageView.image = image
        }
      } else {
        imageView.image = image
      }
    }
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    imageView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height - titleHeight)
    card.frame = imageView.bounds
    let pad: CGFloat = 10
    let inner = card.bounds.insetBy(dx: pad, dy: pad)
    let siteSize = cardSite.sizeThatFits(inner.size)
    cardSite.frame = CGRect(x: inner.minX, y: inner.minY, width: inner.width, height: siteSize.height)
    let titleTop = cardSite.frame.maxY + 4
    let fitted = cardTitle.sizeThatFits(CGSize(width: inner.width, height: inner.maxY - titleTop))
    cardTitle.frame = CGRect(
      x: inner.minX, y: titleTop, width: inner.width, height: min(fitted.height, inner.maxY - titleTop))
    let heartSize = heart.intrinsicContentSize
    heart.frame = CGRect(
      x: imageView.bounds.maxX - heartSize.width - 6, y: 6, width: heartSize.width, height: heartSize.height)
    let badgeSize = typeBadge.intrinsicContentSize
    typeBadge.frame = CGRect(
      x: 6, y: 6, width: min(badgeSize.width, imageView.bounds.width - 12), height: badgeSize.height)
    let titleLine = ceil(titleLabel.font.lineHeight)
    titleLabel.frame = CGRect(
      x: 2, y: imageView.frame.maxY + Self.captionGap, width: bounds.width - 4, height: titleLine)
    dateLabel.frame = CGRect(
      x: 2, y: titleLabel.frame.maxY + Self.lineGap, width: bounds.width - 4, height: ceil(dateLabel.font.lineHeight))
  }

  /// The height under the image the title takes, with its gap; zero when titles are hidden.
  private var titleHeight: CGFloat = 0

  static var titleFont: UIFont { Allo.font(.caption1, weight: DS.Weight.strong) }
  static var dateFont: UIFont { Allo.font(.caption2).monospacedDigits() }
  private static let captionGap: CGFloat = DS.Space.md
  private static let lineGap: CGFloat = DS.Space.xxs

  /// The height the title and date take under an image, with their gaps.
  static var captionHeight: CGFloat {
    captionGap + ceil(titleFont.lineHeight) + lineGap + ceil(dateFont.lineHeight) + DS.Space.xs
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    loader.reset()
    imageView.image = nil
  }

  override var isHighlighted: Bool {
    didSet { contentView.alpha = isHighlighted ? 0.7 : 1 }
  }
}

/// A row in the list: a small image, the title, and the site and date, as Files lists documents.
final class SaveListCell: UICollectionViewListCell {
  static let reuse = "SaveListCell"
  let loader = CellImageLoader()
  private var save: SaveSummary?

  func configure(_ save: SaveSummary, store: ThumbnailStore, scale: CGFloat) {
    self.save = save
    accessories = save.favorite ? [.customView(configuration: Self.heartAccessory())] : []
    apply(image: nil)
    loader.load(save, pixels: 52 * scale, store: store) { [weak self] image, _ in
      self?.apply(image: image)
    }
  }

  private func apply(image: UIImage?) {
    guard let save else { return }
    var content = UIListContentConfiguration.subtitleCell()
    content.text = save.title ?? save.siteName ?? save.url
    content.textProperties.numberOfLines = 1
    let site = save.siteName ?? URL(string: save.url)?.host()
    /// A Save with no title already shows its site as the title.
    content.secondaryText = [save.title == nil ? nil : site, save.savedAt.map(SaveFormat.date)]
      .compactMap { $0 }.joined(separator: " · ")
    content.textProperties.font = Allo.font(.body)
    content.textProperties.color = DS.UI.foregroundPrimary
    content.secondaryTextProperties.font = Allo.font(.footnote)
    content.secondaryTextProperties.color = DS.UI.foregroundTertiary
    content.image = image ?? Self.placeholder(for: save)
    content.imageProperties.reservedLayoutSize = CGSize(width: 52, height: 52)
    content.imageProperties.maximumSize = CGSize(width: 52, height: 52)
    content.imageProperties.cornerRadius = DS.Radius.xs
    content.imageProperties.tintColor = DS.UI.foregroundTertiary
    contentConfiguration = content
  }

  override func prepareForReuse() {
    super.prepareForReuse()
    loader.reset()
  }

  private static func placeholder(for save: SaveSummary) -> UIImage? {
    UIImage(systemName: save.thumbnail == nil ? "link" : "photo")
  }

  private static func heartAccessory() -> UICellAccessory.CustomViewConfiguration {
    let view = UIImageView(image: UIImage(systemName: "heart.fill"))
    view.tintColor = DS.UI.danger
    view.accessibilityLabel = "Favorite"
    return .init(customView: view, placement: .trailing())
  }
}

/// The file type in a tile's corner, as the desktop draws it: small monospaced capitals on a dark chip.
final class BadgeLabel: UILabel {
  override init(frame: CGRect) {
    super.init(frame: frame)
    font = UIFontMetrics(forTextStyle: .caption2).scaledFont(
      for: .monospacedSystemFont(ofSize: 10, weight: .bold), maximumPointSize: 14)
    adjustsFontForContentSizeCategory = true
    textColor = DS.UI.backgroundTertiary
    backgroundColor = DS.UI.foregroundSecondary
    textAlignment = .center
    isAccessibilityElement = false
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var intrinsicContentSize: CGSize {
    let size = super.intrinsicContentSize
    return CGSize(width: size.width + DS.Space.sm * 2, height: max(18, size.height + 4))
  }
}

extension UIFont {
  /// The same font with digits of one width, so dates line up.
  func monospacedDigits() -> UIFont {
    let descriptor = fontDescriptor.addingAttributes([
      .featureSettings: (fontDescriptor.object(forKey: .featureSettings) as? [[UIFontDescriptor.FeatureKey: Any]] ?? [])
        + [[
          UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureTag as String): "tnum",
          UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureValue as String): 1,
        ]]
    ])
    return UIFont(descriptor: descriptor, size: 0)
  }
}
