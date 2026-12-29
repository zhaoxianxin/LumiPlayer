package app.lumi.video

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.*
import android.provider.DocumentsContract as Docs
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import java.io.File
import java.net.Inet4Address
import java.security.MessageDigest

class LumiMediaModule : Module() {
  private val ctx get() = requireNotNull(appContext.reactContext)
  private val inbox get() = File(ctx.filesDir,"Received").apply { mkdirs() }
  private var picker: Promise? = null
  private var media: LocalHttp? = null
  private var transfer: LocalHttp? = null
  private fun address():String {
    val manager = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    return manager.allNetworks.filter {
      manager.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    }.flatMap { manager.getLinkProperties(it)?.linkAddresses.orEmpty() }
      .firstOrNull { it.address is Inet4Address && it.address.isSiteLocalAddress }?.address?.hostAddress
      ?: error("请先连接本地 Wi-Fi，再重试")
  }

  private fun scan(id:String): List<Map<String,Any>> {
    val out = mutableListOf<Map<String,Any>>()
    fun add(uri:Uri,path:String,size:Long,modified:Long){
      out.add(mapOf("path" to path,"uri" to uri.toString(),"size" to size.toDouble(),"modified" to modified.toDouble()))
    }
    if(id=="inbox"){
      val dir=inbox
      dir.walkTopDown().onEnter { !it.name.startsWith(".") }.filter { it.isFile && !it.name.startsWith(".") }.forEach {
        add(Uri.fromFile(it),it.relativeTo(dir).invariantSeparatorsPath,it.length(),it.lastModified())
      }
    }else{
      val tree=Uri.parse(id)
      val queue=ArrayDeque<Pair<String,String>>()
      val visited=mutableSetOf<String>()
      queue.add(Docs.getTreeDocumentId(tree) to "")
      val cols=arrayOf(Docs.Document.COLUMN_DOCUMENT_ID,Docs.Document.COLUMN_DISPLAY_NAME,
        Docs.Document.COLUMN_MIME_TYPE,Docs.Document.COLUMN_SIZE,Docs.Document.COLUMN_LAST_MODIFIED)
      while(queue.isNotEmpty()){
        val (parent,prefix)=queue.removeFirst()
        if(!visited.add(parent))continue
        val children=Docs.buildChildDocumentsUriUsingTree(tree,parent)
        val cursor=ctx.contentResolver.query(children,cols,null,null,null)?:error("目录不可用，请重新授权")
        cursor.use {
          while(it.moveToNext()){
            val child=it.getString(0)
            val name=it.getString(1)?:continue
            if(name=="."||name==".."||name.contains('/'))continue
            if(it.getString(2)==Docs.Document.MIME_TYPE_DIR)queue.add(child to "$prefix$name/")
            else add(Docs.buildDocumentUriUsingTree(tree,child),prefix+name,it.getLong(3),it.getLong(4))
          }
        }
      }
    }
    return out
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
    Events("onReceive")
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
    AsyncFunction("forget"){ id:String-> runCatching{ctx.contentResolver.releasePersistableUriPermission(Uri.parse(id),Intent.FLAG_GRANT_READ_URI_PERMISSION)};Unit }
    AsyncFunction("scan"){ id:String->scan(id) }
    AsyncFunction("preview"){ uri:String,stamp:Double -> preview(uri,stamp) }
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
    AsyncFunction("publish"){ json:String,lan:Boolean ->
      val host=if(lan)address() else "127.0.0.1"
      val server=LocalHttp(ctx,host,json,null,null){_,_->}
      media?.close();media=server;server.url
    }
    AsyncFunction("unpublish"){ media?.close();media=null }
    AsyncFunction("startUpload"){ html:String->
      transfer?.close()
      val server=LocalHttp(ctx,address(),null,inbox,html){name,size->
        sendEvent("onReceive",mapOf("name" to name,"size" to size.toDouble()))
      }
      transfer=server;server.url
    }
    AsyncFunction("stopUpload"){ transfer?.close();transfer=null }
    OnDestroy { media?.close();transfer?.close() }
  }
}
