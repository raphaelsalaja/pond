import PondSync
import Testing
import UIKit

@testable import Pond

@MainActor
@Suite struct GridTests {
  private func frames(_ layout: MasonryLayout, count: Int) -> [CGRect] {
    (0..<count).compactMap { layout.layoutAttributesForItem(at: IndexPath(item: $0, section: 0))?.frame }
  }

  @Test func fillsTheShortestColumnFirst() throws {
    let layout = MasonryLayout(density: GridDensity(columns: 2))
    layout.titleHeight = 0
    let view = UICollectionView(frame: CGRect(x: 0, y: 0, width: 400, height: 800), collectionViewLayout: layout)
    layout.aspects = [2, 1, 1]
    layout.prepare()
    let laidOut = frames(layout, count: 3)
    try #require(laidOut.count == 3)
    // The tall first tile fills the left column, so the next two stack on the right.
    #expect(laidOut[0].minX < laidOut[1].minX)
    #expect(laidOut[1].minX == laidOut[2].minX)
    #expect(laidOut[2].minY > laidOut[1].minY)
    withExtendedLifetime(view) {}
  }

  @Test func aNewPageKeepsEveryTileAboveIt() {
    let layout = MasonryLayout(density: GridDensity(columns: 3))
    let view = UICollectionView(frame: CGRect(x: 0, y: 0, width: 390, height: 800), collectionViewLayout: layout)
    layout.aspects = [1, 1.5, 0.7, 1.2, 0.9]
    layout.prepare()
    let before = frames(layout, count: 5)
    #expect(before.count == 5)
    layout.aspects += [1, 2, 0.5]
    layout.prepare()
    #expect(Array(frames(layout, count: 8).prefix(5)) == before)
    #expect(frames(layout, count: 8).count == 8)
    withExtendedLifetime(view) {}
  }

  @Test func imagesDecodeAtAFewSizes() {
    #expect(ThumbnailStore.pixelBucket(100) == 192)
    #expect(ThumbnailStore.pixelBucket(321) == 480)
    #expect(ThumbnailStore.pixelBucket(1620) == 1620)
    #expect(ThumbnailStore.pixelBucket(5000) == 2048)
  }

  @Test func densestGridsDropTitlesAndGaps() {
    #expect(GridDensity(columns: 2).showsTitles)
    #expect(!GridDensity(columns: 4).showsTitles)
    #expect(GridDensity(columns: 5).spacing < GridDensity(columns: 2).spacing)
  }
}
