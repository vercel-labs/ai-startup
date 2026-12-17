import { defineAgent } from "eve";
import { assistantModel } from "@/lib/agent/model";

// Both are on AI Gateway's free tier, so a new team's assistant answers
// before anyone buys credits. Each supports tool calling. A team with credits
// can switch to a larger model here.
const selection = {
  model: "google/gemini-2.5-flash",
  modelOptions: {
    providerOptions: {
      gateway: {
        models: ["openai/gpt-5-mini"],
      },
    },
  },
};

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
