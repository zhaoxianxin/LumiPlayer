package app.lumi.video

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

class LumiCastModule : Module() {
  private val client by lazy { LanCastClient(requireNotNull(appContext.reactContext)) }
  // TV timeouts (including a missing Stop response) must not queue ahead
  // of Media.publish/openPlaylist when switching back to the phone.
  private val control = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
  override fun definition() = ModuleDefinition {
    Name("LumiCast")
    AsyncFunction("discover") { timeout: Int -> client.discover(timeout) }.runOnQueue(control)
    Function("stopDiscovery") { client.cancelDiscovery() }
    AsyncFunction("connect") { id: String, uri: String, title: String, position: Double -> client.connect(id, uri, title, position.toLong()) }.runOnQueue(control)
    AsyncFunction("command") { id: String, action: String, position: Double -> client.command(id, action, position.toLong()) }.runOnQueue(control)
    AsyncFunction("status") { id: String -> client.status(id) }.runOnQueue(control)
    OnDestroy { client.cancelDiscovery(); control.cancel() }
  }
}
