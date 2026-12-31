# AIP skills

The client declares PUT `skills/{skillRid}/v2/latest`, PUT both version-history routes, and POST v2 save and rebase under `/aip-agents/api`. The existing skills store persists versions through the Postgres kv helper. `server/test/aip-skills-live.test.ts` creates a skill, saves changed text, rebases it, and checks latest and both ordered histories. Traces show postgres writes and reads of the shared skills map for all five operations.

Content fields are `name`, `whenToUse`, and `skillText`; save accepts `updatedSkillContent`. Rebase compares each field of the branch, its base and the default branch, and refuses with `AipAgents:ConcurrentSkillModification` when both sides changed the same field and the request does not supply that field.

The client has no call that merges a skill branch. `POST skills/{skillRid}/v2/merge` is ours. It takes the same `branch` and `updatedSkillContent` as rebase, follows the same conflict rules, saves the result as a new default version and removes the branch. No matching success captures are shipped.
