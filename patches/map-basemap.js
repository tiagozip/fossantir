(() => {
	const chunkIds = [
		"40934",
		"72914",
		"61356",
		"34683",
		"93671",
		"13147",
		"26450",
		"13673",
		"84001",
	];
	const skipCss = new Set(chunkIds);
	const hexToRgb = (hex) => {
		const clean = String(hex ?? "#2d72d2").replace(/^#/, "");
		const num = Number.parseInt(
			clean.length === 3
				? clean
						.split("")
						.map((c) => c + c)
						.join("")
				: clean.padEnd(6, "0").slice(0, 6),
			16,
		);
		return {
			r: (num >> 16) & 255,
			g: (num >> 8) & 255,
			b: num & 255,
			a: 1,
		};
	};
	self.foundryVortexAppJsonpFunction ??= [];
	self.foundryVortexAppJsonpFunction.push([
		chunkIds,
		{
			910161: (_module, exports, require) => {
				require.r(exports);
				const React = require(222255);
				const Blueprint = require(102227);
				const matchesResource = (item, matchers) => {
					if (!Array.isArray(matchers) || matchers.length === 0) return true;
					return matchers.some((matcher) => {
						if (matcher.type === "rid" && matcher.ridService && matcher.ridType)
							return String(item.rid ?? "").startsWith(
								`ri.${matcher.ridService}.main.${matcher.ridType}.`,
							);
						return true;
					});
				};
				const ResourceSelectorDialog = ({
					isOpen = true,
					titleId,
					prompt,
					relevantResourceMatchers,
					onClose,
					onConfirm,
					doConfirm,
					onCancel,
					onResult,
				}) => {
					const [items, setItems] = React.useState([]);
					const [search, setSearch] = React.useState("");
					const [selectedRid, setSelectedRid] = React.useState(null);
					React.useEffect(() => {
						if (!isOpen) return;
						fetch("/compass/api/search", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ text: "" }),
						})
							.then((res) => res.json())
							.then((payload) => {
								const list = (Array.isArray(payload) ? payload : [])
									.map((entry) => entry.result ?? entry)
									.filter(
										(item) =>
											item?.rid &&
											matchesResource(item, relevantResourceMatchers),
									);
								setItems(list);
								if (list.length > 0) setSelectedRid(list[0].rid);
							})
							.catch(() => {});
					}, [isOpen, relevantResourceMatchers]);
					const filtered = items.filter((item) =>
						String(item.name ?? "")
							.toLowerCase()
							.includes(search.toLowerCase()),
					);
					const chosen =
						filtered.find((item) => item.rid === selectedRid) ?? filtered[0];
					const cancel = () => {
						if (onClose) {
							onClose();
							return;
						}
						onCancel?.();
					};
					const submit = async (target) => {
						if (!target) return;
						const choices = [{ resource: target }];
						if (doConfirm) {
							await doConfirm(choices);
							onConfirm?.();
							return;
						}
						onResult?.(choices);
					};
					const content = React.createElement(
						React.Fragment,
						null,
						React.createElement(
							"div",
							{ className: "bp6-dialog-header" },
							React.createElement(
								"h4",
								{ id: titleId, className: "bp6-heading" },
								prompt || "Open map",
							),
						),
						React.createElement(
							"div",
							{
								className: "bp6-dialog-body",
								style: { display: "flex", flexDirection: "column", gap: 10 },
							},
							React.createElement("input", {
								type: "text",
								className: "bp6-input",
								placeholder: "Search maps...",
								value: search,
								onChange: (event) => setSearch(event.target.value),
							}),
							React.createElement(
								"div",
								{
									style: {
										maxHeight: 260,
										overflowY: "auto",
										border: "1px solid rgba(17,20,24,0.15)",
										borderRadius: 4,
									},
								},
								filtered.length === 0
									? React.createElement(
											"div",
											{ style: { padding: 12, opacity: 0.7 } },
											"No matching resources found",
										)
									: filtered.map((item) =>
											React.createElement(
												"div",
												{
													key: item.rid,
													"data-testid": "resource-selector-item",
													onClick: () => setSelectedRid(item.rid),
													onDoubleClick: () => submit(item),
													style: {
														padding: "8px 12px",
														cursor: "pointer",
														background:
															chosen?.rid === item.rid
																? "rgba(45, 114, 210, 0.15)"
																: "transparent",
														fontWeight: chosen?.rid === item.rid ? 600 : 400,
													},
												},
												item.name,
											),
										),
							),
						),
						React.createElement(
							"div",
							{ className: "bp6-dialog-footer" },
							React.createElement(
								"div",
								{ className: "bp6-dialog-footer-actions" },
								React.createElement(
									Blueprint.Button,
									{ onClick: cancel },
									"Cancel",
								),
								React.createElement(
									Blueprint.Button,
									{
										intent: "primary",
										disabled: !chosen,
										onClick: () => submit(chosen),
									},
									"Open",
								),
							),
						),
					);
					if (doConfirm) return content;
					return React.createElement(
						Blueprint.Dialog,
						{
							isOpen: Boolean(isOpen),
							onClose: cancel,
							style: { width: 520 },
						},
						content,
					);
				};
				require.d(exports, {
					ResourceSelectorDialog: () => ResourceSelectorDialog,
				});
			},
			889492: (_module, exports, require) => {
				require.r(exports);
				const React = require(222255);
				const Blueprint = require(102227);
				const MoveResourceDialogContent = ({
					initialRid,
					onCancel,
					onResult,
				}) => {
					const [folders, setFolders] = React.useState([
						{
							rid: initialRid || "ri.compass.main.folder.project-1",
							name: "Default Project",
						},
					]);
					const [selectedRid, setSelectedRid] = React.useState(
						initialRid || "ri.compass.main.folder.project-1",
					);
					React.useEffect(() => {
						fetch("/compass/api/search", {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ text: "" }),
						})
							.then((res) => res.json())
							.then((payload) => {
								const list = (Array.isArray(payload) ? payload : [])
									.map((entry) => entry.result ?? entry)
									.filter((item) =>
										String(item?.rid ?? "").startsWith(
											"ri.compass.main.folder.",
										),
									);
								if (list.length > 0) {
									setFolders(list);
									setSelectedRid(list[0].rid);
								}
							})
							.catch(() => {});
					}, []);
					return React.createElement(
						"div",
						{
							className: "bp6-dialog-body",
							style: { display: "flex", flexDirection: "column", gap: 12 },
						},
						React.createElement(
							"div",
							{
								style: {
									maxHeight: 220,
									overflowY: "auto",
									border: "1px solid rgba(17,20,24,0.15)",
									borderRadius: 4,
								},
							},
							folders.map((folder) =>
								React.createElement(
									"div",
									{
										key: folder.rid,
										onClick: () => setSelectedRid(folder.rid),
										style: {
											padding: "8px 12px",
											cursor: "pointer",
											background:
												selectedRid === folder.rid
													? "rgba(45, 114, 210, 0.15)"
													: "transparent",
											fontWeight: selectedRid === folder.rid ? 600 : 400,
										},
									},
									folder.name,
								),
							),
						),
						React.createElement(
							"div",
							{
								className: "bp6-dialog-footer-actions",
								style: {
									display: "flex",
									justifyContent: "flex-end",
									gap: 8,
								},
							},
							React.createElement(
								Blueprint.Button,
								{ onClick: () => onCancel?.() },
								"Cancel",
							),
							React.createElement(
								Blueprint.Button,
								{
									intent: "primary",
									onClick: () =>
										onResult?.({ destinationFolderRid: selectedRid }),
								},
								"Move",
							),
						),
					);
				};
				require.d(exports, {
					MoveResourceDialogContent: () => MoveResourceDialogContent,
				});
			},
			316427: (_module, exports, require) => {
				require.r(exports);
				const React = require(222255);
				const presets = [
					"#2D72D2",
					"#DB3737",
					"#0F9960",
					"#D9822B",
					"#8F398F",
					"#00B3A4",
					"#F55656",
					"#5C7080",
				];
				const SketchPicker = ({ color, onChange, onChangeComplete }) => {
					const initial =
						typeof color === "string" ? color : (color?.hex ?? "#2D72D2");
					const [hex, setHex] = React.useState(initial);
					const pick = (next) => {
						setHex(next);
						const payload = { hex: next, rgb: hexToRgb(next) };
						onChange?.(payload);
						onChangeComplete?.(payload);
					};
					return React.createElement(
						"div",
						{
							style: {
								padding: 10,
								display: "flex",
								flexDirection: "column",
								gap: 8,
								width: 200,
							},
						},
						React.createElement(
							"div",
							{ style: { display: "flex", flexWrap: "wrap", gap: 6 } },
							presets.map((swatch) =>
								React.createElement("button", {
									key: swatch,
									type: "button",
									"aria-label": swatch,
									onClick: () => pick(swatch),
									style: {
										width: 22,
										height: 22,
										borderRadius: 3,
										border:
											hex.toLowerCase() === swatch.toLowerCase()
												? "2px solid #111418"
												: "1px solid rgba(17,20,24,0.2)",
										background: swatch,
										cursor: "pointer",
									},
								}),
							),
						),
						React.createElement("input", {
							type: "text",
							className: "bp6-input",
							value: hex,
							onChange: (event) => pick(event.target.value),
						}),
					);
				};
				require.d(exports, {
					default: () => SketchPicker,
					SketchPicker: () => SketchPicker,
				});
			},
			400404: (_module, exports, require) => {
				require.r(exports);
				const Empty = () => null;
				require.d(exports, {
					LayerChooser: () => Empty,
					MapboxLayersRenderer: () => Empty,
				});
			},
			379608: (_module, exports, require) => {
				require.r(exports);
				const MapLayerBrokerContextProvider = ({ children }) =>
					children ?? null;
				class MapLayerBrokerInstance {}
				require.d(exports, {
					MapLayerBrokerContextProvider: () => MapLayerBrokerContextProvider,
					MapLayerBrokerInstance: () => MapLayerBrokerInstance,
				});
			},
			156451: (_module, exports, require) => {
				require.r(exports);
				const React = require(222255);
				const GeoJsonPanel = () =>
					React.createElement(
						"div",
						{ style: { padding: 12 } },
						"GeoJSON Editor",
					);
				require.d(exports, {
					default: () => GeoJsonPanel,
				});
			},
		},
		(require) => {
			const origMiniCss = require?.f?.miniCss;
			if (!origMiniCss || require.f.__fsnWrapped) return;
			const wrapped = (chunkId, promises) => {
				if (skipCss.has(String(chunkId))) return;
				return origMiniCss(chunkId, promises);
			};
			wrapped.__fsnWrapped = true;
			require.f.miniCss = wrapped;
		},
	]);
	const triggerSelector =
		'[class*="vortex-config-panels__config-button-workspace__"]';
	const panelSelector =
		'[class*="vortex-config-panels__renderer-config-panel__"]';
	const menuSelector = '[class*="vortex-config-panels__selector-menu__"]';
	const style = document.createElement("style");
	style.textContent = `
		[data-fsn-attribution] { position: fixed; right: 8px; bottom: 6px; z-index: 5; max-width: 60vw; padding: 1px 6px; border-radius: 3px; background: rgba(255, 255, 255, 0.8); color: #1c2127; font-size: 11px; line-height: 16px; }
		[data-fsn-attribution] a { color: inherit; text-decoration: underline; }
		.bp6-popover-target:has(> [data-fsn-basemap]) { position: fixed; top: 10px; right: 170px; width: auto; max-width: 240px; height: 30px; z-index: 10; border-radius: 3px; }
		[data-fsn-basemap].bp6-button.bp6-button { width: auto; height: 30px; min-height: 30px; padding: 0 10px; gap: 8px; border: 0; background-color: transparent; box-shadow: inset 0 0 0 1px rgba(17, 20, 24, 0.2); }
		.bp6-dark [data-fsn-basemap].bp6-button.bp6-button { box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2); }
		[data-fsn-basemap].bp6-button.bp6-button:hover { background-color: rgba(143, 153, 168, 0.15); }
		[data-fsn-basemap] [class*="base-map-preview"] { gap: 8px; height: 100%; }
		[data-fsn-basemap] [class*="preview-image"] { width: 16px; height: 16px; border: 0; border-radius: 0; background: transparent; }
		[data-fsn-basemap] [class*="preview-image"] .bp6-icon { display: flex; }
		${triggerSelector}:focus-visible { outline: 2px solid #4c90f0; outline-offset: 2px; }
		@media (max-width: 800px) { .bp6-popover-target:has(> [data-fsn-basemap]) { top: 60px; right: 50px; max-width: 180px; } }
	`;
	document.head.append(style);
	const credit = document.createElement("div");
	credit.setAttribute("data-fsn-attribution", "");
	credit.hidden = true;
	document.documentElement.append(credit);
	let basemaps = [];
	let shownName;
	const showAttribution = () => {
		const name = document
			.querySelector(triggerSelector)
			?.innerText?.split("\n")[0]
			?.trim();
		if (name === shownName) return;
		shownName = name;
		const html = basemaps.find((entry) => entry.name === name)?.attribution;
		credit.textContent = html
			? new DOMParser().parseFromString(html, "text/html").body.textContent
			: "";
		credit.hidden = !html;
	};
	let opening = false;
	let pending = Promise.resolve();
	fetch("/opus-server/api/config/map")
		.then((response) => response.json())
		.then((config) => {
			basemaps = config.customBaseMaps.map((entry) => entry[entry.type]);
			shownName = undefined;
			showAttribution();
		})
		.catch(() => {});

	const observer = new MutationObserver(() => {
		showAttribution();
		const trigger = document.querySelector(triggerSelector);
		if (trigger && !trigger.hasAttribute("data-fsn-basemap")) {
			trigger.setAttribute("data-fsn-basemap", "");
			trigger.classList.add("bp6-button", "bp6-outlined");
			trigger.setAttribute("role", "button");
			trigger.setAttribute("tabindex", "0");
			trigger.setAttribute("aria-label", "Choose basemap");
			trigger.setAttribute("aria-haspopup", "menu");
			trigger.addEventListener("click", () => {
				opening = !document.querySelector(panelSelector);
			});
			trigger.addEventListener("keydown", (event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				event.preventDefault();
				trigger.click();
			});
		}
		const panel = document.querySelector(panelSelector);
		if (!panel) return;
		if (opening) {
			const button = panel.querySelector("button");
			if (!button) return;
			opening = false;
			button.click();
		}
	});
	observer.observe(document.documentElement, {
		childList: true,
		subtree: true,
	});

	document.addEventListener("click", (event) => {
		const item = event.target.closest?.(`${menuSelector} [role="menuitem"]`);
		if (!item) return;
		const basemap = basemaps.find(
			(entry) => entry.name === item.textContent.trim(),
		);
		if (!basemap) return;
		pending = pending
			.then(async () => {
				const response = await fetch("/opus-server/api/config/user/basemap", {
					method: "PUT",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ basemapId: basemap.id }),
				});
				if (!response.ok) throw new Error("Could not save basemap preference");
			})
			.catch(() => {
				const trigger = document.querySelector(triggerSelector);
				if (trigger)
					trigger.title =
						"Could not save basemap preference. Choose it again to retry.";
			});
		requestAnimationFrame(() => {
			document.querySelector(triggerSelector)?.click();
			document.querySelector(triggerSelector)?.focus();
		});
	});
})();
