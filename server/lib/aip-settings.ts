import { kvGet, kvWriter } from "../db";
import { productTraits } from "./product-flavor";

type AipSettings = { enabled: boolean };

const settings: AipSettings = { enabled: true };
let loading: Promise<void> | undefined;

const load = () => {
	loading ??= kvGet<Partial<AipSettings>>("aip-settings", "state")
		.then((stored) => {
			Object.assign(settings, stored);
		})
		.catch(() => {
			loading = undefined;
		});
	return loading;
};

const save = kvWriter("aip-settings", "state", () => settings);

export const aipEnabled = () => {
	load();
	return productTraits().aip || settings.enabled;
};

export const aipSettings = async () => {
	await load();
	return { ...settings };
};

export const setAipEnabled = async (enabled: boolean) => {
	await load();
	settings.enabled = enabled;
	await save();
	return aipSettings();
};
