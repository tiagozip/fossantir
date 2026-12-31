self.foundryMachineryAppJsonpFunction ??= [];
self.foundryMachineryAppJsonpFunction.push([
	["92449"],
	{
		402832: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const Blueprint = require(102227);
			const h = React.createElement;
			const emptyDefinition = { type: "v2", v2: { nodes: [], edges: [] } };
			const formatTime = (value) => {
				const date = new Date(value);
				return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
			};
			const loadProcesses = async () => {
				const response = await fetch("/compass/api/search?limit=500", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ filter: { type: "machinery-process" } }),
				});
				if (!response.ok) throw new Error(`Search failed with ${response.status}`);
				const results = await response.json();
				return results
					.map((entry) => entry.result)
					.sort((a, b) => String(b.modified?.time ?? b.created?.time ?? "").localeCompare(String(a.modified?.time ?? a.created?.time ?? "")));
			};
			const CreateDialog = ({ isOpen, onClose, onCreated }) => {
				const [name, setName] = React.useState("");
				const [error, setError] = React.useState();
				const [busy, setBusy] = React.useState(false);
				const submit = async (event) => {
					event?.preventDefault();
					const trimmed = name.trim();
					if (!trimmed) return;
					setBusy(true);
					setError(undefined);
					const response = await fetch("/machinery/api/v2/process/create", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ name: trimmed, definition: emptyDefinition }),
					}).catch(() => null);
					setBusy(false);
					if (!response?.ok) {
						setError(response?.status === 409 ? "A resource with this name already exists in Home." : "Could not create the process.");
						return;
					}
					setName("");
					onCreated(await response.json());
				};
				return h(
					Blueprint.Dialog,
					{ isOpen, onClose, title: "New process", icon: "flows" },
					h(
						"form",
						{ onSubmit: submit },
						h(
							Blueprint.DialogBody,
							null,
							h(
								Blueprint.FormGroup,
								{ label: "Name", labelFor: "machinery-new-process-name", helperText: error, intent: error ? "danger" : "none" },
								h(Blueprint.InputGroup, {
									id: "machinery-new-process-name",
									autoFocus: true,
									value: name,
									placeholder: "Process name",
									onChange: (event) => setName(event.target.value),
								}),
							),
						),
						h(Blueprint.DialogFooter, {
							actions: [
								h(Blueprint.Button, { key: "cancel", text: "Cancel", onClick: onClose }),
								h(Blueprint.Button, { key: "create", type: "submit", intent: "primary", text: "Create", loading: busy, disabled: !name.trim() }),
							],
						}),
					),
				);
			};
			const MachineryHome = () => {
				const [state, setState] = React.useState({ status: "loading" });
				const [creating, setCreating] = React.useState(false);
				const [filter, setFilter] = React.useState("");
				const refresh = React.useCallback(() => {
					loadProcesses().then(
						(processes) => setState({ status: "ready", processes }),
						(error) => setState({ status: "error", message: String(error.message ?? error) }),
					);
				}, []);
				React.useEffect(refresh, [refresh]);
				const visible = state.status === "ready" ? state.processes.filter((process) => process.name.toLowerCase().includes(filter.trim().toLowerCase())) : [];
				const header = h(
					"div",
					{ style: { display: "flex", alignItems: "center", gap: 12, marginBottom: 16 } },
					h(Blueprint.Icon, { icon: "flows", size: 20 }),
					h("h2", { className: Blueprint.Classes.HEADING, style: { margin: 0, flex: 1 } }, "Machinery"),
					h(Blueprint.InputGroup, {
						leftIcon: "search",
						placeholder: "Filter processes",
						value: filter,
						onChange: (event) => setFilter(event.target.value),
						style: { width: 240 },
					}),
					h(Blueprint.Button, { intent: "primary", icon: "plus", text: "New process", onClick: () => setCreating(true) }),
				);
				const body =
					state.status === "loading"
						? h(Blueprint.NonIdealState, { icon: h(Blueprint.Spinner, null) })
						: state.status === "error"
							? h(Blueprint.NonIdealState, { icon: "error", title: "Could not load processes", description: state.message })
							: visible.length === 0
								? h(Blueprint.NonIdealState, {
										icon: "flows",
										title: filter.trim() ? "No matching processes" : "No processes yet",
										description: "Machinery processes model how objects move between states. Create one to get started.",
									})
								: h(
										Blueprint.HTMLTable,
										{ interactive: true, striped: true, style: { width: "100%" } },
										h("thead", null, h("tr", null, h("th", null, "Name"), h("th", null, "Description"), h("th", null, "Last modified"), h("th", null, "Created"))),
										h(
											"tbody",
											null,
											visible.map((process) =>
												h(
													"tr",
													{ key: process.rid },
													h("td", null, h("a", { href: `/workspace/machinery-app/process/view/${process.rid}` }, process.name)),
													h("td", null, process.description ?? ""),
													h("td", null, formatTime(process.modified?.time ?? process.created?.time)),
													h("td", null, formatTime(process.created?.time)),
												),
											),
										),
									);
				return h(
					"div",
					{ style: { padding: 24, height: "100%", overflow: "auto", boxSizing: "border-box" } },
					header,
					h(Blueprint.Card, { style: { padding: 0 } }, h("div", { style: { padding: state.status === "ready" && visible.length ? 0 : 32 } }, body)),
					h(CreateDialog, {
						isOpen: creating,
						onClose: () => setCreating(false),
						onCreated: () => {
							setCreating(false);
							refresh();
						},
					}),
				);
			};
			require.d(exports, { MachineryHome: () => MachineryHome });
		},
	},
]);
