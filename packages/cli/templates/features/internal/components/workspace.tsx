import { SiteHeader } from "@/components/site-header";

export function WorkspacePage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <SiteHeader title={title} />
      <main className="mx-auto w-full max-w-4xl space-y-8 px-5 py-8 sm:px-8 sm:py-12">
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">
          {description}
        </p>
        {children}
      </main>
    </>
  );
}
