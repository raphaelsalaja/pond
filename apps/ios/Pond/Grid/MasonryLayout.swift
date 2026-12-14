import PondSync
import UIKit

/// How dense the grid is. Fewer columns show a title under each image; the densest show only
/// images, edge to edge, as Photos does.
struct GridDensity: Equatable {
  var columns: Int

  var spacing: CGFloat { columns <= 2 ? DS.Space.lg : columns == 3 ? DS.Space.md : 2 }
  var inset: CGFloat { columns <= 3 ? 12 : 0 }
  /// The desktop's card corner while tiles have gaps; none once they run edge to edge.
  var cornerRadius: CGFloat { columns <= 3 ? DS.Radius.xs : 0 }
  var showsTitles: Bool { columns <= 3 }

  /// The column counts a pinch steps through.
  static func steps(regular: Bool) -> [Int] { regular ? [3, 4, 5, 6, 8] : [2, 3, 4, 5] }
}

/// Columns filled shortest first, so every tile keeps its image's shape without gaps.
///
/// Frames are worked out once in `prepare` and kept. A new page of Saves at the end is laid
/// out on top of the columns as they stand, without touching the tiles above it.
final class MasonryLayout: UICollectionViewLayout {
  var density: GridDensity { didSet { if density != oldValue { invalidateAll() } } }
  /// Height over width of each tile's image, in grid order.
  var aspects: [CGFloat] = [] {
    didSet {
      /// A page added at the end keeps every frame above it.
      let appended = aspects.count > oldValue.count && Array(aspects.prefix(oldValue.count)) == oldValue
      if appended { invalidateLayout() } else { invalidateAll() }
    }
  }
  var headerHeight: CGFloat = 0 { didSet { if headerHeight != oldValue { invalidateAll() } } }
  /// The height a tile's title takes, with its gap, when titles show.
  var titleHeight: CGFloat = 24 { didSet { if titleHeight != oldValue { invalidateAll() } } }
  /// The tile to keep in place across the next change of column count, and where it sat on screen.
  var anchor: (index: Int, screenY: CGFloat)?

  private var attributes: [UICollectionViewLayoutAttributes] = []
  private var header: UICollectionViewLayoutAttributes?
  private var heights: [CGFloat] = []
  private var width: CGFloat = 0
  private var contentHeight: CGFloat = 0

  init(density: GridDensity) {
    self.density = density
    super.init()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  private func invalidateAll() {
    attributes = []
    header = nil
    invalidateLayout()
  }

  override func prepare() {
    super.prepare()
    guard let collectionView else { return }
    let available = collectionView.bounds.width
    if available != width {
      width = available
      attributes = []
    }
    let count = density.columns
    let spacing = density.spacing
    let inset = density.inset
    let tileWidth = floor((width - inset * 2 - spacing * CGFloat(count - 1)) / CGFloat(count))
    if attributes.isEmpty {
      header = nil
      heights = Array(repeating: headerHeight + (headerHeight > 0 ? 4 : 0), count: count)
    }
    if header == nil, headerHeight > 0 {
      let attributes = UICollectionViewLayoutAttributes(
        forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader, with: IndexPath(item: 0, section: 0))
      attributes.frame = CGRect(x: 0, y: 0, width: width, height: headerHeight)
      header = attributes
    }
    let title = density.showsTitles ? titleHeight : 0
    for index in attributes.count..<aspects.count {
      let column = heights.indices.min { heights[$0] < heights[$1] } ?? 0
      let x = inset + CGFloat(column) * (tileWidth + spacing)
      let height = (tileWidth * aspects[index]).rounded() + title
      let item = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: index, section: 0))
      item.frame = CGRect(x: x, y: heights[column], width: tileWidth, height: height)
      attributes.append(item)
      heights[column] += height + spacing
    }
    contentHeight = (heights.max() ?? 0) + 8
  }

  override var collectionViewContentSize: CGSize { CGSize(width: width, height: contentHeight) }

  override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
    var found = attributes.filter { $0.frame.intersects(rect) }
    if let header, header.frame.intersects(rect) { found.append(header) }
    return found
  }

  override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
    attributes.indices.contains(indexPath.item) ? attributes[indexPath.item] : nil
  }

  override func layoutAttributesForSupplementaryView(ofKind kind: String, at indexPath: IndexPath)
    -> UICollectionViewLayoutAttributes?
  {
    header
  }

  override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
    newBounds.width != width
  }

  /// Keeps `anchor` where it was on screen after the columns change.
  override func targetContentOffset(forProposedContentOffset proposed: CGPoint) -> CGPoint {
    guard let anchor, attributes.indices.contains(anchor.index), let collectionView else { return proposed }
    let top = -collectionView.adjustedContentInset.top
    let bottom = max(top, contentHeight - collectionView.bounds.height + collectionView.adjustedContentInset.bottom)
    let y = attributes[anchor.index].frame.minY - anchor.screenY
    return CGPoint(x: 0, y: min(max(y, top), bottom))
  }

  /// Height over width for a Save's tile, between 0.5 and 2, so a panorama or a long screenshot stays usable.
  static func aspect(_ save: SaveSummary) -> CGFloat {
    let file = save.thumbnail
    let width = file?.width ?? save.width
    let height = file?.height ?? save.height
    guard let width, let height, width > 0, height > 0 else { return save.thumbnail == nil ? 0.6 : 1 }
    return CGFloat(min(2, max(0.5, height / width)))
  }
}
