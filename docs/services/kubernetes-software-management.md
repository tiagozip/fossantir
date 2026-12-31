# Kubernetes software management

`KubernetesSoftwareManagementService` is mounted at `/ai-fde/api/k8s-software-management`. It models the locally managed Apollo entities rather than contacting a Kubernetes cluster. Apollo target, node and Rubix state are derived from the shared postgres-backed Apollo control plane. Entity and pod restart requests increment matching entity generations and append persisted restart records, so later state reads expose the changes.

Witchcraft services are stored by `(stackName, serviceName)`. Bulk lookup filters requested locators, config updates merge resource-limit overrides or revert fields to the Apollo baseline, and local-config drift compares current fields with that baseline. User-defined secrets are encrypted in the existing credentials store; listing exposes names only; every operation in this service requires an administrator. The exact response wrappers are inferred because no captured responses exist.

`server/test/kubernetes-software-management.test.ts` creates an Apollo entity, checks node and Rubix projections and restart effects, then checks service filtering, config drift, revert behavior and an encrypted secret round trip.
