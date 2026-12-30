const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')
const { JSDOM } = require('jsdom')
const React = require('react')
const { act } = React

test('discovery reveals cached rows on demand and warms only the next batch', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const previousWindow = global.window, previousDocument = global.document
  global.window = dom.window
  global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const observers = [], calls = []
  class Observer {
    constructor(callback) { this.callback = callback; this.closed = false; observers.push(this) }
    observe(element) { this.element = element }
    disconnect() { this.closed = true }
    emit(visible) { if (!this.closed) this.callback([{ isIntersecting: visible }]) }
  }
  dom.window.IntersectionObserver = Observer
  const query = {
    data: { pages: [{ products: Array.from({ length: 60 }, (_, id) => ({ id, inventory_quantity: 1 })), nextOffset: 60 }] },
    hasNextPage: true, isFetching: false, isError: false, isPending: false,
    fetchNextPage: async options => {
      calls.push(options)
      query.isError = false
      query.isFetching = true
    },
  }
  const context = { exports: {}, window: dom.window, getComputedStyle: () => ({ gridTemplateColumns: "1fr 1fr" }), IntersectionObserver: Observer, require: name => {
    if (name === '@/lib/home-discovery-rows') {
      const exports = {}
      const file = path.join(__dirname, '../src/lib/home-discovery-rows.ts')
      vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      }).outputText, { exports })
      return exports
    }
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return require('react/jsx-runtime')
    if (name === '@tanstack/react-query') return { useInfiniteQuery: () => query }
    if (name === 'lucide-react') return { Loader2: () => null, ChevronDown: () => null }
    if (name === '@/components/modules/ProductCard') return { ProductCard: ({ id, warmImage }) => React.createElement('article', { 'data-warm': warmImage }, id) }
    if (name === './HomePage.module.css') return { default: { discoveryPeek: 'peek', discoveryBuffer: 'buffer' }, __esModule: true }
    throw new Error(`Unexpected import: ${name}`)
  } }
  const file = path.join(__dirname, '../src/app/home/HomeDiscovery.tsx')
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, context)
  const { createRoot } = require('react-dom/client')
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  const render = () => root.render(React.createElement(context.exports.default, { excludeIds: [] }))
  try {
    await act(async () => render())
    assert.equal(calls.length, 0)
    await act(async () => observers[0].emit(true))
    const visible = () => host.querySelectorAll('div:not([inert]) > article').length
    const click = () => act(async () => host.querySelector('button').click())
    assert.equal(visible(), 20)
    assert.equal(host.querySelectorAll('.peek[inert]').length, 2)
    assert.equal(host.querySelectorAll('.buffer[inert]').length, 18)
    assert.equal(host.querySelectorAll('[data-warm="true"]').length, 20)
    assert.equal(host.querySelectorAll('article').length, 40)
    assert.equal(host.querySelector('button').textContent, 'Load more')
    assert.equal(calls.length, 0)
    await click()
    assert.equal(visible(), 40)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].cancelRefetch, false)
    query.isFetching = true
    await act(async () => render())
    await click()
    assert.equal(visible(), 60)
    assert.equal(calls.length, 1)
    await click()
    assert.equal(visible(), 60)
    assert.equal(calls.length, 1)
    assert.equal(host.querySelector('button').disabled, true)
    query.isFetching = false; query.isError = true
    await act(async () => render())
    assert.equal(host.textContent.includes('Try again'), true)
    await click()
    assert.equal(calls.length, 2)
    query.data = { pages: [...query.data.pages, { products: [
      { id: 59, inventory_quantity: 1 }, { id: 60, inventory_quantity: 0 },
      { id: 61, inventory_quantity: 1 }, { id: 62, inventory_quantity: 1 },
    ], nextOffset: null }] }
    query.isFetching = false; query.hasNextPage = false
    await act(async () => render())
    assert.equal(visible(), 62)
    assert.equal(host.querySelector('button'), null)
    assert.equal(host.querySelectorAll('[inert]').length, 0)
    assert.equal(observers.every(observer => observer.closed), true)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    global.window = previousWindow; global.document = previousDocument
    delete global.IS_REACT_ACT_ENVIRONMENT
  }
})
