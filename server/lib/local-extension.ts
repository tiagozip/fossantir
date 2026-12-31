import { kvGet, kvSet } from "../db";
import { zip } from "./xlsx-writer";

export type ExtensionRelease = { version: string; minimumVersion: string; artifact: string };
const namespace = "code-extension-releases";
const parseVersion = (value: string) => /^\d+\.\d+\.\d+$/.test(value) ? value.split(".").map(Number) : undefined;
const compare = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
export const extensionSupported = (version: string, release: ExtensionRelease) => {
 const requested = parseVersion(version);
 const minimum = parseVersion(release.minimumVersion);
 const latest = parseVersion(release.version);
 return !!requested && !!minimum && !!latest && compare(requested, minimum) >= 0 && compare(requested, latest) <= 0;
};

export const publishLocalExtension = async (track: string, release: ExtensionRelease) => {
 if (!/^[a-zA-Z0-9_-]+$/.test(track) || !parseVersion(release.version) || !parseVersion(release.minimumVersion)) throw new Error("Invalid extension release");
 const bytes = Buffer.from(release.artifact, "base64");
 if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Invalid extension archive");
 await kvSet(namespace, track, release);
};

const builtIn = (): ExtensionRelease => {
 const version = "0.24.0";
 const entries = [
  { name: "[Content_Types].xml", data: Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>') },
  { name: "extension.vsixmanifest", data: Buffer.from(`<?xml version="1.0"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="code-repository" Version="${version}" Publisher="fossantir"/><DisplayName>fossantir repositories</DisplayName><Description xml:space="preserve">Open a local fossantir repository workspace.</Description></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`) },
  { name: "extension/package.json", data: Buffer.from(JSON.stringify({ name: "code-repository", displayName: "fossantir repositories", publisher: "fossantir", version, engines: { vscode: "^1.85.0" }, main: "./extension.js", activationEvents: ["onCommand:fossantir.openRepository"], contributes: { commands: [{ command: "fossantir.openRepository", title: "fossantir: Open repository" }] } })) },
  { name: "extension/extension.js", data: Buffer.from('const vscode = require("vscode"); exports.activate = context => { context.subscriptions.push(vscode.commands.registerCommand("fossantir.openRepository", async () => { const origin = await vscode.window.showInputBox({ prompt: "fossantir origin", value: "http://localhost:5173" }); if (!origin) return; const repository = await vscode.window.showInputBox({ prompt: "Repository RID" }); if (!repository) return; const url = new URL("/workspace/code/", origin); url.searchParams.set("repositoryRid", repository); await vscode.env.openExternal(vscode.Uri.parse(url.toString())); })); };') },
 ];
 return { version, minimumVersion: "0.24.0", artifact: zip(entries).toString("base64") };
};

export const localExtensionRelease = async (track = "stable") => {
 const stored = await kvGet<ExtensionRelease>(namespace, track);
 if (stored) return stored;
 if (track !== "stable") return undefined;
 const release = builtIn();
 await publishLocalExtension(track, release);
 return release;
};
