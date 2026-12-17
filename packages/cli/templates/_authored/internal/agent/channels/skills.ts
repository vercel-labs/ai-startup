import { defineChannel, GET } from "eve/channels";
import { getAuth } from "@/lib/auth";

export default defineChannel({
  routes: [
    GET("/eve/v1/skills", async (request, { describe }) => {
      const headers = { "Cache-Control": "private, no-store" };
      const session = await getAuth().api.getSession({
        headers: request.headers,
      });
      if (!session) return new Response(null, { status: 401, headers });
      const { skills } = await describe();
      return Response.json(
        skills.map(({ name, description }) => ({ name, description })),
        { headers },
      );
    }),
  ],
});
