import assert from "node:assert/strict"
import { test } from "node:test"
import { matchesMagicBytes, resolveUploadType } from "../upload-file-type"

test("allowlist rejects html/svg/js and mismatched mime", () => {
  assert.equal(resolveUploadType("x.html", "text/html", ["image"]), null)
  assert.equal(resolveUploadType("x.svg", "image/svg+xml", ["image"]), null)
  assert.equal(resolveUploadType("x.png.html", "image/png", ["image"]), null)
  assert.equal(resolveUploadType("x.png", "text/html", ["image"]), null)
  assert.equal(resolveUploadType("x.pdf", "application/pdf", ["image"]), null)
})

test("allowlist normalises extension and content type", () => {
  assert.deepEqual(resolveUploadType("A.JPG", "image/jpeg", ["image"]), { extension: ".jpg", contentType: "image/jpeg" })
  assert.deepEqual(resolveUploadType("d.pdf", "application/pdf", ["pdf"]), { extension: ".pdf", contentType: "application/pdf" })
})

test("magic bytes must match declared type", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)])
  assert.equal(matchesMagicBytes(png, "image/png"), true)
  assert.equal(matchesMagicBytes(png, "image/jpeg"), false)
  assert.equal(matchesMagicBytes(Buffer.from("<html><script>alert(1)</script>"), "image/png"), false)
})
