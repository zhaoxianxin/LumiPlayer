internal import Expo
import UIKit

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
#if DEBUG
  private var probe: URLSessionDataTask?

  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let host = ReactNativeDelegate.metroHost,
          let url = URL(string: "http://\(host)/status"),
          let windowScene = scene as? UIWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate,
          let delegate = app.reactNativeDelegate as? ReactNativeDelegate else {
      super.scene(scene, willConnectTo: session, options: connectionOptions)
      return
    }

    // Only Xcode runs come here. Keep the launch artwork visible while checking
    // the LAN, then let Expo create its normal window with the chosen bundle.
    let splash = UIWindow(windowScene: windowScene)
    splash.rootViewController = UIStoryboard(name: "SplashScreen", bundle: nil)
      .instantiateInitialViewController()
    window = splash
    splash.makeKeyAndVisible()

    // Resolve once on the main queue. A late response must never start a
    // second React root or replace the library after an offline launch.
    let finish: (Bool) -> Void = { [weak self] online in
      guard let self, self.window === splash, let probe = self.probe else { return }
      self.probe = nil
      probe.cancel()
      if online { delegate.connectMetro(host) }
      self.startReact(scene, session, connectionOptions)
      splash.isHidden = true
    }
    let timeout = 0.8
    let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    probe = URLSession.shared.dataTask(with: request) { data, response, _ in
      let online = (response as? HTTPURLResponse)?.statusCode == 200 &&
        data == Data("packager-status:running".utf8)
      DispatchQueue.main.async { finish(online) }
    }
    probe?.resume()
    // A network permission prompt or DNS lookup can outlast URLRequest's timer.
    DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { finish(false) }
  }

  private func startReact(_ scene: UIScene, _ session: UISceneSession, _ options: UIScene.ConnectionOptions) {
    super.scene(scene, willConnectTo: session, options: options)
  }

  override func sceneDidDisconnect(_ scene: UIScene) {
    probe?.cancel()
    probe = nil
    super.sceneDidDisconnect(scene)
  }
#endif
}
