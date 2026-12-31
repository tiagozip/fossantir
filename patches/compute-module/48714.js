(self.foundryComputeModuleAppJsonpFunction = self.foundryComputeModuleAppJsonpFunction || []).push([
	["48714"],
	{
		421632: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const Blueprint = require(102227);
			const MarketplaceExamplesCard = () =>
				React.createElement(
					Blueprint.Card,
					{ className: "compute-module-app__marketplace-examples", style: { padding: 16 } },
					React.createElement("h4", { className: "bp6-heading", style: { margin: "0 0 8px" } }, "Marketplace examples"),
					React.createElement(Blueprint.NonIdealState, {
						icon: "shop",
						title: "No examples installed",
						description: "Example compute modules appear here once a Marketplace product that ships them is installed.",
					}),
				);
			require.d(exports, { MarketplaceExamplesCard: () => MarketplaceExamplesCard });
		},
	},
]);
