import { AnchorButton, Button, Callout, FormGroup, Intent, Menu, MenuItem, NonIdealState, SegmentedControl, Spinner, Switch, TagInput } from "@blueprintjs/core";
import type { IconName } from "@blueprintjs/icons";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./settings.css";
import { IconFor, useArtifactTitle } from "./ui";

export type GothamSettings = {
	product: string;
	admin: boolean;
	apps: Record<string, { enabled: boolean }>;
	defaults: { gaiaBasemap: "imagery" | "dark"; gaiaMode: "2d" | "globe"; workbenchStages: string[] };
};

let cached: Promise<GothamSettings> | undefined;

export const loadGothamSettings = () => {
	cached ??= fetch("/gotham/api/settings", { credentials: "same-origin" }).then((r) => {
		if (!r.ok) throw new Error(`${r.status} /gotham/api/settings`);
		return r.json() as Promise<GothamSettings>;
	});
	cached.catch(() => {
		cached = undefined;
	});
	return cached;
};

export const useGothamSettings = () => {
	const [settings, setSettings] = useState<GothamSettings>();
	useEffect(() => {
		let live = true;
		loadGothamSettings()
			.then((s) => live && setSettings(s))
			.catch(() => {});
		const update = (e: Event) => setSettings((e as CustomEvent<GothamSettings>).detail);
		addEventListener("gotham:settings", update);
		return () => {
			live = false;
			removeEventListener("gotham:settings", update);
		};
	}, []);
	return settings;
};

const productNames: Record<string, string> = { foundry: "Foundry", aip: "AIP", gotham: "Gotham", maven: "Maven" };

const appInfo: Record<string, { color: string; text: string }> = {
	gaia: { color: "#2D72D2", text: "Plot objects on a 2D map or a globe." },
	graph: { color: "#7961DB", text: "Lay out objects and their links to explore a network." },
	explorer: { color: "#00A396", text: "Search, filter and chart objects by type." },
	workbench: { color: "#C87619", text: "Track items through stages on a board." },
	dossier: { color: "#238551", text: "Write documents that embed live objects." },
	browser: { color: "#8F99A8", text: "Read the source documents behind objects." },
	sheets: { color: "#29A634", text: "Work with object data in a spreadsheet." },
	slides: { color: "#D1980B", text: "Build presentations from your analysis." },
	chat: { color: "#4C90F0", text: "Message other users in channels." },
	inbox: { color: "#CD4246", text: "Read notifications and shared items." },
	warroom: { color: "#D33D17", text: "Coordinate a team around a shared map and feed." },
	logx: { color: "#96622D", text: "Follow shipments, stock and supply routes." },
	maverick: { color: "#DB2C6F", text: "Run models over object data and review their output." },
	video: { color: "#9D3F9D", text: "Watch and annotate video feeds." },
};

type Page = "apps" | "defaults" | "product";

const pages: { id: Page; icon: IconName; label: string }[] = [
	{ id: "apps", icon: "applications", label: "Applications" },
	{ id: "defaults", icon: "settings", label: "Defaults" },
	{ id: "product", icon: "cube", label: "Product" },
];

export const Settings = ({ apps }: { apps: { id: string; name: string; icon: IconName }[] }) => {
	useArtifactTitle("Gotham settings");
	const loaded = useGothamSettings();
	const [draft, setDraft] = useState<GothamSettings>();
	const [saving, setSaving] = useState(false);
	const [status, setStatus] = useState<{ intent: Intent; text: string }>();
	const [page, setPage] = useState<Page>("apps");
	const rootRef = useRef<HTMLDivElement>(null);
	const discardButton = useRef<HTMLButtonElement>(null);
	const saveButton = useRef<HTMLButtonElement>(null);
	const restoreFocus = useRef<"save" | "discard">();
	useEffect(() => {
		if (loaded) setDraft(loaded);
	}, [loaded]);
	const dirty = Boolean(draft && JSON.stringify({ a: draft.apps, d: draft.defaults }) !== JSON.stringify({ a: loaded?.apps, d: loaded?.defaults }));
	useLayoutEffect(() => {
		if (saving || !restoreFocus.current) return;
		const source = restoreFocus.current;
		restoreFocus.current = undefined;
		if (document.activeElement !== document.body) return;
		if (source === "save" && dirty) {
			saveButton.current?.focus();
			return;
		}
		rootRef.current?.querySelector<HTMLElement>(".gx-settings-nav [role=menuitem].bp6-active, .gx-settings-nav [role=menuitem]")?.focus();
	}, [dirty, saving]);
	if (!draft) return <NonIdealState icon={<Spinner size={24} />} />;
	const readOnly = !draft.admin;
	const listed = apps.filter((app) => app.id !== "settings");
	const allOn = listed.every((app) => draft.apps[app.id]?.enabled);
	const setDefaults = (patch: Partial<GothamSettings["defaults"]>) => setDraft({ ...draft, defaults: { ...draft.defaults, ...patch } });
	const toggle = (id: string, enabled: boolean) => setDraft({ ...draft, apps: { ...draft.apps, [id]: { enabled } } });
	const toggleAll = (enabled: boolean) => setDraft({ ...draft, apps: Object.fromEntries(listed.map((app) => [app.id, { enabled }])) });
	const save = async () => {
		if (saving) return;
		restoreFocus.current = document.activeElement === saveButton.current ? "save" : undefined;
		setSaving(true);
		setStatus(undefined);
		try {
			const response = await fetch("/gotham/api/settings", {
				method: "PUT",
				credentials: "same-origin",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ apps: draft.apps, defaults: draft.defaults }),
			}).catch(() => undefined);
			if (!response?.ok) {
				setStatus({ intent: Intent.DANGER, text: "Couldn't save settings." });
				return;
			}
			const next = (await response.json()) as GothamSettings;
			cached = Promise.resolve(next);
			setDraft(next);
			dispatchEvent(new CustomEvent("gotham:settings", { detail: next }));
			setStatus({ intent: Intent.SUCCESS, text: "Settings saved." });
		} finally {
			setSaving(false);
		}
	};
	const current = pages.find((p) => p.id === page) as (typeof pages)[number];
	return (
		<div ref={rootRef} className="gx-settings">
			<nav className="gx-settings-nav" aria-label="Settings">
				<div className="gx-settings-brand">
					<IconFor name="cog" size={20} />
					<span>Gotham settings</span>
				</div>
				<Menu className="gx-settings-menu">
					{pages.map((p) => (
						<MenuItem key={p.id} icon={p.icon} text={p.label} active={page === p.id} onClick={() => setPage(p.id)} />
					))}
				</Menu>
				<Menu className="gx-settings-menu gx-settings-menu-end">
					<MenuItem icon="share" text="Open Control Panel" href="/workspace/fossantir-product" />
				</Menu>
			</nav>
			<div className="gx-settings-main">
				<header className="gx-settings-head">
					<Button variant="minimal" icon="arrow-left" aria-label="Back to applications" disabled={page === "apps"} onClick={() => setPage("apps")} />
					<span className="gx-settings-crumb">Gotham settings</span>
					<IconFor name="chevron-right" />
					<h1>{current.label}</h1>
				</header>
				<div className="gx-settings-scroll">
					{readOnly && (
						<Callout intent={Intent.WARNING} icon="lock">
							Only admins can change these settings.
						</Callout>
					)}
					{status && <Callout intent={status.intent}>{status.text}</Callout>}
					{page === "apps" && (
						<section className="gx-settings-card">
							<div className="gx-settings-card-head">
								<h2>Enable all applications</h2>
								<Switch large aria-label="Enable all applications" checked={allOn} disabled={readOnly} onChange={(e) => toggleAll(e.currentTarget.checked)} />
							</div>
							<div className="gx-settings-card-body">
								<h3>Workspace applications</h3>
								<p>Turned off apps are hidden from the launcher and the workspace.</p>
								<ul className="gx-settings-apps">
									{listed.map((app) => (
										<li key={app.id}>
											<span className="gx-settings-tile" style={{ color: appInfo[app.id]?.color, background: `${appInfo[app.id]?.color ?? "#8F99A8"}26` }}>
												<IconFor name={app.icon} size={20} color={appInfo[app.id]?.color} />
											</span>
											<span className="gx-settings-app">
												<strong>{app.name}</strong>
												{appInfo[app.id] && <span>{appInfo[app.id].text}</span>}
											</span>
											<Switch
												large
												aria-label={app.name}
												checked={draft.apps[app.id]?.enabled ?? false}
												disabled={readOnly}
												onChange={(e) => toggle(app.id, e.currentTarget.checked)}
											/>
										</li>
									))}
								</ul>
							</div>
						</section>
					)}
					{page === "defaults" && (
						<section className="gx-settings-card">
							<div className="gx-settings-card-head">
								<h2>Defaults for new work</h2>
							</div>
							<div className="gx-settings-card-body">
								<FormGroup label="Gaia basemap">
									<SegmentedControl
										options={[
											{ label: "Imagery", value: "imagery" },
											{ label: "Dark", value: "dark" },
										]}
										value={draft.defaults.gaiaBasemap}
										disabled={readOnly}
										onValueChange={(value) => setDefaults({ gaiaBasemap: value as "imagery" | "dark" })}
									/>
								</FormGroup>
								<FormGroup label="Gaia opens in">
									<SegmentedControl
										options={[
											{ label: "2D map", value: "2d" },
											{ label: "Globe", value: "globe" },
										]}
										value={draft.defaults.gaiaMode}
										disabled={readOnly}
										onValueChange={(value) => setDefaults({ gaiaMode: value as "2d" | "globe" })}
									/>
								</FormGroup>
								<FormGroup label="Workbench stages" helperText="Used for new boards, in order.">
									<TagInput values={draft.defaults.workbenchStages} disabled={readOnly} addOnBlur onChange={(values) => setDefaults({ workbenchStages: values.map(String) })} />
								</FormGroup>
							</div>
						</section>
					)}
					{page === "product" && (
						<section className="gx-settings-card">
							<div className="gx-settings-card-head">
								<h2>Product</h2>
								<AnchorButton variant="minimal" icon="share" text="Change in Control Panel" href="/workspace/fossantir-product" />
							</div>
							<div className="gx-settings-card-body">
								<p>
									This instance runs as <strong>{productNames[draft.product] ?? draft.product}</strong>.
									{draft.product === "maven" && " Maven turns on Gaia, Workbench, Maverick and LogX by default."}
								</p>
							</div>
						</section>
					)}
				</div>
				<footer className="gx-settings-foot">
					<Button ref={discardButton} text="Discard changes" disabled={!dirty || saving || readOnly} onClick={() => {
						if (!loaded || saving) return;
						restoreFocus.current = document.activeElement === discardButton.current ? "discard" : undefined;
						setDraft(loaded);
					}} />
					<Button ref={saveButton} intent={Intent.PRIMARY} text="Save changes" loading={saving} disabled={!dirty || readOnly} onClick={save} />
				</footer>
			</div>
		</div>
	);
};
