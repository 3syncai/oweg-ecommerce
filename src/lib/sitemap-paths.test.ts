import assert from "node:assert/strict";
import test from "node:test";
import {
  categorySitemapPath,
  getChildCategoryHref,
  PRESSURE_COOKER_CANONICAL_PATH,
  PRESSURE_COOKER_LEGACY_PATHS,
  pressureCookerRedirectRows,
} from "./sitemap-paths.ts";

test("child links use the same category route from every parent", () => {
  const child = { id: "kids", handle: "clothing-kids-wear" };
  assert.equal(getChildCategoryHref("clothing", child), "/c/clothing-kids-wear");
  assert.equal(getChildCategoryHref("clothing", { id: "kids" }), "/c/clothing/kids");
  assert.equal(getChildCategoryHref("kitchen-appliances", {
    id: "cooker", handle: "kitchen-appliances-pressure-cooker",
  }), PRESSURE_COOKER_CANONICAL_PATH);
});

test("category sitemap paths encode ampersands in every dynamic segment", () => {
  assert.equal(
    categorySitemapPath(["computer-&-mobile-accessories", "mouse-&-keyboard"]),
    "/c/computer-%26-mobile-accessories/mouse-%26-keyboard",
  );
});

test("category sitemap paths keep segment boundaries intact", () => {
  assert.equal(
    categorySitemapPath(["kitchen-appliances", "pressure-cooker"]),
    "/c/kitchen-appliances/pressure-cooker",
  );
});

test("pressure-cooker aliases consolidate on the working nested category URL", () => {
  assert.equal(
    PRESSURE_COOKER_CANONICAL_PATH,
    "/c/kitchen-appliances/kitchen-appliances-pressure-cooker",
  );
  assert.equal(PRESSURE_COOKER_LEGACY_PATHS.length, 4);
  assert.equal(
    PRESSURE_COOKER_LEGACY_PATHS.some(
      (legacyPath) => legacyPath === PRESSURE_COOKER_CANONICAL_PATH,
    ),
    false,
  );
  assert.deepEqual(
    pressureCookerRedirectRows.map(({ statusCode, destination }) => ({
      statusCode,
      destination,
    })),
    PRESSURE_COOKER_LEGACY_PATHS.map(() => ({
      statusCode: 301,
      destination: PRESSURE_COOKER_CANONICAL_PATH,
    })),
  );
});
