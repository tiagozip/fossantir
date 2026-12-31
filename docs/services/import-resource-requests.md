# ImportResourceRequestService

The Compass client creates project import approval requests under `/compass/api/projects/{projectRid}/import-resource` and `/import-resource/v2`. Both use the existing approvals store and `compass:import-resource-request` task type, whose approval invocation adds imports to the Compass project. The response exposes the approval RID and the resource list the client uses to build its checkpoints.

`GET` and `PUT /projects/import-resource-requests/{taskRid}` read and revise an existing import request. Updates preserve the target, resources and approval status, and allow editing the title and description. Marking-specific subtasks are not generated locally; normal resource permissions and the approval workflow still apply.
