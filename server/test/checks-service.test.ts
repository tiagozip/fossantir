import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { resources } from "../lib/store";
import service from "../services/data-health";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => input,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("check discovery, permissions, resource filters and reindex share persisted checks", async () => {
	const datasetRid = "ri.foundry.main.dataset.checks-service-test";
	const now = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: "checks-service-test",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	const agentRid = "ri.agent.main.agent.checks-test";
	const scheduleRid = "ri.scheduler.main.schedule.checks-test";
	const rid = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [{ datasetRid, branchId: "master", columnNames: [] }],
		subjects: [{ agentRid }],
		schedule: { scheduleRid },
	});
	expect(
		await call("GET", `/checks/v2/${datasetRid}/hasManageCheckPermission`),
	).toBe(true);
	expect(await call("GET", "/checks/v2/missing/hasManageCheckPermission")).toBe(
		false,
	);
	expect(await call("GET", "/checks/v2/hasManageAllChecksPermission")).toBe(
		true,
	);
	expect(
		await call("PUT", "/checks/v2/batch/filterByManageCheck", [
			datasetRid,
			"missing",
		]),
	).toEqual([datasetRid]);
	const available = await call("GET", "/checks/v2/available");
	expect(
		available.find(
			(item: { checkName: string }) => item.checkName === "freshness",
		).isCheckCreationAllowed,
	).toBe(true);
	expect(
		(await call("GET", `/checks/v2/by-agent/${agentRid}`)).map(
			(check: { checkRid: string }) => check.checkRid,
		),
	).toEqual([rid]);
	expect(await call("GET", "/checks/v2/by-agent/missing")).toEqual([]);
	expect(
		(
			await call("GET", `/checks/v2/by-table/${datasetRid}?branchId=master`)
		).some((check: { checkRid: string }) => check.checkRid === rid),
	).toBe(true);
	expect(
		await call("GET", `/checks/v2/by-table/${datasetRid}?branchId=missing`),
	).toEqual([]);
	expect(
		(await call("POST", "/checks/v2/by-dataset/bulk", [datasetRid, "missing"]))[
			datasetRid
		],
	).toContain(rid);
	expect(
		await call("POST", "/checks/v2/by-schedule/bulk", [scheduleRid, "missing"]),
	).toEqual({ [scheduleRid]: [rid], missing: [] });
	const before = await kvGet<{ history: Record<string, unknown[]> }>(
		"data-health",
		"state",
	);
	await call("POST", `/checks/v2/reindex/${rid}`);
	const after = await kvGet<{ history: Record<string, unknown[]> }>(
		"data-health",
		"state",
	);
	expect(after?.history[rid].length).toBe(
		(before?.history[rid].length ?? 0) + 1,
	);
	expect(
		(await call("POST", "/overview/v3/rids", [rid]))[rid].check.checkRid,
	).toBe(rid);
	await call("DELETE", `/checks/v2/${rid}`);
	expect(await call("POST", "/overview/v3/rids", [rid])).toEqual({});
});

test("code check results are published, read per run and summarised per job", async () => {
	const jobRid = `ri.build2.main.job.${crypto.randomUUID()}`;
	const passingRun = `ri.data-health.main.code-check-run.${crypto.randomUUID()}`;
	const published = await call(
		"POST",
		`/code-checks/results/registrationRid/ri.reg.1/jobRid/${jobRid}`,
		{ results: [{ name: "not null", status: "FAILED" }] },
	);
	expect(published.status).toBe("FAILED");
	expect(
		(await call("GET", `/code-checks/results/runRid/${published.runRid}`))
			.jobRid,
	).toBe(jobRid);
	expect(
		(
			await call("POST", "/code-checks/results/batch/runs", {
				runRids: [published.runRid, "missing"],
			})
		).resultsByRun,
	).toEqual({ [published.runRid]: published });
	expect(
		(
			await call("POST", "/code-checks/results/batch/jobs", {
				jobRids: [jobRid],
			})
		).latestRunResultsByJob[jobRid].runRid,
	).toBe(published.runRid);
	await call(
		"POST",
		`/code-checks/results/registrationRid/ri.reg.1/jobRid/${jobRid}`,
		{ runRid: passingRun, results: [{ status: "PASSED" }] },
	);
	expect(
		(
			await call("POST", "/code-checks/results/batch/jobs", {
				jobRids: [jobRid],
			})
		).latestRunResultsByJob[jobRid].runRid,
	).toBe(passingRun);
	expect(
		(
			await call("POST", "/code-checks/results/batch/jobs/summaries", {
				jobRids: [jobRid],
			})
		).latestRunSummariesByJob[jobRid],
	).toEqual({ total: 2, passed: 1, failed: 1, status: "FAILED" });
	const replaced = await call("POST", `/code-checks/results/registrationRid/ri.reg.1/jobRid/${jobRid}`, {
		runRid: published.runRid, results: [{ name: "not null", status: "PASSED" }],
	});
	expect(replaced.status).toBe("PASSED");
	expect((await call("GET", `/code-checks/results/runRid/${published.runRid}`)).status).toBe("PASSED");
	expect((await call("POST", "/code-checks/results/batch/jobs/summaries", { jobRids: [jobRid] })).latestRunSummariesByJob[jobRid]).toEqual({ total: 2, passed: 2, failed: 0, status: "PASSED" });
});

test("monitoring views aggregate checks, track groups, rules and default actions", async () => {
	const datasetRid = "ri.foundry.main.dataset.monitoring-service-test";
	const now = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: "monitoring-service-test",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: now,
		updatedAt: now,
	});
	const checkRid = await call("POST", "/checks/v2", {
		checkName: "freshness",
		participants: [{ datasetRid, branchId: "master", columnNames: [] }],
	});
	const legacy = await call("POST", "/monitoring/views", {
		name: "legacy",
		checkRids: [checkRid],
	});
	const legacyRid = legacy.monitoringViewRid;
	expect(
		(await call("PUT", "/monitoring/views/bulk", [legacyRid]))[
			`monitoringViews`
		][legacyRid].name,
	).toBe("legacy");
	const aggregate = await call(
		"POST",
		`/monitoring/views/${legacyRid}/aggregate`,
		{},
	);
	expect(aggregate.counts).toEqual({ FAILED: 1 });
	expect(
		(await call("GET", `/monitoring/views/${legacyRid}/overview`))
			.monitoringOverview.reports[0].check.checkRid,
	).toBe(checkRid);
	const group = await call("POST", "/checkgroups", {
		checkGroupName: "g",
		checkRids: [checkRid],
	});
	expect(
		(await call("POST", `/monitoring/check-groups/${group.rid}/aggregate`, {}))
			.counts,
	).toEqual({ FAILED: 1 });
	expect(
		(await call("GET", `/monitoring/check-groups/${group.rid}/overview`))
			.monitoringOverview.reports,
	).toHaveLength(1);
	const empty = await call("POST", "/monitoring/views", { name: "empty" });
	expect(
		(
			await call(
				"POST",
				`/monitoring/views/${empty.monitoringViewRid}/aggregate`,
				{},
			)
		).counts,
	).toEqual({});
	await call(
		"POST",
		`/monitoring/views/${empty.monitoringViewRid}/check-groups/associate/${group.rid}`,
	);
	expect(
		(
			await call(
				"POST",
				`/monitoring/views/${empty.monitoringViewRid}/aggregate`,
				{},
			)
		).counts,
	).toEqual({ FAILED: 1 });
	await call(
		"POST",
		`/monitoring/views/${empty.monitoringViewRid}/check-groups/dissociate/${group.rid}`,
	);
	expect(
		(
			await call(
				"POST",
				`/monitoring/views/${empty.monitoringViewRid}/aggregate`,
				{},
			)
		).counts,
	).toEqual({});

	const view = await call("POST", "/monitoring/v2/views", {
		name: "v2",
		parentFolderRid: "ri.compass.main.folder.root",
	});
	const viewRid = view.monitoringViewRid;
	await call("POST", `/monitoring/v2/views/${viewRid}`, {
		description: "updated",
	});
	expect(
		(await call("PUT", "/monitoring/views/bulk", [viewRid])).monitoringViews[
			viewRid
		].description,
	).toBe("updated");
	expect(
		await call("GET", `/monitoring/v2/monitoring-view/${viewRid}/can-manage`),
	).toBe(true);
	expect(
		await call(
			"GET",
			`/monitoring/v2/monitoring-view/${viewRid}/can-manage-monitoring-view-default-actions`,
		),
	).toBe(true);
	expect(
		await call("GET", "/monitoring/v2/monitoring-view/missing/can-manage"),
	).toBe(false);
	const receiver = { type: "apollo", apollo: { rid: "ri.receiver.1" } };
	await call(
		"POST",
		`/monitoring/v2/monitoring-view/${viewRid}/severities/HIGH/actions/add`,
		{ eventReceiver: receiver },
	);
	expect(
		(await call("GET", "/monitoring/v2/monitoring-view/apollo-event-receivers"))
			.eventReceivers,
	).toContainEqual(receiver);
	await call(
		"POST",
		`/monitoring/v2/monitoring-view/${viewRid}/severities/HIGH/actions/remove`,
		{ eventReceiver: receiver },
	);
	expect(
		(await call("GET", "/monitoring/v2/monitoring-view/apollo-event-receivers"))
			.eventReceivers,
	).not.toContainEqual(receiver);

	await pg`delete from kv where namespace = 'data-health' and key in ('monitor-scopes', 'monitor-exclude-scopes', 'monitor-templates')`;
	const templates = await call(
		"GET",
		"/monitoring/v2/target-types/DATASET/templates",
	);
	expect(templates.availableTemplates.length).toBe(3);
	expect(
		(await call("GET", "/monitoring/v2/target-types/OBJECT/templates"))
			.availableTemplates,
	).toEqual([]);
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/scopes"))
			.availableScopes,
	).toContain("PROJECT_SCOPE");
	expect(
		(await call("GET", "/monitoring/v2/target-types/OBJECT/scopes"))
			.availableScopes,
	).toEqual([]);
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/exclude-scopes"))
			.availableScopes,
	).toContain("FOLDER_SCOPE");
	expect(
		(await call("GET", "/monitoring/v2/target-types/OBJECT/exclude-scopes"))
			.availableScopes,
	).toEqual([]);
	await kvSet("data-health", "monitor-scopes", {
		DATASET: ["SINGLE_TARGET_SCOPE"],
	});
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/scopes"))
			.availableScopes,
	).toEqual(["SINGLE_TARGET_SCOPE"]);
	await kvSet("data-health", "monitor-exclude-scopes", {
		DATASET: ["FOLDER_SCOPE"],
	});
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/exclude-scopes"))
			.availableScopes,
	).toEqual(["FOLDER_SCOPE"]);
	await kvSet("data-health", "monitor-templates", [
		templates.availableTemplates[0],
	]);
	expect(
		(await call("GET", "/monitoring/v2/target-types/DATASET/templates"))
			.availableTemplates,
	).toHaveLength(1);
	const templateRid = templates.availableTemplates[0].templateRid;
	expect(
		Object.keys(
			(
				await call("POST", "/monitoring/v2/templates/latest", {
					rids: [templateRid],
				})
			).monitorTemplates,
		),
	).toEqual([templateRid]);
	await pg`delete from kv where namespace = 'data-health' and key in ('monitor-scopes', 'monitor-exclude-scopes', 'monitor-templates')`;

	const rules = `/monitoring/v2/monitoring-view/${viewRid}/rules`;
	const scope = {
		include: {
			type: "base",
			base: {
				type: "singleTargetScope",
				singleTargetScope: { target: { rid: datasetRid } },
			},
		},
		scopeSpecifiers: [],
	};
	const created = await call("PUT", rules, {
		requests: [
			{
				templateRid,
				monitorName: "rows",
				targetType: "DATASET",
				scope,
				condition: {
					condition: {
						comparator: "LESS_THAN",
						thresholds: { HIGH: { double: 1 } },
					},
				},
			},
		],
	});
	const ruleRid = created.monitorRules[0].monitorRuleRid;
	expect(
		(await call("POST", rules, { monitorRuleRids: [ruleRid] })).monitorRules[0]
			.monitorName,
	).toBe("rows");
	expect(
		(await call("POST", `${rules}/${ruleRid}`, { monitorName: "renamed" }))
			.monitorName,
	).toBe("renamed");
	expect(
		(
			await call("POST", `${rules}/targets`, {
				targetRids: [datasetRid, "missing"],
			})
		).monitorRules[datasetRid][0].monitorRuleRid,
	).toBe(ruleRid);
	expect(
		(
			await call("POST", "/monitoring/v2/target/rules/v2", {
				targetRid: datasetRid,
			})
		).monitorRules[datasetRid],
	).toHaveLength(1);
	expect(
		(
			await call("POST", "/monitoring/v2/targets/rules/v2", {
				targetRids: ["missing"],
			})
		).monitorRules.missing,
	).toEqual([]);
	expect(
		(
			await call("POST", "/monitoring/v2/monitoring/rules/batch", {
				monitorRuleRids: [ruleRid],
			})
		).monitorRules[ruleRid].monitorName,
	).toBe("renamed");
	await call("DELETE", "/monitoring/v2/monitoring/rules", {
		monitorRuleRids: [ruleRid],
	});
	expect(
		(
			await call("POST", "/monitoring/v2/monitoring/rules/batch", {
				monitorRuleRids: [ruleRid],
			})
		).monitorRules,
	).toEqual({});

	const enrollment = await call(
		"POST",
		"/monitoring/v2/enrollment-level-views",
		{ name: "enrollment" },
	);
	expect(
		(
			await call("POST", "/monitoring/v2/enrollment-level-views/get", {})
		).monitoringViews.map((item: { rid: string }) => item.rid),
	).toContain(enrollment.monitoringViewRid);
	await call(
		"DELETE",
		`/monitoring/v2/enrollment-level-views/${enrollment.monitoringViewRid}`,
	);
	expect(
		(
			await call("POST", "/monitoring/v2/enrollment-level-views/get", {
				monitoringViewRids: [enrollment.monitoringViewRid],
			})
		).monitoringViews,
	).toEqual([]);
});
