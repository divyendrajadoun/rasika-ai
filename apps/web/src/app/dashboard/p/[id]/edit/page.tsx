import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HandEditor } from "@/components/dashboard/hand-editor";
import { requireUser } from "@/lib/auth";
import { ACTIVE_STATUSES, getProject } from "@/lib/projects";

export const metadata: Metadata = { title: "Edit by hand", robots: { index: false } };
export const dynamic = "force-dynamic";

function Note({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-xl p-6">
      <p className="text-muted">{children}</p>
      <Link className="mt-4 inline-block underline" href={`/dashboard/p/${id}`}>
        Back to the reel
      </Link>
    </main>
  );
}

export default async function HandEditPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const data = await getProject(user.id, id);
  if (!data) notFound();
  const { project, assets, job, transcript, plan } = data;
  if (job && ACTIVE_STATUSES.has(job.status))
    return <Note id={id}>The reel is rendering. Open the editor again when it is ready.</Note>;
  const design = plan?.plan as { elements?: unknown; style?: unknown } | undefined;
  if (!plan || !design?.style || !Array.isArray(design.elements))
    return <Note id={id}>This kind of reel cannot be edited by hand yet.</Note>;
  if (project.styleOptions.source === "shoot")
    return <Note id={id}>An AI Studio Shoot can&apos;t be edited this way. Make a new shoot instead.</Note>;
  // the render draws the plan over the newest take (worker `source`), so the editor plays that one
  const source = assets
    .filter((a) => a.kind === "source_video")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const images = assets
    .filter((a) => a.kind === "image")
    .sort((a, b) => (a.meta.order ?? 0) - (b.meta.order ?? 0))
    .map((a, i) => ({
      id: a.id,
      url: a.url,
      label: a.meta.label || `Photo ${i + 1}`,
      width: Number(a.meta.width) || undefined,
      height: Number(a.meta.height) || undefined,
    }));
  return (
    <HandEditor
      projectId={id}
      title={project.title}
      version={plan.version}
      plan={plan.plan as Record<string, unknown>}
      words={transcript?.words ?? []}
      video={source?.url}
      images={images}
    />
  );
}
