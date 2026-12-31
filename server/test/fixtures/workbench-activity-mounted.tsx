import { createRoot } from "react-dom/client";
import { ActivityLog } from "../../../web/gotham/workbench-activity-log";

const state = (window as unknown as { __activity: { card: Parameters<typeof ActivityLog>[0]["card"]; people: Record<string, string> } }).__activity;
const find = (key?: string) => (key && state.people[key] ? { id: key, username: key, displayName: state.people[key], email: "", initials: "XX" } : undefined);
const root = document.getElementById("root");
if (root) createRoot(root).render(<ActivityLog card={state.card} find={find} />);
