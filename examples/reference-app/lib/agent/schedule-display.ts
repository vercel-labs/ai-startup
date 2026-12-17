import type { ScheduleTiming } from "eve/schedules";

export const scheduleExamples = {
  daily: {
    title: "Daily briefing",
    prompt:
      "Every weekday at 9 AM, search the web for the top three AI stories from the last 24 hours and summarize them with source links.",
  },
  weekly: {
    title: "Weekly planning",
    prompt:
      "Every Monday at 8 AM, prepare a weekly planning checklist with space for my top three priorities.",
  },
  once: {
    title: "One-time reminder",
    prompt: "Tomorrow at 2 PM, remind me to follow up on my open tasks.",
  },
};

export function scheduleTitle(name: string) {
  const label = name.replace(/--[\da-f-]{36}$/i, "").replace(/[-_]+/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const days = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function clock(hour: number, minute: number) {
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function cadence(cron: string) {
  const [minute, hour, day, month, weekday] = cron.trim().split(/\s+/);
  if (month === "*" && /^\d+$/.test(hour) && /^\d+$/.test(minute)) {
    const time = clock(Number(hour), Number(minute));
    if (day === "*") {
      if (weekday === "*") return `Daily at ${time}`;
      if (weekday === "1-5") return `Weekdays at ${time}`;
      if (days[Number(weekday)])
        return `Every ${days[Number(weekday)]} at ${time}`;
    } else if (weekday === "*" && /^\d+$/.test(day)) {
      return `Day ${day} of each month at ${time}`;
    }
  }
  if (cron === "0 * * * *") return "Hourly";
  return `Cron · ${cron}`;
}

export function scheduleTiming(expression: ScheduleTiming) {
  if (expression.type === "delay") {
    return `${expression.minutes} minute${expression.minutes === 1 ? "" : "s"} after approval`;
  }
  const zone = expression.timezone ?? "UTC";
  if (expression.type === "cron") {
    const jitter = expression.jitter
      ? ` · Up to ${expression.jitter} min later`
      : "";
    return `${cadence(expression.cron)} · ${zone}${jitter}`;
  }
  // 'at' is wall time in the named zone, independent of the viewer's zone.
  const [date, time] = expression.at.split("T");
  const [hour, minute] = time.split(":").map(Number);
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return `${label} at ${clock(hour, minute)} · ${zone}`;
}
