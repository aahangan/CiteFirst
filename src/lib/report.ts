// Public per-state summaries of recent OSHA enforcement, for the indexable /osha-citations pages.
import { unstable_cache } from "next/cache";
import { standardName } from "@/engine/osha";
import { getLeads } from "./cases";
import { type Lead, STATES } from "./geo";
import { safety } from "@/verticals/safety";

export const REPORT_DAYS = 30;

/** "New York" → "new-york". */
export const stateSlug = (code: string) => STATES[code].toLowerCase().replace(/[^a-z]+/g, "-");
const BY_SLUG = new Map(Object.keys(STATES).map((code) => [stateSlug(code), code]));
export const stateFromSlug = (slug: string) => BY_SLUG.get(slug);

/** "Lockout/tagout" → "lockout-tagout". */
export const topicSlug = (name: string) => name.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Distinct named standards cited in a case. */
export const leadTopics = (l: Lead) => [...new Set(l.notes.map((n) => standardName(n.split(" · ")[0])).filter((t): t is string => !!t))];

/** "Injury and illness prevention program (IIPP)" → "injury and illness prevention program (IIPP)" for use mid-sentence. */
export const lowerTopic = (name: string) => name.replace(/^[^(]+/, (m) => m.toLowerCase());

/** Topic pages need this many cited employers to be worth indexing. */
export const MIN_TOPIC_CASES = 3;

export type Tally = { name: string; count: number };

const tally = (names: (string | undefined)[], top: number): Tally[] => {
  const counts = new Map<string, number>();
  for (const n of names) if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, top);
};

export type StateReport = {
  state: string;
  /** Largest penalties first. */
  biggest: Lead[];
  /** Open inspections, hottest first. */
  openCases: Lead[];
  cited: number;
  open: number;
  penalties: number;
  /** Cited standards, counted once per employer. */
  standards: Tally[];
  cities: Tally[];
  industries: Tally[];
  fatalities: number;
};

export function summarize(state: string, leads: Lead[]): StateReport {
  const cited = leads.filter((l) => l.kind === "citation");
  return {
    state,
    biggest: [...cited].sort((a, b) => b.penalty - a.penalty).slice(0, 10),
    openCases: leads.filter((l) => l.kind === "inspection").slice(0, 5),
    cited: cited.length,
    open: leads.length - cited.length,
    penalties: cited.reduce((s, l) => s + l.penalty, 0),
    standards: tally(cited.flatMap(leadTopics), 8),
    cities: tally(leads.map((l) => l.city), 8),
    industries: tally(leads.map((l) => l.industry), 6),
    fatalities: leads.filter((l) => l.categories.includes("fatality")).length,
  };
}

export type TopicReport = StateReport & { topic: string };

/** Topic reports for every standard cited on at least MIN_TOPIC_CASES of these employers, by slug. */
export function topicReports(state: string, leads: Lead[]): Record<string, TopicReport> {
  const byTopic = new Map<string, { topic: string; leads: Lead[] }>();
  for (const l of leads) {
    if (l.kind !== "citation") continue;
    for (const t of leadTopics(l)) {
      const entry = byTopic.get(topicSlug(t)) ?? { topic: t, leads: [] };
      entry.leads.push(l);
      byTopic.set(topicSlug(t), entry);
    }
  }
  const out: Record<string, TopicReport> = {};
  for (const [slug, { topic, leads: ls }] of byTopic) if (ls.length >= MIN_TOPIC_CASES) out[slug] = { ...summarize(state, ls), topic };
  return out;
}

// Redis bandwidth is metered: each state's cases are read once per cache window for its page and all
// its topic pages, and every state once for the national figures, instead of once per page view.
const CACHE = { revalidate: 21600 };

const stateBundle = unstable_cache(
  async (state: string) => {
    const leads = await getLeads(safety, { areas: [state], days: REPORT_DAYS });
    return { report: summarize(state, leads), topics: topicReports(state, leads) };
  },
  ["state-bundle-v1"],
  CACHE,
);

export const stateReport = async (state: string): Promise<StateReport> => (await stateBundle(state)).report;

/** A state's cited employers for one standard ("fall-protection"), or null if too few. */
export const topicReport = async (state: string, slug: string): Promise<TopicReport | null> => (await stateBundle(state)).topics[slug] ?? null;

export type NationalSummary = {
  /** Case counts per state. */
  counts: Record<string, { cited: number; total: number }>;
  /** Topic slugs with enough cited employers for a page, per state. */
  topics: Record<string, string[]>;
  open: number;
  cited: number;
  penalties: number;
  /** A few leads for the homepage preview. */
  samples: Lead[];
};

export const nationalSummary = unstable_cache(
  async (): Promise<NationalSummary> => {
    const leads = await getLeads(safety, { areas: [], days: REPORT_DAYS });
    const cited = leads.filter((l) => l.kind === "citation");
    const counts: NationalSummary["counts"] = {};
    for (const l of leads) {
      const c = (counts[l.state] ??= { cited: 0, total: 0 });
      c.total++;
      if (l.kind === "citation") c.cited++;
    }
    const topics: NationalSummary["topics"] = {};
    for (const [state, ls] of Map.groupBy(leads, (l) => l.state)) topics[state] = Object.keys(topicReports(state, ls));
    return {
      counts,
      topics,
      open: leads.length - cited.length,
      cited: cited.length,
      penalties: cited.reduce((s, l) => s + l.penalty, 0),
      samples: [...cited.slice(0, 2), ...leads.filter((l) => l.kind === "inspection").slice(0, 1)],
    };
  },
  ["national-summary-v1"],
  CACHE,
);
