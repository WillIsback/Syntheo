import Cocoa

enum Layout {
  static let notificationWidth: CGFloat = 360
  static let notificationHeight: CGFloat = 64
  static let compactFooterHeight: CGFloat = 28
  static let compactIconContainerSize: CGFloat = 36
  static let compactIconSize: CGFloat = 28
  static let expandedNotificationHeight: CGFloat = 380
  static let rightMargin: CGFloat = 24
  static let topMargin: CGFloat = 15
  static let slideInOffset: CGFloat = 10
  static let buttonOverhang: CGFloat = 8
  static let cornerRadius: CGFloat = 14
  static let liquidGlassCornerRadius: CGFloat = 22
  static let contentPaddingHorizontal: CGFloat = 12
  static let contentPaddingVertical: CGFloat = 9
  static let expandedPaddingHorizontal: CGFloat = 16
  static let expandedPaddingVertical: CGFloat = 14
}

enum Timing {
  static let slideIn: TimeInterval = 0.3
  static let expansion: TimeInterval = 0.25
  static let fadeIn: TimeInterval = 0.15
  static let dismiss: TimeInterval = 0.2
  static let buttonPress: TimeInterval = 0.08
  static let hoverFade: TimeInterval = 0.15
}

enum Fonts {
  static let titleSize: CGFloat = 14
  static let titleWeight: NSFont.Weight = .semibold
  static let bodySize: CGFloat = 11
  static let bodyWeight: NSFont.Weight = .regular
  static let buttonSize: CGFloat = 12
  static let buttonWeight: NSFont.Weight = .medium
  static let expandedTitleSize: CGFloat = 15
  static let actionButtonSize: CGFloat = 13
}

enum Colors {
  static let buttonNormalBg = NSColor(calibratedWhite: 1.0, alpha: 0.42).cgColor
  static let buttonPressedBg = NSColor(calibratedWhite: 1.0, alpha: 0.62).cgColor
  static let notificationBg = NSColor(calibratedWhite: 0.92, alpha: 0.85).cgColor
  static let actionButtonBg = NSColor(calibratedWhite: 0.35, alpha: 0.95).cgColor
  static let actionButtonPressedBg = NSColor(calibratedWhite: 0.25, alpha: 0.95).cgColor
  // `--primary` de l'application (#316745), pour « Oui » quand « Non » est à
  // côté (issue 809).
  static let actionButtonPrimaryBg = NSColor(
    calibratedRed: 0.192, green: 0.404, blue: 0.271, alpha: 0.95
  ).cgColor
  static let actionButtonPrimaryPressedBg = NSColor(
    calibratedRed: 0.157, green: 0.337, blue: 0.224, alpha: 0.95
  ).cgColor
  static let actionButtonDestructiveBg = NSColor(
    calibratedRed: 0.78, green: 0.16, blue: 0.14, alpha: 0.95
  ).cgColor
  static let actionButtonDestructivePressedBg = NSColor(
    calibratedRed: 0.64, green: 0.10, blue: 0.09, alpha: 0.95
  ).cgColor
  static let compactActionButtonElapsedBg = NSColor(calibratedWhite: 0.92, alpha: 0.98).cgColor
  static let compactActionButtonRemainingBg = NSColor(calibratedWhite: 0.78, alpha: 0.98)
    .cgColor
  static let closeButtonNormalBg = NSColor(calibratedWhite: 1.0, alpha: 0.24).cgColor
  static let closeButtonHoverBg = NSColor(calibratedWhite: 1.0, alpha: 0.38).cgColor
  static let closeButtonPressedBg = NSColor(calibratedWhite: 1.0, alpha: 0.5).cgColor
  static let closeButtonBorder = NSColor.white.withAlphaComponent(0.62).cgColor
}

enum CloseButtonConfig {
  static let size: CGFloat = 22
  static let symbolPointSize: CGFloat = 9.5
  static let positionAdjustment = CGSize(width: -10, height: 10)
}
