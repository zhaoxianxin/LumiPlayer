package app.lumi.video

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.IntentFilter
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.*
import android.provider.DocumentsContract as Docs
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import java.io.File
import java.net.Inet4Address
import java.security.MessageDigest
import java.util.concurrent.Executors

class LumiMediaModule : Module() {
  private val ctx get() = requireNotNull(appContext.reactContext)
  private val inbox get() = File(ctx.filesDir,"Received").apply { mkdirs() }
  // Keep slow SAF catalog walks and frame extraction off the playback queue.
  private val catalogWorker=Executors.newSingleThreadExecutor()
  private val coverWorker=Executors.newSingleThreadExecutor()
  private var picker: Promise? = null
  private var media: LocalHttp? = null
  private var transfer: LocalHttp? = null
  private val gestures by lazy { GestureLock(ctx) }
  private var shield: View? = null
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == Intent.ACTION_SCREEN_OFF) sendEvent("onScreenOff", Bundle.EMPTY)
    }
  }
  private fun removeShield() {
    shield?.let { (it.parent as? ViewGroup)?.removeView(it) }
    shield = null
  }
  private fun address():String {
    val manager = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    return manager.allNetworks.filter {
      manager.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    }.flatMap { manager.getLinkProperties(it)?.linkAddresses.orEmpty() }
      .firstOrNull { it.address is Inet4Address && it.address.isSiteLocalAddress }?.address?.hostAddress
      ?: error("请先连接本地 Wi-Fi，再重试")
  }

  private fun catalog(id:String): android.util.AtomicFile {
    val hash=MessageDigest.getInstance("SHA-256").digest(id.toByteArray()).joinToString(""){"%02x".format(it)}
    return android.util.AtomicFile(File(ctx.cacheDir,"catalog-$hash.json"))
  }

  // One directory per request keeps the Expo worker available for playback.
  // In library mode avoid constructing document URIs for individual chunks.
  private fun listing(id:String,token:String,prefix:String,formats:List<String>,parentHls:Boolean): Map<String,Any> {
    val files=mutableListOf<Map<String,Any>>()
    val folders=mutableListOf<Map<String,Any>>()
    val catalog=formats.isNotEmpty()
    val allowed=formats.toSet()
    val number=Regex("[0-9]+(\\.(ts|m2ts|partts|m4s))?",RegexOption.IGNORE_CASE)
    var numbered=false
    var hls=parentHls
    val segments=mutableListOf<Map<String,Any>>()
    fun keep(name:String):Boolean {
      if(!catalog)return true
      if(!numbered && number.matches(name))numbered=true
      val ext=name.substringAfterLast('.', "").lowercase()
      if(ext=="m3u" || ext=="m3u8")hls=true
      return ext in allowed && !(ext=="ts" && hls)
    }
    fun add(uri:Uri,name:String,size:Long,modified:Long){
      val out=if(catalog && name.endsWith(".ts",true))segments else files
      out.add(mapOf("path" to prefix+name,"uri" to uri.toString(),"size" to size.toDouble(),"modified" to modified.toDouble()))
    }
    if(id=="inbox"){
      val root=inbox.canonicalFile
      val dir=File(root,prefix).canonicalFile
      require(dir==root || dir.path.startsWith(root.path+"/"))
      for(f in dir.listFiles()?:error("无法读取接收目录")){
        val name=f.name
        if(name.startsWith("."))continue
        if(f.isDirectory)folders.add(mapOf("token" to "$prefix$name/","path" to "$prefix$name/","modified" to f.lastModified().toDouble()))
        else if(keep(name) && f.isFile)add(Uri.fromFile(f),name,f.length(),f.lastModified())
      }
    }else{
      val tree=Uri.parse(id)
      val parent=token.ifEmpty { Docs.getTreeDocumentId(tree) }
      val cols=arrayOf(Docs.Document.COLUMN_DOCUMENT_ID,Docs.Document.COLUMN_DISPLAY_NAME,
        Docs.Document.COLUMN_MIME_TYPE,Docs.Document.COLUMN_SIZE,Docs.Document.COLUMN_LAST_MODIFIED)
      val children=Docs.buildChildDocumentsUriUsingTree(tree,parent)
      val cursor=ctx.contentResolver.query(children,cols,null,null,null)?:error("目录不可用，请重新授权")
      cursor.use {
        while(it.moveToNext()){
          val name=it.getString(1)?:continue
          if(name=="."||name==".."||name.contains('/'))continue
          if(it.getString(2)==Docs.Document.MIME_TYPE_DIR)
            folders.add(mapOf("token" to it.getString(0),"path" to "$prefix$name/","modified" to it.getLong(4).toDouble()))
          else if(keep(name))add(Docs.buildDocumentUriUsingTree(tree,it.getString(0)),name,it.getLong(3),it.getLong(4))
        }
      }
    }
    if(!hls)files.addAll(segments)
    else if(segments.size==1 && !Regex("[0-9]+\\.ts$",RegexOption.IGNORE_CASE).containsMatchIn(segments[0]["path"].toString()))files.addAll(segments)
    return mapOf("files" to files,"folders" to folders,"numbered" to numbered)
  }

  private fun preview(uri:String,stamp:Double):Map<String,Any>{
    val dir=File(ctx.cacheDir,"covers").apply { mkdirs() }
    val key=MessageDigest.getInstance("SHA-256").digest("$uri-$stamp".toByteArray()).joinToString(""){"%02x".format(it)}
    val image=File(dir,"$key.jpg")
    val meta=File(dir,"$key.time")
    fun result()=mapOf("cover" to if(image.exists())Uri.fromFile(image).toString() else "",
      "duration" to (meta.takeIf{it.exists()}?.readText()?.toDoubleOrNull()?:0.0))
    if(meta.isFile)return result()
    val r=MediaMetadataRetriever()
    try {
      r.setDataSource(ctx,Uri.parse(uri))
      val duration=r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?:0L
      val frame=if(android.os.Build.VERSION.SDK_INT>=27)r.getScaledFrameAtTime(minOf(3000000L,duration*100),MediaMetadataRetriever.OPTION_CLOSEST_SYNC,480,300) else r.frameAtTime
      frame?.let { b->image.outputStream().use{b.compress(Bitmap.CompressFormat.JPEG,80,it)};b.recycle() }
      meta.writeText(duration.toString())
    }finally{r.release()}
    return result()
  }

  override fun definition()=ModuleDefinition {
    Name("LumiMedia")
    Events("onReceive", "onScreenOff")
    OnCreate { ctx.registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF)) }
    OnActivityEntersBackground {
      val host = appContext.currentActivity
      if (host != null && shield == null) {
        shield = View(host).apply {
          setBackgroundColor(0xff0b1019.toInt())
          isClickable = true
          host.addContentView(this, ViewGroup.LayoutParams(-1, -1))
        }
      }
    }
    AsyncFunction("lockScreenReady") { removeShield() }.runOnQueue(Queues.MAIN)
    AsyncFunction("hasPattern") { gestures.exists() }
    AsyncFunction("verifyPattern") { pattern: String -> gestures.verify(pattern) }
    AsyncFunction("savePattern") { previous: String, next: String -> gestures.save(previous, next) }
    AsyncFunction("pick") { promise:Promise ->
      val a=requireNotNull(appContext.currentActivity)
      a.runOnUiThread {
        if(picker!=null){promise.reject("BUSY","请先完成目录选择",null);return@runOnUiThread}
        picker=promise
        try{
          a.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION),4723)
        }catch(e:Exception){picker=null;promise.reject("PICK","系统未提供文件选择器",e)}
      }
    }
    OnActivityResult { _,r->
      if(r.requestCode==4723){
        val p=picker
        picker=null
        val uri=r.data?.data
        if(r.resultCode!=Activity.RESULT_OK||uri==null)p?.resolve(null)
        else try{
          ctx.contentResolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION)
          val doc=Docs.buildDocumentUriUsingTree(uri,Docs.getTreeDocumentId(uri))
          val name=ctx.contentResolver.query(doc,arrayOf(Docs.Document.COLUMN_DISPLAY_NAME),null,null,null)?.use { if(it.moveToFirst())it.getString(0) else null }
          p?.resolve(mapOf("id" to uri.toString(),"name" to (name?:Docs.getTreeDocumentId(uri).substringAfterLast('/'))))
        }catch(e:Exception){p?.reject("ACCESS","无法保存权限，请选择可读取的本地目录",e)}
      }
    }
    AsyncFunction("forget"){ id:String-> catalog(id).delete();runCatching{ctx.contentResolver.releasePersistableUriPermission(Uri.parse(id),Intent.FLAG_GRANT_READ_URI_PERMISSION)};Unit }
    AsyncFunction("openFolder"){ id:String,token:String,path:String->
      val activity=requireNotNull(appContext.currentActivity)
      val folder=if(id=="inbox"){
        Docs.buildDocumentUri(ctx.packageName+".received","received:"+path.trimEnd('/'))
      }else{
        val tree=Uri.parse(id)
        Docs.buildDocumentUriUsingTree(tree,token.ifEmpty{Docs.getTreeDocumentId(tree)})
      }
      try {
        activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(folder,Docs.Document.MIME_TYPE_DIR)
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      }catch(_:android.content.ActivityNotFoundException){
        activity.startActivity(Intent(Intent.ACTION_OPEN_DOCUMENT).apply{
          addCategory(Intent.CATEGORY_OPENABLE)
          type="*/*"
          putExtra(Docs.EXTRA_INITIAL_URI,folder)
        })
      }
    }
    AsyncFunction("listing"){ id:String,token:String,path:String,formats:List<String>,parentHls:Boolean,promise:Promise ->
      val work=Runnable {
        try {promise.resolve(listing(id,token,path,formats,parentHls))}
        catch(e:Exception){promise.reject("LIST",e.message?:"无法访问目录",e)}
      }
      if(formats.isEmpty())work.run() else catalogWorker.execute(work)
    }
    AsyncFunction("readCatalog"){ id:String->
      val file=catalog(id)
      if(file.baseFile.isFile)String(file.readFully(),Charsets.UTF_8) else null
    }
    AsyncFunction("writeCatalog"){ id:String,content:String->
      val file=catalog(id)
      val out=file.startWrite()
      try { out.write(content.toByteArray());file.finishWrite(out) }
      catch(e:Exception){file.failWrite(out);throw e}
    }
    AsyncFunction("preview"){ uri:String,stamp:Double,promise:Promise ->
      coverWorker.execute {
        try {promise.resolve(preview(uri,stamp))}
        catch(e:Exception){promise.reject("PREVIEW",e.message?:"无法生成封面",e)}
      }
    }
    AsyncFunction("read"){ uri:String ->
      val input=requireNotNull(ctx.contentResolver.openInputStream(Uri.parse(uri)))
      input.bufferedReader().use { reader ->
        val buf=CharArray(8192)
        val content=StringBuilder()
        while(true){val n=reader.read(buf);if(n<0)break;content.append(buf,0,n);require(content.length<=4194304){"播放清单过大"}}
        content.toString()
      }
    }
    AsyncFunction("remove"){ uri:String->
      val f=File(requireNotNull(Uri.parse(uri).path)).canonicalFile
      require(f.path.startsWith(inbox.canonicalPath+"/")&&f.isFile&&f.delete()){"无法移除此文件"}
    }
    AsyncFunction("openPlaylist"){ json:String->
      media?.close();media=null
      LocalPlaylist.open(json)
    }
    AsyncFunction("publish"){ json:String,lan:Boolean ->
      LocalPlaylist.clear()
      val host=if(lan)address() else "127.0.0.1"
      val server=LocalHttp(ctx,host,json,null,null){_,_->}
      media?.close();media=server;server.url
    }
    AsyncFunction("streamedBytes"){ base:String -> media?.takeIf { it.url == base }?.streamedBytes ?: 0.0 }
    AsyncFunction("unpublish"){ LocalPlaylist.clear();media?.close();media=null }
    AsyncFunction("startUpload"){ html:String->
      transfer?.close()
      val server=LocalHttp(ctx,address(),null,inbox,html){name,size->
        sendEvent("onReceive",mapOf("name" to name,"size" to size.toDouble()))
      }
      transfer=server;server.url
    }
    AsyncFunction("stopUpload"){ transfer?.close();transfer=null }
    OnDestroy {
      runCatching { ctx.unregisterReceiver(screenOff) }
      shield?.post { removeShield() }
      catalogWorker.shutdownNow()
      coverWorker.shutdownNow()
      LocalPlaylist.clear();media?.close();transfer?.close()
    }
  }
}
