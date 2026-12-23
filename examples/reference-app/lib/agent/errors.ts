import { ClientError } from "eve/client";

export const quotaMessage = "You’ve used all your tokens for this month.";

// Only display known messages. Even local errors can include raw SQL,
// request parameters or private provider diagnostics.
export function sessionFailure(error: unknown) {
  if (!ClientError.is(error)) return;
  switch (error.code) {
    case "session_not_found":
      return "We couldn’t find this chat in your account.";
    case "session_expired":
      return "This chat has expired.";
    case "session_stranded":
    case "session_version_unsupported":
      return "This version of the assistant can’t resume this chat.";
  }
}

export function requestFailure(error: unknown) {
  if (!ClientError.is(error)) {
    if (typeof navigator !== "undefined" && navigator.onLine === false)
      return "You're offline. Reconnect and check the conversation before resending.";
    return "The connection to the assistant failed. Refresh to check whether your message arrived.";
  }
  const unavailable = sessionFailure(error);
  if (unavailable) return `${unavailable} Start a new chat.`;
  switch (error.code) {
    case "chat_index_failed":
      return "The assistant accepted your message, but chat history could not be saved. Recover this chat to open the original reply.";
    case "attachment_budget":
      return "These attachments need more tokens than you have left this month. Remove files or check Billing.";
    case "plan_required":
      return "Choose a plan at /plans before using the assistant.";
    case "quota_exceeded":
      return quotaMessage;
  }
  if (error.status === 401) return "Sign in again to continue chatting.";
  if (error.status === 403)
    return "Your account doesn't have access to this chat.";
  if (error.status === 429)
    return "Too many requests. Wait a moment before trying again.";
  if (error.status >= 500)
    return "The assistant service is unavailable. Check the conversation before resending.";
  return "The assistant couldn't process this request. Refresh the conversation and try again.";
}

export function replyFailure(message: string) {
  if (message.includes("Insufficient monthly tokens for this model call."))
    return "This reply needs more tokens than you have available. Try a shorter chat or check your plan in Billing.";
  if (/this team uses billing test mode/i.test(message))
    return "The assistant can’t reply while the Vercel team is in billing test mode. Ask the app owner to connect AI Gateway to a team with live billing.";
  if (process.env.NODE_ENV === "development") {
    if (/failed query:.*agent_usage/i.test(message))
      return "The assistant couldn't record usage. Check the development database with NODE_ENV=development pnpm db:check.";
    if (
      /AI_GATEWAY_API_KEY|VERCEL_OIDC_TOKEN|gateway authentication/i.test(
        message,
      )
    )
      return "AI Gateway couldn't authenticate. Check the local Gateway configuration and restart the dev server.";
  }
  return "The assistant couldn't finish this reply. Send the message again to retry.";
}
