package app.lumi.video

import android.database.MatrixCursor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import android.webkit.MimeTypeMap
import java.io.File
import java.io.FileNotFoundException

/** Read-only Files view of completed web uploads. Never expose the rest of filesDir. */
class ReceivedDocuments:DocumentsProvider(){
  override fun onCreate()=true
  private val root get()=File(requireNotNull(context).filesDir,"Received").canonicalFile
  private fun resolve(id:String):File {
    if(id.isNotEmpty() && id.split('/').any{it.isBlank() || it.startsWith('.')})throw FileNotFoundException()
    val base=root
    val file=File(base,id).canonicalFile
    if((file!=base && !file.path.startsWith(base.path+"/")) || !file.exists())throw FileNotFoundException()
    return file
  }
  private fun id(file:File)=file.relativeTo(root).invariantSeparatorsPath
  private val columns=arrayOf(Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,
    Document.COLUMN_MIME_TYPE,Document.COLUMN_SIZE,Document.COLUMN_LAST_MODIFIED,Document.COLUMN_FLAGS)
  override fun queryRoots(projection:Array<out String>?):MatrixCursor {
    val result=MatrixCursor(projection?:arrayOf(Root.COLUMN_ROOT_ID,Root.COLUMN_DOCUMENT_ID,
      Root.COLUMN_TITLE,Root.COLUMN_FLAGS,Root.COLUMN_ICON))
    if(root.isDirectory)result.newRow().apply {
      add(Root.COLUMN_ROOT_ID,"received")
      add(Root.COLUMN_DOCUMENT_ID,"received:")
      add(Root.COLUMN_TITLE,"映屿 · 无线接收")
      add(Root.COLUMN_FLAGS,Root.FLAG_LOCAL_ONLY or Root.FLAG_SUPPORTS_IS_CHILD)
      add(Root.COLUMN_ICON,requireNotNull(context).applicationInfo.icon)
    }
    return result
  }
  private fun document(id:String):File{
    if(!id.startsWith("received:"))throw FileNotFoundException()
    return resolve(id.removePrefix("received:"))
  }
  private fun MatrixCursor.include(file:File){
    val mime=if(file.isDirectory)Document.MIME_TYPE_DIR else
      MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())?:"application/octet-stream"
    newRow().apply {
      add(Document.COLUMN_DOCUMENT_ID,"received:"+id(file))
      add(Document.COLUMN_DISPLAY_NAME,if(file==root)"无线接收" else file.name)
      add(Document.COLUMN_MIME_TYPE,mime)
      add(Document.COLUMN_SIZE,if(file.isFile)file.length() else null)
      add(Document.COLUMN_LAST_MODIFIED,file.lastModified())
      add(Document.COLUMN_FLAGS,0)
    }
  }
  override fun queryDocument(documentId:String,projection:Array<out String>?)=
    MatrixCursor(projection?:columns).apply{include(document(documentId))}
  override fun queryChildDocuments(parentDocumentId:String,projection:Array<out String>?,sortOrder:String?)=
    MatrixCursor(projection?:columns).apply {
      document(parentDocumentId).listFiles()?.filter{!it.name.startsWith(".") && it.canonicalFile==it}?.forEach{include(it)}
    }
  override fun isChildDocument(parentDocumentId:String,documentId:String)=
    document(documentId).path.startsWith(document(parentDocumentId).path+"/")
  override fun openDocument(documentId:String,mode:String,signal:CancellationSignal?):ParcelFileDescriptor {
    if(mode!="r")throw FileNotFoundException()
    val file=document(documentId)
    if(!file.isFile)throw FileNotFoundException()
    return ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY)
  }
}
