(self.foundryGranularPermissionsAppJsonpFunction =
	self.foundryGranularPermissionsAppJsonpFunction || []).push([
	["19912"],
	{
		938232: function (e, t, n) {
			"use strict";
			n.r(t), n.d(t, { ComposePolicyPage: () => f });
			var r = n(222255),
				i = n(102227),
				a = n(961093),
				o = n(10788),
				s = n(868553),
				l = n(863760),
				c = n(886951),
				u = n(742699),
				d = n(449609);
			let p = [
					{ value: d.v.EQUAL, label: "Equals (=)" },
					{ value: d.v.INTERSECTS, label: "Intersects" },
					{ value: d.v.SUBSET_OF, label: "Subset of" },
					{ value: d.v.SUPERSET_OF, label: "Superset of" },
					{ value: d.v.GREATER_THAN, label: "Greater than (>)" },
					{ value: d.v.GREATER_THAN_OR_EQUAL, label: "Greater than or equal (>=)" },
					{ value: d.v.LESS_THAN, label: "Less than (<)" },
					{ value: d.v.LESS_THAN_OR_EQUAL, label: "Less than or equal (<=)" },
				],
				m = [
					{ value: "userId", label: "User ID" },
					{ value: "userName", label: "Username" },
					{ value: "groupIds", label: "Group IDs" },
					{ value: "authorizedGroupIds", label: "Authorized Group IDs" },
					{ value: "organizationMarkingIds", label: "Organization Markings" },
				];
			function f({
				dataset: e,
				convertedPolicy: t,
				policyState: n,
				newFeatureCallout: f,
				onGoToNextTab: h,
			}) {
				let g =
						e?.branch?.latestCommittedView?.versionedSchema?.schema?.columnsV2 ??
						[],
					y = g[0]?.name ?? "id",
					[v, b] = r.useState(y),
					[_, E] = r.useState(d.v.EQUAL),
					[S, w] = r.useState("static"),
					[T, A] = r.useState(""),
					[C, M] = r.useState("userId");
				r.useEffect(() => {
					if (g.length > 0 && !g.some((e) => e.name === v)) {
						b(g[0].name);
					}
				}, [g, v]);
				let k = n?.state,
					N =
						k?.type === "and"
							? k.and.conditions
							: k?.type === "or"
								? k.or.conditions
								: [];
				r.useEffect(() => {
					if (0 === N.length && null != n?.onChange) {
						n.onChange({
							id: k?.id ?? "root-and",
							type: "and",
							and: {
								conditions: [{ id: "rule-always-true", type: "alwaysTrue" }],
							},
						});
					}
				}, []);
				let R = (e) => {
						if (null == n?.onChange) return;
						let t = k?.type === "or" ? "or" : "and";
						n.onChange({
							id: k?.id ?? "root-and",
							type: t,
							[t]: { conditions: e },
						});
					},
					O = () => {
						let e = `rule-${Date.now()}`,
							t =
								"userProperty" === S
									? {
											type: "userProperty",
											userProperty: { type: C },
										}
									: {
											type: "static",
											value: { type: "string", value: T || "PUBLIC" },
										},
							r = {
								id: e,
								type: "comparison",
								comparison: {
									left: {
										type: "column",
										column: { fieldName: v || y },
									},
									operator: _,
									right: t,
								},
							};
						R([...N.filter((e) => "alwaysTrue" !== e.type), r]);
					},
					I = () => {
						R([{ id: "rule-always-true", type: "alwaysTrue" }]);
					},
					P = (e) => {
						let t = N.filter((t, n) => n !== e);
						R(
							0 === t.length
								? [{ id: "rule-always-true", type: "alwaysTrue" }]
								: t,
						);
					},
					D = (0, u.VC)(t) ? void 0 : t?.error;
				return r.createElement(
					o.O,
					null,
					f,
					r.createElement(s.H, {
						step: 1,
						totalNumberOfSteps: c.E,
						title: "Compose restricted view policy",
						description:
							"Define row-level security conditions that determine which rows users can view in this restricted view.",
					}),
					r.createElement(
						i.Card,
						{ style: { marginTop: 16, marginBottom: 16 } },
						r.createElement(
							"div",
							{
								style: {
									display: "flex",
									justifyContent: "space-between",
									alignItems: "center",
									marginBottom: 12,
								},
							},
							r.createElement(
								i.H5,
								{ style: { margin: 0 } },
								"Policy conditions",
							),
							r.createElement(
								"div",
								{ style: { display: "flex", gap: 8 } },
								r.createElement(i.Button, {
									small: !0,
									icon: r.createElement(a.UndoIcon, null),
									text: "Undo",
									disabled: null == n?.undo,
									onClick: () => n?.undo?.(),
								}),
								r.createElement(i.Button, {
									small: !0,
									icon: r.createElement(a.RedoIcon, null),
									text: "Redo",
									disabled: null == n?.redo,
									onClick: () => n?.redo?.(),
								}),
								r.createElement(i.Button, {
									small: !0,
									minimal: !0,
									text: "Allow all rows (Always True)",
									onClick: I,
								}),
							),
						),
						r.createElement(
							"div",
							{
								style: {
									display: "flex",
									flexDirection: "column",
									gap: 8,
									marginBottom: 16,
								},
							},
							N.map((e, t) =>
								r.createElement(
									"div",
									{
										key: e.id ?? t,
										style: {
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											padding: "8px 12px",
											borderRadius: 4,
											background: "rgba(143, 153, 168, 0.12)",
										},
									},
									r.createElement(
										"span",
										null,
										"alwaysTrue" === e.type
											? "Always true — all rows in the backing dataset are visible"
											: `Column "${e.comparison?.left?.column?.fieldName ?? ""}" ${e.comparison?.operator ?? "="} ${
													"userProperty" === e.comparison?.right?.type
														? `User property (${e.comparison?.right?.userProperty?.type ?? "userId"})`
														: `"${e.comparison?.right?.value?.value ?? ""}"`
												}`,
									),
									r.createElement(i.Button, {
										minimal: !0,
										small: !0,
										icon: r.createElement(a.TrashIcon, null),
										"aria-label": "Remove condition",
										onClick: () => P(t),
									}),
								),
							),
						),
						r.createElement(i.Divider, { style: { margin: "12px 0" } }),
						r.createElement(
							"div",
							{
								style: {
									display: "flex",
									flexWrap: "wrap",
									gap: 12,
									alignItems: "flex-end",
								},
							},
							r.createElement(
								i.FormGroup,
								{ label: "Column", style: { marginBottom: 0, minWidth: 160 } },
								r.createElement(i.HTMLSelect, {
									fill: !0,
									value: v,
									onChange: (e) => b(e.currentTarget.value),
									options:
										g.length > 0
											? g.map((e) => ({ label: e.name, value: e.name }))
											: [{ label: y, value: y }],
								}),
							),
							r.createElement(
								i.FormGroup,
								{ label: "Operator", style: { marginBottom: 0, minWidth: 180 } },
								r.createElement(i.HTMLSelect, {
									fill: !0,
									value: _,
									onChange: (e) => E(e.currentTarget.value),
									options: p,
								}),
							),
							r.createElement(
								i.FormGroup,
								{
									label: "Compare against",
									style: { marginBottom: 0, minWidth: 150 },
								},
								r.createElement(i.HTMLSelect, {
									fill: !0,
									value: S,
									onChange: (e) => w(e.currentTarget.value),
									options: [
										{ label: "Constant value", value: "static" },
										{ label: "User property", value: "userProperty" },
									],
								}),
							),
							"userProperty" === S
								? r.createElement(
										i.FormGroup,
										{
											label: "User property",
											style: { marginBottom: 0, minWidth: 180 },
										},
										r.createElement(i.HTMLSelect, {
											fill: !0,
											value: C,
											onChange: (e) => M(e.currentTarget.value),
											options: m,
										}),
									)
								: r.createElement(
										i.FormGroup,
										{
											label: "Value",
											style: { marginBottom: 0, minWidth: 180 },
										},
										r.createElement(i.InputGroup, {
											placeholder: "Enter comparison value",
											value: T,
											onChange: (e) => A(e.currentTarget.value),
										}),
									),
							r.createElement(i.Button, {
								icon: r.createElement(a.PlusIcon, null),
								text: "Add rule",
								onClick: O,
							}),
						),
						null != D &&
							r.createElement(
								i.Callout,
								{
									intent: i.Intent.WARNING,
									style: { marginTop: 12 },
								},
								D,
							),
					),
					r.createElement(l.s, {
						onGoToNextTab: h,
						nextDisabledReason: D,
					}),
				);
			}
		},
	},
]);
