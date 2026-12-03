import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atomsOfStructure, cellOf, closure, createProofPathIndex, pathOf, proofAddress, prove, proves,
  render, routeOf, structureOf, termKey, walk,
} from "@red-cup-engineering/signgraph/proof-path";
import { site, specializationMorphism } from "@red-cup-engineering/signgraph/site";

const specialization = (subject, object) => ({ subject, predicate: "specialization", object });
const hierarchy = structureOf([
  cellOf("leaf", "is-a", "branch"),
  cellOf("branch", "is-a", "form"),
  cellOf("leaf", "is-a", "another"),
  cellOf("another", "is-a", "form"),
]);
const expectedPath = "form/specialization/library/another/specialization/library/leaf";
const expectedAddress = "ni:///sha-256;aMGcdtB_JyA7HUMgSxTO8PpIv-VcMxPCTNzUd7PQ5FU";

test("a packed reader discovers and independently replays the established v1 address", () => {
  const index = createProofPathIndex([...hierarchy.toReversed(), hierarchy[0]]);
  const result = index.prove("form", "leaf");
  assert.equal(result.path, expectedPath);
  assert.equal(result.address, expectedAddress);
  assert.deepEqual(index.routeOf("form", "leaf"), result.route);
  assert.deepEqual(index.walk(expectedPath), { ok: true });
  assert.equal(index.proofAddress(expectedPath), expectedAddress);
  assert.deepEqual(prove(hierarchy, "form", "leaf"), result);
  assert.equal(proofAddress(hierarchy, expectedPath), expectedAddress);
  assert.equal(index.prove("leaf", "form").ok, false);
  const alternatePath = "form/specialization/library/branch/specialization/library/leaf";
  assert.equal(index.walk(alternatePath).ok, true);
  assert.notEqual(index.proofAddress(alternatePath), expectedAddress);
  const absentHop = "form/specialization/library/leaf";
  assert.equal(index.walk(absentHop).ok, false);
  assert.equal(index.proofAddress(absentHop), null);
  assert.equal(index.walk("form/unknown/library/leaf").ok, false);
  assert.equal(createProofPathIndex(hierarchy.slice(0, 2)).proofAddress(expectedPath), null);
});

test("cell-derived endpoint projection preserves the original SignCell address", () => {
  const source = cellOf("café", "touches", "wood");
  const index = createProofPathIndex(structureOf([source]));
  const result = index.prove(source, "wood");
  assert.deepEqual(result.generators, ["object-projection"]);
  assert.equal(result.address, "ni:///sha-256;WdQcagUsTZfG_QZobtHdfGdC5NF5V9yecqR6YLbiIO0");
  assert.equal(index.walk(result.path).ok, true);
});

test("native site bases expose all generated proof steps at their SignCell addresses", () => {
  const source = cellOf({ bytes: new Uint8Array([1, 2]) }, "touches", ["wood", "grain", 3n]);
  const native = site([source]).base;
  const generators = atomsOfStructure(native);
  const index = createProofPathIndex(native);
  const previous = createProofPathIndex(structureOf([source]));
  assert.equal(index.structureAddress(), previous.structureAddress());
  assert.equal(index.structureAddress(), createProofPathIndex(generators).structureAddress());
  const converse = cellOf(source.object, source.predicate, source.subject);
  for (const [target, kind] of [
    [source.subject, "subject-projection"],
    [source.object, "object-projection"],
    [converse, "converse"],
  ]) {
    const route = index.prove(source, target);
    assert.deepEqual(route.generators, [kind]);
    assert.equal(route.address, previous.prove(source, target).address);
    assert.equal(pathOf(native, source, target), route.path);
  }
  const specialization = site([], [specializationMorphism(source.object, "form")]).base;
  assert.equal(pathOf(specialization, "form", source.object),
    createProofPathIndex(atomsOfStructure(specialization)).prove("form", source.object).path);
  assert.throws(() => atomsOfStructure({ ...native, converse: [{ domain: [1], codomain: [] }] }),
    /requires three coordinates/);
});

test("a native proof cannot use a projection's entity as a specialization predicate", () => {
  const source = cellOf("oak", "touches", "wood");
  const base = site([source], [specializationMorphism("grain", "wood")]).base;
  const raw = createProofPathIndex(atomsOfStructure(base)).prove(source, "grain");
  const native = createProofPathIndex(base);
  assert.equal(raw.ok, true);
  assert.equal(native.prove(source, "grain").ok, false);
  assert.deepEqual(native.walk(raw.path), { ok: false, reason: "native site generator sorts do not compose" });
  assert.equal(native.proofAddress(raw.path), null);
  assert.equal(pathOf(base, source, "grain"), null);
  assert.equal(native.prove(source, "oak").ok, true);
  const projection = native.prove(source, "wood");
  assert.deepEqual(projection.generators, ["object-projection"]);
  assert.equal(native.proofAddress(projection.path), projection.address);
  const specialization = native.prove("wood", "grain");
  assert.deepEqual(specialization.generators, ["specialization"]);
  assert.equal(native.proofAddress(specialization.path), specialization.address);
  assert(!native.closure().some(edge => edge.object === "grain" && Array.isArray(edge.predicate)));
});

test("native identity replay requires a declared and unambiguous endpoint", () => {
  const source = cellOf("oak", "touches", "wood");
  const native = createProofPathIndex(site([source]).base);
  for (const term of [source, "oak", "touches"]) {
    const proof = native.prove(term, term);
    assert.equal(proof.ok, true);
    assert.deepEqual(proof.generators, []);
    assert.equal(native.proofAddress(proof.path), proof.address);
    assert.equal(createProofPathIndex(site([]).base).proofAddress(proof.path), null);
  }
  assert.equal(native.prove("undeclared", "undeclared").ok, false);
  assert.equal(native.proofAddress("undeclared"), null);
  // The same written path has an identity at two different sorts in this site.
  const ambiguous = createProofPathIndex(site([source, cellOf("oak", "wood", "leaf")]).base);
  assert.equal(ambiguous.prove("wood", "wood").ok, false);
  assert.equal(ambiguous.proofAddress("wood"), null);
  assert.equal(ambiguous.prove(source, "wood").ok, true);
});

test("a specialization generator supplies identities for its predicate endpoints", () => {
  const context = site([], [specializationMorphism("species", "genus")]);
  const index = createProofPathIndex(context.base);
  assert.equal(index.prove("genus", "species").ok, true);
  assert.equal(index.prove("genus", "genus").ok, true);
  assert.equal(index.prove("species", "species").ok, true);
});

test("a triple-shaped entity cannot act as the original SignCell after projection", () => {
  const native = cellOf("a", "p", "b");
  const entity = { subject: "a", predicate: "p", object: "b" };
  const source = cellOf("root", "uses", entity);
  const base = site([source, native]).base;
  const raw = createProofPathIndex(atomsOfStructure(base)).prove(source, "b");
  const index = createProofPathIndex(base);
  assert.equal(raw.ok, true);
  assert.equal(index.prove(source, "b").ok, false);
  assert.equal(index.proofAddress(raw.path), null);
  assert.equal(index.prove(source, "root").ok, true);
});

test("stored native generator endpoints must follow their SignCell coordinate moves", () => {
  const base = site([cellOf("a", "p", "b")]).base;
  for (const [field, codomain] of [
    ["subjectProjection", "b"], ["objectProjection", "a"], ["converse", ["b", "other", "a"]],
  ]) {
    const forged = { ...base, [field]: [{ ...base[field][0], codomain }] };
    assert.throws(() => createProofPathIndex(forged), /codomain differs from its SignCell coordinate/);
  }
});

test("SignCell-shaped opaque site endpoints retain their original evidence fields", () => {
  const a = { ...cellOf("a", "p", "b"), for: ["first"] };
  const b = { ...cellOf("a", "p", "b"), for: ["second"] };
  const first = cellOf("one", "cites", a), second = cellOf("two", "cites", b);
  const native = createProofPathIndex(site([first, second]).base);
  const firstPath = native.prove(first, a), secondPath = native.prove(second, b);
  assert.equal(firstPath.ok, true);
  assert.equal(secondPath.ok, true);
  assert.equal(native.prove(first, b).ok, false);
  assert.equal(native.prove(second, a).ok, false);
  for (const path of [firstPath, secondPath]) {
    assert.equal(render(path.route), path.path);
    assert.equal(native.proofAddress(path.path), path.address);
  }
});

test("an index receives a one-shot source and owns both its input and route readout", () => {
  const leaf = { label: "original", bytes: new Uint8Array([1, 2]) };
  const root = { label: "root" };
  const edge = specialization(root, leaf);
  const source = [edge];
  const index = createProofPathIndex((function* () { yield* source; })());
  const first = index.prove(root, leaf);
  assert.equal(first.ok, true);
  first.route.steps[0].node.bytes[0] = 99;
  root.label = "mutated";
  leaf.bytes[0] = 7;
  edge.object = "replacement";
  source.length = 0;
  assert.equal(index.proofAddress(first.path), first.address);
  const second = index.prove({ label: "root" }, { label: "original", bytes: new Uint8Array([1, 2]) });
  assert.deepEqual(second, first);
  assert.equal(index.prove(root, leaf).ok, false);
});

test("literal and structured aliases cannot earn a route or a replay address", () => {
  const structured = { label: "node" };
  const alias = termKey(structured);
  const source = [specialization("root", structured)];
  const good = createProofPathIndex(source).prove("root", structured);
  assert.equal(good.ok, true);
  assert.equal(routeOf(source, "root", alias), null);
  assert.equal(proves([], structured, alias), false);

  const collision = [...source, specialization("root", alias)];
  const index = createProofPathIndex(collision);
  assert.equal(index.routeOf("root", structured), null);
  assert.equal(index.prove("root", structured).ok, false);
  assert.deepEqual(index.walk(good.path), { ok: false, reason: "ambiguous structured/literal term identity" });
  assert.equal(index.proofAddress(good.path), null);
  assert.equal(walk(collision, good.path).ok, false);
  assert.equal(proofAddress(collision, good.path), null);
  assert.equal(prove(collision, "root", structured).ok, false);
  assert.deepEqual(closure(collision), []);
});

test("cell-to-generator projection retains a literal collision for proof admission", () => {
  const structured = { label: "node" };
  const alias = termKey(structured);
  const source = structureOf([cellOf(structured, "is-a", "root"), cellOf(alias, "is-a", "root")]);
  const original = createProofPathIndex([specialization("root", structured)]).prove("root", structured);
  assert.equal(source.length, 2);
  assert.equal(createProofPathIndex(source).proofAddress(original.path), null);
});

test("opaque structured endpoints keep fields beyond the SignCell coordinates", () => {
  const original = { subject: "s", predicate: "p", object: "o", label: "original" };
  const other = { ...original, label: "unrelated" };
  const graph = createProofPathIndex([specialization("root", original)]);
  assert.notEqual(termKey(original), termKey(other));
  assert.equal(graph.prove("root", original).ok, true);
  assert.equal(graph.prove("root", other).ok, false);
});

test("closure retains nonempty cycles and deterministic generator order", () => {
  const source = [specialization("a", "b"), specialization("b", "a")];
  const result = createProofPathIndex(source).closure();
  assert.deepEqual(result, closure(source));
  assert.deepEqual(result.map(({ subject, predicate, object }) => [subject, predicate, object]), [
    ["a", "specialization", "b"],
    ["b", "specialization", "a"],
    ["a", ["specialization", "specialization"], "a"],
    ["b", ["specialization", "specialization"], "b"],
  ]);
});
