import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserLists } from "../../../web/gotham/browser-lists";

const Fixture = () => {
	const [open, setOpen] = useState(true);
	return open ? <BrowserLists create members={[{ id: "doc", title: "Report" }]} onClose={() => setOpen(false)} /> : <p>Closed</p>;
};
const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(<Fixture />);
