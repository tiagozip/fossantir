import { demoData } from "./demo-data";
import { commitToBranch, hasHistory, repoOf } from "./code-repo";
import { byRid, me, now, resources } from "./store";

export const seedRid = "ri.stemma.main.repository.demo-transforms";

if (demoData() && !byRid(seedRid)) {
	resources.push({
		rid: seedRid,
		name: "demo-transforms",
		type: "code-repository",
		parent: "ri.compass.main.folder.proj-demo",
		createdBy: me.id,
		createdAt: "2026-11-01T09:00:00.000Z",
		updatedAt: now(),
		description: "seed code repository",
	});
}

if (demoData() && !hasHistory(seedRid) && !repoOf(seedRid).branches.size)
	await commitToBranch(
		seedRid,
		"master",
		"Initial commit",
		new Map([
			[
				"build.gradle",
				"plugins {\n    id 'com.pltcorp.transforms.lang.python'\n}\n",
			],
			["transforms-python/src/myproject/datasets/__init__.py", ""],
			[
				"transforms-python/src/myproject/datasets/flights.py",
				'from transforms.api import transform_df, Input, Output\n\n\n@transform_df(\n    Output("/Foundry/Home/Demo Project/datasets/flights_clean"),\n    source=Input("/Foundry/Home/Demo Project/datasets/flights"),\n)\ndef compute(source):\n    return source.filter(source.delay_min >= 0)\n',
			],
		]),
	);
