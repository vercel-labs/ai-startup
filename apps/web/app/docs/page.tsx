import { DocsPage, metadataFor } from "./guide";
import { guides } from "./sections";

export const metadata = metadataFor(guides[0]);

export default function Overview() {
  return <DocsPage guide={guides[0]} />;
}
