self.foundryMobileAppJsonpFunction ??= [];
self.foundryMobileAppJsonpFunction.push([
	["73421"],
	{
		382451: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const Bp = require(102227);
			const h = React.createElement;
			const search = async (signal) => {
				const limit = 200;
				const modules = [];
				for (;;) {
					const response = await fetch(
						`/compass/api/search?limit=${limit}&pageToken=${modules.length}`,
						{
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({
								filter: {
									and: [
										{ type: "workshop.main.module" },
										{ trashStatus: "NOT_TRASHED" },
									],
								},
							}),
							signal,
						},
					);
					if (!response.ok) throw new Error(`Search failed: ${response.status}`);
					const hits = await response.json();
					modules.push(...hits.map((hit) => hit.result));
					if (hits.length < limit) return modules;
				}
			};
			const updated = (resource) =>
				resource.modified?.time ?? resource.created?.time ?? "";
			const ResourcesList = ({ textFilter }) => {
				const [state, setState] = React.useState({ status: "loading" });
				React.useEffect(() => {
					const controller = new AbortController();
					search(controller.signal).then(
						(modules) => setState({ status: "ready", modules }),
						(error) => {
							if (!controller.signal.aborted)
								setState({ status: "error", message: error.message });
						},
					);
					return () => controller.abort();
				}, []);
				const stateClass = "mobile-app__non-ideal-state__1c77v06";
				if (state.status === "loading")
					return h(Bp.Spinner, { className: stateClass });
				if (state.status === "error")
					return h(Bp.NonIdealState, {
						className: stateClass,
						icon: "error",
						title: "Could not load applications",
						description: state.message,
					});
				const text = (textFilter ?? "").trim().toLowerCase();
				const modules = state.modules
					.filter((module) => module.name.toLowerCase().includes(text))
					.sort((a, b) => updated(b).localeCompare(updated(a)));
				if (modules.length === 0)
					return h(Bp.NonIdealState, {
						className: stateClass,
						icon: "mobile-phone",
						title: text ? "No matching applications" : "No applications yet",
						description: text
							? "Try a different search."
							: "Workshop modules you can open on mobile show up here.",
					});
				return h(
					"div",
					{ className: "mobile-app__content__1c77v06" },
					modules.map((module) =>
						h(
							"a",
							{
								className: "mobile-app__resource-view__1c77v06 fossantir-mobile-app-link",
								key: module.rid,
								href: `app/${encodeURIComponent(module.rid)}${window.location.search}`,
							},
							h(Bp.Icon, { icon: "application", size: 20 }),
							h(
								"span",
								{ className: "fossantir-mobile-app-label" },
								h("strong", null, module.name),
								module.description
									? h("span", { className: "bp6-text-muted" }, module.description)
									: null,
							),
							h(Bp.Icon, { icon: "chevron-right" }),
						),
					),
				);
			};
			require.d(exports, { ResourcesList: () => ResourcesList });
		},
	},
]);
