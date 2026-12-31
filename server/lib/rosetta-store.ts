import { kvGet, kvSet, migrate, pg, transaction } from "../db";

export type RosettaPage = { reference: string; title: string; content: string; section?: string };
export type RosettaProduct = {
	productId: string;
	title: string;
	description?: string;
	pages: RosettaPage[];
	errors: Record<string, unknown>[];
	services: { serviceId: string; title: string; definition: Record<string, unknown> }[];
};
export type RosettaState = { products: Record<string, RosettaProduct>; general: RosettaPage[] };
const namespace = "rosetta";
export const readRosetta = async (): Promise<RosettaState> =>
	(await kvGet<RosettaState>(namespace, "publications")) ?? { products: {}, general: [] };
export const changeRosetta = async (change: (state: RosettaState) => void) => {
	await migrate();
	await transaction(async () => {
		await pg`select pg_advisory_xact_lock(726144)`;
		const state = await readRosetta();
		change(state);
		await kvSet(namespace, "publications", state);
	});
};
export const pageLink = (productId: string | undefined, reference: string) =>
	`/workspace/documentation/${productId ? `product/${encodeURIComponent(productId)}` : "general"}/${encodeURIComponent(reference)}`;
