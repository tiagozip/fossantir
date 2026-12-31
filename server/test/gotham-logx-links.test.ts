import { expect, test } from "bun:test";
import { orderDossierHref } from "../../web/gotham/logx-links";

test("LogX dossier navigation preserves reserved characters in order ids", () => {
	const href = orderDossierHref("order&part=1+#é/2");
	const url = new URL(href, "http://localhost");
	expect(url.pathname).toBe("/workspace/dossier");
	expect(url.searchParams.get("object")).toBe("orders/order&part=1+#é/2");
});
