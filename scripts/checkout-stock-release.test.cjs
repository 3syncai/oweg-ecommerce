const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("failed inventory release is not reported as a successful payment-failed cleanup", () => {
  const source = read("src/lib/checkout-order.ts");
  const start = source.indexOf("export async function markCheckoutPaymentFailed");
  assert.ok(start >= 0, "markCheckoutPaymentFailed is missing");
  const fn = source.slice(start);
  assert.match(
    fn,
    /releaseOrderInventoryReservations/,
    "Terminal cancel must still release Medusa stock holds"
  );
  assert.match(
    fn,
    /if\s*\(\s*!released\.success\s*\)/,
    "A failed stock release must be detected; swallowing it lets checkout think the last unit is free"
  );
  assert.match(
    fn,
    /ok:\s*false/,
    "Failed stock release must return ok:false so the API cannot answer 200 / ok:true"
  );
});

test("payment-failed API returns an error when stock release fails", () => {
  const source = read("src/app/api/checkout/payment-failed/route.ts");
  assert.match(
    source,
    /if\s*\(\s*!result\.ok\s*\)/,
    "payment-failed must inspect cleanup result instead of always returning ok:true"
  );
  assert.match(
    source,
    /status:\s*503/,
    "A failed stock release must be a retryable error, otherwise checkout creates a replacement draft over the old hold"
  );
});

test("checkout treats payment-failed ok:false as a failed hold release", () => {
  const source = read("src/app/checkout/page.tsx");
  const start = source.indexOf("const releaseUnusedWarmupHold");
  const end = source.indexOf("useEffect(() => {", start);
  const helper = source.slice(start, end);
  assert.match(
    helper,
    /failData\.ok === false/,
    "Checkout must not clear the unpaid hold when payment-failed reports ok:false"
  );
});
