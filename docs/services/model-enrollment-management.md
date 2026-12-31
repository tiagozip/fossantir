# ModelEnrollmentManagementService

The ai-fde enrollment configuration and replica profile GET/PUT routes persist JSON per enrollment in postgres. PUT replaces the corresponding document. Objective replica profile lookup resolves an existing modeling-objective resource up its parent chain to an enrollment RID, falling back to the local enrollment. The corpus contains no captured response or field schema for these documents, so the service preserves the submitted JSON. Unknown objectives return 404.
