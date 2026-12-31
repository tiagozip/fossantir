import {
	Button,
	Callout,
	Dialog,
	DialogBody,
	DialogFooter,
	FormGroup,
	HTMLTable,
	InputGroup,
	Menu,
	MenuItem,
	Popover,
	Switch,
	Tag,
} from "@blueprintjs/core";
import { useState } from "react";
import { api, Failure, Loading, toast, useLoad } from "./shared";

type OidcConfig = {
	protocol: "oidc" | "oauth2";
	preset: string;
	authorizationEndpoint: string;
	tokenEndpoint: string;
	userinfoEndpoint: string;
	subjectClaim: string;
	emailVerifiedClaim: string;
	hasClientSecret: boolean;
	issuer: string;
	clientId: string;
	clientSecretRef: string;
	scopes: string[];
	usernameClaim: string;
	emailClaim: string;
	displayNameClaim: string;
	allowedEmailDomains: string[];
	autoCreateUsers: boolean;
	defaultGroups: string[];
};
type Provider = {
	id: string;
	type: "password" | "passkey" | "oidc";
	displayName: string;
	enabled: boolean;
	config: Partial<OidcConfig>;
	requireTwoFactor: boolean;
};

type Preset = {
	id: string;
	name: string;
	config: Partial<OidcConfig>;
	help?: string;
};

const presets: Preset[] = [
	{
		id: "google",
		name: "Google",
		config: {
			protocol: "oidc",
			issuer: "https://accounts.google.com",
			scopes: ["openid", "email", "profile"],
			usernameClaim: "email",
		},
		help: "Create an OAuth client of type Web application in Google Cloud under APIs and services, then Credentials.",
	},
	{
		id: "microsoft",
		name: "Microsoft",
		config: {
			protocol: "oidc",
			issuer: "https://login.microsoftonline.com/TENANT_ID/v2.0",
			scopes: ["openid", "email", "profile"],
		},
		help: "Register an app in Microsoft Entra and replace TENANT_ID in the issuer with your directory id.",
	},
	{
		id: "discord",
		name: "Discord",
		config: {
			protocol: "oauth2",
			authorizationEndpoint: "https://discord.com/oauth2/authorize",
			tokenEndpoint: "https://discord.com/api/oauth2/token",
			userinfoEndpoint: "https://discord.com/api/users/@me",
			scopes: ["identify", "email"],
			subjectClaim: "id",
			usernameClaim: "username",
			emailClaim: "email",
			displayNameClaim: "global_name",
			emailVerifiedClaim: "verified",
		},
		help: "Create an application in the Discord developer portal and add the redirect uri under OAuth2.",
	},
	{
		id: "github",
		name: "GitHub",
		config: {
			protocol: "oauth2",
			authorizationEndpoint: "https://github.com/login/oauth/authorize",
			tokenEndpoint: "https://github.com/login/oauth/access_token",
			userinfoEndpoint: "https://api.github.com/user",
			scopes: ["read:user", "user:email"],
			subjectClaim: "id",
			usernameClaim: "login",
			emailClaim: "email",
			displayNameClaim: "name",
		},
		help: "Create an OAuth app under GitHub developer settings.",
	},
	{
		id: "gitlab",
		name: "GitLab",
		config: {
			protocol: "oidc",
			issuer: "https://gitlab.com",
			scopes: ["openid", "email", "profile"],
			usernameClaim: "nickname",
		},
	},
	{
		id: "oidc",
		name: "Other OpenID Connect",
		config: { protocol: "oidc", scopes: ["openid", "email", "profile"] },
		help: "Okta, Auth0, Keycloak, Authentik and most identity providers speak OpenID Connect.",
	},
	{
		id: "oauth2",
		name: "Other OAuth 2.0",
		config: { protocol: "oauth2", subjectClaim: "id" },
	},
];

const base = "/fossantir/api/admin/providers";

const LoginFooter = () => {
	const page = useLoad(() =>
		api<{ show: boolean; text: string }>("/fossantir/api/admin/login-page"),
	);
	const [text, setText] = useState<string>();
	const [saving, setSaving] = useState(false);
	if (!page.data) return null;
	const value = text ?? page.data.text;
	const save = async (show: boolean, next: string) => {
		setSaving(true);
		try {
			await api("/fossantir/api/admin/login-page", {
				method: "PUT",
				body: { show, text: next },
			});
			setText(undefined);
			page.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
		setSaving(false);
	};
	return (
		<div className="fossantir-card" style={{ padding: 16, marginBottom: 16 }}>
			<Switch
				disabled={saving}
				checked={page.data.show}
				label="Show a footer on the login page"
				onChange={() => save(!page.data?.show, value)}
			/>
			<FormGroup
				label="Footer text"
				labelFor="login-footer"
				helperText="Links use [text](https://example.com)."
				style={{ margin: 0 }}
			>
				<InputGroup
					id="login-footer"
					value={value}
					disabled={!page.data.show}
					onChange={(e) => setText(e.currentTarget.value)}
					rightElement={
						<Button
							minimal
							text="Save"
							loading={saving}
							disabled={text === undefined || text === page.data.text}
							onClick={() => save(page.data?.show ?? true, value)}
						/>
					}
				/>
			</FormGroup>
		</div>
	);
};

const split = (value: string) => value.split(/[\s,]+/).filter(Boolean);
const redirectUri = (id: string) =>
	`${location.origin}/login/oidc/${id}/callback`;
const kind = (provider: Provider) =>
	provider.type === "password"
		? "Password"
		: provider.type === "passkey"
			? "Passkeys"
			: (presets.find((p) => p.id === provider.config.preset && !["oidc", "oauth2"].includes(p.id))?.name ??
				(provider.config.protocol === "oauth2" ? "OAuth 2.0" : "OpenID Connect"));

const ProviderDialog = ({
	existing,
	preset,
	onClose,
	onSaved,
}: {
	existing?: Provider;
	preset?: Preset;
	onClose: () => void;
	onSaved: () => void;
}) => {
	const config = existing?.config ?? preset?.config ?? {};
	const [id] = useState(
		() =>
			existing?.id ??
			`oidc-${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("")}`,
	);
	const oauth2 = config.protocol === "oauth2";
	const [name, setName] = useState(
		existing?.displayName ??
			(preset && !["oidc", "oauth2"].includes(preset.id) ? preset.name : ""),
	);
	const [issuer, setIssuer] = useState(config.issuer ?? "");
	const [authorizationEndpoint, setAuthorizationEndpoint] = useState(
		config.authorizationEndpoint ?? "",
	);
	const [tokenEndpoint, setTokenEndpoint] = useState(
		config.tokenEndpoint ?? "",
	);
	const [userinfoEndpoint, setUserinfoEndpoint] = useState(
		config.userinfoEndpoint ?? "",
	);
	const [subjectClaim, setSubjectClaim] = useState(
		config.subjectClaim ?? (oauth2 ? "id" : "sub"),
	);
	const [emailVerifiedClaim, setEmailVerifiedClaim] = useState(
		config.emailVerifiedClaim ?? "email_verified",
	);
	const [clientId, setClientId] = useState(config.clientId ?? "");
	const [secret, setSecret] = useState<string>();
	const [requireTwoFactor, setRequireTwoFactor] = useState(
		existing?.requireTwoFactor ?? false,
	);
	const [scopes, setScopes] = useState(
		(config.scopes ?? ["openid", "email", "profile"]).join(" "),
	);
	const [usernameClaim, setUsernameClaim] = useState(
		config.usernameClaim ?? "preferred_username",
	);
	const [emailClaim, setEmailClaim] = useState(config.emailClaim ?? "email");
	const [displayNameClaim, setDisplayNameClaim] = useState(
		config.displayNameClaim ?? "name",
	);
	const [domains, setDomains] = useState(
		(config.allowedEmailDomains ?? []).join(" "),
	);
	const [groups, setGroups] = useState((config.defaultGroups ?? []).join(" "));
	const [autoCreate, setAutoCreate] = useState(config.autoCreateUsers ?? false);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	const save = async () => {
		setBusy(true);
		setError("");
		const next = {
			protocol: oauth2 ? "oauth2" : "oidc",
			preset: config.preset ?? preset?.id ?? "",
			issuer,
			authorizationEndpoint,
			tokenEndpoint,
			userinfoEndpoint,
			subjectClaim,
			emailVerifiedClaim,
			clientId,
			...(secret === undefined ? {} : { clientSecret: secret }),
			scopes: split(scopes),
			usernameClaim,
			emailClaim,
			displayNameClaim,
			allowedEmailDomains: split(domains),
			defaultGroups: split(groups),
			autoCreateUsers: autoCreate,
		};
		try {
			if (!existing && requireTwoFactor) {
				const created = await api<Provider>(base, {
					method: "POST",
					body: { id, displayName: name, config: next, enabled: false },
				});
				await api(`${base}/${created.id}`, {
					method: "PUT",
					body: { requireTwoFactor },
				});
			} else if (existing)
				await api(`${base}/${existing.id}`, {
					method: "PUT",
					body: { displayName: name, config: next, requireTwoFactor },
				});
			else
				await api(base, {
					method: "POST",
					body: { id, displayName: name, config: next, enabled: false },
				});
			toast(
				existing
					? "Provider saved"
					: "Provider added, turn it on when you are ready",
			);
			onSaved();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	};

	const field = (
		label: string,
		value: string,
		set: (v: string) => void,
		help?: string,
		placeholder?: string,
	) => (
		<FormGroup label={label} helperText={help}>
			<InputGroup
				value={value}
				placeholder={placeholder}
				onChange={(e) => set(e.currentTarget.value)}
			/>
		</FormGroup>
	);

	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={
				existing
					? `Edit ${existing.displayName}`
					: `Add ${preset?.name ?? "a sign-in provider"}`
			}
			icon="log-in"
		>
			<DialogBody>
				{error && (
					<Callout intent="danger" style={{ marginBottom: 12 }}>
						{error}
					</Callout>
				)}
				{preset?.help && !existing && (
					<Callout style={{ marginBottom: 12 }}>{preset.help}</Callout>
				)}
				<FormGroup
					label="Redirect uri"
					helperText="Register this with the provider."
				>
					<InputGroup
						readOnly
						value={redirectUri(id)}
						onFocus={(e) => e.currentTarget.select()}
					/>
				</FormGroup>
				{field("Name", name, setName, "Shown on the log in button.", "Google")}
				{oauth2 ? (
					<>
						{field(
							"Authorization endpoint",
							authorizationEndpoint,
							setAuthorizationEndpoint,
						)}
						{field("Token endpoint", tokenEndpoint, setTokenEndpoint)}
						{field("User info endpoint", userinfoEndpoint, setUserinfoEndpoint)}
					</>
				) : (
					field(
						"Issuer",
						issuer,
						setIssuer,
						undefined,
						"https://accounts.example.com",
					)
				)}
				{field("Client id", clientId, setClientId)}
				<FormGroup
					label="Client secret"
					helperText="Stored encrypted. You can also enter a reference like env:NAME or file:name. Leave empty for a public client that uses PKCE."
				>
					<InputGroup
						type="password"
						autoComplete="off"
						value={secret ?? ""}
						placeholder={
							config.clientSecretRef ||
							(config.hasClientSecret ? "Saved, type to replace" : "")
						}
						onChange={(e) => setSecret(e.currentTarget.value)}
					/>
				</FormGroup>
				{field(
					"Scopes",
					scopes,
					setScopes,
					"Separated by spaces. openid is always included.",
				)}
				{oauth2 && field("Subject field", subjectClaim, setSubjectClaim)}
				{field(
					oauth2 ? "Username field" : "Username claim",
					usernameClaim,
					setUsernameClaim,
				)}
				{field(oauth2 ? "Email field" : "Email claim", emailClaim, setEmailClaim)}
				{oauth2 &&
					field(
						"Email verified field",
						emailVerifiedClaim,
						setEmailVerifiedClaim,
						"An unverified email never links to an existing account.",
					)}
				{field("Display name claim", displayNameClaim, setDisplayNameClaim)}
				{field(
					"Allowed email domains",
					domains,
					setDomains,
					"Separated by spaces. Empty allows every domain.",
				)}
				{field(
					"Default groups",
					groups,
					setGroups,
					"Group names or ids that new accounts join, separated by spaces.",
				)}
				<Switch
					checked={autoCreate}
					onChange={(e) => setAutoCreate(e.currentTarget.checked)}
					label="Create an account on first sign-in"
				/>
				<Switch
					checked={requireTwoFactor}
					onChange={(e) => setRequireTwoFactor(e.currentTarget.checked)}
					label="Also ask for a fossantir two-factor code"
				/>
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text={existing ? "Save" : "Add provider"}
							loading={busy}
							disabled={!name.trim()}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

export const Providers = () => {
	const providers = useLoad(() => api<Provider[]>(base));
	const [editing, setEditing] = useState<Provider | Preset>();

	const toggle = async (provider: Provider, body: Partial<Provider>) => {
		try {
			await api(`${base}/${provider.id}`, { method: "PUT", body });
			providers.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	const remove = async (provider: Provider) => {
		if (!confirm(`Delete the provider ${provider.displayName}?`)) return;
		try {
			await api(`${base}/${provider.id}`, { method: "DELETE" });
			toast("Provider deleted");
			providers.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	if (providers.error) return <Failure message={providers.error} />;
	if (!providers.data) return <Loading />;
	return (
		<div>
			<LoginFooter />
			<div
				style={{
					display: "flex",
					justifyContent: "flex-end",
					alignItems: "center",
					marginBottom: 12,
				}}
			>
				<Popover
					placement="bottom-end"
					content={
						<Menu>
							{presets.map((preset) => (
								<MenuItem
									key={preset.id}
									text={preset.name}
									onClick={() => setEditing(preset)}
								/>
							))}
						</Menu>
					}
				>
					<Button intent="primary" icon="add" text="Add provider" />
				</Popover>
			</div>
			<div className="fossantir-card">
				<HTMLTable style={{ width: "100%" }}>
					<thead>
						<tr>
							<th>Name</th>
							<th>Kind</th>
							<th>Issuer</th>
							<th>Two-factor</th>
							<th>Enabled</th>
							<th style={{ width: 90 }} />
						</tr>
					</thead>
					<tbody>
						{providers.data.map((provider) => (
							<tr key={provider.id}>
								<td>{provider.displayName}</td>
								<td>
									<Tag minimal>{kind(provider)}</Tag>
								</td>
								<td className="fossantir-mono">
									{provider.config.issuer ||
										(provider.config.authorizationEndpoint
											? new URL(provider.config.authorizationEndpoint).host
											: "")}
								</td>
								<td>
									{provider.type !== "passkey" && (
										<Switch
											style={{ margin: 0 }}
											checked={provider.requireTwoFactor}
											aria-label={`Require two-factor for ${provider.displayName}`}
											onChange={() =>
												toggle(provider, {
													requireTwoFactor: !provider.requireTwoFactor,
												})
											}
										/>
									)}
								</td>
								<td>
									<Switch
										style={{ margin: 0 }}
										checked={provider.enabled}
										aria-label={`Enable ${provider.displayName}`}
										onChange={() =>
											toggle(provider, { enabled: !provider.enabled })
										}
									/>
								</td>
								<td>
									{provider.type === "oidc" && (
										<>
											<Button
												minimal
												small
												icon="edit"
												title="Edit"
												onClick={() => setEditing(provider)}
											/>
											<Button
												minimal
												small
												icon="trash"
												intent="danger"
												title="Delete"
												onClick={() => remove(provider)}
											/>
										</>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</HTMLTable>
			</div>
			{editing && (
				<ProviderDialog
					existing={"type" in editing ? editing : undefined}
					preset={"type" in editing ? undefined : editing}
					onClose={() => setEditing(undefined)}
					onSaved={() => {
						setEditing(undefined);
						providers.reload();
					}}
				/>
			)}
		</div>
	);
};
