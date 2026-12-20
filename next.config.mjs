export default {
  poweredByHeader: false,
  devIndicators: false,
  // Keep the checked-in setup instructions intact on the first local run.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: import.meta.dirname },
  serverExternalPackages: ["@primitivesystems/sdk"],
};
