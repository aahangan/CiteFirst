// Builds follow-ups for first emails that were delivered and haven't been followed up yet: a short
// in-thread note citing 2 OSHA cases near the firm that were published after the first email.
// Output: outreach/followups.csv (email, firm, thread_id, subject, body). Nothing is sent from here.
//
//   OUTREACH_MAILING_ADDRESS="..." npx tsx --env-file-if-exists=.env.local scripts/outreach-followups.mts [--skip a@x.com,b@y.com] [--since YYYY-MM-DD]
// --skip takes addresses that replied or opted out, so they get no follow-up.
// --round 2 drafts the last, shorter note (an ask for advice) to firms whose first follow-up went out
//   7+ days ago with no reply. Anyone marked replied, opted-out or bounced in sent-log.csv is never included.
// --since overrides "published after the first email" with a fixed date (for testing on an old snapshot).
// The subject column is left empty: send as "Re: <the thread's original subject>", read from Gmail.
import { readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { getLeads } from "../src/lib/cases";
import type { Lead } from "../src/engine/schema";
import { safety } from "../src/verticals/safety";
import { stateSlug } from "../src/lib/report";
import { areaName, csvCell, describe, parseCsv, pickLeads, regionOf, SENDER, stateName } from "./outreach-lib.mjs";

const MAILING_ADDRESS = process.env.OUTREACH_MAILING_ADDRESS ?? "[YOUR MAILING ADDRESS]";
const DIR = "outreach";
/** Prospect list file → state, matching how the lists are named. */
const FILE_STATES: Record<string, string> = {
  texas: "TX", florida: "FL", california: "CA", newyork: "NY", pennsylvania: "PA", illinois: "IL", ohio: "OH",
  michigan: "MI", massachusetts: "MA", newjersey: "NJ", northcarolina: "NC", virginia: "VA",
  georgia: "GA", colorado: "CO", wisconsin: "WI", missouri: "MO", louisiana: "LA",
  tennessee: "TN", indiana: "IN", arizona: "AZ", minnesota: "MN", alabama: "AL",
  oklahoma: "OK", kentucky: "KY", southcarolina: "SC", connecticut: "CT", maryland: "MD",
  washington: "WA", oregon: "OR", kansas: "KS", iowa: "IA", utah: "UT",
  nevada: "NV", nebraska: "NE", mississippi: "MS", westvirginia: "WV", newmexico: "NM", california2: "CA", texas2: "TX",
  florida2: "FL", newyork2: "NY", pennsylvania2: "PA", illinois2: "IL", ohio2: "OH",
  washington2: "WA", michigan2: "MI", minnesota2: "MN", northcarolina2: "NC", massachusetts2: "MA",
};

const args = process.argv.slice(2);
const skipArg = args[args.indexOf("--skip") + 1];
const skip = new Set(args.includes("--skip") && skipArg ? skipArg.split(",").map((s) => s.trim().toLowerCase()) : []);
const since = args.includes("--since") ? args[args.indexOf("--since") + 1] : undefined;
const round = args.includes("--round") ? Number(args[args.indexOf("--round") + 1]) : 1;

// Every firm we know, with the state its list belongs to.
const firms = new Map<string, { row: Record<string, string>; state: string }>();
// Lists the marketing agent writes are named auto-<state>-<YYYYMMDD>-prospects.csv, e.g. auto-tx-20261204-prospects.csv.
for (const file of readdirSync(DIR).filter((f) => /^([a-z]+\d*|auto-[a-z]{2}-\d{8})-prospects\.csv$/.test(f))) {
  const auto = file.match(/^auto-([a-z]{2})-/);
  const state = auto ? auto[1].toUpperCase() : FILE_STATES[file.replace("-prospects.csv", "")];
  if (!state) continue;
  for (const row of parseCsv(readFileSync(join(DIR, file), "utf8"))) if (row.email) firms.set(row.email.toLowerCase(), { row, state });
}

const log = parseCsv(readFileSync(join(DIR, "sent-log.csv"), "utf8"));
const followedUp = new Set(log.filter((r) => /follow-up/i.test(r.notes)).map((r) => r.email.toLowerCase()));
// Any reply, opt-out or bounce on any row stops all further follow-ups to that address.
const stopped = new Set(log.filter((r) => ["replied", "opted-out", "bounced"].includes(r.status)).map((r) => r.email.toLowerCase()));
const daysAgo = (d: string) => (Date.now() - Date.parse(`${d}T12:00:00Z`)) / 86_400_000;
const lastWhen = (d: string) =>
  daysAgo(d) < 6 ? `${new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}` : "week";

if (round === 2) {
  const second = new Set(log.filter((r) => /follow-up 2/i.test(r.notes)).map((r) => r.email.toLowerCase()));
  const out2 = [["email", "firm", "thread_id", "subject", "body"]];
  for (const r of log.filter((r) => r.status === "sent" && /follow-up 1/i.test(r.notes) && r.thread_id && daysAgo(r.sent_on) >= 7)) {
    const email = r.email.toLowerCase();
    if (second.has(email) || stopped.has(email) || skip.has(email)) continue;
    const known = firms.get(email);
    const row = known?.row ?? { firm: r.company, contact_name: "" };
    const name = row.firm.replace(/\s*\(.*?\)\s*/g, " ").trim().replace(/,?\s+(P?LLC|Inc\.?|L\.L\.C\.)$/i, "").trim();
    const given = row.contact_name ? row.contact_name.split(/[ (]/)[0] : "";
    const first = /^[A-Z]\.?$/i.test(given) ? "" : given;
    const weekly = known ? `https://${SENDER.site}/osha-citations/${stateSlug(known.state)}` : `https://${SENDER.site}/osha-citations`;
    const body = [
      first ? `Hi ${first},` : `Hi ${name.replace(/^The /, "")} team,`,
      "",
      "Last note from me on this. Could I ask your advice instead?",
      "",
      "I'm trying to learn how safety firms like yours find new clients. Would a daily list of employers OSHA just cited near you ever be useful, or is that not how work comes in for you? Even a one-line answer would help me a lot.",
      "",
      `If you'd rather talk, call or text me at ${SENDER.phone}. And the free weekly summary for your state is here if it's handy: ${weekly}`,
      "",
      "Thanks,",
      SENDER.name,
      `CiteFirst · ${SENDER.site}`,
      "",
      MAILING_ADDRESS,
      "If you'd rather not hear from me, just reply \"no thanks\" and I won't email again.",
    ].join("\n");
    out2.push([r.email, r.company, r.thread_id, "", body]);
  }
  writeFileSync(join(DIR, "followups2.csv"), out2.map((x) => x.map(csvCell).join(",")).join("\n") + "\n");
  console.log(`Second follow-ups: ${out2.length - 1} → ${join(DIR, "followups2.csv")}`);
  process.exit(0);
}

const firsts = log.filter((r) => r.status === "sent" && r.thread_id && !/follow-up/i.test(r.notes) && !followedUp.has(r.email.toLowerCase()) && !stopped.has(r.email.toLowerCase()) && daysAgo(r.sent_on) >= 5 && !skip.has(r.email.toLowerCase()));

const leadsByState = new Map<string, Lead[]>();
const out = [["email", "firm", "thread_id", "subject", "body"]];
const missing: string[] = [];
for (const sent of firsts) {
  const known = firms.get(sent.email.toLowerCase());
  if (!known) {
    missing.push(sent.email);
    continue;
  }
  const { row, state } = known;
  if (!leadsByState.has(state)) leadsByState.set(state, await getLeads(safety, { areas: [state], days: 30 }));
  // Only cases published after the first email, so the follow-up brings news.
  const fresh = leadsByState.get(state)!.filter((l) => l.published > (since ?? sent.sent_on));
  if (!fresh.length) continue;
  const { region, inRegion } = pickLeads(fresh, row, state);
  const local = inRegion >= 5;
  // Naming the region means both examples must come from it (pickLeads alone may reach outside for city variety).
  const { picked } = pickLeads(local ? fresh.filter((l) => regionOf(l.city, state) === region) : fresh, row, state);
  const cases = picked.filter((l) => l.kind === "citation").slice(0, 2);
  if (cases.length < 2) cases.push(...picked.filter((l) => !cases.includes(l)).slice(0, 2 - cases.length));
  const where = local ? areaName(region, state) : stateName(state);
  const count = local ? inRegion : fresh.length;
  const name = row.firm.replace(/\s*\(.*?\)\s*/g, " ").trim().replace(/,?\s+(P?LLC|Inc\.?|L\.L\.C\.)$/i, "").trim();
  const given = row.contact_name ? row.contact_name.split(/[ (]/)[0] : "";
  const first = /^[A-Z]\.?$/i.test(given) ? "" : given;
  const body = [
    first ? `Hi ${first},` : `Hi ${name.replace(/^The /, "")} team,`,
    "",
    `Following up on my note from last ${lastWhen(sent.sent_on)}. Since then OSHA has published ${count} more ${count === 1 ? "case" : "cases"} in ${where}, for example:`,
    "",
    ...cases.map((l) => `- ${describe(l)}`),
    "",
    `If you'd like these every morning, reply "yes" and I'll set up a free 14-day trial for ${name}, or tell me which counties you cover. No card needed. Easier to talk? Call or text me at ${SENDER.phone}.`,
    "",
    "Thanks,",
    SENDER.name,
    `CiteFirst · ${SENDER.site}`,
    "",
    MAILING_ADDRESS,
    "If you'd rather not hear from me, just reply \"no thanks\" and I won't email again.",
  ].join("\n");
  out.push([sent.email, sent.company, sent.thread_id, "", body]);
}

writeFileSync(join(DIR, "followups.csv"), out.map((r) => r.map(csvCell).join(",")).join("\n") + "\n");
console.log(`Follow-ups: ${out.length - 1} → ${join(DIR, "followups.csv")} (from ${firsts.length} delivered first emails${skip.size ? `, ${skip.size} skipped` : ""}).`);
if (missing.length) console.log(`Not in any prospect list (no follow-up drafted): ${missing.join(", ")}`);
