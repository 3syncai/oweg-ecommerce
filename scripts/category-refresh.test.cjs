const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, mocks, globals = {}) {
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, URL, ...globals, require: name => mocks[name] });
  return module.exports;
}

test('direct and saved category links show the same children and include their products', async () => {
  const sleep = { id: 'sleep', handle: 'sleep-wear' };
  const kids = { id: 'kids', handle: 'clothing-kids-wear', category_children: [sleep] };
  const clothing = { id: 'clothing', handle: 'clothing', category_children: [kids] };
  const page = load('src/app/c/[category]/[[...subcategory]]/page.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    './CategoryPageClient': { CategoryPageClient: () => null },
    '@/lib/medusa': {
      findCategoryByTitleOrHandle: async handle => [clothing, kids, sleep].find(c => c.handle === handle),
    },
    '@/lib/category-listing': { buildCategoryProductsPage: async options => options },
    '@/lib/category-filters': load('src/lib/category-filters.ts', {}),
    '@/lib/product-sort': load('src/lib/product-sort.ts', {}),
  });
  const open = async (category, ...subcategory) => (await page.default({
    params: { category, subcategory },
    searchParams: { price_min: '100', sort: 'price-asc', page: '2' },
  })).props;
  const direct = await open(kids.handle);
  assert.equal(direct.category, kids);
  assert.equal(direct.initialProducts.categoryId, kids.id);
  assert.equal(direct.initialProducts.includeSubcategories, true);
  assert.equal(direct.initialProducts.priceMin, 100);
  assert.equal(direct.initialProducts.sort, 'price-asc');
  assert.equal(direct.initialProducts.offset, 20);
  assert.deepEqual(await open(clothing.handle, kids.handle), direct);
  assert.deepEqual(await open(clothing.handle, kids.id), direct);
  assert.equal((await open(clothing.handle, kids.handle, sleep.handle)).category, sleep);
});

test('an empty prefetched category is checked again before showing zero products', () => {
  const { useCategoryProducts } = load('src/hooks/useCategoryProducts.ts', {
    '@tanstack/react-query': { useQuery: options => options },
    '@/services/medusa': {},
  });
  const empty = { products: [], count: 0 };
  const populated = { products: [{ id: 'item' }], count: 1 };
  const options = useCategoryProducts('jewellery', {}, empty);
  assert.equal(options.initialData, undefined);
  assert.equal(options.placeholderData, undefined);
  assert.equal(options.staleTime({ state: { data: empty } }), 0);
  assert.equal(useCategoryProducts('jewellery', {}, populated).initialData, populated);
  assert.equal(options.staleTime({ state: { data: populated } }), 300000);
});

test('failed category reads cannot become a cached empty catalogue', async () => {
  const medusa = load('src/lib/medusa.ts', {
    '../../my-medusa-store/src/shared/featured-products': {},
    './price-lists': {},
    './catalog-product-group': {},
    './catalog-sku': {},
    './stock-availability': {},
    './home-subcategories': { isStorefrontCategoryGroup: () => false },
    './sitemap-paths': {},
  }, {
    process: { env: { MEDUSA_BACKEND_URL: 'http://localhost:9000' } },
    URLSearchParams,
    AbortSignal,
    fetch: async () => { throw new Error('Backend unavailable'); },
  });
  await assert.rejects(medusa.fetchProductsByCategoryIds(['parent', 'child']), /Backend unavailable/);
});

test('category endpoint reads current ranks without the old upstream/CDN cache', async () => {
  let calls = 0;
  const api = load('src/app/api/medusa/categories/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, init }) } },
    '@/lib/medusa': { fetchCategories: async (...args) => { assert.equal(args.length, 0); return [{ rank: ++calls }]; } },
  });
  const first = await api.GET({ url: 'http://localhost/api/medusa/categories' });
  const second = await api.GET({ url: 'http://localhost/api/medusa/categories' });
  assert.equal(first.body.categories[0].rank, 1);
  assert.equal(second.body.categories[0].rank, 2);
  assert.equal(second.init.headers['Cache-Control'], 'no-store');
});

test('returning to storefront refreshes shared categories even while the query is fresh', async () => {
  let cache;
  const api = load('src/hooks/useStoreCategories.ts', {
    '@tanstack/react-query': { useQuery: options => options },
    '@/lib/category-rank': { sortCategoriesByRank: categories => categories },
  }, { fetch: async (_url, options) => { cache = options.cache; return { ok: true, json: async () => ({ categories: [] }) }; } });
  const options = api.useStoreCategories();
  assert.equal(options.refetchOnWindowFocus, 'always');
  await options.queryFn();
  assert.equal(cache, 'no-store');
});

test('admin default category order uses rank without losing filters or pagination', async () => {
  let query;
  const api = load('my-medusa-store/src/api/admin/product-categories/route.ts', {
    '@medusajs/framework/http': { refetchEntities: async input => { query = input; return { data: [], metadata: { count: 22, skip: 20, take: 20 } }; } },
  });
  const req = { filterableFields: { parent_category_id: null }, scope: {}, queryConfig: { fields: ['id', 'name'], pagination: { skip: 20, take: 20 } } };
  let result;
  await api.GET(req, { json: body => { result = body; } });
  assert.equal(query.pagination.order.rank, 'ASC');
  assert.equal(query.pagination.skip, 20);
  assert.equal(query.idOrFilter, req.filterableFields);
  assert.equal(result.count, 22);
  req.queryConfig.pagination.order = { name: 'DESC' };
  await api.GET(req, { json() {} });
  assert.equal(query.pagination.order.name, 'DESC');
});
