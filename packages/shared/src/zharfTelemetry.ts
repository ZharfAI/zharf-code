/**
 * What locks telemetry off in a Zharf Code build: no analytics endpoint is named, so there is nothing to
 * send to and no level to choose. The server reports it; the settings page hides the choice for it.
 */
export const NO_TELEMETRY_HOST = "T3CODE_TELEMETRY_HOST";
