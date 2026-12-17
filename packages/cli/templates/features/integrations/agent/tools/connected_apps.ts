import { defineTool } from "eve/tools";
import { z } from "zod";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { readIntegrationStatuses } from "@/lib/connect";
import { integrationIds, integrations } from "@/lib/integrations";

export default defineTool({
  description:
    "Check which apps this user has connected, which are available to connect, and what each supports. Use for account or capability questions.",
  inputSchema: z.object({}).strict(),
  label: {
    start: () => "Checking connected apps",
    complete: () => "Checked connected apps",
  },
  async execute(_, { session }) {
    const principal = session.auth.current;
    if (
      principal?.principalType !== "user" ||
      principal.authenticator !== "better-auth" ||
      principal.issuer !== CONNECT_ISSUER
    )
      throw new Error("Sign in to check your apps.");
    const statuses = await readIntegrationStatuses(principal.principalId);
    return {
      manage: "/dashboard/integrations",
      apps: integrationIds.map((id, index) => ({
        id,
        name: integrations[id].name,
        description: integrations[id].description,
        status:
          statuses[index] === "not-configured"
            ? "unavailable"
            : statuses[index],
      })),
    };
  },
});
