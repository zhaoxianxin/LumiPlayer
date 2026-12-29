package app.lumi.video

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject
import org.videolan.libvlc.*
import org.videolan.libvlc.util.VLCVideoLayout

class LumiPlayerModule:Module(){
  override fun definition()=ModuleDefinition {
    Name("LumiPlayer")
    View(LumiView::class){
      Events("onVideo")
      Prop("config"){view:LumiView,value:String->view.configure(JSONObject(value))}
      OnViewDestroys { view:LumiView->view.dispose() }
    }
  }
}

class LumiView(ctx:Context,app:AppContext):ExpoView(ctx,app){
  override val shouldUseAndroidLayout=true
  private val onVideo by EventDispatcher()
  private val lib=LibVLC(ctx,arrayListOf("--no-video-title-show","--network-caching=650","--file-caching=350","--no-sub-autodetect-file","--no-spu"))
  private val player=MediaPlayer(lib)
  private val surface=VLCVideoLayout(app.currentActivity ?: ctx)
  private var cfg=JSONObject()
  private var ready=false
  private var dead=false
  private var lastTracks=""
  private var seekId=-1
  init {
    addView(surface,LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.MATCH_PARENT))
    player.attachViews(surface,null,false,false)
    player.setEventListener { e->
      if(!dead)when(e.type){
        MediaPlayer.Event.Playing->{
          if(!ready){
            ready=true
            applySettings(JSONObject())
          }
          emit("playing")
        }
        MediaPlayer.Event.EncounteredError->emit("error")
        MediaPlayer.Event.EndReached->emit("ended")
        MediaPlayer.Event.TimeChanged,MediaPlayer.Event.LengthChanged->if(ready)emit("time")
        MediaPlayer.Event.Paused->emit("paused")
        MediaPlayer.Event.ESAdded,MediaPlayer.Event.ESSelected,MediaPlayer.Event.ESDeleted->if(ready)emit("tracks")
      }
    }
  }
  private fun emit(kind:String){
    val data=mutableMapOf<String,Any>("kind" to kind,"time" to player.time.coerceAtLeast(0),"duration" to player.length.coerceAtLeast(0))
    if(kind=="tracks"||kind=="playing"||lastTracks.isEmpty()&&ready){
      fun list(items:Array<MediaPlayer.TrackDescription>?)=items.orEmpty().map{mapOf("id" to it.id,"name" to (it.name?:""))}
      val tracks=mapOf("audio" to list(player.audioTracks),
        "audioId" to player.audioTrack)
      if(tracks.toString()!=lastTracks){data.putAll(tracks);lastTracks=tracks.toString()}
    }
    onVideo(data)
  }
  fun configure(next:JSONObject){
    if(dead)return
    val prev=cfg;cfg=next
    if(prev.optString("url")!=cfg.optString("url")){
      ready=false;seekId=-1
      val media=Media(lib,Uri.parse(cfg.getString("url")))
      media.setHWDecoderEnabled(cfg.optBoolean("hardware",true),false)
      player.media=media;media.release()
      player.play()
    }else if(ready)applySettings(prev)
  }
  private fun applySettings(old:JSONObject){
    if(cfg.getInt("seekId")!=seekId){
      val target=cfg.getLong("target")
      if(seekId!=-1||target>0)player.setTime(target)
      seekId=cfg.getInt("seekId")
    }
    if(old.optDouble("rate")!=cfg.getDouble("rate"))player.rate=cfg.getDouble("rate").toFloat()
    if(old.optInt("volume",-1)!=cfg.getInt("volume"))player.setVolume(cfg.getInt("volume"))
    if(old.optString("fit")!=cfg.getString("fit"))player.videoScale=when(cfg.getString("fit")){
      "fill"->MediaPlayer.ScaleType.SURFACE_FILL
      "crop"->MediaPlayer.ScaleType.SURFACE_FIT_SCREEN
      else->MediaPlayer.ScaleType.SURFACE_BEST_FIT
    }
    if(cfg.has("audio")&&cfg.optInt("audio")!=old.optInt("audio",-99))player.setAudioTrack(cfg.getInt("audio"))
    if(cfg.getBoolean("paused")){if(player.isPlaying)player.pause()}
    else if(old.optBoolean("paused"))player.play()
  }
  override fun onSizeChanged(w:Int,h:Int,oldw:Int,oldh:Int){
    super.onSizeChanged(w,h,oldw,oldh)
    if(w>0 && h>0)post { if(!dead) player.updateVideoSurfaces() }
  }
  fun dispose(){
    if(dead)return
    dead=true
    player.setEventListener(null);player.detachViews()
    kotlin.concurrent.thread { player.stop();player.release();lib.release() }
  }
}
