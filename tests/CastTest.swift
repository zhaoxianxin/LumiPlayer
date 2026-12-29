import Foundation
@main struct CastTest {
 static func main() throws {
   let cast=LumiCast()
   let found=try cast.discover(1100)
   guard found.count==1,let id=found[0]["id"] as? String else {throw MediaProblem.message("未找到模拟接收器")}
   let server=try LocalHTTP(host:"127.0.0.1",json:"[{\"key\":\"0.m3u8\",\"mime\":\"application/vnd.apple.mpegurl\",\"size\":0,\"text\":\"#EXTM3U\"}]")
   defer{server.close()}
   let media=server.url+"0.m3u8"
   try cast.connect(id,media,"映屿 & 影片 <1>",12500)
   let info=try cast.status(id)
   precondition(info["positionMs"] as? Int == 12000 && info["durationMs"] as? Int == 62000 && info["mediaUrl"] as? String == media)
   for (action,state) in [("PAUSE","PAUSED_PLAYBACK"),("PLAY","PLAYING"),("STOP","STOPPED")]{
     try cast.command(id,action,0)
     let actual=try cast.status(id)
     precondition(actual["state"] as? String == state)
   }
   print("PASS • discovery, media GET, DIDL-Lite, seek, status, pause, play, stop")
 }
}
