(self.foundryDevConsoleAppJsonpFunction =
	self.foundryDevConsoleAppJsonpFunction || []).push([
	["72489"],
	{
		391268: (_module, exports, require) => {
			require.r(exports);
			require.d(exports, {
				GuidedCreateApplicationPage: () => GuidedCreateApplicationPage,
			});
			const React = require(222255);
			const bp = require(102227);
			const router = require(282351);
			const LogoPicker = require(314893).R;
			const charLimits = require(726790);

			const STEPS = [
				{
					id: "basic-information",
					title: "Basic information",
					subtitle: "Name, description, logo, and save location",
				},
				{
					id: "application-type",
					title: "Application type",
					subtitle: "OAuth 2.0 client type and grant configuration",
				},
				{
					id: "permissions",
					title: "Permissions & scopes",
					subtitle: "Ontology and platform API operations",
				},
				{
					id: "review",
					title: "Review & create",
					subtitle: "Confirm configuration and create application",
				},
			];

			const AVAILABLE_OPERATIONS = [
				{
					id: "ONTOLOGIES_READ",
					label: "Read Ontology objects & types",
					description: "Read object types, link types, and ontology metadata.",
				},
				{
					id: "ONTOLOGIES_WRITE",
					label: "Execute Ontology actions",
					description:
						"Apply validated Ontology action types to create or modify objects.",
				},
				{
					id: "ONTOLOGY_MCP_READ",
					label: "Ontology MCP access",
					description:
						"Expose Ontology tools to Model Context Protocol clients.",
				},
				{
					id: "READ_DATA",
					label: "Read datasets",
					description: "Read dataset branches, transactions, and files.",
				},
				{
					id: "WRITE_DATA",
					label: "Write datasets",
					description: "Create transactions and upload dataset files.",
				},
				{
					id: "SQL_QUERIES_EXECUTE",
					label: "Execute SQL queries",
					description: "Run Foundry SQL queries over authorized datasets.",
				},
			];

			const PROJECTS = [
				{
					rid: "ri.compass.main.folder.proj-demo",
					label: "Demo Project (/Home/Demo Project)",
				},
				{
					rid: "ri.compass.main.folder.aviation",
					label: "Aviation Ontology (/Home/Aviation Ontology)",
				},
			];

			const GuidedCreateApplicationPage = () => {
				const params = router.UO();
				const navigate = router.s0();
				const location = router.TH();
				const isGuidedPath = location.pathname.includes("/create/guided/");
				const stepPrefix = isGuidedPath ? "/create/guided" : "/create";
				const rawStepId = params.stepId || "basic-information";
				const activeIndex = Math.max(
					0,
					STEPS.findIndex((s) => s.id === rawStepId),
				);
				const activeStep = STEPS[activeIndex] ?? STEPS[0];

				const [name, setName] = React.useState("");
				const [description, setDescription] = React.useState("");
				const [projectRid, setProjectRid] = React.useState(PROJECTS[0].rid);
				const [logoUri, setLogoUri] = React.useState(undefined);
				const [clientType, setClientType] = React.useState("PUBLIC");
				const [authCodeGrant, setAuthCodeGrant] = React.useState(true);
				const [clientCredsGrant, setClientCredsGrant] = React.useState(false);
				const [redirectUrl, setRedirectUrl] = React.useState(
					"http://localhost:8080/auth/callback",
				);
				const [selectedOps, setSelectedOps] = React.useState([
					"ONTOLOGIES_READ",
					"ONTOLOGIES_WRITE",
					"ONTOLOGY_MCP_READ",
					"READ_DATA",
				]);
				const [submitting, setSubmitting] = React.useState(false);
				const [error, setError] = React.useState(null);

				const goToStep = React.useCallback(
					(stepId) => {
						navigate(`${stepPrefix}/${stepId}`);
					},
					[navigate, stepPrefix],
				);

				const toggleOperation = React.useCallback((opId) => {
					setSelectedOps((prev) =>
						prev.includes(opId)
							? prev.filter((item) => item !== opId)
							: [...prev, opId],
					);
				}, []);

				const handleCreate = React.useCallback(async () => {
					const trimmedName = name.trim() || "Untitled Application";
					setSubmitting(true);
					setError(null);
					try {
						const res = await fetch(
							"/third-party-application-service/api/applications",
							{
								method: "POST",
								headers: { "content-type": "application/json" },
								body: JSON.stringify({
									name: trimmedName,
									description: description.trim(),
									parentProjectRid: projectRid,
									clientType,
									authorizationCodeGrantEnabled: authCodeGrant,
									clientCredentialsGrantEnabled:
										clientType === "CONFIDENTIAL" ? clientCredsGrant : false,
									redirectUris: authCodeGrant
										? redirectUrl
												.split(",")
												.map((s) => s.trim())
												.filter(Boolean)
										: [],
									operationsV2: selectedOps,
								}),
							},
						);
						if (!res.ok) {
							throw new Error(`Failed to create application (${res.status})`);
						}
						await res.json();
						navigate("/");
					} catch (err) {
						setError(
							err instanceof Error
								? err.message
								: "Failed to create application",
						);
						setSubmitting(false);
					}
				}, [
					name,
					description,
					projectRid,
					clientType,
					authCodeGrant,
					clientCredsGrant,
					redirectUrl,
					selectedOps,
					navigate,
				]);

				const nameInvalid =
					name.length > (charLimits?.H6 ?? 150);
				const descInvalid =
					description.length > (charLimits?.V1 ?? 500);

				return React.createElement(
					"div",
					{
						style: {
							display: "flex",
							gap: 24,
							padding: "24px 32px",
							maxWidth: 1120,
							margin: "0 auto",
							width: "100%",
							boxSizing: "border-box",
						},
					},
					React.createElement(
						bp.Card,
						{
							style: {
								width: 280,
								flexShrink: 0,
								alignSelf: "flex-start",
								padding: 16,
							},
						},
						React.createElement(
							bp.H5,
							{ style: { marginBottom: 12 } },
							"Create application",
						),
						React.createElement(
							"div",
							{ style: { display: "flex", flexDirection: "column", gap: 8 } },
							STEPS.map((step, index) => {
								const isCurrent = step.id === activeStep.id;
								const isCompleted = index < activeIndex;
								return React.createElement(
									"div",
									{
										key: step.id,
										onClick: () => goToStep(step.id),
										style: {
											display: "flex",
											alignItems: "flex-start",
											gap: 10,
											padding: "8px 10px",
											borderRadius: 4,
											cursor: "pointer",
											backgroundColor: isCurrent
												? "rgba(45, 114, 210, 0.12)"
												: "transparent",
										},
									},
									React.createElement(
										bp.Tag,
										{
											round: true,
											intent: isCurrent
												? bp.Intent.PRIMARY
												: isCompleted
													? bp.Intent.SUCCESS
													: bp.Intent.NONE,
										},
										index + 1,
									),
									React.createElement(
										"div",
										null,
										React.createElement(
											"div",
											{
												style: {
													fontWeight: isCurrent ? 600 : 500,
												},
											},
											step.title,
										),
										React.createElement(
											"div",
											{
												className: bp.Classes.TEXT_MUTED,
												style: { fontSize: 12, marginTop: 2 },
											},
											step.subtitle,
										),
									),
								);
							}),
						),
					),
					React.createElement(
						bp.Card,
						{ style: { flex: 1, padding: 24 } },
						React.createElement(
							"div",
							{ style: { marginBottom: 20 } },
							React.createElement(bp.H3, { style: { marginBottom: 4 } }, activeStep.title),
							React.createElement(
								"p",
								{ className: bp.Classes.TEXT_MUTED, style: { margin: 0 } },
								activeStep.subtitle,
							),
						),
						error
							? React.createElement(
									bp.Callout,
									{
										intent: bp.Intent.DANGER,
										style: { marginBottom: 16 },
									},
									error,
								)
							: null,
						activeStep.id === "basic-information" &&
							React.createElement(
								"div",
								{ style: { display: "flex", flexDirection: "column", gap: 16 } },
								React.createElement(
									"div",
									{ style: { display: "flex", alignItems: "center", gap: 16 } },
									LogoPicker
										? React.createElement(LogoPicker, {
												logoUri,
												onLogoUriChange: setLogoUri,
											})
										: null,
									React.createElement(
										"div",
										{ style: { flex: 1 } },
										React.createElement(
											bp.FormGroup,
											{
												label: "Application name",
												labelInfo: `(required, max ${charLimits?.H6 ?? 150} chars)`,
												intent: nameInvalid ? bp.Intent.DANGER : bp.Intent.NONE,
											},
											React.createElement(bp.InputGroup, {
												placeholder: "e.g. Flight Operations Portal",
												value: name,
												onChange: (e) => setName(e.target.value),
											}),
										),
									),
								),
								React.createElement(
									bp.FormGroup,
									{
										label: "Description",
										labelInfo: `(optional, max ${charLimits?.V1 ?? 500} chars)`,
										intent: descInvalid ? bp.Intent.DANGER : bp.Intent.NONE,
									},
									React.createElement(bp.TextArea, {
										fill: true,
										rows: 3,
										placeholder:
											"Describe what this application does and who uses it...",
										value: description,
										onChange: (e) => setDescription(e.target.value),
									}),
								),
								React.createElement(
									bp.FormGroup,
									{
										label: "Project location",
										helperText:
											"Select the Compass project where this application will be saved.",
									},
									React.createElement(bp.HTMLSelect, {
										fill: true,
										value: projectRid,
										onChange: (e) => setProjectRid(e.target.value),
										options: PROJECTS.map((p) => ({
											value: p.rid,
											label: p.label,
										})),
									}),
								),
							),
						activeStep.id === "application-type" &&
							React.createElement(
								"div",
								{ style: { display: "flex", flexDirection: "column", gap: 16 } },
								React.createElement(
									bp.RadioGroup,
									{
										label: "OAuth 2.0 client type",
										selectedValue: clientType,
										onChange: (e) => setClientType(e.currentTarget.value),
									},
									React.createElement(bp.Radio, {
										value: "PUBLIC",
										label:
											"Public client (Single-page web app, mobile, desktop, or CLI)",
									}),
									React.createElement(bp.Radio, {
										value: "CONFIDENTIAL",
										label:
											"Confidential client (Backend service or server-rendered web application)",
									}),
								),
								React.createElement(
									bp.FormGroup,
									{ label: "OAuth grant types" },
									React.createElement(bp.Checkbox, {
										checked: authCodeGrant,
										onChange: (e) => setAuthCodeGrant(e.currentTarget.checked),
										label: "Authorization code grant (interactive user sign-in)",
									}),
									clientType === "CONFIDENTIAL" &&
										React.createElement(bp.Checkbox, {
											checked: clientCredsGrant,
											onChange: (e) =>
												setClientCredsGrant(e.currentTarget.checked),
											label:
												"Client credentials grant (service-to-service authentication)",
										}),
								),
								authCodeGrant &&
									React.createElement(
										bp.FormGroup,
										{
											label: "Redirect URLs",
											helperText:
												"Comma-separated list of allowed OAuth 2.0 callback URLs.",
										},
										React.createElement(bp.InputGroup, {
											value: redirectUrl,
											onChange: (e) => setRedirectUrl(e.target.value),
										}),
									),
							),
						activeStep.id === "permissions" &&
							React.createElement(
								"div",
								{ style: { display: "flex", flexDirection: "column", gap: 12 } },
								AVAILABLE_OPERATIONS.map((op) =>
									React.createElement(
										bp.Card,
										{
											key: op.id,
											style: { padding: 12 },
										},
										React.createElement(bp.Checkbox, {
											checked: selectedOps.includes(op.id),
											onChange: () => toggleOperation(op.id),
											labelElement: React.createElement(
												"span",
												null,
												React.createElement("strong", null, op.label),
												React.createElement(
													"div",
													{
														className: bp.Classes.TEXT_MUTED,
														style: { fontSize: 12 },
													},
													op.description,
												),
											),
										}),
									),
								),
							),
						activeStep.id === "review" &&
							React.createElement(
								"div",
								{ style: { display: "flex", flexDirection: "column", gap: 12 } },
								React.createElement(
									bp.Callout,
									{ intent: bp.Intent.PRIMARY, title: "Summary" },
									React.createElement(
										"div",
										{ style: { marginTop: 8, display: "grid", gap: 6 } },
										React.createElement(
											"div",
											null,
											React.createElement("strong", null, "Name: "),
											name.trim() || "Untitled Application",
										),
										React.createElement(
											"div",
											null,
											React.createElement("strong", null, "Description: "),
											description.trim() || "None",
										),
										React.createElement(
											"div",
											null,
											React.createElement("strong", null, "Project: "),
											PROJECTS.find((p) => p.rid === projectRid)?.label ??
												projectRid,
										),
										React.createElement(
											"div",
											null,
											React.createElement("strong", null, "Client type: "),
											clientType,
										),
										React.createElement(
											"div",
											null,
											React.createElement("strong", null, "Allowed operations: "),
											selectedOps.join(", ") || "None",
										),
									),
								),
							),
						React.createElement(bp.Divider, { style: { margin: "24px 0 16px" } }),
						React.createElement(
							"div",
							{
								style: {
									display: "flex",
									justifyContent: "space-between",
									alignItems: "center",
								},
							},
							React.createElement(
								bp.Button,
								{
									disabled: activeIndex === 0 || submitting,
									onClick: () =>
										activeIndex > 0 && goToStep(STEPS[activeIndex - 1].id),
								},
								"Back",
							),
							React.createElement(
								"div",
								{ style: { display: "flex", gap: 8 } },
								activeIndex < STEPS.length - 1
									? React.createElement(
											bp.Button,
											{
												intent: bp.Intent.PRIMARY,
												disabled: nameInvalid || descInvalid,
												onClick: () => goToStep(STEPS[activeIndex + 1].id),
											},
											"Next",
										)
									: null,
								React.createElement(
									bp.Button,
									{
										intent: bp.Intent.SUCCESS,
										loading: submitting,
										disabled: nameInvalid || descInvalid,
										onClick: handleCreate,
									},
									"Create application",
								),
							),
						),
					),
				);
			};
		},
	},
]);
