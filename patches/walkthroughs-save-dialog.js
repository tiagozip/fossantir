(self.foundryAipAssistTutorialsAppJsonpFunction =
	self.foundryAipAssistTutorialsAppJsonpFunction || []).push([
	["24399", "62820", "13673"],
	{
		795158: function (_e, t, a) {
			a.r(t);
			a.d(t, { SaveResourceDialogContent: () => SaveResourceDialogContent });
			const bp = a(102227);
			const icons = a(961093);
			const React = a(222255);

			const DEFAULT_PARENT_RID =
				"ri.compass.main.folder.a1b2c3d4-0000-0000-0000-000000000002";

			const SaveResourceDialogContent = ({
				defaultFileName = "",
				initialRid,
				includeDescription = false,
				requireFileName = true,
				onCancel,
				onSave,
			}) => {
				const [name, setName] = React.useState(
					defaultFileName || "Untitled walkthrough",
				);
				const [description, setDescription] = React.useState("");
				const [parentRid, setParentRid] = React.useState(
					initialRid || DEFAULT_PARENT_RID,
				);
				const [saving, setSaving] = React.useState(false);

				const handleSave = React.useCallback(async () => {
					const trimmed = name.trim();
					if (requireFileName && !trimmed) return;
					setSaving(true);
					try {
						await onSave({
							name: trimmed || "Untitled walkthrough",
							description: description.trim() || undefined,
							parentResource: { rid: parentRid || DEFAULT_PARENT_RID },
							cbacMarkingIds: [],
							organizationRids: [],
						});
					} finally {
						setSaving(false);
					}
				}, [description, name, onSave, parentRid, requireFileName]);

				return React.createElement(
					React.Fragment,
					null,
					React.createElement(
						bp.DialogBody,
						null,
						React.createElement(
							bp.FormGroup,
							{ label: "Name", labelFor: "save-resource-name-input" },
							React.createElement(bp.InputGroup, {
								id: "save-resource-name-input",
								value: name,
								placeholder: "Enter name...",
								autoFocus: true,
								onChange: (ev) => setName(ev.target.value),
								onKeyDown: (ev) => {
									if (ev.key === "Enter") handleSave();
								},
							}),
						),
						includeDescription
							? React.createElement(
									bp.FormGroup,
									{
										label: "Description",
										labelFor: "save-resource-desc-input",
									},
									React.createElement(bp.InputGroup, {
										id: "save-resource-desc-input",
										value: description,
										placeholder: "Optional description...",
										onChange: (ev) => setDescription(ev.target.value),
									}),
								)
							: null,
						React.createElement(
							bp.FormGroup,
							{
								label: "Location",
								labelFor: "save-resource-folder-input",
							},
							React.createElement(bp.InputGroup, {
								id: "save-resource-folder-input",
								leftIcon: React.createElement(icons.FolderCloseIcon, null),
								value: parentRid,
								onChange: (ev) => setParentRid(ev.target.value),
							}),
						),
					),
					React.createElement(
						bp.DialogFooter,
						{
							actions: React.createElement(
								React.Fragment,
								null,
								React.createElement(bp.Button, {
									text: "Cancel",
									onClick: onCancel,
									disabled: saving,
								}),
								React.createElement(bp.Button, {
									intent: bp.Intent.PRIMARY,
									text: "Save",
									loading: saving,
									disabled: requireFileName && !name.trim(),
									onClick: handleSave,
								}),
							),
						},
					),
				);
			};
		},
		889492: function (_e, t, a) {
			a.r(t);
			a.d(t, { MoveResourceDialogContent: () => MoveResourceDialogContent });
			const bp = a(102227);
			const icons = a(961093);
			const React = a(222255);

			const DEFAULT_PARENT_RID =
				"ri.compass.main.folder.a1b2c3d4-0000-0000-0000-000000000002";

			const MoveResourceDialogContent = ({
				initialRid,
				onCancel,
				onResult,
			}) => {
				const [destinationRid, setDestinationRid] = React.useState(
					initialRid || DEFAULT_PARENT_RID,
				);
				return React.createElement(
					React.Fragment,
					null,
					React.createElement(
						bp.DialogBody,
						null,
						React.createElement(
							bp.FormGroup,
							{ label: "Destination folder" },
							React.createElement(bp.InputGroup, {
								leftIcon: React.createElement(icons.FolderCloseIcon, null),
								value: destinationRid,
								onChange: (ev) => setDestinationRid(ev.target.value),
							}),
						),
					),
					React.createElement(
						bp.DialogFooter,
						{
							actions: React.createElement(
								React.Fragment,
								null,
								React.createElement(bp.Button, {
									text: "Cancel",
									onClick: onCancel,
								}),
								React.createElement(bp.Button, {
									intent: bp.Intent.PRIMARY,
									text: "Select",
									onClick: () =>
										onResult({
											destinationResource: { rid: destinationRid },
										}),
								}),
							),
						},
					),
				);
			};
		},
	},
]);
