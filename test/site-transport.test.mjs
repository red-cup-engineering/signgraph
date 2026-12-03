import assert from "node:assert/strict";
import test from "node:test";
import { cell, knowledgeReading } from "@red-cup-engineering/signcell";
import { step } from "@red-cup-engineering/signchain/rules";
import { freeSite, presentSite, site, specializationMorphism, transportRules } from "@red-cup-engineering/signgraph/site";
import { freePresheaf, posit, presentPresheaf } from "@red-cup-engineering/signgraph/valuation";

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
