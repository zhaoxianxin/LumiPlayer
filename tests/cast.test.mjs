import assert from "node:assert/strict";
import test from "node:test";
import {
  CastMonitor,
  groupReceivers,
  nextReceiver,
  rememberReceiver,
  startupLimit,
} from "../src/cast.ts";

const base = "http://192.168.1.10:2333/this-session/";
const windows = {
  id: "win",
  name: "客厅的电视",
  model: "Windows Media Player",
  address: "192.168.1.6",
};
const fun = { ...windows, id: "fun", model: "Fun TV MediaRenderer" };
const playing = (positionMs, mediaUrl = base + "0.m3u8") => ({
  state: "PLAYING",
  positionMs,
  durationMs: 60000,
  mediaUrl,
});
const state = (state) => ({ state, positionMs: 0, durationMs: 0 });

test("one TV per host, keep distinct hosts and a finite list of backup services", () => {
  const other = { ...windows, address: "192.168.1.7", id: "other" };
  const [tv, second] = groupReceivers([fun, windows, fun, other]);
  assert.equal(tv.id, windows.id);
  assert.equal(second.id, other.id);
  assert.equal(nextReceiver(tv).id, fun.id);
  assert.equal(nextReceiver(nextReceiver(tv)), undefined);
  assert.equal(groupReceivers([windows, fun]).length, 1);
  assert.equal(
    groupReceivers([
      { ...windows, address: "" },
      { ...fun, address: "" },
    ]).length,
    2,
  );
  const alt = { ...fun, address: other.address, id: "working" };
  rememberReceiver(alt);
  assert.equal(groupReceivers([other, alt])[0].id, alt.id);
  assert.equal(groupReceivers([other])[0].id, other.id);
});

test("accepted Play, seek or playlist GET alone never confirms playback", () => {
  const m = new CastMonitor(fun, base, 0);
  assert.equal(m.sample(playing(42000), 0, 100, 42000, 60000), "waiting");
  assert.equal(m.sample(playing(43500), 0, 1600, 42000, 60000), "waiting");
  assert.equal(m.sample(playing(43500), 200000, 3000, 42000, 60000), "waiting");
  assert.equal(
    m.sample(playing(43500), 200000, 31000, 42000, 60000),
    "timeout",
  );
  assert.equal(m.confirmed, false);
});

test("Fun TV can spin then exit without ever playing", () => {
  const m = new CastMonitor(fun, base, 0);
  assert.equal(m.sample(state("TRANSITIONING"), 0, 0, 22000, 60000), "waiting");
  assert.equal(m.sample(state("PLAYING"), 1234, 1200, 22000, 60000), "waiting");
  assert.equal(m.sample(state("STOPPED"), 1234, 2500, 22000, 60000), "waiting");
  assert.equal(
    m.sample(state("NO_MEDIA_PRESENT"), 1234, 8000, 22000, 60000),
    "failed",
  );
  assert.equal(m.confirmed, false);
  assert.equal(
    m.sample(
      { ...state("PLAYING"), transportStatus: "ERROR_OCCURRED" },
      1234,
      8100,
      22000,
      60000,
    ),
    "failed",
  );
});

test("pre-roll may be STOPPED or play another URL, then local HLS starts", () => {
  const m = new CastMonitor(windows, base, 0);
  for (const t of [0, 10000, 30000])
    assert.equal(m.sample(state("STOPPED"), 0, t, 0, 60000), "waiting");
  for (const t of [40000, 46000])
    assert.equal(
      m.sample(playing(t, "http://ad.invalid/clip"), 2345, t, 0, 60000),
      "waiting",
    );
  assert.equal(
    m.sample(playing(0, base + "1.ts"), 12345, 47000, 0, 60000),
    "waiting",
  );
  assert.equal(
    m.sample(playing(1300, base + "2.ts"), 12345, 48300, 0, 60000),
    "playing",
  );
  assert.equal(
    m.sample(
      playing(2400, base.replace("this-session", "other") + "2.ts"),
      12345,
      49600,
      1300,
      60000,
    ),
    "changed",
  );
  const timeout = new CastMonitor(windows, base, 0);
  assert.equal(
    timeout.sample(state("TRANSITIONING"), 0, startupLimit, 0, 0),
    "timeout",
  );
});

function started() {
  const m = new CastMonitor(fun, base, 0);
  m.sample(playing(12000), 98765, 0, 12000, 60000);
  assert.equal(m.sample(playing(13000), 98765, 1300, 12000, 60000), "playing");
  return m;
}

test("remote stop is distinct from end of video, with or without track info", () => {
  for (const status of ["STOPPED", "NO_MEDIA_PRESENT"]) {
    assert.equal(
      started().sample(state(status), 98765, 4000, 13500, 60000),
      "stopped",
    );
    assert.equal(
      started().sample(state(status), 98765, 4000, 58600, 60000),
      "ended",
    );
  }
  assert.equal(
    started().sample(state("STOPPED"), 98765, 4000, 100, 1800),
    "stopped",
  );
});

test("pause can last indefinitely, a frozen clock cannot", () => {
  const m = started();
  assert.equal(
    m.sample(state("PAUSED_PLAYBACK"), 98765, 120000, 13000, 60000),
    "paused",
  );
  assert.equal(
    m.sample(playing(13000), 98765, 121300, 13000, 60000),
    "playing",
  );
  assert.equal(
    m.sample(playing(13000), 98765, 128000, 13000, 60000),
    "buffering",
  );
  assert.equal(
    m.sample(playing(13000), 98765, 152000, 13000, 60000),
    "timeout",
  );
});
