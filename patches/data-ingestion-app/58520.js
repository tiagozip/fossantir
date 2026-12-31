self.foundryDataIngestionAppJsonpFunction ??= [];
self.foundryDataIngestionAppJsonpFunction.push([["58520"], {
	198373: (_module, exports, require) => {
		require.r(exports);
		require.d(exports, { SplashPage: () => SplashPage });
		const { createElement: el, useEffect, useState } = require(222255);
		const { AnchorButton, Button, ButtonGroup, Card, Classes, H4, H6, HTMLTable, NonIdealState, Spinner, Tag } = require(102227);
		const { AddIcon, ExchangeIcon, RefreshIcon, WarningSignIcon } = require(961093);
		const { R: PageLayout } = require(569243);
		const { b: extractStore } = require(189950);
		const { _: sourceStore } = require(835627);
		const { k6: useHistory } = require(423103);
		const { zf: sourcesPath } = require(416273);
		const { A3: syncsPath, cH: syncPath } = require(283892);

		const loadInventory = async () => {
			const extracts = extractStore();
			const [types, bySource] = await Promise.all([
				sourceStore().getSourcesByType(),
				extracts.getExtractsBySource(),
			]);
			const rids = [...new Set(Object.values(bySource).flat())];
			const syncs = rids.length ? await extracts.bulkGetExtracts(rids) : {};
			return {
				types: Object.entries(types)
					.map(([id, { name, description }]) => ({ id, name: name ?? id, description }))
					.sort((a, b) => a.name.localeCompare(b.name)),
				syncs: Object.values(syncs).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
			};
		};

		const pageStyle = { padding: "16px 20px", display: "flex", flexDirection: "column", gap: 20, overflow: "auto", height: "100%" };
		const gridStyle = { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 12 };
		const headingStyle = { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 };
		const href = (history, path) => history.createHref({ pathname: path });

		const SyncTable = ({ syncs, history }) => {
			if (!syncs.length) return el(NonIdealState, {
				icon: el(ExchangeIcon, { size: 48 }),
				title: "No syncs yet",
				description: "Syncs copy data from a source into a dataset. Create a source to set one up.",
				action: el(AnchorButton, { intent: "primary", icon: el(AddIcon), text: "New source", href: href(history, sourcesPath()) }),
			});
			return el(HTMLTable, { compact: true, style: { width: "100%" } },
				el("thead", null, el("tr", null, ["Name", "Table", "Source", "Dataset", "Created"]
					.map((label) => el("th", { key: label, scope: "col" }, label)))),
				el("tbody", null, syncs.map((sync) => el("tr", { key: sync.rid },
					el("td", null, el("a", { href: href(history, syncPath({ batchExtractRid: sync.rid })) }, sync.extractName ?? sync.name)),
					el("td", null, sync.tableName),
					el("td", null, el("code", null, sync.sourceId ?? sync.sourceRid)),
					el("td", null, el("code", null, sync.datasetId ?? sync.datasetRid)),
					el("td", null, sync.createdAt && new Date(sync.createdAt).toLocaleString()),
				))),
			);
		};

		const SplashContent = () => {
			const history = useHistory();
			const [state, setState] = useState({ status: "loading" });
			const [attempt, setAttempt] = useState(0);
			useEffect(() => {
				let active = true;
				const load = async () => {
					try {
						const inventory = await loadInventory();
						if (active) setState({ status: "ready", inventory });
					} catch (error) {
						if (active) setState({ status: "error", error });
					}
				};
				void load();
				return () => { active = false; };
			}, [attempt]);
			if (state.status === "loading") return el(NonIdealState, { icon: el(Spinner) });
			if (state.status === "error") return el(NonIdealState, {
				icon: el(WarningSignIcon),
				title: "Failed to load Data Connection",
				description: String(state.error?.message ?? state.error),
				action: el(Button, { icon: el(RefreshIcon), text: "Retry", onClick: () => {
					setState({ status: "loading" });
					setAttempt((previous) => previous + 1);
				} }),
			});
			const { syncs, types } = state.inventory;
			return el("div", { style: pageStyle },
				el("section", null,
					el("div", { style: headingStyle },
						el(H4, { style: { margin: 0 } }, "Syncs"),
						el(ButtonGroup, null,
							el(AnchorButton, { minimal: true, text: "All sources", href: href(history, sourcesPath()) }),
							el(AnchorButton, { minimal: true, text: "All syncs", href: href(history, syncsPath()) }),
						),
					),
					el(SyncTable, { syncs, history }),
				),
				el("section", null,
					el("div", { style: headingStyle },
						el(H4, { style: { margin: 0 } }, "Available connectors"),
						el(Tag, { minimal: true, round: true }, types.length),
					),
					el("div", { style: gridStyle }, types.map(({ id, name, description }) =>
						el(Card, { key: id, compact: true }, el(H6, null, name),
							el("div", { className: Classes.TEXT_MUTED }, description || id)))),
				),
			);
		};

		const SplashPage = () => el(PageLayout, { tab: "splash" }, el(SplashContent));
	},
}]);
