import { defineDynamic, defineInstructions } from "eve/instructions";

// The model has no clock. Without this, "today" is inferred from whatever the
// last tool result happened to contain, which is how a question about today
// gets answered with yesterday's meetings. eve runs this before every model
// call; the time is memoized per turn so a long conversation does not freeze
// the date at the moment it started, and the instruction text stays fixed for
// the turn so the prompt cache is not broken on every call.
export default defineDynamic(async (ctx) => {
  const zone = ctx.session.auth.current?.attributes.timezone;
  const timeZone = typeof zone === "string" ? zone : "UTC";
  const now = await ctx.memo(["clock", timeZone, ctx.turn?.id ?? null], () =>
    new Intl.DateTimeFormat("en-US", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone,
    }).format(new Date()),
  );
  return defineInstructions({
    content: `The current date and time is ${now} (${timeZone}). Resolve "today", "yesterday", "this week", and other relative dates against this, and quote times in this timezone unless the user asks for another.`,
  });
});
