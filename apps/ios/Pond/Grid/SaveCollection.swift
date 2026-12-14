import PondSync
import SwiftUI
import UIKit

/// How the Library shows its Saves.
enum LibraryLayout: String {
  case grid, list
}

/// What the grid asks of the screen around it.
struct GridActions {
  var open: (SaveSummary) -> Void
  var nearEnd: (SaveSummary) -> Void
  var refresh: () async -> Void
  var edit: (SaveSummary, [SaveEdit]) -> Void
  var file: (SaveSummary) -> Void
  var deleteForever: (SaveSummary) -> Void
}

/// The Saves as a UIKit collection view, so a Library of thousands scrolls like Photos: cells
/// are reused, images are read ahead of the scroll, and a pinch changes the column count.
struct SaveCollection<Header: View>: UIViewControllerRepresentable {
  let saves: [SaveSummary]
  let layout: LibraryLayout
  @Binding var columns: Int
  let store: ThumbnailStore
  /// Changes whenever the header's content does, so it's measured again.
  let headerID: String
  @ViewBuilder let header: () -> Header
  let actions: GridActions

  func makeUIViewController(context: Context) -> SaveCollectionController {
    let controller = SaveCollectionController(store: store, columns: columns, layout: layout)
    controller.onColumnsChange = { columns = $0 }
    update(controller)
    return controller
  }

  func updateUIViewController(_ controller: SaveCollectionController, context: Context) {
    controller.onColumnsChange = { columns = $0 }
    update(controller)
  }

  private func update(_ controller: SaveCollectionController) {
    controller.actions = actions
    controller.setHeader(id: headerID, AnyView(header()))
    controller.setLayout(layout, columns: columns)
    controller.setSaves(saves)
  }
}

final class SaveCollectionController: UIViewController, UICollectionViewDelegate,
  UICollectionViewDataSourcePrefetching
{
  private let store: ThumbnailStore
  private var collectionView: UICollectionView!
  private var dataSource: UICollectionViewDiffableDataSource<Int, String>!
  private var saves: [SaveSummary] = []
  private var byFolder: [String: SaveSummary] = [:]
  private var masonry: MasonryLayout
  private var mode: LibraryLayout
  private var headerView = AnyView(EmptyView())
  private var headerID = ""
  private var measuredHeaderWidth: CGFloat = 0
  var actions: GridActions?
  var onColumnsChange: ((Int) -> Void)?
  private var pinchStepped = false
  /// Where the last read-ahead started, so it runs once per stretch of scrolling.
  private var readAheadFrom: CGFloat = -.greatestFiniteMagnitude
  private var lastOffset: CGFloat = 0

  init(store: ThumbnailStore, columns: Int, layout: LibraryLayout) {
    self.store = store
    masonry = MasonryLayout(density: GridDensity(columns: columns))
    mode = layout
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  private var scale: CGFloat { traitCollection.displayScale > 0 ? traitCollection.displayScale : 3 }

  private var titleHeight: CGFloat {
    ceil(UIFont.preferredFont(forTextStyle: .footnote).lineHeight) + 6
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    masonry.titleHeight = titleHeight
    collectionView = UICollectionView(
      frame: view.bounds, collectionViewLayout: mode == .grid ? masonry : Self.listLayout(actions: { [weak self] in
        self?.actions
      }, save: { [weak self] in self?.save(at: $0) }))
    collectionView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    collectionView.backgroundColor = .systemBackground
    collectionView.alwaysBounceVertical = true
    collectionView.keyboardDismissMode = .onDrag
    collectionView.delegate = self
    collectionView.prefetchDataSource = self
    collectionView.register(SaveGridCell.self, forCellWithReuseIdentifier: SaveGridCell.reuse)
    collectionView.register(SaveListCell.self, forCellWithReuseIdentifier: SaveListCell.reuse)
    collectionView.register(
      HeaderCell.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader,
      withReuseIdentifier: HeaderCell.reuse)
    view.addSubview(collectionView)

    dataSource = UICollectionViewDiffableDataSource(collectionView: collectionView) {
      [weak self] collectionView, indexPath, folder in
      guard let self, let save = byFolder[folder] else { return UICollectionViewCell() }
      if mode == .list {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: SaveListCell.reuse, for: indexPath)
        (cell as? SaveListCell)?.configure(save, store: store, scale: scale)
        return cell
      }
      let cell = collectionView.dequeueReusableCell(withReuseIdentifier: SaveGridCell.reuse, for: indexPath)
      (cell as? SaveGridCell)?.configure(
        save, density: masonry.density, titleHeight: titleHeight, store: store, scale: scale)
      return cell
    }
    dataSource.supplementaryViewProvider = { [weak self] collectionView, kind, indexPath in
      let view = collectionView.dequeueReusableSupplementaryView(
        ofKind: kind, withReuseIdentifier: HeaderCell.reuse, for: indexPath)
      if let self, let cell = view as? HeaderCell {
        cell.contentConfiguration = UIHostingConfiguration { self.headerView }.margins(.all, 0)
      }
      return view
    }

    let refresh = UIRefreshControl()
    refresh.addAction(
      UIAction { [weak self, weak refresh] _ in
        Task { @MainActor in
          await self?.actions?.refresh()
          refresh?.endRefreshing()
        }
      }, for: .valueChanged)
    collectionView.refreshControl = refresh

    let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
    collectionView.addGestureRecognizer(pinch)

    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
      self.masonry.titleHeight = self.titleHeight
      self.reconfigureVisible()
    }
  }

  override func didMove(toParent parent: UIViewController?) {
    super.didMove(toParent: parent)
    /// The navigation bar follows this scroll view, so the large title collapses as the grid scrolls.
    var ancestor = parent
    while let current = ancestor {
      current.setContentScrollView(collectionView, for: .top)
      current.setContentScrollView(collectionView, for: .bottom)
      ancestor = current.parent
      if current is UINavigationController { break }
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    if collectionView.bounds.width != measuredHeaderWidth { measureHeader() }
  }

  // MARK: Updates

  func setSaves(_ new: [SaveSummary]) {
    guard isViewLoaded, new != saves else { return }
    let old = saves
    saves = new
    var changed: [String] = []
    var lookup: [String: SaveSummary] = [:]
    lookup.reserveCapacity(new.count)
    for save in new {
      if let before = byFolder[save.folder], before != save { changed.append(save.folder) }
      lookup[save.folder] = save
    }
    byFolder = lookup
    masonry.aspects = new.map(MasonryLayout.aspect)

    let oldIds = old.map(\.folder)
    let newIds = new.map(\.folder)
    var snapshot = dataSource.snapshot()
    if !oldIds.isEmpty, newIds.count >= oldIds.count, Array(newIds.prefix(oldIds.count)) == oldIds,
      snapshot.numberOfSections == 1
    {
      /// The next page, or edits in place: the tiles already on screen stay where they are.
      snapshot.appendItems(Array(newIds.dropFirst(oldIds.count)), toSection: 0)
      snapshot.reconfigureItems(changed.filter { snapshot.indexOfItem($0) != nil })
      dataSource.apply(snapshot, animatingDifferences: false)
    } else {
      snapshot = NSDiffableDataSourceSnapshot<Int, String>()
      snapshot.appendSections([0])
      snapshot.appendItems(Self.unique(newIds), toSection: 0)
      /// A Save that left the scope, such as one moved to Trash, animates out; a new scope or
      /// search replaces the grid at once and starts at the top.
      let isEdit = Set(newIds).isSubset(of: Set(oldIds)) && oldIds.count - newIds.count <= 3 && !newIds.isEmpty
      dataSource.apply(snapshot, animatingDifferences: isEdit)
      if !isEdit, !newIds.isEmpty, collectionView.window != nil {
        collectionView.setContentOffset(
          CGPoint(x: 0, y: -collectionView.adjustedContentInset.top), animated: false)
      }
    }
  }

  /// Two records naming one folder would crash the data source; keep the first.
  private static func unique(_ ids: [String]) -> [String] {
    var seen = Set<String>()
    return ids.filter { seen.insert($0).inserted }
  }

  func setHeader(id: String, _ view: AnyView) {
    headerView = view
    guard id != headerID else { return }
    headerID = id
    if isViewLoaded { measureHeader() }
  }

  private func measureHeader() {
    guard collectionView != nil else { return }
    let width = collectionView.bounds.width
    measuredHeaderWidth = width
    let sizer = UIHostingController(rootView: headerView)
    let height = headerID.isEmpty ? 0 : ceil(sizer.sizeThatFits(in: CGSize(width: width, height: .infinity)).height)
    masonry.headerHeight = height
    /// Only the header changes: the tiles keep their cells and images.
    let index = IndexPath(item: 0, section: 0)
    if let cell = collectionView.supplementaryView(
      forElementKind: UICollectionView.elementKindSectionHeader, at: index) as? HeaderCell
    {
      cell.contentConfiguration = UIHostingConfiguration { self.headerView }.margins(.all, 0)
    }
    collectionView.collectionViewLayout.invalidateLayout()
  }

  func setLayout(_ layout: LibraryLayout, columns: Int) {
    guard isViewLoaded else { return }
    if layout != mode {
      mode = layout
      collectionView.setCollectionViewLayout(currentLayout(), animated: false)
      var snapshot = dataSource.snapshot()
      snapshot.reconfigureItems(snapshot.itemIdentifiers)
      dataSource.applySnapshotUsingReloadData(snapshot)
    }
    if columns != masonry.density.columns { setColumns(columns, anchor: nil) }
  }

  private func currentLayout() -> UICollectionViewLayout {
    mode == .grid
      ? masonry
      : Self.listLayout(actions: { [weak self] in self?.actions }, save: { [weak self] in self?.save(at: $0) })
  }

  private func reconfigureVisible() {
    var snapshot = dataSource.snapshot()
    let visible = collectionView.indexPathsForVisibleItems.compactMap { dataSource.itemIdentifier(for: $0) }
    guard !visible.isEmpty else { return }
    snapshot.reconfigureItems(visible)
    dataSource.apply(snapshot, animatingDifferences: false)
  }

  private func save(at indexPath: IndexPath) -> SaveSummary? {
    dataSource.itemIdentifier(for: indexPath).flatMap { byFolder[$0] }
  }

  // MARK: Columns

  /// Changes the column count, keeping the tile under `anchor` where it is on screen.
  private func setColumns(_ columns: Int, anchor point: CGPoint?) {
    guard mode == .grid else {
      masonry.density = GridDensity(columns: columns)
      return
    }
    let anchorIndex: IndexPath? =
      point.flatMap { collectionView.indexPathForItem(at: $0) }
      ?? collectionView.indexPathsForVisibleItems.min()
    let next = MasonryLayout(density: GridDensity(columns: columns))
    next.titleHeight = titleHeight
    next.headerHeight = masonry.headerHeight
    next.aspects = masonry.aspects
    if let anchorIndex, let frame = masonry.layoutAttributesForItem(at: anchorIndex)?.frame {
      next.anchor = (anchorIndex.item, frame.minY - collectionView.contentOffset.y)
    }
    masonry = next
    UIView.animate(withDuration: 0.38, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0) {
      self.collectionView.setCollectionViewLayout(next, animated: false)
      self.collectionView.layoutIfNeeded()
    } completion: { _ in
      next.anchor = nil
    }
    reconfigureVisible()
  }

  @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
    guard mode == .grid else { return }
    switch pinch.state {
    case .began:
      pinchStepped = false
    case .changed:
      guard !pinchStepped else { return }
      let steps = GridDensity.steps(regular: traitCollection.horizontalSizeClass == .regular)
      let current = steps.firstIndex(of: masonry.density.columns) ?? 0
      var target: Int?
      if pinch.scale > 1.2, current > 0 { target = steps[current - 1] }
      if pinch.scale < 0.83, current < steps.count - 1 { target = steps[current + 1] }
      guard let target else { return }
      pinchStepped = true
      UISelectionFeedbackGenerator().selectionChanged()
      setColumns(target, anchor: pinch.location(in: collectionView))
      onColumnsChange?(target)
    default:
      break
    }
  }

  // MARK: Read-ahead

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    let offset = scrollView.contentOffset.y
    let down = offset >= lastOffset
    lastOffset = offset
    let height = scrollView.bounds.height
    guard abs(offset - readAheadFrom) > height / 3, height > 0 else { return }
    readAheadFrom = offset
    /// The system prefetches about a screen ahead; a fling outruns that on a slow connection,
    /// so read four screens ahead in the direction of the scroll.
    let span = height * 4
    let rect = CGRect(
      x: 0, y: down ? offset + height : offset - span, width: scrollView.bounds.width, height: span)
    let layout = collectionView.collectionViewLayout
    let paths = (layout.layoutAttributesForElements(in: rect) ?? [])
      .filter { $0.representedElementCategory == .cell }
      .sorted { down ? $0.frame.minY < $1.frame.minY : $0.frame.minY > $1.frame.minY }
      .map(\.indexPath)
    for (pixels, saves) in prefetchGroups(paths) { store.prefetch(saves, pixels: pixels) }
  }

  // MARK: Delegate

  func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
    collectionView.deselectItem(at: indexPath, animated: true)
    if let save = save(at: indexPath) { actions?.open(save) }
  }

  func collectionView(
    _ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath
  ) {
    guard indexPath.item >= saves.count - 60, let last = saves.last else { return }
    actions?.nearEnd(last)
  }

  func collectionView(_ collectionView: UICollectionView, prefetchItemsAt indexPaths: [IndexPath]) {
    for (pixels, saves) in prefetchGroups(indexPaths) { store.prefetch(saves, pixels: pixels) }
  }

  func collectionView(_ collectionView: UICollectionView, cancelPrefetchingForItemsAt indexPaths: [IndexPath]) {
    for (pixels, saves) in prefetchGroups(indexPaths) { store.cancelPrefetch(saves, pixels: pixels) }
  }

  /// The Saves at `indexPaths`, grouped by the size their tiles draw at.
  private func prefetchGroups(_ indexPaths: [IndexPath]) -> [CGFloat: [SaveSummary]] {
    var groups: [CGFloat: [SaveSummary]] = [:]
    for indexPath in indexPaths {
      guard let save = save(at: indexPath) else { continue }
      let pixels: CGFloat
      if mode == .list {
        pixels = 52 * scale
      } else if let frame = masonry.layoutAttributesForItem(at: indexPath)?.frame {
        let title = masonry.density.showsTitles ? titleHeight : 0
        pixels = max(frame.width, frame.height - title) * scale
      } else {
        continue
      }
      groups[CGFloat(ThumbnailStore.pixelBucket(pixels)), default: []].append(save)
    }
    return groups
  }

  func collectionView(
    _ collectionView: UICollectionView, contextMenuConfigurationForItemsAt indexPaths: [IndexPath], point: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard indexPaths.count == 1, let save = save(at: indexPaths[0]), let actions else { return nil }
    return UIContextMenuConfiguration(identifier: save.folder as NSString, previewProvider: nil) { _ in
      Self.menu(for: save, actions: actions)
    }
  }

  func collectionView(
    _ collectionView: UICollectionView, willPerformPreviewActionForMenuWith configuration: UIContextMenuConfiguration,
    animator: any UIContextMenuInteractionCommitAnimating
  ) {
    guard let folder = configuration.identifier as? String, let save = byFolder[folder] else { return }
    animator.addCompletion { [weak self] in self?.actions?.open(save) }
  }

  /// The same actions as a Save's own menu.
  static func menu(for save: SaveSummary, actions: GridActions) -> UIMenu {
    if save.trashed {
      return UIMenu(children: [
        UIAction(title: "Restore", image: UIImage(systemName: "arrow.uturn.backward")) { _ in
          actions.edit(save, [.restore])
        },
        UIAction(title: "Delete Permanently…", image: UIImage(systemName: "trash.slash"), attributes: .destructive) {
          _ in actions.deleteForever(save)
        },
      ])
    }
    var main: [UIMenuElement] = [
      UIAction(
        title: save.favorite ? "Remove From Favorites" : "Add to Favorites",
        image: UIImage(systemName: save.favorite ? "heart.slash" : "heart")
      ) { _ in actions.edit(save, [.favorite(!save.favorite)]) },
      UIAction(title: "Add to Folder…", image: UIImage(systemName: "folder.badge.plus")) { _ in actions.file(save) },
    ]
    if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
      main.append(
        UIAction(title: "Share Link", image: UIImage(systemName: "square.and.arrow.up")) { _ in
          Self.share(url)
        })
    }
    return UIMenu(children: [
      UIMenu(options: .displayInline, children: main),
      UIAction(title: "Move to Trash", image: UIImage(systemName: "trash"), attributes: .destructive) { _ in
        actions.edit(save, [.trash])
      },
    ])
  }

  private static func share(_ url: URL) {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    guard var top = scene?.keyWindow?.rootViewController else { return }
    while let presented = top.presentedViewController { top = presented }
    let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
    sheet.popoverPresentationController?.sourceView = top.view
    top.present(sheet, animated: true)
  }

  /// A plain list, as Files lists documents, with swipes to favorite and to move to Trash.
  private static func listLayout(
    actions: @escaping () -> GridActions?, save: @escaping (IndexPath) -> SaveSummary?
  ) -> UICollectionViewLayout {
    var configuration = UICollectionLayoutListConfiguration(appearance: .plain)
    configuration.headerMode = .supplementary
    configuration.leadingSwipeActionsConfigurationProvider = { indexPath in
      guard let save = save(indexPath), !save.trashed, let actions = actions() else { return nil }
      let favorite = UIContextualAction(style: .normal, title: save.favorite ? "Unfavorite" : "Favorite") {
        _, _, done in
        actions.edit(save, [.favorite(!save.favorite)])
        done(true)
      }
      favorite.image = UIImage(systemName: save.favorite ? "heart.slash.fill" : "heart.fill")
      favorite.backgroundColor = .systemPink
      return UISwipeActionsConfiguration(actions: [favorite])
    }
    configuration.trailingSwipeActionsConfigurationProvider = { indexPath in
      guard let save = save(indexPath), let actions = actions() else { return nil }
      if save.trashed {
        let restore = UIContextualAction(style: .normal, title: "Restore") { _, _, done in
          actions.edit(save, [.restore])
          done(true)
        }
        restore.image = UIImage(systemName: "arrow.uturn.backward")
        return UISwipeActionsConfiguration(actions: [restore])
      }
      let trash = UIContextualAction(style: .destructive, title: "Trash") { _, _, done in
        actions.edit(save, [.trash])
        done(true)
      }
      trash.image = UIImage(systemName: "trash")
      return UISwipeActionsConfiguration(actions: [trash])
    }
    return UICollectionViewCompositionalLayout.list(using: configuration)
  }
}

/// Holds the SwiftUI content above the Saves: errors, the Trash note and what's waiting to be saved.
final class HeaderCell: UICollectionViewCell {
  static let reuse = "HeaderCell"
}
