self.foundryAipAnalystAppJsonpFunction ??= [];
self.foundryAipAnalystAppJsonpFunction.push([
	["61959"],
	{
		838598: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const HelperContents = ({ selectedPanelId, selectedEntity, onSelectPanelId }) => {
				const title = selectedPanelId === "access-roles" ? "Share" : "Details";
				const resource = selectedEntity?.resource ?? selectedEntity;
				return React.createElement(
					"div",
					{
						style: {
							padding: 20,
							minWidth: 360,
							maxWidth: 480,
							display: "flex",
							flexDirection: "column",
							gap: 12,
						},
					},
					React.createElement(
						"div",
						{ style: { display: "flex", justifyContent: "space-between", gap: 12 } },
						React.createElement("h3", { style: { margin: 0 } }, title),
						React.createElement(
							"button",
							{ className: "bp6-button bp6-minimal", onClick: () => onSelectPanelId?.(undefined) },
							"Close",
						),
					),
					React.createElement("strong", null, resource?.name ?? resource?.rid ?? "Resource"),
					React.createElement(
						"p",
						{ style: { margin: 0 } },
						selectedPanelId === "access-roles"
							? "Sharing controls are not implemented yet in fossantir, but this resource is visible to the current user."
							: "Resource details are available through the header metadata and Compass resource record.",
					),
					resource?.rid
						? React.createElement("code", { style: { overflowWrap: "anywhere" } }, resource.rid)
						: null,
				);
			};
			require.d(exports, {
				HelperContents: () => HelperContents,
			});
		},
	},
]);
