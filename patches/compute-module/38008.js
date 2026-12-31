(self.foundryComputeModuleAppJsonpFunction = self.foundryComputeModuleAppJsonpFunction || []).push([
	["38008"],
	{
		612061: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const Blueprint = require(102227);
			const h = React.createElement;
			const field = (label, value, onChange, type) =>
				h(
					Blueprint.FormGroup,
					{ label, key: label },
					h(Blueprint.InputGroup, {
						value: value ?? "",
						type,
						onChange: (event) => onChange(event.target.value),
					}),
				);
			const ForwarderResourceConstraints = ({
				forwarderResources,
				defaultForwarderResources,
				expectedMaxResultSizeMb,
				onForwarderResourcesUpdate,
				onMaxResultSizeUpdate,
			}) => {
				const current = forwarderResources ?? defaultForwarderResources;
				const update = (kind, key, value) =>
					onForwarderResourcesUpdate({
						cpu: { ...current.cpu },
						memory: { ...current.memory },
						[kind]: { ...current[kind], [key]: value },
					});
				return h(
					"div",
					null,
					field("CPU request", current.cpu.request, (v) => update("cpu", "request", v)),
					field("CPU limit", current.cpu.limit, (v) => update("cpu", "limit", v)),
					field("Memory request", current.memory.request, (v) => update("memory", "request", v)),
					field("Memory limit", current.memory.limit, (v) => update("memory", "limit", v)),
					field(
						"Expected max result size (MB)",
						expectedMaxResultSizeMb,
						(v) => onMaxResultSizeUpdate(v === "" ? undefined : Number(v)),
						"number",
					),
				);
			};
			const TimeBasedReplicaOverrideConfiguration = ({ override, onUpdateOverride }) => {
				const update = (key, value) => onUpdateOverride({ ...override, [key]: Number(value) });
				return h(
					"div",
					null,
					field("Override min replicas", override.minReplicas, (v) => update("minReplicas", v), "number"),
					field("Override max replicas", override.maxReplicas, (v) => update("maxReplicas", v), "number"),
					field("Start hour", override.startHour, (v) => update("startHour", v), "number"),
					field("End hour", override.endHour, (v) => update("endHour", v), "number"),
				);
			};
			require.d(exports, {
				ForwarderResourceConstraints: () => ForwarderResourceConstraints,
				TimeBasedReplicaOverrideConfiguration: () => TimeBasedReplicaOverrideConfiguration,
			});
		},
	},
]);
