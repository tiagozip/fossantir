import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";

const execute = async (payload: unknown) => {
	const url = new URL("http://localhost:6361/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		url,
		path: url.pathname,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => payload,
	});
	if (!response) throw new Error("gateway did not handle linter batch");
	return (await response.text())
		.trim()
		.split("\n\n")
		.map((line) => JSON.parse(line.slice(5)));
};

const scheduleQuery = `query SweepScheduleContainerQuery($spaceRid: RID!) {
	namespace(rid: $spaceRid) {
		metadata { displayName _id }
		linterSweepSchedules {
			rid
			name
			description
			enabled
			namespace { rid _id }
			sweeps(pageSize: 5) { values { rid status startedAt finishedAt _id } }
			_id
		}
		permissions { canManage _id }
		_id
	}
}`;

test("linter rule presets return concrete rule ids", async () => {
	const [result] = await execute({
		query:
			"query RulePresetRulesQuery($rulePreset: LinterRulePreset!) { linterRulesInPreset(rulePreset: $rulePreset) }",
		variables: { rulePreset: "BEST_PRACTICES_RULES" },
	});
	expect(result.data.linterRulesInPreset).toContain("SCHEDULE_HAS_NAME");
	expect(result.data.linterRulesInPreset).toContain("SCHEDULE_HAS_DESCRIPTION");
});

test("linter workspace resolves namespace schedules and schedule lookup", async () => {
	const [container] = await execute({
		query: scheduleQuery,
		variables: { spaceRid: "ri.compass.main.folder.home" },
	});
	const schedules = container.data.namespace.linterSweepSchedules;
	expect(schedules.length).toBeGreaterThan(0);
	const demo = schedules.find(
		(schedule: { rid: string }) => schedule.rid === "ri.linter.main.sweep-schedule.demo",
	);
	expect(demo.name).toBe("Default sweep schedule");
	expect(demo.sweeps.values[0].status).toBe("SUCCEEDED");

	const [lookup] = await execute({
		query:
			"query SweepScheduleNameQuery($rid: RID!) { linterSweepSchedule(rid: $rid) { name enabled _id } }",
		variables: { rid: demo.rid },
	});
	expect(lookup.data.linterSweepSchedule.name).toBe("Default sweep schedule");
	expect(lookup.data.linterSweepSchedule.enabled).toBe(true);
});

test("linter schedule mutations update coherent state", async () => {
	const [container] = await execute({
		query: scheduleQuery,
		variables: { spaceRid: "ri.compass.main.folder.home" },
	});
	const rid = "ri.linter.main.sweep-schedule.demo";
	expect(
		container.data.namespace.linterSweepSchedules.some(
			(schedule: { rid: string }) => schedule.rid === rid,
		),
	).toBe(true);

	const [disabled] = await execute({
		query:
			"mutation DisableSweepScheduleMutation($sweepScheduleRid: RID!) { disableLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid enabled _id } }",
		variables: { sweepScheduleRid: rid },
	});
	expect(disabled.data.disableLinterSweepSchedule.enabled).toBe(false);

	const [enabled] = await execute({
		query:
			"mutation EnableSweepScheduleMutation($sweepScheduleRid: RID!) { enableLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid enabled _id } }",
		variables: { sweepScheduleRid: rid },
	});
	expect(enabled.data.enableLinterSweepSchedule.enabled).toBe(true);

	const [triggered] = await execute({
		query:
			"mutation TriggerSweepScheduleMutation($sweepScheduleRid: RID!) { triggerLinterSweepSchedule(sweepScheduleRid: $sweepScheduleRid) { rid _id } }",
		variables: { sweepScheduleRid: rid },
	});
	expect(triggered.data.triggerLinterSweepSchedule.rid).toBe(rid);
});

test("linter sweeps expose real stats and recommendations resolve by resource", async () => {
	const rid = "ri.linter.main.sweep-schedule.demo";
	const [triggered] = await execute({
		query:
			"mutation TriggerMutation($rid: RID!) { triggerLinterSweepSchedule(rid: $rid) { rid _id } }",
		variables: { rid },
	});
	expect(triggered.errors).toBeUndefined();

	const [sweeps] = await execute({
		query: `query SweepDetails($rid: RID!) {
			linterSweepSchedule(rid: $rid) {
				sweeps(pageSize: 5) {
					values {
						rid status startedAt finishedAt errors
						stats {
							recommendationStats { rule stats { createdCount updatedCount resolvedCount } }
							impactStats { rule stats { createdCount verifiedCount } }
						}
						ruleStatus { rule status }
						_id
					}
				}
				_id
			}
		}`,
		variables: { rid },
	});
	const [latest] = sweeps.data.linterSweepSchedule.sweeps.values;
	expect(latest.status).toBe("SUCCEEDED");
	expect(latest.errors).toEqual([]);
	expect(latest.ruleStatus.length).toBeGreaterThan(0);
	expect(
		latest.stats.recommendationStats.map((entry: { rule: string }) => entry.rule),
	).toContain("USER_SCOPED_SCHEDULE");

	const [recs] = await execute({
		query: `query LinterRecommendationsQuery($rid: RID!) {
			linterRecommendations(limit: 5, clause: {resourceRid: [$rid]}) {
				results { rid hash description { rule englishText } impact { estimatedBatchComputeSavings estimatedTotalSavings } _id }
			}
		}`,
		variables: { rid: "ri.scheduler.main.schedule.demo-orders" },
	});
	const results = recs.data.linterRecommendations.results;
	expect(results.length).toBeGreaterThan(0);
	expect(results[0].description.rule).toBe("USER_SCOPED_SCHEDULE");

	const [none] = await execute({
		query: `query LinterRecommendationsQuery($rid: RID!) {
			linterRecommendations(limit: 5, clause: {resourceRid: [$rid]}) { results { rid _id } }
		}`,
		variables: { rid: "ri.foundry.main.dataset.nothing" },
	});
	expect(none.data.linterRecommendations.results).toEqual([]);
});
