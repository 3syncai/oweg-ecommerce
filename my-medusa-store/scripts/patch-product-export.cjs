const fs = require("node:fs")
const path = require("node:path")

// Keep the original CSV route and attach Excel to the existing Products action.
// These are the three dashboard entry points supported by patch-product-list.
module.exports = function patchProductExport(dashboard, chunk) {
  const source = "src/routes/products/product-list/components/product-list-table"
  const changes = []
  for (const relative of ["dist/" + chunk, "dist/app.js",
    source + "/product-list-table.tsx", source + "/configurable-product-list-table.tsx"]) {
    const file = path.join(dashboard, relative)
    let text = fs.readFileSync(file, "utf8")
    const cjs = relative.endsWith(".js")
    const tsx = relative.endsWith(".tsx")
    const hook = cjs ? 'require("./oweg-product-list.cjs").useProductExport' : "useProductExport"
    const use = "const owegExportActions = " + hook + "(location.search)"
    const before = text
    if (text.includes("const owegExportActions =")) {
      const replaced = text.replace(use + ';\n    const isViewConfigEnabled = useFeatureFlag("view_configurations")',
        'const isViewConfigEnabled = useFeatureFlag("view_configurations");\n    ' +
        use.replace("location.search)", "location.search, !isViewConfigEnabled)"))
      if (text !== replaced) changes.push([file, replaced])
      continue
    }
    if (!tsx || relative.includes("configurable-")) {
      const pattern = /\{ label: t\d*\("actions\.export"\), to: `export\$\{location\.search\}` \}/g
      const matches = [...text.matchAll(pattern)]
      if (matches.length !== 1) throw new Error("Review configurable product export in " + file)
      const anchor = text.lastIndexOf("const adapter = useProductTableAdapter()", matches[0].index)
      if (anchor < 0) throw new Error("Product adapter not found in " + file)
      text = text.replace(pattern, '...owegExportActions, { label: "CSV", to: `export${location.search}` }')
      text = text.slice(0, anchor) + use + ";\n    " + text.slice(anchor)
    }
    if (!relative.includes("configurable-")) {
      const anchor = "const isViewConfigEnabled = useFeatureFlag(\"view_configurations\")"
      const at = text.indexOf(anchor, text.indexOf("ProductListTable = () =>"))
      if (at < 0) throw new Error("Product list hook location not found in " + file)
      const end = at + anchor.length
      text = text.slice(0, end) + ";\n    " +
        use.replace("location.search)", "location.search, !isViewConfigEnabled)") + text.slice(end)
      if (tsx) {
        const button = /<Button size="small" variant="secondary" asChild>\s*<Link to=\{`export\$\{location\.search\}`\}>\{t\("actions.export"\)\}<\/Link>\s*<\/Button>/
        if (!button.test(text)) throw new Error("Product export source button not found")
        text = text.replace(button, `{owegExportActions.map(action => (
            <Button key={action.label} size="small" variant="secondary" disabled={action.disabled} onClick={action.onClick}>{action.label}</Button>
          ))}
          <Button size="small" variant="secondary" asChild>
            <Link to={` + "`export${location.search}`" + `}>CSV</Link>
          </Button>`)
      } else {
        const pattern = /^(\s*).*? (\S+|\(0, [^)]*\.jsx\))\((\S*Button), \{ size: "small", variant: "secondary", asChild: true, children: .*?to: `export\$\{location\.search\}`, children: t\d*\("actions.export"\).*?$/m
        const match = text.match(pattern)
        if (!match) throw new Error("Product export bundle button not found in " + file)
        const [, indent, jsx, button] = match
        const action = `...owegExportActions.map(action => ${jsx}(${button}, { size: "small", variant: "secondary", disabled: action.disabled, onClick: action.onClick, children: action.label }, action.label)),`
        text = text.replace(pattern, indent + action + "\n" + match[0].replace(/t\d*\("actions.export"\)/, '"CSV"'))
      }
    }
    if (before === text) throw new Error("Product export patch did not apply to " + file)
    if (!cjs) text += '\nimport { useProductExport } from "' + (tsx ? "../../../../../oweg-product-list" : "./oweg-product-list.mjs") + '";\n'
    changes.push([file, text])
  }
  for (const [file, text] of changes) fs.writeFileSync(file, text)
}
