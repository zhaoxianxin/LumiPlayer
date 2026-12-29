package app.lumi.video

import android.content.Context
import android.content.BroadcastReceiver
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import expo.modules.core.interfaces.LifecycleEventListener
import expo.modules.core.interfaces.services.UIManager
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

class LumiView(ctx:Context,app:AppContext):ExpoView(ctx,app),LifecycleEventListener {
  override val shouldUseAndroidLayout=true
  private val onVideo by EventDispatcher()
  private val lib by lazy { LibVLC(context,arrayListOf("--stats","--no-video-title-show","--network-caching=650","--file-caching=350","--no-sub-autodetect-file","--no-spu")) }
  private val player by lazy { MediaPlayer(lib) }
  private var hls:HlsPlayback?=null
  private var attached=false
  private var rendered=false
  private var vout=false
  private val surface=VLCVideoLayout(app.currentActivity ?: ctx)
  private var cfg=JSONObject()
  private var ready=false
  private var dead=false
  private var suspended=false
  private val uiManager = app.legacyModuleRegistry.getModule(UIManager::class.java)
  private var lastTracks=""
  private var seekId=-1
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) onHostPause()
    }
  }
  init {
    context.registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
    uiManager?.registerLifecycleEventListener(this)
  }

  // Stop audio before React has a chance to commit the background state.
  // The old SurfaceView is not reusable after the activity loses its window.
  override fun onHostPause() {
    if (dead || suspended) return
    suspended=true
    hls?.suspendPlayback()
    if (attached && player.isPlaying) player.pause()
    onVideo(mapOf("kind" to "background"))
  }
  override fun onHostResume() = Unit // JS creates a new view on explicit play.
  override fun onHostDestroy() = dispose()

  private fun attachVlc() {
    attached=true
    addView(surface,LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.MATCH_PARENT))
    player.attachViews(surface,null,false,false)
    player.setEventListener { e->
      if(!dead && suspended && e.type==MediaPlayer.Event.Playing && player.isPlaying) player.pause()
      if(!dead && !suspended)when(e.type){
        MediaPlayer.Event.Playing->{
          if(!ready){
            ready=true
            applySettings(JSONObject())
          }
          emit("playing")
        }
        MediaPlayer.Event.Vout->{ vout=e.voutCount>0;checkFrame() }
        MediaPlayer.Event.EncounteredError->emit("error")
        MediaPlayer.Event.EndReached->{checkFrame();emit("ended")}
        MediaPlayer.Event.TimeChanged,MediaPlayer.Event.LengthChanged->if(ready){checkFrame();emit("time")}
        MediaPlayer.Event.Paused->emit("paused")
        MediaPlayer.Event.ESAdded,MediaPlayer.Event.ESSelected,MediaPlayer.Event.ESDeleted->if(ready)emit("tracks")
      }
    }
  }
  private fun checkFrame(){
    if(rendered || !cfg.optBoolean("requireFrame"))return
    val media=player.media?:return
    try {
      val stats=media.stats
      // Some hardware decoders report decodedVideo but no displayedPictures.
      // Require the video output surface as well on that path.
      if((stats?.displayedPictures?:0)>0 || (vout && (stats?.decodedVideo?:0)>0) ||
        (vout && stats==null && player.time>0)){
        rendered=true
        emit("frame")
      }
    }finally{media.release()}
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
    if(dead || suspended)return
    if(next.getString("url").startsWith("lumi://")){
      try {
        val engine=hls?:HlsPlayback(this){ if(!dead && !suspended)onVideo(it) }.also{hls=it}
        engine.configure(next)
      }catch(_:Exception){emitHlsError()}
      return
    }
    if(!attached)attachVlc()
    val prev=cfg;cfg=next
    if(prev.optString("url")!=cfg.optString("url")){
      ready=false;seekId=-1;rendered=false;vout=false
      val media=Media(lib,Uri.parse(cfg.getString("url")))
      media.setHWDecoderEnabled(cfg.optBoolean("hardware",true),false)
      player.media=media;media.release()
      player.play()
    }else if(ready)applySettings(prev)
  }
  private fun emitHlsError(){ onVideo(mapOf("kind" to "error","time" to 0,"duration" to 0)) }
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
    if(w>0 && h>0)post { if(!dead && attached) player.updateVideoSurfaces() }
  }
  fun dispose(){
    if(dead)return
    dead=true
    runCatching { context.unregisterReceiver(screenOff) }
    uiManager?.unregisterLifecycleEventListener(this)
    hls?.release();hls=null
    if(!attached)return
    player.setEventListener(null);player.detachViews()
    kotlin.concurrent.thread { player.stop();player.release();lib.release() }
  }
}
