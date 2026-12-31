import "./login.css";
import {
	Button,
	Callout,
	Checkbox,
	FormGroup,
	HTMLTable,
	InputGroup,
	Radio,
	RadioGroup,
	Spinner,
	Tag,
} from "@blueprintjs/core";
import "./cap-config";
import "@cap.js/widget";
import {
	createElement,
	type FormEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { createRoot } from "react-dom/client";
import logo from "../assets/logo.svg" with { type: "text" };

type Page =
	| "login"
	| "passkey"
	| "expired"
	| "signed-out"
	| "error"
	| "2fa"
	| "account";
type Methods = {
	setup: boolean;
	signedIn: boolean;
	password: boolean;
	passkey: boolean;
	oidc: { id: string; name: string }[];
	saml?: { id: string; name: string }[];
};

const mutedLogo = `data:image/svg+xml,${encodeURIComponent(logo.replace(/(fill|stroke): #(000|fff)/g, "$1: #738091"))}`;

const host = document.getElementById("root") as HTMLElement;
const page = (host.dataset.page ?? "login") as Page;
const notice = host.dataset.message ?? "";
const logoSrc = host.dataset.customLogo ? "/login/logo" : mutedLogo;
const footer = host.dataset.footer ?? "";

const FooterText = ({ text }: { text: string }) => (
	<>
		{text.split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).map((part) => {
			const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
			if (!link) return part;
			return (
				<a key={part} href={link[2]} target="_blank" rel="noreferrer">
					{link[1]}
				</a>
			);
		})}
	</>
);
type CapElement = HTMLElement & { reset: () => void };

const HumanCheck = ({
	attempt,
	onToken,
}: {
	attempt: number;
	onToken: (token: string) => void;
}) => {
	const ref = useRef<CapElement>(null);
	useEffect(() => {
		const widget = ref.current;
		if (!widget) return;
		const solved = (event: Event) =>
			onToken((event as CustomEvent<{ token: string }>).detail.token);
		const cleared = () => onToken("");
		widget.addEventListener("solve", solved);
		widget.addEventListener("reset", cleared);
		widget.addEventListener("error", cleared);
		return () => {
			widget.removeEventListener("solve", solved);
			widget.removeEventListener("reset", cleared);
			widget.removeEventListener("error", cleared);
		};
	}, [onToken]);
	useEffect(() => {
		if (attempt > 0) ref.current?.reset();
	}, [attempt]);
	return createElement("cap-widget", {
		ref,
		class: "auth-cap",
		"data-cap-api-endpoint": "/login/cap/",
		"data-cap-i18n-initial-state": "Verify you are human",
		"data-cap-i18n-verifying-label": "Verifying",
		"data-cap-i18n-solved-label": "Verified",
		"data-cap-i18n-error-label": "Verification failed, try again",
	});
};

const params = new URLSearchParams(location.search);
const returnTo = host.dataset.return || "/workspace/compass";
const canPasskey = Boolean(window.PublicKeyCredential);

const post = async (url: string, body: unknown = {}, method = "POST") => {
	const response = await fetch(url, {
		method,
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok)
		throw new Error(data.error || `request failed with ${response.status}`);
	return data;
};

const toBytes = (value: string) =>
	Uint8Array.from(
		atob(
			value
				.replace(/-/g, "+")
				.replace(/_/g, "/")
				.padEnd(Math.ceil(value.length / 4) * 4, "="),
		),
		(c) => c.charCodeAt(0),
	);
const toBase64Url = (buffer: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(buffer)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

const credentialJson = (credential: PublicKeyCredential) => {
	const raw = credential.response as AuthenticatorAttestationResponse &
		AuthenticatorAssertionResponse;
	const response: Record<string, unknown> = {
		clientDataJSON: toBase64Url(raw.clientDataJSON),
	};
	if (raw.attestationObject) {
		response.attestationObject = toBase64Url(raw.attestationObject);
		response.transports = raw.getTransports?.() ?? [];
	}
	if (raw.authenticatorData) {
		response.authenticatorData = toBase64Url(raw.authenticatorData);
		response.signature = toBase64Url(raw.signature);
		if (raw.userHandle) response.userHandle = toBase64Url(raw.userHandle);
	}
	return {
		id: credential.id,
		rawId: toBase64Url(credential.rawId),
		type: credential.type,
		response,
		clientExtensionResults: credential.getClientExtensionResults?.() ?? {},
		authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
	};
};

const explain = (e: unknown) =>
	(e as Error).name === "NotAllowedError"
		? "The passkey prompt was dismissed."
		: (e as Error).message;

const signInWithPasskey = async () => {
	const options = await post("/login/passkey/options");
	const credential = (await navigator.credentials.get({
		publicKey: {
			...options,
			challenge: toBytes(options.challenge),
			allowCredentials: (options.allowCredentials ?? []).map(
				(c: { id: string }) => ({ ...c, id: toBytes(c.id) }),
			),
		},
	})) as PublicKeyCredential;
	const data = await post("/login/passkey/verify", {
		response: credentialJson(credential),
		returnTo,
	});
	location.href = data.returnTo;
};

const registerPasskey = async () => {
	const options = await post("/login/passkey/register/options");
	const credential = (await navigator.credentials.create({
		publicKey: {
			...options,
			challenge: toBytes(options.challenge),
			user: { ...options.user, id: toBytes(options.user.id) },
			excludeCredentials: (options.excludeCredentials ?? []).map(
				(c: { id: string }) => ({ ...c, id: toBytes(c.id) }),
			),
		},
	})) as PublicKeyCredential;
	await post("/login/passkey/register/verify", {
		response: credentialJson(credential),
		name: navigator.platform || "Passkey",
	});
};

const Shell = ({
	title,
	lead,
	plain,
	wide,
	children,
}: {
	title: string;
	lead?: string;
	plain?: boolean;
	wide?: boolean;
	children: ReactNode;
}) => (
	<main className="auth-page">
		<div className={wide ? "auth-column auth-wide" : "auth-column"}>
			<img className="auth-logo" src={logoSrc} alt="fossantir" />
			<h1 className={plain ? "auth-hidden" : "bp6-heading auth-title"}>
				{title}
			</h1>
			{lead && <p className="auth-lead">{lead}</p>}
			{children}
		</div>
		{footer && (
			<p className="auth-credit">
				<FooterText text={footer} />
			</p>
		)}
	</main>
);

const rememberKey = "fossantir:remembered-username";
const remembered = (() => {
	try {
		return window.localStorage.getItem(rememberKey) ?? "";
	} catch {
		return "";
	}
})();

const Message = ({ text }: { text: string }) =>
	text ? (
		<Callout intent="danger" className="auth-callout">
			{text}
		</Callout>
	) : null;

const SetupForm = ({ onDone }: { onDone: () => void }) => {
	const [form, setForm] = useState({
		username: "",
		displayName: "",
		email: "",
		password: "",
	});
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const set = (key: keyof typeof form) => (e: FormEvent<HTMLInputElement>) =>
		setForm({ ...form, [key]: e.currentTarget.value });
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (!form.username.trim() || form.password.length < 8)
			return setError(
				"Fill in a username and a password of at least 8 characters.",
			);
		setBusy(true);
		setError("");
		try {
			await post("/login/setup", form);
			onDone();
		} catch (err) {
			setError((err as Error).message);
			setBusy(false);
		}
	};
	return (
		<Shell
			title="Create the first admin"
			lead="Nobody has an account yet. The account you create here can manage everyone else."
		>
			<Message text={error} />
			<form onSubmit={submit} noValidate>
				<FormGroup labelFor="username" label="Username">
					<InputGroup
						id="username"
						large
						value={form.username}
						onChange={set("username")}
						autoComplete="username"
						autoFocus
					/>
				</FormGroup>
				<FormGroup labelFor="display-name" label="Display name">
					<InputGroup
						id="display-name"
						large
						value={form.displayName}
						onChange={set("displayName")}
						autoComplete="name"
					/>
				</FormGroup>
				<FormGroup labelFor="email" label="Email">
					<InputGroup
						id="email"
						large
						type="email"
						value={form.email}
						onChange={set("email")}
						autoComplete="email"
					/>
				</FormGroup>
				<FormGroup
					labelFor="password"
					label="Password"
					helperText="At least 8 characters."
				>
					<InputGroup
						id="password"
						large
						type="password"
						value={form.password}
						onChange={set("password")}
						autoComplete="new-password"
					/>
				</FormGroup>
				<Button
					type="submit"
					intent="primary"
					large
					fill
					loading={busy}
					text="Create admin account"
				/>
			</form>
		</Shell>
	);
};

const productChoices = [
	{ id: "foundry", title: "Foundry", note: "The data platform and its apps." },
	{ id: "aip", title: "AIP", note: "Foundry with AIP turned on for everyone." },
	{ id: "gotham", title: "Gotham", note: "Foundry plus the Gotham apps. You land in Gotham after signing in." },
	{ id: "maven", title: "Maven", note: "Foundry with AIP plus Gaia, Workbench, Maverick and LogX." },
];

const ProductStep = ({ onDone }: { onDone: (landing: string) => void }) => {
	const [choice, setChoice] = useState("foundry");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const save = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		const response = await fetch("/fossantir/api/admin/product", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ product: choice }),
		}).catch(() => undefined);
		if (!response?.ok) {
			setBusy(false);
			return setError("Could not save the product. Try again.");
		}
		onDone(choice === "gotham" || choice === "maven" ? "/" : "/workspace/compass");
	};
	return (
		<Shell
			title="Pick a product"
			lead="You can change this later in Control Panel under Product."
		>
			<Message text={error} />
			<form onSubmit={save}>
				<RadioGroup
					selectedValue={choice}
					onChange={(e) => setChoice(e.currentTarget.value)}
				>
					{productChoices.map((p) => (
						<Radio
							key={p.id}
							value={p.id}
							labelElement={
								<span>
									{p.title}
									<span className="auth-note">{p.note}</span>
								</span>
							}
						/>
					))}
				</RadioGroup>
				<Button type="submit" intent="primary" large fill text="Continue" loading={busy} />
			</form>
		</Shell>
	);
};

const PasskeyOffer = () => {
	const [error, setError] = useState("");
	const add = async () => {
		setError("");
		try {
			await registerPasskey();
			location.href = returnTo;
		} catch (e) {
			setError(explain(e));
		}
	};
	return (
		<Shell
			title="Add a passkey"
			lead="Next time you can sign in with your device instead of your password."
		>
			<Message text={error} />
			<div className="auth-stack">
				<Button
					intent="primary"
					large
					fill
					text="Add a passkey"
					icon="key"
					onClick={add}
				/>
				<Button
					large
					fill
					minimal
					text="Continue to fossantir"
					onClick={() => location.assign(returnTo)}
				/>
			</div>
		</Shell>
	);
};

const Login = ({ methods }: { methods: Methods }) => {
	const [username, setUsername] = useState(remembered);
	const [password, setPassword] = useState("");
	const [remember, setRemember] = useState(Boolean(remembered));
	const [step, setStep] = useState<"username" | "password">("username");
	const [error, setError] = useState(notice);
	const [busy, setBusy] = useState(false);
	const [capToken, setCapToken] = useState("");
	const [attempt, setAttempt] = useState(0);
	const passkey = methods.passkey && canPasskey;
	const others = (passkey ? 1 : 0) + methods.oidc.length + (methods.saml?.length ?? 0);

	const next = (e: FormEvent) => {
		e.preventDefault();
		if (!username.trim()) return;
		try {
			if (remember) window.localStorage.setItem(rememberKey, username.trim());
			else window.localStorage.removeItem(rememberKey);
		} catch {}
		setError("");
		setStep("password");
	};

	const submit = async (e: FormEvent) => {
		e.preventDefault();
		if (!password) return;
		setBusy(true);
		setError("");
		try {
			const data = await post("/login/password", {
				username,
				password,
				returnTo,
				capToken,
			});
			location.href = data.returnTo;
		} catch (err) {
			setError((err as Error).message);
			setCapToken("");
			setAttempt((n) => n + 1);
			setBusy(false);
		}
	};

	const logInWithPasskey = async () => {
		setError("");
		try {
			await signInWithPasskey();
		} catch (e) {
			setError(explain(e));
		}
	};

	const lead =
		!methods.password && !others
			? "No sign-in method is enabled. Ask an admin to turn one on in the control panel."
			: undefined;

	return (
		<Shell plain title="Log in to fossantir" lead={lead}>
			<Message text={error} />
			{methods.password && step === "username" && (
				<form className="auth-form" onSubmit={next} noValidate>
					<InputGroup
						aria-label="Username"
						leftIcon="user"
						placeholder="user@domain.com"
						value={username}
						onChange={(e) => setUsername(e.currentTarget.value)}
						autoComplete="username webauthn"
						autoFocus
					/>
					<Checkbox
						label="Remember me"
						checked={remember}
						onChange={(e) => setRemember(e.currentTarget.checked)}
					/>
					<Button
						type="submit"
						intent="primary"
						large
						fill
						disabled={!username.trim()}
						text="Next"
					/>
				</form>
			)}
			{methods.password && step === "password" && (
				<form className="auth-form" onSubmit={submit} noValidate>
					<Button
						className="auth-who"
						minimal
						small
						icon="arrow-left"
						text={username}
						onClick={() => setStep("username")}
					/>
					<InputGroup
						aria-label="Password"
						leftIcon="lock"
						type="password"
						placeholder="Password"
						value={password}
						onChange={(e) => setPassword(e.currentTarget.value)}
						autoComplete="current-password"
						autoFocus
					/>
					<HumanCheck attempt={attempt} onToken={setCapToken} />
					<Button
						type="submit"
						intent="primary"
						large
						fill
						loading={busy}
						disabled={!password || !capToken}
						text="Log in"
					/>
				</form>
			)}
			{methods.password && others > 0 && step === "username" && (
				<div className="auth-divider">or</div>
			)}
			{others > 0 && step === "username" && (
				<div className="auth-stack">
					{passkey && (
						<Button
							large
							fill
							icon="key"
							text="Log in with a passkey"
							onClick={logInWithPasskey}
						/>
					)}
					{methods.saml?.map((provider) => (
						<Button key={provider.id} large fill icon="log-in" text={`Continue with ${provider.name}`} onClick={() => location.assign(`/login/saml/${provider.id}?return=${encodeURIComponent(returnTo)}`)} />
					))}
					{methods.oidc.map((provider) => (
						<Button
							key={provider.id}
							large
							fill
							icon="log-in"
							text={`Continue with ${provider.name}`}
							onClick={() =>
								location.assign(`/login/oidc/${provider.id}?return=${encodeURIComponent(returnTo)}`)
							}
						/>
					))}
				</div>
			)}
		</Shell>
	);
};

const PasskeyOnly = () => {
	const [error, setError] = useState(notice);
	const [busy, setBusy] = useState(false);
	const go = async () => {
		setBusy(true);
		setError("");
		try {
			await signInWithPasskey();
		} catch (e) {
			setError(explain(e));
			setBusy(false);
		}
	};
	return (
		<Shell
			title="Log in with a passkey"
			lead="Use the passkey saved on this device or a security key."
		>
			<Message text={error} />
			<div className="auth-stack">
				<Button
					intent="primary"
					large
					fill
					icon="key"
					loading={busy}
					disabled={!canPasskey}
					text="Use a passkey"
					onClick={go}
				/>
				<Button
					large
					fill
					minimal
					text="Use a password instead"
					onClick={() =>
						location.assign(`/login?return=${encodeURIComponent(returnTo)}`)
					}
				/>
			</div>
			{!canPasskey && (
				<Message text="This browser does not support passkeys." />
			)}
		</Shell>
	);
};

const Notice = ({
	title,
	lead,
	action,
	danger,
}: {
	title: string;
	lead: string;
	action: string;
	danger?: boolean;
}) => (
	<Shell title={title} lead={lead}>
		{danger && notice && <Message text={notice} />}
		<Button
			intent="primary"
			large
			fill
			text={action}
			onClick={() =>
				location.assign(`/login?return=${encodeURIComponent(returnTo)}`)
			}
		/>
	</Shell>
);

const CodeInput = ({
	value,
	onChange,
	recovery,
}: {
	value: string;
	onChange: (value: string) => void;
	recovery?: boolean;
}) => (
	<InputGroup
		aria-label={recovery ? "Code or recovery code" : "Code"}
		leftIcon="lock"
		placeholder={recovery ? "123456 or ABCD-EFGH" : "123456"}
		value={value}
		onChange={(e) => onChange(e.currentTarget.value)}
		autoComplete="one-time-code"
		inputMode={recovery ? "text" : "numeric"}
		autoFocus
	/>
);

const RecoveryCodes = ({
	codes,
	onDone,
	action,
}: {
	codes: string[];
	onDone: () => void;
	action: string;
}) => (
	<div className="auth-stack">
		<Callout intent="warning">
			Save these recovery codes somewhere safe. Each one works once if you
			lose your authenticator.
		</Callout>
		<pre className="auth-codes">{codes.join("\n")}</pre>
		<Button
			large
			fill
			icon="duplicate"
			text="Copy codes"
			onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}
		/>
		<Button intent="primary" large fill text={action} onClick={onDone} />
	</div>
);

const TotpSetup = ({
	start,
	confirm,
	onCodes,
}: {
	start: string;
	confirm: string;
	onCodes: (codes: string[], returnTo?: string) => void;
}) => {
	const [setup, setSetup] = useState<{ secret: string; qr: string }>();
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		post(start)
			.then(setSetup)
			.catch((e) => setError((e as Error).message));
	}, [start]);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			const data = await post(confirm, { code });
			onCodes(data.recoveryCodes, data.returnTo);
		} catch (err) {
			setError((err as Error).message);
			setBusy(false);
		}
	};
	if (!setup)
		return error ? (
			<Message text={error} />
		) : (
			<div className="auth-loading">
				<Spinner size={28} />
			</div>
		);
	return (
		<form className="auth-form" onSubmit={submit} noValidate>
			<Message text={error} />
			<img className="auth-qr" src={setup.qr} alt="QR code for your authenticator app" />
			<FormGroup label="Or enter this key" style={{ margin: 0 }}>
				<InputGroup
					readOnly
					className="auth-mono"
					value={setup.secret.replace(/(.{4})/g, "$1 ").trim()}
					onFocus={(e) => e.currentTarget.select()}
				/>
			</FormGroup>
			<CodeInput value={code} onChange={setCode} />
			<Button
				type="submit"
				intent="primary"
				large
				fill
				loading={busy}
				disabled={code.trim().length < 6}
				text="Turn on two-factor"
			/>
		</form>
	);
};

const TwoFactor = () => {
	const [state, setState] = useState<{ mode: "verify" | "enroll" } | null>();
	const [code, setCode] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [codes, setCodes] = useState<{ codes: string[]; returnTo: string }>();
	useEffect(() => {
		fetch("/login/2fa/state")
			.then((r) => (r.ok ? r.json() : null))
			.then(setState)
			.catch(() => setState(null));
	}, []);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			const data = await post("/login/2fa/verify", { code });
			location.href = data.returnTo;
		} catch (err) {
			setError((err as Error).message);
			setBusy(false);
		}
	};
	if (state === undefined)
		return (
			<Shell plain title="Two-factor authentication">
				<div className="auth-loading">
					<Spinner size={28} />
				</div>
			</Shell>
		);
	if (state === null)
		return (
			<Notice
				title="Your sign-in expired"
				lead="Log in again to get a new code prompt."
				action="Log in"
			/>
		);
	if (codes)
		return (
			<Shell title="Two-factor is on">
				<RecoveryCodes
					codes={codes.codes}
					action="Continue to fossantir"
					onDone={() => location.assign(codes.returnTo)}
				/>
			</Shell>
		);
	if (state.mode === "enroll")
		return (
			<Shell
				title="Set up two-factor authentication"
				lead="Your organization requires it. Scan the code with an authenticator app, then enter the code it shows."
			>
				<TotpSetup
					start="/login/2fa/enroll/start"
					confirm="/login/2fa/enroll/confirm"
					onCodes={(list, next) =>
						setCodes({ codes: list, returnTo: next ?? returnTo })
					}
				/>
			</Shell>
		);
	return (
		<Shell
			title="Two-factor authentication"
			lead="Enter the code from your authenticator app, or one of your recovery codes."
		>
			<Message text={error} />
			<form className="auth-form" onSubmit={submit} noValidate>
				<CodeInput value={code} onChange={setCode} recovery />
				<Button
					type="submit"
					intent="primary"
					large
					fill
					loading={busy}
					disabled={code.trim().length < 6}
					text="Verify"
				/>
			</form>
		</Shell>
	);
};

type AccountState = {
	user: { username: string; displayName: string; email: string; avatar: string | null };
	twoFactor: {
		enrolled: boolean;
		recoveryCodesRemaining: number;
		required: boolean;
	};
	passwordEnabled: boolean;
	hasPassword: boolean;
	passkeyEnabled: boolean;
	passkeys: { id: string; name: string; createdAt: string; lastUsedAt?: string }[];
	sessions: {
		id: string;
		lastSeenAt: string;
		ip: string;
		userAgent: string;
		current: boolean;
	}[];
};

const when = (value?: string) =>
	value ? new Date(value).toLocaleString() : "Never";

const device = (agent: string) => {
	const browser =
		agent.match(/(Edg|Firefox|Chrome|Safari)\/[\d.]+/)?.[1]?.replace("Edg", "Edge") ??
		"Unknown browser";
	const os =
		agent.match(/(Windows|Mac OS X|Android|iPhone|iPad|Linux)/)?.[1]?.replace(
			"Mac OS X",
			"macOS",
		) ?? "";
	return os ? `${browser} on ${os}` : browser;
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
	<section className="auth-section">
		<h2 className="bp6-heading">{title}</h2>
		{children}
	</section>
);

const Account = () => {
	const [state, setState] = useState<AccountState>();
	const [error, setError] = useState("");
	const [settingUp, setSettingUp] = useState(false);
	const [codes, setCodes] = useState<string[]>();
	const [prompt, setPrompt] = useState<"disable" | "recovery">();
	const [code, setCode] = useState("");
	const [passwords, setPasswords] = useState({ current: "", next: "" });
	const [saved, setSaved] = useState("");
	const avatarInput = useRef<HTMLInputElement>(null);

	const [version, setVersion] = useState(0);
	const load = () => setVersion((v) => v + 1);
	useEffect(() => {
		if (version < 0) return;
		fetch("/login/account/state").then(async (r) => {
			if (r.status === 401)
				return location.assign(
					`/login?return=${encodeURIComponent("/login/account")}`,
				);
			setState(await r.json());
		});
	}, [version]);

	const act = async (run: () => Promise<unknown>, done?: string) => {
		setError("");
		setSaved("");
		try {
			await run();
			if (done) setSaved(done);
			load();
		} catch (e) {
			setError(explain(e));
		}
	};

	if (!state)
		return (
			<Shell plain title="Account security">
				<div className="auth-loading">
					<Spinner size={28} />
				</div>
			</Shell>
		);

	const confirmCode = (e: FormEvent) => {
		e.preventDefault();
		act(async () => {
			if (prompt === "disable") await post("/login/account/2fa/disable", { code });
			else setCodes((await post("/login/account/2fa/recovery", { code })).recoveryCodes);
			setPrompt(undefined);
			setCode("");
		}, prompt === "disable" ? "Two-factor is off." : undefined);
	};

	return (
		<Shell wide title="Account security" lead={`Signed in as ${state.user.displayName || state.user.username}`}>
			<Message text={error} />
			{saved && (
				<Callout intent="success" className="auth-callout">
					{saved}
				</Callout>
			)}
			<Section title="Profile picture">
				<div className="auth-row">
					{state.user.avatar ? (
						<img className="auth-avatar" src={state.user.avatar} alt="" width={48} height={48} />
					) : (
						<span className="auth-avatar auth-avatar-empty">{(state.user.displayName || state.user.username).slice(0, 1).toUpperCase()}</span>
					)}
					<input
						ref={avatarInput}
						type="file"
						accept="image/png,image/jpeg,image/webp,image/gif"
						hidden
						onChange={(event) => {
							const file = event.currentTarget.files?.[0];
							event.currentTarget.value = "";
							if (!file) return;
							act(async () => {
								const response = await fetch("/avatars/api/users/me", { method: "PUT", headers: { "content-type": file.type }, body: file });
								const data = await response.json().catch(() => ({}));
								if (!response.ok) throw new Error(data.error || `request failed with ${response.status}`);
							}, "Profile picture updated.");
						}}
					/>
					<Button text={state.user.avatar ? "Change picture" : "Upload picture"} onClick={() => avatarInput.current?.click()} />
					{state.user.avatar && (
						<Button
							minimal
							intent="danger"
							text="Remove"
							onClick={() =>
								act(async () => {
									const response = await fetch("/avatars/api/users/me", { method: "DELETE" });
									if (!response.ok) throw new Error(`request failed with ${response.status}`);
								}, "Profile picture removed.")
							}
						/>
					)}
				</div>
			</Section>
			<Section title="Two-factor authentication">
				{codes ? (
					<RecoveryCodes codes={codes} action="Done" onDone={() => setCodes(undefined)} />
				) : settingUp ? (
					<TotpSetup
						start="/login/account/2fa/start"
						confirm="/login/account/2fa/confirm"
						onCodes={(list) => {
							setSettingUp(false);
							setCodes(list);
							load();
						}}
					/>
				) : state.twoFactor.enrolled ? (
					<div className="auth-stack">
						<p className="auth-row">
							<Tag intent="success" minimal>On</Tag>
							{state.twoFactor.recoveryCodesRemaining} recovery codes left
						</p>
						{prompt ? (
							<form className="auth-form" onSubmit={confirmCode} noValidate>
								<CodeInput value={code} onChange={setCode} recovery />
								<Button
									type="submit"
									intent={prompt === "disable" ? "danger" : "primary"}
									fill
									disabled={code.trim().length < 6}
									text={prompt === "disable" ? "Turn off two-factor" : "Make new recovery codes"}
								/>
								<Button minimal fill text="Cancel" onClick={() => setPrompt(undefined)} />
							</form>
						) : (
							<div className="auth-buttons">
								<Button text="New recovery codes" onClick={() => setPrompt("recovery")} />
								{!state.twoFactor.required && (
									<Button intent="danger" minimal text="Turn off" onClick={() => setPrompt("disable")} />
								)}
							</div>
						)}
					</div>
				) : (
					<div className="auth-stack">
						<p className="auth-row">
							<Tag minimal>Off</Tag>
							Ask for a code from an authenticator app when you log in with a password.
						</p>
						<div className="auth-buttons">
							<Button intent="primary" text="Set up" onClick={() => setSettingUp(true)} />
						</div>
					</div>
				)}
			</Section>
			{state.passkeyEnabled && (
				<Section title="Passkeys">
					{state.passkeys.length > 0 && (
						<HTMLTable compact className="auth-table">
							<tbody>
								{state.passkeys.map((p) => (
									<tr key={p.id}>
										<td>{p.name}</td>
										<td className="auth-muted">Last used {when(p.lastUsedAt)}</td>
										<td>
											<Button
												minimal
												small
												icon="trash"
												aria-label={`Remove ${p.name}`}
												onClick={() =>
													confirm(`Remove the passkey ${p.name}?`) &&
													act(() => post(`/login/account/passkeys/${encodeURIComponent(p.id)}`, {}, "DELETE"))
												}
											/>
										</td>
									</tr>
								))}
							</tbody>
						</HTMLTable>
					)}
					<div className="auth-buttons">
						<Button
							icon="key"
							text="Add a passkey"
							disabled={!canPasskey}
							onClick={() => act(registerPasskey, "Passkey added.")}
						/>
					</div>
				</Section>
			)}
			{state.passwordEnabled && (
				<Section title="Password">
					<form
						className="auth-form"
						noValidate
						onSubmit={(e) => {
							e.preventDefault();
							act(async () => {
								await post("/login/account/password", passwords);
								setPasswords({ current: "", next: "" });
							}, "Password changed. Your other sessions were signed out.");
						}}
					>
						{state.hasPassword && (
							<InputGroup
								aria-label="Current password"
								type="password"
								placeholder="Current password"
								autoComplete="current-password"
								value={passwords.current}
								onChange={(e) => setPasswords({ ...passwords, current: e.currentTarget.value })}
							/>
						)}
						<InputGroup
							aria-label="New password"
							type="password"
							placeholder="New password, at least 8 characters"
							autoComplete="new-password"
							value={passwords.next}
							onChange={(e) => setPasswords({ ...passwords, next: e.currentTarget.value })}
						/>
						<div className="auth-buttons">
							<Button
								type="submit"
								text={state.hasPassword ? "Change password" : "Set a password"}
								disabled={passwords.next.length < 8}
							/>
						</div>
					</form>
				</Section>
			)}
			<Section title="Sessions">
				<HTMLTable compact className="auth-table">
					<tbody>
						{state.sessions.map((s) => (
							<tr key={s.id}>
								<td>
									{device(s.userAgent)}
									{s.current && (
										<Tag minimal intent="primary" className="auth-tag">
											This device
										</Tag>
									)}
								</td>
								<td className="auth-muted">
									{s.ip} · {when(s.lastSeenAt)}
								</td>
								<td>
									{!s.current && (
										<Button
											minimal
											small
											text="Sign out"
											onClick={() => act(() => post(`/login/account/sessions/${s.id}`, {}, "DELETE"))}
										/>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</HTMLTable>
			</Section>
			<Button minimal icon="arrow-left" text="Back to fossantir" onClick={() => location.assign("/workspace/compass")} />
		</Shell>
	);
};

const App = () => {
	const [methods, setMethods] = useState<Methods>();
	const [offer, setOffer] = useState(false);
	const [choosing, setChoosing] = useState(false);
	const needsMethods = page === "login";

	useEffect(() => {
		if (!needsMethods) return;
		fetch("/login/methods")
			.then((r) => r.json())
			.then((data: Methods) => {
				setMethods(data);
				if (data.signedIn && params.has("setup")) setOffer(true);
			})
			.catch(() =>
				setMethods({
					setup: false,
					signedIn: false,
					password: true,
					passkey: false,
					oidc: [],
				}),
			);
	}, [needsMethods]);

	const finishSetup = () => setChoosing(true);
	const finishProduct = (landing: string) => {
		if (canPasskey) return setOffer(true);
		location.href = landing;
	};

	if (page === "expired")
		return (
			<Notice
				title="Your session expired"
				lead="Log in again to pick up where you left off."
				action="Log in"
			/>
		);
	if (page === "signed-out")
		return (
			<Notice
				title="You are signed out"
				lead="Your session on this device has ended."
				action="Log in again"
			/>
		);
	if (page === "error")
		return (
			<Notice
				danger
				title="We could not log you in"
				lead="The sign-in did not finish."
				action="Back to log in"
			/>
		);
	if (page === "passkey") return <PasskeyOnly />;
	if (page === "2fa") return <TwoFactor />;
	if (page === "account") return <Account />;
	if (!methods)
		return (
			<Shell plain title="Log in to fossantir">
				<div className="auth-loading">
					<Spinner size={28} />
				</div>
			</Shell>
		);
	if (offer) return <PasskeyOffer />;
	if (choosing) return <ProductStep onDone={finishProduct} />;
	if (methods.setup) return <SetupForm onDone={finishSetup} />;
	return <Login methods={methods} />;
};

const media = window.matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => {
	const stored = (() => {
		try {
			return window.localStorage.getItem("foundry:color-theme");
		} catch {
			return null;
		}
	})();
	const dark = stored === "dark" || (stored !== "light" && media.matches);
	document.body.classList.toggle("bp6-dark", dark);
	document.documentElement.style.colorScheme = dark ? "dark" : "light";
};
applyTheme();
media.addEventListener("change", applyTheme);

createRoot(host).render(<App />);
