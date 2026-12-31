self.foundryModelStudioAppJsonpFunction ??= [];
self.foundryModelStudioAppJsonpFunction.push([
	["91180"],
	{
		78338: (_e, t, a) => {
			a.r(t);
			a.d(t, { SaveResourceDialogContent: () => SaveResourceDialogContent });
			const bp = a(102227);
			const icons = a(961093);
			const React = a(222255);
			const h = React.createElement;

			const FOLDERS = new Set(["folder", "project"]);

			const getJson = async (path) => {
				const response = await fetch(`/compass/api${path}`, {
					headers: { accept: "application/json" },
				});
				if (!response.ok) throw new Error(`${response.status} ${path}`);
				return response.json();
			};

			const loadFolder = async (rid) => {
				const folder =
					rid == null
						? await getJson("/folders/home/v2")
						: await getJson(`/resources/${encodeURIComponent(rid)}`);
				const children = await getJson(
					`/folders/${encodeURIComponent(folder.rid)}/children?limit=200`,
				);
				return {
					folder,
					folders: (children.values ?? []).filter((child) =>
						FOLDERS.has(child.type),
					),
				};
			};

			const SaveResourceDialogContent = ({
				defaultFileName = "",
				initialRid,
				includeDescription = false,
				requireFileName = true,
				onCancel,
				onSave,
			}) => {
				const [name, setName] = React.useState(defaultFileName);
				const [description, setDescription] = React.useState("");
				const [location, setLocation] = React.useState(initialRid ?? null);
				const [state, setState] = React.useState({ loading: true });
				const [saving, setSaving] = React.useState(false);

				React.useEffect(() => {
					let live = true;
					setState((previous) => ({ ...previous, loading: true }));
					loadFolder(location)
						.then((loaded) => {
							if (live) setState({ loading: false, ...loaded });
						})
						.catch((error) => {
							if (live) setState({ loading: false, error: error.message });
						});
					return () => {
						live = false;
					};
				}, [location]);

				const parentRid = state.folder?.rid;
				const trimmed = name.trim();
				const canSave =
					parentRid != null && !saving && (!requireFileName || trimmed.length > 0);

				const handleSave = React.useCallback(async () => {
					if (!canSave) return;
					setSaving(true);
					try {
						await onSave({
							name: trimmed,
							description: description.trim() || undefined,
							parentResource: { rid: parentRid },
							cbacMarkingIds: [],
							organizationRids: [],
						});
					} finally {
						setSaving(false);
					}
				}, [canSave, description, onSave, parentRid, trimmed]);

				const ancestors = state.folder?.namedAncestors ?? [];
				const crumbs = ancestors.map((ancestor) => ({
					text: ancestor.name,
					icon: "folder-close",
					onClick:
						ancestor.rid === parentRid
							? undefined
							: () => setLocation(ancestor.rid),
				}));

				const folderList = state.error
					? h(bp.NonIdealState, {
							icon: h(icons.ErrorIcon, null),
							description: state.error,
						})
					: state.folders?.length
						? h(
								bp.Menu,
								null,
								state.folders.map((folder) =>
									h(bp.MenuItem, {
										key: folder.rid,
										icon:
											folder.type === "project"
												? h(icons.ProjectsIcon, null)
												: h(icons.FolderCloseIcon, null),
										text: folder.name,
										onClick: () => setLocation(folder.rid),
									}),
								),
							)
						: h(bp.NonIdealState, {
								icon: state.loading
									? h(bp.Spinner, { size: 20 })
									: h(icons.FolderOpenIcon, null),
								description: state.loading ? undefined : "No folders here",
							});

				return h(
					React.Fragment,
					null,
					h(
						bp.DialogBody,
						null,
						h(
							bp.FormGroup,
							{ label: "Name", labelFor: "save-resource-name-input" },
							h(bp.InputGroup, {
								id: "save-resource-name-input",
								value: name,
								autoFocus: true,
								leftIcon: "document",
								onChange: (event) => setName(event.target.value),
								onKeyDown: (event) => {
									if (event.key === "Enter") handleSave();
								},
							}),
						),
						includeDescription
							? h(
									bp.FormGroup,
									{
										label: "Description",
										labelFor: "save-resource-description-input",
									},
									h(bp.InputGroup, {
										id: "save-resource-description-input",
										value: description,
										onChange: (event) => setDescription(event.target.value),
									}),
								)
							: null,
						h(
							bp.FormGroup,
							{ label: "Location" },
							h(bp.Breadcrumbs, { items: crumbs }),
							h(
								"div",
								{
									style: {
										maxHeight: 240,
										overflowY: "auto",
										border: "1px solid var(--bp-surface-border-color-default, rgba(17, 20, 24, 0.15))",
										borderRadius: 2,
									},
								},
								folderList,
							),
						),
					),
					h(bp.DialogFooter, {
						actions: h(
							React.Fragment,
							null,
							h(bp.Button, { text: "Cancel", onClick: onCancel }),
							h(bp.Button, {
								intent: "primary",
								text: "Save",
								loading: saving,
								disabled: !canSave,
								onClick: handleSave,
							}),
						),
					}),
				);
			};
		},
	},
]);
