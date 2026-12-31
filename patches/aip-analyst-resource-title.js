self.foundryAipAnalystAppJsonpFunction ??= [];
self.foundryAipAnalystAppJsonpFunction.push([
	["30278"],
	{
		722174: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const ResourceTitleContainer = ({
				resource,
				appIcon,
				isNameEditable,
				onResourceRename,
			}) => {
				const [name, setName] = React.useState(resource?.name ?? "");
				const [editing, setEditing] = React.useState(false);
				React.useEffect(() => {
					if (!editing) setName(resource?.name ?? "");
				}, [resource?.name, editing]);
				const commit = async (value) => {
					setEditing(false);
					const next = value.trim();
					if (!next || next === resource?.name || !resource?.rid) {
						setName(resource?.name ?? "");
						return;
					}
					const response = await fetch(
						`/compass/api/resources/${encodeURIComponent(resource.rid)}/name`,
						{
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ name: next }),
						},
					).catch(() => null);
					if (!response?.ok) {
						setName(resource?.name ?? "");
						return;
					}
					setName(next);
					onResourceRename?.(next);
				};
				const style = {
					fontSize: 16,
					fontWeight: 600,
					minWidth: 0,
				};
				return React.createElement(
					"div",
					{ style: { display: "flex", alignItems: "center", minWidth: 0, gap: 8 } },
					React.createElement(
						"span",
						{
							className: "bp6-icon bp6-icon-series-derived",
							style: { flex: "0 0 auto" },
							title: appIcon ?? "AIP Analyst",
						},
					),
					editing
						? React.createElement("input", {
								autoFocus: true,
								className: "bp6-input",
								defaultValue: name,
								style: { ...style, width: 320 },
								onFocus: (event) => event.target.select(),
								onBlur: (event) => commit(event.target.value),
								onKeyDown: (event) => {
									if (event.key === "Enter") commit(event.target.value);
									if (event.key === "Escape") setEditing(false);
								},
							})
						: React.createElement(
								"span",
								{
									className: "bp6-text-overflow-ellipsis",
									style: {
										...style,
										cursor: isNameEditable ? "text" : "default",
									},
									title: name,
									onClick: isNameEditable ? () => setEditing(true) : undefined,
								},
								name,
							),
				);
			};
			require.d(exports, {
				ResourceTitleContainer: () => ResourceTitleContainer,
			});
		},
	},
]);
