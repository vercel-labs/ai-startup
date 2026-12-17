import { asc } from "drizzle-orm";
import { Invite } from "@/components/invite";
import { Button } from "@/components/ui/button";
import { WorkspacePage } from "@/components/workspace";
import { getDb } from "@/lib/db";
import { workspaceMember } from "@/lib/db/schema";
import { manageMember } from "@/lib/workspace/actions";
import { member } from "@/lib/workspace/session";

export default async function Settings() {
  const current = await member();
  const people = current.owner
    ? await getDb()
        .select({
          email: workspaceMember.email,
          owner: workspaceMember.owner,
          joinedAt: workspaceMember.joinedAt,
          suspended: workspaceMember.suspended,
        })
        .from(workspaceMember)
        .orderBy(asc(workspaceMember.email))
    : [];

  return (
    <WorkspacePage
      title="Settings"
      description={`Signed in as ${current.email}. Your chats, connected accounts and schedules are private. Everyone in the workspace can use the same skills.`}
    >
      {current.owner && (
        <section className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold">Members</h2>
          <Invite />
          <ul className="divide-y text-sm">
            {people.map((person) => (
              <li
                key={person.email}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="wrap-anywhere">{person.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {person.owner
                      ? "Owner"
                      : person.suspended
                        ? "Suspended"
                        : person.joinedAt
                          ? "Member"
                          : "Invited"}
                  </p>
                </div>
                {!person.owner && (
                  <form action={manageMember}>
                    <input type="hidden" name="email" value={person.email} />
                    <Button
                      variant="outline"
                      size="sm"
                      name="action"
                      value={
                        !person.joinedAt
                          ? "cancel"
                          : person.suspended
                            ? "restore"
                            : "suspend"
                      }
                    >
                      {!person.joinedAt
                        ? "Revoke invite"
                        : person.suspended
                          ? "Restore"
                          : "Suspend"}
                    </Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </WorkspacePage>
  );
}
