import { Button, Callout, Dialog, DialogBody, DialogFooter, FormGroup, Icon, TextArea } from "@blueprintjs/core";
import { useEffect, useRef, useState } from "react";
import { fileKinds } from "../../server/lib/gotham-kinds";
import { getObject, objectTypes, saved, titleOf } from "./api";
import { gothamPaths } from "./paths";
import { usePeople } from "./ui";
import "./chat-share.css";

const parseAttachment = (url: string) => {
	const parsed = new URL(url);
	const kind = Object.entries(fileKinds).find(([, config]) => parsed.pathname === `/workspace/${gothamPaths[config.app]}` && parsed.searchParams.get(config.param));
	if (kind) return { kind: kind[0], label: kind[0] === "decks" ? "slide deck" : kind[1].label.toLowerCase(), id: parsed.searchParams.get(kind[1].param) ?? "" };
	const object = parsed.pathname === "/workspace/dossier" ? parsed.searchParams.get("object")?.match(/^([^/]+)\/(.+)$/) : undefined;
	return object ? { kind: "object", label: "object", id: object[2], objectType: object[1] } : undefined;
};

export const ShareArtifact = ({ url, onClose, onShare }: { url: string; onClose: () => void; onShare: (text: string) => Promise<void> }) => {
	const attachment = parseAttachment(url);
	const [item, setItem] = useState<Record<string, unknown>>();
	const [metadataStatus, setMetadataStatus] = useState<"loading" | "error" | "ready">("loading");
	const [metadataAttempt, setMetadataAttempt] = useState(0);
	const retryButton = useRef<HTMLButtonElement>(null);
	const messageInput = useRef<HTMLTextAreaElement>(null);
	const shareButton = useRef<HTMLButtonElement>(null);
	const restoreShareFocus = useRef(false);
	const [text, setText] = useState("");
	const [pending, setPending] = useState(false);
	const sharing = useRef(false);
	const [error, setError] = useState(false);
	const label = attachment?.label ?? "object";
	const findPerson = usePeople([String(item?.owner ?? item?.createdBy ?? "")]);
	const authorKey = String(item?.owner ?? item?.createdBy ?? "");
	const author = findPerson(authorKey)?.displayName ?? authorKey;
	const subtitle = String(item?.typeName ?? (author ? `by ${author}` : ""));
	const classification = String(item?.classification ?? item?.classificationLabel ?? "");
	useEffect(() => {
		const parsed = parseAttachment(url);
		if (!parsed) return;
		let live = true;
		setMetadataStatus("loading");
		const { kind, id, objectType } = parsed;
		const load = objectType
			? Promise.all([getObject(objectType, id), objectTypes().catch(() => [])]).then(([obj, types]) => {
					const type = types.find((entry) => entry.apiName === objectType);
					return { ...obj, title: titleOf(obj, type), typeName: type?.displayName ?? objectType };
				})
			: saved.get(kind, encodeURIComponent(id));
		load.then((value) => {
			if (!live) return;
			if (metadataAttempt > 0 && document.activeElement === retryButton.current) messageInput.current?.focus();
			setItem(value);
			setMetadataStatus("ready");
		}).catch(() => live && setMetadataStatus("error"));
		return () => { live = false; };
	}, [url, metadataAttempt]);
	useEffect(() => {
		if (pending || !error || !restoreShareFocus.current) return;
		restoreShareFocus.current = false;
		if (document.activeElement === document.body) shareButton.current?.focus();
	}, [pending, error]);
	const close = () => {
		onClose();
		requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".gx-ch-composer textarea")?.focus());
	};
	const share = async () => {
		if (sharing.current || (attachment && metadataStatus !== "ready")) return;
		sharing.current = true;
		restoreShareFocus.current = document.activeElement === shareButton.current;
		setPending(true);
		setError(false);
		try {
			await onShare(`${text.trim()}${text.trim() ? "\n" : ""}${url}`);
			close();
		} catch {
			setError(true);
		} finally {
			sharing.current = false;
			setPending(false);
		}
	};
	return (
		<Dialog isOpen onClose={pending ? undefined : close} isCloseButtonShown={!pending} canEscapeKeyClose={!pending} canOutsideClickClose={!pending} title={`Share 1 ${label}`} className="bp6-dark gx-ch-share">
			<DialogBody onKeyDownCapture={(event) => {
				if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation();
			}}>
				<FormGroup label="Message (Optional)" labelFor="chat-share-message">
					<TextArea id="chat-share-message" inputRef={messageInput} aria-label="Message (Optional)" fill autoFocus value={text} onChange={(e) => setText(e.target.value)} readOnly={pending} />
				</FormGroup>
				<div className="gx-ch-share-label">Attachment</div>
				<div className="gx-ch-share-card">
					<div className="gx-ch-share-meta"><Icon icon={attachment?.kind === "decks" ? "presentation" : "document"} size={16} /><div><strong>{String(item?.title ?? item?.name ?? (metadataStatus === "error" ? "Attachment unavailable" : attachment ? "Loading attachment…" : "Object"))}</strong><small>{subtitle}</small>{classification && <small>{classification}</small>}</div></div>
					<div className="gx-ch-share-preview">Preview is<br />unavailable</div>
				</div>
				{metadataAttempt > 0 && metadataStatus === "loading" || metadataStatus === "error" ? (
					<Callout compact intent={metadataStatus === "error" ? "danger" : "none"} role={metadataStatus === "error" ? "alert" : "status"}>
						{metadataStatus === "error" ? "Could not load attachment details." : "Loading attachment details…"}{" "}
						<Button ref={retryButton} variant="minimal" aria-disabled={metadataStatus === "loading"} onClick={() => {
							if (metadataStatus === "error") setMetadataAttempt((attempt) => attempt + 1);
						}}>Try again</Button>
					</Callout>
				) : null}
				{error && <Callout compact intent="danger" role="alert">Could not share attachment. Try again.</Callout>}
			</DialogBody>
			<DialogFooter actions={<><Button text="Cancel" disabled={pending} onClick={close} /><Button ref={shareButton} intent="primary" text="Share" loading={pending} disabled={Boolean(attachment && metadataStatus !== "ready")} onClick={share} /></>} />
		</Dialog>
	);
};
