import type { ModelSelection } from "@/lib/agent/model";
import { meteringMiddleware } from "@/lib/billing/meter";
import { callMeter } from "@/lib/billing/usage";

export function meteredModel(selection: ModelSelection): ModelSelection {
  return {
    ...selection,
    meter(session) {
      const user = session.auth.initiator;
      return meteringMiddleware(
        user?.principalType === "user"
          ? callMeter(user.principalId, session.id)
          : null,
      );
    },
  };
}
