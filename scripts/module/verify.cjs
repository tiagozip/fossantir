const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
(async () => {
 const browser = await chromium.launch();
 try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://localhost:5510/workspace/module');
  await page.waitForTimeout(10000);
  console.log('home', (await page.locator('body').innerText()).slice(-1800), errors);
  const result = await page.evaluate(async () => {
   const call = async (path, method, body) => (await fetch(`/carbon-server/api${path}`, {method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)})).json();
   const created = await call('/modules/v2', 'POST', {defaultName:'Port verification', parentFolderRid:'ri.compass.main.folder.proj-demo'});
   const m = created.module;
   const saved = await call(`/modules/v4/${m.rid}`, 'PUT', {definition:m.definition,metadata:{...m.metadata,title:{type:'static',static:'Port saved'}},expectedVersion:m.metadata.version});
   const read = await call(`/modules/v2/${m.rid}/versions-latest`, 'POST', {});
   return {rid:m.rid,saved,title:read.module.metadata.title,version:read.module.metadata.version};
  });
  console.log('save', JSON.stringify(result));
  if (process.env.VERIFY_PORT) {
   assert.equal(result.saved.success.moduleVersion, '0.0.2');
   assert.equal(result.title.static, 'Port saved');
   assert.equal(result.version, '0.0.2');
  }
  await page.goto(`http://localhost:5510/workspace/module/view/latest/${result.rid}`);
  await page.waitForTimeout(10000);
  const text = await page.locator('body').innerText();
  console.log('view', text.slice(-2200), errors);
  if (process.env.VERIFY_PORT) {
   assert.ok(text.includes('v0.0.2'));
   assert.deepEqual(errors.filter(error => !error.includes('Permissions policy violation: unload')), []);
  }
 } finally { await browser.close(); }
})();
