import { stripVTControlCharacters } from "node:util";

export interface MarketplaceResource {
  name?: string;
  project?: string;
  dashboard?: string;
}

// Vercel owns the browser flow. Replace only its known receipt lines, leaving
// authorization URLs, prompts, warnings and unknown output in the terminal.
export function marketplaceOutput(write: (data: string) => void) {
  const resource: MarketplaceResource = {};
  let partial = "";
  let timer: NodeJS.Timeout | undefined;
  let connecting = false;
  function clearStatus() {
    if (connecting) write("\r\u001B[2K");
    connecting = false;
  }

  function flush() {
    clearStatus();
    if (timer) clearTimeout(timer);
    if (partial) write(partial);
    partial = "";
  }

  function receive(raw: string) {
    clearStatus();
    const text = stripVTControlCharacters(raw).trim().replace(/^>\s*/, "");
    const provisioned =
      /^Success! (?:Neon|Stripe) successfully provisioned: ([\w.-]+)$/i.exec(
        text,
      );
    if (provisioned) {
      resource.name = provisioned[1];
      return;
    }
    const connected = /^([\w.-]+) successfully connected to ([\w.-]+)$/.exec(
      text,
    );
    if (connected) {
      resource.name = connected[1];
      resource.project = connected[2];
      return;
    }
    const dashboard = /^Dashboard:\s+(https:\/\/vercel\.com\/[\w./-]+)$/.exec(
      text,
    );
    if (dashboard) {
      resource.dashboard = dashboard[1];
      return;
    }
    if (
      /^Guide: Run `vercel integration guide (neon|stripe)` for getting started guides and code snippets\.?$/i.test(
        text,
      )
    )
      return;
    const installing = /^Installing (Neon|Stripe) by .+ under [\w.-]+$/i.exec(
      text,
    );
    if (installing) {
      connecting = true;
      write(`   Connecting ${installing[1]}…`);
      return;
    }
    write(raw);
  }

  return {
    resource,
    flush,
    data(chunk: string) {
      if (timer) clearTimeout(timer);
      partial += chunk;
      let i = partial.indexOf("\n");
      while (i >= 0) {
        receive(partial.slice(0, i + 1));
        partial = partial.slice(i + 1);
        i = partial.indexOf("\n");
      }
      // A prompt doesn't end in a newline. Never wait for a reply to show it.
      if (partial) timer = setTimeout(flush, 32);
    },
  };
}
