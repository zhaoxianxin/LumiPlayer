import XCTest

final class PlaybackExitUITest: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "app.lumi.video")
  func item(_ part: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", part))
      .firstMatch
  }
  func need(_ label: String, timeout: Double = 5) -> XCUIElement {
    let found = item(label)
    if !found.exists && !found.waitForExistence(timeout: timeout) {
      XCTFail("Missing " + label)
    }
    return found
  }
  func tab(_ index: Int) {
    app.coordinate(withNormalizedOffset: CGVector(dx: (CGFloat(index) + 0.5) / 4, dy: 0.927)).tap()
  }
  func unlockTestDevice() {
    let grid = app.descendants(matching: .any).matching(identifier: "gesture-grid").firstMatch
    XCTAssertTrue(grid.waitForExistence(timeout: 12))
    let enroll = item("设置手势锁").exists
    if enroll {
      drawTestPattern(in: app)
      _ = need("再次绘制手势")
    } else {
      _ = need("绘制手势解锁")
    }
    drawTestPattern(in: app)
  }
  func upload(_ name: String) throws {
    tab(2)
    app.buttons["开启接收"].tap()
    let address = need("http://").label
    guard let url = URL(string: address + "upload") else { return XCTFail("No upload URL") }
    var request = URLRequest(url: url, timeoutInterval: 6)
    request.httpMethod = "PUT"
    request.setValue(name + ".mp4", forHTTPHeaderField: "X-File-Name")
    let data = try Data(
      contentsOf: XCTUnwrap(Bundle(for: Self.self).url(forResource: "mid", withExtension: "mp4")))
    let sent = expectation(description: "upload")
    let configuration = URLSessionConfiguration.ephemeral
    configuration.connectionProxyDictionary = [:]
    let session = URLSession(configuration: configuration)
    defer { session.invalidateAndCancel() }
    session.uploadTask(with: request, from: data) { _, response, error in
      XCTAssertNil(error)
      XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 201)
      sent.fulfill()
    }.resume()
    wait(for: [sent], timeout: 9)
    _ = need("本次已接收")
    app.buttons["关闭接收"].tap()
    tab(0)
    _ = need(name)
  }
  func testBackgroundResume() throws {
    continueAfterFailure = false
    let name = "Resume" + String(UUID().uuidString.prefix(5))
    app.launchEnvironment = ["LUMI_USE_METRO": "0", "LUMI_TRACE_VLC": "1"]
    app.launch()
    unlockTestDevice()
    _ = need("无线传输", timeout: 12)
    try upload(name)
    need(name).tap()
    _ = need("暂停")
    sleep(2)
    let elapsed = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "00:[0-9][0-9]")).firstMatch
    for round in 1...2 {
      XCUIDevice.shared.press(.home)
      sleep(3)
      app.activate()
      unlockTestDevice()
      let play = app.descendants(matching: .any).matching(NSPredicate(format: "label == '播放'")).firstMatch
      XCTAssertTrue(play.waitForExistence(timeout: 6))
      let frozen = elapsed.label
      sleep(2)
      XCTAssertEqual(elapsed.label, frozen)
      play.tap()
      _ = need("暂停")
      sleep(2)
      XCTAssertGreaterThan(elapsed.label, frozen)
      let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
      image.name = "Resumed-\(round)"
      image.lifetime = .keepAlways
      add(image)
    }
    if !item("返回").exists { app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.18)).tap() }
    need("返回").tap()
    _ = need("无线传输")
  }
  func testBackWhilePlaying() throws {
    continueAfterFailure = false
    let name = "Mid" + String(UUID().uuidString.prefix(5))
    app.launchEnvironment = ["LUMI_USE_METRO": "0", "LUMI_TRACE_VLC": "1"]
    app.launch()
    unlockTestDevice()
    _ = need("无线传输", timeout: 12)
    try upload(name)
    for i in 1...16 {
      need(name).tap()
      _ = need("暂停")
      let barY = need("00:20").frame.midY / app.frame.height
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: barY)).tap()
      let elapsed = app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "00:1[1-6]"))
        .firstMatch
      XCTAssertTrue(elapsed.waitForExistence(timeout: 3))
      print("MIDPOINT \(i): " + elapsed.label)
      XCTAssertTrue(item("暂停").exists)
      need("返回").tap()
      _ = need("无线传输")
      tab(2)
      XCTAssertTrue(app.buttons["开启接收"].waitForExistence(timeout: 3))
      if i.isMultiple(of: 4) {
        app.buttons["开启接收"].tap()
        _ = need("http://")
        app.buttons["关闭接收"].tap()
      }
      tab(0)
      _ = need(name)
      print("EXIT OK \(i)")
    }
  }
}
