const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = new URL(process.env.STOREFRONT_QA_URL || 'http://localhost:3000');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'QA must target localhost');

async function coldLaunch(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 754 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.splashEvents = [];
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          SplashScreen: {
            async hide() {
              window.splashEvents.push({
                header: Boolean(document.documentElement.dataset.owegScrollChrome),
                dock: Boolean(document.querySelector('[data-oweg-mobile-dock="interactive"]')),
              });
            },
          },
        },
      };
    });

    let releaseScripts;
    const scriptsReady = new Promise(resolve => { releaseScripts = resolve; });
    await page.route('**/*', async route => {
      if (route.request().resourceType() === 'script') await scriptsReady;
      await route.continue();
    });

    try {
      await page.goto(base.href, { waitUntil: 'commit', timeout: 60_000 });
      const dock = page.getByRole('navigation', { name: 'Primary' });
      const header = page.locator('header[data-mobile-home="true"]');
      await header.waitFor();
      assert.equal(await dock.getByRole('link', { name: 'Cart', exact: true }).getAttribute('href'), '/cart');
      assert.equal(await dock.getByRole('link', { name: 'Categories', exact: true }).getAttribute('href'), '/#home-categories');
      assert.equal(await page.locator('[data-oweg-mobile-dock="interactive"]').count(), 0);

      await page.waitForFunction(() => document.documentElement.scrollHeight > innerHeight + 480);
      await page.evaluate(() => window.scrollTo({ top: 480, behavior: 'instant' }));
      releaseScripts();

      await page.waitForFunction(() => document.querySelector('header[data-mobile-home="true"]')?.dataset.scrollHidden === 'true');
      await dock.getByRole('button', { name: 'Cart', exact: true }).waitFor();
      await page.waitForFunction(() => window.splashEvents.length > 0);
      assert.deepEqual(await page.evaluate(() => window.splashEvents), [{ header: true, dock: true }]);

      await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }));
      await page.waitForFunction(() => document.querySelector('header[data-mobile-home="true"]')?.dataset.scrollHidden === 'false');
      await dock.getByRole('button', { name: 'Cart', exact: true }).click();
      await page.waitForURL(new URL('/cart', base).href);
      await dock.getByRole('button', { name: 'Home', exact: true }).press('Enter');
      await page.waitForURL(base.href);
      await page.evaluate(() => window.scrollTo({ top: 480, behavior: 'instant' }));
      await page.waitForFunction(() => document.querySelector('header[data-mobile-home="true"]')?.dataset.scrollHidden === 'true');
      console.log(`PASS ${width}px initial navigation, first scroll, splash readiness and return home`);
    } finally {
      releaseScripts();
    }
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const width of [390, 538]) await coldLaunch(browser, width);
    const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await desktop.goto(base.href);
    await desktop.locator('header').first().waitFor();
    assert.equal(await desktop.getByRole('navigation', { name: 'Primary' }).isVisible(), false);
    console.log('PASS desktop header and mobile dock visibility');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
