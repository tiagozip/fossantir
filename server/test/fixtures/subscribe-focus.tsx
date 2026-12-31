import { createRoot } from "react-dom/client";
import { Subscribe } from "../../../web/gotham/subscribe";

const root = document.getElementById("root");
if (!root) throw new Error("Missing subscription mount point");
createRoot(root).render(<><Subscribe target={{ alertType: "search", objectType: "people", query: "Example" }} title="Example search" /><button type="button">Outside target</button></>);
