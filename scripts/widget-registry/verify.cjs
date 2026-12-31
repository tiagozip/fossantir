const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const { capToken } = require('../cap-token.cjs');
(async () => {
 const browser = await chromium.launch();
 try {
  const page = await browser.newPage();
  
  await page.goto('http://localhost:5510/login');
  
  const token = await capToken('http://localhost:5510');
  await page.evaluate(async (capToken) => {
    const res = await fetch('/login/password', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ capToken, username: 'admin', password: 'password123' })
    });
    if (!res.ok) throw new Error('Login failed: ' + await res.text());
  }, token);
  
  await page.goto('http://localhost:5510/workspace/compass');
  await page.waitForTimeout(1000);

  const result = await page.evaluate(async () => {
   const call = async (path, method, body) => (await fetch(`/widget-registry/api${path}`, {method, headers: {'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : undefined})).json();
   
   const rids = { widget: 'ri.widget-registry.main.widget.123', sandbox: null };
   
   const registerRes = await call('/widgets/register', 'POST', {
     rid: rids.widget,
     displayName: 'Test Widget',
     version: '1.0.0',
     widgetSetRid: 'ri.widget-registry.main.widget-set.abc',
     createdAt: new Date().toISOString(),
     widgets: [{ id: 'w1', displayName: 'W1', type: 'custom' }]
   });
   
   const listRes = await call('/widgets', 'GET');
   const manifestRes = await call(`/widgets/${rids.widget}/manifest`, 'GET');
   
   const sandboxRes = await call('/sandboxes/v4', 'POST', { widgetSetRid: 'test', widgetsOrigin: 'http://localhost:5173' });
   rids.sandbox = sandboxRes.sandboxRid;
   
   const getSandboxRes = await call(`/sandboxes/v4/${rids.sandbox}`, 'GET');
   
   await fetch(`/widget-registry/api/sandboxes/v4/${rids.sandbox}`, {method: 'DELETE'});
   const getDeletedSandboxRes = await fetch(`/widget-registry/api/sandboxes/v4/${rids.sandbox}`);
   
   const tokenRes = await call(`/scope/${rids.sandbox}/token`, 'POST', {});
   
   return {
     registerRes, listRes, manifestRes, sandboxRes, getSandboxRes, deletedStatus: getDeletedSandboxRes.status, tokenRes
   };
  });
  
  console.log('Result:', JSON.stringify(result, null, 2));
  assert.equal(result.registerRes.success, true);
  assert.equal(result.listRes.widgets.length, 1);
  assert.equal(result.manifestRes.rid, 'ri.widget-registry.main.widget.123');
  assert.ok(result.sandboxRes.sandboxRid);
  assert.equal(result.getSandboxRes.sandboxRid, result.sandboxRes.sandboxRid);
  assert.equal(result.deletedStatus, 404);
  assert.equal(result.tokenRes.type, 'success');
  console.log('All widget-registry tests passed!');
 } finally { await browser.close(); }
})();
