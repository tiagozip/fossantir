const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');
const { capToken } = require('../cap-token.cjs');
const base = process.env.BASE ?? 'http://localhost:6256';
const [template, ide, runFile] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [], failed = [];
  page.on('pageerror', e => errors.push(`pageerror ${e.message}`));
  page.on('console', m => m.type() === 'error' && errors.push(`console ${m.text()}`));
  page.on('requestfailed', r => failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('dialog', d => d.accept(d.defaultValue()));
  const login = await ctx.request.post(`${base}/login/password`, { data: { capToken: await capToken(base), username: 'admin', password: process.env.FOSSANTIR_ADMIN_PASSWORD }, headers: { origin: base } });
  console.log('login', login.status());
  try {
    await page.goto(`${base}/workspace/code-workspaces`);
    await page.getByRole('button', { name: 'New workspace', exact: true }).click();
    await page.getByText(template, { exact: true }).first().click();
    await page.getByPlaceholder('Enter a name for your workspace').fill(`${ide} check ${Date.now()}`);
    const lic = page.getByText(/developer license/).first();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `/tmp/code-workspaces-${ide}-form.png` });
    if (await lic.count()) { await lic.click(); }
    await page.getByRole('button', { name: ide === 'vscode' ? 'Open in VS Code' : 'Initialize repository', exact: true }).click();
    if (ide === 'rstudio') {
      await page.getByText('RSTUDIO developer license').click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
    }
    await page.waitForURL('**/workspace/code-workspaces/ri.foundry-container-service.**', { timeout: 60000 });
    const frameEl = await page.waitForSelector('iframe[src*="/proxy/"]', { timeout: 60000 });
    const frame = await frameEl.contentFrame();
    await frame.waitForSelector('#run');
    await frame.click('#run');
    await frame.waitForFunction(() => !document.getElementById('console').textContent.startsWith('Running'), null, { timeout: 30000 });
    const out1 = await frame.textContent('#console');
    console.log('RUN1', out1.slice(0, 400));
    const edit = runFile.endsWith('.R') ? 'cat("edited rows:", nrow(read.csv("flights.csv")), "\\n")\n' : 'print("edited rows", sum(1 for _ in open("flights.csv")) - 1)\n';
    await frame.fill('#editor', edit);
    await frame.click('#run');
    await frame.waitForFunction(() => !document.getElementById('console').textContent.startsWith('Running'), null, { timeout: 30000 });
    console.log('RUN2', await frame.textContent('#console'));
    await frame.fill('#message', `Edit from ${ide}`); await frame.click('#save');
    await frame.waitForFunction(() => !document.getElementById('console').textContent.startsWith('Committing'), null, { timeout: 30000 });
    console.log('SAVE', await frame.textContent('#console'));
    const rid = page.url().split('/').pop().split('?')[0];
    const container = await (await ctx.request.get(`${base}/foundry-container-service/api/containers/${rid}`)).json();
    const contents = await (await ctx.request.get(`${base}/stemma/api/repos/${container.repositoryRid}/paths/contents/${runFile}`)).json();
    const stored = Buffer.from(contents.fileContents, 'base64').toString();
    console.log('REPO', JSON.stringify(stored), stored === edit);
    await page.reload();
    const f2 = await (await page.waitForSelector('iframe[src*="/proxy/"]', { timeout: 60000 })).contentFrame();
    await f2.waitForSelector('#run');
    console.log('RELOAD editor has edit', (await f2.inputValue('#editor')) === edit);
    await page.screenshot({ path: `/tmp/code-workspaces-${ide}-done.png` });
  } catch (e) {
    console.log('FAIL', e.message); console.log('BODY', (await page.locator('body').innerText()).slice(0, 1500));
    await page.screenshot({ path: `/tmp/code-workspaces-${ide}-fail.png` });
  }
  console.log('ERRORS', JSON.stringify(errors, null, 1));
  console.log('FAILED', JSON.stringify(failed, null, 1));
  await browser.close();
})();
