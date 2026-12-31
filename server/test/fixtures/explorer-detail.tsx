import { createRoot } from "react-dom/client";
import { Explorer } from "../../../web/gotham/explorer";

const root = document.getElementById("root");
if (!root) throw new Error("Missing Explorer mount point");
createRoot(root).render(<Explorer />);
