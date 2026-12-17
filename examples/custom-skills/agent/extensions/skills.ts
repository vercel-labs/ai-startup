import customSkills from "eve/experimental/extensions/custom-skills";
import { defaultScopes } from "eve/experimental/extensions/custom-skills/policies";
import { CONNECT_ISSUER } from "@/lib/auth/issuer";
import { activeMember } from "@/lib/workspace/access";

// Use a separate private Blob store for each workspace and environment.
export default customSkills({
  async scopes(ctx) {
    const identity = ctx.session.auth.current;
    if (
      identity?.authenticator !== "better-auth" ||
      identity.issuer !== CONNECT_ISSUER ||
      identity.principalType !== "user"
    )
      return [];
    const member = await activeMember(identity.principalId);
    if (!member) return [];
    return [
      ...(await defaultScopes(ctx)),
      {
        name: "team",
        key: "workspace",
        label: "everyone in this workspace",
        shared: true,
        readOnly: !member.owner,
        loadPrefix: "team",
      },
    ];
  },
});
