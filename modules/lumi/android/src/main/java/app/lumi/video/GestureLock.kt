package app.lumi.video

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.KeyGenerator
import javax.crypto.Mac

/** The pattern never goes to disk. Only the non-exportable device key can verify it. */
internal class GestureLock(context: Context) {
  private val record = AtomicFile(File(context.noBackupFilesDir, "gesture-v1"))
  private val alias = "app.lumi.gesture.v1"

  // Older Android AtomicFile versions leave a backup while replacing a file.
  fun exists() = record.baseFile.exists() || File(record.baseFile.path + ".bak").exists()

  private fun tag(pattern: String, create: Boolean): ByteArray {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val key = store.getKey(alias, null) ?: run {
      check(create) { "无法访问手势锁密钥" }
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore")
      generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
        .setDigests(KeyProperties.DIGEST_SHA256).build())
      generator.generateKey()
    }
    return Mac.getInstance("HmacSHA256").apply { init(key) }.doFinal(pattern.toByteArray())
  }

  fun verify(pattern: String): Boolean =
    exists() && MessageDigest.isEqual(record.readFully(), tag(pattern, false))

  fun save(previous: String, next: String): Boolean {
    require(next.length in 4..9 && next.all { it in '0'..'8' } && next.toSet().size == next.length)
    val initial = !exists()
    if (initial && previous.isNotEmpty() || !initial && !verify(previous)) return false
    val value = tag(next, initial)
    val output = record.startWrite()
    try {
      output.write(value)
      record.finishWrite(output)
    } catch (error: Exception) {
      record.failWrite(output)
      throw error
    }
    return MessageDigest.isEqual(record.readFully(), value)
  }
}
