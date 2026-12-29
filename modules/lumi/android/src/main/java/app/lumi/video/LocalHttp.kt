package app.lumi.video

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import java.io.*
import java.net.*
import java.util.UUID
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

/** Separate capability URLs for playback and write-only transfer. No arbitrary file paths on GET. */
internal class LocalHttp(
  private val context:Context, host:String, json:String?, private val folder:File?,
  private val html:String?, private val received:(String,Long)->Unit
): Closeable {
  private val items=json?.let{JSONArray(it)}?.let{list->(0 until list.length()).associate{
    val item=list.getJSONObject(it);item.getString("key") to item
  }}
  private val listener=ServerSocket(0,12,InetAddress.getByName(host))
  private val prefix="/"+UUID.randomUUID().toString().replace("-","").take(if(folder==null)32 else 16)+"/"
  private val authority="$host:${listener.localPort}"
  val url="http://$authority$prefix"
  private val sent = AtomicLong()
  val streamedBytes: Double get() = sent.get().toDouble()
  private val workers=Executors.newFixedThreadPool(5)
  private val active=ConcurrentHashMap.newKeySet<Socket>()
  init {
    thread(isDaemon=true,name="Lumi-HTTP"){
      while(!listener.isClosed){
        val client=try{listener.accept()}catch(_:IOException){break}
        if(active.size>=10){client.close();continue}
        active.add(client)
        try{workers.execute{
          try{client.use{serve(it)}}catch(_:Exception){}finally{active.remove(client)}
        }}catch(_:RejectedExecutionException){client.close()}
      }
    }
  }
  override fun close(){
    listener.close();active.forEach{runCatching{it.close()}};workers.shutdownNow()
  }
  private fun copy(input:InputStream,out:OutputStream,length:Long,media:Boolean=false) {
    val buffer=ByteArray(128*1024);var remain=length
    while(remain>0){
      val n=input.read(buffer,0,minOf(buffer.size.toLong(),remain).toInt())
      if(n<=0)throw EOFException()
      out.write(buffer,0,n);remain-=n
      if(media) sent.addAndGet(n.toLong())
    }
  }
  private fun serve(s:Socket){
    s.soTimeout=30000
    val input=s.getInputStream().buffered(32768)
    val output=s.getOutputStream().buffered()
    val raw=ByteArrayOutputStream()
    var last=0
    while(last!=0x0d0a0d0a){
      val b=input.read();if(b<0||raw.size()>=16384)return
      raw.write(b);last=(last shl 8) or b
    }
    val lines=raw.toString("US-ASCII").split("\r\n")
    val request=lines.first().split(" ")
    if(request.size!=3)return
    val (method,path)=request
    val headers=lines.drop(1).filter{it.contains(':')}.associate{it.substringBefore(':').lowercase() to it.substringAfter(':').trim()}
    fun respond(status:String,bytes:Long=0,mime:String="text/plain",extra:String=""){
      output.write(("HTTP/1.1 $status\r\nConnection: close\r\nContent-Type: $mime\r\nContent-Length: $bytes\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n$extra\r\n").toByteArray())
      output.flush()
    }
    if(!path.startsWith(prefix))return respond("404 Not Found")
    val key=path.removePrefix(prefix)
    if(folder!=null){
      if(headers["host"]!=authority || headers["origin"]?.let{it!="http://$authority"}==true)return respond("403 Forbidden")
      if(method=="GET"&&key.isEmpty()){
        val page=html!!.toByteArray()
        respond("200 OK",page.size.toLong(),"text/html; charset=utf-8")
        output.write(page);output.flush();return
      }
      if(method!="PUT"||key!="upload"||headers.containsKey("transfer-encoding"))return respond("405 Method Not Allowed")
      val length=headers["content-length"]?.toLongOrNull()?:return respond("411 Length Required")
      if(length<=0||length>folder.usableSpace-67108864)return respond("507 Insufficient Storage")
      val name=Uri.decode(headers["x-file-name"]?:"")
      val parts=name.split('/')
      val leaf=parts.last()
      val ucFile=leaf.matches(Regex("[0-9]+")) || (length==16L && leaf.matches(Regex("[kK][0-9]+")))
      if(parts.size>24||parts.any{it.isBlank()||it.startsWith('.')||it.contains('\\')||it.any{c->c.code<32}||it.toByteArray().size>240}||
        !ucFile && !leaf.substringAfterLast('.', "").lowercase().matches(Regex("mp4|m4v|mkv|webm|mov|qt|avi|flv|f4v|mpg|mpeg|m2v|vob|ts|mts|m2ts|m3u8|m3u|3gp|3g2|wmv|asf|rm|rmvb|ogv|ogm|divx|mxf|dv|hevc|h264|h265|av1|y4m|dat|m4s|key|bin|aac|m4a|jpg|png|jpeg|partts")))return respond("415 Unsupported Media Type")
      val dst=File(folder,name).canonicalFile
      if(!dst.path.startsWith(folder.canonicalPath+"/"))return respond("403 Forbidden")
      if(dst.exists())return respond("409 Conflict")
      val tmp=File.createTempFile(".receiving-",".part",folder)
      try{
        tmp.outputStream().use{copy(input,it,length)}
        synchronized(this){
          if(listener.isClosed)return
          dst.parentFile?.mkdirs()
          if(dst.exists())return respond("409 Conflict")
          if(!tmp.renameTo(dst))return respond("500 Write Failed")
        }
        received(name,length)
        respond("201 Created")
      }finally{tmp.delete()}
      return
    }
    if(method!="GET"&&method!="HEAD")return respond("405 Method Not Allowed")
    val resource=items?.get(key)?:return respond("404 Not Found")
    val bytes=resource.optString("text","").takeIf{it.isNotEmpty()}?.toByteArray()
    val afd=if(bytes==null)context.contentResolver.openAssetFileDescriptor(Uri.parse(resource.getString("uri")),"r") else null
    afd.use {
      val size=bytes?.size?.toLong()?:afd?.length?.takeIf{it>0}?:resource.getLong("size")
      if(size<=0)return respond("422 Unavailable")
      var start=0L;var end=size-1
      val range=headers["range"]
      if(range!=null){
        val m=Regex("bytes=(\\d*)-(\\d*)").matchEntire(range)
        val a=m?.groupValues?.get(1)?.toLongOrNull()
        val b=m?.groupValues?.get(2)?.toLongOrNull()
        if(a!=null){start=a;end=minOf(b?:end,end)}else if(b!=null)start=maxOf(0,size-b) else start=size
        if(start>end)return respond("416 Range Not Satisfiable",extra="Content-Range: bytes */$size\r\n")
      }
      val length=end-start+1
      val extra="Accept-Ranges: bytes\r\ntransferMode.dlna.org: Streaming\r\n"+if(range!=null)"Content-Range: bytes $start-$end/$size\r\n" else ""
      respond(if(range==null)"200 OK" else "206 Partial Content",length,resource.getString("mime"),extra)
      if(method=="HEAD")return
      val stream=bytes?.inputStream()?:requireNotNull(afd).createInputStream()
      stream.use {
        var skip=start
        while(skip>0){val n=it.skip(skip);if(n>0)skip-=n else if(it.read()<0)return else skip--}
        copy(it,output,length,media=bytes==null && !key.endsWith(".key"))
      }
      output.flush()
    }
  }
}
