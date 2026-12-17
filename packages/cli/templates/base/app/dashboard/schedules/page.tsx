import type { Metadata } from "next";
import { ScheduleList } from "@/components/schedule-list";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = { title: "Schedules" };

export default function SchedulesPage() {
  return (
    <>
      <SiteHeader title="Schedules" />
      <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-8 md:py-12">
        <ScheduleList />
      </div>
    </>
  );
}
