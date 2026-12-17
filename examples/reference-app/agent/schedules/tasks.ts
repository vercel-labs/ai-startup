import { eq } from "drizzle-orm";
import { byPrincipal, defineDynamicSchedules } from "eve/schedules";
import { z } from "zod";
import { recordChat } from "@/lib/agent/owner";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { agentAdmission } from "@/lib/billing/usage";
import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema/auth";
import chat from "../channels/eve";

export default defineDynamicSchedules({
  description: "Personal tasks. Each run delivers a new chat in Recent chats.",
  inputSchema: z
    .object({
      task: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .describe(
          "Standalone instructions for one run. Include the subject, sources and desired result. Omit recurrence and credentials.",
        ),
    })
    .strict(),
  scope(context) {
    // Unattended work must never recursively schedule itself.
    return context.session.schedule ? null : byPrincipal(context);
  },
  preparePayload({ task }, { expression, session }) {
    const zone = session.auth.current?.attributes.timezone;
    const timezone =
      expression.type === "delay"
        ? typeof zone === "string"
          ? zone
          : "UTC"
        : (expression.timezone ?? "UTC");
    return { task, timezone };
  },
  async auth({ principal, payload, schedule }) {
    if (
      principal.type !== "user" ||
      principal.authenticator !== "better-auth" ||
      principal.issuer !== CONNECT_ISSUER
    )
      return null;
    const [owner] = await getDb()
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, principal.principalId));
    if (!owner) {
      await schedule.disable();
      return null;
    }
    if (await agentAdmission(owner.id)) return null;
    return { attributes: { timezone: payload.timezone } };
  },
  async run({ auth, occurrence, payload, to }) {
    const title = `Scheduled · ${occurrence.displayName ?? payload.task}`;
    const delivery = await to(chat, {
      address: `scheduled:${occurrence.scheduleId}:${occurrence.executionId}`,
    }).send(payload.task, {
      title,
      idempotencyKey: occurrence.executionId,
      context: [
        "This is a scheduled run. Perform the task now and return the result here. No one is present to answer questions or approve actions. Report any blocked steps.",
      ],
    });
    await recordChat(auth.principalId, delivery.sessionId, title);
  },
});
