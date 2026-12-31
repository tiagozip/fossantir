import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { createSession, createUser, deleteUser } from "../lib/accounts";
import { recordAudit } from "../lib/audit";
import { fallbackUser, userContext } from "../lib/current-user";
import { me, resources } from "../lib/store";
import { loadServices } from "../router";
import { trashedRids } from "../services/compass";
import { objectTypes, rowsOfAsync } from "../services/phonograph2-objects";
import { usageAccountRid } from "../services/usage-aggregator";
import valueMetrics from "../services/value-metrics";
import { operationRequest as call } from "./operation-request";
import { routedOperationRequest as routed } from "./routed-operation-request";

beforeAll(async () => {
	await loadServices();
});

const enrollment =
	"ri.resource-policy-manager..resource-management-enrollment.fossantir";
const enrollmentScope = { type: "enrollmentRid", enrollmentRid: enrollment };
const accountScope = {
	type: "usageAccountRid",
	usageAccountRid,
};
const member = {
	...fallbackUser,
	id: crypto.randomUUID(),
	isAdmin: false,
	roles: [],
};

test("metric widgets persist per scope, reindex on delete and enforce enrollment permissions", async () => {
	const setPath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/set-widgets`;
	const getPath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/get-widgets`;
	const deletePath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/delete-widget`;
	const w0 = {
		position: 0,
		metadata: { title: "Datasets", icon: "database" },
		type: {
			type: "typeCompassResourceCount",
			typeCompassResourceCount: { compassResourceType: "FOUNDRY_DATASET" },
		},
	};
	const w1 = {
		position: 1,
		metadata: { title: "Users", icon: "people" },
		type: {
			type: "typeUserCount",
			typeUserCount: { userCountType: "ALL_USERS" },
		},
	};
	try {
		await call(valueMetrics, setPath, "POST", {
			scope: enrollmentScope,
			metricWidgets: [w1, w0],
		});
		await call(valueMetrics, setPath, "POST", {
			scope: accountScope,
			metricWidgets: [w0],
		});

		expect(
			(
				await call(valueMetrics, getPath, "POST", {
					scope: enrollmentScope,
				})
			).metricWidgets,
		).toEqual([w0, w1]);
		const storedKey = JSON.stringify([enrollment, "enrollmentRid", enrollment]);
		expect(await kvGet("value-metric-widgets", storedKey)).toEqual([w0, w1]);
		expect(
			(
				await call(valueMetrics, getPath, "POST", {
					scope: accountScope,
				})
			).metricWidgets,
		).toEqual([w0]);

		await call(valueMetrics, deletePath, "DELETE", {
			scope: enrollmentScope,
			position: 0,
		});
		expect(
			(
				await call(valueMetrics, getPath, "POST", {
					scope: enrollmentScope,
				})
			).metricWidgets,
		).toEqual([{ ...w1, position: 0 }]);
		expect(await kvGet("value-metric-widgets", storedKey)).toEqual([{ ...w1, position: 0 }]);

		expect(
			(await call(valueMetrics, getPath, "POST", { scope: accountScope })).metricWidgets,
		).toEqual([w0]);
		await call(valueMetrics, setPath, "POST", {
			scope: accountScope,
			metricWidgets: [w0, { ...w1, position: w0.position }],
		}, 400);
		expect(
			(await call(valueMetrics, getPath, "POST", { scope: accountScope })).metricWidgets,
		).toEqual([w0]);

		const sparse = { ...w0, position: 3 };
		await call(valueMetrics, setPath, "POST", { scope: accountScope, metricWidgets: [sparse] });
		await call(valueMetrics, deletePath, "DELETE", { scope: accountScope, position: 0 });
		expect(
			(await call(valueMetrics, getPath, "POST", { scope: accountScope })).metricWidgets,
		).toEqual([sparse]);

		await call(valueMetrics, setPath, "POST", {
			scope: accountScope,
			metricWidgets: [{ ...w1, position: 0 }],
		}, 400);

		const missingAccount = await call(
			valueMetrics,
			getPath,
			"POST",
			{
				scope: {
					type: "usageAccountRid",
					usageAccountRid: "ri.resource-policy-manager..usage-account.missing",
				},
			},
			404,
		);
		expect(missingAccount.errorName).toBe(
			"UsageAggregator:UsageAccountNotFoundInEnrollment",
		);

		await userContext.run(member, async () => {
			await call(
				valueMetrics,
				setPath,
				"POST",
				{ scope: enrollmentScope, metricWidgets: [] },
				403,
			);
		});
	} finally {
		await call(valueMetrics, setPath, "POST", {
			scope: enrollmentScope,
			metricWidgets: [],
		});
		await call(valueMetrics, setPath, "POST", {
			scope: accountScope,
			metricWidgets: [],
		});
	}
});

test("get-value computes live compass, ontology, user and interaction counts", async () => {
	const base = `/usage-aggregator/api/metric-widgets/enrollment/${encodeURIComponent(enrollment)}/get-value`;
	const datasetCount = async () =>
		(
			await call(valueMetrics, base, "POST", {
				scope: enrollmentScope,
				type: {
					type: "typeCompassResourceCount",
					typeCompassResourceCount: { compassResourceType: "FOUNDRY_DATASET" },
				},
			})
		).value.safeLongValue as number;

	const beforeDatasets = await datasetCount();
	const tempRid = `ri.foundry.main.dataset.value-metrics-${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid: tempRid,
		name: "temp-metrics-dataset",
		type: "dataset",
		parent: null,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	try {
		expect(await datasetCount()).toBe(beforeDatasets + 1);
		trashedRids.add(tempRid);
		expect(await datasetCount()).toBe(beforeDatasets);
	} finally {
		trashedRids.delete(tempRid);
		const idx = resources.findIndex((r) => r.rid === tempRid);
		if (idx >= 0) resources.splice(idx, 1);
	}

	const ordersType =
		objectTypes().find((t) => t.id === "orders") ?? objectTypes()[0];
	expect(ordersType).toBeDefined();
	const expectedRows = (await rowsOfAsync(ordersType)).length;
	const ontologyValue = await call(valueMetrics, base, "POST", {
		scope: enrollmentScope,
		type: {
			type: "typeOntologyResourceCount",
			typeOntologyResourceCount: { objectTypeRid: ordersType.rid },
		},
	});
	expect(ontologyValue.value).toEqual({
		type: "safeLongValue",
		safeLongValue: expectedRows,
	});

	const beforeInteractions = (
		await call(valueMetrics, base, "POST", {
			scope: enrollmentScope,
			type: {
				type: "typeOntologyObjectTypeInteractionCount",
				typeOntologyObjectTypeInteractionCount: {
					ontologyObjectTypeRid: ordersType.rid,
				},
			},
		})
	).value.safeLongValue as number;
	await recordAudit({
		action: "ontology.read",
		outcome: "success",
		rid: ordersType.rid,
		service: "phonograph2",
	});
	const afterInteractions = (
		await call(valueMetrics, base, "POST", {
			scope: enrollmentScope,
			type: {
				type: "typeOntologyObjectTypeInteractionCount",
				typeOntologyObjectTypeInteractionCount: {
					ontologyObjectTypeRid: ordersType.rid,
				},
			},
		})
	).value.safeLongValue as number;
	expect(afterInteractions).toBe(beforeInteractions + 1);

	const beforeActive = (
		await call(valueMetrics, base, "POST", {
			scope: enrollmentScope,
			type: {
				type: "typeUserCount",
				typeUserCount: { userCountType: "ACTIVE_USERS" },
			},
		})
	).value.safeLongValue as number;
	const suffix = crypto.randomUUID().slice(0, 8);
	const user = await createUser({
		username: `metrics-user-${suffix}`,
		displayName: "Metrics User",
		email: `metrics-${suffix}@example.com`,
	});
	try {
		await createSession(user.id, "127.0.0.1", "bun-test");
		const afterActive = (
			await call(valueMetrics, base, "POST", {
				scope: enrollmentScope,
				type: {
					type: "typeUserCount",
					typeUserCount: { userCountType: "ACTIVE_USERS" },
				},
			})
		).value.safeLongValue as number;
		expect(afterActive).toBe(beforeActive + 1);
	} finally {
		await deleteUser(user.id);
	}
});

test("router dispatches metric widget CRUD and live value queries under usage-aggregator", async () => {
	const setPath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/set-widgets`;
	const getPath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/get-widgets`;
	const deletePath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/delete-widget`;
	const valuePath = `/usage-aggregator/api/metric-widgets/enrollment/${enrollment}/get-value`;
	const widget = {
		position: 0,
		metadata: { title: "All users", icon: "people" },
		type: { type: "typeUserCount", typeUserCount: { userCountType: "ALL_USERS" } },
	};
	const suffix = crypto.randomUUID().slice(0, 8);
	const user = await createUser({
		username: `routed-metrics-${suffix}`,
		displayName: "Routed Metrics User",
		email: `routed-metrics-${suffix}@example.com`,
	});
	try {
		await routed(setPath, "POST", { scope: enrollmentScope, metricWidgets: [widget] });
		expect((await routed(getPath, "POST", { scope: enrollmentScope })).metricWidgets).toEqual([widget]);
		const totalUsers = await routed(valuePath, "POST", { scope: enrollmentScope, type: widget.type });
		expect(totalUsers.value.safeLongValue).toBeGreaterThanOrEqual(1);
		await deleteUser(user.id);
		const afterDelete = await routed(valuePath, "POST", { scope: enrollmentScope, type: widget.type });
		expect(afterDelete.value.safeLongValue).toBe(totalUsers.value.safeLongValue - 1);
		await routed(deletePath, "DELETE", { scope: enrollmentScope, position: 0 });
		expect((await routed(getPath, "POST", { scope: enrollmentScope })).metricWidgets).toEqual([]);
	} finally {
		await deleteUser(user.id).catch(() => undefined);
		await routed(setPath, "POST", { scope: enrollmentScope, metricWidgets: [] });
	}
});
