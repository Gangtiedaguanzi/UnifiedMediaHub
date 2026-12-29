import test from "node:test";
import assert from "node:assert/strict";
import { normalizeXhs } from "../src/shared/normalizers.mjs";

const preview = "https://fixture.invalid/opaque?quality=preview";
const image = "https://fixture.invalid/opaque?quality=full";
const clip = "https://fixture.invalid/motion.mp4?sig=keep";
const note = fields => normalizeXhs({ noteId: "synthetic", ...fields }, true);
const rows = item => item.media.map(m => [m.index, m.url]);
const previewInfo = { imageScene: "WB_PRV", url: preview };

test("XHS a direct preview alias cannot override the full image in infoList", () => {
  const item = note({ imageList: [{ url: preview, infoList: [
    previewInfo, { imageScene: "WB_DFT", url: image },
  ] }] });
  assert.deepEqual(rows(item), [[1, image]]);
  assert.equal(item.mediaResolved, true);
});

test("XHS an untagged URL repeated as a preview alone cannot complete a still", () => {
  const item = note({ image_list: [{ url: preview, info_list: [{ image_scene: "WB_PRV", url: preview }] }] });
  assert.deepEqual(rows(item), [[1, null]]);
  assert.equal(item.mediaResolved, false);
});

test("XHS an opaque preview cannot fill the motion slot and a real backup remains usable", () => {
  const detail = backupUrls => note({ imageList: [{
    urlDefault: image, infoList: [previewInfo], livePhoto: true,
    stream: { h264: [{ masterUrl: preview, backupUrls }] },
  }] });
  assert.deepEqual(rows(detail([])), [[1, image], [202, null]]);
  assert.equal(detail([]).mediaResolved, false);
  assert.deepEqual(rows(detail([clip])), [[1, image], [202, clip]]);
});

test("XHS one live clip repeated at note level is saved once in its original motion slot", () => {
  const item = note({ imageList: [{ urlDefault: image, livePhoto: true, video: { url: clip } }], video: { url: clip } });
  assert.equal(item.mediaResolved, true);
  assert.deepEqual(rows(item), [[1, image], [202, clip]]);
});

test("XHS distinct signed clips keep their own slots and missing main video cannot borrow a live clip", () => {
  const imageList = [{ urlDefault: image, livePhoto: true, video: { url: clip } }];
  const other = clip + "2";
  const item = note({ type: "video", imageList, video: { url: other } });
  assert.deepEqual(rows(item), [[1, image], [2, other], [202, clip]]);
  const missing = note({ type: "video", imageList });
  assert.equal(missing.mediaResolved, false);
  assert.deepEqual(rows(missing), [[1, image], [2, null], [202, clip]]);
});
