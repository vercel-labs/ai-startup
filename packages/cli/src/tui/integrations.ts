import {
  connectionIds,
  connections,
  defaultConnectionIds,
} from "../catalog/connections.ts";
import { type EveItem, eveCatalog } from "../catalog/eve.ts";
import type { CreateStage } from "./layout.ts";
import { spinner, warn } from "./output.ts";
import { integrationPreviews } from "./previews.ts";
import { multiselect } from "./prompt.ts";

export async function pickIntegrations(
  existing?: { connections: string[]; eve: string[] },
  flow?: readonly CreateStage[],
) {
  const stage = existing ? undefined : "Integrations";
  const more = "view-more";
  const back = "back";
  let picks = existing ? [] : [...defaultConnectionIds];
  let additions: string[] = [];
  let catalog: EveItem[] | undefined;
  while (true) {
    const ids = await multiselect<string>({
      stage,
      flow,
      message: "Assistant integrations",
      initialValues: picks,
      options: [
        ...connectionIds.map((id) => {
          const item = connections[id];
          if (!item) throw new Error(`Unknown connection ${id}`);
          return {
            value: id,
            label: item.name,
            disabled:
              existing?.connections.includes(id) ||
              existing?.eve.includes(`connection/${id}`)
                ? "added"
                : undefined,
            preview: integrationPreviews[id],
            hint:
              item.description +
              (item.byoOAuth ? " Requires your own OAuth client." : ""),
          };
        }),
        {
          value: more,
          label: "View more…",
          action: true,
          hint: "Browse and search all Eve connections, channels and extensions online. Eve installs these directly into the agent. They can use shared credentials and do not add dashboard rows.",
        },
      ],
    });
    picks = ids.filter((id) => id !== more);
    const services = [...(existing?.connections ?? []), ...picks];
    additions = additions.filter(
      (id) => !services.some((service) => id === `connection/${service}`),
    );
    if (!ids.includes(more)) return { connections: picks, eve: additions };
    if (!catalog) {
      const loading = spinner("Loading the Eve registry", true);
      try {
        catalog = await eveCatalog();
      } catch (error) {
        loading.stop("Eve registry unavailable", "failure");
        warn(String(error), "Keep your current picks or try View more again.");
        continue;
      }
      loading.stop("Loaded Eve registry");
    }
    const eve = await multiselect({
      stage,
      flow,
      message: "Eve connections, channels and extensions",
      searchable: true,
      backValue: back,
      initialValues: additions,
      maxVisible: 8,
      options: catalog.map((item) => ({
        value: item.id,
        label: item.name,
        group: item.id,
        hint: [
          item.description,
          item.env.length ? `Environment: ${item.env.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join(" "),
        disabled:
          existing?.eve.includes(item.id) ||
          services.some((id) => item.id === `connection/${id}`)
            ? "added"
            : undefined,
      })),
    });
    additions = eve.filter((id) => id !== back);
    if (!eve.includes(back)) return { connections: picks, eve: additions };
  }
}
