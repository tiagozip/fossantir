# Apollo control plane

Under `/ai-fde/api/apollo`, connectivity and managed players reflect local player provisioning. Entity config and reported state come from the same store. Start, stop and restart update the entity and append a deployment plan; plans are available globally, by entity, by environment, by RID and as the latest current plan. Lifecycle actions update the local control plane, not external workloads.
