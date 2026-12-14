import { redirect } from "next/navigation";

// /dashboard is an entry point, not a screen. The layout has already validated
// the session, so an authenticated visitor lands on the assistant.
export default function DashboardPage() {
  redirect("/dashboard/agent");
}
