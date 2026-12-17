import { notFound } from "next/navigation";
import { DocsPage, metadataFor } from "../guide";
import { guides } from "../sections";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return guides.slice(1).map(({ slug }) => ({ slug }));
}

async function getGuide(params: Props["params"]) {
  const { slug } = await params;
  return guides.find((guide) => guide.slug === slug) ?? notFound();
}

export async function generateMetadata({ params }: Props) {
  return metadataFor(await getGuide(params));
}

export default async function GuidePage({ params }: Props) {
  return <DocsPage guide={await getGuide(params)} />;
}
