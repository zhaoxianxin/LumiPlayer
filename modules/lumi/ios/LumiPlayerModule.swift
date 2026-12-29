import ExpoModulesCore
import AVFoundation
import MobileVLCKit
import ObjectiveC

public class LumiPlayerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LumiPlayer")
    View(LumiView.self) {
      Events("onVideo")
      Prop("config") { (view:LumiView,value:String) in view.configure(value) }
    }
  }
}

private struct Configuration: Decodable {
  let url:String
  let paused, hardware:Bool
  let seekId, target, volume:Int
  let rate:Float
  let fit:String
  let audio:Int?
}

// MobileVLCKit 3.7.5 stops asynchronously. Its last libvlc reference can
// still join the decoder threads, including one waiting for the main queue.
// VLCAudio retains that reference independently of the Objective-C player.
private final class VLCPlaybackLifetime {
  private static var lifetimeKey: UInt8 = 0
  private static let teardown = DispatchQueue(label: "app.lumi.vlc.teardown", qos: .utility)
  private static let sessions = DispatchQueue(label: "app.lumi.audio-session", qos: .userInitiated)
  private static var users = 0 // Only accessed on sessions.

  // Keep a separate slot so the worker can clear it even if the submitting
  // thread still owns the box when the work starts.
  private final class Output {
    var audio: VLCAudio?
    init(_ player: VLCMediaPlayer) { audio = player.audio }
  }
  private let output: Output

#if DEBUG
  // Observe the actual VLCAudio destructor, not just the queue that requested stop.
  private final class ReleaseProbe {
    init() { NSLog("[LumiVLC] opened") }
    deinit {
      NSLog("[LumiVLC] audio released on %@", Thread.isMainThread ? "main" : "worker")
    }
  }
#endif

  private init(_ player: VLCMediaPlayer) {
    output = Output(player)
  }

  static func attach(to player: VLCMediaPlayer, ready: @escaping () -> Void) {
    // VLC events may retain the player beyond LumiView.deinit. Attach to the
    // player itself so the lease outlives its audio ivar and all such events.
    let lifetime = VLCPlaybackLifetime(player)
    objc_setAssociatedObject(player, &lifetimeKey, lifetime, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
#if DEBUG
    if ProcessInfo.processInfo.environment["LUMI_TRACE_VLC"] == "1", let audio = lifetime.output.audio {
      objc_setAssociatedObject(audio, &lifetimeKey, ReleaseProbe(), .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }
#endif
    sessions.async {
      if users == 0 {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .moviePlayback)
        try? session.setActive(true)
      }
      users += 1
      DispatchQueue.main.async(execute: ready)
    }
  }

  deinit {
    Self.teardown.async { [output] in
      output.audio = nil
      // A new video can start while the previous decoder is shutting down.
      Self.sessions.async {
        Self.users -= 1
        if Self.users == 0 {
          try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
      }
    }
  }
}

final class LumiView:ExpoView,VLCMediaPlayerDelegate {
  let onVideo = EventDispatcher()
  private let surface=UIView()
  private let player=VLCMediaPlayer()
  private var config:Configuration?
  private var sessionReady = false
  private var suspended = false
  private var ready=false
  private var tracks=""
  private var nativeSize = CGSize.zero
  required init(appContext:AppContext? = nil){
    super.init(appContext:appContext)
    clipsToBounds=true
    addSubview(surface)
    player.delegate=self
    player.drawable=surface
    NotificationCenter.default.addObserver(self, selector: #selector(enterBackground),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(enterBackground),
      name: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil)
    VLCPlaybackLifetime.attach(to: player) { [weak self] in
      guard let self else { return }
      self.sessionReady = true
      if self.config != nil && !self.suspended { self.player.play() }
    }
  }
  @objc private func enterBackground() {
    guard !suspended else { return }
    suspended = true
    if player.isPlaying { player.pause() }
    onVideo(["kind":"background"])
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    resize()
  }

  // A paused VLC OpenGL drawable does not redraw on every window resize.
  // Give it stable bounds and move the entire surface when the viewport changes.
  private func resize() {
    guard bounds.width > 0, bounds.height > 0 else { return }
    let pixels = nativeSize.width > 0 ? nativeSize : CGSize(width: 1920, height: 1080)
    let scale = max(1, traitCollection.displayScale)
    let factor = min(1, 2560 / max(pixels.width, pixels.height)) / scale
    let canvas = CGSize(width: pixels.width * factor, height: pixels.height * factor)
    let x = bounds.width / canvas.width, y = bounds.height / canvas.height
    let uniform = config?.fit == "crop" ? max(x, y) : min(x, y)
    let stretch = config?.fit == "fill"
    UIView.performWithoutAnimation {
      if surface.bounds.size != canvas {
        surface.bounds = CGRect(origin: .zero, size: canvas)
      }
      surface.center = CGPoint(x: bounds.midX, y: bounds.midY)
      surface.transform = CGAffineTransform(scaleX: stretch ? x : uniform, y: stretch ? y : uniform)
    }
  }

  private func updateVideoSize() {
    let size = player.videoSize
    if size.width > 0, size.height > 0, size != nativeSize {
      nativeSize = size
      resize()
    }
  }
  func configure(_ value:String){
    guard !suspended else { return }
    guard let next=try? JSONDecoder().decode(Configuration.self,from:Data(value.utf8)),let url=URL(string:next.url) else {onVideo(["kind":"error"]);return}
    let before=config;config=next
    if before?.url != next.url {
      ready=false
      nativeSize = .zero
      resize()
      let media=VLCMedia(url:url)
      media.addOption(":network-caching=650")
      media.addOption(":no-spu")
      media.addOption(":no-sub-autodetect-file")
      if !next.hardware {media.addOption(":avcodec-hw=none")}
      player.media=media
      if sessionReady { player.play() }
    } else if ready {apply(before)}
  }
  private func apply(_ old:Configuration?){
    guard let c=config else {return}
    if old?.seekId != c.seekId && (c.target>0 || old != nil) {player.time=VLCTime(int:Int32(clamping:c.target))}
    if old?.rate != c.rate {player.rate=c.rate}
    if old?.volume != c.volume {player.audio?.volume=Int32(c.volume)}
    if old?.fit != c.fit {resize()}
    if let audio=c.audio,old?.audio != audio {player.currentAudioTrackIndex=Int32(audio)}
    if c.paused && player.isPlaying {player.pause()}
    else if !c.paused && old?.paused==true {player.play()}
  }
  func mediaPlayerStateChanged(_ aNotification:Notification){
    if suspended {
      if player.state == .playing && player.isPlaying { player.pause() }
      return
    }
    switch player.state {
    case .playing:
      updateVideoSize()
      if !ready {
        ready=true
        apply(nil)
      }
      emit("playing")
    case .paused: emit("paused")
    case .ended: emit("ended")
    case .error: emit("error")
    default: break
    }
  }
  func mediaPlayerTimeChanged(_ aNotification:Notification) {if ready && !suspended {updateVideoSize();emit("time")}}
  private func emit(_ kind:String){
    var payload:[String:Any]=["kind":kind,"time":max(0,Int(player.time.intValue)),"duration":max(0,Int(player.media?.length.intValue ?? 0))]
    let key="\(player.numberOfAudioTracks)-\(player.currentAudioTrackIndex)"
    if key != tracks || kind=="playing" {
      tracks=key
      func list(_ ids:[Any]?,_ names:[Any]?) -> [[String:Any]] {
        zip(ids ?? [],names ?? []).map { ["id":($0.0 as? NSNumber)?.intValue ?? -1,"name":String(describing:$0.1)] }
      }
      payload["audio"]=list(player.audioTrackIndexes,player.audioTrackNames)
      payload["audioId"]=Int(player.currentAudioTrackIndex)
    }
    onVideo(payload)
  }
  deinit {
    NotificationCenter.default.removeObserver(self)
    player.delegate=nil
    player.drawable=nil
    player.stop()
  }
}
