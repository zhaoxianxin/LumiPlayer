internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
#if DEBUG
    // Expo can ask for the bundle and packager host several times on launch.
    // Only enable packager access after the single asynchronous check succeeds.
    RCTBundleURLProviderAllowPackagerServerAccess(false)
#endif
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    // The window is created and React Native is started by `SceneDelegate` under the
    // scene-based life cycle (required by the iOS 27 SDK).
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
#if DEBUG
  // A build-time marker says what was running on the Mac, not whether this
  // launch came from Xcode. A home-screen launch must never contact that Mac.
  static let metroHost: String? = {
    let env = ProcessInfo.processInfo.environment
    func resource(_ name: String) -> String? {
      guard let url = Bundle.main.url(forResource: name, withExtension: "txt") else { return nil }
      return try? String(contentsOf: url, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    if let override = env["LUMI_USE_METRO"] {
      guard override == "1" else { return nil }
    } else {
      guard env["LUMI_XCODE_RUN"] == "1", resource("LumiDebugSource") == "metro" else { return nil }
    }
    let host = resource("ip") ?? "localhost"
    guard !host.isEmpty else { return nil }
    if host.contains(":") { return host }
    let port = Bundle.main.object(forInfoDictionaryKey: "RCTMetroPort") as? String
    return "\(host):\(port.flatMap(Int.init) ?? 8081)"
  }()

  private var metroURL: URL?

  func connectMetro(_ host: String) {
    let settings = RCTBundleURLProvider.sharedSettings()
    metroURL = RCTBundleURLProvider.jsBundleURL(
      forBundleRoot: ".expo/.virtual-metro-entry", packagerHost: host,
      enableDev: settings.enableDev, enableMinification: settings.enableMinification,
      inlineSourceMap: settings.inlineSourceMap
    )
    RCTBundleURLProviderAllowPackagerServerAccess(metroURL != nil)
  }
#endif

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
    let embedded = Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#if DEBUG
    return metroURL ?? embedded
#else
    return embedded
#endif
  }
}
