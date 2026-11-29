import Cocoa
import XCTest

@testable import swift_lib

@_cdecl("rust_on_collapsed_confirm")
func rustOnCollapsedConfirm(_: UnsafePointer<CChar>, _: Int32) {}

@_cdecl("rust_on_expanded_accept")
func rustOnExpandedAccept(_: UnsafePointer<CChar>, _: Int32) {}

@_cdecl("rust_on_dismiss")
func rustOnDismiss(_: UnsafePointer<CChar>, _: Int32) {}

@_cdecl("rust_on_collapsed_timeout")
func rustOnCollapsedTimeout(_: UnsafePointer<CChar>, _: Int32) {}

@_cdecl("rust_on_option_selected")
func rustOnOptionSelected(_: UnsafePointer<CChar>, _: Int32) {}

@_cdecl("rust_on_footer_action")
func rustOnFooterAction(_: UnsafePointer<CChar>, _: Int32) {}

final class NotificationManagerTests: XCTestCase {
  private let manager = NotificationManager.shared

  override func setUp() {
    super.setUp()
    resetManager()
  }

  override func tearDown() {
    resetManager()
    super.tearDown()
  }

  func testCapacityEvictionShrinksBookkeepingSynchronously() {
    let notifications = (0..<manager.maxNotifications).map { makeNotification(index: $0) }
    for notification in notifications {
      manager.activeNotifications[notification.key] = notification
      manager.hoverStates[notification.key] = false
    }

    manager.manageNotificationLimit()

    XCTAssertEqual(manager.activeNotifications.count, manager.maxNotifications - 1)
    XCTAssertNil(manager.activeNotifications[notifications[0].key])
  }

  func testRemovalIsIdempotentAndDoesNotRemoveReplacementWithSameKey() {
    let original = makeNotification(index: 0, key: "meeting")
    let replacement = makeNotification(index: 1, key: "meeting")
    manager.activeNotifications[original.key] = replacement
    manager.hoverStates[original.key] = true

    XCTAssertFalse(manager.removeNotification(original))
    XCTAssertTrue(manager.activeNotifications[original.key] === replacement)
    XCTAssertTrue(manager.removeNotification(replacement))
    XCTAssertFalse(manager.removeNotification(replacement))
    XCTAssertNil(manager.activeNotifications[original.key])
    XCTAssertNil(manager.hoverStates[original.key])
  }

  func testReplacingAKeyDismissesTheExistingNotificationBeforeInsertion() {
    let original = makeNotification(index: 0, key: "meeting")
    manager.activeNotifications[original.key] = original
    manager.hoverStates[original.key] = true

    manager.dismissExistingNotification(forKey: original.key)

    XCTAssertNil(manager.activeNotifications[original.key])
    XCTAssertNil(manager.hoverStates[original.key])
  }

  func testActionButtonKeepsTitleWidth() {
    let button = CompactActionButton()
    button.title = "Open Syntheo"
    button.font = NSFont.systemFont(ofSize: Fonts.buttonSize, weight: Fonts.buttonWeight)

    let textWidth = ("Open Syntheo" as NSString).size(
      withAttributes: [.font: button.font!]
    ).width

    XCTAssertGreaterThanOrEqual(button.intrinsicContentSize.width, ceil(textWidth + 24))
    XCTAssertEqual(button.intrinsicContentSize.height, 28)
  }

  func testStartedNotificationsLingerFiveMinutesAfterStart() {
    let start = Date(timeIntervalSince1970: 1_700_000_000)

    XCTAssertEqual(
      NotificationSchedule.dismissDelay(
        afterStart: start, now: start.addingTimeInterval(2 * 60)),
      3 * 60,
      accuracy: 0.001)
    XCTAssertEqual(
      NotificationSchedule.dismissDelay(
        afterStart: start, now: start.addingTimeInterval(5 * 60)),
      0,
      accuracy: 0.001)
    XCTAssertLessThan(
      NotificationSchedule.dismissDelay(
        afterStart: start, now: start.addingTimeInterval(6 * 60)),
      0)
  }

  // Issue 809 : « Non » à côté de « Oui », facultatif dans le JSON envoyé par
  // Rust, jamais à côté d'une liste d'options.
  func testSecondaryActionLabelIsOptionalAndHiddenNextToOptions() throws {
    func decode(_ extra: String) throws -> NotificationPayload {
      let json = """
        {"key":"k","title":"Êtes-vous en réunion ?","message":"","timeoutSeconds":15,\
        "actionLabel":"Oui"\(extra)}
        """
      return try JSONDecoder().decode(NotificationPayload.self, from: Data(json.utf8))
    }
    XCTAssertNil(try decode("").visibleSecondaryActionLabel)
    XCTAssertEqual(
      try decode(#","secondaryActionLabel":"Non""#).visibleSecondaryActionLabel, "Non")
    XCTAssertNil(try decode(#","secondaryActionLabel":"  ""#).visibleSecondaryActionLabel)
    XCTAssertNil(
      try decode(#","secondaryActionLabel":"Non","options":["Note A"]"#)
        .visibleSecondaryActionLabel)
  }

  // Issue 809 : « Oui » vert à côté de « Non » garde une jauge verte pendant
  // le délai, pour que son texte blanc reste lisible.
  func testPrimaryCountdownStyleKeepsTheGaugeGreen() {
    let button = CompactActionButton()
    XCTAssertEqual(button.progressLayer.backgroundColor, Colors.compactActionButtonRemainingBg)
    button.configurePrimaryCountdownStyle()
    XCTAssertEqual(button.progressLayer.backgroundColor, Colors.actionButtonPrimaryBg)
  }

  private func makeNotification(index: Int, key: String? = nil) -> NotificationInstance {
    let payload = NotificationPayload(
      key: key ?? "notification-\(index)",
      title: "Title",
      message: "Message",
      timeoutSeconds: 0,
      source: nil,
      startTime: nil,
      actionLabel: nil,
      actionVariant: nil,
      options: nil,
      footer: nil,
      icon: nil
    )
    return NotificationInstance(
      payload: payload,
      panel: NSPanel(),
      clickableView: ClickableView(frame: .zero),
      creationIndex: index
    )
  }

  private func resetManager() {
    for notification in manager.activeNotifications.values {
      notification.panel.close()
    }
    manager.activeNotifications.removeAll()
    manager.hoverStates.removeAll()
    manager.stopMouseMonitorsIfNeeded()
    manager.stopNativeNotificationMonitorIfNeeded()
  }
}
