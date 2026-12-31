const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");

const origin = "http://localhost:5583";
const browser = await chromium.launch();
const errors: string[] = [];
const requests: { method: string; url: string; body: string | null }[] = [];
const page = await browser.newPage();
try {
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    if (request.url().includes("/api/")) requests.push({ method: request.method(), url: request.url(), body: request.postData() });
  });
  await page.route("**/*", (route) => (route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort()));
  await page.goto(`${origin}/workspace/code-workspaces`);
  await page.getByText("You have no running workspaces. Create or open a workspace to get started.", { exact: true }).waitFor();
  if (errors.length) throw new Error(JSON.stringify(errors));
  await page.screenshot({ path: "/tmp/code-workspaces-home.png" });
  await page.getByRole("button", { name: "New workspace", exact: true }).click();
  await page.getByText("Jupyter workspace", { exact: true }).click();
  const title = `Local flights notebook ${process.hrtime.bigint()}`;
  await page.getByPlaceholder("Enter a name for your workspace").fill(title);
  await page.getByRole("button", { name: "Initialize repository", exact: true }).click();
  await page.waitForURL(`**/workspace/code-workspaces/ri.foundry-container-service.**`, { timeout: 60000 });
  await page.waitForTimeout(20000);
  const rid = (page.url().split("/").at(-1) ?? "");
  const container = await (await page.request.get(`${origin}/foundry-container-service/api/containers/${rid}`)).json();
  const repository = container.repositoryRid;
  const contents = await (await page.request.get(`${origin}/stemma/api/repos/${repository}/paths/contents/flights.csv`)).json();
  const csv = Buffer.from(contents.fileContents, "base64").toString();
  if (!csv.includes("flight_id") || csv.split("\n").length <= 1) throw new Error("flights.csv is missing rows");
  const notebookContents = await (await page.request.get(`${origin}/stemma/api/repos/${repository}/paths/contents/flights.ipynb`)).json();
  const notebook = JSON.parse(Buffer.from(notebookContents.fileContents, "base64").toString());
  if (notebook.nbformat !== 4) throw new Error("flights.ipynb is not nbformat 4");
  await page.reload();
  await page.waitForTimeout(10000);
  const body = await page.locator("body").innerText();
  if (!body.includes(title)) throw new Error(body);
  if (body.includes("Permission denied") || body.includes("An error occurred")) throw new Error(body);
  const unexpected = errors.filter((error) => !(error.includes("comments/ws/subscriptions") && error.includes("Unexpected response code: 200")));
  if (unexpected.length) throw new Error(JSON.stringify(unexpected));
  await page.screenshot({ path: "/tmp/code-workspaces-open.png" });
  const result = {
    url: page.url(),
    body,
    errors,
    requests,
    datasetRows: csv.split("\n").length - 1,
    runtimeReady: !body.includes("Loading deployment"),
  };
  await Bun.write("/tmp/code-workspaces-result.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(Object.fromEntries(Object.entries(result).filter(([key]) => key !== "requests")), null, 2));
} catch (error) {
  console.log(JSON.stringify({ url: page.url(), body: await page.locator("body").innerText(), errors }, null, 2));
  throw error;
} finally {
  await browser.close();
}
