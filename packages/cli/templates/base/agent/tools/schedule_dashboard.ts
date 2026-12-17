import { schedules } from "eve/schedules";
import { defineTool } from "eve/tools";
import { z } from "zod";
import tasks from "../schedules/tasks";

// Eve's generated schedule tools run inside turns only. This bridge binds
// the same scoped client to a direct dashboard request without a model turn.
export default defineTool({
  deferred: true,
  description: "Dashboard only. In chat use the schedule__tasks__ tools.",
  inputSchema: z.discriminatedUnion("action", [
    z
      .object({ action: z.literal("list"), cursor: z.string().optional() })
      .strict(),
    z
      .object({
        action: z.enum(["enable", "disable", "invoke", "delete"]),
        name: z.string().min(1).max(256),
      })
      .strict(),
  ]),
  async execute(input, { session }) {
    if (session.auth.current?.attributes.scheduleDashboard !== "true")
      throw new Error("Use the Schedules dashboard.");
    const client = await schedules(tasks);
    if (input.action === "list")
      return client.list({ cursor: input.cursor, limit: 50 });
    if (input.action === "invoke") {
      await client.invoke(input.name);
      return { accepted: true };
    }
    if (input.action === "delete")
      return { deleted: await client.delete(input.name) };
    return client[input.action](input.name);
  },
});
