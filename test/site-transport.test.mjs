import assert from "node:assert/strict";
import test from "node:test";
import { cell, knowledgeReading } from "@red-cup-engineering/signcell";
import { step } from "@red-cup-engineering/signchain/rules";
import { admitSite, cohere, freeSite, presentSite, site, specializationMorphism, transportRules } from "@red-cup-engineering/signgraph/site";
import { admitPresheaf, freePresheaf, lastValuation, posit, presentPresheaf, sameValuation, valuationKnowledgeJoin, valuationLeqKnowledge, withTrace } from "@red-cup-engineering/signgraph/valuation";
import { decodeCanonical, encodeCanonical } from "@red-cup-engineering/semiotic-content-address-system";

test("native and decoded presheaves admit every historical trace over their site", () => {
  const seed = cell(new Uint8Array([17]), "observed", 9_007_199_254_740_993n);
  const latest = cell(seed.subject, seed.predicate, seed.object, { for: ["observation"] });
  const initial = posit(site([seed]), [seed]);
  const native = withTrace(initial, [latest]);
  const detached = decodeCanonical(encodeCanonical(native));
  assert.equal(admitPresheaf(native), native);
  assert.deepEqual(encodeCanonical(admitPresheaf(detached)), encodeCanonical(native));
  assert.equal(knowledgeReading(lastValuation(detached)[0]), "potential");
  assert.deepEqual(encodeCanonical(presentPresheaf(detached)), encodeCanonical(presentPresheaf(initial)));

  const foreign = cell({ 0: 17 }, seed.predicate, seed.object);
  const forged = { ...detached, traces: [[foreign], ...detached.traces.slice(1)] };
  for (const read of [admitPresheaf, lastValuation, presentPresheaf, value => withTrace(value, [latest])]) {
    assert.throws(() => read(forged), /outside its site/);
  }

  let reads = 0;
  const traces = [...detached.traces];
  Object.defineProperty(traces, "0", { get() { reads++; return []; } });
  assert.throws(() => withTrace({ ...detached, traces }, [latest]), /inert own data/);
  assert.equal(reads, 0);
});

function transport(subject, specialized, general = "general") {
  const narrow = cell(subject, specialized, "target", { for: ["sighting"] });
  const broad = cell(subject, general, "target", { against: ["denial"] });
  const value = site([narrow, broad], [specializationMorphism(specialized, general)]);
  return { rules: transportRules(value), cells: [narrow, broad] };
}

test("specialization transports evidence across exact integer coordinates", () => {
  const narrow = { ordinal: 9_007_199_254_740_993n };
  const { rules, cells } = transport(1n, narrow);
  assert.equal(rules.length, 2);
  assert.equal(new Set(rules.map(rule => rule.name)).size, 2);
  assert.deepEqual(step(rules, cells).map(knowledgeReading), ["stable", "stable"]);
  const reconstructed = transport(1, { ordinal: 9_007_199_254_740_993n });
  assert.deepEqual(reconstructed.rules.map(rule => rule.name), rules.map(rule => rule.name));
  const distinct = transport(1, { ordinal: 9_007_199_254_740_994n });
  assert(rules.every((rule, index) => rule.name !== distinct.rules[index].name));
});

test("existing names remain available to persisted derivations", () => {
  const names = [
    'specialization-for:[1,"specialized","general","target"]',
    'specialization-against:[1,"general","specialized","target"]',
  ];
  assert.deepEqual(transport(1, "specialized").rules.map(rule => rule.name), names);
  assert.deepEqual(transport(1n, "specialized").rules.map(rule => rule.name), names);
});

test("byte terms and their JSON-shaped records receive distinct transport names", () => {
  const bytes = { data: new Uint8Array([1, 2]) };
  const record = { data: { 0: 1, 1: 2 } };
  const { rules: byteRules } = transport(bytes, "specialized");
  const { rules: recordRules } = transport(record, "specialized");
  assert.equal(new Set([...byteRules, ...recordRules].map(rule => rule.name)).size, 4);
  assert.deepEqual(
    transport({ data: new Uint8Array([1, 2]) }, "specialized").rules.map(rule => rule.name),
    byteRules.map(rule => rule.name),
  );
  assert.equal(recordRules[0].name, 'specialization-for:[{"data":{"0":1,"1":2}},"specialized","general","target"]');
});

test("stored sites and presheaves reconstruct only from inert generators", () => {
  const observed = cell("subject", "predicate", "object", { for: ["observation"] });
  const base = site([observed], [specializationMorphism("predicate", "general")]);
  const presheaf = posit(base, [observed]);
  assert.deepEqual(freeSite(presentSite(base)), base);
  assert.deepEqual(freePresheaf(presentPresheaf(presheaf)), presheaf);

  let reads = 0;
  const cells = { get cells() { reads++; return base.cells; } };
  const valuation = { ...presentSite(base), get valuation() { reads++; return [observed]; } };
  assert.throws(() => freeSite(cells), /inert own data/);
  assert.throws(() => freePresheaf(valuation), /inert own data/);
  assert.equal(reads, 0);
});


test("site transport and posit replay the original generators before reading derived fields", () => {
  const observed = cell(new Uint8Array([5]), "specific", "target", { for: ["observation"] });
  const target = cell(observed.subject, "general", observed.object);
  const relation = specializationMorphism("specific", "general");
  const generated = site([observed, target], [relation]);
  const stored = decodeCanonical(encodeCanonical(generated));

  assert.equal(admitSite(generated), generated);
  generated.entities[0][0] = 9;
  generated.base.subjectProjection[0].codomain[0] = 9;
  assert.deepEqual(encodeCanonical(generated), encodeCanonical(stored));
  assert.deepEqual(encodeCanonical(posit(stored, [observed])), encodeCanonical(posit(generated, [observed])));
  assert.deepEqual(encodeCanonical(transportRules(stored)), encodeCanonical(transportRules(generated)));

  const unrelated = site([observed, target]);
  const forged = { ...unrelated, base: stored.base };
  assert.throws(() => transportRules(forged), /differs from its native generators/);
  assert.throws(() => posit(forged, []), /differs from its native generators/);
  assert.throws(() => admitSite({ ...stored, entities: [] }), /differs from its native generators/);

  let calls = 0;
  const lazy = { ...stored, base: { ...stored.base, get specialization() { calls++; return [relation]; } } };
  assert.throws(() => transportRules(lazy), /inert string-keyed data/);
  assert.equal(calls, 0);
});


test("valuation order accounts for written readings as well as exact testimony", () => {
  const specific = (evidence = {}) => cell("oak", "specific", "target", evidence);
  const unknown = specific({ for: ["retained"], value: "unknown" });
  const held = specific({ for: ["retained"] });
  const presumed = specific({ value: "held" });
  const denied = specific({ value: "denied" });

  assert.equal(valuationLeqKnowledge([unknown], [held]), true);
  assert.equal(valuationLeqKnowledge([held], [unknown]), false);
  assert.equal(sameValuation([unknown], [held]), false);
  assert.equal(valuationLeqKnowledge([], [presumed]), true);
  assert.equal(valuationLeqKnowledge([presumed], []), false);
  assert.equal(sameValuation([specific()], []), true);
  assert.equal(valuationLeqKnowledge([held], [presumed]), false);

  const joined = valuationKnowledgeJoin([held], [denied]);
  assert.equal(valuationLeqKnowledge([held], joined), true);
  assert.equal(valuationLeqKnowledge([denied], joined), true);
  assert.equal(sameValuation([held, denied], joined), true);
  assert.equal(valuationLeqKnowledge([held, denied], [held]), false);
  assert.equal(valuationLeqKnowledge([held], [unknown], [cell("elsewhere", "specific", "target")]), true);
});


test("record insertion order does not change transport witnesses on replay", () => {
  const subject = [{ long: 1, z: { two: 2, a: 3 }, a: 4 }];
  const other = [{ a: 4, z: { a: 3, two: 2 }, long: 1 }];
  const { rules, cells } = transport(subject, "specific");
  const ordered = transport(other, "specific").rules;
  const base = site(cells, [specializationMorphism("specific", "general")]);
  const restored = transportRules(decodeCanonical(encodeCanonical(base)));

  assert.equal(rules[0].name, 'specialization-for:[[{"a":4,"z":{"a":3,"two":2},"long":1}],"specific","general","target"]');
  assert.deepEqual(encodeCanonical(ordered), encodeCanonical(rules));
  assert.deepEqual(encodeCanonical(restored), encodeCanonical(rules));
  assert.deepEqual(encodeCanonical(step(rules, cells)), encodeCanonical(step(restored, cells)));
});


test("transport receives coherent residues only when their closed base replays", () => {
  const observed = cell("oak", "specific", "target", { for: ["observation"] });
  const generic = cell("oak", "general", "target");
  const base = site([observed, generic], [
    specializationMorphism("specific", "intermediate"),
    specializationMorphism("intermediate", "general"),
  ]);
  const coherent = cohere(base).residue;
  assert.equal(coherent.base.specialization.length, 3);
  const expected = encodeCanonical(transportRules(base));
  assert.deepEqual(encodeCanonical(transportRules(coherent)), expected);
  assert.deepEqual(encodeCanonical(transportRules(decodeCanonical(encodeCanonical(coherent)))), expected);

  const forged = { ...coherent, base: { ...coherent.base, specialization: [
    ...coherent.base.specialization, specializationMorphism("general", "specific"),
  ] } };
  assert.throws(() => transportRules(forged), /differs from its native generators/);
});
