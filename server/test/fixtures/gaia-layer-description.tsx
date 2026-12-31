import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LayerDescriptionDialog } from "../../../web/gotham/gaia-layer-description";

const Fixture = () => {
	const [open, setOpen] = useState(false);
	const [description, setDescription] = useState("");
	return <><button type="button" onClick={() => setOpen(true)}>Describe layer</button><output>{description || "No description"}</output>{open && <LayerDescriptionDialog name="Harbors" description={description} onClose={() => setOpen(false)} onSave={(value) => { setDescription(value); setOpen(false); }} />}</>;
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<Fixture />);
