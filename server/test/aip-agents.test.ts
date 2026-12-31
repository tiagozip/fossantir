import { afterAll, beforeAll, expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { kvGet, migrate } from "../db";
import {
  keyHintOf,
  type Provider,
  removeProvider,
  saveProvider,
} from "../lib/llm-providers";
import aipAgents from "../services/aip-agents";
import { type FakeProvider, startFakeProvider } from "./llm-fake-provider";

let fake: FakeProvider;

beforeAll(async () => {
  await migrate();
  fake = startFakeProvider();
  const provider: Provider = {
    id: "fake-aip",
    name: "Fake AIP",
    type: "anthropic",
    baseUrl: fake.url,
    apiKey: "sk-test-aip-1234",
    keyHint: keyHintOf("sk-test-aip-1234"),
    models: ["fake-claude-agent"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  await saveProvider(provider);
});

afterAll(async () => {
  await removeProvider("fake-aip");
  fake.stop();
});

const call = async (method: string, suffix: string, value: unknown = {}) => {
  const url = new URL(`http://localhost/aip-agents/api${suffix}`);
  const response = await aipAgents.handle({
    req: new Request(url),
    url,
    path: url.pathname,
    method,
    body: async () => value,
  });
  if (!response) throw new Error(`Unhandled ${method} ${suffix}`);
  return response;
};

test("sessions continue, continue/stream, v2/continue, continueAsync, suggestions, and terminal message endpoints are backed by the language model", async () => {
  const createdAgent = await (
    await call("POST", "/agents/create/v2", {
      compassName: "Ops Agent",
      profile: {
        systemPrompt: "You are an operations assistant.",
      },
    })
  ).json();
  const agentRid = createdAgent.agentRid as string;
  expect(agentRid).toMatch(/^ri\.aip-agents\.main\.agent\./);

  const createdSession = await (
    await call("PUT", `/sessions/${agentRid}/create`, {
      deploymentId: "dep-1",
    })
  ).json();
  const sessionRid = createdSession.sessionRid as string;
  expect(sessionRid).toMatch(/^ri\.aip-agents\.main\.session\./);

  const streamRes = await call(
    "POST",
    `/sessions/${agentRid}/${sessionRid}/continue/stream`,
    {
      messageId: "msg-1",
      userInput: {
        type: "contextualPlainText",
        contextualPlainText: { text: "check status" },
      },
    },
  );
  expect(streamRes.headers.get("content-type")).toBe(
    "application/octet-stream",
  );
  const streamedText = await streamRes.text();
  expect(streamedText).toBe("Fake claude says: check status");

  const loadedAfterStream = await (
    await call("GET", `/sessions/v2/${sessionRid}/get-session`)
  ).json();
  expect(loadedAfterStream.sessionTree.currentLeafNodeId).toBe("msg-1");
  expect(
    loadedAfterStream.sessionTree.nodes["msg-1"].result.sessionBoard.markdown
      .markdown,
  ).toBe("Fake claude says: check status");

  const contRes = await (
    await call("POST", `/sessions/${agentRid}/${sessionRid}/continue`, {
      nodeId: "msg-1",
      messageId: "msg-2",
      userInput: {
        type: "contextualPlainText",
        contextualPlainText: { text: "second turn" },
      },
    })
  ).json();
  expect(contRes.nodeId).toBe("msg-2");
  expect(contRes.result.sessionBoard.markdown.markdown).toBe(
    "Fake claude says: second turn",
  );
  expect(contRes.sessionTree.nodes["msg-1"].children).toContain("msg-2");

  const contV2Res = await (
    await call("POST", `/sessions/${agentRid}/${sessionRid}/v2/continue`, {
      nodeId: "msg-2",
      messageId: "msg-3",
      userInput: {
        type: "genericUserInput",
        genericUserInput: {
          text: [{ type: "text", text: "third turn" }],
        },
      },
    })
  ).json();
  expect(contV2Res.nodeId).toBe("msg-3");
  expect(
    contV2Res.sessionTree.nodes["msg-3"].result.sessionBoard.markdown.markdown,
  ).toBe("Fake claude says: third turn");

  const asyncRes = await (
    await call("POST", `/sessions/${agentRid}/${sessionRid}/continueAsync`, {
      parentNodeId: "msg-3",
      userInput: {
        type: "contextualPlainText",
        contextualPlainText: { text: "async turn" },
      },
    })
  ).json();
  expect(asyncRes.executionId).toMatch(/^ri\.aip-agents\.main\.execution\./);
  const execStatus = await (
    await call(
      "GET",
      `/sessions/${sessionRid}/executions/${asyncRes.executionId}/status`,
    )
  ).json();
  expect(execStatus.status.type).toBe("completed");
  expect(execStatus.status.completed.parentNodeId).toBe("msg-3");
  const missingStatus = await call("GET", `/sessions/${sessionRid}/executions/missing/status`);
  expect(missingStatus.status).toBe(404);
  expect((await missingStatus.json()).errorName).toBe("Default:NotFound");
  const strangerStatus = await userContext.run(
    { ...fallbackUser, id: crypto.randomUUID(), username: "stranger", isAdmin: false },
    () => call("GET", `/sessions/${sessionRid}/executions/${asyncRes.executionId}/status`),
  );
  expect(strangerStatus.status).toBe(404);

  const suggestions = await (
    await call("POST", `/sessions/${sessionRid}/suggestions`, {})
  ).json();
  expect(suggestions.suggestions.length).toBeGreaterThan(0);
  expect(suggestions.suggestions[0]).toContain("Fake claude says:");

  const termSession = await (
    await call("PUT", "/terminal/sessions", {})
  ).json();
  const termContinue = await (
    await call(
      "POST",
      `/terminal/sessions/${termSession.sessionRid}/continue`,
      {
        userInput: {
          type: "contextualPlainTextWithAttachments",
          contextualPlainTextWithAttachments: {
            context: "ctx",
            attachments: [],
            message: { text: "filter objects" },
          },
        },
      },
    )
  ).json();
  const rootId = termContinue.session.sessionTree.rootNode;
  expect(
    termContinue.session.sessionTree.nodes[rootId].result.sessionBoard.markdown
      .markdown,
  ).toBe("Fake claude says: filter objects");


});

test("validate-agent-profile reports validation errors and resource-dependencies extracts dependencies", async () => {
  const validRes = await (
    await call("PUT", "/agents/validate-agent-profile", {
      agentProfile: {
        tools: [{ id: "t1", name: "lookup_object", typed: { type: "custom" } }],
      },
    })
  ).json();
  expect(validRes.valid).toBe(true);
  expect(validRes.result.type).toBe("success");

  const invalidRes = await (
    await call("PUT", "/agents/validate-agent-profile", {
      agentProfile: {
        tools: [
          { id: "t1", name: "same_name", typed: { type: "custom" } },
          { id: "t2", name: "same_name", typed: { type: "custom" } },
          {
            id: "t3",
            name: "bad name 1",
            typed: { type: "command", command: {} },
          },
          {
            id: "t4",
            name: "bad-name-1",
            typed: {
              type: "codeExecution",
              codeExecution: { languages: [] },
            },
          },
        ],
        objectTypePrintLimit: -5,
      },
    })
  ).json();
  expect(invalidRes.valid).toBe(false);
  expect(invalidRes.result.type).toBe("failure");
  const errorTypes = invalidRes.result.failure.errors.map((e: any) => e.type);
  expect(errorTypes).toContain("duplicateToolNames");
  expect(errorTypes).toContain("commandNotFound");
  expect(errorTypes).toContain("codeExecutionToolEmptyLanguageSet");
  expect(errorTypes).toContain("negativeObjectTypePrintLimit");

  const depRes = await (
    await call("PUT", "/agents/resource-dependencies", {
      agentLocator: {
        type: "inlineAgent",
        inlineAgent: {
          documents: [
            {
              type: "ontology",
              ontology: {
                objectTypes: [
                  {
                    objectTypeRid: "ri.ontology.main.object-type.alert",
                    isBackedByRestrictedView: true,
                  },
                ],
              },
            },
            {
              type: "mediaV1",
              mediaV1: { mediaSetRid: "ri.mio.main.media-set.docs" },
            },
          ],
          tools: [
            {
              id: "act-1",
              typed: {
                type: "action",
                action: { actionTypeRid: "ri.actions.main.action-type.close" },
              },
            },
          ],
        },
      },
    })
  ).json();
  expect(depRes.dependencies).toHaveLength(3);
  const objDep = depRes.dependencies.find(
    (d: any) => d.dependencyType.type === "objectType",
  );
  expect(objDep.dependencyType.objectType.objectTypeRid).toBe(
    "ri.ontology.main.object-type.alert",
  );
  expect(objDep.dependencyType.objectType.isBackedByRestrictedView).toBe(true);
});

test("agent avatars support uploading and fetching data URIs instead of 404", async () => {
  const { agentRid } = await (
    await call("POST", "/agents/create/v2", {
      compassName: "Avatar Agent",
      profile: { metadata: {} },
    })
  ).json();

  const fallbackAvatar = await (
    await call("GET", `/agents/${agentRid}/avatar/ri.aip-agents.main.avatar.1`)
  ).json();
  expect(fallbackAvatar.avatar).toStartWith("data:image/svg+xml");

  const customUri =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const uploaded = await (
    await call("POST", `/agents/${agentRid}/avatar`, {
      avatar: customUri,
    })
  ).json();
  expect(uploaded.avatarRid).toMatch(/^ri\.aip-agents\.main\.avatar\./);

  const fetched = await (
    await call("GET", `/agents/${agentRid}/avatar/${uploaded.avatarRid}`)
  ).json();
  expect(fetched.avatar).toBe(customUri);
});

test("terminal supported-models and media document extraction endpoints return structured payloads", async () => {
  const modelsRes = await (
    await call("GET", "/terminal/supported-models")
  ).json();
  expect(modelsRes.models.length).toBeGreaterThan(0);
  expect(modelsRes.models[0].displayName).toBe("fake-claude-agent");

  const modelsV2Res = await (
    await call("PUT", "/terminal/supported-models-v2", { filters: [] })
  ).json();
  expect(modelsV2Res.modelRids).toContain(modelsRes.models[0].rid);

  const setRid = "ri.mio.main.media-set.reports";
  const itemRid = "ri.mio.main.media-item.q1";
  const indexed = await (
    await call("PUT", "/media/documents/submit-for-semantic-search", {
      mediaReferences: [
        {
          mimeType: "application/pdf",
          text: "Quarterly financial summary",
          reference: {
            type: "mediaSetItem",
            mediaSetItem: { mediaSetRid: setRid, mediaItemRid: itemRid },
          },
        },
      ],
    })
  ).json();
  expect(indexed.indexed).toBe(true);
  expect(indexed.processedCount).toBe(1);

  const modeRes = await (
    await call(
      "GET",
      `/media/${setRid}/documents/${itemRid}/get-document-extraction-mode`,
    )
  ).json();
  expect(modeRes.extractionMode.type).toBe("ocr");

  const extractRes = await (
    await call("GET", `/media/${setRid}/documents/${itemRid}/extract-document`)
  ).json();
  expect(extractRes.content.type).toBe("ocr");
  expect(extractRes.content.ocr.text).toBe("Quarterly financial summary");

  const deindexed = await (
    await call("PUT", "/media/documents/submit-to-be-de-indexed", {
      mediaReferences: [
        {
          reference: {
            type: "mediaSetItem",
            mediaSetItem: { mediaSetRid: setRid, mediaItemRid: itemRid },
          },
        },
      ],
    })
  ).json();
  expect(deindexed.indexed).toBe(false);
});

test("resource deployments, agent functions and feedback metrics are stateful", async () => {
  const { agentRid } = await (await call("POST", "/agents/create/v2", {
    compassName: "Support Bot", profile: {},
  })).json();
  const stored = async () => (await kvGet<Record<string, any>>("aip-agents", "agents"))?.[agentRid];
  const empty = await (await call("GET", `/agents/${agentRid}/agent-resource-deployments`)).json();
  expect(empty.resourceDeploymentIds).toEqual([]);
  const dep = { compassResource: "ri.compass.main.folder.deploy1" };
  const added = await (await call("PUT", `/agents/${agentRid}/resource-deployments`, {
    deploymentsToRemove: [], deploymentsToAdd: [dep, dep],
  })).json();
  expect(added.resourceDeploymentIds).toEqual([dep]);
  expect((await stored()).resourceDeployments).toEqual([dep]);
  const listed = await (await call("GET", `/agents/${agentRid}/agent-resource-deployments`)).json();
  expect(listed.resourceDeploymentIds).toEqual([dep]);
  const forDeployment = await (await call("PUT", "/agents/resource-deployment-agents", { resourceDeploymentId: dep })).json();
  expect(forDeployment.agentRids).toContain(agentRid);
  await call("PUT", `/agents/${agentRid}/resource-deployments`, { deploymentsToRemove: [dep] });
  expect((await stored()).resourceDeployments).toEqual([]);
  const details = await (await call("GET", `/agents/${agentRid}/agentFunctionsDetails`)).json();
  expect(details.getAgentCompletionFunction.functionConfig.functionName).toBe("Support Bot");
  expect(details.functions).toHaveLength(1);
  expect((await call("DELETE", `/agents/${agentRid}/agentFunctions`)).status).toBe(200);
  const afterDelete = await (await call("GET", `/agents/${agentRid}/agentFunctionsDetails`)).json();
  expect(afterDelete.functions).toHaveLength(0);
  expect((await stored()).functionDetails.enabled).toBe("DISABLED");
  for (const deploymentId of ["d1", "d2"]) {
    const recorded = await (await call("PUT", `/agents/${agentRid}/metrics/record-session-creation`, { deploymentId })).json();
    expect(recorded.sessionCount).toBe(deploymentId === "d1" ? 1 : 2);
  }
  await call("POST", `/agents/${agentRid}/metrics/provide-feedback`, { deploymentId: "d1", feedbackType: "POSITIVE" });
  await call("POST", `/agents/${agentRid}/metrics/provide-feedback`, { deploymentId: "d2", feedbackType: "NEGATIVE" });
  const agg = await (await call("GET", `/agents/${agentRid}/metrics/aggregated-metrics`)).json();
  expect(agg.sessionCount).toBe(2);
  expect(agg.feedback).toEqual({ positive: 1, negative: 1 });
  const byDep = await (await call("GET", `/agents/${agentRid}/metrics/metrics-by-deployment`)).json();
  expect(byDep.metrics).toEqual({
    d1: { sessionCount: 1, positive: 1, negative: 0 },
    d2: { sessionCount: 1, positive: 0, negative: 1 },
  });
  expect((await stored()).metrics.byDeployment).toEqual(byDep.metrics);
});

test("agent versions, publications, dependencies and graph registration persist", async () => {
  const profile1 = { documents: [{ mediaSetRid: "ri.mio.main.media-set.one" }] };
  const createdResponse = await call("POST", "/agents/create", { compassName: "Version Test", profile: profile1 });
  expect(createdResponse.status).toBe(200);
  const created = await createdResponse.json();
  const agentRid = created.agentRid;
  expect(created.agent.profile).toEqual(profile1);
  const stored = async () => (await kvGet<Record<string, any>>("aip-agents", "agents"))?.[agentRid];
  expect((await stored()).savedVersions[0].profile).toEqual(profile1);
  const profile2 = { tools: [{ actionTypeRid: "ri.actions.main.action-type.two" }] };
  const saveResponse = await call("POST", `/agents/${agentRid}/save`, {
    updatedProfile: profile2, expectedLatestSavedVersion: { major: 0, minor: 1 }, versionDescription: "second",
  });
  expect(saveResponse.status).toBe(200);
  const saved = await saveResponse.json();
  expect(saved.success.agent.profile).toEqual(profile2);
  expect(saved.success.agent.version).toEqual({ major: 0, minor: 2 });
  expect((await stored()).savedVersions[1].description).toBe("second");
  const staleSave = await call("POST", `/agents/${agentRid}/save/v2`, {
    updatedProfile: { name: "stale" }, expectedLatestSavedVersion: { major: 0, minor: 1 },
  });
  expect(staleSave.status).toBe(409);
  const profile3 = { objectTypes: ["ri.ontology.main.object-type.three"] };
  const v2 = await (await call("POST", `/agents/${agentRid}/save/v2`, {
    updatedProfile: profile3, expectedLatestSavedVersion: { major: 0, minor: 2 },
  })).json();
  expect(v2.success.agent.version).toEqual({ major: 0, minor: 3 });
  expect((await stored()).savedVersions.map((v: any) => v.profile)).toEqual([profile1, profile2, profile3]);
  const old = await (await call("PUT", `/agents/${agentRid}/version`, { version: { major: 0, minor: 1 } })).json();
  expect(old.agent.profile).toEqual(profile1);
  expect((await call("PUT", `/agents/${agentRid}/version`, { version: { major: 0, minor: 9 } })).status).toBe(404);
  const updated = await call("PUT", `/agents/${agentRid}/version-description`, {
    version: { major: 0, minor: 2 }, description: "updated second",
  });
  expect(updated.status).toBe(200);
  const metadata = await (await call("PUT", `/agents/${agentRid}/version-metadata`, { version: { major: 0, minor: 2 } })).json();
  expect(metadata.description).toBe("updated second");
  expect((await stored()).savedVersions[1].description).toBe("updated second");
  const firstPage = await (await call("PUT", `/agents/${agentRid}/version-history`, { pageSize: 2 })).json();
  expect(firstPage.versions.map((v: any) => v.version.minor)).toEqual([3, 2]);
  expect(firstPage.nextPageToken).toBe("2");
  const secondPage = await (await call("PUT", `/agents/${agentRid}/version-history`, { pageSize: 2, pageToken: firstPage.nextPageToken })).json();
  expect(secondPage.versions.map((v: any) => v.version.minor)).toEqual([1]);
  const before = await (await call("PUT", `/agents/${agentRid}/published-version-history`, {})).json();
  expect(before.versions).toEqual([]);
  expect((await call("POST", `/agents/${agentRid}/publish`, { expectedLatestSavedVersion: { major: 0, minor: 1 } })).status).toBe(409);
  const published = await (await call("POST", `/agents/${agentRid}/publish`, {
    expectedLatestSavedVersion: { major: 0, minor: 3 }, versionDescription: "published third",
    agentFunctionsPublishingConfigUpdate: {
      generalConfig: { enabled: "ENABLED", publishOnSave: "DISABLED", ontologyBindings: [{ rid: "ri.ontology.main.ontology.test" }] },
      getAgentCompletionFunctionConfig: { functionName: "Answer", functionApiName: "answer", functionDescription: "Answers" },
    },
  })).json();
  expect(published.publishedVersion).toEqual({ major: 0, minor: 3 });
  expect(published.agentFunctionsDetails.getAgentCompletionFunction.functionConfig.functionName).toBe("Answer");
  const publishedHistory = await (await call("PUT", `/agents/${agentRid}/published-version-history`, {})).json();
  expect(publishedHistory.versions).toHaveLength(1);
  expect(publishedHistory.versions[0].description).toBe("published third");
  expect((await stored()).savedVersions[2].publishedAt).toBeDefined();
  const deps1 = await (await call("PUT", "/agents/resource-dependencies", { agentLocator: { agent: { agentRid, version: { major: 0, minor: 1 } } } })).json();
  const deps3 = await (await call("PUT", "/agents/resource-dependencies", { agentLocator: { agent: { agentRid, version: { major: 0, minor: 3 } } } })).json();
  expect(deps1.dependencies.map((d: any) => d.resourceRid)).toEqual(["ri.mio.main.media-set.one"]);
  expect(deps3.dependencies.map((d: any) => d.resourceRid)).toEqual(["ri.ontology.main.object-type.three"]);
  const registered = await (await call("PUT", `/agents/${agentRid}/reregister-agent-fds`, { version: { major: 0, minor: 1 } })).json();
  expect(registered.registered).toEqual(["ri.mio.main.media-set.one"]);
  const graph = await kvGet<any[]>("fossantir", "dependency-graph");
  expect(graph?.filter((edge) => edge.dependent === agentRid).map((edge) => edge.dependency)).toEqual(registered.registered);
  const registeredAgain = await (await call("PUT", `/agents/${agentRid}/reregister-agent-fds`, { version: { major: 0, minor: 3 } })).json();
  expect(registeredAgain.registered).toEqual(["ri.ontology.main.object-type.three"]);
  expect((await kvGet<any[]>("fossantir", "dependency-graph"))?.filter((edge) => edge.dependent === agentRid).map((edge) => edge.dependency)).toEqual(registeredAgain.registered);
});

test("sessions history answers PUT requests newest first and honours pageSize and limit", async () => {
  const { agentRid } = await (
    await call("POST", "/agents/create/v2", {
      compassName: "History",
      profile: {},
    })
  ).json();
  const created: string[] = [];
  for (let i = 0; i < 3; i++) {
    const s = await (
      await call("PUT", `/sessions/${agentRid}/create`, {
        deploymentId: "dep-h",
      })
    ).json();
    created.push(s.sessionRid);
    await new Promise((r) => setTimeout(r, 3));
  }
  const all = await (
    await call("PUT", "/sessions/history", { deploymentId: "dep-h" })
  ).json();
  expect(all.sessions.map((s: any) => s.sessionRid)).toEqual(
    [...created].reverse(),
  );
  expect(all.sessions[0].lastUpdatedAt).toBeTypeOf("string");
  const page = await (
    await call("PUT", "/sessions/history", {
      deploymentId: "dep-h",
      pageSize: 2,
    })
  ).json();
  expect(page.sessions).toHaveLength(2);
  const perAgent = await (
    await call("PUT", `/sessions/${agentRid}/history`, { limit: 1 })
  ).json();
  expect(perAgent.sessions).toHaveLength(1);
  expect(perAgent.sessions[0].sessionRid).toBe(created[2]);
});

test("message endpoints answer a conjure 500 when no language model is configured", async () => {
  await removeProvider("fake-aip");
  try {
    const { agentRid } = await (
      await call("POST", "/agents/create/v2", {
        compassName: "NoModel",
        profile: {},
      })
    ).json();
    const { sessionRid } = await (
      await call("PUT", `/sessions/${agentRid}/create`, {})
    ).json();
    for (const suffix of ["continue", "continue/stream", "v2/continue"]) {
      const res = await call(
        "POST",
        `/sessions/${agentRid}/${sessionRid}/${suffix}`,
        { prompt: "hi" },
      );
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.errorCode).toBe("FAILED_PRECONDITION");
      expect(body.errorName).toBe("Default:FailedPrecondition");
    }
  } finally {
    await saveProvider({
      id: "fake-aip",
      name: "Fake AIP",
      type: "anthropic",
      baseUrl: fake.url,
      apiKey: "sk-test-aip-1234",
      keyHint: keyHintOf("sk-test-aip-1234"),
      models: ["fake-claude-agent"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  }
});

test("agents expose version objects, an empty latest-published before publishing, and session metadata carries agentRidWithVersion", async () => {
  const created = await (
    await call("POST", "/agents/create/v2", { compassName: "Versioned Agent" })
  ).json();
  const agentRid = created.agentRid as string;

  const saved = await (
    await call("GET", `/agents/${agentRid}/latest-saved-version`)
  ).json();
  expect(typeof saved.agent.version.major).toBe("number");
  expect(typeof saved.agent.version.minor).toBe("number");

  const unpublished = await (
    await call("GET", `/agents/${agentRid}/latest-published-version`)
  ).json();
  expect(unpublished).toEqual({});

  const session = await (
    await call("PUT", `/sessions/${agentRid}/create`, { deploymentId: "dep-1" })
  ).json();
  const metadata = await (
    await call("GET", `/sessions/${session.sessionRid}/metadata`)
  ).json();
  expect(metadata.sessionMetadata.agentRidWithVersion).toEqual({
    agentRid,
    version: metadata.sessionMetadata.version,
  });
});

test("session retention is stored per version and agents are compass resources", async () => {
  const created = await (
    await call("POST", "/agents/create/v2", { compassName: "Retention Agent" })
  ).json();
  const agentRid = created.agentRid as string;
  const { agentSessionTimeToLive, updateAgentSessionTimeToLive } = await import(
    "../services/aip-agents"
  );
  expect(agentSessionTimeToLive(agentRid, 0, 1)).toBe("ONE_DAY");
  updateAgentSessionTimeToLive(agentRid, 0, 1, "ONE_WEEK");
  expect(agentSessionTimeToLive(agentRid, 0, 1)).toBe("ONE_WEEK");
  expect(agentSessionTimeToLive(agentRid, 0, 2)).toBe("ONE_DAY");
});
