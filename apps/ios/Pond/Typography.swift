import SwiftUI
import UIKit

/// Allo, the desktop app's typeface, set the way the desktop sets it: roundness 25 and stylistic
/// sets 1 and 3. Each text style keeps its iOS size, so Dynamic Type still scales it.
enum Allo {
  private static let name = "AlloVariable-Regular"
  /// OpenType axis tags as Core Text's numeric identifiers.
  private static let weightAxis = 0x7767_6874  // 'wght'
  private static let roundnessAxis = 0x524F_4E44  // 'ROND'

  /// The weight each style has on iOS, in the desktop's CSS weights.
  static func defaultWeight(_ style: UIFont.TextStyle) -> CGFloat {
    switch style {
    case .headline: DS.Weight.semibold
    case .largeTitle, .title1: DS.Weight.bold
    default: DS.Weight.regular
    }
  }

  /// Allo at `style`'s size for `category`, falling back to the system font if Allo didn't load.
  static func font(
    _ style: UIFont.TextStyle, weight: CGFloat? = nil, category: UIContentSizeCategory? = nil
  ) -> UIFont {
    let weight = weight ?? defaultWeight(style)
    let base = UIFont.preferredFont(
      forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large))
    let traits = category.map { UITraitCollection(preferredContentSizeCategory: $0) }
    guard UIFont(name: name, size: base.pointSize) != nil else {
      return UIFontMetrics(forTextStyle: style).scaledFont(
        for: .systemFont(ofSize: base.pointSize, weight: systemWeight(weight)), compatibleWith: traits)
    }
    let features: [[UIFontDescriptor.FeatureKey: Any]] = ["ss01", "ss03"].map {
      [
        UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureTag as String): $0,
        UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureValue as String): 1,
      ]
    }
    let descriptor = UIFontDescriptor(name: name, size: base.pointSize).addingAttributes([
      UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): [
        weightAxis: weight, roundnessAxis: 25,
      ],
      .featureSettings: features,
    ])
    return UIFontMetrics(forTextStyle: style).scaledFont(
      for: UIFont(descriptor: descriptor, size: base.pointSize), compatibleWith: traits)
  }

  private static func systemWeight(_ weight: CGFloat) -> UIFont.Weight {
    switch weight {
    case ..<450: .regular
    case ..<550: .medium
    default: .semibold
    }
  }

  /// Sets Allo on the UIKit bars SwiftUI draws with, and the accent on every control.
  @MainActor static func styleBars() {
    let navigation = UINavigationBar.appearance()
    navigation.largeTitleTextAttributes = [.font: font(.largeTitle)]
    navigation.titleTextAttributes = [.font: font(.headline)]
    UIBarButtonItem.appearance().setTitleTextAttributes([.font: font(.body)], for: .normal)
    UISearchTextField.appearance().font = font(.body)
    UISegmentedControl.appearance().setTitleTextAttributes([.font: font(.footnote, weight: DS.Weight.medium)], for: .normal)
  }
}

private struct AlloFont: ViewModifier {
  let style: UIFont.TextStyle
  let weight: CGFloat?
  @Environment(\.dynamicTypeSize) private var size

  func body(content: Content) -> some View {
    content.font(Font(Allo.font(style, weight: weight, category: UIContentSizeCategory(size))))
  }
}

extension View {
  /// Sets Allo at `style`'s Dynamic Type size, in a desktop weight such as `DS.Weight.medium`.
  func allo(_ style: UIFont.TextStyle, weight: CGFloat? = nil) -> some View {
    modifier(AlloFont(style: style, weight: weight))
  }
}
