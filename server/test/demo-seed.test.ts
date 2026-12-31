import { expect, test } from "bun:test";
import { airlineFolderRid, demoActionApiName, demoAnalysisRid, registerDemoSeed } from "../lib/demo-seed";
import { routes } from "../lib/geo";
import { customActionTypes } from "../lib/ontology-changes";
import { byRid, childrenOf, linkTypeDefs } from "../lib/store";

test("demo seed builds an airline ops world with ontology, contour, workshop and vertex", async () => {
	process.env.FOSSANTIR_DEMO_SEED = "1";
	const apps = await registerDemoSeed();
	const names = childrenOf(airlineFolderRid).map((x) => x.name);
	expect(names).toEqual(expect.arrayContaining(["aircraft", "crew_members", "flight_legs", "maintenance_events"]));
	expect(byRid(demoAnalysisRid)?.type as string).toBe("contour-analysis");
	expect(apps?.workshop && byRid(apps.workshop)?.name).toBe("Ops control center");
	expect(apps?.graph).toBeString();
	expect(apps?.analysis).toBe(demoAnalysisRid);
	expect(linkTypeDefs.some((l) => l.id === "aircraft-flight_legs")).toBe(true);
	expect(routes.some((r) => r.objectType === "flight_legs")).toBe(true);
	expect(customActionTypes().some((x) => (x as { metadata: { apiName: string } }).metadata.apiName === demoActionApiName)).toBe(true);
	const again = await registerDemoSeed();
	expect(again).toEqual(apps);
	expect(childrenOf(airlineFolderRid).filter((x) => x.name === "aircraft").length).toBe(1);
});
