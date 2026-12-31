const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const checkoutSource = fs.readFileSync(
  path.join(__dirname, "..", "src", "app", "checkout", "page.tsx"),
  "utf8"
);

test("Razorpay checkout prepares the draft and gateway order before Pay is clicked", () => {
  assert.equal(
    checkoutSource.includes('if (paymentMethod === "razorpay") return; // Reserve online stock only on explicit checkout.'),
    false,
    "Razorpay must warm the draft while the customer is still on checkout, otherwise Pay waits 5-10s for draft-order"
  );
  assert.match(
    checkoutSource,
    /Prepare at most one draft per checkout visit once all details are\s+\/\/ entered/
  );
  assert.match(checkoutSource, /draftWarmupRef/);
  assert.match(checkoutSource, /resolveDraftOrderForCheckout/);
});

test("cancelling Razorpay unlocks checkout before payment-failed cleanup finishes", () => {
  const start = checkoutSource.indexOf("onDismiss: async () => {");
  const end = checkoutSource.indexOf("// Keep processing=true while Razorpay modal is open");
  assert.ok(start >= 0 && end > start, "Razorpay dismiss handler is missing");
  const dismissHandler = checkoutSource.slice(start, end);
  const unlockAt = dismissHandler.indexOf("setProcessing(false)");
  const cleanupAt = dismissHandler.indexOf("/api/checkout/payment-failed");
  assert.ok(
    unlockAt >= 0 && cleanupAt >= 0 && unlockAt < cleanupAt,
    "Cancel must stop the Processing Payment spinner immediately; payment-failed currently takes several seconds and leaves checkout spinning"
  );
});

test("cancelling Razorpay does not immediately reserve stock again", () => {
  const start = checkoutSource.indexOf("onDismiss: async () => {");
  const end = checkoutSource.indexOf("// Keep processing=true while Razorpay modal is open");
  const dismissHandler = checkoutSource.slice(start, end);
  assert.equal(
    dismissHandler.includes("draftWarmupStartedRef.current = false"),
    false,
    "Cancel must leave the unpaid hold released; restarting warmup immediately re-reserves the same item"
  );
  assert.equal(
    dismissHandler.includes("setDismissCleanupDone"),
    false,
    "Cancel must not retrigger draft warmup, otherwise restock is undone while the customer is still on checkout"
  );
});

test("leaving checkout releases an unused Razorpay warmup hold", () => {
  assert.match(
    checkoutSource,
    /releaseUnusedWarmupHold/,
    "Unused warmup drafts must be released when the customer leaves checkout without paying"
  );
  assert.match(checkoutSource, /pagehide|beforeunload|unmount/);
});

test("production checkout APIs run in Mumbai next to Medusa and RDS", () => {
  const vercelConfig = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8")
  );
  assert.deepEqual(
    vercelConfig.regions,
    ["bom1"],
    "Storefront functions currently default to iad1 in the US, so every Medusa/RDS hop on Pay is transatlantic and Razorpay still waits 5-10s"
  );
});

