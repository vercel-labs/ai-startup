import { gateway, wrapLanguageModel } from "ai";
import type { AgentModelOptionsDefinition } from "eve";
import { defineDynamic } from "eve/models";
import { meteringMiddleware } from "@/lib/billing/meter";
import { callMeter } from "@/lib/billing/usage";

// The agent's model with every call clamped and charged to the user who
// started the session (see lib/billing/meter.ts). eve runs this before it
// sends the session's calls, so the user is known. A model chosen this way
// carries its own options, so the Gateway fallback models in modelOptions go
// through the same metered call.
export function meteredModel(selection: {
  model: string;
  modelOptions?: AgentModelOptionsDefinition;
}) {
  return {
    model: defineDynamic(({ session }) => {
      const user = session.auth.initiator;
      return {
        model: wrapLanguageModel({
          model: gateway(selection.model),
          middleware: meteringMiddleware(
            user?.principalType === "user"
              ? callMeter(user.principalId, session.id)
              : null,
          ),
        }),
        modelOptions: selection.modelOptions,
      };
    }),
  };
}
