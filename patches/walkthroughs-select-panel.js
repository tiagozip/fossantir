(self.foundryAipAssistTutorialsAppJsonpFunction =
	self.foundryAipAssistTutorialsAppJsonpFunction || []).push([
	["95861"],
	{
		901342: function (_e, t, a) {
			a.r(t);
			a.d(t, { SelectWalkthroughPanel: () => SelectWalkthroughPanel });
			const bp = a(102227);
			const icons = a(961093);
			const React = a(222255);
			const gql = a(539552);
			const asyncVal = a(99505);
			const appEnv = a(682756);
			const storedWalkthrough = a(882946);
			const walkthroughTypes = a(600477);
			const walkthroughIconView = a(515682);
			const localize = a(387941);
			const localizableFragment = a(91804);
			const iconFragment = a(894316);
			const linkedResourceFragment = a(531283);

			const WalkthroughCardFragment = {
				def: "fragment WalkthroughCardFragment on AipAssistWalkthrough {\n  defaultLocale\n  icon {\n    ...WakthroughIcon\n  }\n  name {\n    ...LocalizableStringFragment\n  }\n  description {\n    ...LocalizableStringFragment\n  }\n  linkedResources {\n    ...LinkedResourceViewResource\n    _id\n  }\n  linkedApplications\n  rid\n  _id\n}",
				dependencies: [
					iconFragment.B,
					localizableFragment.n,
					linkedResourceFragment.J,
				],
			};

			const SelectWalkthroughsQuery = {
				def: "query SelectWalkthroughsQuery($filter: ResourceSearchFilterV2!) {\n  favorites(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH], types: [RESOURCE]}) {\n    ... on ResourceMetadata {\n      ...ResourceColumnResourceMetadata\n      resource {\n        _id\n        ... on AipAssistWalkthrough {\n          ...WalkthroughCardFragment\n          userMetric {\n            ...WalkthroughMetricFragment\n            _id\n          }\n        }\n      }\n      _id\n    }\n  }\n  recents(filter: {resourceTypes: [AIP_ASSIST_WALKTHROUGH]}) {\n    recent {\n      ... on ResourceMetadata {\n        ...ResourceColumnResourceMetadata\n        resource {\n          _id\n          ... on AipAssistWalkthrough {\n            ...WalkthroughCardFragment\n            userMetric {\n              ...WalkthroughMetricFragment\n              _id\n            }\n          }\n        }\n        _id\n      }\n    }\n  }\n  searchResourcesV2(\n    filter: $filter\n    pageSize: 30\n    sort: {direction: DESCENDING, field: LAST_MODIFIED}\n  ) {\n    results {\n      resource {\n        ...ResourceColumnResourceMetadata\n        resource {\n          _id\n          ... on AipAssistWalkthrough {\n            ...WalkthroughCardFragment\n            userMetric {\n              ...WalkthroughMetricFragment\n              _id\n            }\n          }\n        }\n        _id\n      }\n    }\n  }\n}",
				dependencies: [WalkthroughCardFragment, localizableFragment.d],
				hash: "b71a2a639bd3243c63b2a9f37251dc5c2c24042f65ce91929ac8cb7a72d96936",
			};

			const WalkthroughCard = ({ walkthrough, onSelect }) => {
				const title = (0, localize.u)(
					walkthrough.name,
					walkthrough.defaultLocale,
				);
				const desc = (0, localize.u)(
					walkthrough.description,
					walkthrough.defaultLocale,
				);
				const statusType = walkthrough.userMetric?.status?.__typename;
				return React.createElement(
					bp.Card,
					{
						interactive: true,
						onClick: () => onSelect(walkthrough.rid),
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							gap: 12,
							padding: "10px 12px",
							marginBottom: 8,
						},
					},
					React.createElement(
						"div",
						{
							style: {
								display: "flex",
								alignItems: "center",
								gap: 10,
								minWidth: 0,
							},
						},
						React.createElement(walkthroughIconView.M, {
							icon: walkthrough.icon,
							iconSize: "medium",
						}),
						React.createElement(
							"div",
							{ style: { minWidth: 0 } },
							React.createElement(
								bp.H6,
								{ style: { margin: 0 } },
								React.createElement(
									bp.Text,
									{ ellipsize: true },
									title || walkthrough.rid,
								),
							),
							desc
								? React.createElement(
										bp.Text,
										{
											ellipsize: true,
											className: bp.Classes.TEXT_MUTED,
											style: { fontSize: 12 },
										},
										desc,
									)
								: null,
						),
					),
					React.createElement(
						"div",
						{ style: { display: "flex", alignItems: "center", gap: 6 } },
						statusType === "AipAssistWalkthroughCompleted"
							? React.createElement(bp.Icon, {
									icon: React.createElement(icons.TickCircleIcon, null),
									intent: bp.Intent.SUCCESS,
								})
							: null,
						React.createElement(icons.ChevronRightIcon, null),
					),
				);
			};

			const SelectWalkthroughPanel = ({ onClose }) => {
				const [search, setSearch] = React.useState("");
				const [category, setCategory] = React.useState("all");
				const { setStoredWalkthrough } = (0, storedWalkthrough.z)();
				const [queryState] = (0, gql.useAsyncQuery)(SelectWalkthroughsQuery, {
					variables: {
						filter: {
							types: ["AIP_ASSIST_WALKTHROUGH"],
							nameContains: search.length >= 3 ? search : undefined,
							trashedStatus: ["NOT_TRASHED"],
						},
					},
				});

				const handleSelect = React.useCallback(
					(rid) => {
						setStoredWalkthrough({
							definition: walkthroughTypes.KP.rid({ rid }),
							isPreview: false,
							view: { type: "guide" },
						});
					},
					[setStoredWalkthrough],
				);

				return React.createElement(
					"div",
					{
						className: "walkthrough-panel__panel__1be6b0w",
						style: {
							display: "flex",
							flexDirection: "column",
							height: "100%",
						},
					},
					React.createElement(
						"div",
						{
							className: "walkthrough-panel__header__17umgpc",
							style: {
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								padding: "8px 12px",
							},
						},
						React.createElement(
							bp.H6,
							{ style: { margin: 0 } },
							"Walkthroughs",
						),
						React.createElement(bp.Button, {
							"aria-label": "Close panel",
							icon: React.createElement(icons.CrossIcon, null),
							minimal: true,
							size: "small",
							onClick: onClose,
						}),
					),
					React.createElement(bp.Divider, null),
					React.createElement(
						"div",
						{ style: { padding: "12px", flex: 1, overflowY: "auto" } },
						React.createElement(bp.InputGroup, {
							leftIcon: React.createElement(icons.SearchIcon, null),
							placeholder: "Search walkthroughs...",
							value: search,
							onChange: (ev) => setSearch(ev.target.value),
							style: { marginBottom: 12 },
						}),
						React.createElement(
							"div",
							{ style: { display: "flex", gap: 6, marginBottom: 12 } },
							["all", "recents", "favorites"].map((cat) =>
								React.createElement(
									bp.Tag,
									{
										key: cat,
										interactive: true,
										minimal: category !== cat,
										intent:
											category === cat ? bp.Intent.PRIMARY : bp.Intent.NONE,
										onClick: () => setCategory(cat),
									},
									cat === "all"
										? "All"
										: cat === "recents"
											? "Recents"
											: "Favorites",
								),
							),
						),
						(0, asyncVal.$)(queryState, {
							neverLoaded: () => React.createElement(bp.Spinner, { size: 24 }),
							loading: () => React.createElement(bp.Spinner, { size: 24 }),
							failed: () =>
								React.createElement(bp.NonIdealState, {
									title: "No walkthroughs found",
								}),
							succeeded: (data) => {
								const rawItems =
									category === "favorites"
										? (data.favorites ?? [])
										: category === "recents"
											? (data.recents ?? []).map((r) => r.recent)
											: (data.searchResourcesV2?.results ?? []).map(
													(r) => r.resource,
												);
								const walkthroughs = rawItems
									.map((item) => item?.resource)
									.filter(
										(res) =>
											res && res.__typename === "AipAssistWalkthrough",
									);
								if (walkthroughs.length === 0) {
									return React.createElement(bp.NonIdealState, {
										icon: React.createElement(icons.LearningIcon, {
											size: bp.NonIdealStateIconSize.STANDARD,
										}),
										title: "No walkthroughs found",
									});
								}
								return React.createElement(
									"div",
									null,
									walkthroughs.map((w) =>
										React.createElement(WalkthroughCard, {
											key: w.rid,
											walkthrough: w,
											onSelect: handleSelect,
										}),
									),
								);
							},
						}),
					),
				);
			};
		},
	},
]);
