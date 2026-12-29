import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url));
const config = JSON.parse(read("app.json")).expo.plugins.find(
  (entry) => Array.isArray(entry) && entry[0] === "expo-splash-screen",
)[1];

function checkLogo(path, multiplier) {
  const png = read(path);
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  assert.equal(png.readUInt32BE(16), config.imageWidth * multiplier);
  assert.equal(png.readUInt32BE(20), config.imageWidth * multiplier);
}

test("iOS launch storyboard has all referenced image scales", () => {
  const xml = read("ios/app/SplashScreen.storyboard").toString();
  const name = xml.match(/<imageView [^>]*image="([^"]+)"/)[1];
  const folder = "ios/app/Images.xcassets/" + name + ".imageset/";
  const images = JSON.parse(read(folder + "Contents.json")).images;
  assert.deepEqual(images.map((i) => i.scale).sort(), ["1x", "2x", "3x"]);
  for (const i of images) checkLogo(folder + i.filename, parseInt(i.scale, 10));
});

test("Android splash density variants match the Expo launch logo", () => {
  const folder = "android/app/src/main/res/";
  const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [density, scale] of Object.entries(densities)) {
    checkLogo(folder + "drawable-" + density + "/splashscreen_logo.png", scale);
  }
  assert.deepEqual(read(folder + "drawable-xxxhdpi/splashscreen_logo.png"), read(config.image));
  assert.ok(read(folder + "values/colors.xml").toString().includes(config.backgroundColor));
});
