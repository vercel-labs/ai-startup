import { connect } from "@vercel/connect/eve";
import { defineDynamic, defineMcpClientConnection } from "eve/connections";
import { connectionDescription } from "@/lib/agent/discovery";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { readIntegrationStatuses } from "@/lib/connect";
import { integrationIds, integrations } from "@/lib/integrations";

// The agent's connection set is the signed-in user's connected integrations,
// nothing more. A static connection per service would register all of them for
// everyone, and `eve__search` lists every registered connection: each one this
// user never authorized would surface as a sign-in result, and calling it parks
// the turn on a sign-in prompt for a service they did not ask about. Resolving per turn, rather than per session,
// means a grant made on the integrations page mid-conversation is live on the
// next message.
export default defineDynamic(async (ctx) => {
  const principal = ctx.session.auth.current;
  if (
    principal?.principalType !== "user" ||
    principal.authenticator !== "better-auth" ||
    principal.issuer !== CONNECT_ISSUER
  )
    return null;
  // eve runs this before every model call. The status lookup is memoized per
  // turn, so each turn asks Connect once per integration, and a grant revoked
  // on the integrations page is gone from the next turn.
  const statuses = await ctx.memo(
    ["integrations", principal.principalId, ctx.turn?.id ?? null],
    () => readIntegrationStatuses(principal.principalId),
  );
  return Object.fromEntries(
    integrationIds
      .filter((_, index) => statuses[index] === "connected")
      .map((id) => {
        const { url, description, connector } = integrations[id];
        return [
          id,
          defineMcpClientConnection({
            url,
            description: connectionDescription(id, description),
            // Stable, non-secret identity eve keys durable authorization
            // state on; the connector is exactly that.
            instanceKey: connector,
            auth: connect(connector),
            // Only declared reads can proceed unattended. Unknown effects
            // and writes require a person to review the exact call.
            approval: ({ toolAnnotations }) =>
              toolAnnotations?.readOnlyHint && !toolAnnotations.destructiveHint
                ? "not-applicable"
                : "user-approval",
          }),
        ];
      }),
  );
});
