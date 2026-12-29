import test from "node:test";
import assert from "node:assert/strict";
import { playerLayout } from "../src/layout.ts";
const portrait = { width: 393, height: 852 };
const landscape = { width: 852, height: 393 };
const notch = { top: 59, bottom: 34, left: 0, right: 0 };
const rotated = { top: 0, bottom: 21, left: 59, right: 59 };
test("fullscreen follows portrait, landscape and portrait again without revealing the queue", () => {
  for (const [frame, insets] of [
    [portrait, notch],
    [landscape, rotated],
    [portrait, notch],
  ]) {
    assert.deepEqual(playerLayout(frame, insets, true), {
      split: false,
      videoWidth: frame.width,
      videoHeight: frame.height,
    });
  }
});
test("leaving fullscreen works in both orientations and respects safe areas", () => {
  const wide = playerLayout(landscape, rotated, false);
  assert.ok(
    wide.split &&
      wide.videoWidth < landscape.width - 118 &&
      wide.videoHeight === 372,
  );
  const normal = playerLayout(portrait, notch, false);
  assert.ok(!normal.split && normal.videoHeight < portrait.height / 2);
});

import { orientationPolicy } from "../src/layout.ts";
test("fixed modes do not follow the sensor, and leaving the player releases the lock", () => {
  for (const android of [true, false]) {
    assert.equal(
      orientationPolicy(true, "portrait", true, android),
      "PORTRAIT_UP",
    );
    assert.equal(
      orientationPolicy(true, "landscape", true, android),
      "LANDSCAPE_LEFT",
    );
    assert.equal(
      orientationPolicy(true, "landscape", false, android),
      "LANDSCAPE_RIGHT",
    );
    assert.equal(
      orientationPolicy(true, "auto", false, android),
      android ? "ALL" : "DEFAULT",
    );
    for (const mode of ["auto", "portrait", "landscape"])
      assert.equal(orientationPolicy(false, mode, true, android), "DEFAULT");
  }
});
