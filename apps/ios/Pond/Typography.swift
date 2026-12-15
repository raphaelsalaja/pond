import UIKit

extension UIFont {
  /// The system font at `style`'s Dynamic Type size, in `weight`, for UIKit views.
  static func text(_ style: UIFont.TextStyle, weight: UIFont.Weight = .regular) -> UIFont {
    let size = UIFont.preferredFont(
      forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large)
    ).pointSize
    return UIFontMetrics(forTextStyle: style).scaledFont(for: .systemFont(ofSize: size, weight: weight))
  }
}
