// Isolated contracts: deliberately no environment loading, database or gateway access.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, deps = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, URL, performance, console, process: { env: { DATABASE_URL: 'mock' } }, require: name => {
    if (!(name in deps)) throw Error('Unexpected dependency: ' + name);
    return deps[name];
  } });
  return exports;
}
const state = load('src/lib/checkout-confirmation.ts');
const order = { id: 'order_qa', status: 'pending', payment_status: 'captured', is_draft_order: false, metadata: {} };
test('capture alone never confirms a draft, cancelled or suppressed order', () => {
  for (const override of [{ is_draft_order: true }, { status: 'draft' }, { status: 'canceled' }, { status: 'cancelled' }, { metadata: { checkout_duplicate_suppressed: true } }]) {
    assert.equal(state.checkoutConfirmationState({ ...order, ...override }).complete, false);
  }
  assert.equal(state.checkoutConfirmationState(null).complete, false);
  assert.equal(state.checkoutConfirmationState(order).complete, true);
});

test('Razorpay direct confirmation requires verified capture, saved placement and secured stock', async () => {
  const saved = {
    id: 'order_qa', status: 'pending', is_draft_order: false, customer_id: 'customer_qa',
    metadata: { checkout_stock_secured: true, razorpay_payment_id: 'pay_qa', razorpay_order_id: 'gateway_qa', razorpay_payment_status: 'captured', razorpay_signature: 'private' },
  };
  let row = saved;
  let ready = true;
  let signatureValid = true;
  let validCapture = true;
  let placed = 0;
  let writes = 0;
  class CaptureVerificationError extends Error {
    code = 'payment_amount_mismatch';
    status = 409;
  }
  const route = load('src/app/api/checkout/razorpay/confirm/route.ts', {
    'next/server': next,
    '@/lib/razorpay': { verifyCheckoutPaymentSignature: () => signatureValid },
    '@/lib/verify-checkout-capture': { verifyCheckoutCapture: async () => {
      if (!validCapture) throw new CaptureVerificationError();
      return { amountMinor: 12345, currencyCode: 'INR' };
    } },
    '@/lib/payment-capture-validation': { CaptureVerificationError },
    '@/lib/checkout-confirmation': state,
    '@/lib/medusa-admin': { updateOrderMetadata: async () => ({ ok: true }) },
    '@/lib/checkout-order': {
      ensurePlacedCheckoutOrder: async () => { placed++; return { orderId: saved.id, order: saved }; },
      runPostConvertCheckoutSideEffects: async () => {},
    },
    '@/lib/medusa-payment': {
      ensurePlacedOrderFulfillmentReady: async (id, options) => {
        assert.equal(id, saved.id);
        assert.equal(options.confirmCheckoutStock, true);
        return { shipping: { success: true }, reservations: { success: ready } };
      },
      finalizeRazorpayOrderPayment: async () => { writes++; return { ok: true, paymentCreated: true }; },
    },
    '@/lib/wallet-coin-order': {},
    '@/lib/oweg10-shared': {},
    '@/lib/oweg10': {},
    pg: { Pool: class { async query() { return { rows: row ? [row] : [] }; } } },
  });
  const submit = () => route.POST({ json: async () => ({
    medusaOrderId: saved.id, razorpay_payment_id: 'pay_qa', razorpay_order_id: 'gateway_qa', razorpay_signature: 'signed', amount_minor: 12345,
  }) });
  const confirmed = await submit();
  assert.equal(confirmed.body.confirmation, 'confirmed');
  assert.match(confirmed.headers['Server-Timing'], /verification;dur=.*placement;dur=.*readiness;dur=.*accounting;dur=/);
  assert.equal(confirmed.headers['Cache-Control'], 'private, no-store');
  assert(!JSON.stringify(confirmed.body).includes('private'));
  for (const snapshot of [
    null, { ...saved, status: 'canceled' }, { ...saved, is_draft_order: true },
    { ...saved, metadata: { ...saved.metadata, checkout_stock_pending: true } },
    { ...saved, metadata: { ...saved.metadata, checkout_stock_secured: false } },
    { ...saved, metadata: { ...saved.metadata, razorpay_payment_id: 'different_payment' } },
  ]) {
    row = snapshot;
    assert.equal((await submit()).body.confirmation, 'payment_received');
  }
  row = saved;
  ready = false;
  assert.equal((await submit()).body.confirmation, 'payment_received');
  const before = [placed, writes];
  signatureValid = false;
  assert.equal((await submit()).status, 400);
  signatureValid = true;
  validCapture = false;
  assert.equal((await submit()).status, 409);
  assert.deepEqual([placed, writes], before);
});
test('COD needs persisted confirmation and placement; online uses persisted capture', () => {
  assert.equal(state.checkoutConfirmationState({ ...order, payment_status: "captured", metadata: {checkout_stock_pending:true} }).complete, false);
  const cod = { ...order, payment_status: 'cod', metadata: { payment_method: 'cod' } };
  assert.equal(state.checkoutConfirmationState(cod).complete, false);
  assert.equal(state.checkoutConfirmationState({ ...cod, metadata: { ...cod.metadata, cod_status: 'confirmed' } }).complete, true);
  assert.equal(state.checkoutConfirmationState({ ...order, payment_status: 'authorized' }).complete, false);
  assert.equal(state.checkoutConfirmationState({ ...order, payment_status: 'awaiting', metadata: { razorpay_payment_status: 'captured' } }).complete, true);
});
const next = { NextResponse: { json: (body, opts = {}) => ({ body, status: opts.status || 200, headers: opts.headers || {} }) } };
test('status route preserves ownership errors, validates ID, and exposes no private order data', async () => {
  let reads = 0, denial = null;
  const route = load('src/app/api/checkout/confirmation-status/route.ts', {
    'next/server': next,
    '@/lib/checkout-order-access': { loadAuthorizedCheckoutOrder: async () => {
      reads++;
      return { error: denial, loaded: { isDraft: false, order: { ...order, email: 'private', items: [{ secret: true }], metadata: { razorpay_payment_status: 'captured', razorpay_signature: 'secret' } } } };
    } },
  });
  assert.equal((await route.GET({ url: 'http://qa/status' })).status, 400);
  assert.equal(reads, 0);
  for (const status of [401, 403, 404, 503]) {
    denial = { status };
    assert.equal((await route.GET({ url: 'http://qa/status?orderId=order_qa' })).status, status);
  }
  denial = null;
  const result = await route.GET({ url: 'http://qa/status?orderId=order_qa' });
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.equal(result.body.order.metadata.razorpay_payment_status, 'captured');
  assert(!JSON.stringify(result.body).includes('secret'));
  assert(!JSON.stringify(result.body).includes('private'));
  assert.equal(reads, 5);
});
test('summary reuses its authorized order instead of loading it twice', async () => {
  let reads = 0, enrichments = 0;
  const route = load('src/app/api/checkout/order-summary/route.ts', {
    'next/server': next,
    '@/lib/checkout-order-access': { loadAuthorizedCheckoutOrder: async () => { reads++; return { error: null, loaded: { isDraft: false, order } }; } },
    '@/lib/medusa-admin': {}, '@/lib/shipping-rules': {}, '@/lib/cart-flash-prices': {},
    '@/lib/order-display-totals': { enrichOrderWithSummaryTotals: async o => { enrichments++; return o; }, normalizeOrderForCustomer: o => ({ ...o, display_totals: { grandTotal: 123.45 } }) },
  });
  const response = await route.GET({ url: 'http://qa/summary?orderId=order_qa' });
  assert.equal(response.body.order.total, 123.45);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.equal(reads, 1); assert.equal(enrichments, 1);
});
test('adaptive schedule reduces 30-second polling without delaying the first check', () => {
  let elapsed = 0, requests = 0;
  while ((elapsed += state.confirmationPollDelay(requests)) <= 30000) requests++;
  assert.equal(state.confirmationPollDelay(0), 1000);
  assert(requests <= 10);
  console.log(`30-second pending window: old 30 polls, new ${requests} polls (sequential, zero network latency model)`);
});
