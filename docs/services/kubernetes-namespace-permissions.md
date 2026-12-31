# Kubernetes namespace permissions

`/ai-fde/api/k8s-namespace-permissions/k8s-namespace-grants` is backed by the shared postgres kv store. The list operation returns one `{namespace, roleGrants}` entry per requested namespace, preserving the namespace object the client sent. The update operation applies per-role add and remove patches, deduplicating principals by their serialized Conjure shape and isolating grants by namespace name.

The bundle builds patches with role ids such as `NAMESPACE_RUBIX_VIEWER` and `NAMESPACE_RUBIX_EDITOR`; the server keeps unknown role ids instead of filtering them so newer clients can round-trip additional roles.
