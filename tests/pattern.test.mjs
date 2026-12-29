import test from "node:test";
import assert from "node:assert/strict";
import { points, tracePattern } from "../src/pattern.ts";

function draw(...indices) {
  let path = "";
  indices.forEach((index, i) => {
    path = tracePattern(path, points[indices[i - 1] ?? index], points[index]);
  });
  return path;
}
test("fast gestures preserve hit order across rows, columns and diagonals", () => {
  assert.equal(draw(0, 2, 8), "01258");
  assert.equal(draw(8, 0, 6), "84036");
  assert.equal(draw(2, 0, 3, 6), "21036");
  assert.equal(draw(2, 6, 8, 2), "246785");
});
test("crossing previously selected dots does not repeat them", () => {
  assert.equal(draw(0, 1, 2, 1, 0, 3, 6), "01236");
  assert.equal(draw(0, 0, 0), "0");
  assert.equal(draw(4, 8, 0, 2), "48012");
});
test("off-grid swipes and small motion between dots add nothing", () => {
  assert.equal(tracePattern("", { x: 0, y: 0 }, { x: 299, y: 0 }), "");
  assert.equal(tracePattern("0", { x: 76, y: 50 }, { x: 94, y: 46 }), "0");
  assert.equal(tracePattern("0", { x: 215, y: 88 }, points[2]), "012");
});
