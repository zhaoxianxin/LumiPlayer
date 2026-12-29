import Foundation

@main struct HTTPTest {
 static func main() async throws {
  let dir=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
  defer {try? FileManager.default.removeItem(at:dir)}
  let upload=try LocalHTTP(host:"127.0.0.1",folder:dir,html:"test")
  let data=Data(repeating:0x42,count:1024*1024)+Data("END".utf8)
  func check(_ address:String,_ code:Int,_ method:String="GET",_ headers:[String:String]=[:],_ payload:Data?=nil,_ want:Data?=nil) async throws {
    var request=URLRequest(url:URL(string:address)!)
    request.httpMethod=method;request.allHTTPHeaderFields=headers;request.httpBody=payload
    let (body,result)=try await URLSession.shared.data(for:request)
    guard let http=result as? HTTPURLResponse,http.statusCode==code,want==nil || body==want else {fatalError("request failed \(method) \(code) \(result) \(body.count)")}
  }
  try await check(upload.url,200,"GET",[:],nil,Data("test".utf8))
  let name="离线/片段.ts".addingPercentEncoding(withAllowedCharacters:.alphanumerics)!
  let headers=["X-File-Name":name]
  try await check(upload.url+"upload",201,"PUT",headers,data)
  try await check(upload.url+"upload",409,"PUT",headers,Data("no".utf8))
  try await check(upload.url+"upload",415,"PUT",["X-File-Name":"..%2Ffile.mp4"],Data("no".utf8))
  try await check(upload.url+"upload",403,"PUT",["X-File-Name":"test.mp4","Origin":"http://invalid.example"],Data("no".utf8))
  try await check(upload.url+"upload",201,"PUT",["X-File-Name":"UC%2F0"],data)
  try await check(upload.url+"upload",201,"PUT",["X-File-Name":"UC%2Fk0"],Data(repeating:1,count:16))
  let invalid=Data(repeating:1,count:17)
  try await check(upload.url+"upload",415,"PUT",["X-File-Name":"UC%2Fk1"],invalid)
  try await check(upload.url+"upload",415,"PUT",["X-File-Name":"UC%2Fprivate"],invalid)
  try await check(upload.url+"upload",415,"PUT",["X-File-Name":"..%2F0"],invalid)
  try await check(upload.url+"private",405)
  let file=dir.appendingPathComponent("离线/片段.ts")
  let json=try JSONSerialization.data(withJSONObject:[["key":"0.ts","mime":"video/mp2t","uri":file.absoluteString,"size":data.count]])
  let playlist = "#EXTM3U\n#EXTINF:4,\n0.ts\n#EXT-X-ENDLIST\n"
  let local = try JSONSerialization.data(withJSONObject:[
    ["key":"1.m3u8","mime":"application/vnd.apple.mpegurl","text":playlist,"size":0],
    ["key":"0.ts","mime":"video/mp2t","uri":file.absoluteString,"size":data.count]
  ])
  var resources: PlaybackFiles? = try PlaybackFiles(json:String(decoding:local, as:UTF8.self))
  let parent = resources!.directory
  let body = try String(contentsOf:parent.appendingPathComponent("1.m3u8"),encoding:.utf8)
  let segment = try Data(contentsOf:parent.appendingPathComponent("0.ts"))
  precondition(parent.absoluteString.hasSuffix("/") && body == playlist && segment == data)
  resources = nil
  precondition(!FileManager.default.fileExists(atPath:parent.path))
  let original = try Data(contentsOf:file)
  precondition(original == data)
  print("PASS • offline playlist, local links, cleanup preserves originals")
  let media=try LocalHTTP(host:"127.0.0.1",json:String(decoding:json,as:UTF8.self))
  let url=media.url+"0.ts"
  try await check(url,200,"HEAD",[:],nil,Data())
  precondition(media.streamedBytes == 0)
  try await check(url,200,"GET",[:],nil,data)
  try await check(url,206,"GET",["Range":"bytes=0-9"],nil,data.prefix(10))
  try await check(url,206,"GET",["Range":"bytes=-3"],nil,Data("END".utf8))
  try await check(url,416,"GET",["Range":"bytes=9999999-"])
  try await check(media.url+"not-shared.ts",404)
  precondition(media.streamedBytes == data.count + 13)
  media.close();upload.close()
  do { _ = try await URLSession.shared.data(from:URL(string:url)!); fatalError("revoked URL still usable") } catch {}
  print("PASS • local upload, duplicate, traversal, origin, private paths, full stream, HEAD, ranges, revocation")
 }
}
