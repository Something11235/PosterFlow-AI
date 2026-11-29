import assert from "node:assert/strict";
import test from "node:test";
import { announcementImageError } from "../src/lib/announcementImage.js";

test("announcement images support empty file-picker MIME for recognized filenames", () => {
  const image = { name: "更新说明.JPG", type: "", size: 1 };
  assert.equal(announcementImageError(image), "");
  assert.equal(announcementImageError({ ...image, type: "application/octet-stream" }), "");
  assert.notEqual(announcementImageError({ ...image, type: "text/html" }), "");
  assert.notEqual(announcementImageError({ ...image, name: "image.svg" }), "");
});

test("announcement images reject empty and oversized files", () => {
  const image = { name: "公告.webp", type: "image/webp", size: 4 * 1024 * 1024 };
  assert.equal(announcementImageError(image), "");
  assert.notEqual(announcementImageError({ ...image, size: 0 }), "");
  assert.notEqual(announcementImageError({ ...image, size: image.size + 1 }), "");
});
