const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("add to cart updates the cart cache before the server round trip finishes", () => {
  const source = read("src/hooks/useCartMutations.ts");
  assert.match(source, /onMutate:/, "Add to cart must write an optimistic cart immediately so the button does not stay on Adding…");
  assert.match(source, /applyOptimisticCartAdd/);
  assert.match(source, /onError:/, "A failed add must restore the previous cart");
});

test("product cards keep showing quantity while add-to-cart is confirming", () => {
  const source = read("src/components/modules/ProductCardQuickActions.tsx");
  assert.equal(
    source.includes("{isBusy ? ("),
    false,
    "The quantity stepper currently replaces the count with a spinner for the whole add request"
  );
  assert.match(source, /quantity/);
});

test("cart preview uses the cart already loaded in the header instead of waiting on another cart GET", () => {
  const source = read("src/app/header/Header.tsx");
  assert.match(source, /useCart\(/, "Cart preview should read the shared cart query");
  assert.match(source, /extractCartItems/);
});

test("optimistic add increments an existing line and creates a cart when none exists", async () => {
  const esbuild = require("esbuild");
  const Module = require("node:module");
  const output = await esbuild.build({
    entryPoints: [path.join(root, "src/lib/cart-optimistic.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    alias: { "@": path.join(root, "src") },
  });
  const loaded = new Module(path.join(root, "cart-optimistic.qa.cjs"), module);
  loaded.filename = path.join(root, "cart-optimistic.qa.cjs");
  loaded.paths = module.paths;
  loaded._compile(output.outputFiles[0].text, loaded.filename);
  const { applyOptimisticCartAdd } = loaded.exports;
  const existing = applyOptimisticCartAdd(
    { cart: { id: "cart_1", items: [{ id: "line_1", variant_id: "variant_a", quantity: 1, title: "Heater", unit_price: 1890 }] } },
    { variant_id: "variant_a", quantity: 1 }
  );
  assert.equal(existing.cart.items[0].quantity, 2);

  const created = applyOptimisticCartAdd(undefined, {
    variant_id: "variant_b",
    quantity: 1,
    title: "Purifier",
    unit_price: 3999,
  });
  assert.equal(created.cart.items.length, 1);
  assert.equal(created.cart.items[0].variant_id, "variant_b");
  assert.equal(created.cart.items[0].quantity, 1);
});
