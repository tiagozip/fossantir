import { createRoot } from "react-dom/client";
import { Browser } from "../../../web/gotham/browser";

const root = document.getElementById("root");
if (!root) throw new Error("Missing Browser fixture root");
createRoot(root).render(<Browser />);
