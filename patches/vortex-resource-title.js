self.foundryVortexAppJsonpFunction ??= [];
self.foundryVortexAppJsonpFunction.push([
	["87806"],
	{
		571984: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const ResourceTitleContainer = ({ resource, appIcon }) =>
				React.createElement(
					"div",
					{
						style: {
							display: "flex",
							alignItems: "center",
							gap: 8,
							minWidth: 0,
						},
					},
					appIcon ?? null,
					React.createElement(
						"span",
						{
							className: "bp6-text-overflow-ellipsis",
							style: { fontSize: 16, fontWeight: 600 },
						},
						resource?.name ?? "",
					),
				);
			require.d(exports, {
				ResourceTitleContainer: () => ResourceTitleContainer,
			});
		},
	},
]);
