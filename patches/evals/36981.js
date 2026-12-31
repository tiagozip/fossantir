self.foundryEvalsFoundryAppJsonpFunction = self.foundryEvalsFoundryAppJsonpFunction || [];
self.foundryEvalsFoundryAppJsonpFunction.push([
	["36981"],
	{
		364500: (module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const Blueprint = require(102227);
			const h = React.createElement;
			const remoteStoreId = "marketplace-aipnow-product-referenceresources-bundle";
			const storeQuery =
				"query GetRemoteStoreRid($remoteStoreId: String!) {\n  remoteStore: remoteMarketplace(remoteId: $remoteStoreId) {\n    rid\n    _id\n  }\n}";
			const productsQuery =
				"query BrowseTemplatesViewQuery($storeRid: RID!, $predicateQuery: [MarketplaceProductCategorizedTagFilter!]) {\n  searchMarketplaceProducts(\n    filter: {type: AND, clauses: [{marketplaceRids: [$storeRid], tags: $predicateQuery}, {productStatus: INSTALLABLE}]}\n    pageSize: 500\n    sort: {direction: ASCENDING, field: NAME}\n  ) {\n    values {\n      id\n      latestVersion {\n        about {\n          fallbackTitle\n          fallbackDescription\n        }\n        _id\n      }\n      attributes {\n        isPromoted\n        isFeatured\n      }\n      status\n      _id\n    }\n  }\n}";
			const graphql = async (query, variables) => {
				const response = await fetch("/graphql-gateway/api/graphql", {
					method: "POST",
					credentials: "include",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ query, variables }),
				});
				if (!response.ok) throw new Error(`graphql ${response.status}`);
				const text = await response.text();
				const line = text.split("\n").find((entry) => entry.startsWith("data:"));
				const parsed = JSON.parse(line ? line.slice(5) : text);
				if (!parsed.data) throw new Error(parsed.errors?.[0]?.message ?? "graphql error");
				return parsed.data;
			};
			const loadExamples = async (apps) => {
				const { remoteStore } = await graphql(storeQuery, { remoteStoreId });
				const storeRid = remoteStore?.rid;
				if (!storeRid) throw new Error(`Failed to identify remote store: ${remoteStoreId}`);
				const predicateQuery = apps.map((tag) => ({ category: "SPLASH_PAGE", tag }));
				const { searchMarketplaceProducts } = await graphql(productsQuery, { storeRid, predicateQuery });
				const values = searchMarketplaceProducts?.values ?? [];
				return [...values.filter((p) => p.attributes?.isPromoted), ...values.filter((p) => !p.attributes?.isPromoted)];
			};
			const titleOf = (product) => product.latestVersion?.about?.fallbackTitle ?? product.id;
			const descriptionOf = (product) => product.latestVersion?.about?.fallbackDescription ?? "";
			const ExampleCard = ({ product, onSelect }) =>
				h(
					Blueprint.Card,
					{
						interactive: true,
						onClick: () => onSelect(product),
						style: { width: 270, flex: "0 0 270px", display: "flex", flexDirection: "column", gap: 6 },
					},
					h(Blueprint.H6, { style: { margin: 0 } }, titleOf(product)),
					h("div", { className: Blueprint.Classes.TEXT_MUTED }, descriptionOf(product)),
				);
			const ExampleDialog = ({ product, onClose }) =>
				h(
					Blueprint.Dialog,
					{ isOpen: product != null, onClose, title: product ? titleOf(product) : "" },
					product &&
						h(
							Blueprint.DialogBody,
							null,
							h("p", null, descriptionOf(product)),
							h("p", { className: Blueprint.Classes.TEXT_MUTED }, "Install this example from the Marketplace reference examples store."),
						),
				);
			const ExamplePreviewGroup = ({ className, descriptionText, includeExamplesFromApps }) => {
				const [state, setState] = React.useState({ status: "loading" });
				const [selected, setSelected] = React.useState(null);
				const [showAll, setShowAll] = React.useState(false);
				const apps = includeExamplesFromApps ?? [];
				const key = apps.join(",");
				React.useEffect(() => {
					let live = true;
					loadExamples(apps)
						.then((products) => live && setState({ status: "succeeded", products }))
						.catch(() => live && setState({ status: "failed" }));
					return () => {
						live = false;
					};
				}, [key]);
				const products = state.status === "succeeded" ? state.products : [];
				const shown = showAll ? products : products.slice(0, 5);
				const body =
					state.status === "loading"
						? h(
								"div",
								{ style: { display: "flex", gap: 20 } },
								[0, 1, 2].map((index) =>
									h(Blueprint.Card, { key: index, className: Blueprint.Classes.SKELETON, style: { width: 270, height: 90 } }),
								),
							)
						: state.status === "failed"
							? h(Blueprint.Card, null, h(Blueprint.NonIdealState, { icon: "error", description: "Failed to load examples." }))
							: shown.length === 0
								? h("div", { className: Blueprint.Classes.TEXT_MUTED }, "No reference examples are available yet.")
								: h(
										"div",
										{ style: { display: "flex", gap: 20, overflowX: "auto", flexWrap: showAll ? "wrap" : "nowrap" } },
										shown.map((product) => h(ExampleCard, { key: product.id, product, onSelect: setSelected })),
									);
				return h(
					React.Fragment,
					null,
					h(ExampleDialog, { product: selected, onClose: () => setSelected(null) }),
					h(
						"div",
						{ className, style: { display: "flex", flexDirection: "column", gap: 12 } },
						h(
							"div",
							{ style: { display: "flex", justifyContent: "space-between", alignItems: "flex-end" } },
							h("div", null, h(Blueprint.H5, null, "Explore reference examples"), h("div", null, descriptionText)),
							products.length > 5 &&
								h(Blueprint.Button, {
									intent: "primary",
									minimal: true,
									rightIcon: "arrow-right",
									text: showAll ? "Show fewer" : "Explore more",
									onClick: () => setShowAll(!showAll),
								}),
						),
						body,
					),
				);
			};
			require.d(exports, { ExamplePreviewGroup: () => ExamplePreviewGroup });
		},
	},
]);
