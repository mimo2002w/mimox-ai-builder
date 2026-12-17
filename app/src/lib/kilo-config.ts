export function getKiloConfig() {
  const apiKey = process.env.KILO_CODE_API_KEY || process.env.KILO_API_KEY || process.env.OPENAI_API_KEY;
  return {
    hasApiKey: !!apiKey,
    baseUrl: process.env.KILO_GATEWAY_URL || process.env.OPENAI_BASE_URL || "https://api.kilo.ai/api/gateway",
    model: process.env.MIMOX_AGENT_MODEL || process.env.OPENAI_MODEL || "kilo-auto/free",
    kiloBinary: "kilo",
    defaultModel: "kilo-auto/free",
  };
}

export function validateKiloConfig() {
  const cfg = getKiloConfig();
  const missing: string[] = [];
  if (!cfg.hasApiKey) missing.push("KILO_CODE_API_KEY or OPENAI_API_KEY or KILO_API_KEY");
  return { ok: missing.length === 0, missing };
}
