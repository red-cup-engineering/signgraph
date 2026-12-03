/**
 * SignGraph — valuations over a site: which evidence each cell of the site carries.
 *
 * A valuation is a SignCell cell set whose triples are cells of a site. The
 * knowledge-least valuation is the empty set (every cell told nothing); two
 * valuations join cellwise by knowledge join (SignCell merge), and order
 * cellwise by the knowledge order. Positing a valuation over its site gives
 * the presheaf settlement reads: the site with a trace of valuations, seeded
 * with the posited one. The sheaf is a valuation taken as the global section.
 */
import { cell, cellAt, cellSet, knowledgeReading, mergeCellSets, tripleKey } from "@red-cup-engineering/signcell";
import { readSourceRecord } from "@red-cup-engineering/semiotic-content-address-system";
import { knowledgeLeq } from "@red-cup-engineering/signchain/bilattice";
import { knowledgeLeqReading } from "@red-cup-engineering/metrologic/four";
import { admitSite, freeSite, site as siteOf } from "./site.mjs";

/** The cell a valuation carries at a triple: its telling there, or the triple told nothing. */
export function evidenceAt(valuation, at) {
  const found = cellAt(valuation, at);
  return found ?? cell(at.subject, at.predicate, at.object);
}

/** The same evidence at every cell of a site. */
export const valuationOfEvidence = (site, evidence) => cellSet(site.cells.map((at) => cell(at.subject, at.predicate, at.object, evidence)));

/** The knowledge-least valuation: nothing told anywhere. */
export const knowledgeLeastValuation = () => cellSet();

/** Cellwise knowledge join of two valuations. */
export const valuationKnowledgeJoin = mergeCellSets;

function knowledgeBelow(left, right, cells = [...left, ...right]) {
  return cells.every(at => {
    const before = evidenceAt(left, at), after = evidenceAt(right, at);
    return knowledgeLeqReading(knowledgeReading(before), knowledgeReading(after))
      && knowledgeLeq(before, after);
  });
}

/** Compare each admitted cell's FOUR reading and both exact witness lanes. */
export function valuationLeqKnowledge(left, right, cells) {
  return knowledgeBelow(cellSet(left), cellSet(right), cells);
}

/** Whether the valuations have the same readings and testimony at every cell. */
export function sameValuation(left, right) {
  const before = cellSet(left), after = cellSet(right);
  return knowledgeBelow(before, after) && knowledgeBelow(after, before);
}

/** Posit a valuation over its site: the presheaf with the valuation as its first trace.
 *  Refuses a valuation carrying a cell outside the site. */
export function posit(input, valuation) {
  const site = admitSite(input);
  const admitted = cellSet(valuation);
  if (admitted.length > 0) {
    // Membership is the same canonical triple coincidence that constructs a
    // site. Index once instead of re-encoding its cells for every telling;
    // the admitted evidence, including untold cells and written values, stays
    // in the original SignCell set below.
    const members = new Set(site.cells.map(tripleKey));
    if (admitted.some((told) => !members.has(tripleKey(told)))) throw new TypeError("posit: the valuation tells a cell outside its site");
  }
  return Object.freeze({ kind: "signgraph.presheaf", site, traces: Object.freeze([admitted]) });
}

/** A presheaf's latest valuation. */
export const lastValuation = (presheaf) => presheaf.traces[presheaf.traces.length - 1];

/** Extend a presheaf by a valuation over the SAME base site.
 * Reuse the existing posit admission: without it, subsequent traces could
 * introduce arbitrary cells from another site and fabricate a global section.
 * A new context/site needs an explicit base-change, not a silent append. */
export function withTrace(presheaf, valuation) {
  if (presheaf?.kind !== "signgraph.presheaf" || !Array.isArray(presheaf.traces) || presheaf.traces.length === 0)
    throw new TypeError("withTrace requires an existing posited presheaf");
  const next = posit(presheaf.site, valuation);
  return Object.freeze({ ...presheaf, traces: Object.freeze([...presheaf.traces, next.traces[0]]) });
}

/** The presheaf of a valuation over the site its own cells generate. */
export const presheafOfValuation = (valuation) => posit(siteOf(valuation), valuation);

/** A valuation taken as a global section. */
export const sheafOfValuation = (section) => Object.freeze({ kind: "signgraph.sheaf", section: cellSet(section) });

/** A presheaf's stored presentation: its site's generators and its posited valuation. */
export const presentPresheaf = (presheaf) => Object.freeze({ kind: "signgraph.presheaf", cells: presheaf.site.cells, specializations: presheaf.site.specializations, valuation: presheaf.traces[0] });

/** The presheaf back from its presentation. */
export function freePresheaf(presentation) {
  const source = readSourceRecord(presentation, "signgraph presheaf presentation");
  return posit(freeSite(source), source.valuation);
}
