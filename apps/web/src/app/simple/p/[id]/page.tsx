import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getEditor, getProject } from "@/lib/projects";
import { ReelView } from "@/components/simple/reel-view";
import { T } from "@/components/simple/lang";

export const metadata: Metadata = { title: "Your reel", robots: { index: false } };
export const dynamic = "force-dynamic";

/** One reel in Simple mode: making it (a checklist), then the reel with share and three fixes. */
export default async function SimpleReel({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("/simple");
  const { id } = await params;
  const data = await getProject(user.id, id);
  if (!data) notFound();
  const { project, assets, job, transcript, plan } = data;
  const studio = `/mode/studio?next=${encodeURIComponent(`/dashboard/p/${project.id}`)}`;

  if (project.status === "draft")
    return (
      <div className="sm-wrap">
        <h1 className="sm-h1">
          <T en="This reel isn't made yet" hi="यह रील अभी बनी नहीं है" />
        </h1>
        <p className="sm-sub">
          <T
            en="Start again with the same video, or finish it in Studio."
            hi="उसी वीडियो से फिर शुरू करें, या स्टूडियो में पूरा करें।"
          />
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/simple/new" className="sm-btn">
            <T en="Make a new reel" hi="नई रील बनाएँ" />
          </Link>
          <a
            href={`/mode/studio?next=${encodeURIComponent(`/dashboard/new?project=${project.id}`)}`}
            className="sm-btn sm-btn-ghost"
          >
            <T en="Finish in Studio" hi="स्टूडियो में पूरा करें" />
          </a>
        </div>
      </div>
    );

  const latest = (kind: string) =>
    assets
      .filter((a) => a.kind === kind)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const output = latest("output_1080");
  const share = latest("output_720");
  const source = latest("source_video");
  const thumb = project.thumbnailAssetId
    ? assets.find((a) => a.id === project.thumbnailAssetId)
    : latest("thumbnail");
  const brief = project.styleOptions.source === "brief";
  // an AI Studio Shoot is shot whole by the AI: no take to fix word by word, nothing to re-design
  const shoot = project.styleOptions.source === "shoot";
  const editor = brief || shoot ? null : await getEditor(project.id, assets);
  const status = job?.status ?? project.status;

  return (
    <ReelView
      projectId={project.id}
      title={project.title}
      studioHref={studio}
      fromTopic={brief}
      shoot={shoot}
      initial={{
        status,
        progress: job?.progress ?? 0,
        message: job?.message ?? "",
        updatedAt: job?.updatedAt?.toISOString() ?? null,
      }}
      attempt={source || brief || project.styleOptions.source === "clips" ? job?.id : undefined}
      output={output?.url ?? null}
      share={share?.url ?? null}
      poster={thumb?.url ?? null}
      planVersion={plan?.version ?? 0}
      editable={Boolean(plan) && !shoot}
      changesLeft={Math.max(0, 10 - data.changesUsed)}
      editor={editor}
      studioSound={Boolean(project.styleOptions.studioSound)}
      captions={
        plan && transcript && !shoot
          ? { version: transcript.version, words: transcript.words }
          : undefined
      }
    />
  );
}
