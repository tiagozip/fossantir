import { expect, test } from "bun:test";
import { analyzeScope } from "../lib/linter-analysis";
import type { Ctx } from "../router";
import linter, { linterSearch } from "../services/linter";
import { ontologyObjectTypeUsage } from "../services/ontology-metadata";
import { lintableSchedules, patchSchedule } from "../services/scheduler";

const demoScheduleRid = "ri.scheduler.main.schedule.demo-products";
const demoSweepRid = "ri.linter.main.sweep-schedule.demo";

type Rec = {
	rid: string;
	description: { rule: string };
	resource: { rid: string };
	action: { status: string; issueRid: string | null };
};
type Sweep = {
	rid: string;
	status: string;
	errors: string[];
	stats: {
		recommendationStats: {
			rule: string;
			stats: { createdCount: number; updatedCount: number; resolvedCount: number };
		}[];
		impactStats: {
			rule: string;
			stats: { createdCount: number; verifiedCount: number };
		}[];
	};
	ruleStatus: { rule: string; status: string }[];
};

const resetDemoSchedule = () =>
	patchSchedule(demoScheduleRid, {
		numJobAttempts: null,
		tokenMode: "USER_TOKEN",
		forceBuild: false,
		enabled: true,
	});

const sweepNow = async () => {
	const response = await call(
		"/linter/api/linter/sweep-schedules/trigger-sweep-schedules",
		"POST",
		{ sweepScheduleRids: [demoSweepRid] },
	);
	expect(response.status).toBe(200);
	const latest = await call(`/linter/api/linter/sweep-schedules/${demoSweepRid}`);
	return (latest.data as { sweeps: Sweep[] }).sweeps[0];
};

const findRecs = async (rule: string) => {
	const search = await call(
		"/linter/api/linter/v2/recommendations/search",
		"POST",
		{ clause: { type: "rule", rule: [rule] } },
	);
	return (search.data as { hits: { recommendation: Rec }[] }).hits
		.map((hit) => hit.recommendation)
		.filter((rec) => rec.resource.rid === demoScheduleRid);
};

const ctxFor = (path: string, method = "GET", payload?: unknown): Ctx => {
	const url = new URL(`http://localhost:6361${path}`);
	return {
		path,
		url,
		method,
		req: new Request(url, {
			method,
			body: payload === undefined ? undefined : JSON.stringify(payload),
		}),
		body: async () => payload ?? {},
	};
};

const call = async (path: string, method = "GET", payload?: unknown) => {
	const response = await linter.handle(ctxFor(path, method, payload));
	if (!response) throw new Error(`linter did not handle ${method} ${path}`);
	return { status: response.status, data: await response.json().catch(() => null) };
};

test("rules by preset returns the rule ids the landing page counts", async () => {
	const best = await call("/linter/api/linter/rules/BEST_PRACTICES_RULES/rules");
	expect(best.status).toBe(200);
	expect((best.data as { rules: string[] }).rules).toContain("SCHEDULE_HAS_NAME");
	const cost = await call("/linter/api/linter/rules/PIPELINE_COST_RULES/rules");
	expect((cost.data as { rules: string[] }).rules).toContain(
		"SCHEDULE_UNNECESSARY_FORCE_BUILD",
	);
	const unknown = await call("/linter/api/linter/rules/NOPE_RULES/rules");
	expect(unknown.status).toBe(404);
});

test("recommendations search and stats resolve swept recommendations and filter clauses", async () => {
	resetDemoSchedule();
	await sweepNow();
	const search = await call(
		"/linter/api/linter/v2/recommendations/search",
		"POST",
		{
			clause: {},
		},
	);
	expect(search.status).toBe(200);
	const hits = (
		search.data as {
			hits: { recommendation: { rid: string; description: { rule: string } } }[];
		}
	).hits;
	expect(hits.length).toBeGreaterThanOrEqual(2);
	expect(hits.map((h) => h.recommendation.description.rule)).toContain(
		"SCHEDULE_RETRIES_DISABLED",
	);

	const filtered = await call(
		"/linter/api/linter/v2/recommendations/search",
		"POST",
		{
			clause: {
				type: "rule",
				rule: ["NON_EXISTENT_RULE"],
			},
		},
	);
	expect((filtered.data as { hits: unknown[] }).hits).toEqual([]);

	const stats = await call(
		"/linter/api/linter/v2/recommendations/stats",
		"POST",
		{
			globalClause: {},
			fieldNames: ["RULE", "RESOURCE_TYPE"],
		},
	);
	expect((stats.data as { totalCount: number }).totalCount).toBe(hits.length);
	expect(
		(stats.data as { statistics: Record<string, unknown[]> }).statistics.RULE
			.length,
	).toBeGreaterThan(0);
});

test("v1 recommendation search and stats track changes in the shared sweep store", async () => {
	resetDemoSchedule();
	await sweepNow();
	const path = "/foundry-search/api/linter/v1/recommendations/search";
	const statsPath = "/foundry-search/api/linter/v1/recommendations/stats";
	const request = async (route: string, payload: unknown) => {
		const response = await linterSearch.handle(ctxFor(route, "POST", payload));
		expect(response?.status).toBe(200);
		return response?.json();
	};
	const all = await request(path, { clause: {} });
	const rec = all.hits.find((hit: { recommendation: Rec }) => hit.recommendation.resource.rid === demoScheduleRid).recommendation as Rec;
	const rule = rec.description.rule;
	const selected = await request(path, { clause: { type: "rule", rule: [rule] } });
	const missing = await request(path, { clause: { type: "rule", rule: ["NO_SUCH_RULE"] } });
	 expect(selected.hits.some((hit: { recommendation: Rec }) => hit.recommendation.rid === rec.rid)).toBe(true);
	 expect(missing.hits).toEqual([]);
	const counts = await request(statsPath, { globalClause: { type: "rule", rule: [rule] }, fieldNames: ["RULE"] });
	 expect(counts.totalCount).toBe(selected.hits.length);
	 expect(counts.statistics.RULE).toContainEqual({ breakdownValue: rule, breakdownCount: selected.hits.length });
	const none = await request(statsPath, { globalClause: { type: "rule", rule: ["NO_SUCH_RULE"] }, fieldNames: ["RULE"] });
	 expect(none.totalCount).toBe(0);
});

test("recommendations search and stats also answer on the foundry-search prefix", async () => {
	resetDemoSchedule();
	await sweepNow();
	const callSearch = async (path: string, payload?: unknown) => {
		const response = await linterSearch.handle(ctxFor(path, "POST", payload));
		if (!response) throw new Error(`linterSearch did not handle ${path}`);
		return {
			status: response.status,
			data: await response.json().catch(() => null),
		};
	};
	const stats = await callSearch(
		"/foundry-search/api/linter/v2/recommendations/stats",
		{
			globalClause: {},
			fieldNames: ["RULE", "PROJECT_RID"],
		},
	);
	expect(stats.status).toBe(200);
	expect(
		(stats.data as { statistics: Record<string, unknown[]> }).statistics.RULE
			.length,
	).toBeGreaterThan(0);
	expect(
		(stats.data as { statistics: Record<string, unknown[]> }).statistics
			.PROJECT_RID.length,
	).toBeGreaterThan(0);
	const search = await callSearch(
		"/foundry-search/api/linter/v2/recommendations/search",
		{
			clause: {},
		},
	);
	expect(
		(search.data as { hits: unknown[]; nextPageToken: string | null }).hits
			.length,
	).toBeGreaterThanOrEqual(2);
	expect(
		linterSearch.handle(
			ctxFor("/foundry-search/api/compass/v2/search", "POST", {}),
		),
	).toBeUndefined();
});

test("recommendation updates, issue creation, and fix proposals persist state", async () => {
	resetDemoSchedule();
	await sweepNow();
	const [rec] = await findRecs("USER_SCOPED_SCHEDULE");
	const recRid = rec.rid;
	const issueRes = await call(
		"/linter/api/linter/recommendations/create-issues-from-recommendations",
		"POST",
		[recRid],
	);
	expect(issueRes.status).toBe(200);
	const issueRec = (
		issueRes.data as Record<string, { action: { issueRid: string } }>
	)[recRid];
	expect(issueRec.action.issueRid).toStartWith("ri.issues.main.issue.");

	const snoozeRes = await call(
		"/linter/api/linter/recommendations/update-recommendations",
		"POST",
		{
			[recRid]: {
				action: {
					status: "SNOOZED",
					snoozeMessage: "Deferring schedule token update",
					snoozeUntilTime: 1893456000,
				},
			},
		},
	);
	expect(snoozeRes.status).toBe(200);
	expect(
		(snoozeRes.data as Record<string, { action: { status: string } }>)[recRid]
			.action.status,
	).toBe("SNOOZED");

	const proposalRes = await call(
		"/linter/api/linter/fix/generateFixProposal",
		"POST",
		{
			recommendationRid: recRid,
		},
	);
	expect(proposalRes.status).toBe(200);
	const proposalRid = (proposalRes.data as { fixProposal: { rid: string } })
		.fixProposal.rid;
	expect(proposalRid).toStartWith("ri.linter.main.fix-proposal.");

	const acceptRes = await call(
		"/linter/api/linter/fix/acceptFixProposalV2",
		"POST",
		{
			recommendationRid: recRid,
			fixProposalRid: proposalRid,
		},
	);
	expect(acceptRes.status).toBe(200);
	expect(
		(
			acceptRes.data as {
				newStatus: string;
				response: { type: string };
			}
		).newStatus,
	).toBe("FIXED");
	expect(
		lintableSchedules().find((item) => item.rid === demoScheduleRid)?.tokenMode,
	).toBe("SCOPED_TOKEN");
	const again = await call(
		"/linter/api/linter/fix/acceptFixProposalV2",
		"POST",
		{ recommendationRid: recRid, fixProposalRid: proposalRid },
	);
	expect(again.status).toBe(409);
	expect((again.data as { errorName: string }).errorName).toBe(
		"Linter:RecommendationAlreadyFixed",
	);
	const missing = await call(
		"/linter/api/linter/fix/generateFixProposal",
		"POST",
		{ recommendationRid: "ri.linter.main.recommendation.nope" },
	);
	expect(missing.status).toBe(404);

	const swept = await sweepNow();
	const userScoped = swept.stats.recommendationStats.find(
		(entry) => entry.rule === "USER_SCOPED_SCHEDULE",
	);
	expect(userScoped?.stats.createdCount).toBe(0);
	expect(userScoped?.stats.updatedCount).toBe(1);
	const [stillFixed] = await findRecs("USER_SCOPED_SCHEDULE");
	expect(stillFixed.action.status).toBe("FIXED");
	resetDemoSchedule();
});

test("sweeps derive recommendations from real schedules and resolve them once fixed", async () => {
	resetDemoSchedule();
	const first = await sweepNow();
	expect(first.status).toBe("SUCCEEDED");
	expect(first.errors).toEqual([]);
	const retries = await findRecs("SCHEDULE_RETRIES_DISABLED");
	expect(retries.map((rec) => rec.resource.rid)).toContain(demoScheduleRid);
	expect(
		first.ruleStatus.find((entry) => entry.rule === "SCHEDULE_HAS_NAME")?.status,
	).toBe("SUCCEEDED");
	expect(
		first.ruleStatus.find(
			(entry) => entry.rule === "SCHEDULE_DOES_NOT_ABORT_ON_FAILURE",
		)?.status,
	).toBe("SUCCEEDED");
	expect(
		first.ruleStatus.find(
			(entry) => entry.rule === "SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED",
		)?.status,
	).toBe("SUCCEEDED");
	const aborts = await findRecs("SCHEDULE_DOES_NOT_ABORT_ON_FAILURE");
	expect(aborts.map((rec) => rec.resource.rid)).toContain(demoScheduleRid);
	const durations = await findRecs("SCHEDULE_EXCEEDED_DURATION_MODE_DISABLED");
	expect(durations.map((rec) => rec.resource.rid)).toContain(demoScheduleRid);

	const repeat = await sweepNow();
	const retriesStats = repeat.stats.recommendationStats.find(
		(entry) => entry.rule === "SCHEDULE_RETRIES_DISABLED",
	);
	expect(retriesStats?.stats).toEqual({
		createdCount: 0,
		updatedCount: 1,
		resolvedCount: 0,
	});
	expect((await findRecs("SCHEDULE_RETRIES_DISABLED")).length).toBe(
		retries.length,
	);

	patchSchedule(demoScheduleRid, { forceBuild: true, numJobAttempts: 3 });
	const changed = await sweepNow();
	const byRule = Object.fromEntries(
		changed.stats.recommendationStats.map((entry) => [entry.rule, entry.stats]),
	);
	expect(byRule.SCHEDULE_RETRIES_DISABLED.resolvedCount).toBe(1);
	expect(byRule.SCHEDULE_UNNECESSARY_FORCE_BUILD.createdCount).toBe(1);
	expect(changed.stats.impactStats.map((entry) => entry.rule)).toContain(
		"SCHEDULE_RETRIES_DISABLED",
	);
	const resolved = (await findRecs("SCHEDULE_RETRIES_DISABLED")).find(
		(rec) => rec.resource.rid === demoScheduleRid,
	);
	expect(resolved?.action.status).toBe("FIXED");
	const [force] = await findRecs("SCHEDULE_UNNECESSARY_FORCE_BUILD");
	const impact = (
		force as unknown as { impact: { estimatedBatchComputeSavings: number } }
	).impact;
	expect(impact.estimatedBatchComputeSavings).toBeGreaterThan(0);

	patchSchedule(demoScheduleRid, { enabled: false });
	const disabled = await sweepNow();
	expect(
		disabled.stats.recommendationStats.find(
			(entry) => entry.rule === "SCHEDULE_UNNECESSARY_FORCE_BUILD",
		)?.stats.resolvedCount,
	).toBe(1);
	resetDemoSchedule();
});

test("fix proposals apply the matching schedule change", async () => {
	resetDemoSchedule();
	await sweepNow();
	const [rec] = (await findRecs("SCHEDULE_RETRIES_DISABLED")).filter(
		(item) => item.action.status !== "FIXED",
	);
	const proposal = await call(
		"/linter/api/linter/fix/generateFixProposal",
		"POST",
		{ recommendationRid: rec.rid },
	);
	const proposalData = proposal.data as {
		fixProposal: { rid: string; proposalContent: { type: string } };
	};
	expect(proposalData.fixProposal.proposalContent.type).toBe(
		"updateScheduleSettingsFixProposal",
	);
	const accepted = await call(
		"/linter/api/linter/fix/acceptFixProposal",
		"POST",
		{ recommendationRid: rec.rid, fixProposalRid: proposalData.fixProposal.rid },
	);
	expect(accepted.status).toBe(200);
	expect(
		lintableSchedules().find((item) => item.rid === demoScheduleRid)
			?.numJobAttempts,
	).toBe(3);
	const dataset = await findRecs("DATASET_CAN_BUILD_LOCALLY");
	if (dataset[0]) {
		const unsupported = await call(
			"/linter/api/linter/fix/generateFixProposal",
			"POST",
			{ recommendationRid: dataset[0].rid },
		);
		expect(unsupported.status).toBe(400);
		expect((unsupported.data as { errorName: string }).errorName).toBe(
			"Linter:AutoFixNotSupported",
		);
	}
	resetDemoSchedule();
});

test("sweep honours rule scope and resource scope", async () => {
	resetDemoSchedule();
	const created = await call(
		"/linter/api/linter/sweep-schedules/create-sweep-schedules",
		"POST",
		{
			namespaceRid: "ri.compass.main.folder.home",
			name: "Scoped sweep",
			description: "only naming",
			ruleScope: { rulePresets: [], rules: ["SCHEDULE_HAS_NAME"] },
			resourceScope: {
				projectScope: { projectRids: ["ri.compass.main.folder.proj-demo"] },
			},
		},
	);
	expect(created.status).toBe(200);
	const rid = (created.data as { rid: string; sweeps: Sweep[] }).rid;
	const first = (created.data as { sweeps: Sweep[] }).sweeps[0];
	expect(first.status).toBe("SUCCEEDED");
	expect(first.ruleStatus).toEqual([
		{ rule: "SCHEDULE_HAS_NAME", status: "SUCCEEDED" },
	]);
	expect(first.stats.recommendationStats).toEqual([]);

	const elsewhere = await call(
		"/linter/api/linter/sweep-schedules/create-sweep-schedules",
		"POST",
		{
			namespaceRid: "ri.compass.main.folder.home",
			name: "Elsewhere sweep",
			description: "",
			ruleScope: { rulePresets: ["PIPELINE_COST_RULES"] },
			resourceScope: {
				projectScope: { projectRids: ["ri.compass.main.folder.nowhere"] },
			},
		},
	);
	const elsewhereSweep = (elsewhere.data as { sweeps: Sweep[] }).sweeps[0];
	expect(elsewhereSweep.stats.recommendationStats).toEqual([]);
	await call(
		"/linter/api/linter/sweep-schedules/delete-sweep-schedules",
		"DELETE",
		[rid, (elsewhere.data as { rid: string }).rid],
	);
});

test("sweep schedule rest reads share state with the graphql store", async () => {
	const byNamespace = await call(
		"/linter/api/linter/sweep-schedules/get-sweep-schedules-by-namespace",
		"POST",
		{ namespaceRids: ["ri.compass.main.folder.home"] },
	);
	expect(byNamespace.status).toBe(200);
	const schedules = byNamespace.data as { rid: string; name: string }[];
	expect(schedules.length).toBeGreaterThan(0);
	const rid = schedules[0].rid;

	const byRid = await call(
		"/linter/api/linter/sweep-schedules/get-sweep-schedules",
		"POST",
		[rid],
	);
	expect((byRid.data as Record<string, { name: string }>)[rid].name).toBe(
		schedules[0].name,
	);

	const created = await call(
		"/linter/api/linter/sweep-schedules/create-sweep-schedules",
		"POST",
		{
			namespaceRid: "ri.compass.main.folder.home",
			name: "Nightly sweep",
			description: "Created over REST",
			ruleScope: { rulePresets: ["BEST_PRACTICES_RULES"] },
			resourceScope: { namespaceScope: { namespaceRid: "ri.compass.main.folder.home" } },
		},
	);
	expect(created.status).toBe(200);
	const createdRid = (created.data as { rid: string }).rid;
	expect((created.data as { name: string }).name).toBe("Nightly sweep");

	const disabled = await call(
		"/linter/api/linter/sweep-schedules/disable-sweep-schedules",
		"POST",
		{ sweepScheduleRids: [createdRid] },
	);
	expect((disabled.data as { enabled: boolean }[])[0].enabled).toBe(false);

	const enabled = await call(
		"/linter/api/linter/sweep-schedules/enable-sweep-schedules",
		"POST",
		{ sweepScheduleRids: [createdRid] },
	);
	expect((enabled.data as { enabled: boolean }[])[0].enabled).toBe(true);
	const updated = await call(
		"/linter/api/linter/sweep-schedules/update-sweep-schedules",
		"POST",
		{ rid: createdRid, name: "Updated sweep" },
	);
	expect((updated.data as { name: string }).name).toBe("Updated sweep");
	const automationPath = `/linter/api/linter/sweep-schedules/${createdRid}/automation`;
	const automation = await call(automationPath, "PUT", { enabled: true });
	expect((automation.data as { enabled: boolean }).enabled).toBe(true);
	const automationDisabled = await call(
		`/linter/api/linter/sweep-schedules/${createdRid}/automation/disable`,
		"PUT",
		{},
	);
	expect((automationDisabled.data as { enabled: boolean }).enabled).toBe(false);
	await call(automationPath, "PUT", { enabled: true });
	const removedAutomation = await call(automationPath, "DELETE");
	expect(removedAutomation.status).toBe(204);
	const automationAfter = await call(automationPath);
	expect((automationAfter.data as { enabled: boolean }).enabled).toBe(false);
	const enabledAutomation = await call(`/linter/api/linter/sweep-schedules/${createdRid}/automation/enable`, "PUT", {});
	expect((enabledAutomation.data as { enabled: boolean }).enabled).toBe(true);
	expect((await call(automationPath)).data).toMatchObject({ enabled: true, sweepScheduleRid: createdRid });

	resetDemoSchedule();
	await sweepNow();
	patchSchedule(demoScheduleRid, { numJobAttempts: 3 });
	await sweepNow();
	const impact = await call(
		"/linter/api/linter/sweep-schedules/impact-summaries",
		"POST",
		{ lookbackDurationInDays: 30, sweepScheduleRids: [demoSweepRid] },
	);
	expect(
		(impact.data as Record<string, unknown[]>)[demoSweepRid].length,
	).toBeGreaterThan(0);

	const scheduleImpact = await call(
		`/linter/api/linter/sweep-schedules/${demoSweepRid}/impact-summaries`,
		"POST",
		{ lookbackDurationInDays: 30 },
	);
	expect((scheduleImpact.data as unknown[]).length).toBeGreaterThan(0);

	const removed = await call(
		"/linter/api/linter/sweep-schedules/delete-sweep-schedules",
		"DELETE",
		[createdRid],
	);
	expect(removed.status).toBe(204);
	const gone = await call(`/linter/api/linter/sweep-schedules/${createdRid}`, "GET");
	expect(gone.status).toBe(404);
});

test("rules with no analysis still report CANCELED", async () => {
	const created = await call(
		"/linter/api/linter/sweep-schedules/create-sweep-schedules",
		"POST",
		{
			namespaceRid: "ri.compass.main.folder.home",
			name: "Experimental sweep",
			description: "",
			ruleScope: {
				rulePresets: [],
				rules: ["SPARK_PLAN_POTENTIALLY_UNSTABLE"],
			},
			resourceScope: {
				namespaceScope: { namespaceRid: "ri.compass.main.folder.home" },
			},
		},
	);
	expect(created.status).toBe(200);
	const sweep = (created.data as { rid: string; sweeps: Sweep[] }).sweeps[0];
	expect(sweep.ruleStatus).toEqual([
		{ rule: "SPARK_PLAN_POTENTIALLY_UNSTABLE", status: "CANCELED" },
	]);
	expect(sweep.stats.recommendationStats).toEqual([]);
	await call(
		"/linter/api/linter/sweep-schedules/delete-sweep-schedules",
		"DELETE",
		[(created.data as { rid: string }).rid],
	);
});

test("ontology scope sweeps find potentially unused object types", async () => {
	const created = await call(
		"/linter/api/linter/sweep-schedules/create-sweep-schedules",
		"POST",
		{
			namespaceRid: "ri.compass.main.folder.home",
			name: "Ontology sweep",
			description: "",
			ruleScope: {
				rulePresets: ["ONTOLOGY_RULES"],
			},
			resourceScope: {
				ontologyScope: {
					ontologyRids: ["ri.ontology.main.ontology.fossantir"],
				},
			},
		},
	);
	expect(created.status).toBe(200);
	const sweep = (created.data as { rid: string; sweeps: Sweep[] }).sweeps[0];
	expect(sweep.status).toBe("SUCCEEDED");
	expect(
		sweep.ruleStatus.find(
			(entry) => entry.rule === "OBJECT_TYPE_POTENTIALLY_UNUSED",
		)?.status,
	).toBe("SUCCEEDED");
	const expected = ontologyObjectTypeUsage().filter((ot) => !ot.linked);
	const stats = sweep.stats.recommendationStats.find(
		(entry) => entry.rule === "OBJECT_TYPE_POTENTIALLY_UNUSED",
	);
	expect(stats?.stats.createdCount ?? 0).toBe(expected.length);
	const search = await call(
		"/linter/api/linter/v2/recommendations/search",
		"POST",
		{ clause: { type: "rule", rule: ["OBJECT_TYPE_POTENTIALLY_UNUSED"] } },
	);
	const hits = (search.data as { hits: { recommendation: Rec }[] }).hits;
	const ontologyHits = hits.filter((hit) =>
		hit.recommendation.resource.rid.startsWith("ri.ontology"),
	);
	expect(ontologyHits.length).toBe(expected.length);
	await call(
		"/linter/api/linter/sweep-schedules/delete-sweep-schedules",
		"DELETE",
		[(created.data as { rid: string }).rid],
	);
});

test("ontology scope analysis flags every unlinked object type", () => {
	const usage = ontologyObjectTypeUsage();
	const findings = analyzeScope(
		{ kind: "ontology", rids: ["ri.ontology.main.ontology.fossantir"] },
		new Set(["OBJECT_TYPE_POTENTIALLY_UNUSED"]),
	);
	const unlinked = usage.filter((ot) => !ot.linked).map((ot) => ot.rid).sort();
	expect(findings.map((finding) => finding.resource.rid).sort()).toEqual(
		unlinked,
	);
	for (const finding of findings) {
		expect(finding.rule).toBe("OBJECT_TYPE_POTENTIALLY_UNUSED");
		expect(finding.resource.type).toBe("OBJECT_TYPE");
	}
});

test("accepting a fix measures verified impact and bumps the verified count", async () => {
	resetDemoSchedule();
	patchSchedule(demoScheduleRid, { forceBuild: true });
	const sweep = await sweepNow();
	const [rec] = (await findRecs("SCHEDULE_UNNECESSARY_FORCE_BUILD")).filter(
		(item) => item.action.status !== "FIXED",
	);
	const proposal = await call(
		"/linter/api/linter/fix/generateFixProposal",
		"POST",
		{ recommendationRid: rec.rid },
	);
	const proposalRid = (
		proposal.data as { fixProposal: { rid: string } }
	).fixProposal.rid;
	await call("/linter/api/linter/fix/acceptFixProposalV2", "POST", {
		recommendationRid: rec.rid,
		fixProposalRid: proposalRid,
	});
	const summaries = await call(
		`/linter/api/linter/sweep-schedules/${demoSweepRid}/impact-summaries`,
		"POST",
		{ lookbackDurationInDays: 30 },
	);
	const resolved = (
		summaries.data as {
			recommendationRid: string;
			verifiedImpact: {
				impactContext: { estimatedBatchComputeSavings: number };
			} | null;
		}[]
	).find((item) => item.recommendationRid === rec.rid);
	expect(resolved?.verifiedImpact).not.toBeNull();
	expect(
		resolved?.verifiedImpact?.impactContext.estimatedBatchComputeSavings,
	).toBeGreaterThan(0);
	const latest = await call(
		`/linter/api/linter/sweep-schedules/${demoSweepRid}`,
	);
	const latestSweep = (latest.data as { sweeps: Sweep[] }).sweeps[0];
	expect(latestSweep.rid).toBe(sweep.rid);
	const verified = latestSweep.stats.impactStats.find(
		(entry) => entry.rule === "SCHEDULE_UNNECESSARY_FORCE_BUILD",
	);
	expect(verified?.stats.verifiedCount).toBeGreaterThan(0);
	resetDemoSchedule();
});
