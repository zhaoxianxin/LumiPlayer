import Foundation
import ExpoModulesCore
import UIKit
import AVFoundation
import UniformTypeIdentifiers
import CryptoKit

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
  private func scan(_ id:String) throws -> [[String:Any]] {
    let dir=try root(id)
    let keys:[URLResourceKey]=[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey,.contentModificationDateKey]
    var problem:Error?
    guard let files=fm.enumerator(at:dir,includingPropertiesForKeys:keys,options:[.skipsPackageDescendants],errorHandler:{_,err in problem=err;return true}) else {throw MediaProblem.message("无法读取此目录，请重新添加")}
    var results=[[String:Any]]()
    for case let file as URL in files {
      if file.lastPathComponent.hasPrefix(".") && file.pathExtension=="part" {continue}
      guard let v=try? file.resourceValues(forKeys:Set(keys)),v.isRegularFile==true,v.isSymbolicLink != true else {continue}
      let name=file.pathComponents.dropFirst(dir.pathComponents.count).joined(separator:"/")
      results.append(["path":name,"uri":file.absoluteString,"size":v.fileSize ?? 0,"modified":(v.contentModificationDate?.timeIntervalSince1970 ?? 0)*1000])
    }
    if results.isEmpty,let problem {throw problem}
    return results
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
    Events("onReceive")
    AsyncFunction("pick"){(promise:Promise) in
      guard self.picker.pending==nil,let controller=self.appContext?.utilities?.currentViewController() else {promise.reject("BUSY","请先完成目录选择");return}
      let vc=UIDocumentPickerViewController(forOpeningContentTypes:[.folder],asCopy:false)
      self.picker.pending=promise;vc.delegate=self.picker
      controller.present(vc,animated:true)
    }.runOnQueue(.main)
    AsyncFunction("forget"){(id:String) in
      self.opened.removeValue(forKey:id)?.stopAccessingSecurityScopedResource()
      UserDefaults.standard.removeObject(forKey:id)
    }.runOnQueue(worker)
    AsyncFunction("scan"){(id:String) in try self.scan(id)}.runOnQueue(worker)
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
