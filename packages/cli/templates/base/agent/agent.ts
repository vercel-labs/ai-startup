import { defineAgent } from "eve";
import { assistantModel, configuredModels } from "@/lib/agent/model";

const selection = configuredModels();

export default defineAgent({
  // Wrappers are composed by the generator. Edit freely; keep the sentinels if
  // you want `ai-startup` to be able to add another one later.
  ...assistantModel(
    // ai-startup:begin agent-model
    selection
    // ai-startup:end agent-model
  ),
  reasoning: "medium",
  // Crossing this pauses the session and asks the user to approve another
  // window, so it is a checkpoint on a runaway conversation, not a hard stop.
  // Supplying the check replaces eve's default, so its 40M new-input-token
  // window is kept alongside the cost cap.
  limits: {
    sessionUsage: ({ window }) =>
      (window.costUsd ?? 0) >= 10 ||
      window.inputTokens - window.cacheReadTokens >= 40_000_000,
  },
});
