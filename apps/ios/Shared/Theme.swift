// Generated from packages/theme by `pnpm --filter @pond/theme generate`. Don't edit by hand.

import SwiftUI
import UIKit

/// Pond's design tokens, the same values the desktop app uses as `--ds-*` CSS properties.
enum DS {
  /// Colors for UIKit. Each follows the trait collection's light or dark style.
  enum UI {
    static let backgroundPrimary = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0392, green: 0.0392, blue: 0.0392, alpha: 1))
    static let backgroundSecondary = dynamic(
      light: UIColor(displayP3Red: 0.9686, green: 0.9686, blue: 0.9686, alpha: 1),
      dark: UIColor(displayP3Red: 0.0588, green: 0.0588, blue: 0.0588, alpha: 1))
    static let backgroundTertiary = dynamic(
      light: UIColor(displayP3Red: 0.9333, green: 0.9333, blue: 0.9333, alpha: 1),
      dark: UIColor(displayP3Red: 0.0824, green: 0.0824, blue: 0.0824, alpha: 1))
    static let backgroundElevated = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.1098, green: 0.1098, blue: 0.1098, alpha: 1))
    static let backgroundInverse = dynamic(
      light: UIColor(displayP3Red: 0.1059, green: 0.1059, blue: 0.1059, alpha: 1),
      dark: UIColor(displayP3Red: 0.9333, green: 0.9333, blue: 0.9333, alpha: 1))
    static let surfacePrimary = dynamic(
      light: UIColor(displayP3Red: 0.0196, green: 0.0196, blue: 0.0196, alpha: 0.032),
      dark: UIColor(displayP3Red: 0.9729, green: 0.9729, blue: 0.9729, alpha: 0.021))
    static let surfaceSecondary = dynamic(
      light: UIColor(displayP3Red: 0.0051, green: 0.0051, blue: 0.0051, alpha: 0.067),
      dark: UIColor(displayP3Red: 0.9976, green: 0.9976, blue: 0.9976, alpha: 0.045))
    static let surfaceTertiary = dynamic(
      light: UIColor(displayP3Red: 0.0012, green: 0.0012, blue: 0.0012, alpha: 0.106),
      dark: UIColor(displayP3Red: 0.9929, green: 0.9929, blue: 0.9929, alpha: 0.074))
    static let borderSubtle = dynamic(
      light: UIColor(displayP3Red: 0.0012, green: 0.0012, blue: 0.0012, alpha: 0.106),
      dark: UIColor(displayP3Red: 0.9929, green: 0.9929, blue: 0.9929, alpha: 0.074))
    static let borderStrong = dynamic(
      light: UIColor(displayP3Red: 0.0004, green: 0.0004, blue: 0.0004, alpha: 0.153),
      dark: UIColor(displayP3Red: 0.9941, green: 0.9941, blue: 0.9941, alpha: 0.115))
    static let foregroundPrimary = dynamic(
      light: UIColor(displayP3Red: 0.1059, green: 0.1059, blue: 0.1059, alpha: 1),
      dark: UIColor(displayP3Red: 0.9333, green: 0.9333, blue: 0.9333, alpha: 1))
    static let foregroundSecondary = dynamic(
      light: UIColor(displayP3Red: 0.2235, green: 0.2235, blue: 0.2235, alpha: 1),
      dark: UIColor(displayP3Red: 0.7608, green: 0.7608, blue: 0.7608, alpha: 1))
    static let foregroundTertiary = dynamic(
      light: UIColor(displayP3Red: 0.3725, green: 0.3725, blue: 0.3725, alpha: 1),
      dark: UIColor(displayP3Red: 0.5922, green: 0.5922, blue: 0.5922, alpha: 1))
    static let foregroundInverse = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0392, green: 0.0392, blue: 0.0392, alpha: 1))
    static let accent = dynamic(
      light: UIColor(displayP3Red: 0, green: 0.4498, blue: 0.9186, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.4498, blue: 0.9186, alpha: 1))
    static let accentHover = dynamic(
      light: UIColor(displayP3Red: 0, green: 0.4012, blue: 0.8247, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.4012, blue: 0.8247, alpha: 1))
    static let accentForeground = dynamic(
      light: UIColor(displayP3Red: 0, green: 0.3847, blue: 0.793, alpha: 1),
      dark: UIColor(displayP3Red: 0.1323, green: 0.5215, blue: 1, alpha: 1))
    static let accentTint = dynamic(
      light: UIColor(displayP3Red: 0.0083, green: 0.4287, blue: 1, alpha: 0.108),
      dark: UIColor(displayP3Red: 0, green: 0.0783, blue: 0.202, alpha: 1))
    static let accentBorder = dynamic(
      light: UIColor(displayP3Red: 0.002, green: 0.4216, blue: 1, alpha: 0.505),
      dark: UIColor(displayP3Red: 0, green: 0.2582, blue: 0.5494, alpha: 0.995))
    static let accentContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let danger = dynamic(
      light: UIColor(displayP3Red: 0.8708, green: 0.151, blue: 0.1859, alpha: 1),
      dark: UIColor(displayP3Red: 0.8708, green: 0.151, blue: 0.1859, alpha: 1))
    static let dangerHover = dynamic(
      light: UIColor(displayP3Red: 0.7893, green: 0.1312, blue: 0.1638, alpha: 1),
      dark: UIColor(displayP3Red: 0.7893, green: 0.1312, blue: 0.1638, alpha: 1))
    static let dangerForeground = dynamic(
      light: UIColor(displayP3Red: 0.7799, green: 0, blue: 0.1191, alpha: 1),
      dark: UIColor(displayP3Red: 0.9977, green: 0.1563, blue: 0.208, alpha: 1))
    static let dangerTint = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.9135, blue: 0.9012, alpha: 1),
      dark: UIColor(displayP3Red: 0.1702, green: 0.0316, blue: 0.0294, alpha: 1))
    static let dangerBorder = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.6947, blue: 0.6584, alpha: 1),
      dark: UIColor(displayP3Red: 0.3869, green: 0.0855, blue: 0.0853, alpha: 1))
    static let dangerContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let red = dynamic(
      light: UIColor(displayP3Red: 0.8708, green: 0.151, blue: 0.1859, alpha: 1),
      dark: UIColor(displayP3Red: 0.8708, green: 0.151, blue: 0.1859, alpha: 1))
    static let redTint = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.9135, blue: 0.9012, alpha: 1),
      dark: UIColor(displayP3Red: 0.1702, green: 0.0316, blue: 0.0294, alpha: 1))
    static let redBorder = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.6947, blue: 0.6584, alpha: 1),
      dark: UIColor(displayP3Red: 0.3869, green: 0.0855, blue: 0.0853, alpha: 1))
    static let redContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let orange = dynamic(
      light: UIColor(displayP3Red: 0.9703, green: 0.494, blue: 0.1167, alpha: 1),
      dark: UIColor(displayP3Red: 0.9703, green: 0.494, blue: 0.1167, alpha: 1))
    static let orangeTint = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.9174, blue: 0.8656, alpha: 1),
      dark: UIColor(displayP3Red: 0.153, green: 0.0521, blue: 0, alpha: 1))
    static let orangeBorder = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.7073, blue: 0.521, alpha: 1),
      dark: UIColor(displayP3Red: 0.337, green: 0.1469, blue: 0, alpha: 1))
    static let orangeContrast = dynamic(
      light: UIColor(displayP3Red: 0.1869, green: 0.1103, blue: 0.0581, alpha: 1),
      dark: UIColor(displayP3Red: 0.1869, green: 0.1103, blue: 0.0581, alpha: 1))
    static let gold = dynamic(
      light: UIColor(displayP3Red: 0.9897, green: 0.7191, blue: 0.2456, alpha: 1),
      dark: UIColor(displayP3Red: 0.9897, green: 0.7191, blue: 0.2456, alpha: 1))
    static let goldTint = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.9234, blue: 0.8065, alpha: 1),
      dark: UIColor(displayP3Red: 0.1237, green: 0.0717, blue: 0, alpha: 1))
    static let goldBorder = dynamic(
      light: UIColor(displayP3Red: 0.9975, green: 0.7232, blue: 0.2409, alpha: 1),
      dark: UIColor(displayP3Red: 0.2818, green: 0.1838, blue: 0, alpha: 1))
    static let goldContrast = dynamic(
      light: UIColor(displayP3Red: 0.171, green: 0.1203, blue: 0.036, alpha: 1),
      dark: UIColor(displayP3Red: 0.171, green: 0.1203, blue: 0.036, alpha: 1))
    static let yellow = dynamic(
      light: UIColor(displayP3Red: 0.9781, green: 0.878, blue: 0.1709, alpha: 1),
      dark: UIColor(displayP3Red: 0.9781, green: 0.878, blue: 0.1709, alpha: 1))
    static let yellowTint = dynamic(
      light: UIColor(displayP3Red: 0.9794, green: 0.939, blue: 0.6779, alpha: 1),
      dark: UIColor(displayP3Red: 0.0989, green: 0.083, blue: 0, alpha: 1))
    static let yellowBorder = dynamic(
      light: UIColor(displayP3Red: 0.864, green: 0.7819, blue: 0.2326, alpha: 1),
      dark: UIColor(displayP3Red: 0.235, green: 0.2052, blue: 0, alpha: 1))
    static let yellowContrast = dynamic(
      light: UIColor(displayP3Red: 0.1497, green: 0.134, blue: 0.0337, alpha: 1),
      dark: UIColor(displayP3Red: 0.1497, green: 0.134, blue: 0.0337, alpha: 1))
    static let lime = dynamic(
      light: UIColor(displayP3Red: 0.7057, green: 0.9343, blue: 0.1635, alpha: 1),
      dark: UIColor(displayP3Red: 0.7057, green: 0.9343, blue: 0.1635, alpha: 1))
    static let limeTint = dynamic(
      light: UIColor(displayP3Red: 0.8719, green: 0.9725, blue: 0.7191, alpha: 1),
      dark: UIColor(displayP3Red: 0.0588, green: 0.095, blue: 0, alpha: 1))
    static let limeBorder = dynamic(
      light: UIColor(displayP3Red: 0.6617, green: 0.8406, blue: 0.3082, alpha: 1),
      dark: UIColor(displayP3Red: 0.1596, green: 0.2277, blue: 0, alpha: 1))
    static let limeContrast = dynamic(
      light: UIColor(displayP3Red: 0.1147, green: 0.1478, blue: 0.0604, alpha: 1),
      dark: UIColor(displayP3Red: 0.1147, green: 0.1478, blue: 0.0604, alpha: 1))
    static let green = dynamic(
      light: UIColor(displayP3Red: 0.1389, green: 0.7917, blue: 0.3044, alpha: 1),
      dark: UIColor(displayP3Red: 0.1389, green: 0.7917, blue: 0.3044, alpha: 1))
    static let greenTint = dynamic(
      light: UIColor(displayP3Red: 0.7906, green: 0.9851, blue: 0.8045, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.1044, blue: 0.0146, alpha: 1))
    static let greenBorder = dynamic(
      light: UIColor(displayP3Red: 0.3963, green: 0.8819, blue: 0.4656, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.2454, blue: 0.0626, alpha: 1))
    static let greenContrast = dynamic(
      light: UIColor(displayP3Red: 0.0717, green: 0.1581, blue: 0.0797, alpha: 1),
      dark: UIColor(displayP3Red: 0.0717, green: 0.1581, blue: 0.0797, alpha: 1))
    static let jade = dynamic(
      light: UIColor(displayP3Red: 0.1397, green: 0.7708, blue: 0.5693, alpha: 1),
      dark: UIColor(displayP3Red: 0.1397, green: 0.7708, blue: 0.5693, alpha: 1))
    static let jadeTint = dynamic(
      light: UIColor(displayP3Red: 0.7701, green: 0.9844, blue: 0.8848, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.1016, blue: 0.0618, alpha: 1))
    static let jadeBorder = dynamic(
      light: UIColor(displayP3Red: 0.3304, green: 0.8753, blue: 0.6743, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.2401, blue: 0.1651, alpha: 1))
    static let jadeContrast = dynamic(
      light: UIColor(displayP3Red: 0.0398, green: 0.1602, blue: 0.1149, alpha: 1),
      dark: UIColor(displayP3Red: 0.0398, green: 0.1602, blue: 0.1149, alpha: 1))
    static let teal = dynamic(
      light: UIColor(displayP3Red: 0.1392, green: 0.7544, blue: 0.6966, alpha: 1),
      dark: UIColor(displayP3Red: 0.1392, green: 0.7544, blue: 0.6966, alpha: 1))
    static let tealTint = dynamic(
      light: UIColor(displayP3Red: 0.7711, green: 0.9769, blue: 0.9483, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.0992, blue: 0.0878, alpha: 1))
    static let tealBorder = dynamic(
      light: UIColor(displayP3Red: 0.3456, green: 0.8618, blue: 0.8031, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.2357, blue: 0.2142, alpha: 1))
    static let tealContrast = dynamic(
      light: UIColor(displayP3Red: 0.0172, green: 0.1596, blue: 0.1447, alpha: 1),
      dark: UIColor(displayP3Red: 0.0172, green: 0.1596, blue: 0.1447, alpha: 1))
    static let cyan = dynamic(
      light: UIColor(displayP3Red: 0.1477, green: 0.7703, blue: 0.889, alpha: 1),
      dark: UIColor(displayP3Red: 0.1477, green: 0.7703, blue: 0.889, alpha: 1))
    static let cyanTint = dynamic(
      light: UIColor(displayP3Red: 0.8064, green: 0.9629, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.0955, blue: 0.1183, alpha: 1))
    static let cyanBorder = dynamic(
      light: UIColor(displayP3Red: 0.3362, green: 0.8448, blue: 0.9546, alpha: 1),
      dark: UIColor(displayP3Red: 0, green: 0.2287, blue: 0.2718, alpha: 1))
    static let cyanContrast = dynamic(
      light: UIColor(displayP3Red: 0.0137, green: 0.1536, blue: 0.1827, alpha: 1),
      dark: UIColor(displayP3Red: 0.0137, green: 0.1536, blue: 0.1827, alpha: 1))
    static let blue = dynamic(
      light: UIColor(displayP3Red: 0.2096, green: 0.5603, blue: 0.9784, alpha: 1),
      dark: UIColor(displayP3Red: 0.2096, green: 0.5603, blue: 0.9784, alpha: 1))
    static let blueTint = dynamic(
      light: UIColor(displayP3Red: 0.8909, green: 0.9389, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0137, green: 0.0826, blue: 0.1749, alpha: 1))
    static let blueBorder = dynamic(
      light: UIColor(displayP3Red: 0.625, green: 0.7896, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0261, green: 0.2022, blue: 0.3997, alpha: 1))
    static let blueContrast = dynamic(
      light: UIColor(displayP3Red: 0.0702, green: 0.1352, blue: 0.2167, alpha: 1),
      dark: UIColor(displayP3Red: 0.0702, green: 0.1352, blue: 0.2167, alpha: 1))
    static let indigo = dynamic(
      light: UIColor(displayP3Red: 0.3681, green: 0.3988, blue: 0.9237, alpha: 1),
      dark: UIColor(displayP3Red: 0.3681, green: 0.3988, blue: 0.9237, alpha: 1))
    static let indigoTint = dynamic(
      light: UIColor(displayP3Red: 0.9165, green: 0.9308, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0618, green: 0.074, blue: 0.1697, alpha: 1))
    static let indigoBorder = dynamic(
      light: UIColor(displayP3Red: 0.721, green: 0.7632, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.1621, green: 0.1835, blue: 0.3899, alpha: 1))
    static let indigoContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let violet = dynamic(
      light: UIColor(displayP3Red: 0.501, green: 0.3385, blue: 0.9383, alpha: 1),
      dark: UIColor(displayP3Red: 0.501, green: 0.3385, blue: 0.9383, alpha: 1))
    static let violetTint = dynamic(
      light: UIColor(displayP3Red: 0.9338, green: 0.9251, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.0892, green: 0.064, blue: 0.1771, alpha: 1))
    static let violetBorder = dynamic(
      light: UIColor(displayP3Red: 0.7814, green: 0.7433, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.2168, green: 0.1597, blue: 0.4009, alpha: 1))
    static let violetContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let purple = dynamic(
      light: UIColor(displayP3Red: 0.64, green: 0.2359, blue: 0.9267, alpha: 1),
      dark: UIColor(displayP3Red: 0.64, green: 0.2359, blue: 0.9267, alpha: 1))
    static let purpleTint = dynamic(
      light: UIColor(displayP3Red: 0.9569, green: 0.9172, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.1151, green: 0.0511, blue: 0.1733, alpha: 1))
    static let purpleBorder = dynamic(
      light: UIColor(displayP3Red: 0.8576, green: 0.7138, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.2756, green: 0.1281, blue: 0.3896, alpha: 1))
    static let purpleContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let magenta = dynamic(
      light: UIColor(displayP3Red: 0.7804, green: 0.0001, blue: 0.834, alpha: 1),
      dark: UIColor(displayP3Red: 0.7804, green: 0.0001, blue: 0.834, alpha: 1))
    static let magentaTint = dynamic(
      light: UIColor(displayP3Red: 0.9955, green: 0.9032, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.142, green: 0.0356, blue: 0.151, alpha: 1))
    static let magentaBorder = dynamic(
      light: UIColor(displayP3Red: 0.9779, green: 0.6554, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 0.3302, green: 0.0959, blue: 0.3487, alpha: 1))
    static let magentaContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))
    static let pink = dynamic(
      light: UIColor(displayP3Red: 0.852, green: 0, blue: 0.5864, alpha: 1),
      dark: UIColor(displayP3Red: 0.852, green: 0, blue: 0.5864, alpha: 1))
    static let pinkTint = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.9077, blue: 0.9509, alpha: 1),
      dark: UIColor(displayP3Red: 0.1595, green: 0.0302, blue: 0.1069, alpha: 1))
    static let pinkBorder = dynamic(
      light: UIColor(displayP3Red: 1, green: 0.6713, blue: 0.8394, alpha: 1),
      dark: UIColor(displayP3Red: 0.3688, green: 0.0796, blue: 0.2531, alpha: 1))
    static let pinkContrast = dynamic(
      light: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1),
      dark: UIColor(displayP3Red: 1, green: 1, blue: 1, alpha: 1))

    private static func dynamic(light: UIColor, dark: UIColor) -> UIColor {
      UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    }
  }

  static let backgroundPrimary = Color(uiColor: UI.backgroundPrimary)
  static let backgroundSecondary = Color(uiColor: UI.backgroundSecondary)
  static let backgroundTertiary = Color(uiColor: UI.backgroundTertiary)
  static let backgroundElevated = Color(uiColor: UI.backgroundElevated)
  static let backgroundInverse = Color(uiColor: UI.backgroundInverse)
  static let surfacePrimary = Color(uiColor: UI.surfacePrimary)
  static let surfaceSecondary = Color(uiColor: UI.surfaceSecondary)
  static let surfaceTertiary = Color(uiColor: UI.surfaceTertiary)
  static let borderSubtle = Color(uiColor: UI.borderSubtle)
  static let borderStrong = Color(uiColor: UI.borderStrong)
  static let foregroundPrimary = Color(uiColor: UI.foregroundPrimary)
  static let foregroundSecondary = Color(uiColor: UI.foregroundSecondary)
  static let foregroundTertiary = Color(uiColor: UI.foregroundTertiary)
  static let foregroundInverse = Color(uiColor: UI.foregroundInverse)
  static let accent = Color(uiColor: UI.accent)
  static let accentHover = Color(uiColor: UI.accentHover)
  static let accentForeground = Color(uiColor: UI.accentForeground)
  static let accentTint = Color(uiColor: UI.accentTint)
  static let accentBorder = Color(uiColor: UI.accentBorder)
  static let accentContrast = Color(uiColor: UI.accentContrast)
  static let danger = Color(uiColor: UI.danger)
  static let dangerHover = Color(uiColor: UI.dangerHover)
  static let dangerForeground = Color(uiColor: UI.dangerForeground)
  static let dangerTint = Color(uiColor: UI.dangerTint)
  static let dangerBorder = Color(uiColor: UI.dangerBorder)
  static let dangerContrast = Color(uiColor: UI.dangerContrast)
  static let red = Color(uiColor: UI.red)
  static let redTint = Color(uiColor: UI.redTint)
  static let redBorder = Color(uiColor: UI.redBorder)
  static let redContrast = Color(uiColor: UI.redContrast)
  static let orange = Color(uiColor: UI.orange)
  static let orangeTint = Color(uiColor: UI.orangeTint)
  static let orangeBorder = Color(uiColor: UI.orangeBorder)
  static let orangeContrast = Color(uiColor: UI.orangeContrast)
  static let gold = Color(uiColor: UI.gold)
  static let goldTint = Color(uiColor: UI.goldTint)
  static let goldBorder = Color(uiColor: UI.goldBorder)
  static let goldContrast = Color(uiColor: UI.goldContrast)
  static let yellow = Color(uiColor: UI.yellow)
  static let yellowTint = Color(uiColor: UI.yellowTint)
  static let yellowBorder = Color(uiColor: UI.yellowBorder)
  static let yellowContrast = Color(uiColor: UI.yellowContrast)
  static let lime = Color(uiColor: UI.lime)
  static let limeTint = Color(uiColor: UI.limeTint)
  static let limeBorder = Color(uiColor: UI.limeBorder)
  static let limeContrast = Color(uiColor: UI.limeContrast)
  static let green = Color(uiColor: UI.green)
  static let greenTint = Color(uiColor: UI.greenTint)
  static let greenBorder = Color(uiColor: UI.greenBorder)
  static let greenContrast = Color(uiColor: UI.greenContrast)
  static let jade = Color(uiColor: UI.jade)
  static let jadeTint = Color(uiColor: UI.jadeTint)
  static let jadeBorder = Color(uiColor: UI.jadeBorder)
  static let jadeContrast = Color(uiColor: UI.jadeContrast)
  static let teal = Color(uiColor: UI.teal)
  static let tealTint = Color(uiColor: UI.tealTint)
  static let tealBorder = Color(uiColor: UI.tealBorder)
  static let tealContrast = Color(uiColor: UI.tealContrast)
  static let cyan = Color(uiColor: UI.cyan)
  static let cyanTint = Color(uiColor: UI.cyanTint)
  static let cyanBorder = Color(uiColor: UI.cyanBorder)
  static let cyanContrast = Color(uiColor: UI.cyanContrast)
  static let blue = Color(uiColor: UI.blue)
  static let blueTint = Color(uiColor: UI.blueTint)
  static let blueBorder = Color(uiColor: UI.blueBorder)
  static let blueContrast = Color(uiColor: UI.blueContrast)
  static let indigo = Color(uiColor: UI.indigo)
  static let indigoTint = Color(uiColor: UI.indigoTint)
  static let indigoBorder = Color(uiColor: UI.indigoBorder)
  static let indigoContrast = Color(uiColor: UI.indigoContrast)
  static let violet = Color(uiColor: UI.violet)
  static let violetTint = Color(uiColor: UI.violetTint)
  static let violetBorder = Color(uiColor: UI.violetBorder)
  static let violetContrast = Color(uiColor: UI.violetContrast)
  static let purple = Color(uiColor: UI.purple)
  static let purpleTint = Color(uiColor: UI.purpleTint)
  static let purpleBorder = Color(uiColor: UI.purpleBorder)
  static let purpleContrast = Color(uiColor: UI.purpleContrast)
  static let magenta = Color(uiColor: UI.magenta)
  static let magentaTint = Color(uiColor: UI.magentaTint)
  static let magentaBorder = Color(uiColor: UI.magentaBorder)
  static let magentaContrast = Color(uiColor: UI.magentaContrast)
  static let pink = Color(uiColor: UI.pink)
  static let pinkTint = Color(uiColor: UI.pinkTint)
  static let pinkBorder = Color(uiColor: UI.pinkBorder)
  static let pinkContrast = Color(uiColor: UI.pinkContrast)

  enum Radius {
    static let xs: CGFloat = 4
    static let sm: CGFloat = 6
    static let md: CGFloat = 8
    static let lg: CGFloat = 10
    static let xl: CGFloat = 12
    static let xxl: CGFloat = 16
  }

  enum Space {
    static let xxs: CGFloat = 2
    static let xs: CGFloat = 4
    static let sm: CGFloat = 6
    static let md: CGFloat = 8
    static let lg: CGFloat = 12
    static let xl: CGFloat = 16
    static let xxl: CGFloat = 24
  }

  /// CSS weights, 100 to 900, for the variable UI font's weight axis.
  enum Weight {
    static let regular: CGFloat = 400
    static let medium: CGFloat = 450
    static let strong: CGFloat = 500
    static let semibold: CGFloat = 550
    static let bold: CGFloat = 600
  }
}
