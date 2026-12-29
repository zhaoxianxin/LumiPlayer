import ExpoModulesCore
import Foundation

public class LumiCastModule: Module {
  private let client = LumiCast()
  private let queue = DispatchQueue(label: "app.lumi.lan-cast")
  public func definition() -> ModuleDefinition {
    Name("LumiCast")
    AsyncFunction("discover") { (timeoutMs: Int) in try self.client.discover(timeoutMs) }.runOnQueue(queue)
    Function("stopDiscovery") { self.client.cancelDiscovery() }
    AsyncFunction("connect") { (id: String, uri: String, title: String, position: Int) in
      try self.client.connect(id, uri, title, position)
    }.runOnQueue(queue)
    AsyncFunction("command") { (id: String, action: String, position: Int) in
      try self.client.command(id, action, position)
    }.runOnQueue(queue)
    AsyncFunction("status") { (id: String) in try self.client.status(id) }.runOnQueue(queue)
    OnDestroy { self.client.cancelDiscovery() }
  }
}
