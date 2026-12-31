import { kvGet, kvWriter } from "../db";

type PublicLinkSettings = { enabled: boolean };

const settings: PublicLinkSettings = { enabled: false };
let loading: Promise<void> | undefined;

const load = () => {
	loading ??= kvGet<Partial<PublicLinkSettings>>("public-link-settings", "state")
		.then((stored) => {
			Object.assign(settings, stored);
		})
		.catch(() => {
			loading = undefined;
		});
	return loading;
};

const save = kvWriter("public-link-settings", "state", () => settings);

export const publicLinkSettings = async () => {
	await load();
	return { ...settings };
};

export const publicLinksEnabled = async () => (await publicLinkSettings()).enabled;

export const setPublicLinksEnabled = async (enabled: boolean) => {
	await load();
	settings.enabled = enabled;
	await save();
	return publicLinkSettings();
};
