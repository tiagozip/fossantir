import { useState } from "react";
import { createRoot } from "react-dom/client";
import { WorkbenchProfileEditor } from "../../../web/gotham/workbench-profile-editor";
import { type BoardProfile, defaultProfile } from "../../../web/gotham/workbench-profile";

const Fixture = () => {
	const [open, setOpen] = useState(false);
	const [profile, setProfile] = useState<unknown>(defaultProfile);
	const [applied, setApplied] = useState<BoardProfile>();
	return <>
		<button type="button" onClick={() => { setProfile(defaultProfile); setOpen(true); }}>Edit default</button>
		<button type="button" onClick={() => { setProfile({ version: 2, tabs: [{ id: "future", label: "Future" }] }); setOpen(true); }}>Edit future</button>
		<button type="button" onClick={() => { setProfile({ ...defaultProfile, tabs: [{ id: "permit", kind: "properties", label: "Permit", selection: { objectType: "retiredPermit", keys: ["status"] } }] }); setOpen(true); }}>Edit unavailable type</button>
		<output aria-label="Applied profile">{JSON.stringify(applied ?? null)}</output>
		{open && <WorkbenchProfileEditor profile={profile} types={[]} onClose={() => setOpen(false)} onApply={(value) => { setApplied(value); setOpen(false); }} />}
	</>;
};
const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
