import test from "node:test";
import assert from "node:assert/strict";
import { normalizeXhs } from "../src/shared/normalizers.mjs";
import { applyMediaSelection } from "../src/shared/selection.mjs";

// Synthetic notes only. No browser state, signed share links or real works.
const cdn = "https://synthetic-media.invalid/";
const still = n => ({ urlDefault: cdn + n + ".jpg" });
const clip = n => cdn + n + ".mp4?signature=keep";
const stream = n => ({ h264: [{ masterUrl: clip(n) }] });
const detail = note => normalizeXhs({ noteId: "fixture", ...note }, true);
const rows = item => item.media.map(m => [m.index, m.kind, m.url]);

test("XHS keeps all five still positions and both motion companions, one rendition each", () => {
  const note = detail({ imageList: [
    still(1),
    { ...still(2), livePhoto: true, stream: {
      EF4: [{ videoCodec: "h265", masterUrl: clip("other"), height: 1080 }],
      EF5: [{ videoCodec: "h264", backupUrls: [clip(2)], height: 720 }],
    } },
    still(3),
    { ...still(4), video: { media: { stream: stream(4) } } },
    still(5),
  ] });
  assert.deepEqual(rows(note), [
    ...[1, 2, 3, 4, 5].map(n => [n, "image", still(n).urlDefault]),
    [203, "video", clip(2)], [205, "video", clip(4)],
  ]);
  assert.equal(note.mediaResolved, true);
});

test("XHS clips preserve the old main-video and still indices, even after new motion is found", () => {
  const note = (m1, m2) => detail({
    imageList: [{ ...still(1), ...m1 }, { ...still(2), ...m2 }],
    video: { media: { stream: stream(3) } },
  });
  const old = note({}, {});
  const first = note({}, { video: { url: clip(2) } });
  const second = note({ livePhoto: { media: { stream: stream(1) } } }, { video: { url: clip(2) } });
  assert.deepEqual(rows(first).slice(0, 3), rows(old));
  assert.deepEqual(rows(second).slice(0, 3), rows(old));
  assert.deepEqual(rows(second).slice(3), [[202, "video", clip(1)], [203, "video", clip(2)]]);
  const pending = { ...first, media: first.media.filter(m => m.index === 203) };
  assert.deepEqual(rows(applyMediaSelection(pending, second)), [[203, "video", clip(2)]]);
  assert.throws(() => applyMediaSelection(pending, note({ video: { url: clip(1) } }, {})), /media_selection_changed/);
});

test("XHS missing or invalid motion remains unresolved and reserves its own slot", () => {
  const image = still(1);
  for (const invalid of [
    { livePhoto: true },
    { livePhoto: true, stream: { h264: [] } },
    { video: {} },
    { video: { cover: image, urlPre: clip("preview") } },
    { video: { url: image.urlDefault } },
    { video: { media: { stream: { h264: [{ masterUrl: cdn + "poster.webp?x=1" }] } } } },
  ]) {
    const item = detail({ imageList: [{ ...image, ...invalid }, still(2)] });
    assert.equal(item.mediaResolved, false);
    assert.deepEqual(rows(item), [[1, "image", image.urlDefault], [2, "image", still(2).urlDefault], [202, "video", null]]);
  }
  const partial = detail({ imageList: [{ ...image, livePhoto: true }] });
  const full = detail({ imageList: [{ ...image, livePhoto: true, stream: stream(1) }] });
  assert.equal(applyMediaSelection(partial, full).media[1].url, clip(1));
  assert.throws(() => applyMediaSelection(partial, detail({ imageList: [image] })), /media_selection_changed/);
});

test("XHS snake-case detail recognizes a declared motion clip without duplicating its still or using the preview", () => {
  const item = normalizeXhs({ id: "fixture", note_card: { image_list: [
    { info_list: [{ image_scene: "WB_PRV", url: cdn + "preview.jpg" },
      { image_scene: "WB_DFT", url: still(1).urlDefault }], live_photo: true,
      stream: { h264: [{ master_url: clip(1) }] } },
    { ...still(2), live_photo: false, stream: {} },
  ] } }, true);
  assert.deepEqual(rows(item), [[1, "image", still(1).urlDefault], [2, "image", still(2).urlDefault], [202, "video", clip(1)]]);
  assert.equal(item.mediaResolved, true);
});

test("XHS declared video cannot complete using a cover or an unrelated still", () => {
  for (const video of [undefined, {}, { cover: still(1) }, { url: still(1).urlDefault }]) {
    const item = detail({ type: "video", cover: still(1), imageList: [still(1)], video });
    assert.equal(item.mediaResolved, false);
    assert.equal(item.thumbnailUrl, still(1).urlDefault);
    assert.deepEqual(rows(item), [[2, "video", null]]);
  }
  const item = detail({ type: "video", imageList: [still(1)] });
  assert.equal(item.mediaResolved, false);
  assert.deepEqual(rows(item).at(-1), [2, "video", null]);
});

test("XHS keeps an independently supplied image but omits an explicit duplicate video poster without shifting slots", () => {
  const note = { type: "video", cover: still(1), imageList: [still(1), still(2)], video: { media: { stream: stream(3) } } };
  const item = detail(note);
  assert.deepEqual(rows(item), [[2, "image", still(2).urlDefault], [3, "video", clip(3)]]);
  assert.equal(item.mediaResolved, true);
  assert.equal(item.thumbnailUrl, still(1).urlDefault);
  assert.deepEqual(rows(detail({ cover: still(1), imageList: [still(1)] })), [[1, "image", still(1).urlDefault]]);
  const card = normalizeXhs({ noteId: "fixture", ...note });
  assert.equal(card.mediaResolved, false);
  assert.deepEqual(card.media, []);
});

test("XHS never promotes a malformed or clipped image list to a fully resolved note", () => {
  const clipped = detail({ imageList: Array.from({ length: 201 }, (_, i) => still(i)) });
  assert.equal(clipped.mediaResolved, false);
  assert.equal(clipped.media.length, 200);
  for (const imageList of [[still(1), null, still(3)], [still(1), { infoList: {} }], {}]) {
    const result = detail({ imageList, video: { url: clip(1) } });
    assert.equal(result.mediaResolved, false);
  }
  assert.equal(normalizeXhs(null, true), null);
  assert.equal(detail({ title: "no media" }).mediaResolved, false);
});

test("XHS clip source rejects image aliases and can use a valid fallback, never the still URL", () => {
  const stillUrl = cdn + "opaque";
  const item = detail({ imageList: [{ urlDefault: stillUrl, livePhoto: true, stream: {
    h264: [{ masterUrl: stillUrl, backupUrls: [cdn + "image.png", clip(1)] }],
  } }] });
  assert.deepEqual(rows(item), [[1, "image", stillUrl], [202, "video", clip(1)]]);
  assert.equal(item.mediaResolved, true);
});

test("XHS a per-image video stream retains its slot even without a separate live flag", () => {
  const item = detail({ imageList: [
    { ...still(1), stream: stream(1) },
    { ...still(2), stream: { h264: [], h265: [] } },
  ] });
  assert.deepEqual(rows(item), [[1, "image", still(1).urlDefault], [2, "image", still(2).urlDefault], [202, "video", clip(1)]]);
  assert.equal(item.mediaResolved, true);
});

test("XHS prefers a full image over a preview and preserves untagged stills and direct videos", () => {
  const item = detail({ imageList: [
    { infoList: [{ url: still(1).urlDefault }] },
    { urlPre: cdn + "p.jpg", infoList: [{ imageScene: "WB_DFT", url: still(2).urlDefault }] },
    { urlDefault: still(3).urlDefault, urlPre: still(3).urlDefault },
  ], video: { urlDefault: clip(4) } });
  assert.deepEqual(rows(item), [
    ...[1, 2, 3].map(n => [n, "image", still(n).urlDefault]),
    [4, "video", clip(4)],
  ]);
  assert.equal(item.mediaResolved, true);
  assert.equal(detail({ imageList: [{ urlPre: cdn + "p.jpg" }] }).mediaResolved, false);
  assert.equal(detail({ imageList: [{ infoList: [{ imageScene: "WB_PRV", url: cdn + "p.jpg" }] }] }).mediaResolved, false);
});

test("XHS all image, main and motion slots remain distinct at the image limit", () => {
  const item = detail({
    imageList: Array.from({ length: 200 }, (_, i) => ({ ...still(i), livePhoto: true, stream: stream(i) })),
    video: { url: clip("main") },
  });
  assert.equal(item.mediaResolved, true);
  assert.equal(item.media.length, 401);
  assert.deepEqual(item.media.map(m => m.index), Array.from({ length: 401 }, (_, i) => i + 1));
});

test("XHS adapter reports missing motion separately, retries only that clip, and never sends an unresolved cover", async () => {
  const { browserAdapter } = await import("../src/shared/browser-adapter.mjs");
  const receipts = [];
  const transfers = [];
  const adapter = browserAdapter("xiaohongshu", {
    open: async () => ({
      pages: () => [{ evaluate: async () => "synthetic" }],
      cookies: async () => [],
      close: async () => {},
    }),
    download: async ({ item, asset }) => {
      transfers.push(asset.index);
      if (asset.index === 202 && transfers.length === 2) throw new Error("synthetic drop");
      return { contentKey: item.key, mediaIndex: asset.index, status: "completed" };
    },
  });
  const run = item => adapter.download({
    request: { source: { platform: item.platform, kind: "single", url: item.sourceUrl }, paths: {}, items: [item] },
    signal: new AbortController().signal,
    emit: async (type, payload) => {
      if (type === "receipt") receipts.push([payload.receipt.mediaIndex, payload.receipt.status]);
    },
  });
  const item = detail({ imageList: [{ ...still(1), livePhoto: true, stream: stream(1) }] });
  assert.equal((await run(item)).status, "failed");
  assert.deepEqual(receipts, [[1, "completed"], [202, "failed"]]);
  assert.equal((await run({ ...item, media: item.media.filter(m => m.index === 202) })).status, "completed");
  assert.deepEqual(receipts.at(-1), [202, "completed"]);
  const cover = detail({ type: "video", cover: still(1), imageList: [still(1)] });
  assert.equal((await run(cover)).status, "needs_action");
  assert.deepEqual(transfers, [1, 202, 202]);
});

test("XHS keeps a wrapper's declared video type and rejects opaque preview URLs as its main stream", () => {
  const poster = cdn + "opaque-poster";
  const wrapped = normalizeXhs({
    id: "fixture", type: "video", note_card: { image_list: [still(1)] },
  }, true);
  assert.equal(wrapped.mediaResolved, false);
  assert.deepEqual(rows(wrapped).at(-1), [2, "video", null]);
  const coverOnly = detail({ type: "video", imageList: [{ url: poster }], video: {
    cover: { url: poster }, url: poster,
  } });
  assert.equal(coverOnly.thumbnailUrl, poster);
  assert.deepEqual(rows(coverOnly), [[2, "video", null]]);
  const live = detail({ imageList: [{ ...still(1), urlPre: poster, video: { url: poster } }] });
  assert.equal(live.mediaResolved, false);
  assert.deepEqual(rows(live).at(-1), [202, "video", null]);
});
