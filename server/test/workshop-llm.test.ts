import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (route: string, input: unknown, status = 200) => {
	const url = new URL(`http://localhost/carbon-server/api/llm/v1/${route}`);
	const response = await dispatch(
		new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`Unhandled ${route}`);
	expect(response.status).toBe(status);
	return response.json();
};

test("generateVariables derives typed variables from the prompt and skips existing ones", async () => {
	const result = await call("generateVariables", { prompt: "Add variables for customer name, order count and ship date" });
	expect(result.variables.map((variable: { id: string }) => variable.id)).toEqual(["customerName", "orderCount", "shipDate"]);
	expect(result.variables.map((variable: { type: string }) => variable.type)).toEqual(["string", "numeric", "timestamp"]);
	const again = await call("generateVariables", {
		prompt: "Add variables for customer name, order count and ship date",
		existingVariables: [{ id: "orderCount" }],
	});
	expect(again.variables.map((variable: { id: string }) => variable.id)).toEqual(["customerName", "shipDate"]);
	const quoted = await call("generateVariables", { prompt: 'I need a variable called "Is Active"' });
	expect(quoted.variables[0]).toMatchObject({ id: "isActive", type: "boolean" });
	await call("generateVariables", {}, 400);
});

test("generateWidgets picks widget kinds from the prompt and links matching variables", async () => {
	const result = await call("generateWidgets", {
		prompt: "a table and a bar chart of orders",
		variables: [{ id: "ordersFilter" }, { id: "region" }],
	});
	expect(result.widgets.map((widget: { type: string }) => widget.type)).toEqual(["table", "chart"]);
	expect(result.widgets[0].title).toBe("Orders");
	expect(result.widgets[0].variableIds).toEqual(["ordersFilter"]);
	const plain = await call("generateWidgets", { prompt: "show a heading for the dashboard" });
	expect(plain.widgets.map((widget: { type: string }) => widget.type)).toEqual(["text"]);
	await call("generateWidgets", { prompt: "" }, 400);
});

test("updateWidgets renames and retypes the supplied widget", async () => {
	const widget = { id: "w1", type: "table", title: "Orders" };
	const renamed = await call("updateWidgets", { prompt: 'rename it to "Open orders"', widget });
	expect(renamed.widget).toMatchObject({ id: "w1", type: "table", title: "Open orders" });
	const retyped = await call("updateWidgets", { prompt: "turn this into a chart", widget });
	expect(retyped.widget).toMatchObject({ id: "w1", type: "chart", title: "Orders" });
	await call("updateWidgets", { prompt: "make it a chart" }, 400);
});

test("select ranks options by overlap with the prompt", async () => {
	const options = [
		{ id: "weather", description: "forecast temperature rain" },
		{ id: "inventory", description: "warehouse stock levels and shipments" },
	];
	const stock = await call("select", { prompt: "how much stock is in the warehouse", options });
	expect(stock.selected).toBe("inventory");
	expect(stock.scores[0].score).toBeGreaterThan(stock.scores[1].score);
	const rain = await call("select", { prompt: "will it rain tomorrow", options });
	expect(rain.selected).toBe("weather");
	await call("select", { prompt: "x", options: [] }, 400);
});
