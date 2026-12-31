import { expect, test, beforeAll, afterAll } from "bun:test";
import svc from "./stemma-pull-request";
import { pg, migrate } from "../db";
import { buildCommit, storeCommits, createBranch } from "../lib/code-repo";

const FAKE_REQ = (path: string, options: any = {}) => ({
    path,
    url: new URL(`http://localhost${path}`),
    method: options.method || "GET",
    body: () => Promise.resolve(options.body),
    req: {} as any
});

beforeAll(async () => {
    await migrate();
    await pg`truncate table stemma_pull_requests cascade`;
    const repositoryRid = "ri.stemma.main.repository.1";
    const commit = buildCommit([], "base", new Map([["data.txt", "base"]]));
    await storeCommits(repositoryRid, [commit]);
    await createBranch(repositoryRid, "main", commit.hash);
    await createBranch(repositoryRid, "feature", commit.hash);
});

afterAll(async () => {
});

test("create, update, get and merge", async () => {
    const createReq = FAKE_REQ("/stemma-pull-request/api/pulls", {
        method: "POST",
        body: {
            baseRepositoryRid: "ri.stemma.main.repository.1",
            baseBranchName: "main",
            headRepositoryRid: "ri.stemma.main.repository.1",
            headCommitish: "refs/heads/feature",
            title: "Test PR",
            description: "Test description"
        }
    });
    
    // @ts-expect-error
    let res = await svc.handle(createReq);
    expect(res).toBeDefined();
    let pr = await res?.json();
    expect(pr.rid).toStartWith("ri.stemma.main.pull-request.");
    expect(pr.status).toBe("OPEN");
    expect(pr.title).toBe("Test PR");

    const rid = pr.rid;

    // @ts-expect-error
    res = await svc.handle(FAKE_REQ(`/stemma-pull-request/api/pulls/${rid}`));
    expect(res).toBeDefined();
    pr = await res?.json();
    expect(pr.rid).toBe(rid);

    // @ts-expect-error
    res = await svc.handle(FAKE_REQ(`/stemma-pull-request/api/pulls/${rid}/update`, {
        method: "PUT",
        body: { title: "Updated PR", description: "Updated description" }
    }));
    pr = await res?.json();
    expect(pr.title).toBe("Updated PR");

    // @ts-expect-error
    res = await svc.handle(FAKE_REQ(`/stemma-pull-request/api/pulls/${rid}/merge/info`));
    const info = await res?.json();
    expect(info.mergeable).toBe(true);

    // @ts-expect-error
    res = await svc.handle(FAKE_REQ(`/stemma-pull-request/api/pulls/v2/${rid}/merge`, {
        method: "POST",
        body: {}
    }));
    pr = await res?.json();
    expect(pr.status).toBe("MERGED");
});
