const endpoints: Record<string, string> = {
	TaurusJobService: "taurusApi",
	TelemetryInfoService: "foundryTelemetryServiceApi",
	TelemetryMonitorTemplateService: "foundryTelemetryServiceApi",
	TelemetryStorageConfigService: "foundryTelemetryServiceApi",
};

export const telemetryJobEndpoint = (service: string) => endpoints[service];
