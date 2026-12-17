import type { CSSProperties } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { ScheduleCacheProvider } from "@/components/schedule-cache";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getAuth } from "@/lib/auth";
import { readSubscription } from "@/lib/billing/subscription";

// The single gate for everything under /dashboard. Never trust the proxy's
// cookie-presence check for authorization. The sidebar shell lives here rather
// than in the page so every dashboard route shares one account menu, and the
// tooltip provider is required by the sidebar's collapsed state.
export default async function DashboardLayout({
  children,
}: LayoutProps<"/dashboard">) {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  // The paywall: a signed-in user without a chosen plan picks one first. Free
  // counts, so this only ever fires until the first choice is stored.
  if (!(await readSubscription(session.user.id))) redirect("/plans");

  return (
    <TooltipProvider>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "calc(var(--spacing) * 72)",
            "--header-height": "calc(var(--spacing) * 12)",
          } as CSSProperties
        }
      >
        <AppSidebar
          variant="inset"
          user={{
            name: session.user.name,
            email: session.user.email,
            image: session.user.image,
          }}
        />
        <SidebarInset>
          <ScheduleCacheProvider accountId={session.user.id}>
            {children}
          </ScheduleCacheProvider>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
