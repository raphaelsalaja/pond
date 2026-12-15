import Foundation
import Testing

@testable import Pond

@Suite struct SaveFormatTests {
  private let calendar = Calendar(identifier: .gregorian)
  private let now = Date(timeIntervalSince1970: 1_797_000_000)  // mid December 2026

  private func ago(days: Int) -> Date { calendar.date(byAdding: .day, value: -days, to: now)! }

  @Test func showsOnlyTheTimeForToday() {
    let date = now.addingTimeInterval(-3600)
    #expect(SaveFormat.shortDate(date, now: now, calendar: calendar) == date.formatted(date: .omitted, time: .shortened))
  }

  @Test func saysYesterdayForTheDayBefore() {
    #expect(SaveFormat.shortDate(ago(days: 1), now: now, calendar: calendar) == "Yesterday")
  }

  @Test func leavesTheYearOutWithinThisYear() {
    let date = ago(days: 30)
    #expect(
      SaveFormat.shortDate(date, now: now, calendar: calendar)
        == date.formatted(.dateTime.month(.abbreviated).day()))
  }

  @Test func keepsTheYearForOlderSaves() {
    let date = ago(days: 400)
    #expect(SaveFormat.shortDate(date, now: now, calendar: calendar).contains("2025"))
  }
}
