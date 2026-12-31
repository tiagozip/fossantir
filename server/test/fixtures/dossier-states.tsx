import { createRoot } from "react-dom/client";
import { Dossier } from "../../../web/gotham/dossier";

const root = document.getElementById("root");
if (root) createRoot(root).render(<Dossier />);
