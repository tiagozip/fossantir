import { kvGet, kvSet, migrate, pg, transaction } from "../db";

export type ApolloEntity = {
	apolloEntityId: string;
	environmentId: string;
	playerId: string;
	productType: string;
	status: "RUNNING" | "STOPPED";
	generation: number;
	config: Record<string, unknown>;
};
export type ApolloPlan = {
	planRid: string;
	createdAt: string;
	entityIds: string[];
	environmentIds: string[];
	action: string;
};
export type PlayerRequest = {
	requestId: string;
	status: "SUCCEEDED";
	playerId: string;
	environmentId: string;
	apolloEntityId: string;
	planRid: string;
	request: Record<string, unknown>;
};
export type ApolloState = {
	requests: PlayerRequest[];
	entities: ApolloEntity[];
	plans: ApolloPlan[];
};
export const readApollo = async (): Promise<ApolloState> =>
	(await kvGet<ApolloState>("apollo", "control-plane")) ?? {
		requests: [],
		entities: [],
		plans: [],
	};
export const changeApollo = async <T>(run: (state: ApolloState) => T) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(711004)`;
		const state = await readApollo();
		const result = run(state);
		await kvSet("apollo", "control-plane", state);
		return result;
	});
};
export const appendPlan = (state: ApolloState, entity: ApolloEntity, action: string) => {
	const plan: ApolloPlan = {
		planRid: `ri.apollo.main.plan.${crypto.randomUUID()}`,
		createdAt: new Date().toISOString(),
		entityIds: [entity.apolloEntityId],
		environmentIds: [entity.environmentId],
		action,
	};
	state.plans.push(plan);
	return plan;
};
