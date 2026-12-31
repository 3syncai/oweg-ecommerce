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
  const cleanupAt = dismissHandler.indexOf("releaseUnusedWarmupHold(draft.medusaOrderId)");
  const awaitAt = dismissHandler.indexOf("await cleanup");
  assert.ok(
    unlockAt >= 0 && cleanupAt >= 0 && awaitAt > unlockAt,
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

test("retrying Pay after cancel must stop if the previous payment was recovered", () => {
  const start = checkoutSource.indexOf("const performCheckout = async () => {");
  const end = checkoutSource.indexOf("const handleSubmit = async", start);
  assert.ok(start >= 0 && end > start, "performCheckout is missing");
  const submit = checkoutSource.slice(start, end);
  const waitAt = submit.indexOf("await dismissCleanupRef.current");
  const recoveredAt = submit.indexOf("checkoutPaidRef.current");
  const draftAt = submit.indexOf("resolveDraftOrderForCheckout()");
  assert.ok(waitAt >= 0 && recoveredAt > waitAt && draftAt > recoveredAt,
    "Pay retry must wait for cancel cleanup and abort if that cleanup recovered a successful payment, otherwise a second draft/payment can start");
});

test("changing checkout details releases the old stock hold before creating a replacement draft", () => {
  const start = checkoutSource.indexOf("const resolveDraftOrderForCheckout = async");
  const end = checkoutSource.indexOf("// Prepare at most one draft per checkout visit", start);
  assert.ok(start >= 0 && end > start, "draft reuse helper is missing");
  const reuse = checkoutSource.slice(start, end);
  const releaseAt = reuse.indexOf("await releaseUnusedWarmupHold");
  const createAt = reuse.indexOf("await createDraftOrder()");
  assert.ok(
    releaseAt >= 0 && createAt > releaseAt,
    "The old reservation must be released before the replacement draft, otherwise the last unit can look out of stock to the same customer"
  );
});

test("leaving checkout during cancel cleanup does not send payment-failed twice", () => {
  const start = checkoutSource.indexOf("onDismiss: async () => {");
  const end = checkoutSource.indexOf("// Keep processing=true while Razorpay modal is open");
  const releaseStart = checkoutSource.indexOf("const releaseUnusedWarmupHold");
  const releaseEnd = checkoutSource.indexOf("useEffect(() => {", releaseStart);
  const releaseHelper = checkoutSource.slice(releaseStart, releaseEnd);
  assert.match(
    releaseHelper,
    /checkoutPaidRef\.current = true/,
    "Recovered cancel cleanup must mark checkout paid so leave/unmount does not release a paid order"
  );
  const leaveStart = checkoutSource.indexOf("const releaseOnLeave = () => {");
  const leaveEnd = checkoutSource.indexOf("window.addEventListener(\"pagehide\"", leaveStart);
  const leave = checkoutSource.slice(leaveStart, leaveEnd);
  assert.match(
    leave,
    /dismissCleanupRef\.current/,
    "Leave cleanup must skip while cancel cleanup is already releasing the same unpaid hold"
  );
});

test("cancel registers cleanup before unlocking Pay", () => {
  const start = checkoutSource.indexOf("onDismiss: async () => {");
  const end = checkoutSource.indexOf("// Keep processing=true while Razorpay modal is open");
  assert.ok(start >= 0 && end > start, "Razorpay dismiss handler is missing");
  const dismissHandler = checkoutSource.slice(start, end);
  const armAt = dismissHandler.indexOf("dismissCleanupRef.current = cleanup");
  const unlockAt = dismissHandler.indexOf("setProcessing(false)");
  assert.ok(
    armAt >= 0 && unlockAt > armAt,
    "Pay must stay blocked until cancel cleanup is registered, otherwise an immediate retry can start a second draft"
  );
});

test("failed hold release does not create a replacement draft", () => {
  const start = checkoutSource.indexOf("const resolveDraftOrderForCheckout = async");
  const end = checkoutSource.indexOf("// Prepare at most one draft per checkout visit", start);
  const reuse = checkoutSource.slice(start, end);
  assert.match(
    reuse,
    /if \(!\(await releaseUnusedWarmupHold\(previousWarmupOrderId\)\)\)/,
    "A failed release must stop the replacement draft, otherwise the last unit can stay reserved by the old hold"
  );
});

test("cancel cleanup and page-leave share one payment-failed request per order", () => {
  assert.match(
    checkoutSource,
    /holdReleaseInFlightRef/,
    "Cancel cleanup and leave cleanup must share one in-flight release so the same unpaid order is not failed twice"
  );
  const start = checkoutSource.indexOf("onDismiss: async () => {");
  const end = checkoutSource.indexOf("// Keep processing=true while Razorpay modal is open");
  const dismissHandler = checkoutSource.slice(start, end);
  assert.match(
    dismissHandler,
    /releaseUnusedWarmupHold\(draft\.medusaOrderId\)/,
    "Cancel must release through the shared hold helper instead of sending a second independent payment-failed request"
  );
});

test("changing address or coupon releases the stale warmup hold immediately", () => {
  assert.match(
    checkoutSource,
    /stale warmup hold/,
    "A details change must release the old reservation immediately instead of waiting until Pay recreates the draft"
  );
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

