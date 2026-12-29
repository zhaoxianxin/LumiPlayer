import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

const project = fileURLToPath(new URL("../", import.meta.url));
const probe = fileURLToPath(new URL("../ios/scripts/check-metro.cjs", import.meta.url));

test("Xcode only enables Metro for this project's ready Expo server", async (t) => {
  let header = encodeURI(project);
  let body = "packager-status:running";
  const server = createServer((req, res) => {
    assert.equal(req.url, "/status");
    res.setHeader("X-React-Native-Project-Root", header);
    res.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = String(server.address().port);
  const check = async () => {
    const child = spawn(process.execPath, [probe], {
      env: { ...process.env, PROJECT_ROOT: project, RCT_METRO_PORT: port },
      stdio: "inherit",
    });
    const [code] = await once(child, "exit");
    return code;
  };
  assert.equal(await check(), 0);
  header = encodeURI(project + "ios");
  assert.equal(await check(), 1);
  header = encodeURI(project);
  body = "unavailable";
  assert.equal(await check(), 1);
  server.close();
  await once(server, "close");
  assert.equal(await check(), 1);
});

test("only the embedded iOS bundle omits Expo's server-only socket", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const path = require.resolve("../metro.config.js");
  const old = process.env.LUMI_IOS_EMBEDDED;
  const context = {
    originModulePath: project + "node_modules/expo/build/Expo.fx.js",
    resolveRequest: () => "upstream",
  };
  const name = "./async-require/messageSocket";
  try {
    delete process.env.LUMI_IOS_EMBEDDED;
    const normal = require(path).resolver.resolveRequest ?? context.resolveRequest;
    assert.equal(normal(context, name, "ios"), "upstream");
    delete require.cache[path];
    process.env.LUMI_IOS_EMBEDDED = "1";
    const resolve = require(path).resolver.resolveRequest;
    assert.equal(resolve(context, name, "ios").type, "empty");
    assert.equal(resolve(context, name, "android"), "upstream");
    assert.equal(resolve(context, "./async-require", "ios"), "upstream");
    assert.equal(resolve({ ...context, originModulePath: "src/App.tsx" }, name, "ios"), "upstream");
  } finally {
    delete require.cache[path];
    if (old === undefined) delete process.env.LUMI_IOS_EMBEDDED;
    else process.env.LUMI_IOS_EMBEDDED = old;
  }
});
