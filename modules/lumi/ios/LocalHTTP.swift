import Foundation
import Darwin

enum MediaProblem: LocalizedError {
  case message(String)
  var errorDescription: String? { if case let .message(value) = self { return value }; return nil }
}

final class LocalHTTP: @unchecked Sendable {
  private let fd: Int32
  private let prefix: String
  private let authority: String
  var url: String { "http://" + authority + prefix }
  private let lock = NSLock()
  private var sent = 0
  var streamedBytes: Int {
    lock.lock(); defer { lock.unlock() }
    return sent
  }
  private var clients = Set<Int32>()
  private var stopped = false
  private let assets: [String:Asset]
  private let folder: URL?
  private let html: String?
  private let received: (String,Int)->Void
  struct Asset: Decodable { let key, mime: String; let size: Int; let text, uri: String? }
  static func wifi() throws -> String {
    var list: UnsafeMutablePointer<ifaddrs>?
    if getifaddrs(&list) == 0 {
      defer { freeifaddrs(list) }
      var node = list
      while let item = node?.pointee {
        defer { node = item.ifa_next }
        guard String(cString: item.ifa_name).hasPrefix("en"), let addr = item.ifa_addr,
              addr.pointee.sa_family == sa_family_t(AF_INET) else { continue }
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
          let ip = String(cString: host)
          if LumiCast.isLocal(ip) { return ip }
        }
      }
    }
    throw MediaProblem.message("请先连接本地 Wi-Fi，再重试")
  }
  init(host: String, json: String? = nil, folder: URL? = nil, html: String? = nil, received: @escaping (String,Int)->Void = {_,_ in}) throws {
    let token = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    prefix = "/" + token.prefix(folder == nil ? 32 : 16) + "/"
    self.folder = folder; self.html = html; self.received = received
    let resources = try JSONDecoder().decode([Asset].self, from: Data((json ?? "[]").utf8))
    assets = Dictionary(resources.map{($0.key,$0)}, uniquingKeysWith: {a,_ in a})
    let socket = Darwin.socket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    var addr = sockaddr_in()
    addr.sin_family = sa_family_t(AF_INET); addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    var size = socklen_t(addr.sin_len)
    guard socket >= 0, inet_pton(AF_INET, host, &addr.sin_addr) == 1,
          withUnsafeMutablePointer(to: &addr, { ptr in ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            bind(socket, $0, size) == 0 && listen(socket, 10) == 0 && getsockname(socket,$0,&size) == 0
          }}) else {
      Darwin.close(socket); throw MediaProblem.message("无法开启本地传输，请检查网络权限")
    }
    fd = socket; authority = "\(host):\(UInt16(bigEndian:addr.sin_port))"
    DispatchQueue.global(qos:.userInitiated).async { [weak self] in
      while true {
        let client = accept(socket,nil,nil)
        guard client >= 0 else { break }
        guard let self else { Darwin.close(client); break }
        self.lock.lock()
        if self.stopped || self.clients.count >= 8 {
          self.lock.unlock(); Darwin.close(client); continue
        }
        self.clients.insert(client); self.lock.unlock()
        DispatchQueue.global(qos:.userInitiated).async {
          defer {
            self.lock.lock(); self.clients.remove(client); Darwin.close(client); self.lock.unlock()
          }
          try? self.handle(client)
        }
      }
    }
  }
  deinit { close() }
  func close() {
    lock.lock(); defer { lock.unlock() }
    if stopped { return }
    stopped = true; shutdown(fd,SHUT_RDWR); Darwin.close(fd)
    for client in clients { shutdown(client,SHUT_RDWR) }
  }
  private func handle(_ c: Int32) throws {
    var yes:Int32 = 1
    setsockopt(c,SOL_SOCKET,SO_NOSIGPIPE,&yes,socklen_t(MemoryLayout<Int32>.size))
    var wait = timeval(tv_sec:30,tv_usec:0)
    for option in [SO_RCVTIMEO,SO_SNDTIMEO] { setsockopt(c,SOL_SOCKET,option,&wait,socklen_t(MemoryLayout<timeval>.size)) }
    func sendData(_ data: Data) throws {
      try data.withUnsafeBytes { raw in
        var i=0
        while i<raw.count {
          let n=Darwin.send(c,raw.baseAddress!+i,raw.count-i,0)
          guard n>0 else { throw MediaProblem.message("连接已断开") }
          i+=n
        }
      }
    }
    func reply(_ status:String,_ length:Int = 0,_ type:String = "text/plain",_ extra:String = "") throws {
      let headers="HTTP/1.1 \(status)\r\nConnection: close\r\nContent-Length: \(length)\r\nContent-Type: \(type)\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n\(extra)\r\n"
      try sendData(Data(headers.utf8))
    }
    var buffer=[UInt8](repeating:0,count:131072)
    var data=Data()
    let divider=Data("\r\n\r\n".utf8)
    while data.range(of:divider) == nil {
      let n=recv(c,&buffer,4096,0)
      guard n>0, data.count<16384 else { return }
      data.append(contentsOf: buffer.prefix(n))
    }
    guard let boundary=data.range(of:divider) else {return}
    let lines=String(decoding:data[..<boundary.lowerBound],as:UTF8.self).components(separatedBy:"\r\n")
    let parts=lines[0].components(separatedBy:" ")
    guard parts.count==3,parts[1].hasPrefix(prefix) else { return try reply("404 Not Found") }
    let key=String(parts[1].dropFirst(prefix.count)),method=parts[0]
    var headers=[String:String]()
    for line in lines.dropFirst() {
      if let i=line.firstIndex(of:":") {headers[line[..<i].lowercased()]=line[line.index(after:i)...].trimmingCharacters(in:.whitespaces)}
    }
    if let folder {
      guard headers["host"]==authority,headers["origin"]==nil || headers["origin"]=="http://"+authority else {return try reply("403 Forbidden")}
      if method=="GET" && key.isEmpty {
        let page=Data((html ?? "").utf8)
        try reply("200 OK",page.count,"text/html; charset=utf-8"); return try sendData(page)
      }
      guard method=="PUT",key=="upload" else {return try reply("405 Method Not Allowed")}
      guard headers["transfer-encoding"]==nil,let length=Int(headers["content-length"] ?? "") else {return try reply("400 Bad Request")}
      let fm=FileManager.default
      let free=try fm.attributesOfFileSystem(forPath:folder.path)[.systemFreeSize] as? NSNumber
      guard length>0,length<(free?.intValue ?? 0)-67108864 else {return try reply("507 Insufficient Storage")}
      let name=headers["x-file-name"]?.removingPercentEncoding ?? ""
      let components=name.components(separatedBy:"/")
      let leaf=components.last ?? ""
      let ucFile=leaf.range(of:length==16 ? "^[kK]?[0-9]+$" : "^[0-9]+$",options:.regularExpression) != nil
      let allowed="mp4 m4v mkv webm mov qt avi flv f4v mpg mpeg m2v vob ts mts m2ts m3u8 m3u 3gp 3g2 wmv asf rm rmvb ogv ogm divx mxf dv hevc h264 h265 av1 y4m dat m4s key bin aac m4a jpg png jpeg partts"
      guard components.count<=24, components.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") && !$0.contains("\\") && $0.rangeOfCharacter(from:.controlCharacters)==nil && $0.utf8.count<=240 }),
            ucFile || allowed.components(separatedBy:" ").contains((name as NSString).pathExtension.lowercased()) else {return try reply("415 Unsupported Media Type")}
      let dest=folder.appendingPathComponent(name).standardizedFileURL
      let parent=dest.deletingLastPathComponent()
      guard dest.resolvingSymlinksInPath().path.hasPrefix(folder.resolvingSymlinksInPath().path+"/") else {return try reply("403 Forbidden")}
      if fm.fileExists(atPath:dest.path) {return try reply("409 Conflict")}
      let tmp=folder.appendingPathComponent("."+UUID().uuidString+".part")
      defer { try? fm.removeItem(at:tmp) }
      let body=data[boundary.upperBound...]
      guard body.count<=length else {return try reply("400 Bad Request")}
      try body.write(to:tmp,options:.withoutOverwriting)
      let file=try FileHandle(forWritingTo:tmp)
      defer {try? file.close()}
      try file.seekToEnd()
      var remain=length-body.count
      while remain>0 {
        let n=recv(c,&buffer,min(remain,131072),0)
        guard n>0 else {return}
        try file.write(contentsOf: Data(buffer.prefix(n))); remain-=n
      }
      try fm.createDirectory(at:parent,withIntermediateDirectories:true)
      guard parent.resolvingSymlinksInPath().path+"/" == folder.resolvingSymlinksInPath().path+"/" || parent.resolvingSymlinksInPath().path.hasPrefix(folder.resolvingSymlinksInPath().path+"/") else {return try reply("403 Forbidden")}
      do {try fm.moveItem(at:tmp,to:dest)} catch {return try reply("409 Conflict")}
      received(name,length);return try reply("201 Created")
    }
    guard method=="GET" || method=="HEAD", let item=assets[key] else {return try reply("404 Not Found")}
    let bytes=item.text.map{Data($0.utf8)}
    let file=try item.uri.flatMap(URL.init(string:)).map {try FileHandle(forReadingFrom:$0)}
    defer {try? file?.close()}
    let size=bytes?.count ?? item.size
    guard size>0 else {return try reply("422 Unavailable")}
    var start=0,end=size-1
    if let range=headers["range"] {
      let parts=range.dropFirst(6).components(separatedBy:"-")
      guard range.hasPrefix("bytes="),parts.count==2 else {return try reply("416 Invalid Range")}
      if parts[0].isEmpty,let b=Int(parts[1]),b>=0 {start=max(0,size-b)}
      else {start=Int(parts[0]) ?? size;end=min(size-1,parts[1].isEmpty ? size-1 : Int(parts[1]) ?? -1)}
      guard start>=0,start<=end else {return try reply("416 Invalid Range",0,"text/plain","Content-Range: bytes */\(size)\r\n")}
    }
    let partial=headers["range"] != nil
    let extra="Accept-Ranges: bytes\r\ntransferMode.dlna.org: Streaming\r\n"+(partial ? "Content-Range: bytes \(start)-\(end)/\(size)\r\n":"")
    try reply(partial ? "206 Partial Content":"200 OK",end-start+1,item.mime,extra)
    guard method != "HEAD" else {return}
    if let bytes {return try sendData(bytes[start...end])}
    guard let file else {return}
    try file.seek(toOffset:UInt64(start))
    var remaining=end-start+1
    while remaining>0 {
      guard let chunk=try file.read(upToCount:min(remaining,131072)),!chunk.isEmpty else {break}
      try sendData(chunk);remaining-=chunk.count
      if !key.hasSuffix(".key") {
        lock.lock(); sent += chunk.count; lock.unlock()
      }
    }
  }
}

// Local playback must work even if a system proxy intercepts loopback HTTP.
// Use the same opaque resource names as casting, with no segment or movie copies.
final class PlaybackFiles {
  let directory: URL
  private let fm = FileManager.default
  init(json: String) throws {
    let assets = try JSONDecoder().decode([LocalHTTP.Asset].self, from: Data(json.utf8))
    directory = fm.temporaryDirectory.appendingPathComponent("lumi-" + UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: directory, withIntermediateDirectories: false)
    do {
      for asset in assets {
        guard asset.key.range(of: #"^[0-9]+\.[a-z0-9]{1,8}$"#, options: .regularExpression) != nil else {
          throw MediaProblem.message("播放资源名称无效")
        }
        let item = directory.appendingPathComponent(asset.key)
        if let playlist = asset.text {
          try Data(playlist.utf8).write(to: item, options: .withoutOverwriting)
        } else if let uri = asset.uri, let file = URL(string: uri), file.isFileURL {
          try fm.createSymbolicLink(at: item, withDestinationURL: file)
        } else {
          throw MediaProblem.message("无法访问本地文件")
        }
      }
    } catch {
      try? fm.removeItem(at: directory)
      throw error
    }
  }
  deinit { try? fm.removeItem(at: directory) }
}
