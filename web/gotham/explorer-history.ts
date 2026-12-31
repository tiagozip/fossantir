import type { Step } from "./explorer-path";

export const rememberExplorerPath = (history: Step[][], path: Step[]) => [...history, path].slice(-5);
