// Delivery agent: walks each free trial through check-in, ending-soon and ended emails, once each,
// and tells the admins who got what. Runs daily from /api/cron/lifecycle.
import { type Account, accountVertical, isAdmin, listAccounts } from "./accounts";
import { alert } from "./alerts";
import { BRAND, PLAN } from "./brand";
import { db } from "./db";
import { escapeHtml, layout, sendEmail } from "./email";
import { describeAreas } from "./geo";

const DAY = 24 * 60 * 60 * 1000;
export const PHONE = process.env.SALES_PHONE ?? "(916) 270-7353";

export type Stage = "checkin" | "ending" | "ended";

/** Which lifecycle email (if any) is due for this account now. Each stage is sent at most once. */
export function dueStage(a: Account, now = Date.now()): Stage | null {
  if (a.status !== "pilot" || !a.pilotEndsAt) return null;
  const left = a.pilotEndsAt - now;
  if (left <= 0) return now - a.pilotEndsAt < 3 * DAY ? "ended" : null;
  if (left <= 3 * DAY) return "ending";
  if (now - a.createdAt >= 3 * DAY) return "checkin";
  return null;
}

const leadsSent = (a: Account) => Object.keys(a.sent ?? {}).length;

export function lifecycleEmail(a: Account, stage: Stage, site: string) {
  const area = describeAreas(a.areas, 4);
  const noun = accountVertical(a).noun.plural;
  const n = leadsSent(a);
  const login = `${site}/login`;
  const sig = `Aahan Gandhi\n${BRAND.name} · ${BRAND.domain} · ${PHONE}`;
  const copy: Record<Stage, { subject: string; paras: string[]; cta: string }> = {
    checkin: {
      subject: `Quick check-in on your ${BRAND.name} trial`,
      paras: [
        `Hi ${a.company} team,`,
        n
          ? `You've had ${n} OSHA ${noun} from ${area} so far. Has any of them turned into a conversation?`
          : `OSHA has been quiet in ${area} since you started, so you may not have had a lead email yet. Your dashboard still has every recent case there.`,
        "Two tips from consultants who get work from this: call within a day or two of the email, and open with the specific standard they were cited for, not a general pitch.",
        `If something would make it more useful (more states, a different type of case, fewer emails), reply and tell me, or call or text me at ${PHONE}. I read every reply.`,
      ],
      cta: "Open my dashboard",
    },
    ending: {
      subject: `Your ${BRAND.name} trial ends ${new Date(a.pilotEndsAt!).toLocaleDateString("en-US", { weekday: "long", timeZone: "America/New_York" })}`,
      paras: [
        `Hi ${a.company} team,`,
        `Your free trial for ${area} ends in a few days${n ? `, after ${n} OSHA ${noun}` : ""}.`,
        `To keep the morning emails coming, reply "keep it" and I'll set you up at ${PLAN.base}/month, cancel anytime. If the price or the leads aren't right for you, tell me why; I'd rather know.`,
        `Prefer to talk it through? Call or text me at ${PHONE}, or reply with a good time and I'll call you.`,
      ],
      cta: "See today's cases",
    },
    ended: {
      subject: `Your ${BRAND.name} trial has ended`,
      paras: [
        `Hi ${a.company} team,`,
        `Your free trial for ${area} ended, so the morning emails have stopped.`,
        `If you want them back, reply "keep it" and I'll switch you on at ${PLAN.base}/month. If it wasn't a fit, one line on why would help me a lot.`,
        `Or call or text me at ${PHONE}.`,
      ],
      cta: "Log in",
    },
  };
  const c = copy[stage];
  const html = layout(`
    ${c.paras.map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
    <p><a href="${login}" style="display:inline-block;background:#ea580c;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600">${c.cta}</a></p>
    <p>${escapeHtml(sig).replaceAll("\n", "<br>")}</p>`);
  const text = [...c.paras, `${c.cta}: ${login}`, sig].join("\n\n");
  return { subject: c.subject, html, text };
}

export async function runLifecycle(site: string, opts: { dryRun?: boolean } = {}) {
  const sent: { email: string; company: string; stage: Stage; leads: number }[] = [];
  for (const a of await listAccounts()) {
    if (isAdmin(a)) continue;
    const stage = dueStage(a);
    if (!stage) continue;
    if (opts.dryRun) {
      if (!(await db.get(`life:${a.id}:${stage}`))) sent.push({ email: a.email, company: a.company, stage, leads: leadsSent(a) });
      continue;
    }
    // Later stages make earlier ones moot: a trial that's ending never gets the check-in afterwards.
    if (!(await db.claim(`life:${a.id}:${stage}`, String(Date.now())))) continue;
    if (stage !== "checkin") await db.claim(`life:${a.id}:checkin`, "skipped");
    if (stage === "ended") await db.claim(`life:${a.id}:ending`, "skipped");
    const e = lifecycleEmail(a, stage, site);
    await sendEmail(a.email, e.subject, e.html, { replyTo: process.env.ADMIN_REPLY_TO, text: e.text });
    sent.push({ email: a.email, company: a.company, stage, leads: leadsSent(a) });
  }
  if (sent.length && !opts.dryRun) await alert(`lifecycle:${new Date().toISOString().slice(0, 10)}`, `Trial emails sent: ${sent.length}`, { sent });
  return { sent };
}
