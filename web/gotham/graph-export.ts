const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

export const graphHtml = (title: string, svg: string) =>
	`<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>html,body{margin:0;height:100%;background:#252a31;color:#f6f7f9;font-family:"Source Sans Pro",sans-serif}svg{width:100%;height:100%}text{fill:#f6f7f9;font-size:11px}.gg-tile{fill:#383e47;stroke:#5f6b7c}.gg-selected .gg-tile{stroke:#4c90f0;stroke-width:2}.gg-label-bg{fill:#1c2127;fill-opacity:.8}.gg-edge line{stroke:#8f99a8}.gg-dot{fill:#404854}</style></head><body>${svg}</body></html>\n`;

export const graphFileName = (title: string) => `${title.trim().replace(/[\\/:*?"<>|]+/g, "-") || "Graph"}.html`;
