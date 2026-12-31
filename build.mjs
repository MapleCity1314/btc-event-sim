import fs from 'fs';
const r = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const js = s => s.replace(/<\/script/g, '<\\/script').replace(/\/\/# sourceMappingURL.*$/m, '');
let h = r('src/index.html');
for (const [k, v] of [['/*CSS*/', r('src/style.css')], ['/*LIB*/', js(r('node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js'))], ['/*ENGINE*/', js(r('src/engine.js'))], ['/*FEED*/', js(r('src/feed.js'))], ['/*FLOW*/', js(r('src/flow.js'))], ['/*CHART*/', js(r('src/chart.js'))], ['/*EDGE*/', js(r('src/edge.js'))], ['/*APP*/', js(r('src/app.js'))]]) h = h.replace(k, () => v);
fs.writeFileSync(new URL('index.html', import.meta.url), h);
