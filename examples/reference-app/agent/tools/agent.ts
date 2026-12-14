import { disableTool } from "eve/tools";

// The framework's `agent` tool forks a background copy of this agent and
// returns a receipt at once. A chat assistant that reaches for it answers
// "I've started checking" and ends the turn while the child does the work,
// so the user never sees the result. Every request here is answered inline.
export default disableTool();
