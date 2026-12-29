import Foundation
import ExpoModulesCore
import UIKit
import AVFoundation
import UniformTypeIdentifiers
import CryptoKit
import Security

// The keyed verifier stays in the device-only Keychain. A read failure must
// never be interpreted as first launch, even while the device is locked.
private enum GestureLock {
  static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "app.lumi.video.gesture",
    kSecAttrAccount as String: "v1"
  ]

  static func read() throws -> Data? {
    var request = query
    request[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = result as? Data, data.count == 64 else {
      throw MediaProblem.message("无法读取手势锁，请解锁设备后重试")
    }
    return data
  }

  static func verify(_ pattern: String, record: Data) -> Bool {
    HMAC<SHA256>.isValidAuthenticationCode(record.suffix(32), authenticating: Data(pattern.utf8),
      using: SymmetricKey(data: record.prefix(32)))
  }

  static func save(_ previous: String, _ next: String) throws -> Bool {
    guard (4...9).contains(next.count), Set(next).count == next.count,
          next.utf8.allSatisfy({ (48...56).contains($0) }) else { return false }
    let existing = try read()
    if let existing {
      guard verify(previous, record: existing) else { return false }
    } else if !previous.isEmpty { return false }
    let key = SymmetricKey(size: .bits256)
    let tag = HMAC<SHA256>.authenticationCode(for: Data(next.utf8), using: key)
    let value = key.withUnsafeBytes { Data($0) } + Data(tag)
    let update: [String: Any] = [kSecValueData as String: value,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
    let status = existing == nil
      ? SecItemAdd(query.merging(update) { _, new in new } as CFDictionary, nil)
      : SecItemUpdate(query as CFDictionary, update as CFDictionary)
    guard status == errSecSuccess else { throw MediaProblem.message("无法保存手势锁") }
    return true
  }
}

private final class FolderPicker: NSObject, UIDocumentPickerDelegate {
  var pending: Promise?
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    pending?.resolve(nil); pending = nil
  }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    defer {pending = nil}
    guard let url=urls.first else {pending?.resolve(nil);return}
    let access=url.startAccessingSecurityScopedResource()
    defer {if access {url.stopAccessingSecurityScopedResource()}}
    do {
      let key="scope-"+SHA256.hash(data: Data(url.path.utf8)).map{String(format:"%02x",$0)}.joined()
      UserDefaults.standard.set(try url.bookmarkData(options:.minimalBookmark,includingResourceValuesForKeys:nil,relativeTo:nil),forKey:key)
      pending?.resolve(["id":key,"name":url.lastPathComponent])
    } catch {pending?.reject(error)}
  }
}

public final class LumiMediaModule: Module {
  private var shield: UIView?
  private let security = DispatchQueue(label: "app.lumi.gesture", qos: .userInitiated)
  private let picker=FolderPicker()
  private let worker=DispatchQueue(label:"app.lumi.library",qos:.userInitiated)
  private let thumbnails=DispatchQueue(label:"app.lumi.thumbnails",qos:.utility)
  private var opened=[String:URL]()
  private var transfer:LocalHTTP?
  private var media:LocalHTTP?
  private var localFiles: PlaybackFiles?
  private let fm=FileManager.default
  private func inbox() throws -> URL {
    let dir=try fm.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("Received",isDirectory:true)
    try fm.createDirectory(at:dir,withIntermediateDirectories:true)
    return dir
  }
  private func root(_ id:String) throws -> URL {
    if id=="inbox" {return try inbox()}
    if let url=opened[id] {return url}
    guard let data=UserDefaults.standard.data(forKey:id) else {throw MediaProblem.message("目录授权失效，请重新添加")}
    var stale=false
    let url=try URL(resolvingBookmarkData:data,options:.withoutUI,relativeTo:nil,bookmarkDataIsStale:&stale)
    if url.startAccessingSecurityScopedResource(){opened[id]=url}
    if stale {UserDefaults.standard.set(try url.bookmarkData(options:.minimalBookmark,includingResourceValuesForKeys:nil,relativeTo:nil),forKey:id)}
    return url
  }
  private func catalog(_ id:String) throws -> URL {
    let hash=SHA256.hash(data:Data(id.utf8)).map{String(format:"%02x",$0)}.joined()
    return try fm.url(for:.cachesDirectory,in:.userDomainMask,appropriateFor:nil,create:true).appendingPathComponent("catalog-"+hash+".json")
  }
  private func listing(_ id:String,_ prefix:String,_ formats:[String],_ parentHLS:Bool) throws -> [String:Any] {
    let top=try root(id).standardizedFileURL
    guard !prefix.components(separatedBy:"/").contains("..") else { throw MediaProblem.message("无效的子目录") }
    let dir=top.appendingPathComponent(prefix,isDirectory:true)
    let keys:[URLResourceKey]=[.isRegularFileKey,.isDirectoryKey,.isSymbolicLinkKey,.fileSizeKey,.contentModificationDateKey]
    let children=try fm.contentsOfDirectory(at:dir,includingPropertiesForKeys:keys)
    let allowed=Set(formats)
    let catalog = !allowed.isEmpty
    let hls = parentHLS || children.contains { ["m3u8","m3u"].contains($0.pathExtension.lowercased()) }
    var files=[[String:Any]](),folders=[[String:Any]](),numbered=false
    for file in children {
      let name=file.lastPathComponent
      if name.hasPrefix(".") && file.pathExtension=="part" {continue}
      guard let v=try? file.resourceValues(forKeys:Set(keys)),v.isSymbolicLink != true else {continue}
      let path=prefix+name
      if v.isDirectory==true { folders.append(["token":path+"/","path":path+"/","modified":(v.contentModificationDate?.timeIntervalSince1970 ?? 0)*1000]);continue }
      guard v.isRegularFile==true else {continue}
      if catalog {
        if !numbered && name.range(of:"^[0-9]+(\\.(ts|m2ts|partts|m4s))?$",options:[.regularExpression,.caseInsensitive]) != nil { numbered=true }
        let ext=file.pathExtension.lowercased()
        if !allowed.contains(ext) || (hls && ext=="ts" && name.range(of:"[0-9]+\\.ts$",options:[.regularExpression,.caseInsensitive]) != nil) { continue }
      }
      files.append(["path":path,"uri":file.absoluteString,"size":v.fileSize ?? 0,"modified":(v.contentModificationDate?.timeIntervalSince1970 ?? 0)*1000])
    }
    return ["files":files,"folders":folders,"numbered":numbered]
  }
  private func preview(_ uri:String,_ stamp:Double)throws->[String:Any] {
    guard let url=URL(string:uri),url.isFileURL else {throw MediaProblem.message("路径无效")}
    let file=SHA256.hash(data:Data("\(uri)-\(stamp)".utf8)).map{String(format:"%02x",$0)}.joined()
    let cache=try fm.url(for:.cachesDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
    let cover=cache.appendingPathComponent(file+".jpg"),meta=cache.appendingPathComponent(file+".time")
    if let text=try? String(contentsOf:meta,encoding:.utf8),let ms=Double(text){return ["duration":ms,"cover":fm.fileExists(atPath:cover.path) ? cover.absoluteString:""]}
    let asset=AVURLAsset(url:url)
    let seconds=asset.duration.seconds
    let duration=seconds.isFinite ? seconds*1000 : 0
    let generator=AVAssetImageGenerator(asset:asset)
    generator.appliesPreferredTrackTransform=true
    generator.maximumSize=CGSize(width:480,height:300)
    if let image=try? generator.copyCGImage(at:CMTime(seconds:min(3,duration/10000),preferredTimescale:600),actualTime:nil) {
      try? UIImage(cgImage:image).jpegData(compressionQuality:0.78)?.write(to:cover,options:.atomic)
    }
    try? String(duration).write(to:meta,atomically:true,encoding:.utf8)
    return ["cover":fm.fileExists(atPath:cover.path) ? cover.absoluteString:"","duration":duration]
  }
  public func definition() -> ModuleDefinition {
    Name("LumiMedia")
    Events("onReceive", "onScreenOff")
    OnAppEntersBackground {
      guard self.shield == nil, let window = self.appContext?.utilities?.currentViewController()?.view.window else { return }
      let cover = UIView(frame: window.bounds)
      cover.backgroundColor = UIColor(red: 11/255, green: 16/255, blue: 25/255, alpha: 1)
      cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      window.addSubview(cover)
      self.shield = cover
    }
    AsyncFunction("lockScreenReady") {
      self.shield?.removeFromSuperview()
      self.shield = nil
    }.runOnQueue(.main)
    AsyncFunction("hasPattern") { try GestureLock.read() != nil }.runOnQueue(security)
    AsyncFunction("verifyPattern") { (pattern: String) -> Bool in
      guard let record = try GestureLock.read() else { return false }
      return GestureLock.verify(pattern, record: record)
    }.runOnQueue(security)
    AsyncFunction("savePattern") { (previous: String, next: String) in
      try GestureLock.save(previous, next)
    }.runOnQueue(security)
    AsyncFunction("pick"){(promise:Promise) in
      guard self.picker.pending==nil,let controller=self.appContext?.utilities?.currentViewController() else {promise.reject("BUSY","请先完成目录选择");return}
      let vc=UIDocumentPickerViewController(forOpeningContentTypes:[.folder],asCopy:false)
      self.picker.pending=promise;vc.delegate=self.picker
      controller.present(vc,animated:true)
    }.runOnQueue(.main)
    AsyncFunction("forget"){(id:String) in
      try? self.fm.removeItem(at:self.catalog(id))
      self.opened.removeValue(forKey:id)?.stopAccessingSecurityScopedResource()
      UserDefaults.standard.removeObject(forKey:id)
    }.runOnQueue(worker)
    AsyncFunction("openFolder"){(id:String,token:String,path:String,promise:Promise) in
      do {
        let top=try self.root(id)
        guard !path.components(separatedBy:"/").contains("..") else {throw MediaProblem.message("无效的子目录")}
        let dir=top.appendingPathComponent(path,isDirectory:true)
        guard self.fm.fileExists(atPath:dir.path) else {throw MediaProblem.message("目录不存在")}
        DispatchQueue.main.async {
          guard let controller=self.appContext?.utilities?.currentViewController() else {promise.reject("FOLDER","无法打开文件管理器");return}
          let browser=UIDocumentPickerViewController(forOpeningContentTypes:[.item],asCopy:false)
          browser.directoryURL=dir
          controller.present(browser,animated:true){promise.resolve(nil)}
        }
      }catch{promise.reject(error)}
    }.runOnQueue(worker)
    AsyncFunction("listing"){(id:String,token:String,path:String,formats:[String],parentHLS:Bool) in
      try self.listing(id,path,formats,parentHLS)
    }.runOnQueue(worker)
    AsyncFunction("readCatalog"){(id:String) throws -> String? in
      // Reopen security-scoped bookmarks even on a cache hit. An iOS app
      // update can relocate the container and invalidate cached file URLs.
      let dir=try self.root(id)
      guard let cached=try? String(contentsOf:self.catalog(id),encoding:.utf8),
            let split=cached.firstIndex(of:"\n"),cached[..<split]==dir.absoluteString else {return nil}
      return String(cached[cached.index(after:split)...])
    }.runOnQueue(worker)
    AsyncFunction("writeCatalog"){(id:String,value:String) in
      let data=try self.root(id).absoluteString+"\n"+value
      try data.write(to:self.catalog(id),atomically:true,encoding:.utf8)
    }.runOnQueue(worker)
    AsyncFunction("read"){(uri:String) throws -> String in
      guard let url=URL(string:uri),url.isFileURL,try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0 <= 4194304 else {throw MediaProblem.message("无法读取播放清单或清单过大")}
      return try String(contentsOf:url,encoding:.utf8)
    }.runOnQueue(worker)
    AsyncFunction("preview"){(uri:String,stamp:Double) in try self.preview(uri,stamp)}.runOnQueue(thumbnails)
    AsyncFunction("remove"){(uri:String) in
      let dir=try self.inbox().resolvingSymlinksInPath().path+"/"
      guard let url=URL(string:uri),url.isFileURL,url.resolvingSymlinksInPath().path.hasPrefix(dir),try url.resourceValues(forKeys:[.isRegularFileKey]).isRegularFile == true else {throw MediaProblem.message("只能删除接收目录中的文件")}
      try self.fm.removeItem(at:url)
    }.runOnQueue(worker)
    AsyncFunction("publish"){(json:String,lan:Bool) in
      if !lan {
        let resources = try PlaybackFiles(json: json)
        self.media?.close()
        self.media = nil
        self.localFiles = resources
        return resources.directory.absoluteString
      }
      let server=try LocalHTTP(host:LocalHTTP.wifi(),json:json)
      self.localFiles = nil
      self.media?.close(); self.media=server; return server.url
    }.runOnQueue(worker)
    AsyncFunction("streamedBytes"){(base:String) -> Double in
      guard let server = self.media, server.url == base else { return 0 }
      return Double(server.streamedBytes)
    }.runOnQueue(worker)
    AsyncFunction("unpublish"){self.media?.close();self.media=nil;self.localFiles=nil}.runOnQueue(worker)
    AsyncFunction("startUpload"){(html:String) in
      self.transfer?.close()
      let server=try LocalHTTP(host:LocalHTTP.wifi(),folder:self.inbox(),html:html){[weak self] name,size in
        self?.sendEvent("onReceive",["name":name,"size":size])
      }
      self.transfer=server;return server.url
    }.runOnQueue(worker)
    AsyncFunction("stopUpload"){ self.transfer?.close();self.transfer=nil }.runOnQueue(worker)
    OnDestroy {
      self.localFiles=nil;self.media?.close();self.transfer?.close()
      for url in self.opened.values {url.stopAccessingSecurityScopedResource()}
    }
  }
}
