import { AnchorButton, Button, Callout, Checkbox, FormGroup, HTMLSelect, Radio, RadioGroup, Switch } from "@blueprintjs/core";
import { useEffect, useState } from "react";
import { api, Failure, Loading, mountApp, Page, toast, useLoad } from "./shared";

type ProductId = "foundry" | "aip" | "gotham" | "maven";
type ProductView = {
	product: ProductId;
	title: string;
	options: { id: ProductId; title: string }[];
};

const base = "/fossantir/api/admin/product";

const notes: Record<ProductId, string> = {
	foundry: "The data platform and its apps.",
	aip: "Foundry with AIP turned on for everyone.",
	gotham: "Foundry plus the Gotham apps. Workspace home opens Gotham.",
	maven: "Foundry with AIP plus Gaia, Workbench, Maverick and LogX. Workspace home opens Gotham.",
};

const PublicLinksSwitch = () => {
	const settings = useLoad(() => api<{ enabled: boolean }>("/fossantir/api/admin/public-links"));
	const [busy, setBusy] = useState(false);
	if (settings.loading && !settings.data) return <Loading />;
	if (settings.error) return <Failure message={settings.error} />;
	const toggle = async (enabled: boolean) => {
		setBusy(true);
		try {
			await api("/fossantir/api/admin/public-links", { method: "PUT", body: { enabled } });
			await toast(enabled ? "Public links turned on" : "Public links turned off. Existing links stop working.");
			settings.reload();
		} catch (e) {
			await toast((e as Error).message, "danger");
		}
		setBusy(false);
	};
	return (
		<div className="fossantir-card fossantir-pad" style={{ marginTop: 12 }}>
			<Switch
				checked={settings.data?.enabled ?? false}
				disabled={busy}
				label="Public share links"
				onChange={(e) => toggle(e.currentTarget.checked)}
			/>
			<span className="fossantir-muted">Lets people share Gotham content with anyone who has the link. Turning this off stops every existing link.</span>
		</div>
	);
};

type SourceCreators = "everyone" | "admins" | "groups";

const SourceCreationSetting = () => {
	const settings = useLoad(() => api<{ creators: SourceCreators; groupIds: string[] }>("/fossantir/api/admin/source-creation"));
	const groups = useLoad(() => api<{ id: string; name: string }[]>("/fossantir/api/admin/groups"));
	const [busy, setBusy] = useState(false);
	if (settings.loading && !settings.data) return <Loading />;
	if (settings.error) return <Failure message={settings.error} />;
	const current = settings.data ?? { creators: "everyone" as const, groupIds: [] };
	const update = async (creators: SourceCreators, groupIds: string[]) => {
		setBusy(true);
		try {
			await api("/fossantir/api/admin/source-creation", { method: "PUT", body: { creators, groupIds } });
			settings.reload();
		} catch (e) {
			await toast((e as Error).message, "danger");
		}
		setBusy(false);
	};
	return (
		<div className="fossantir-card fossantir-pad" style={{ marginTop: 12 }}>
			<FormGroup label="Who can create sources" labelFor="source-creators" helperText="Admins can always create sources.">
				<HTMLSelect
					id="source-creators"
					value={current.creators}
					disabled={busy}
					onChange={(e) => update(e.currentTarget.value as SourceCreators, current.groupIds)}
					options={[
						{ value: "everyone", label: "Everyone" },
						{ value: "admins", label: "Admins only" },
						{ value: "groups", label: "Members of chosen groups" },
					]}
				/>
			</FormGroup>
			{current.creators === "groups" &&
				(groups.data ?? []).map((group) => (
					<Checkbox
						key={group.id}
						label={group.name}
						disabled={busy}
						checked={current.groupIds.includes(group.id)}
						onChange={(e) =>
							update(
								"groups",
								e.currentTarget.checked ? [...current.groupIds, group.id] : current.groupIds.filter((id) => id !== group.id),
							)
						}
					/>
				))}
		</div>
	);
};

const App = () => {
	const state = useLoad(() => api<ProductView>(base));
	const [choice, setChoice] = useState<ProductId>();
	const [saving, setSaving] = useState(false);
	useEffect(() => {
		if (state.data) setChoice(state.data.product);
	}, [state.data]);

	if (state.loading && !state.data) return <Loading />;
	if (state.error) return <Failure message={state.error} />;
	if (!state.data || !choice) return null;

	const save = async () => {
		setSaving(true);
		try {
			const next = await api<ProductView>(base, {
				method: "PUT",
				body: { product: choice },
			});
			await toast(`This instance now shows as ${next.title}. Reload open tabs to see it.`);
			state.reload();
		} catch (e) {
			await toast((e as Error).message, "danger");
		} finally {
			setSaving(false);
		}
	};

	return (
		<Page
			title="Product"
			icon="application"
			actions={
				<Button
					intent="primary"
					text="Save"
					loading={saving}
					disabled={choice === state.data.product}
					onClick={save}
				/>
			}
		>
			<div className="fossantir-card fossantir-pad">
				<RadioGroup
					label="Choose the product this instance presents itself as"
					selectedValue={choice}
					onChange={(event) => setChoice(event.currentTarget.value as ProductId)}
				>
					{state.data.options.map((option) => (
						<Radio
							key={option.id}
							value={option.id}
							labelElement={
								<span>
									{option.title}
									<span className="fossantir-muted"> {notes[option.id]}</span>
								</span>
							}
						/>
					))}
				</RadioGroup>
				<Callout intent="primary" icon="info-sign">
					This changes the platform title, the app list and where the workspace
					opens. Data and permissions stay the same.
				</Callout>
				{(state.data.product === "gotham" || state.data.product === "maven") && (
					<AnchorButton
						style={{ marginTop: 12 }}
						icon="cog"
						text="Choose Gotham apps"
						href="/workspace/gotham-settings"
						target="_top"
					/>
				)}
			</div>
			<PublicLinksSwitch />
			<SourceCreationSetting />
		</Page>
	);
};

mountApp(App);
