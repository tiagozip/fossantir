import { demoData, onDemoPurge } from "../lib/demo-data";
import { kvGet, kvSet, kvWriter } from "../db";
import { requireWrite } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { setDependencies } from "../lib/dependency-graph";
import { byRid, me, principals, resources, scheduleFlush } from "../lib/store";
import { type HistoryNode, runAgentTurn } from "../lib/agent-session-run";
import type { ToolStep } from "../lib/agent-tools";
import { answerText } from "../lib/llm-completion";
import { conflict, failedPrecondition, invalidArgument } from "../lib/conjure";
import { type CatalogModel, catalog, loadProviders } from "../lib/llm-providers";
import { json, type Service } from "../router";
import { getGlobalBranch } from "./branches";
import { mediaItems, mediaItemText } from "./mio";

type Agent = {
  rid: string;
  parentFolder?: string;
  compassName?: string;
  profile: any;
  version: string;
  savedVersions: Array<{
    version: string;
    profile: any;
    description?: string;
    createdAt: string;
    publishedAt?: string;
  }>;
  resourceDeployments: any[];
  avatars: Record<string, string>;
  sessionTimeToLive?: Record<string, string>;
  functionDetails?: {
    functionRid: string;
    functionName: string;
    functionApiName: string;
    functionDescription: string;
    ontologyBindings: Array<{ rid: string }>;
    publishOnSave: "ENABLED" | "DISABLED";
    enabled: "ENABLED" | "DISABLED";
    registeredAt: string;
  };
  metrics: {
    sessionCount: number;
    positive: number;
    negative: number;
    byDeployment: Record<
      string,
      { sessionCount: number; positive: number; negative: number }
    >;
  };
  createdAt: string;
};

type SessionNode = {
  id: string;
  parent: string | null;
  children: string[];
  userInput: any;
  inputContextAndTools?: any;
  result: {
    sessionBoard: { type: "markdown"; markdown: { markdown: string } };
    iterationMessages: any[];
    toolCalls?: ToolStep[];
  };
};

type Execution = {
  executionId: string;
  parentNodeId: string | null;
  userInput: any;
  nodeId: string;
  text: string;
};

type Session = {
  sessionRid: string;
  ownerId?: string;
  agentRid?: string;
  version?: string;
  title?: string;
  deploymentId?: string;
  createdAt: string;
  lastUpdatedAt: string;
  messageCount: number;
  activeExecutionIds: string[];
  profile?: any;
  nodes: Record<string, SessionNode>;
  rootNodeIds: string[];
  rootNode?: string;
  currentLeafNodeId?: string;
  executions: Record<string, Execution>;
  files?: Record<string, { path: string; mediaType: string; data: string; size: number }>;
};

type SkillContent = {
  name: string;
  whenToUse: string;
  skillText: string;
};

type SkillVersion = {
  version: string;
  content: SkillContent;
  createdAt: string;
  createdBy?: string;
  branchRid?: string;
};

type SkillBranch = { version: string; baseVersion: string };

type Skill = {
  rid: string;
  parentFolder: string;
  compassName: string;
  version: string;
  content: SkillContent;
  savedVersions: SkillVersion[];
  branches?: Record<string, SkillBranch>;
  createdAt: string;
};

const SEEDED_SKILL_RID = "ri.aip-agents.main.skill.flights-ops-briefing";
const SEEDED_SKILL_FOLDER = "ri.compass.main.folder.proj-demo";
const SEEDED_SKILL_TIME = "2026-11-01T09:00:00.000Z";
const SEEDED_SKILL_CONTENT: SkillContent = {
  name: "flights-ops-briefing",
  whenToUse:
    "Use when summarizing flight schedules, airport operations, or tracked aviation assets.",
  skillText:
    "Summarize airport codes, route origins and destinations, and operational status concisely using tables when comparing multiple flights or airports.",
};

const agents = new Map<string, Agent>(
  Object.entries(
    (await kvGet<Record<string, Agent>>("aip-agents", "agents")) ?? {},
  ),
);
const sessions = new Map<string, Session>(
  Object.entries(
    (await kvGet<Record<string, Session>>("aip-agents", "sessions")) ?? {},
  ),
);
const skills = new Map<string, Skill>(
  Object.entries(
    (await kvGet<Record<string, Skill>>("aip-agents", "skills")) ?? {},
  ),
);

if (demoData() && !skills.has(SEEDED_SKILL_RID)) {
  skills.set(SEEDED_SKILL_RID, {
    rid: SEEDED_SKILL_RID,
    parentFolder: SEEDED_SKILL_FOLDER,
    compassName: SEEDED_SKILL_CONTENT.name,
    version: "0.1",
    content: SEEDED_SKILL_CONTENT,
    savedVersions: [
      {
        version: "0.1",
        content: SEEDED_SKILL_CONTENT,
        createdAt: SEEDED_SKILL_TIME,
      },
    ],
    createdAt: SEEDED_SKILL_TIME,
  });
}
if (demoData() && !byRid(SEEDED_SKILL_RID)) {
  resources.push({
    rid: SEEDED_SKILL_RID,
    name: SEEDED_SKILL_CONTENT.name,
    type: "aip-skill",
    parent: byRid(SEEDED_SKILL_FOLDER)
      ? SEEDED_SKILL_FOLDER
      : "ri.compass.main.folder.home",
    createdBy: me.id,
    createdAt: SEEDED_SKILL_TIME,
    updatedAt: SEEDED_SKILL_TIME,
    description: SEEDED_SKILL_CONTENT.whenToUse,
  });
  scheduleFlush();
}

const saveSkills = () =>
  kvSet("aip-agents", "skills", Object.fromEntries(skills));

const saveAgents = kvWriter("aip-agents", "agents", () => Object.fromEntries(agents));
const ownSession = (sessionRid: string | undefined) => {
  const session = sessionRid ? sessions.get(sessionRid) : undefined;
  if (!session) return undefined;
  const user = currentUser();
  if (session.ownerId === user.id) return session;
  if (session.ownerId === undefined && user.isAdmin) return session;
  return undefined;
};

const saveSessions = () => kvSet("aip-agents", "sessions", Object.fromEntries(sessions));
const saveMediaDocuments = () => kvSet("aip-agents", "mediaDocuments", Object.fromEntries(mediaDocuments));

let agentTimer: any;
const scheduleAgentsFlush = () => { if (!agentTimer) agentTimer = setTimeout(() => { agentTimer = null; saveAgents(); }, 50); };

let mediaTimer: any;
const scheduleMediaFlush = () => { if (!mediaTimer) mediaTimer = setTimeout(() => { mediaTimer = null; saveMediaDocuments(); }, 50); };



type MediaDocument = {
  mediaSetRid: string;
  mediaItemRid: string;
  extractionMode: "ocr" | "unstructured";
  text: string;
  indexed: boolean;
  updatedAt: string;
};
const mediaDocuments = new Map<string, MediaDocument>(
  Object.entries(
    (await kvGet<Record<string, MediaDocument>>("aip-agents", "mediaDocuments")) ?? {},
  ),
);

const storedMediaItem = (mediaSetRid: string, mediaItemRid: string) => {
  const item = mediaItems.get(mediaSetRid)?.get(mediaItemRid);
  return mediaSetRid === "temporary" && item?.createdBy !== currentUser().id ? undefined : item;
};

const extractionModeFor = (mimeType: string) =>
  /image|pdf/.test(mimeType.toLowerCase()) ? ("ocr" as const) : ("unstructured" as const);

const rid = (kind: string, service = "aip-agents") =>
  `ri.${service}.main.${kind}.${crypto.randomUUID()}`;

const notFound = (name: string, parameters: Record<string, unknown> = {}) =>
  json(
    {
      errorCode: "NOT_FOUND",
      errorName: name,
      errorInstanceId: crypto.randomUUID(),
      parameters,
    },
    { status: 404 },
  );

const defaultAvatarDataUri =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='12' fill='%232b6cb0'/%3E%3Ccircle cx='32' cy='26' r='10' fill='%23ffffff'/%3E%3Cpath d='M16 52c3-9 11-14 16-14s13 5 16 14' fill='%23ffffff'/%3E%3C/svg%3E";

const deploymentKey = (item: any): string => {
  if (typeof item === "string") return item;
  if (typeof item?.compassResource === "string")
    return `compassResource:${item.compassResource}`;
  if (typeof item?.artifactGid === "string")
    return `artifactGid:${item.artifactGid}`;
  return JSON.stringify(item);
};

const defaultFunctionDetails = (agent: Agent) => {
  const fnName =
    agent.functionDetails?.functionName ??
    agent.compassName ??
    "AgentCompletion";
  const rawApi =
    agent.functionDetails?.functionApiName ??
    fnName
      .replace(/[^a-zA-Z0-9]+(.)/g, (_, c: string) => c.toUpperCase())
      .replace(/[^a-zA-Z0-9]/g, "")
      .replace(/^[A-Z]/, (c) => c.toLowerCase());
  const functionApiName = rawApi || "agentCompletion";
  const fnRid =
    agent.functionDetails?.functionRid ??
    `ri.function-registry.main.function.${agent.rid.split(".").pop()}`;
  const registeredAt = agent.functionDetails?.registeredAt ?? agent.createdAt;
  const enabled = agent.functionDetails?.enabled ?? "ENABLED";
  const publishOnSave = agent.functionDetails?.publishOnSave ?? "DISABLED";
  const ontologyBindings = agent.functionDetails?.ontologyBindings ?? [];
  const functionDescription = agent.functionDetails?.functionDescription ?? "";
  const fnEntry =
    enabled === "ENABLED"
      ? {
          rid: fnRid,
          displayName: fnName,
          apiName: functionApiName,
          description: functionDescription,
          latestVersion: {
            version: versionObject(agent.version),
            registeredAt,
          },
        }
      : null;
  return {
    functions: fnEntry ? [fnEntry] : [],
    generalConfig: {
      enabled,
      publishOnSave,
      ontologyBindings,
    },
    getAgentCompletionFunction: {
      functionConfig: {
        functionName: fnName,
        functionApiName,
        functionDescription,
      },
      function: fnEntry,
    },
  };
};

const versionObject = (version: string) => {
  const [major, minor] = version.split(".").map(Number);
  return { major: major ?? 0, minor: minor ?? 0 };
};

const versionString = (input: unknown, fallback: string) => {
  if (typeof input === "string") return input.replace(/^v/, "");
  if (input && typeof input === "object") {
    const { major, minor } = input as Record<string, unknown>;
    if (typeof major === "number" && typeof minor === "number")
      return `${major}.${minor}`;
  }
  return fallback;
};

const view = (agent: Agent, version = agent.version) => {
  const found = agent.savedVersions.find((x) => x.version === version);
  return {
    rid: agent.rid,
    agentRid: agent.rid,
    version: versionObject(version),
    profile: found?.profile ?? agent.profile,
    parentFolder: agent.parentFolder,
    compassName: agent.compassName,
    createdAt: agent.createdAt,
  };
};

const touchResource = (rid: string, description?: unknown) => {
  const resource = byRid(rid);
  if (!resource) return;
  resource.updatedAt = new Date().toISOString();
  if (typeof description === "string" && description)
    resource.description = description;
  scheduleFlush();
};

const nextVersion = (agent: Agent) => {
  const [major, minor] = agent.version.split(".").map(Number);
  return `${major}.${(minor ?? 0) + 1}`;
};

const sessionTreeView = (s: Session) => ({
  nodes: s.nodes,
  rootNodeIds: s.rootNodeIds,
  rootNode: s.rootNode,
  currentLeafNodeId: s.currentLeafNodeId,
});

const sessionView = (s: Session) => ({
  sessionRid: s.sessionRid,
  agentRid: s.agentRid,
  version: s.version ? versionObject(s.version) : undefined,
  agentRidWithVersion:
    s.agentRid && s.version
      ? { agentRid: s.agentRid, version: versionObject(s.version) }
      : undefined,
  title: s.title,
  deploymentId: s.deploymentId,
  createdAt: s.createdAt,
  lastUpdatedAt: s.lastUpdatedAt,
  messageCount: s.messageCount,
  activeExecutionIds: s.activeExecutionIds,
  profile: s.profile,
  id: { rid: s.sessionRid },
  rid: s.sessionRid,
  sessionTree: sessionTreeView(s),
});

const pickModel = (session: Session, input: any): CatalogModel | undefined => {
  const models = catalog();
  if (!models.length) return undefined;
  const profile =
    (session.agentRid ? agents.get(session.agentRid)?.profile : undefined) ??
    session.profile ??
    {};
  const target =
    input?.languageModelOverride ??
    input?.modelRid ??
    input?.languageModelRid ??
    profile?.languageModel?.rid ??
    profile?.languageModel?.apiName ??
    profile?.languageModelRid ??
    profile?.modelRid;
  if (typeof target === "string" && target.length > 0) {
    const match = models.find(
      (m) => m.rid === target || m.apiName === target || m.modelId === target,
    );
    if (match) return match;
  }
  return models[0];
};

const extractPrompt = (userInput: any, fallback?: any): string => {
  if (typeof userInput === "string") return userInput;
  if (userInput && typeof userInput === "object") {
    if (typeof userInput.text === "string") return userInput.text;
    if (typeof userInput.contextualPlainText?.text === "string")
      return userInput.contextualPlainText.text;
    if (
      typeof userInput.contextualPlainTextWithAttachments?.message?.text ===
      "string"
    )
      return userInput.contextualPlainTextWithAttachments.message.text;
    if (Array.isArray(userInput.genericUserInput?.text)) {
      return userInput.genericUserInput.text
        .map((part: any) =>
          typeof part === "string"
            ? part
            : typeof part?.text === "string"
              ? part.text
              : typeof part?.text?.text === "string"
                ? part.text.text
                : "",
        )
        .join("");
    }
    if (typeof userInput.message?.text === "string")
      return userInput.message.text;
    if (typeof userInput.prompt === "string") return userInput.prompt;
  }
  if (typeof fallback === "string") return fallback;
  return "";
};

const recordNode = (
  session: Session,
  input: any,
  markdown: string,
  nowIso: string,
) => {
  const rawParent = input?.parentNodeId ?? input?.nodeId ?? null;
  const parent =
    typeof rawParent === "string" &&
    rawParent.length > 0 &&
    rawParent !== "ROOT" &&
    session.nodes[rawParent]
      ? rawParent
      : null;
  const id =
    typeof input?.messageId === "string" &&
    input.messageId.length > 0 &&
    !session.nodes[input.messageId]
      ? input.messageId
      : crypto.randomUUID();
  const userInput = input?.userInput ?? {
    type: "contextualPlainText",
    contextualPlainText: {
      text: extractPrompt(input?.userInput, input?.prompt),
    },
  };
  const node: SessionNode = {
    id,
    parent,
    children: [],
    userInput,
    inputContextAndTools: input.inputContextAndTools,
    result: {
      sessionBoard: { type: "markdown", markdown: { markdown } },
      iterationMessages: [],
    },
  };
  session.nodes[id] = node;
  if (parent && session.nodes[parent]) {
    session.nodes[parent].children.push(id);
  } else {
    session.rootNodeIds.push(id);
    if (!session.rootNode) session.rootNode = id;
  }
  session.currentLeafNodeId = id;
  session.messageCount += 1;
  session.lastUpdatedAt = nowIso;
  if (!session.title) {
    const promptText = extractPrompt(userInput, input?.prompt).trim();
    if (promptText) session.title = promptText.slice(0, 80);
  }
  return node;
};

const sanitizeToolName = (name: string) =>
  name
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/^([0-9-])/, "_$1")
    .replace(/_+/g, "_")
    .slice(0, 64);

const validateAgentProfile = (input: any) => {
  const profile = input?.agentProfile ?? input?.profile ?? input ?? {};
  const errors: any[] = [];
  const tools: any[] = Array.isArray(profile?.tools) ? profile.tools : [];
  const seenNames = new Map<string, string[]>();
  const seenSanitized = new Map<string, string[]>();

  for (const tool of tools) {
    const toolId = String(tool?.id ?? tool?.toolId ?? tool?.name ?? "tool");
    const rawName =
      typeof tool?.name === "string"
        ? tool.name.trim()
        : typeof tool?.toolName === "string"
          ? tool.toolName.trim()
          : "";
    if (rawName) {
      seenNames.set(rawName, [...(seenNames.get(rawName) ?? []), toolId]);
      const sanitized = sanitizeToolName(rawName);
      if (!sanitized || sanitized === "_") {
        errors.push({
          type: "invalidToolNameForNativeToolCalling",
          invalidToolNameForNativeToolCalling: { toolId, toolName: rawName },
        });
      } else {
        seenSanitized.set(sanitized, [
          ...(seenSanitized.get(sanitized) ?? []),
          toolId,
        ]);
      }
    }
    const typed = tool?.typed ?? tool;
    if (typed?.type === "command") {
      const commandId = typed?.command?.commandId;
      if (!commandId) {
        errors.push({
          type: "commandNotFound",
          commandNotFound: { commandId: commandId ?? toolId, toolId },
        });
      } else if (typed?.command?.unsupportedPayloadType) {
        errors.push({
          type: "unsupportedCommandPayloadType",
          unsupportedCommandPayloadType: { toolId, commandId },
        });
      }
    }
    if (typed?.type === "action" && !typed?.action?.actionTypeRid) {
      errors.push({
        type: "actionTypeNotFound",
        actionTypeNotFound: { toolId, actionTypeRid: "" },
      });
    }
    if (typed?.type === "codeExecution") {
      const langs = typed?.codeExecution?.languages ?? [];
      if (Array.isArray(langs) && langs.length === 0) {
        errors.push({
          type: "codeExecutionToolEmptyLanguageSet",
          codeExecutionToolEmptyLanguageSet: { toolId },
        });
      } else if (Array.isArray(langs) && langs.length > 1) {
        errors.push({
          type: "codeExecutionToolMultipleLanguages",
          codeExecutionToolMultipleLanguages: { toolId, languages: langs },
        });
      }
    }
    const limit =
      typed?.objectContext?.objectTypePrintLimit ??
      typed?.objectTypePrintLimit ??
      profile?.objectTypePrintLimit;
    if (typeof limit === "number") {
      if (limit < 0) {
        errors.push({
          type: "negativeObjectTypePrintLimit",
          negativeObjectTypePrintLimit: { limit },
        });
      } else if (limit > 10000) {
        errors.push({
          type: "objectTypePrintLimitTooLarge",
          objectTypePrintLimitTooLarge: { limit, maxLimit: 10000 },
        });
      }
    }
  }

  for (const [toolName, toolIds] of seenNames) {
    if (toolIds.length > 1) {
      errors.push({
        type: "duplicateToolNames",
        duplicateToolNames: { toolName, toolIds },
      });
    }
  }
  for (const [sanitizedName, toolIds] of seenSanitized) {
    if (toolIds.length > 1 && !seenNames.has(sanitizedName)) {
      errors.push({
        type: "duplicateToolNamesAfterSanitization",
        duplicateToolNamesAfterSanitization: { sanitizedName, toolIds },
      });
    }
  }

  const locator = profile?.languageModelLocator;
  if (locator?.type === "functionLocator" && profile?.nativeToolCalling) {
    errors.push({
      type: "unsupportedFunctionBackedLanguageModelForNativeToolCalling",
      unsupportedFunctionBackedLanguageModelForNativeToolCalling: {},
    });
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      result: { type: "failure", failure: { errors } },
    };
  }
  return {
    valid: true,
    errors: [],
    result: { type: "success", success: {} },
  };
};

const extractResourceDependencies = (input: any) => {
  const locator = input?.agentLocator ?? input ?? {};
  const agentRid =
    locator?.agent?.agentRid ??
    locator?.agentRid ??
    (typeof locator?.agent === "string" ? locator.agent : undefined) ??
    input?.agentRid;
  const storedAgent =
    typeof agentRid === "string" ? agents.get(agentRid) : undefined;
  const storedVersion = storedAgent?.savedVersions.find(
    (entry) => entry.version === versionString(locator?.agent?.version ?? locator?.version, storedAgent.version),
  );
  const profile =
    locator?.inlineAgent ??
    locator?.agent?.profile ??
    input?.agentProfile ??
    input?.profile ??
    storedVersion?.profile ??
    storedAgent?.profile ??
    {};

  const dependencies: any[] = [];
  const seen = new Set<string>();
  const addDep = (key: string, dep: any) => {
    if (seen.has(key)) return;
    seen.add(key);
    dependencies.push(dep);
  };

  if (Array.isArray(profile?.dependencies)) {
    for (const dep of profile.dependencies) {
      const key = JSON.stringify(dep);
      addDep(key, dep);
    }
  }

  const pushObjectType = (item: any) => {
    const objectTypeRid =
      typeof item === "string"
        ? item
        : (item?.objectTypeRid ?? item?.rid ?? item?.objectTypeId ?? item?.id);
    if (!objectTypeRid) return;
    const isBackedByRestrictedView = Boolean(
      (typeof item === "object" && item?.isBackedByRestrictedView) ||
        String(objectTypeRid).includes("restricted"),
    );
    addDep(`objectType:${objectTypeRid}`, {
      resourceRid: objectTypeRid,
      dependencyType: {
        type: "objectType",
        objectType: {
          objectTypeRid,
          isBackedByRestrictedView,
        },
      },
    });
  };

  for (const ot of profile?.objectTypes ?? []) pushObjectType(ot);

  for (const doc of profile?.documents ?? []) {
    const typed = doc?.typed ?? doc;
    for (const ot of typed?.ontology?.objectTypes ?? typed?.objectTypes ?? []) {
      pushObjectType(ot);
    }
    if (typed?.objectTypeRid || typed?.type === "objectType") {
      pushObjectType(typed);
    }
    const mediaSetRid =
      typed?.mediaV1?.mediaSetRid ??
      typed?.mediaSet?.mediaSetRid ??
      typed?.mediaSetRid;
    if (mediaSetRid) {
      addDep(`mediaSet:${mediaSetRid}`, {
        resourceRid: mediaSetRid,
        dependencyType: {
          type: "mediaSet",
          mediaSet: { mediaSetRid },
        },
      });
    }
    const functionRid = typed?.function?.functionRid ?? typed?.functionRid;
    if (functionRid) {
      addDep(`function:${functionRid}`, {
        resourceRid: functionRid,
        dependencyType: {
          type: "function",
          function: { functionRid },
        },
      });
    }
  }

  for (const tool of profile?.tools ?? []) {
    const typed = tool?.typed ?? tool;
    for (const ot of typed?.objectContext?.objectTypes ??
      typed?.ontology?.objectTypes ??
      typed?.objectTypes ??
      []) {
      pushObjectType(ot);
    }
    if (typed?.objectTypeRid) pushObjectType(typed);
    const actionTypeRid = typed?.action?.actionTypeRid ?? typed?.actionTypeRid;
    if (actionTypeRid) {
      addDep(`actionType:${actionTypeRid}`, {
        resourceRid: actionTypeRid,
        dependencyType: {
          type: "actionType",
          actionType: { actionTypeRid },
        },
      });
    }
    const functionRid = typed?.function?.functionRid ?? typed?.functionRid;
    if (functionRid) {
      addDep(`function:${functionRid}`, {
        resourceRid: functionRid,
        dependencyType: {
          type: "function",
          function: { functionRid },
        },
      });
    }
    const commandId = typed?.command?.commandId ?? typed?.commandId;
    if (commandId) {
      addDep(`command:${commandId}`, {
        resourceRid: commandId,
        dependencyType: {
          type: "command",
          command: { commandId },
        },
      });
    }
  }

  return dependencies;
};
const noModelConfigured = () =>
  failedPrecondition("Default:FailedPrecondition");

const chainOf = (session: Session, input: any): HistoryNode[] => {
  const raw = input?.parentNodeId ?? input?.nodeId ?? null;
  const chain: HistoryNode[] = [];
  let id: string | null =
    typeof raw === "string" && session.nodes[raw] ? raw : null;
  while (id) {
    const node: SessionNode = session.nodes[id];
    chain.unshift({
      id,
      parent: node.parent,
      prompt: extractPrompt(node.userInput),
      answer: node.result.sessionBoard.markdown.markdown,
    });
    id = node.parent;
  }
  return chain;
};

const profileOf = (session: Session) =>
  (session.agentRid ? agents.get(session.agentRid)?.profile : undefined) ??
  session.profile;

const runTurn = (
  session: Session,
  model: CatalogModel,
  input: any,
  onText?: (delta: string) => void,
) =>
  runAgentTurn({
    model,
    profile: profileOf(session),
    chain: chainOf(session, input),
    prompt: extractPrompt(input?.userInput, input?.prompt) || "Hello",
    onText,
  });

export const runAgentOnce = async (agentRid: string, prompt: string) => {
  const agent = agents.get(agentRid);
  if (!agent) throw new Error(`agent ${agentRid} was not found`);
  const model = pickModel(
    { agentRid, profile: agent.profile } as Session,
    {},
  );
  if (!model) throw new Error("no language model is configured");
  const result = await runAgentTurn({
    model,
    profile: agent.profile,
    chain: [],
    prompt,
  });
  return { text: result.text, steps: result.steps };
};

const streamSessionTurn = (
  session: Session,
  model: CatalogModel,
  input: any,
  nowIso: string,
) => {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(controller) {
        let text = "";
        let steps: ToolStep[] = [];
        try {
          const result = await runTurn(session, model, input, (delta) => {
            text += delta;
            controller.enqueue(encoder.encode(delta));
          });
          steps = result.steps;
        } finally {
          const node = recordNode(session, input, text, nowIso);
          if (steps.length) node.result.toolCalls = steps;
          await saveSessions();
          controller.close();
        }
      },
    }),
    { headers: { "content-type": "application/octet-stream" } },
  );
};

const answerTurn = async (
  session: Session,
  model: CatalogModel,
  input: any,
  nowIso: string,
) => {
  const result = await runTurn(session, model, input);
  const node = recordNode(session, input, result.text, nowIso);
  if (result.steps.length) node.result.toolCalls = result.steps;
  return node;
};

const _handleAgents = async (
  path: string,
  method: string,
  body: () => Promise<any>,
) => {
  const parts = path.split("/").filter(Boolean);

  if (path === "/agents/create" || path === "/agents/create/v2") {
    const input = (await body()) ?? {};
    const now = new Date().toISOString();
    const profile = structuredClone(input.profile ?? {});
    const agentRid = rid("agent");
    const agent: Agent = {
      rid: agentRid,
      parentFolder: input.parentFolder,
      compassName: input.compassName,
      profile,
      version: "0.1",
      savedVersions: [{ version: "0.1", profile, createdAt: now }],
      resourceDeployments: [],
      avatars: {},
      functionDetails: {
        functionRid: `ri.function-registry.main.function.${agentRid.split(".").pop()}`,
        functionName: input.compassName ?? "AgentCompletion",
        functionApiName: "agentCompletion",
        functionDescription: "",
        ontologyBindings: [],
        publishOnSave: "DISABLED",
        enabled: "ENABLED",
        registeredAt: now,
      },
      metrics: {
        sessionCount: 0,
        positive: 0,
        negative: 0,
        byDeployment: {},
      },
      createdAt: now,
    };
    agents.set(agent.rid, agent);
    resources.push({
      rid: agent.rid,
      name: input.compassName ?? "AIP Chatbot",
      type: "aip-agent",
      parent:
        typeof input.parentFolder === "string" && byRid(input.parentFolder)
          ? input.parentFolder
          : "ri.compass.main.folder.home",
      createdBy: me.id,
      createdAt: now,
      updatedAt: now,
      description: input.compassDescription ?? "",
    });
    scheduleFlush();
    return json({
      agent: view(agent),
      agentRid: agent.rid,
      rid: agent.rid,
      version: versionObject(agent.version),
    });
  }

  if (path === "/agents/validate-agent-profile") {
    const input = (await body()) ?? {};
    return json(validateAgentProfile(input));
  }
  if (path === "/agents/resource-dependencies") {
    const input = (await body()) ?? {};
    return json({ dependencies: extractResourceDependencies(input) });
  }
  if (path === "/agents/resource-deployment-agents") {
    const input = (await body()) ?? {};
    const target = input.resourceDeploymentId ?? input.deploymentId;
    const targetKey = target !== undefined ? deploymentKey(target) : undefined;
    const matched = [...agents.values()].filter(
      (a) =>
        !targetKey ||
        a.resourceDeployments.some((d) => deploymentKey(d) === targetKey),
    );
    return json({
      agents: matched.map((a) => view(a)),
      agentRids: matched.map((a) => a.rid),
    });
  }

  if (parts[1] === undefined) return undefined;
  const agent = agents.get(parts[1]);
  const action = parts.slice(2).join("/");
  if (!agent)
    return notFound("Default:NotFound", { agentRid: parts[1] });
  if (AGENT_WRITES.has(action) || action === "metrics/provide-feedback" || action === "metrics/record-session-creation" || (method !== "GET" && action === "avatar") || method === "DELETE")
    await requireWrite(agent.rid);

  if (action === "latest-saved-version")
    return json({ ...view(agent), agent: view(agent) });
  if (action === "latest-published-version") {
    const published = [...agent.savedVersions]
      .reverse()
      .find((x) => x.publishedAt);
    if (!published) return json({});
    return json({
      ...view(agent, published.version),
      agent: view(agent, published.version),
    });
  }
  if (action === "version" || action === "version-metadata") {
    const input = (await body()) ?? {};
    const version = versionString(
      input.version ?? input.agentVersion,
      agent.version,
    );
    const found = agent.savedVersions.find((x) => x.version === version);
    if (!found)
      return notFound("Default:NotFound", {
        agentRid: agent.rid,
        version,
      });
    if (action === "version")
      return json({ ...view(agent, version), agent: view(agent, version) });
    return json({
      version: versionObject(version),
      description: found.description,
      createdAt: found.createdAt,
      publishedAt: found.publishedAt,
    });
  }
  if (action === "version-history" || action === "published-version-history") {
    const input = (await body()) ?? {};
    const offset = Math.max(0, Number(input.pageToken) || 0);
    const size = Math.min(100, Math.max(1, Number(input.pageSize) || 20));
    const list = agent.savedVersions
      .filter((x) => action === "version-history" || x.publishedAt)
      .map((x) => ({
        version: versionObject(x.version),
        description: x.description,
        createdAt: x.createdAt,
        publishedAt: x.publishedAt,
      }))
      .reverse();
    return json({
      versions: list.slice(offset, offset + size),
      nextPageToken: offset + size < list.length ? String(offset + size) : null,
    });
  }
  if (action === "save" || action === "save/v2") {
    const input = (await body()) ?? {};
    if (input.expectedLatestSavedVersion != null &&
      versionString(input.expectedLatestSavedVersion, "") !== agent.version)
      return conflict("Default:Conflict", { agentRid: agent.rid, latestVersion: agent.version });
    const profile = structuredClone(input.updatedProfile ?? input.profile ?? agent.profile);
    const version = nextVersion(agent);
    agent.profile = profile;
    agent.version = version;
    touchResource(agent.rid, profile?.metadata?.description);
    agent.savedVersions.push({
      version,
      profile,
      description: input.versionDescription,
      createdAt: new Date().toISOString(),
    });
    return json({
      type: "success",
      success: { version: versionObject(version), agent: view(agent) },
      version: versionObject(version),
    });
  }
  if (action === "publish") {
    const input = (await body()) ?? {};
    if (input.expectedLatestSavedVersion != null &&
      versionString(input.expectedLatestSavedVersion, "") !== agent.version)
      return conflict("Default:Conflict", { agentRid: agent.rid, latestVersion: agent.version });
    const nowIso = new Date().toISOString();
    const latest = agent.savedVersions[agent.savedVersions.length - 1];
    latest.publishedAt = nowIso;
    if (input.versionDescription !== undefined) latest.description = input.versionDescription;
    const config = input.agentFunctionsPublishingConfigUpdate ?? input;
    const functionConfig = config.getAgentCompletionFunctionConfig ?? config.functionConfig;
    if (functionConfig || config.generalConfig) {
      const prev = agent.functionDetails;
      agent.functionDetails = {
        functionRid:
          prev?.functionRid ??
          `ri.function-registry.main.function.${agent.rid.split(".").pop()}`,
        functionName:
          functionConfig?.functionName ??
          prev?.functionName ??
          agent.compassName ??
          "AgentCompletion",
        functionApiName:
          functionConfig?.functionApiName ??
          prev?.functionApiName ??
          "agentCompletion",
        functionDescription:
          functionConfig?.functionDescription ??
          prev?.functionDescription ??
          "",
        ontologyBindings:
          config.generalConfig?.ontologyBindings ?? prev?.ontologyBindings ?? [],
        publishOnSave:
          config.generalConfig?.publishOnSave ??
          prev?.publishOnSave ??
          "DISABLED",
        enabled: config.generalConfig?.enabled ?? prev?.enabled ?? "ENABLED",
        registeredAt: nowIso,
      };
    }
    return json({
      type: "success",
      success: { version: versionObject(latest.version) },
      version: versionObject(latest.version),
      publishedVersion: versionObject(latest.version),
      agentFunctionsDetails: defaultFunctionDetails(agent),
    });
  }
  if (action === "version-description") {
    const input = (await body()) ?? {};
    const found = agent.savedVersions.find(
      (x) => x.version === versionString(input.version, ""),
    );
    if (!found) return notFound("Default:NotFound", { agentRid: agent.rid, version: input.version });
    found.description = input.description ?? input.versionDescription;
    return json({});
  }
  if (action === "resource-deployments") {
    const input = (await body()) ?? {};
    if (
      Array.isArray(input.deploymentsToAdd) ||
      Array.isArray(input.deploymentsToRemove)
    ) {
      const removeKeys = new Set(
        (input.deploymentsToRemove ?? []).map(deploymentKey),
      );
      const next = agent.resourceDeployments.filter(
        (d) => !removeKeys.has(deploymentKey(d)),
      );
      const existingKeys = new Set(next.map(deploymentKey));
      for (const add of input.deploymentsToAdd ?? []) {
        const k = deploymentKey(add);
        if (!existingKeys.has(k)) {
          existingKeys.add(k);
          next.push(add);
        }
      }
      agent.resourceDeployments = next;
    } else {
      agent.resourceDeployments =
        input.resourceDeploymentIds ??
        input.resourceDeployments ??
        input.deployments ??
        [];
    }
    return json({
      resourceDeploymentIds: agent.resourceDeployments,
      resourceDeployments: agent.resourceDeployments,
    });
  }
  if (action === "agent-resource-deployments")
    return json({
      resourceDeploymentIds: agent.resourceDeployments,
      resourceDeployments: agent.resourceDeployments,
    });
  if (action === "agentFunctionsDetails")
    return json(defaultFunctionDetails(agent));
  if (action === "agentFunctions" && method === "DELETE") {
    if (agent.functionDetails) {
      agent.functionDetails.enabled = "DISABLED";
    }
    return json({ deleted: true });
  }
  if (action === "reregister-agent-fds") {
    const input = (await body()) ?? {};
    const version = versionString(input.version, agent.version);
    if (!agent.savedVersions.some((entry) => entry.version === version))
      return notFound("Default:NotFound", { agentRid: agent.rid, version });
    const dependencies = extractResourceDependencies({
      agentLocator: { type: "agent", agent: { agentRid: agent.rid, version } },
    });
    const registered = [...new Set<string>(dependencies.flatMap((dep) =>
      typeof dep?.resourceRid === "string" && dep.resourceRid ? [dep.resourceRid] : [],
    ))];
    await setDependencies(agent.rid, registered.map((rid) => ({ rid })));
    if (agent.functionDetails) {
      agent.functionDetails.enabled = "ENABLED";
      agent.functionDetails.registeredAt = new Date().toISOString();
    }
    return json({ ...defaultFunctionDetails(agent), dependencies, registered });
  }
  if (action === "metrics/aggregated-metrics")
    return json({
      metrics: {
        sessionCount: agent.metrics.sessionCount,
        positiveFeedbackCount: agent.metrics.positive,
        negativeFeedbackCount: agent.metrics.negative,
      },
      sessionCount: agent.metrics.sessionCount,
      feedback: {
        positive: agent.metrics.positive,
        negative: agent.metrics.negative,
      },
    });
  if (action === "metrics/metrics-by-deployment")
    return json({
      metrics: agent.metrics.byDeployment,
      metricsByDeployment: agent.metrics.byDeployment,
    });
  if (action === "metrics/provide-feedback") {
    const input = (await body()) ?? {};
    const depId = String(input.deploymentId ?? "default");
    const bucket = agent.metrics.byDeployment[depId] ?? {
      sessionCount: 0,
      positive: 0,
      negative: 0,
    };
    const fb = String(
      input.feedbackType ?? input.feedback ?? "POSITIVE",
    ).toUpperCase();
    if (fb.includes("NEG") || fb.includes("DOWN") || fb.includes("BAD")) {
      agent.metrics.negative += 1;
      bucket.negative += 1;
    } else {
      agent.metrics.positive += 1;
      bucket.positive += 1;
    }
    agent.metrics.byDeployment = { ...agent.metrics.byDeployment, [depId]: bucket };
    return json({
      recorded: true,
      feedbackType: input.feedbackType ?? "POSITIVE",
      deploymentId: depId,
      feedback: {
        positive: agent.metrics.positive,
        negative: agent.metrics.negative,
      },
    });
  }
  if (action === "metrics/record-session-creation") {
    const input = (await body()) ?? {};
    const depId = String(input.deploymentId ?? "default");
    const bucket = agent.metrics.byDeployment[depId] ?? {
      sessionCount: 0,
      positive: 0,
      negative: 0,
    };
    agent.metrics.sessionCount += 1;
    bucket.sessionCount += 1;
    agent.metrics.byDeployment = { ...agent.metrics.byDeployment, [depId]: bucket };
    return json({
      recorded: true,
      sessionCount: agent.metrics.sessionCount,
    });
  }
  if (action === "avatar" && (method === "POST" || method === "PUT")) {
    const input = (await body()) ?? {};
    const avatarRid = input.avatarRid ?? rid("avatar");
    const avatar =
      typeof input.avatar === "string" && input.avatar.length > 0
        ? input.avatar
        : defaultAvatarDataUri;
    agent.avatars[avatarRid] = avatar;
    if (agent.profile?.metadata && typeof agent.profile.metadata === "object") {
      agent.profile.metadata.avatarRid = avatarRid;
    }
    return json({ avatarRid, avatar });
  }
  if (action.startsWith("avatar")) {
    const requestedRid = parts[3] ?? agent.profile?.metadata?.avatarRid;
    const avatar =
      (requestedRid ? agent.avatars[requestedRid] : undefined) ??
      Object.values(agent.avatars).at(-1) ??
      agent.profile?.metadata?.avatarDataUri ??
      defaultAvatarDataUri;
    return json({
      avatarRid: requestedRid ?? rid("avatar"),
      avatar,
    });
  }
  return undefined;
};

const historyPage = (list: Session[], input: any) => {
  const limit = Number(input?.pageSize ?? input?.limit);
  const sorted = [...list].sort((x, y) =>
    y.lastUpdatedAt.localeCompare(x.lastUpdatedAt),
  );
  return Number.isFinite(limit) && limit > 0 ? sorted.slice(0, limit) : sorted;
};

const _handleSessions = async (
  path: string,
  method: string,
  body: () => Promise<any>,
  req: Request,
  url: URL,
) => {
  const parts = path.split("/").filter(Boolean);
  const now = () => new Date().toISOString();

  if (path === "/sessions/create" || path === "/sessions/create/v2") {
    const input = (await body()) ?? {};
    const session: Session = {
      sessionRid: rid("session"),
      ownerId: currentUser().id,
      agentRid: input.agentRid,
      deploymentId: input.deploymentId,
      profile: input.profile,
      createdAt: now(),
      lastUpdatedAt: now(),
      messageCount: 0,
      activeExecutionIds: [],
      nodes: {},
      rootNodeIds: [],
      executions: {},
    };
    sessions.set(session.sessionRid, session);
    return json({ sessionRid: session.sessionRid, ...sessionView(session) });
  }

  if (path === "/sessions/history") {
    const input = (await body()) ?? {};
    const list = [...sessions.values()].filter(
      (x) =>
        ownSession(x.sessionRid) &&
        (!input.deploymentId || x.deploymentId === input.deploymentId),
    );
    return json({
      sessions: historyPage(list, input).map(sessionView),
      nextPageToken: null,
    });
  }

  if (parts[2] === "create" || parts[2] === "create-sandbox") {
    const input = (await body()) ?? {};
    const agent = agents.get(parts[1]);
    if (!agent)
      return notFound("Default:NotFound", { agentRid: parts[1] });
    const session: Session = {
      sessionRid: rid("session"),
      ownerId: currentUser().id,
      agentRid: agent.rid,
      version: versionString(input.version, agent.version),
      deploymentId: input.deploymentId,
      createdAt: now(),
      lastUpdatedAt: now(),
      messageCount: 0,
      activeExecutionIds: [],
      nodes: {},
      rootNodeIds: [],
      executions: {},
    };
    sessions.set(session.sessionRid, session);
    return json({ sessionRid: session.sessionRid, ...sessionView(session) });
  }

  if (parts[2] === "history") {
    const input = (await body()) ?? {};
    const list = [...sessions.values()].filter(
      (x) =>
        ownSession(x.sessionRid) &&
        x.agentRid === parts[1] &&
        (!input.deploymentId || x.deploymentId === input.deploymentId),
    );
    return json({
      sessions: historyPage(list, input).map(sessionView),
      nextPageToken: null,
    });
  }

  if (parts[1] === "v2" && parts[3] === "get-session") {
    const session = ownSession(parts[2]);
    if (!session)
      return notFound("Default:NotFound", { sessionRid: parts[2] });
    return json({
      session: sessionView(session),
      sessionMetadata: sessionView(session),
      sessionTree: sessionTreeView(session),
    });
  }

  const scoped = parts.length > 3 && parts[2]?.startsWith("ri.aip-agents.");
  const sessionRid = scoped ? parts[2] : parts[1];
  if (!sessionRid) return undefined;
  const session = ownSession(sessionRid);
  const tail = parts.slice(scoped ? 3 : 2).join("/");
  if (!session || (parts[1] !== sessionRid && parts[1] !== session.agentRid))
    return notFound("Default:NotFound", { sessionRid });

  if (method === "DELETE" && ["", "delete", "hard-delete"].includes(tail)) {
    sessions.delete(sessionRid);
    return json({});
  }

  if (tail === "metadata")
    return json({ sessionMetadata: sessionView(session) });
  if (tail === "title") {
    const input = (await body()) ?? {};
    const title = typeof input === "string" ? input : input.title;
    if (typeof title !== "string") return invalidArgument();
    session.title = title;
    session.lastUpdatedAt = now();
    return json({});
  }
  if (tail === "agent" || tail === "inline-agent") {
    const agent = session.agentRid ? agents.get(session.agentRid) : undefined;
    const linked = agent ? view(agent, session.version) : undefined;
    const profile = linked?.profile ?? session.profile ?? {};
    if (tail === "inline-agent")
      return json({ ...linked, profile, agent: linked ?? profile });
    return json({
      ...linked,
      profile,
      agent: linked
        ? {
            ...linked,
            type: "agentRidWithVersion",
            agentRidWithVersion: { agentRid: linked.agentRid, version: linked.version },
          }
        : { type: "inlineAgent", inlineAgent: profile },
    });
  }
  if (
    tail === "continue/stream" ||
    tail === "continue" ||
    tail === "v2/continue" ||
    tail === "continueAsync"
  ) {
    const input = (await body()) ?? {};
    const model = pickModel(session, input);
    if (!model) return noModelConfigured();
    if (tail === "continue/stream")
      return streamSessionTurn(session, model, input, now());
    const node = await answerTurn(session, model, input, now());
      const text = node.result.sessionBoard.markdown.markdown;
    if (tail === "continueAsync") {
      const executionId = rid("execution");
      session.executions[executionId] = {
        executionId,
        parentNodeId: node.parent,
        userInput: node.userInput,
        nodeId: node.id,
        text,
      };
      return json({
        executionId,
        nodeId: node.id,
        session: sessionView(session),
      });
    }
    return json({
      session: sessionView(session),
      sessionTree: sessionTreeView(session),
      nodeId: node.id,
      node,
      result: node.result,
      markdown: text,
    });
  }
  if (tail === "cancel") {
    const input = (await body()) ?? {};
    const interrupted =
      input?.interruptedOutput?.sessionBoard?.markdown?.markdown ?? "";
    if (interrupted) recordNode(session, input, interrupted, now());
    return json({
      session: sessionView(session),
      sessionTree: sessionTreeView(session),
    });
  }
  if (tail === "suggestions") {
    const input = (await body()) ?? {};
    const model = pickModel(session, input);
    if (!model) return json({ suggestions: [] });
    const leaf = session.currentLeafNodeId
      ? session.nodes[session.currentLeafNodeId]
      : undefined;
    const contextText =
      extractPrompt(
        input?.userInput,
        leaf?.result.sessionBoard.markdown.markdown,
      ) ||
      session.title ||
      "general analysis";
    const reply = (
      await answerText(model, `Suggest follow-up question for: ${contextText}`)
    ).trim();
    return json({
      suggestions: reply ? [reply] : [],
    });
  }
  if (tail === "rag-context") {
    const input = (await body()) ?? {};
    const context = session.nodes[input.nodeId]?.inputContextAndTools ?? {};
    const query = String(input.query ?? "").toLowerCase();
    const documents = Object.values(session.files ?? {}).filter((file) =>
      file.path.toLowerCase().includes(query) || Buffer.from(file.data, "base64").toString().toLowerCase().includes(query),
    ).map((file) => ({ id: file.path, type: "document", filePath: file.path, text: Buffer.from(file.data, "base64").toString() }));
    return json({
      fixedInputContexts: [...(context.fixedInputContexts ?? []), ...documents],
      semanticSearchInputContexts: context.semanticSearchInputContexts ?? [],
    });
  }
  if (tail === "filesystem/files")
    return json({ files: Object.values(session.files ?? {}).map(({ data, ...file }) => file) });
  if (tail === "filesystem/files/upload" && method === "PUT") {
    const filePath = url.searchParams.get("filePath");
    if (!filePath || filePath.split("/").includes(".."))
      return invalidArgument(undefined, { filePath });
    const bytes = Buffer.from(await req.arrayBuffer());
    session.files ??= {};
    Object.defineProperty(session.files, filePath, {
      value: { path: filePath, mediaType: url.searchParams.get("mediaType") ?? "application/octet-stream", data: bytes.toString("base64"), size: bytes.length },
      enumerable: true,
      writable: true,
      configurable: true,
    });
    session.lastUpdatedAt = now();
    return json({});
  }
  if (tail === "filesystem/files/read" && method === "PUT") {
    const input = (await body()) ?? {};
    const file = session.files && Object.hasOwn(session.files, input.filePath) ? session.files[input.filePath] : undefined;
    if (!file) return notFound("Default:NotFound", { filePath: input.filePath });
    return new Response(Buffer.from(file.data, "base64"), { headers: { "content-type": file.mediaType } });
  }
  if (tail.startsWith("executions/")) {
    const executionId = parts[scoped ? 4 : 3];
    const exec = Object.hasOwn(session.executions, executionId) ? session.executions[executionId] : undefined;
    if (!exec) return notFound("Default:NotFound", { sessionRid, executionId });
    return json({
      status: {
        type: "completed",
        completed: {
          parentNodeId: exec.parentNodeId,
          userInput: exec.userInput,
          nodeId: exec.nodeId,
        },
      },
    });
  }
  return undefined;
};

const _handleTerminal = async (
  path: string,
  method: string,
  body: () => Promise<any>,
) => {
  const parts = path.split("/").filter(Boolean);
  const now = () => new Date().toISOString();
  if (
    path === "/terminal/supported-models" ||
    path === "/terminal/supported-models-v2"
  ) {
    const input = path.endsWith("-v2") ? (await body()) ?? {} : {};
    await loadProviders();
    const models = catalog().filter((m) => !input.modelRids?.length || input.modelRids.includes(m.rid)).map((m) => ({
      rid: m.rid,
      apiName: m.apiName,
      displayName: m.displayName,
      name: m.displayName,
      provider: m.provider.name,
      modelFamily: m.provider.type === "anthropic" ? "ANTHROPIC_CLAUDE" : "GPT",
    }));
    const modelRids = models.map((m) => m.rid);
    return json({ models, modelRids });
  }
  if (
    path === "/terminal/sessions" &&
    (method === "PUT" || method === "POST")
  ) {
    const input = (await body()) ?? {};
    const session: Session = {
      sessionRid: rid("session"),
      ownerId: currentUser().id,
      agentRid: input.agentRid,
      profile: input.profile,
      createdAt: now(),
      lastUpdatedAt: now(),
      messageCount: 0,
      activeExecutionIds: [],
      nodes: {},
      rootNodeIds: [],
      executions: {},
    };
    sessions.set(session.sessionRid, session);
    return json({
      sessionRid: session.sessionRid,
      session: sessionView(session),
    });
  }
  if (parts[0] === "terminal" && parts[1] === "sessions" && parts[2]) {
    const sessionRid = parts[2];
    const session = ownSession(sessionRid);
    if (!session) return notFound("Default:NotFound", { sessionRid });
    const tail = parts.slice(3).join("/");
    if (!tail && method === "GET")
      return json({ session: sessionView(session) });
    if (tail === "continue/stream" || tail === "continue") {
      const input = (await body()) ?? {};
      const model = pickModel(session, input);
      if (!model) return noModelConfigured();
      if (tail === "continue/stream")
        return streamSessionTurn(session, model, input, now());
      const node = await answerTurn(session, model, input, now());
      const text = node.result.sessionBoard.markdown.markdown;
      return json({
        session: sessionView(session),
        sessionTree: sessionTreeView(session),
        nodeId: node.id,
        node,
      });
    }
    if (tail === "cancel") {
      const input = (await body()) ?? {};
      const interrupted =
        input?.interruptedOutput?.sessionBoard?.markdown?.markdown ?? "";
      if (interrupted) recordNode(session, input, interrupted, now());
      return json({
        session: sessionView(session),
        sessionTree: sessionTreeView(session),
      });
    }
    if (tail === "boards-resources") {
      const input = (await body()) ?? {};
      const selected = Array.isArray(input.nodeIds) ? input.nodeIds : Object.keys(session.nodes);
      const found = new Set<string>();
      const visit = (value: unknown) => {
        if (typeof value === "string" && byRid(value)) found.add(value);
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === "object") Object.values(value).forEach(visit);
      };
      for (const id of selected) visit(session.nodes[id]);
      return json({ resources: [...found].map((id) => byRid(id)) });
    }
    if (tail.startsWith("handoff/")) {
      const handoffId = decodeURIComponent(parts[4] ?? "");
      const node =
        session.nodes[handoffId] ??
        Object.values(session.nodes).findLast(
          ({ userInput }) => (userInput?.[userInput.type] ?? userInput)?.message?.handoffContextId === handoffId,
        );
      if (!node) return notFound("Default:NotFound", { handoffId });
      const outputs = (node.result.toolCalls ?? []).map((step) => step.output);
      if (parts[5] === "structured-outputs")
        return json({
          outputs: outputs.flatMap((output) => {
            try {
              const parsed = typeof output === "string" ? JSON.parse(output) : output;
              return parsed?.value?.updateWorkshopVariable ? [parsed] : [];
            } catch {
              return [];
            }
          }),
        });
      return json({ handoffId: node.id, node, sessionBoard: node.result.sessionBoard, outputs });
    }
  }
  return undefined;
};

const _handleMedia = async (
  path: string,
  method: string,
  body: () => Promise<any>,
) => {
  const parts = path.split("/").filter(Boolean);
  const nowIso = new Date().toISOString();

  if (
    path === "/media/documents/submit-for-semantic-search" ||
    path === "/media/documents/submit-to-be-de-indexed"
  ) {
    const input = (await body()) ?? {};
    const indexed = path === "/media/documents/submit-for-semantic-search";
    const refs: any[] = Array.isArray(input.mediaReferences)
      ? input.mediaReferences
      : [];
    const processed: string[] = [];
    for (const ref of refs) {
      const item =
        ref?.reference?.mediaSetItem ?? ref?.mediaSetItem ?? ref ?? {};
      const mediaSetRid = item.mediaSetRid;
      const mediaItemRid = item.mediaItemRid;
      if (!mediaSetRid || !mediaItemRid) continue;
      const key = `${mediaSetRid}:${mediaItemRid}`;
      const existing = mediaDocuments.get(key);
      const stored = storedMediaItem(mediaSetRid, mediaItemRid);
      if (mediaSetRid === "temporary" && !stored) continue;
      const mode =
        existing?.extractionMode ??
        extractionModeFor(String(ref?.mimeType ?? stored?.mimeType ?? ""));
      const text =
        (stored && (await mediaItemText(stored))) ??
        (typeof ref?.text === "string" ? ref.text : existing?.text);
      if (text === undefined) continue;
      mediaDocuments.set(key, {
        mediaSetRid,
        mediaItemRid,
        extractionMode: mode,
        text,
        indexed,
        updatedAt: nowIso,
      });
      processed.push(key);
    }
    return json({
      indexed,
      processedCount: processed.length,
      documents: processed,
    });
  }

  if (
    parts[0] === "media" &&
    parts[2] === "documents" &&
    parts[1] &&
    parts[3]
  ) {
    const mediaSetRid = decodeURIComponent(parts[1]);
    const mediaItemRid = decodeURIComponent(parts[3]);
    const action = parts[4];
    const key = `${mediaSetRid}:${mediaItemRid}`;
    const doc = mediaDocuments.get(key);
    const stored = storedMediaItem(mediaSetRid, mediaItemRid);
    if (!stored && (!doc || mediaSetRid === "temporary")) return notFound("MediaItemNotFound", { mediaSetRid, mediaItemRid });
    const mode = doc?.extractionMode ?? extractionModeFor(stored?.mimeType ?? "");

    if (action === "get-document-extraction-mode") {
      return json({ extractionMode: { type: mode, [mode]: {} } });
    }
    if (action === "extract-document") {
      const text = (stored && (await mediaItemText(stored))) ?? doc?.text;
      if (text === undefined)
        return failedPrecondition("Default:FailedPrecondition", { mediaSetRid, mediaItemRid });
      const content = { type: mode, [mode]: { text } };
      return json({
        mediaSetRid,
        mediaItemRid,
        content,
      });
    }
  }
  return undefined;
};

const skillView = (skill: Skill, version = skill.version) => {
  const found = skill.savedVersions.find((x) => x.version === version);
  const content = found?.content ?? skill.content;
  return {
    rid: skill.rid,
    version,
    content: {
      name: content.name ?? skill.compassName,
      whenToUse: content.whenToUse ?? "",
      skillText: content.skillText ?? "",
    },
  };
};

const nextSkillVersion = (skill: Skill) => {
  const [major, minor] = (skill.savedVersions.at(-1)?.version ?? skill.version).split(".").map(Number);
  return `${Number.isFinite(major) ? major : 0}.${(Number.isFinite(minor) ? minor : 0) + 1}`;
};

const skillBranchRid = (input: any): string | undefined => {
  const branchRid = input?.branch?.nonDefaultBranch?.branchRid;
  return typeof branchRid === "string" && branchRid.startsWith("ri.") ? branchRid : undefined;
};

const skillContentAt = (skill: Skill, version: string) =>
  skill.savedVersions.find((entry) => entry.version === version)?.content ?? skill.content;

const skillConflict = (skillRid: string) =>
  json(
    {
      errorCode: "CONFLICT",
      errorName: "AipAgents:ConcurrentSkillModification",
      errorInstanceId: crypto.randomUUID(),
      parameters: { skillRid },
    },
    { status: 409 },
  );

const rebasedSkillContent = (
  base: SkillContent,
  main: SkillContent,
  branch: SkillContent,
  resolved: Partial<SkillContent>,
) => {
  const merged = { ...branch };
  for (const field of ["name", "whenToUse", "skillText"] as const) {
    const choice = resolved[field];
    if (choice !== undefined) merged[field] = String(choice);
    else if (branch[field] === base[field]) merged[field] = main[field];
    else if (main[field] !== base[field] && main[field] !== branch[field]) return undefined;
  }
  return merged;
};

const handleSkills = async (
  path: string,
  method: string,
  body: () => Promise<any>,
) => {
  const parts = path.split("/").filter(Boolean);

  if (method === "POST" && path === "/skills/create") {
    const input = (await body()) ?? {};
    const now = new Date().toISOString();
    const rawContent = input.skillContent ?? input.content ?? {};
    const name = String(
      rawContent.name ?? input.compassName ?? "untitled-skill",
    ).trim();
    const compassName = String(input.compassName ?? name).trim() || name;
    const parentFolder =
      typeof input.parentFolder === "string" && byRid(input.parentFolder)
        ? input.parentFolder
        : "ri.compass.main.folder.home";
    const content: SkillContent = {
      name,
      whenToUse: String(rawContent.whenToUse ?? ""),
      skillText: String(rawContent.skillText ?? ""),
    };
    const skill: Skill = {
      rid: rid("skill"),
      parentFolder,
      compassName,
      version: "0.1",
      content,
      savedVersions: [{ version: "0.1", content, createdAt: now, createdBy: me.id }],
      createdAt: now,
    };
    skills.set(skill.rid, skill);
    resources.push({
      rid: skill.rid,
      name: compassName,
      type: "aip-skill",
      parent: parentFolder,
      createdBy: me.id,
      createdAt: now,
      updatedAt: now,
      description: content.whenToUse,
    });
    scheduleFlush();
    await saveSkills();
    return json({ skill: skillView(skill) });
  }

  if (parts[1] === undefined) return undefined;
  const skillRid = decodeURIComponent(parts[1]);
  const skill = skills.get(skillRid);
  if (!skill) return notFound("Default:NotFound", { skillRid });
  const action = parts.slice(2).join("/");
  if (SKILL_WRITES.has(action)) await requireWrite(skill.rid);

  const input = method === "GET" ? {} : ((await body().catch(() => null)) ?? {});
  const branchRid = action.startsWith("v2/") ? skillBranchRid(input) : undefined;
  const onBranch = branchRid ? skill.branches?.[branchRid] : undefined;
  const notOnBranch = () => notFound("AipAgents:SkillNotOnBranch", { skillRid, branchRid });

  if (action === "latest" || action === "v2/latest") {
    if (branchRid && !onBranch) return notOnBranch();
    return json({ skill: skillView(skill, onBranch?.version) });
  }

  if (action === "version") {
    const version = String(
      input.version ?? input.skillVersion ?? skill.version,
    );
    const found = skill.savedVersions.find((x) => x.version === version);
    if (!found)
      return notFound("Default:NotFound", { skillRid, version });
    return json({ skill: skillView(skill, version) });
  }

  if (action === "version-history" || action === "v2/version-history") {
    if (branchRid && !onBranch) return notOnBranch();
    const pageSize = input.pageSize ?? 100;
    const offset = Number(input.pageToken ?? 0);
    if (!Number.isInteger(pageSize) || pageSize < 1 || !Number.isInteger(offset) || offset < 0)
      return invalidArgument();
    const end = offset + Math.min(pageSize, 500);
    const baseIndex = onBranch
      ? skill.savedVersions.findIndex((entry) => entry.version === onBranch.baseVersion)
      : skill.savedVersions.length;
    const listed = skill.savedVersions.filter((entry, index) =>
      entry.branchRid ? entry.branchRid === branchRid : index <= baseIndex,
    );
    const versions = [...listed]
      .reverse()
      .slice(offset, end)
      .map((entry) => ({
        version: entry.version,
        createdAt: entry.createdAt,
        createdBy: entry.createdBy ?? byRid(skill.rid)?.createdBy,
        skill: skillView(skill, entry.version),
      }));
    return json({
      versions,
      pageToken: end < listed.length ? String(end) : null,
    });
  }

  if (SKILL_WRITES.has(action)) {
    if (branchRid && !(await getGlobalBranch(branchRid)))
      return notFound("Default:NotFound", { branchRid });
    if (action === "v2/merge" && !branchRid) return invalidArgument();
    if (branchRid && action !== "v2/save" && !onBranch) return notOnBranch();
    const currentVersion = onBranch?.version ?? skill.version;
    if (
      action !== "v2/rebase" &&
      input.expectedLatestSavedVersion != null &&
      String(input.expectedLatestSavedVersion) !== currentVersion
    )
      return skillConflict(skillRid);
    const rawContent =
      input.updatedSkillContent ?? input.skillContent ?? input.content ?? {};
    const current = skillContentAt(skill, currentVersion);
    const content =
      action !== "v2/save" && onBranch
        ? rebasedSkillContent(
            skillContentAt(skill, onBranch.baseVersion),
            skill.content,
            current,
            rawContent,
          )
        : {
            name: String(rawContent.name ?? current.name),
            whenToUse: String(rawContent.whenToUse ?? current.whenToUse),
            skillText: String(rawContent.skillText ?? current.skillText),
          };
    if (!content) return skillConflict(skillRid);
    const now = new Date().toISOString();
    const version = nextSkillVersion(skill);
    const savedOn = action === "v2/merge" ? undefined : branchRid;
    skill.savedVersions.push({ version, content, createdAt: now, createdBy: me.id, ...(savedOn ? { branchRid: savedOn } : {}) });
    if (action === "v2/merge" && branchRid) delete skill.branches?.[branchRid];
    if (savedOn) {
      const baseVersion = action === "v2/rebase" ? skill.version : (onBranch?.baseVersion ?? skill.version);
      skill.branches = { ...skill.branches, [savedOn]: { version, baseVersion } };
      await saveSkills();
      return json({ skill: skillView(skill, version) });
    }
    skill.content = content;
    skill.version = version;
    const res = byRid(skill.rid);
    if (res) {
      res.updatedAt = now;
      res.description = content.whenToUse;
      scheduleFlush();
    }
    await saveSkills();
    return json({ skill: skillView(skill) });
  }

  return undefined;
};

const aipPrefix = "/aip-agents/api";

const AGENT_WRITES = new Set([
  "save",
  "save/v2",
  "publish",
  "version-description",
  "reregister-agent-fds",
  "resource-deployments",
]);

const SKILL_WRITES = new Set(["save", "v2/save", "v2/rebase", "v2/merge"]);

const user = (id: string) => {
  const principal = principals.find((x) => x.id === id);
  return {
    __typename: "User",
    id,
    _id: `User:${id}`,
    displayName: principal?.displayName ?? id,
    fullName: principal?.displayName ?? id,
    username: principal?.username ?? id,
  };
};

export const agentGraphql = (agentRid: string) => {
  const agent = agents.get(agentRid);
  if (!agent) return undefined;
  const fn = defaultFunctionDetails(agent);
  const deployments = [...(agent.metrics ? Object.keys(agent.metrics.byDeployment) : [])];
  return {
    __typename: "AipAgent",
    rid: agent.rid,
    _id: `AipAgent:${agent.rid}`,
    permissions: {
      __typename: "AipAgentPermissions",
      canView: true,
      canEdit: true,
      _id: `AipAgentPermissions:${agent.rid}`,
    },
    aggregatedMetricsV2: {
      __typename: "AipAgentAggregatedMetrics",
      positiveFeedbackCount: agent.metrics.positive,
      negativeFeedbackCount: agent.metrics.negative,
      sessionCount: agent.metrics.sessionCount,
      uniqueUserCount: agent.metrics.sessionCount > 0 ? 1 : 0,
      _id: `AipAgentAggregatedMetrics:${agent.rid}`,
    },
    deploymentMetricsV2: [],
    agentFunctions: {
      __typename: "AipAgentFunctions",
      _id: `AipAgentFunctions:${agent.rid}`,
      generalConfig: {
        __typename: "AipAgentFunctionsGeneralConfig",
        ...fn.generalConfig,
        ontologyBindings: fn.generalConfig.ontologyBindings.map((b) => ({
          __typename: "OntologyRidBinding",
          rid: b.rid,
          _id: `OntologyRidBinding:${b.rid}`,
        })),
      },
      getAgentCompletionFunction: {
        __typename: "AipAgentFunction",
        functionConfig: fn.getAgentCompletionFunction.functionConfig,
        function: fn.getAgentCompletionFunction.function
          ? { rid: fn.getAgentCompletionFunction.function.rid }
          : null,
        version: null,
      },
    },
    sessionTimeToLiveConfigs: {
      __typename: "AipAgentSessionTimeToLiveConfigs_VersionConfigs",
      versionConfigs: Object.entries(agent.sessionTimeToLive ?? {}).map(
        ([version, config]) => {
          const [majorVersion, minorVersion] = version.split(".").map(Number);
          return {
            __typename: "AipAgentSessionTimeToLiveVersionConfig",
            majorVersion,
            minorVersion,
            config,
          };
        },
      ),
    },
    sessionTimeToLive: "ONE_DAY",
    unusedDeployments: deployments.length,
  };
};

export const agentSessionTimeToLive = (
  agentRid: string,
  major: unknown,
  minor: unknown,
) => {
  const agent = agents.get(agentRid);
  if (!agent) return "ONE_DAY";
  const version = major == null ? agent.version : `${major}.${minor}`;
  return agent.sessionTimeToLive?.[version] ?? "ONE_DAY";
};

export const updateAgentSessionTimeToLive = (
  agentRid: string,
  major: number,
  minor: number,
  config: unknown,
) => {
  const agent = agents.get(agentRid);
  if (!agent) return null;
  const stored = { ...(agent.sessionTimeToLive ?? {}) };
  if (typeof config === "string") stored[`${major}.${minor}`] = config;
  else delete stored[`${major}.${minor}`];
  agent.sessionTimeToLive = stored;
  scheduleAgentsFlush();
  return { __typename: "Mutation" };
};

export const agentVersionView = (
  agentRid: string,
  major: number,
  minor: number,
) => {
  const agent = agents.get(agentRid);
  const found = agent?.savedVersions.find(
    (x) => x.version === `${major}.${minor}`,
  );
  if (!agent || !found) return null;
  const metadata = found.profile?.metadata ?? {};
  const avatarRid = metadata.avatarRid;
  return {
    __typename: "AipAgentVersion",
    _id: `AipAgentVersion:${agentRid}:${found.version}`,
    majorVersion: major,
    minorVersion: minor,
    profile: {
      __typename: "AipAgentProfile",
      avatarMediaUri:
        typeof avatarRid === "string"
          ? (agent.avatars[avatarRid] ?? null)
          : null,
      _id: `AipAgentProfile:${agentRid}:${found.version}`,
    },
  };
};

export const agentVersionsPage = (
  agentRid: string,
  pageToken: unknown,
  pageSize: unknown,
) => {
  const agent = agents.get(agentRid);
  const all = [...(agent?.savedVersions ?? [])].reverse();
  const offset = Math.max(0, Number(pageToken) || 0);
  const size = Math.min(100, Math.max(1, Number(pageSize) || 20));
  return {
    __typename: "AipAgentVersionPage",
    values: all.slice(offset, offset + size).map((x) => {
      const { major, minor } = versionObject(x.version);
      const created = { time: x.createdAt, user: user(me.id) };
      return {
        __typename: "AipAgentVersion",
        _id: `AipAgentVersion:${agentRid}:${x.version}`,
        majorVersion: major,
        minorVersion: minor,
        created: { __typename: "ChangeEvent", ...created },
        description: x.description ?? "",
        descriptionLastUpdated: x.description
          ? { __typename: "ChangeEvent", time: x.createdAt }
          : null,
        isPublished: Boolean(x.publishedAt),
        agentFunctions: {
          __typename: "AipAgentFunctions",
          getAgentCompletionFunction: null,
        },
      };
    }),
    nextPageToken:
      offset + size < all.length ? String(offset + size) : null,
  };
};

export const agentResourceDeployments = (agentRid: string) =>
  (agents.get(agentRid)?.resourceDeployments ?? []).flatMap((d) => {
    if (typeof d?.artifactGid === "string")
      return [
        {
          __typename: "AipAgentResourceDeploymentId_ArtifactGid",
          artifactGid: d.artifactGid,
        },
      ];
    const resourceRid =
      typeof d?.compassResource === "string"
        ? d.compassResource
        : typeof d === "string"
          ? d
          : undefined;
    if (!resourceRid) return [];
    return [
      {
        __typename: "AipAgentResourceDeploymentId_CompassResource",
        resource: { rid: resourceRid, _id: `ResourceMetadata:${resourceRid}` },
      },
    ];
  });

export default {
  name: "aip-agents",
  prefix: aipPrefix,
  handle: async ({ path, method, body, req, url }) => {
    const rest = path.slice(aipPrefix.length);
    if (rest.startsWith("/agents")) {
      const res = await _handleAgents(rest, method, body);
      const action = rest.split("/").filter(Boolean).slice(2).join("/");
      if (res?.ok && (rest === "/agents/create" || rest === "/agents/create/v2" ||
        AGENT_WRITES.has(action) || action === "metrics/provide-feedback" ||
        action === "metrics/record-session-creation" || method === "DELETE" || (method !== "GET" && action === "avatar")))
        await saveAgents();
      else scheduleAgentsFlush();
      return res;
    }
    if (rest.startsWith("/sessions")) {
      const res = await _handleSessions(rest, method, body, req, url);
      if (res?.ok && method !== "GET") await saveSessions();
      return res;
    }
    if (rest.startsWith("/skills")) return handleSkills(rest, method, body);
    if (rest.startsWith("/terminal")) {
      const res = await _handleTerminal(rest, method, body);
      if (res?.ok && method !== "GET") await saveSessions();
      return res;
    }
    if (rest.startsWith("/media")) { const res = await _handleMedia(rest, method, body); scheduleMediaFlush(); return res; }
    return undefined;
  },
} satisfies Service;

onDemoPurge(() => {
	if (skills.delete(SEEDED_SKILL_RID)) return saveSkills();
});
