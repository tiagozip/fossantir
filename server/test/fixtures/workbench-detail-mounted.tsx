import { createRoot } from "react-dom/client";
import { Workbench } from "../../../web/gotham/workbench";

const root = document.getElementById("root");
if (root) createRoot(root).render(<Workbench />);
