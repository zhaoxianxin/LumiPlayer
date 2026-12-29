package app.lumi.video

import android.content.Context
import android.net.Uri
import android.view.ViewGroup
import androidx.media3.common.*
import androidx.media3.datasource.*
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID

/** Each playback owns an immutable allowlist. The playlist parser sees only
 * virtual URLs, never original network addresses or raw document paths. */
internal class LocalPlaylist private constructor(json:String) {
  val base="lumi://"+UUID.randomUUID().toString()+"/"
  val items=JSONArray(json).let{ rows ->
    (0 until rows.length()).associate { i ->
      val item=rows.getJSONObject(i)
      (base+item.getString("key")) to item
    }
  }
  companion object {
    @Volatile private var current:LocalPlaylist?=null
    fun open(json:String):String=LocalPlaylist(json).also{current=it}.base
    fun clear(){ current=null }
    fun requireSession(url:String)=requireNotNull(current?.takeIf { it.items.containsKey(url) })
  }
}

private class LocalDataSource(private val ctx:Context, private val playlist:LocalPlaylist):DataSource {
  private var delegate:DataSource?=null
  private var original:Uri?=null
  private val listeners=mutableListOf<TransferListener>()
  override fun addTransferListener(listener:TransferListener){listeners.add(listener)}
  override fun getUri()=original
  override fun open(spec:DataSpec):Long {
    val item=playlist.items[spec.uri.toString()]?:throw IOException("Resource not in local playlist")
    original=spec.uri
    val src:DataSource
    val request:DataSpec
    if(item.has("text")){
      src=ByteArrayDataSource(item.getString("text").toByteArray())
      request=spec
    }else{
      val uri=Uri.parse(item.optString("uri"))
      src=when(uri.scheme){
        "file"->FileDataSource()
        "content"->ContentDataSource(ctx)
        else->throw IOException("Local media only")
      }
      request=spec.withUri(uri)
    }
    delegate=src
    listeners.forEach { src.addTransferListener(it) }
    return src.open(request)
  }
  override fun read(buffer:ByteArray,offset:Int,length:Int):Int=requireNotNull(delegate).read(buffer,offset,length)
  override fun close(){
    val opened=delegate
    delegate=null;original=null
    opened?.close()
  }
}

internal class HlsPlayback(private val host:ViewGroup, private val emit:(Map<String,Any>)->Unit):Player.Listener {
  private val ctx=host.context
  private val player=ExoPlayer.Builder(ctx,DefaultRenderersFactory(ctx).setEnableDecoderFallback(true)).build()
  private val view=PlayerView(ctx)
  private var last=JSONObject()
  private var released=false
  private var frame=false
  private val tick=object:Runnable{
    override fun run(){
      if(released)return
      if(frame && player.isPlaying)event("time")
      host.postDelayed(this,350)
    }
  }
  init {
    view.useController=false
    view.player=player
    host.addView(view,ViewGroup.LayoutParams(-1,-1))
    player.trackSelectionParameters=player.trackSelectionParameters.buildUpon()
      .setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).build()
    player.addListener(this)
    host.post(tick)
  }
  private fun audio()=player.currentTracks.groups.filter{it.type==C.TRACK_TYPE_AUDIO}.flatMap { group ->
    (0 until group.length).map{group to it}
  }
  private fun event(kind:String){
    if(released)return
    val data=mutableMapOf<String,Any>("kind" to kind,"time" to player.currentPosition.coerceAtLeast(0),
      "duration" to player.duration.coerceAtLeast(0))
    if(kind=="tracks" || kind=="playing"){
      val tracks=audio()
      data["audio"]=tracks.mapIndexed{ i,(g,k)->
        val format=g.getTrackFormat(k)
        mapOf("id" to i,"name" to (format.label?:format.language?:"音轨 ${i+1}"))
      }
      data["audioId"]=tracks.indexOfFirst{(g,k)->g.isTrackSelected(k)}
    }
    emit(data)
  }
  override fun onRenderedFirstFrame(){frame=true;event("frame")}
  override fun onPlayerError(error:PlaybackException){event("error")}
  override fun onTracksChanged(tracks:Tracks){event("tracks")}
  override fun onPlaybackStateChanged(state:Int){
    when(state){
      Player.STATE_READY -> event("playing")
      Player.STATE_ENDED -> event("ended")
    }
  }
  fun configure(next:JSONObject){
    val prev=last
    last=next
    val url=next.getString("url")
    if(prev.optString("url")!=url){
      val playlist=LocalPlaylist.requireSession(url)
      val factory=DataSource.Factory{LocalDataSource(ctx,playlist)}
      val source=HlsMediaSource.Factory(factory).createMediaSource(MediaItem.fromUri(url))
      player.setMediaSource(source,next.getLong("target"))
      player.prepare()
    }else if(prev.optInt("seekId")!=next.getInt("seekId"))player.seekTo(next.getLong("target"))
    if(prev.optDouble("rate")!=next.getDouble("rate"))player.setPlaybackSpeed(next.getDouble("rate").toFloat())
    player.volume=next.getInt("volume")/100f
    view.resizeMode=when(next.optString("fit")){
      "fill"->AspectRatioFrameLayout.RESIZE_MODE_FILL
      "crop"->AspectRatioFrameLayout.RESIZE_MODE_ZOOM
      else->AspectRatioFrameLayout.RESIZE_MODE_FIT
    }
    if(next.has("audio") && next.optInt("audio")!=prev.optInt("audio",-1)){
      audio().getOrNull(next.getInt("audio"))?.let{(group,index)->
        player.trackSelectionParameters=player.trackSelectionParameters.buildUpon()
          .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup,index)).build()
      }
    }
    player.playWhenReady=!next.getBoolean("paused")
  }
  fun suspendPlayback() {
    player.pause()
    host.removeCallbacks(tick)
  }
  fun release(){
    released=true
    host.removeCallbacks(tick)
    player.removeListener(this)
    view.player=null
    player.release()
  }
}
