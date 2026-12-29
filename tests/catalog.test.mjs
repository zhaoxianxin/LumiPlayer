import test from "node:test";
import assert from "node:assert/strict";
import {
  scanCatalog,
  parseCache,
  needsScan,
  PlaybackIndex,
  refreshAfter,
} from "../src/catalog.ts";
import { indexMovies } from "../src/media.ts";
const root = { id: "tree", name: "UCDownloads" };
const e = (path) => ({
  path,
  uri: "content://test/" + path,
  modified: 10,
  size: 512,
});
const folder = (name, n = 1) => ({
  path: name + "/",
  token: "doc:" + name,
  modified: n,
});
const page = (names = [], folders = [], numbered = false) => ({
  folders,
  files: names.map(e),
  numbered,
});
const active = () => true;
const scan = async (list, prior) => scanCatalog(root, list, () => false, prior);
function fixture() {
  const pages = {
    "": page(["film.mp4"], [folder("A"), folder("B")]),
    "doc:A": page(["A/local_index.m3u8", "A/index.m3u8"], [], true),
    "doc:B": page(["B/clip.mkv"]),
  };
  const calls = [];
  const list = async (id, token, prefix, formats) => {
    assert.equal(id, root.id);
    assert.ok(formats.includes("m3u8"));
    calls.push(token);
    return pages[token];
  };
  return { pages, calls, list };
}
test("cached library lists movies only, reuses unchanged leaves and sees changes on launch", async () => {
  const { pages, calls, list } = fixture();
  const first = await scan(list);
  assert.deepEqual(
    first.entries.map((x) => x.path),
    ["film.mp4", "A/local_index.m3u8", "B/clip.mkv"],
  );
  const restored = parseCache(JSON.stringify({ version: 1, ...first }));
  assert.deepEqual(restored, first);
  calls.length = 0;
  const second = await scan(list, restored);
  assert.deepEqual(calls, [""]);
  assert.deepEqual(second.entries, first.entries);
  pages[""] = page([], [folder("A"), folder("B", 2)]);
  pages["doc:B"] = page(["B/new.mkv"]);
  calls.length = 0;
  const updated = await scan(list, second);
  assert.deepEqual(calls, ["", "doc:B"]);
  assert.deepEqual(
    updated.entries.map((x) => x.path),
    ["A/local_index.m3u8", "B/new.mkv"],
  );
  assert.equal(updated.entries[0].directory, "doc:A");
  assert.equal(first.entries[2].path, "B/clip.mkv");
});
test("never reuse missing timestamps or stale data, and never restore a corrupt cache", async () => {
  const { pages, calls, list } = fixture();
  pages[""].folders[0].modified = 0;
  const first = await scan(list);
  calls.length = 0;
  await scan(list, first);
  assert.deepEqual(calls, ["", "doc:A"]);
  calls.length = 0;
  await scan(list, { ...first, fullAt: Date.now() - refreshAfter });
  assert.deepEqual(calls, ["", "doc:A", "doc:B"]);
  for (const invalid of ["{", null, "null", '{"version":1,"entries":[{}]}'])
    assert.equal(parseCache(invalid), undefined);
  assert.equal(needsScan(Date.now()), false);
  assert.equal(needsScan(1, refreshAfter + 1), true);
});
test("a cancelled or failed scan cannot publish a partial snapshot", async () => {
  const { list } = fixture();
  let cancel = false;
  const result = await scanCatalog(
    root,
    async (...args) => {
      cancel = true;
      return list(...args);
    },
    () => cancel,
  );
  assert.equal(result, undefined);
  await assert.rejects(
    scan(async (...args) => {
      if (args[1] === "doc:B") throw Error("permission lost");
      return list(...args);
    }),
    /permission/,
  );
});
test("normal videos never trigger a chunk scan; HLS resolves only the chosen folder and reuses it", async () => {
  const { list } = fixture();
  const [normal, movie] = indexMovies(root, (await scan(list)).entries);
  const requested = [];
  const playback = new PlaybackIndex(
    async (id, token, path, formats) => {
      assert.equal(id, root.id);
      assert.equal(path, "A/");
      assert.deepEqual(formats, []);
      requested.push(token);
      return page(["A/local_index.m3u8", "A/0", "A/1"]);
    },
    async () => "#EXTM3U\n#EXTINF:2,\n0\n#EXTINF:2,\n1",
  );
  await playback.prepare(normal, active);
  assert.deepEqual(requested, []);
  const films = await Promise.all([
    playback.prepare(movie, active),
    playback.prepare(movie, active),
  ]);
  assert.equal(films[0].duration, 4000);
  assert.deepEqual(requested, ["doc:A"]);
  playback.clear();
  await playback.prepare(movie, active);
  assert.deepEqual(requested, ["doc:A", "doc:A"]);
  await assert.rejects(
    playback.prepare(movie, () => false),
    /取消/,
  );
});
test("moved manifests can find sibling folders and relative references without scanning other roots", async () => {
  const folders = {
    "": page(["C.m3u8"], [folder("C"), folder("other")]),
    "doc:C": page(["C/0"]),
    "doc:other": page(["other/0"]),
  };
  const requested = [];
  const playback = new PlaybackIndex(
    async (id, token) => {
      requested.push(token);
      return folders[token];
    },
    async () => "#EXTM3U\n#EXTINF:4,\nfile:///old/C/0",
  );
  const movie = indexMovies(root, [e("C.m3u8")])[0];
  const film = await playback.prepare(movie, active);
  assert.equal(film.assets[1].uri, e("C/0").uri);
  assert.deepEqual(requested, ["", "doc:C"]);
});

test("missing UC segment never fans out into an unrelated library", async () => {
  const calls = [];
  const playback = new PlaybackIndex(
    async (_id, token) => {
      calls.push(token);
      assert.equal(token, "doc:Movie");
      return page(
        ["Movie/0", "Movie/index.m3u8"],
        Array.from({ length: 500 }, (_, i) => folder("Movie/extra" + i)),
      );
    },
    async () => "#EXTM3U\n#EXTINF:1,\n0\n#EXTINF:1,\n1",
  );
  const movie = indexMovies(root, [
    { ...e("Movie/index.m3u8"), directory: "doc:Movie" },
  ])[0];
  await assert.rejects(playback.prepare(movie, active), /缺少本地分片「1」/);
  assert.deepEqual(calls, ["doc:Movie"]);
});
test("relative HLS paths follow only their explicit ancestors and segment folder", async () => {
  const calls = [];
  const pages = {
    "": page([], [folder("Show"), folder("junk")]),
    "doc:Show": page(
      [],
      [folder("Show/list"), folder("Show/files"), folder("Show/other")],
    ),
    "doc:Show/list": page(["Show/list/index.m3u8"]),
    "doc:Show/files": page(["Show/files/0", "Show/files/1"]),
  };
  const playback = new PlaybackIndex(
    async (_id, token) => {
      calls.push(token);
      return pages[token];
    },
    async () => "#EXTM3U\n#EXTINF:3,\n../files/0\n#EXTINF:4,\n../files/1",
  );
  const movie = indexMovies(root, [
    { ...e("Show/list/index.m3u8"), directory: "doc:Show/list" },
  ])[0];
  assert.equal((await playback.prepare(movie, active)).duration, 7000);
  assert.deepEqual(calls, ["doc:Show/list", "", "doc:Show", "doc:Show/files"]);
});
test("rescan can keep identical library rows and invalidate only the affected root", async () => {
  const { sameListing } = await import("../src/catalog.ts");
  const old = [e("A.mp4")];
  assert.equal(
    sameListing(
      old,
      old.map((x) => ({ ...x })),
    ),
    true,
  );
  for (const patch of [
    { modified: 93 },
    { size: 13 },
    { path: "B.mp4" },
    { uri: "other://B" },
    { directory: "moved" },
  ])
    assert.equal(sameListing(old, [{ ...old[0], ...patch }]), false);
  const calls = [];
  const playback = new PlaybackIndex(
    async (id) => {
      calls.push(id);
      return page(["0", "index.m3u8"]);
    },
    async () => "#EXTM3U\n#EXTINF:3,\n0",
  );
  const first = indexMovies(root, [e("index.m3u8")])[0];
  const other = { ...first, root: { id: "other", name: "B" } };
  await playback.prepare(first, active);
  await playback.prepare(other, active);
  playback.clear(root.id);
  await playback.prepare(first, active);
  await playback.prepare(other, active);
  assert.deepEqual(calls, ["tree", "other", "tree"]);
});
test("UC tries VLC first, remembers rendered playback and never cycles engines", async () => {
  const { playbackOrder } = await import("../src/playbackPolicy.ts");
  const playback = new PlaybackIndex(
    async () => page([]),
    async () => "",
  );
  const movie = indexMovies(root, [e("index.m3u8")])[0];
  assert.deepEqual(playbackOrder(true, true, playback.lastEngine(movie)), [
    "vlc",
    "media3",
    "software",
  ]);
  playback.rememberEngine(movie, "media3");
  assert.deepEqual(playbackOrder(true, true, playback.lastEngine(movie)), [
    "media3",
    "vlc",
    "software",
  ]);
  assert.equal(playback.lastEngine({ ...movie, modified: 55 }), undefined);
  assert.deepEqual(playbackOrder(false, true), ["vlc", "software"]);
  assert.deepEqual(playbackOrder(true, false, "media3"), ["software"]);
});
