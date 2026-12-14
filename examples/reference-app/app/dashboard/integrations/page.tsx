import type { Metadata } from "next";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revokeToken, startAuthorization } from "@vercel/connect";
import { IntegrationIcon } from "@/components/integration-icon";
import { SiteHeader } from "@/components/site-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getAuth } from "@/lib/auth";
import { readIntegrationStatuses, userSubject } from "@/lib/connect";
import { getEnv, returnOrigin } from "@/lib/env";
import {
  integrationIds,
  integrations,
  isIntegrationId,
} from "@/lib/integrations";

export const metadata: Metadata = { title: "Integrations" };

const PATH = "/dashboard/integrations";

// Every action re-reads the session instead of trusting a form field, so one
// user can never start or revoke an authorization for another.
async function requireUserId() {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  return session.user.id;
}

async function connectIntegration(formData: FormData) {
  "use server";
  const id = formData.get("id");
  if (!isIntegrationId(id)) throw new Error("Unknown integration");
  const userId = await requireUserId();
  // Connect completes the OAuth exchange and stores the token, then returns the
  // browser here, so this app never handles a code or a refresh token.
  const { url } = await startAuthorization(
    integrations[id].connector,
    { subject: userSubject(userId) },
    // Back to the host the user is signed in on, if the platform reported it.
    {
      callbackUrl: `${returnOrigin((await headers()).get("origin"), getEnv())}${PATH}`,
    },
  );
  redirect(url);
}

async function disconnectIntegration(formData: FormData) {
  "use server";
  const id = formData.get("id");
  if (!isIntegrationId(id)) throw new Error("Unknown integration");
  const userId = await requireUserId();
  await revokeToken(integrations[id].connector, {
    subject: userSubject(userId),
  });
  revalidatePath(PATH);
}

export default async function Page() {
  const userId = await requireUserId();
  const statuses = await readIntegrationStatuses(userId);

  return (
    <>
      <SiteHeader title="Integrations" />
      <div className="@container/integrations flex h-[calc(100svh-var(--header-height))] min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4 md:h-[calc(100svh-var(--header-height)-1rem)] md:gap-6 md:p-6">
        <p className="max-w-prose text-sm text-muted-foreground">
          Connect your own accounts so the assistant can work in them on your
          behalf, including making changes when you ask. Each connection is
          yours alone: access is scoped to your user and can be revoked here at
          any time.
        </p>
        <div className="grid gap-4 @3xl/integrations:grid-cols-2">
          {integrationIds.map((id, index) => {
            const integration = integrations[id];
            const status = statuses[index];
            return (
              <Card
                key={id}
                className={
                  status === "not-configured"
                    ? "bg-muted/30 text-muted-foreground ring-foreground/5"
                    : undefined
                }
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <IntegrationIcon id={id} />
                    {integration.name}
                  </CardTitle>
                  <CardDescription className="line-clamp-3 min-h-[3lh]">
                    {integration.description}
                  </CardDescription>
                  <CardAction>
                    <Badge
                      variant={
                        status === "connected"
                          ? "default"
                          : status === "disconnected"
                            ? "outline"
                            : "secondary"
                      }
                    >
                      {status === "connected"
                        ? "Connected"
                        : status === "disconnected"
                          ? "Not connected"
                          : "Not configured"}
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="mt-auto min-h-8">
                  {status !== "not-configured" && (
                    <form
                      action={
                        status === "connected"
                          ? disconnectIntegration
                          : connectIntegration
                      }
                    >
                      <input type="hidden" name="id" value={id} />
                      <Button
                        type="submit"
                        variant={status === "connected" ? "outline" : "default"}
                        size="sm"
                      >
                        {status === "connected" ? "Disconnect" : "Connect"}
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </>
  );
}
