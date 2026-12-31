(() => {
	const DIALOG_ID = "fossantir-create-check-group-portal";

	const findOverviewModel = () => {
		const root = document.querySelector(".data-health-app-overview-page");
		if (!root) return null;
		const key = Object.keys(root).find((k) => k.startsWith("__reactFiber$"));
		if (!key) return null;
		let fiber = root[key];
		while (fiber) {
			const model = fiber.stateNode?.props?.model;
			if (model && typeof model.refreshGroups === "function") return model;
			fiber = fiber.return;
		}
		return null;
	};

	const findSelectedCheckRids = () => {
		const bar = document.querySelector(".data-health-app__buttons__ywpdki");
		if (!bar) return [];
		const key = Object.keys(bar).find((k) => k.startsWith("__reactFiber$"));
		if (!key) return [];
		let fiber = bar[key];
		while (fiber) {
			const selected = fiber.memoizedProps?.selectedChecks;
			if (Array.isArray(selected)) return selected;
			fiber = fiber.return;
		}
		return [];
	};

	const loadAvailableCheckReports = async () => {
		const res = await fetch(
			"/data-health/api/overview/v3/filter/sorted?pageSize=200",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ filter: {}, sort: [] }),
			},
		).catch(() => null);
		if (!res?.ok) return [];
		const data = await res.json().catch(() => null);
		const reports = Array.isArray(data?.reports) ? data.reports : [];
		const datasetRids = [
			...new Set(
				reports
					.map((r) => r?.check?.datasetRid)
					.filter((rid) => typeof rid === "string" && rid.length > 0),
			),
		];
		let paths = {};
		if (datasetRids.length > 0) {
			const pathRes = await fetch("/compass/api/batch/paths", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(datasetRids),
			}).catch(() => null);
			if (pathRes?.ok) paths = (await pathRes.json().catch(() => ({}))) ?? {};
		}
		return reports
			.filter((r) => r?.check?.checkRid)
			.map((r) => {
				const check = r.check;
				const dsPath = paths[check.datasetRid] ?? check.datasetRid ?? "";
				const dsName = dsPath.split("/").filter(Boolean).pop() || dsPath;
				return {
					checkRid: check.checkRid,
					displayName: check.displayName || check.checkName || check.checkRid,
					datasetName: dsName,
					branchId: check.branchId || "master",
					status: r.result?.status || "NOT_COMPUTABLE",
				};
			});
	};

	const createCheckGroupRequest = async (payload) => {
		const model = findOverviewModel();
		const service = model?.dataSource?.dataHealth?.checkGroupsService;
		if (service && typeof service.createCheckGroup === "function") {
			const created = await service.createCheckGroup(payload);
			model.refreshGroups();
			return created;
		}
		const res = await fetch("/data-health/api/checkgroups", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const created = await res.json();
		if (model) model.refreshGroups();
		return created;
	};

	const openCreateCheckGroupDialog = () => {
		if (document.getElementById(DIALOG_ID)) return;
		const selected = new Set(findSelectedCheckRids());
		const portal = document.createElement("div");
		portal.id = DIALOG_ID;
		portal.className = "bp6-portal";

		const close = () => {
			portal.remove();
		};

		portal.innerHTML = `
			<div class="bp6-overlay bp6-overlay-open bp6-overlay-scroll-container" style="z-index: 40;">
				<div class="bp6-overlay-backdrop" data-close-backdrop="true" style="position: fixed; inset: 0; z-index: 40; background: rgba(17, 20, 24, 0.7);"></div>
				<div class="bp6-dialog-container" style="position: fixed; inset: 0; z-index: 41; display: flex; align-items: center; justify-content: center; pointer-events: none;">
					<div class="bp6-dialog" role="dialog" aria-modal="true" aria-labelledby="fossantir-check-group-dialog-title" style="width: 540px; max-width: 92vw; pointer-events: auto;">
						<div class="bp6-dialog-header">
							<h4 id="fossantir-check-group-dialog-title" class="bp6-heading" style="margin: 0;">Create check group</h4>
							<button type="button" aria-label="Close" class="bp6-button bp6-minimal bp6-dialog-close-button" data-close-dialog="true">✕</button>
						</div>
						<div class="bp6-dialog-body" style="display: flex; flex-direction: column; gap: 12px;">
							<div class="bp6-form-group" style="margin: 0;">
								<label class="bp6-label" for="fossantir-cg-name">Group name <span class="bp6-text-muted">(required)</span></label>
								<div class="bp6-form-content">
									<div class="bp6-input-group">
										<input id="fossantir-cg-name" type="text" class="bp6-input" data-test-id="check-group-name-input" placeholder="Enter check group name..." autocomplete="off" />
									</div>
								</div>
							</div>
							<div class="bp6-form-group" style="margin: 0;">
								<label class="bp6-label" for="fossantir-cg-intent">Description</label>
								<div class="bp6-form-content">
									<textarea id="fossantir-cg-intent" class="bp6-input" data-test-id="check-group-intent-input" rows="3" style="width: 100%; resize: vertical;" placeholder="Describe the purpose of this check group..."></textarea>
								</div>
							</div>
							<div class="bp6-form-group" style="margin: 0;">
								<label class="bp6-label">Health checks <span id="fossantir-cg-selected-count" class="bp6-text-muted"></span></label>
								<div class="bp6-form-content">
									<div class="bp6-input-group" style="margin-bottom: 6px;">
										<input id="fossantir-cg-check-search" type="search" class="bp6-input" data-test-id="check-group-check-search" placeholder="Filter health checks..." autocomplete="off" />
									</div>
									<div id="fossantir-cg-checks-list" data-test-id="check-group-checks-list" style="max-height: 180px; overflow-y: auto; border: 1px solid rgba(17, 20, 24, 0.15); border-radius: 3px; padding: 6px 8px;">
										<div class="bp6-text-muted" style="padding: 4px 0;">Loading health checks...</div>
									</div>
								</div>
							</div>
							<label class="bp6-control bp6-checkbox" style="margin: 0;">
								<input id="fossantir-cg-notify-failure" type="checkbox" data-test-id="check-group-notify-failure-only" checked />
								<span class="bp6-control-indicator"></span>
								Only notify when checks in this group are failing
							</label>
							<div id="fossantir-cg-error" class="bp6-callout bp6-intent-danger" style="display: none;"></div>
						</div>
						<div class="bp6-dialog-footer">
							<div class="bp6-dialog-footer-actions">
								<button type="button" class="bp6-button" data-test-id="cancel-create-check-group" data-close-dialog="true">Cancel</button>
								<button type="button" class="bp6-button bp6-intent-primary" id="fossantir-cg-submit" data-test-id="submit-create-check-group" disabled>
									<span class="bp6-button-text">Create check group</span>
								</button>
							</div>
						</div>
					</div>
				</div>
			</div>
		`;

		document.body.appendChild(portal);

		const nameInput = portal.querySelector("#fossantir-cg-name");
		const intentInput = portal.querySelector("#fossantir-cg-intent");
		const searchInput = portal.querySelector("#fossantir-cg-check-search");
		const checksList = portal.querySelector("#fossantir-cg-checks-list");
		const countEl = portal.querySelector("#fossantir-cg-selected-count");
		const notifyInput = portal.querySelector("#fossantir-cg-notify-failure");
		const errorBox = portal.querySelector("#fossantir-cg-error");
		const submitBtn = portal.querySelector("#fossantir-cg-submit");

		let availableChecks = [];
		let submitting = false;

		const updateCountAndButton = () => {
			if (countEl) {
				countEl.textContent =
					selected.size > 0 ? `(${selected.size} selected)` : "(optional)";
			}
			const hasName = (nameInput?.value ?? "").trim().length > 0;
			if (submitBtn) submitBtn.disabled = !hasName || submitting;
		};

		const renderChecks = () => {
			if (!checksList) return;
			const query = (searchInput?.value ?? "").trim().toLowerCase();
			const filtered = availableChecks.filter((item) => {
				if (!query) return true;
				return (
					item.displayName.toLowerCase().includes(query) ||
					item.datasetName.toLowerCase().includes(query) ||
					item.branchId.toLowerCase().includes(query)
				);
			});
			if (filtered.length === 0) {
				checksList.innerHTML =
					'<div class="bp6-text-muted" style="padding: 4px 0;">No matching health checks</div>';
				return;
			}
			checksList.innerHTML = "";
			for (const item of filtered) {
				const row = document.createElement("label");
				row.className = "bp6-control bp6-checkbox";
				row.dataset.testId = "check-group-check-item";
				row.style.display = "flex";
				row.style.alignItems = "center";
				row.style.gap = "6px";
				row.style.margin = "4px 0";
				const input = document.createElement("input");
				input.type = "checkbox";
				input.checked = selected.has(item.checkRid);
				input.dataset.checkRid = item.checkRid;
				input.addEventListener("change", () => {
					if (input.checked) selected.add(item.checkRid);
					else selected.delete(item.checkRid);
					updateCountAndButton();
				});
				const indicator = document.createElement("span");
				indicator.className = "bp6-control-indicator";
				const labelText = document.createElement("span");
				labelText.style.flex = "1";
				labelText.style.overflow = "hidden";
				labelText.style.textOverflow = "ellipsis";
				labelText.style.whiteSpace = "nowrap";
				labelText.textContent = item.datasetName
					? `${item.displayName} — ${item.datasetName} (${item.branchId})`
					: item.displayName;
				row.append(input, indicator, labelText);
				checksList.appendChild(row);
			}
		};

		loadAvailableCheckReports().then((items) => {
			availableChecks = items;
			renderChecks();
			updateCountAndButton();
		});

		nameInput?.addEventListener("input", updateCountAndButton);
		searchInput?.addEventListener("input", renderChecks);

		portal
			.querySelectorAll("[data-close-dialog], [data-close-backdrop]")
			.forEach((el) => {
				el.addEventListener("click", close);
			});

		const submit = async () => {
			const checkGroupName = (nameInput?.value ?? "").trim();
			if (!checkGroupName || submitting) return;
			submitting = true;
			updateCountAndButton();
			if (errorBox) errorBox.style.display = "none";
			const checkGroupIntent = (intentInput?.value ?? "").trim();
			const checkRids = [...selected];
			const notifyOnFailureOnly = Boolean(notifyInput?.checked);
			try {
				await createCheckGroupRequest({
					checkGroupName,
					description: checkGroupIntent,
					checkGroupIntent,
					checks: checkRids,
					checkRids,
					notifyOnFailureOnly,
					notificationSchedule: { schedule: null, timeZone: "UTC" },
				});
				close();
			} catch (err) {
				submitting = false;
				updateCountAndButton();
				if (errorBox) {
					errorBox.textContent =
						err instanceof Error
							? err.message
							: "Failed to create check group.";
					errorBox.style.display = "block";
				}
			}
		};

		submitBtn?.addEventListener("click", submit);
		nameInput?.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				submit();
			}
			if (event.key === "Escape") close();
		});
		updateCountAndButton();
		setTimeout(() => nameInput?.focus(), 0);
	};

	const buildButton = (testId, extraStyle = "") => {
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "bp6-button bp6-intent-primary";
		btn.dataset.testId = testId;
		if (extraStyle) btn.style.cssText = extraStyle;
		const span = document.createElement("span");
		span.className = "bp6-button-text";
		span.textContent = "New check group";
		btn.appendChild(span);
		btn.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			openCreateCheckGroupDialog();
		});
		return btn;
	};

	const syncButtons = () => {
		const groupHeader = document.querySelector(
			".data-health-app__table-header__1a20sp1",
		);
		if (
			groupHeader &&
			!groupHeader.querySelector('[data-test-id="create-check-group-button"]')
		) {
			const titleEl = groupHeader.querySelector(
				".data-health-app__table-header-title__1a20sp1",
			);
			if (titleEl) titleEl.style.flex = "1";
			const btn = buildButton(
				"create-check-group-button",
				"margin-left: 8px;",
			);
			groupHeader.appendChild(btn);
		}

		const nonIdealAction = document.querySelector(
			".data-health-app__non-ideal-state__1r19k7l .bp6-non-ideal-state-action",
		);
		if (
			nonIdealAction &&
			groupHeader &&
			!nonIdealAction.querySelector(
				'[data-test-id="create-check-group-empty-state-button"]',
			)
		) {
			nonIdealAction.style.display = "flex";
			nonIdealAction.style.gap = "8px";
			nonIdealAction.style.justifyContent = "center";
			const btn = buildButton("create-check-group-empty-state-button");
			nonIdealAction.appendChild(btn);
		}

		const checksToolbar = document.querySelector(
			".data-health-app__buttons__ywpdki",
		);
		if (
			checksToolbar &&
			!checksToolbar.querySelector(
				'[data-test-id="create-check-group-toolbar-button"]',
			)
		) {
			const btn = buildButton("create-check-group-toolbar-button");
			checksToolbar.appendChild(btn);
		}
	};

	const start = () => {
		syncButtons();
		const observer = new MutationObserver(() => syncButtons());
		observer.observe(document.body, { childList: true, subtree: true });
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", start, { once: true });
	} else {
		start();
	}
})();
