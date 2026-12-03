import { cronAuthorized } from "@/lib/cron";
import { siteUrl } from "@/lib/leads";
import { runLifecycle } from "@/lib/lifecycle";

// Daily: trial check-in, ending-soon and ended emails (src/lib/lifecycle.ts). ?dryRun=1 lists who's due.
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
  return Response.json(await runLifecycle(siteUrl(req), { dryRun }));
}
