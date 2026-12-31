import {
	Button,
	Checkbox,
	Dialog,
	DialogBody,
	DialogFooter,
	FormGroup,
	HTMLTable,
	InputGroup,
	NonIdealState,
	Tab,
	Tabs,
	Tag,
} from "@blueprintjs/core";
import { useState } from "react";
import { Providers } from "./providers";
import {
	api,
	Failure,
	Loading,
	mountApp,
	Page,
	toast,
	useLoad,
} from "./shared";

type User = {
	id: string;
	username: string;
	displayName: string;
	email: string;
	status: string;
	isAdmin: boolean;
	avatar?: string | null;
	directAdmin?: boolean;
	adminViaGroup?: boolean;
	roles?: string[];
	directRoles?: string[];
	inheritedRoles?: string[];
	hasPassword: boolean;
	passkeys: number;
	twoFactor?: boolean;
	lastSeenAt: string | null;
};
type Group = {
	id: string;
	name: string;
	description: string;
	members: string[];
	orgAdmin: boolean;
	roles: string[];
};
type RoleDefinition = {
	id: string;
	displayName: string;
	description: string;
};
type RolesPayload = {
	roles: RoleDefinition[];
};
type Session = {
	id: string;
	userId: string;
	createdAt: string;
	expiresAt: string;
	lastSeenAt: string;
	ip: string | null;
	userAgent: string | null;
};
type Passkey = {
	id: string;
	name: string;
	createdAt: string;
	lastUsedAt: string | null;
};

const base = "/fossantir/api/admin";
const when = (value: string | null) =>
	value ? new Date(value).toLocaleString() : "Never";

const PasswordDialog = ({
	user,
	onClose,
	onDone,
}: {
	user: User;
	onClose: () => void;
	onDone: () => void;
}) => {
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const save = async () => {
		setBusy(true);
		try {
			await api(`${base}/users/${user.id}/password`, {
				method: "POST",
				body: { password },
			});
			toast(
				`Password reset for ${user.username}, their sessions were signed out`,
			);
			onDone();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	};
	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={`Reset password for ${user.username}`}
			icon="key"
		>
			<DialogBody>
				<FormGroup
					label="New password"
					helperText={error || "At least 12 characters."}
					intent={error ? "danger" : "none"}
				>
					<InputGroup
						type="password"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						autoFocus
					/>
				</FormGroup>
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Reset password"
							loading={busy}
							disabled={!password}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

const PasskeyDialog = ({
	user,
	onClose,
	onDone,
}: {
	user: User;
	onClose: () => void;
	onDone: () => void;
}) => {
	const keys = useLoad(() =>
		api<Passkey[]>(`${base}/users/${user.id}/passkeys`),
	);
	const remove = async (key: Passkey) => {
		try {
			await api(
				`${base}/users/${user.id}/passkeys/${encodeURIComponent(key.id)}`,
				{ method: "DELETE" },
			);
			toast("Passkey removed");
			keys.reload();
			onDone();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};
	return (
		<Dialog
			isOpen
			onClose={onClose}
			title={`Passkeys for ${user.username}`}
			icon="id-number"
		>
			<DialogBody>
				{keys.loading && !keys.data && <Loading />}
				{keys.error && <Failure message={keys.error} />}
				{keys.data?.length === 0 && (
					<NonIdealState
						icon="id-number"
						title="No passkeys"
						description="This user has not registered a passkey."
					/>
				)}
				{Boolean(keys.data?.length) && (
					<HTMLTable compact style={{ width: "100%" }}>
						<thead>
							<tr>
								<th>Name</th>
								<th>Added</th>
								<th>Last used</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{keys.data?.map((key) => (
								<tr key={key.id}>
									<td>{key.name}</td>
									<td>{when(key.createdAt)}</td>
									<td>{when(key.lastUsedAt)}</td>
									<td>
										<Button
											minimal
											small
											icon="trash"
											intent="danger"
											title="Remove"
											onClick={() => remove(key)}
										/>
									</td>
								</tr>
							))}
						</tbody>
					</HTMLTable>
				)}
			</DialogBody>
		</Dialog>
	);
};

const RolesDialog = ({
	title,
	allRoles,
	selectedRoles,
	inheritedRoles = [],
	onClose,
	onSave,
}: {
	title: string;
	allRoles: RoleDefinition[];
	selectedRoles: string[];
	inheritedRoles?: string[];
	onClose: () => void;
	onSave: (roles: string[]) => Promise<void>;
}) => {
	const [roles, setRoles] = useState<string[]>(selectedRoles);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const inherited = new Set(inheritedRoles);

	const toggle = (roleId: string, checked: boolean) => {
		setRoles((prev) =>
			checked
				? [...new Set([...prev, roleId])]
				: prev.filter((id) => id !== roleId),
		);
	};

	const save = async () => {
		setBusy(true);
		setError("");
		try {
			await onSave(roles);
			onClose();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	};

	return (
		<Dialog isOpen onClose={onClose} title={title} icon="shield">
			<DialogBody>
				{error && <Failure message={error} />}
				{allRoles.map((role) => (
					<div key={role.id} style={{ marginBottom: 10 }}>
						<Checkbox
							checked={roles.includes(role.id)}
							onChange={(e) =>
								toggle(role.id, (e.target as HTMLInputElement).checked)
							}
							labelElement={
								<span>
									<strong>{role.displayName}</strong>{" "}
									{inherited.has(role.id) && (
										<Tag minimal intent="success" style={{ marginLeft: 4 }}>
											Inherited from group
										</Tag>
									)}
								</span>
							}
						/>
						<div
							className="fossantir-muted"
							style={{ marginLeft: 24, fontSize: 12 }}
						>
							{role.description}
						</div>
					</div>
				))}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button
							intent="primary"
							text="Save roles"
							loading={busy}
							onClick={save}
						/>
					</>
				}
			/>
		</Dialog>
	);
};

const Users = () => {
	const users = useLoad(() => api<User[]>(`${base}/users`));
	const rolesMeta = useLoad(() => api<RolesPayload>(`${base}/roles`));
	const [password, setPassword] = useState<User>();
	const [passkeys, setPasskeys] = useState<User>();
	const [editingRoles, setEditingRoles] = useState<User>();

	const signOut = async (user: User) => {
		try {
			await api(`${base}/users/${user.id}/sessions`, { method: "DELETE" });
			toast(`Signed ${user.username} out everywhere`);
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	const resetTwoFactor = async (user: User) => {
		if (
			!confirm(
				`Turn off two-factor for ${user.username}? They will be signed out and can set it up again.`,
			)
		)
			return;
		try {
			await api(`${base}/users/${user.id}/2fa`, { method: "DELETE" });
			toast(`Two-factor is off for ${user.username}`);
			users.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	const removeAvatar = async (user: User) => {
		if (!confirm(`Remove the profile picture of ${user.username}?`)) return;
		try {
			await fetch(`/avatars/api/users/${user.id}`, { method: "DELETE" }).then((r) => {
				if (!r.ok) throw new Error(`request failed with ${r.status}`);
			});
			toast(`Removed the profile picture of ${user.username}`);
			users.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		}
	};

	if (users.error) return <Failure message={users.error} />;
	if (!users.data) return <Loading />;
	const roleNames = new Map(
		(rolesMeta.data?.roles ?? []).map((r) => [r.id, r.displayName]),
	);
	return (
		<div className="fossantir-card">
			<HTMLTable style={{ width: "100%" }}>
				<thead>
					<tr>
						<th>User</th>
						<th>Email</th>
						<th>Organization roles</th>
						<th>Sign-in</th>
						<th>Last seen</th>
						<th style={{ width: 190 }} />
					</tr>
				</thead>
				<tbody>
					{users.data.map((user) => {
						const effectiveRoles =
							user.roles ??
							(user.isAdmin ? ["organization-administrator"] : []);
						const inherited = new Set(user.inheritedRoles ?? []);
						return (
							<tr key={user.id}>
								<td>
									{user.avatar && <img className="fossantir-avatar" src={user.avatar} alt="" width={20} height={20} />}
									{user.displayName || user.username}{" "}
									<span className="fossantir-muted">{user.username}</span>{" "}
									{user.isAdmin && (
										<Tag minimal intent="primary">
											{user.adminViaGroup && !user.directAdmin
												? "Admin (group)"
												: "Admin"}
										</Tag>
									)}{" "}
									{user.status === "disabled" && (
										<Tag minimal intent="warning">
											Disabled
										</Tag>
									)}
								</td>
								<td>
									{user.email || <span className="fossantir-muted">None</span>}
								</td>
								<td>
									{effectiveRoles.length === 0 && (
										<span className="fossantir-muted">Member</span>
									)}
									{effectiveRoles.map((roleId) => (
										<Tag
											key={roleId}
											minimal
											intent={
												roleId === "organization-administrator"
													? "primary"
													: "none"
											}
											style={{ marginRight: 4, marginBottom: 2 }}
										>
											{roleNames.get(roleId) ?? roleId}
											{inherited.has(roleId) &&
											!(user.directRoles ?? []).includes(roleId)
												? " (group)"
												: ""}
										</Tag>
									))}
								</td>
								<td>
									{user.hasPassword && (
										<Tag minimal icon="key" style={{ marginRight: 4 }}>
											Password
										</Tag>
									)}
									{user.passkeys > 0 && (
										<Tag minimal icon="id-number" style={{ marginRight: 4 }}>
											{user.passkeys} passkey{user.passkeys === 1 ? "" : "s"}
										</Tag>
									)}
									{user.twoFactor && (
										<Tag minimal intent="success" icon="mobile-phone">
											Two-factor
										</Tag>
									)}
									{!user.hasPassword && !user.passkeys && (
										<span className="fossantir-muted">
											Identity provider only
										</span>
									)}
								</td>
								<td>{when(user.lastSeenAt)}</td>
								<td>
									<Button
										minimal
										small
										icon="shield"
										title="Organization roles"
										onClick={() => setEditingRoles(user)}
									/>
									<Button
										minimal
										small
										icon="key"
										title="Reset password"
										onClick={() => setPassword(user)}
									/>
									<Button
										minimal
										small
										icon="id-number"
										title="Passkeys"
										onClick={() => setPasskeys(user)}
									/>
									{user.twoFactor && (
										<Button
											minimal
											small
											icon="mobile-phone"
											title="Turn off two-factor"
											onClick={() => resetTwoFactor(user)}
										/>
									)}
									{user.avatar && (
										<Button
											minimal
											small
											icon="mugshot"
											title="Remove profile picture"
											onClick={() => removeAvatar(user)}
										/>
									)}
									<Button
										minimal
										small
										icon="log-out"
										title="Sign out everywhere"
										onClick={() => signOut(user)}
									/>
								</td>
							</tr>
						);
					})}
				</tbody>
			</HTMLTable>
			{editingRoles && rolesMeta.data && (
				<RolesDialog
					title={`Organization roles for ${editingRoles.username}`}
					allRoles={rolesMeta.data.roles}
					selectedRoles={
						editingRoles.directRoles ??
						(editingRoles.directAdmin ? ["organization-administrator"] : [])
					}
					inheritedRoles={editingRoles.inheritedRoles ?? []}
					onClose={() => setEditingRoles(undefined)}
					onSave={async (nextRoles) => {
						await api(`${base}/users/${editingRoles.id}`, {
							method: "PUT",
							body: { roles: nextRoles },
						});
						toast(`Updated roles for ${editingRoles.username}`);
						users.reload();
					}}
				/>
			)}
			{password && (
				<PasswordDialog
					user={password}
					onClose={() => setPassword(undefined)}
					onDone={() => {
						setPassword(undefined);
						users.reload();
					}}
				/>
			)}
			{passkeys && (
				<PasskeyDialog
					user={passkeys}
					onClose={() => setPasskeys(undefined)}
					onDone={users.reload}
				/>
			)}
		</div>
	);
};

const Groups = () => {
	const groups = useLoad(() => api<Group[]>(`${base}/groups`));
	const rolesMeta = useLoad(() => api<RolesPayload>(`${base}/roles`));
	const [editingGroup, setEditingGroup] = useState<Group>();
	if (groups.error) return <Failure message={groups.error} />;
	if (!groups.data) return <Loading />;
	const roleNames = new Map(
		(rolesMeta.data?.roles ?? []).map((r) => [r.id, r.displayName]),
	);
	return (
		<div className="fossantir-card">
			{groups.data.length === 0 && (
				<NonIdealState
					icon="people"
					title="No groups"
					description="Create groups in Control Panel to grant organization roles to teams."
				/>
			)}
			{groups.data.length > 0 && (
				<HTMLTable style={{ width: "100%" }}>
					<thead>
						<tr>
							<th>Group</th>
							<th>Description</th>
							<th>Members</th>
							<th>Organization roles</th>
							<th style={{ width: 80 }} />
						</tr>
					</thead>
					<tbody>
						{groups.data.map((group) => (
							<tr key={group.id}>
								<td>
									<strong>{group.name}</strong>
								</td>
								<td>
									{group.description || (
										<span className="fossantir-muted">None</span>
									)}
								</td>
								<td>{group.members.length}</td>
								<td>
									{group.roles.length === 0 && (
										<span className="fossantir-muted">None</span>
									)}
									{group.roles.map((roleId) => (
										<Tag
											key={roleId}
											minimal
											intent={
												roleId === "organization-administrator"
													? "primary"
													: "none"
											}
											style={{ marginRight: 4 }}
										>
											{roleNames.get(roleId) ?? roleId}
										</Tag>
									))}
								</td>
								<td>
									<Button
										minimal
										small
										icon="shield"
										title="Group roles"
										onClick={() => setEditingGroup(group)}
									/>
								</td>
							</tr>
						))}
					</tbody>
				</HTMLTable>
			)}
			{editingGroup && rolesMeta.data && (
				<RolesDialog
					title={`Organization roles for ${editingGroup.name}`}
					allRoles={rolesMeta.data.roles}
					selectedRoles={editingGroup.roles}
					onClose={() => setEditingGroup(undefined)}
					onSave={async (nextRoles) => {
						await api(`${base}/groups/${editingGroup.id}`, {
							method: "PUT",
							body: { roles: nextRoles },
						});
						toast(`Updated roles for ${editingGroup.name}`);
						groups.reload();
					}}
				/>
			)}
		</div>
	);
};

const Sessions = () => {
	const sessions = useLoad(() => api<Session[]>(`${base}/sessions`));
	const users = useLoad(() => api<User[]>(`${base}/users`));
	if (sessions.error) return <Failure message={sessions.error} />;
	if (!sessions.data || !users.data) return <Loading />;
	const names = new Map(users.data.map((u) => [u.id, u.username]));
	return (
		<div className="fossantir-card">
			{sessions.data.length === 0 && (
				<NonIdealState icon="log-in" title="No active sessions" />
			)}
			{sessions.data.length > 0 && (
				<HTMLTable style={{ width: "100%" }}>
					<thead>
						<tr>
							<th>User</th>
							<th>Address</th>
							<th>Browser</th>
							<th>Last seen</th>
							<th>Expires</th>
						</tr>
					</thead>
					<tbody>
						{sessions.data.map((session) => (
							<tr key={session.id}>
								<td>{names.get(session.userId) ?? session.userId}</td>
								<td className="fossantir-mono">{session.ip ?? "Unknown"}</td>
								<td
									className="fossantir-muted"
									style={{
										maxWidth: 320,
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
									}}
								>
									{session.userAgent ?? "Unknown"}
								</td>
								<td>{when(session.lastSeenAt)}</td>
								<td>{when(session.expiresAt)}</td>
							</tr>
						))}
					</tbody>
				</HTMLTable>
			)}
		</div>
	);
};

type Organization = {
	rid: string;
	name: string;
	members: string[];
	createdAt: string;
	default: boolean;
};

const organizationsBase = "/fossantir/api/organizations";

const MembersDialog = ({
	organization,
	users,
	onClose,
	onSaved,
}: {
	organization: Organization;
	users: User[];
	onClose: () => void;
	onSaved: () => void;
}) => {
	const [selected, setSelected] = useState(new Set(organization.members));
	const [saving, setSaving] = useState(false);
	const toggle = (id: string) => {
		const next = new Set(selected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		setSelected(next);
	};
	const save = async () => {
		setSaving(true);
		try {
			await api(`${organizationsBase}/${encodeURIComponent(organization.rid)}/members`, {
				method: "PUT",
				body: { members: [...selected] },
			});
			toast(`Updated members of ${organization.name}`);
			onSaved();
			onClose();
		} catch (e) {
			toast((e as Error).message, "danger");
		} finally {
			setSaving(false);
		}
	};
	return (
		<Dialog isOpen title={`Members of ${organization.name}`} onClose={onClose}>
			<DialogBody>
				<p className="fossantir-muted">
					Members see only this organization's projects, datasets, connections and audit entries.
				</p>
				{users.map((user) => (
					<Checkbox
						key={user.id}
						checked={selected.has(user.id)}
						label={`${user.displayName || user.username} (${user.username})`}
						onChange={() => toggle(user.id)}
					/>
				))}
			</DialogBody>
			<DialogFooter
				actions={
					<>
						<Button text="Cancel" onClick={onClose} />
						<Button intent="primary" text="Save members" loading={saving} onClick={save} />
					</>
				}
			/>
		</Dialog>
	);
};

const Organizations = () => {
	const organizations = useLoad(() => api<{ organizations: Organization[] }>(organizationsBase));
	const users = useLoad(() => api<User[]>(`${base}/users`));
	const [name, setName] = useState("");
	const [creating, setCreating] = useState(false);
	const [editing, setEditing] = useState<Organization>();
	if (organizations.error) return <Failure message={organizations.error} />;
	if (!organizations.data || !users.data) return <Loading />;
	const names = new Map(users.data.map((u) => [u.id, u.username]));
	const create = async () => {
		if (!name.trim()) {
			toast("Enter a name for the organization", "danger");
			return;
		}
		setCreating(true);
		try {
			await api(organizationsBase, { method: "POST", body: { name: name.trim() } });
			toast(`Created ${name.trim()}`);
			setName("");
			organizations.reload();
		} catch (e) {
			toast((e as Error).message, "danger");
		} finally {
			setCreating(false);
		}
	};
	return (
		<div className="fossantir-card">
			<form
				style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 16 }}
				onSubmit={(event) => {
					event.preventDefault();
					void create();
				}}
			>
				<FormGroup label="New organization" labelFor="organization-name" style={{ margin: 0, flex: 1 }}>
					<InputGroup
						id="organization-name"
						value={name}
						placeholder="Acme"
						onChange={(event) => setName(event.target.value)}
					/>
				</FormGroup>
				<Button type="submit" intent="primary" icon="add" text="Create organization" loading={creating} />
			</form>
			<HTMLTable style={{ width: "100%" }}>
				<thead>
					<tr>
						<th>Organization</th>
						<th>Members</th>
						<th style={{ width: 160 }} />
					</tr>
				</thead>
				<tbody>
					{organizations.data.organizations.map((organization) => (
						<tr key={organization.rid}>
							<td>
								<strong>{organization.name}</strong>
								{organization.default && (
									<Tag minimal style={{ marginLeft: 8 }}>
										Default
									</Tag>
								)}
							</td>
							<td>
								{organization.default ? (
									<span className="fossantir-muted">Everyone who is in no other organization</span>
								) : organization.members.length === 0 ? (
									<span className="fossantir-muted">No members yet</span>
								) : (
									organization.members.map((id) => names.get(id) ?? id).join(", ")
								)}
							</td>
							<td>
								{!organization.default && (
									<Button
										minimal
										small
										icon="people"
										text="Edit members"
										style={{ whiteSpace: "nowrap" }}
										onClick={() => setEditing(organization)}
									/>
								)}
							</td>
						</tr>
					))}
				</tbody>
			</HTMLTable>
			{editing && (
				<MembersDialog
					organization={editing}
					users={users.data}
					onClose={() => setEditing(undefined)}
					onSaved={organizations.reload}
				/>
			)}
		</div>
	);
};

const App = () => (
	<Page title="Access" icon="shield">
		<Tabs id="access" renderActiveTabPanelOnly>
			<Tab id="users" title="People" panel={<Users />} />
			<Tab id="groups" title="Groups & roles" panel={<Groups />} />
			<Tab id="organizations" title="Organizations" panel={<Organizations />} />
			<Tab id="providers" title="Sign-in methods" panel={<Providers />} />
			<Tab id="sessions" title="Active sessions" panel={<Sessions />} />
		</Tabs>
	</Page>
);

mountApp(App);
