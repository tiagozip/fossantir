import { kvGet, kvWriter } from "../db";

export const products = ["foundry", "aip", "gotham", "maven"] as const;
export type Product = (typeof products)[number];

export const isProduct = (value: unknown): value is Product =>
	typeof value === "string" && (products as readonly string[]).includes(value);

const traits: Record<
	Product,
	{ title: string; platforms: string[]; athena: boolean; aip: boolean }
> = {
	foundry: { title: "Foundry", platforms: ["FOUNDRY"], athena: false, aip: false },
	aip: { title: "AIP", platforms: ["FOUNDRY"], athena: false, aip: true },
	gotham: {
		title: "Gotham",
		platforms: ["FOUNDRY", "GOTHAM"],
		athena: true,
		aip: false,
	},
	maven: {
		title: "Maven",
		platforms: ["FOUNDRY", "GOTHAM"],
		athena: true,
		aip: true,
	},
};

const state: { product: Product } = {
	product: isProduct(process.env.FOSSANTIR_PRODUCT)
		? process.env.FOSSANTIR_PRODUCT
		: "foundry",
};

const stored = await kvGet<{ product?: unknown }>("product-flavor", "state").catch(
	() => undefined,
);
if (isProduct(stored?.product)) state.product = stored.product;

const save = kvWriter("product-flavor", "state", () => state);

export const product = () => state.product;

export const productTraits = () => traits[state.product];

export const productView = () => ({
	product: state.product,
	...traits[state.product],
	options: products.map((id) => ({ id, title: traits[id].title })),
});

export const setProduct = async (next: Product) => {
	state.product = next;
	await save();
	return productView();
};
