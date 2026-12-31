self.foundryAipAnalystAppJsonpFunction = self.foundryAipAnalystAppJsonpFunction || [];
const createGlobalBranchDialogModule = (_module, exports, require) => {
	require.d(exports, {
		// biome-ignore lint/correctness/noComponentHookFactories: webpack runtime export name is fixed by the host bundle
		CreateGlobalBranchDialog: () => createDialog,
		createDialog: () => createDialog,
	});

	function requireFirst(ids) {
		let lastError;
		for (const id of ids) {
			try {
				return require(id);
			} catch (error) {
				lastError = error;
			}
		}
		throw lastError;
	}

	const React = requireFirst([658407, 222255]);
	const Blueprint = requireFirst([162325, 102227]);
	const graphql = "/graphql-gateway/api/graphql";
	const createMutation = `mutation CreateGlobalBranchMutation($name: String!, $description: String!, $namespaceRid: RID!, $ontologyRid: RID!) {
		createGlobalBranchV3(name: $name, description: $description, namespaceRid: $namespaceRid, ontologyRid: $ontologyRid) {
			branch { rid name _id }
		}
	}`;

	function close(props) {
		if (typeof props.closeDialog === "function") props.closeDialog();
		else if (typeof props.onClose === "function") props.onClose();
	}

	function branchName(initialDisplayName) {
		const trimmed = String(initialDisplayName || "").trim();
		return trimmed || "New branch";
	}

	function branchRidFromName(name) {
		return `ri.global-branch.main.branch.${name.trim().replace(/\s+/g, "-").toLowerCase()}`;
	}

	function resultRid(payload, fallbackName) {
		const events = String(payload || "")
			.split("\n\n")
			.map((line) => line.trim())
			.filter(Boolean);
		for (const event of events) {
			if (!event.startsWith("data:")) continue;
			const parsed = JSON.parse(event.slice(5));
			const branch = parsed?.data?.createGlobalBranchV3?.branch;
			if (typeof branch?.rid === "string") return branch.rid;
		}
		return branchRidFromName(fallbackName);
	}

	// biome-ignore lint/correctness/noComponentHookFactories: webpack patch components must close over runtime requires
	const DialogComponent = (props) => {
		const [name, setName] = React.useState(() => branchName(props.initialDisplayName));
		const [description, setDescription] = React.useState("");
		const [isSaving, setIsSaving] = React.useState(false);
		const [error, setError] = React.useState(undefined);
		const isOpen = props.isOpen ?? props.isActive ?? true;
		const disabled = isSaving || name.trim().length === 0;
		const submit = React.useCallback(async () => {
			if (disabled) return;
			setIsSaving(true);
			setError(undefined);
			try {
				const response = await fetch(graphql, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						query: createMutation,
						variables: {
							name: name.trim(),
							description,
							namespaceRid: "ri.compass.main.namespace.home",
							ontologyRid: props.defaultSelectedOntologyRid || "ri.ontology.main.ontology.demo",
						},
					}),
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const rid = resultRid(await response.text(), name);
				if (typeof props.onBranchCreated === "function") props.onBranchCreated({ branchRid: rid });
				close(props);
			} catch (e) {
				setError(e instanceof Error ? e.message : String(e));
			} finally {
				setIsSaving(false);
			}
		}, [disabled, name, description, props]);
		return React.createElement(
			Blueprint.Dialog,
			{
				isOpen,
				onClose: () => close(props),
				title: "Create new branch",
			},
			React.createElement(
				"div",
				{ className: Blueprint.Classes.DIALOG_BODY },
				props.disableOntologySelectReason && React.createElement(Blueprint.Callout, { intent: "warning" }, props.disableOntologySelectReason),
				React.createElement(
					Blueprint.FormGroup,
					{ label: "Branch name", labelFor: "aip-analyst-global-branch-name" },
					React.createElement(Blueprint.InputGroup, {
						id: "aip-analyst-global-branch-name",
						autoFocus: true,
						value: name,
						onChange: (event) => setName(event.target.value),
						onKeyDown: (event) => {
							if (event.key === "Enter") submit();
						},
					}),
				),
				React.createElement(
					Blueprint.FormGroup,
					{ label: "Description", labelFor: "aip-analyst-global-branch-description" },
					React.createElement(Blueprint.TextArea, {
						id: "aip-analyst-global-branch-description",
						fill: true,
						value: description,
						onChange: (event) => setDescription(event.target.value),
					}),
				),
				error && React.createElement(Blueprint.Callout, { intent: "danger" }, error),
			),
			React.createElement(
				"div",
				{ className: Blueprint.Classes.DIALOG_FOOTER },
				React.createElement(
					"div",
					{ className: Blueprint.Classes.DIALOG_FOOTER_ACTIONS },
					React.createElement(Blueprint.Button, { onClick: () => close(props), disabled: isSaving }, "Cancel"),
					React.createElement(Blueprint.Button, { intent: "primary", loading: isSaving, disabled, onClick: submit }, "Create branch"),
				),
			),
		);
	};
	const createDialog = DialogComponent;
};
self.foundryAipAnalystAppJsonpFunction.push([
	["77048", "82959"],
	{
		241678: createGlobalBranchDialogModule,
		636736: createGlobalBranchDialogModule,
	},
]);
