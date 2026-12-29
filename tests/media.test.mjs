import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAssets,
  indexMovies,
  resume,
  searchMovies,
  inbox,
  clock,
} from "../src/media.ts";
const file = (path) => ({ path, uri: "uri://" + path, size: 100, modified: 1 });
const fixtures = (paths) => paths.map(file);
const parse = (files, source) =>
  buildAssets(files[0], files, async () => source);
test("UC moved tree and percent-encoded segments, scoped key and init map", async () => {
  const f = fixtures([
    "测试/index.m3u8",
    "测试/片段1.ts",
    "测试/片段2.ts",
    "测试/密钥.key",
    "测试/头.m4s",
    "测试/unrelated.mp4",
  ]);
  const result = await parse(
    f,
    '\uFEFF#EXTM3U\r\n#EXT-X-TARGETDURATION:5\r\n#EXT-X-KEY:METHOD=AES-128,URI="密钥.key"\n#EXT-X-MAP:URI="头.m4s"\n#EXTINF:3.2,\nfile:///storage/emulated/0/UCDownloads/old/片段1.ts\n#EXTINF:4.1,\nhttps://cdn.invalid/path/%E7%89%87%E6%AE%B52.ts?e=1',
  );
  assert.equal(result.duration, 7300);
  assert.equal(result.assets.length, 5);
  assert.match(result.assets[0].text, /URI="1.key"/);
  assert.match(result.assets[0].text, /4.ts\n#EXT-X-ENDLIST/);
  assert.doesNotMatch(result.assets[0].text, /http|file:|UCDownloads/);
  assert.deepEqual(
    indexMovies(inbox, f).map((x) => x.title),
    ["测试", "unrelated"],
  );
});
test("multi-bitrate tree, byte ranges and repeated fragments", async () => {
  const f = fixtures(["main.m3u8", "sub/a.m3u8", "segments/0.mp4"]);
  const r = await buildAssets(f[0], f, async (uri) =>
    uri === f[0].uri
      ? "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\nsub/a.m3u8"
      : "#EXTM3U\n#EXTINF:5,\n#EXT-X-BYTERANGE:40@0\n../segments/0.mp4\n#EXTINF:2,\n#EXT-X-BYTERANGE:60@40\n../segments/0.mp4",
  );
  assert.equal(r.assets.length, 3);
  assert.equal(r.duration, 7000);
  assert.equal(r.total, 100);
  assert.match(r.assets[1].text, /BYTERANGE:60@40\n2.mp4/);
});
test("missing, protected, malformed and ambiguous resources never load remotely", async () => {
  const f = fixtures(["index.m3u8", "a/0.ts", "b/0.ts"]);
  for (const [ref, err] of [
    ["0.ts", /同名/],
    ["https://no.invalid/no.ts", /缺少/],
    ["../../foo.key", /缺少/],
    ["index.m3u8", /循环/],
  ])
    await assert.rejects(parse(f, "#EXTM3U\n#EXTINF:1,\n" + ref), err);
  await assert.rejects(
    parse(f, '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="foo.key"\na/0.ts'),
    /保护/,
  );
  await assert.rejects(parse(f, "xxxx"), /识别/);
});
test("ignore optional text renditions and do not expose unrelated documents", async () => {
  const f = fixtures(["master.m3u8", "movie.ts", "private.pdf"]);
  const r = await parse(
    f,
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,URI="missing.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=990,SUBTITLES="cc"\nmovie.ts',
  );
  assert.doesNotMatch(r.assets[0].text, /SUBTITLES|missing/);
  await assert.rejects(parse(f, "#EXTM3U\n#EXTINF:4,\nprivate.pdf"), /缺少/);
});
test("only the selected video is published", async () => {
  const f = fixtures(["电视/示例.MKV", "other.mp4"]);
  const r = await buildAssets(f[0], f, async () => "");
  assert.equal(r.assets.length, 1);
  assert.equal(r.assets[0].mime, "video/x-matroska");
  assert.equal(searchMovies(indexMovies(inbox, f), "MKV", "name").length, 1);
});
test("time and resume semantics", () => {
  assert.equal(clock(3661000), "1:01:01");
  assert.equal(resume({ time: 9530, duration: 10000 }), 0);
  assert.equal(resume({ time: 4010, duration: 10000 }), 4010);
  assert.equal(resume({ time: 4010, duration: 10000, done: true }), 0);
});
