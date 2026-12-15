import assert from "node:assert/strict";
import test from "node:test";
import { readPerformedCellularCover, transportPerformedSemioverseClaim } from "@red-cup-engineering/signgraph/mark-gluing";

// A detached readout of three performed occurrences and their strict intervals.
// It exercises coordinate membership, not authentication or source generation.
function threeOccurrenceReadout() {
  const ids = ["a", "b", "c"];
  const originalSourceId = ids[0], continuedSourceId = ids[2];
  return {
    kind: "signgraph.performedHeadObservationShadow.v1",
    originalSourceId, continuedSourceId,
    kinematic: {
      points: [[0, 1], [0, 2], [1, 2]].map(([lowerEventIndex, upperEventIndex]) =>
        ({ lowerEventIndex, upperEventIndex })),
      sequencing: [{ parent: 0, child: 2 }],
    },
    semioverse: {
      kind: "signgraph.performedSemioverseIncidence.v1",
      originalSourceId, continuedSourceId, sourceEventIds: ids,
      claimEntries: ids.flatMap((firstOccurrenceId, i) => ids.map((secondOccurrenceId, j) => ({
        claimIndex: i * ids.length + j,
        firstOccurrenceIndex: i, secondOccurrenceIndex: j,
        firstOccurrenceId, secondOccurrenceId,
        // Coarse claim addresses intentionally do not identify the original pairs.
        claimAddress: "one-observed-claim",
      }))),
    },
  };
}

const patch = (pointIndex, coveredClaimIndices = [], selectedClaimIndices = []) =>
  ({ pointIndex, coveredClaimIndices, selectedClaimIndices });

test("empty domains do not admit backward or unrelated kinematic charts", () => {
  const shadow = threeOccurrenceReadout();
  const complete = patch(0, [0, 1, 3, 4], [1]);
  for (const locus of [1, 2]) {
    assert.throws(() => readPerformedCellularCover(shadow, 0, [complete, patch(locus)]),
      /requires original kinematic endpoint sequencing/);
  }
});

test("empty domains on identity and forward charts remain legal and cover nothing", () => {
  const shadow = threeOccurrenceReadout();
  const result = readPerformedCellularCover(shadow, 2, [patch(0), patch(2)]);
  assert.equal(result.complete, false);
  assert.equal(result.compatible, true);
  assert.equal(result.globalSection, null);
  assert.equal(result.uncovered.length, 9);
});

test("forward transport retains source occurrences but does not introduce a reverse arrow", () => {
  const shadow = threeOccurrenceReadout();
  const pair = transportPerformedSemioverseClaim(shadow, 0, 2, 1);
  assert.deepEqual([pair.firstOccurrenceId, pair.secondOccurrenceId], ["a", "b"]);
  assert.throws(() => transportPerformedSemioverseClaim(shadow, 2, 0, 1),
    /requires original kinematic endpoint sequencing/);
});

test("a complete source cover distinguishes selections despite identical observed addresses", () => {
  const shadow = threeOccurrenceReadout();
  const complement = [2, 5, 6, 7, 8];
  const r = readPerformedCellularCover(shadow, 2, [
    patch(0, [0, 1, 3, 4], [1]), patch(2, complement, [8]),
  ]);
  assert.equal(r.status, "glued-conditional-section");
  assert.deepEqual(r.globalSection.map(x => [x.claimIndex, x.firstOccurrenceId, x.secondOccurrenceId]),
    [[1, "a", "b"], [8, "c", "c"]]);
  const conflict = readPerformedCellularCover(shadow, 2, [
    patch(0, [1], [1]), patch(2, [0, 1, 2, 3, 4, 5, 6, 7, 8], [0]),
  ]);
  assert.equal(conflict.complete, true);
  assert.equal(conflict.compatible, false);
  assert.equal(conflict.globalSection, null);
  assert.deepEqual(conflict.incompatibleOverlaps.map(x => x.claimIndex), [1]);
});
