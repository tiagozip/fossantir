import { createRoot } from "react-dom/client";
import { WarRoom } from "../../../web/gotham/warroom";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root");
createRoot(root).render(<WarRoom />);
