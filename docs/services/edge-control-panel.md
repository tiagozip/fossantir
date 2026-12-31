# EdgeControlPanelService

GET `/ai-fde/api/control-panel/edge-settings` reads `edgeModeEnabled` for the current enrollment RID from PostgreSQL. The existing control-panel API path shares the same settings. The bundled client reads the boolean `edgeModeEnabled` to decide whether to display edge controls. Missing settings default to disabled; tests toggle stored settings and verify both bases reflect the value. No captured response is available.
