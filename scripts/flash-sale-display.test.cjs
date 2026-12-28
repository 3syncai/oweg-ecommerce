const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
function load(file, mocks = {}, clock = Date) {
  const module = { exports: {} }
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  vm.runInNewContext(js, { module, exports: module.exports, Date: clock, URL, URLSearchParams, console: {log(){},warn(){},error(){}}, process: {env:{MEDUSA_BACKEND_URL:'https://backend.example'}},
    require: name => name in mocks ? mocks[name] : name === 'next/cache' ? {
      unstable_cache: callback => {
        const entries = new Map()
        return async key => {
          if (!entries.has(key)) entries.set(key, await callback(key))
          return entries.get(key)
        }
      },
    } : require(name) }, { filename: file })
  return module.exports
}
const display = load('src/lib/flash-sale-display.ts')

test('seller flash price must improve regular price and beat or match stocked comparable offers', () => {
  const {evaluateFlashOffer} = load('my-medusa-store/src/lib/flash-sale-eligibility.ts', {'./vendor-offer-routing':{},'./storefront-shipping':load('my-medusa-store/src/lib/storefront-shipping.ts')})
  const mumbai = {variant_id:'m',product_id:'pm',store_name:'Mumbai',prices:[851],available:20}
  const bihar = {variant_id:'b',product_id:'pb',store_name:'Bihar',prices:[750],available:2}
  const sale = {product_id:'pm',variant_id:'m',original_price:851,flash_sale_price:851}
  const assess = (price, quantity=1) => evaluateFlashOffer({...sale,flash_sale_price:price},[mumbai,bihar],quantity)
  assert.match(assess(851).reason,/regular price.*Bihar/)
  assert.match(assess(800).reason,/Bihar/)
  assert.equal(assess(800,3).reason,'')
  assert.match(evaluateFlashOffer({...sale,flash_sale_price:990,original_price:1020},[{...mumbai,prices:[1020]}]).reason,/shipping/)
  assert.equal(assess(750).reason,'')
  assert.equal(assess(729).reason,'')
  assert.match(assess(729,21).reason,/unavailable/)
  assert.match(evaluateFlashOffer({...sale,product_id:'pb'},[mumbai,bihar]).reason,/unavailable/)
})
test('countdown splits 24+ hours into days and never shows invalid or negative numbers', () => {
  for (const [ms, expected] of [[(49*3600+125)*1000, [2,1,2,5]], [86400000,[1,0,0,0]], [86399000,[0,23,59,59]], [0,[0,0,0,0]],[-1,[0,0,0,0]],[NaN,[0,0,0,0]]]) {
    assert.deepEqual(Object.values(display.flashSaleCountdown(ms)), expected)
  }
  assert.deepEqual(Array.from(display.flashSaleTimerUnits(display.flashSaleCountdown(90000000)), u=>u.label), ['Days','Hours','Minutes','Seconds'])
  assert.equal(display.flashSaleTimerUnits(display.flashSaleCountdown(3600000)).length, 3)
})
const sale = { active:true, flash_sale:{ title:'  Weekend Kitchen Deals  ', expires_at:'2099-01-01',item_count:73,time_remaining_ms:90000000 },
  products:Array.from({length:73},(_,i)=>({id:'product-'+i,title:'Product '+i,thumbnail:'/placeholder-product.png',variant_id:'variant-'+i,flash_sale_price:'900.00',original_price:'1000.00'})) }
const showcase = load('src/components/flash-sale/FlashSaleSection.tsx', {
  'lucide-react':{ChevronLeft:()=>null,ChevronRight:()=>null,Zap:()=>null,ArrowRight:()=>null,Heart:()=>null,ImageOff:()=>null},
  '@/lib/flash-sale-display':display,
  'next/link':({children,href,...props})=>React.createElement('a',{...props,href,prefetch:undefined},children),
  'next/image':({src,alt})=>React.createElement('img',{src,alt}),
  '@/components/modules/ProductThumbnail':{ProductThumbnail:({src,alt})=>React.createElement('img',{src,alt})},
  '@/contexts/AuthProvider':{useAuth:()=>({customer:null})},
  '@/components/ui/WishlistHeartButton':{WishlistHeartButton:()=>null},
  '@/components/modules/RailEdgeArrows':{RailEdgeArrows:()=>null},
  '@/components/modules/ProductLink':{ProductLink:({children,href})=>React.createElement('a',{href},children)},
  '@/components/modules/ProductCardQuickActions':{ProductCardQuickActions:({variantId})=>React.createElement('button',{'data-variant':variantId},'Add to Cart')},
  './FlashSaleSection.module.css':new Proxy({}, {get:(_,key)=>String(key)}),
})
test('homepage uses the admin title, a real all-deals link and a four-part long countdown', () => {
  const html=renderToStaticMarkup(React.createElement(showcase.FlashSaleShowcase,{data:sale,timeRemaining:display.flashSaleCountdown(90000000)}))
  assert.match(html, /<h2>Weekend Kitchen Deals<\/h2>/)
  assert.match(html, /href="\/flash-sale"/)
  assert.match(html, /<span>Days<\/span>/)
  assert.match(html, /1 days, 1 hours, 0 minutes, 0 seconds remaining/)
  assert.match(html, /data-variant="variant-0"/)
  assert.match(html, /10% OFF/)
})
test('all-deals view renders every card in a grid with existing prices and variant actions', () => {
  const html=renderToStaticMarkup(React.createElement(showcase.FlashSaleShowcase,{data:sale,timeRemaining:display.flashSaleCountdown(3600000),view:'all'}))
  assert.equal((html.match(/<article/g)||[]).length,73)
  assert.match(html, /aria-label="All flash sale products"/)
  assert.match(html, /<h1>Weekend Kitchen Deals<\/h1>/)
  assert.match(html, /data-variant="variant-72"/)
  assert.doesNotMatch(html, /Scroll flash sale|<span>Days<\/span>/)
})
test('legacy titles fall back and HTML in a title remains escaped text', () => {
  assert.equal(display.flashSaleTitle(null),'Featured deals')
  const html=renderToStaticMarkup(React.createElement(showcase.FlashSaleShowcase,{data:{...sale,products:[],flash_sale:{...sale.flash_sale,title:'<script>bad</script>'}},timeRemaining:display.flashSaleCountdown(1000)}))
  assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>/)
})
test('full stock checks span multiple bounded lookups, while homepage remains capped', async () => {
  const batches=[]
  const {inStockHomeFlashSale}=load('src/lib/home-flash-sale.ts',{'./medusa':{fetchProductsByIds:async ids=>{batches.push(ids);return ids.map(id=>({variants:[{id:'v-'+id,inventory_quantity:id==='p-70'?0:2}]}))}}})
  const products=Array.from({length:133},(_,i)=>({id:'p-'+i,variant_id:'v-p-'+i,flash_sale_price:100}))
  const all=await inStockHomeFlashSale({active:true,products,flash_sale:{title:'Real title'}},{all:true})
  assert.deepEqual(batches.map(b=>b.length),[60,60,13])
  assert.equal(all.products.length,132)
  assert.equal(all.products.at(-1).id,'p-132')
  assert.equal(all.products.some(p=>p.id==='p-70'),false)
  assert.equal(all.flash_sale.title,'Real title')
  batches.length=0
  assert.equal((await inStockHomeFlashSale({active:true,products})).products.length,60)
})
const titleRules=load('my-medusa-store/src/lib/flash-sale-title.ts')
test('campaign title is trimmed, optional and bounded before persistence', () => {
  assert.equal(titleRules.normalizeFlashSaleTitle(' Summer sale '),'Summer sale')
  assert.equal(titleRules.normalizeFlashSaleTitle('  '),null)
  assert.equal(titleRules.normalizeFlashSaleTitle(undefined),null)
  assert.throws(()=>titleRules.normalizeFlashSaleTitle(123),/must be text/)
  assert.throws(()=>titleRules.normalizeFlashSaleTitle('x'.repeat(121)),/120/)
})
test('batch persistence retains the campaign title and complete listing reads paginate', async () => {
  const {default:Service}=load('my-medusa-store/src/modules/flash-sale/service.ts',{
    '@medusajs/framework/utils':{MedusaService:()=>class {async createFlashSaleItems(items){return items}},
      MedusaError:class extends Error{},Modules:{}},
    './models/flash-sale-item':{},'../../lib/flash-sale-title':titleRules,
  })
  const service=new Service()
  const rows=await service.createFlashSaleItemsBatch([{product_id:'p',variant_id:'v',flash_sale_price:90,original_price:100,expires_at:'2099-01-01',title:' Summer '}])
  assert.equal(rows[0].title,'Summer')
  assert.equal(rows[0].flash_sale_price,90)
  const calls=[]
  service.listFlashSaleItems=async(_,config)=>{calls.push(config);return Array.from({length:235},(_,id)=>({id})).slice(config.skip,config.skip+config.take)}
  assert.equal((await service.getAllFlashSaleItems()).length,235)
  assert.deepEqual(calls.map(c=>c.skip),[0,100,200])
})
test('migration adds an optional field without rewriting or deleting existing sale data', () => {
  const migration=fs.readFileSync(path.join('my-medusa-store/src/modules/flash-sale/migrations/Migration20261031120000.ts'),'utf8')
  const up=migration.split('async down')[0]
  assert.match(up,/add column if not exists "title" text null/)
  assert.doesNotMatch(up,/drop|delete|update /i)
})
test('admin save forwards its validated title without changing prices or variants', async () => {
  let saved
  const route=load('my-medusa-store/src/api/admin/flash-sale/route.ts',{
    '../../../lib/simple-rate-limit':{checkRateLimit:()=>({allowed:true})},
    '@medusajs/framework/utils':{Modules:{PRODUCT:'product'}},pg:{Client:class{}},
    '../../../modules/flash-sale/service':{},'../../../modules/flash-sale':{FLASH_SALE_MODULE:'flash'},
    '../../../lib/flash-sale-title':titleRules,
    '../../../lib/flash-sale-eligibility':{assessFlashSales: async items=>items.map(item=>({...item,regular:100,reason:''}))},
  })
  const service={getAllFlashSaleItems:async()=>[],createFlashSaleItemsBatch:async items=>{saved=items;return items}}
  const res={code:200,status(code){this.code=code;return this},json(value){return {status:this.code,...value}}}
  const item={product_id:'p',variant_id:'v',flash_sale_price:90,original_price:100,expires_at:'2099-01-01'}
  const result=await route.POST({body:{title:' Weekend deals ',items:[item]},scope:{resolve:name=>name==='flash'?service:{}}},res)
  assert.equal(result.status,200)
  assert.equal(saved[0].title,'Weekend deals')
  assert.equal(saved[0].variant_id,'v')
  assert.equal(saved[0].flash_sale_price,90)
  saved=undefined
  const invalid=await route.POST({body:{title:'x'.repeat(121),items:[item]},scope:{resolve:()=>service}},res)
  assert.equal(invalid.status,400)
  assert.equal(saved,undefined)
})
test('publication validates the complete batch against seller prices before saving', async () => {
  const groups = new Map([['m',[
    {product_id:'pm',variant_id:'m',prices:[851],available:20,store_name:'Mumbai'},
    {product_id:'pb',variant_id:'b',prices:[750],available:2,store_name:'Bihar'}
  ]]])
  const rules = load('my-medusa-store/src/lib/flash-sale-eligibility.ts',{
    './vendor-offer-routing':{offersByVariant:async()=>groups}, './storefront-shipping':load('my-medusa-store/src/lib/storefront-shipping.ts')
  })
  let saved
  const service = {getAllFlashSaleItems:async()=>[],createFlashSaleItemsBatch:async items=>{saved=items;return items}}
  const route = load('my-medusa-store/src/api/admin/flash-sale/route.ts',{
    '../../../lib/simple-rate-limit':{checkRateLimit:()=>({allowed:true})},
    '@medusajs/framework/utils':{Modules:{}},'../../../modules/flash-sale':{FLASH_SALE_MODULE:'flash'},
    '../../../lib/flash-sale-title':titleRules,'../../../lib/flash-sale-eligibility':rules,
  })
  const res={code:200,status(code){this.code=code;return this},json(payload){return {status:this.code,...payload}}}
  const offer=price=>({product_id:'pm',variant_id:'m',original_price:1692,flash_sale_price:price,expires_at:'2099-01-01'})
  const publish=items=>route.POST({body:{items},scope:{resolve:()=>service}},res)
  assert.match((await publish([offer(729),offer(851)])).message,/Bihar/)
  assert.equal(saved,undefined)
  await publish([offer(729)])
  assert.equal(saved[0].original_price,851)
  assert.equal(saved[0].flash_sale_price,729)
  groups.get('m')[0].recent_regular=720
  assert.match((await publish([offer(729)])).message,/regular price/)
})
test('all-deals API uses an independent cache and requests the complete upstream catalogue', async () => {
  const calls=[],filters=[]
  const cache=load('src/lib/flash-sale-cache.ts')
  const server=load('src/lib/flash-sale-server.ts',{
    axios:{get:async url=>{calls.push(url);return {data:{active:true,products:[]}}}},
    '@/lib/flash-sale-cache':cache,
    '@/lib/home-flash-sale':{inStockHomeFlashSale:async(data,options)=>{filters.push(options);return data}},
  })
  const route=load('src/app/api/medusa/flash-sale/products/route.ts',{
    'next/server':{NextResponse:{json:(data,options)=>({data,...options})}},
    '@/lib/flash-sale-server':server, '@/lib/flash-sale-cache':cache,
  })
  for(const query of ['in_stock=1','in_stock=1&all=1','in_stock=1&all=1']) {
    await route.GET({nextUrl:new URL('https://shop.example/api/medusa/flash-sale/products?'+query)})
  }
  assert.deepEqual(calls,['https://backend.example/store/flash-sale/products','https://backend.example/store/flash-sale/products?all=1'])
  assert.deepEqual(filters.map(f=>f.all),[false,true,true])
})
test('full store response includes the saved heading and all published deals across batches', async () => {
  const expiry='2099-01-01T00:00:00.000Z'
  const items=Array.from({length:75},(_,i)=>({id:'sale-'+i,product_id:'p-'+i,variant_id:'v-'+i,title:'Weekend Deals',flash_sale_price:'90.00',original_price:'100.00',expires_at:expiry}))
  const batches=[]
  const route=load('my-medusa-store/src/api/store/flash-sale/products/route.ts',{
    '@medusajs/framework/utils':{Modules:{PRODUCT:'product'}},
    '../../../../lib/flash-sale-eligibility':{assessFlashSales: async items=>items.map(item=>({...item,regular:100,reason:''}))},
    '../../../../modules/flash-sale/service':{},'../../../../modules/flash-sale':{FLASH_SALE_MODULE:'flash'},
  })
  const service={getAllFlashSaleItems:async()=>items}
  const catalog={listProducts:async(filter,config)=>{
    batches.push(filter.id.length);assert.equal(config.take,60);assert.equal(filter.status[0],'published')
    return filter.id.filter(id=>id!=='p-74').map(id=>({id,title:id,status:'published'}))
  }}
  const result=await route.GET({query:{all:'1'},scope:{resolve:name=>name==='flash'?service:catalog}},{json:value=>value})
  assert.deepEqual(batches,[60,15])
  assert.equal(result.products.length,74)
  assert.equal(result.flash_sale.title,'Weekend Deals')
  assert.equal(result.products[0].flash_sale.title,'Weekend Deals')
  assert.equal(result.products[0].flash_sale_price,90)
  assert.equal(result.products.at(-1).id,'p-73')

  // An untitled deal expires first, but the next named deal supplies the heading.
  items[0].title = null
  items[0].expires_at = '2098-01-01T00:00:00.000Z'
  items[1].title = '  Kitchen Deals  '
  items[1].expires_at = '2098-06-01T00:00:00.000Z'
  items[1].flash_sale_price = '95.00'
  const list = () => route.GET({query:{all:'1'},scope:{resolve:name=>name==='flash'?service:catalog}},{json:value=>value})
  const mixed = await list()
  assert.equal(mixed.flash_sale.title, 'Kitchen Deals')
  assert.equal(mixed.flash_sale.expires_at, items[0].expires_at)
  assert.equal(mixed.flash_sale.time_remaining_ms, mixed.products[0].flash_sale.time_remaining_ms)
  assert.equal(mixed.products[0].flash_sale.title, null)
  assert.equal(mixed.products[0].flash_sale_price, 90)
  assert.equal(mixed.products.at(-1).id, 'p-1')

  for (const item of items) item.title = '  '
  items.at(-1).title = 'Unpublished deal'
  const untitled = await list()
  assert.equal(display.flashSaleTitle(untitled.flash_sale.title), 'Featured deals')
})

test('overlapping featured deals requests share stock validation within the same cache window', async () => {
  let reads=0, checks=0
  let now = 30_000
  class Clock extends Date { static now() { return now } }
  const server=load('src/lib/flash-sale-server.ts',{
    axios:{get:async()=>{reads++;return{data:{active:true,products:[]}}}},
    '@/lib/flash-sale-cache':load('src/lib/flash-sale-cache.ts'),
    '@/lib/home-flash-sale':{inStockHomeFlashSale:async data=>{checks++;await new Promise(resolve=>setTimeout(resolve,5));return data}},
  }, Clock)
  await Promise.all(Array.from({length:20},()=>server.loadFlashSale({homeOnly:true})))
  assert.equal(reads,1);assert.equal(checks,1)
  await server.loadFlashSale({homeOnly:true})
  assert.equal(reads,1);assert.equal(checks,1)
  now += 15_000
  await server.loadFlashSale({homeOnly:true})
  assert.equal(reads,2);assert.equal(checks,2)
})

test('CDN freshness cannot outlast the featured window or sale expiry', () => {
  const { flashSaleCacheSeconds, currentFlashSale } = load('src/lib/flash-sale-cache.ts')
  const payload = { active: true, products: [{ id: 'p' }], cache_until: 45_000,
    flash_sale: { expires_at: new Date(43_000).toISOString() } }
  assert.equal(flashSaleCacheSeconds(payload, 41_000), 2)
  assert.equal(flashSaleCacheSeconds({ ...payload, flash_sale: null }, 44_000), 1)
  assert.equal(currentFlashSale(payload, 43_000).products.length, 0)
})

test('batch publish returns every invalid row and writes only after all are corrected', async () => {
  let allowed=true;
  const route = load('my-medusa-store/src/api/admin/flash-sale/route.ts',{
    '@medusajs/framework/utils':{}, '../../../modules/flash-sale':{}, '../../../lib/simple-rate-limit':{checkRateLimit:()=>({allowed,retryAfterSec:5})},
    '../../../lib/flash-sale-title':{normalizeFlashSaleTitle:()=>null},
    '../../../lib/flash-sale-eligibility':{assessFlashSales:async rows=>rows.map(row=>({...row,
      regular:100, seller:row.variant_id, reason:row.flash_sale_price>=100?'Reduce the price.':''}))}
  });
  let writes=0;
  const service={getAllFlashSaleItems:async()=>[],createFlashSaleItemsBatch:async rows=>{writes++;return rows}};
  const items=[99,105,100].map((price,i)=>({variant_id:'v'+i,product_id:'p'+i,flash_sale_price:price,expires_at:'2099-01-01'}));
  const req={auth_context:{actor_id:"admin"},body:{items},scope:{resolve:()=>service}};
  const res={set(k,v){this[k]=v;return this},status(n){this.code=n;return this},json(body){return body}};
  const rejected=await route.POST(req,res);
  assert.equal(res.code,400);assert.equal(writes,0);assert.deepEqual(Array.from(rejected.issues,i=>i.variant_id),['v1','v2']);
  items[1].flash_sale_price=90;items[2].flash_sale_price=80;
  assert.equal((await route.POST(req,res)).flash_sale_items.length,3);assert.equal(writes,1);
  allowed=false;await route.POST(req,res);assert.equal(res.code,429);assert.equal(res["Retry-After"],"5");assert.equal(writes,1);
});
