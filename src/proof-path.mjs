import {
  coincides, exactCarrier, readSourceArray, readSourceRecord, semanticId, utf8Bytes,
} from "@red-cup-engineering/semiotic-content-address-system";
import {
  address, hasTriple, admitTriple, cell, converse,
} from "@red-cup-engineering/signcell";
import {
  createGraph, distances,
} from "@red-cup-engineering/metrologic/models/graphs/directed-multigraph";

/** Proof paths over predication. */

const EDGE_TYPES = Object.freeze(["specialization", "converse", "subject-projection", "object-projection"]);

const isLiteralTerm = term => typeof term === "string";
function termKey(term) {
  if (isLiteralTerm(term)) return term.normalize("NFC");
  if (hasTriple(term)) {
    try {
      return address(admitTriple(term));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }
  return semanticId(term);
}
const cellOf = (subject, predicate, object) => cell(subject, predicate, object);

const byteDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
const sanitizeSegment = text => text === "" ? "~e" : Array.from(utf8Bytes(text), (byte, index) => {
  const character = String.fromCharCode(byte);
  return /^[A-Za-z0-9._-]$/u.test(character) && !(index === 0 && character === ".") &&
    !(index === 1 && text === "..") ? character : `~${byte.toString(16).padStart(2, "0")}`;
}).join("");

function desanitizeSegment(segmentText) {
  if (segmentText === "~e") return "";
  const bytes = [];
  for (const token of segmentText.match(/~[0-9a-fA-F]{2}|./gsu) ?? []) {
    if (token.length === 3 && token.startsWith("~")) bytes.push(Number.parseInt(token.slice(1), 16));
    else bytes.push(...utf8Bytes(token));
  }
  return byteDecoder.decode(Uint8Array.from(bytes));
}

const segment = term => sanitizeSegment(termKey(term));

function decodeSegment(text) {
  const decoded = desanitizeSegment(text);
  return sanitizeSegment(decoded) === text ? decoded : null;
}

const render = ({ root, rootKey, steps }) => [
  rootKey === undefined ? segment(root) : sanitizeSegment(rootKey),
  ...steps.flatMap(({ kind, node, nodeKey }) =>
    [kind, "library", nodeKey === undefined ? segment(node) : sanitizeSegment(nodeKey)]),
].join("/");

function parsePath(path) {
  if (typeof path !== "string") return null;
  const [root, ...hops] = path.split("/");
  const rootKey = decodeSegment(root);
  if (rootKey === null || hops.length % 3 !== 0) return null;
  const steps = [];
  for (let index = 0; index < hops.length; index += 3) {
    const [kind, delimiter, node] = hops.slice(index, index + 3);
    const nodeKey = decodeSegment(node);
    if (delimiter !== "library" || !EDGE_TYPES.includes(kind) || nodeKey === null) return null;
    steps.push(Object.freeze({ kind, nodeKey }));
  }
  return Object.freeze({ rootKey, steps: Object.freeze(steps) });
}

const targetKeyOf = path => path.steps.at(-1)?.nodeKey ?? path.rootKey;

const edgeKey = (from, kind, to) => JSON.stringify([from, kind, to]);
const canonicalEdgeKey = (from, kind, to) => edgeKey(from, EDGE_TYPES.indexOf(kind), to);

const atom = (subject, predicate, object) => Object.freeze({ subject, predicate, object });

const siteFields = Object.freeze({
  specialization: "specialization",
  converse: "converse",
  "subject-projection": "subjectProjection",
  "object-projection": "objectProjection",
});

function siteCell(tuple) {
  const coordinates = readSourceArray(tuple, "site generator cell", 3);
  if (coordinates.length !== 3) throw new TypeError("site generator cell requires three coordinates");
  const [subject, predicate, object] = coordinates;
  return admitTriple({ subject, predicate, object });
}

function atomsOfSiteBase(base) {
  return exactCarrier(EDGE_TYPES.flatMap(kind =>
    readSourceArray(base[siteFields[kind]], `site ${kind} generators`).map(edge => {
      const source = readSourceRecord(edge, `site ${kind} generator`);
      if (!Object.hasOwn(source, "domain") || !Object.hasOwn(source, "codomain"))
        throw new TypeError(`site ${kind} generator requires domain and codomain`);
      const { domain, codomain } = source;
      if (kind === "specialization") return atom(domain, kind, codomain);
      const from = siteCell(domain);
      const to = kind === "converse" ? siteCell(codomain) : codomain;
      const correct = kind === "converse" ? address(converse(from)) === address(to)
        : coincides(kind === "subject-projection" ? from.subject : from.object, to);
      if (!correct) throw new TypeError(`site ${kind} codomain differs from its SignCell coordinate`);
      return atom(from, kind, to);
    })));
}

/** Project cell transformations to graph edges. Specialization points from general to specific. */
function structureOf(cells, { specializationPredicate } = {}) {
  const specialization = termKey(specializationPredicate ?? "is-a");
  const edges = new Map();
  for (const { subject, predicate, object } of cells) {
    let candidates;
    if (termKey(predicate) === specialization) {
      candidates = [atom(object, "specialization", subject)];
    } else {
      const node = cellOf(subject, predicate, object);
      candidates = [atom(node, "converse", converse(node)), atom(node, "subject-projection", subject), atom(node, "object-projection", object)];
    }
    for (const edge of candidates) {
      const key = JSON.stringify([
        termKey(edge.subject), isLiteralTerm(edge.subject),
        edge.predicate, termKey(edge.object), isLiteralTerm(edge.object),
      ]);
      if (!edges.has(key)) edges.set(key, edge);
    }
  }
  return Object.freeze([...edges.values()]);
}

const isSiteBase = structure => structure != null &&
  Object.getOwnPropertyDescriptor(structure, "kind")?.value === "signgraph.base";

function atomsOfStructure(structure) {
  if (isSiteBase(structure))
    return atomsOfSiteBase(readSourceRecord(structure, "proof path structure"));
  const edges = [];
  for (const kind of EDGE_TYPES) {
    if (!Array.isArray(structure[kind])) continue;
    for (const edge of structure[kind]) {
      if (edge && typeof edge === "object" && "domain" in edge && "codomain" in edge) {
        edges.push(atom(edge.domain, kind, edge.codomain));
      }
    }
  }
  return Object.freeze(edges);
}

function structureAddressOf(original) {
  const term = (key, value) => isLiteralTerm(value) ? key : { address: key };
  const edges = original.map(({ from, kind, to, atom: { subject, object } }) => [
    term(from, subject), kind, term(to, object),
  ]);
  return semanticId({ kind: "semiotic-content.generator-structure", version: 1, edges });
}

function graphOf(original) {
  const edges = original.map(({ fromNode, kind, toNode }, data) => ({ from: fromNode, kind, to: toNode, data }));
  const graph = createGraph({ edges });
  const reverse = createGraph({ edges: edges.map(({ from, to }) => ({ from: to, to: from })) });
  return { graph, reverse, original };
}

function shortestEdges({ graph, original }, start, distancesToEnd, requireEdge = false) {
  if (!distancesToEnd.has(start)) return null;
  const result = [];
  let node = start;
  if (requireEdge && distancesToEnd.get(start) === 0) {
    const returning = graph.outgoing(start).filter(({ to }) => distancesToEnd.has(to));
    const first = returning.reduce((best, edge) => !best || distancesToEnd.get(edge.to) < distancesToEnd.get(best.to) ? edge : best, null);
    if (!first) return null;
    result.push(original[first.data]);
    node = first.to;
  }

  while (distancesToEnd.get(node) > 0) {
    const next = graph.outgoing(node).find(({ to }) => distancesToEnd.get(to) === distancesToEnd.get(node) - 1);
    result.push(original[next.data]);
    node = next.to;
  }
  return result;
}

const accepted = Object.freeze({ ok: true });
const refused = reason => Object.freeze({ ok: false, reason });
const noProof = Object.freeze({ ok: false, route: null, generators: Object.freeze([]), path: null, address: null });

const generatorSorts = kind => kind === "specialization" ? ["predicate", "predicate"]
  : ["cell", kind === "converse" ? "cell" : "entity"];
const graphNode = (key, sort = "") => `${sort}:${key}`;
const opaqueTermKey = term => isLiteralTerm(term) ? termKey(term) : semanticId(term);
const generatorTermKey = (term, sort) => sort === undefined || sort === "cell" ? termKey(term) : opaqueTermKey(term);

function indexProofEdges(atoms, base) {
  const siteBase = base !== undefined;
  const types = new Map(), sorts = new Map(), edges = new Set(), canonical = new Map();
  const identities = new Map();
  function addIdentity(key, term, sort) {
    if (!identities.has(key)) identities.set(key, new Map());
    const literal = isLiteralTerm(term);
    identities.get(key).set(`${sort}:${literal}`, { sort, literal });
  }
  let ambiguous = false;
  for (const sourceAtom of atoms) {
    const { subject, predicate: kind, object } = sourceAtom;
    if (!EDGE_TYPES.includes(kind)) throw new TypeError(`unknown proof edge ${JSON.stringify(kind)}`);
    const [fromSort, toSort] = siteBase ? generatorSorts(kind) : [];
    const from = generatorTermKey(subject, fromSort), to = generatorTermKey(object, toSort);
    if (!from.isWellFormed() || !to.isWellFormed()) throw new TypeError("proof path requires well-formed Unicode keys");
    for (const [key, term, sort] of [[from, subject, fromSort], [to, object, toSort]]) {
      const literal = isLiteralTerm(term);
      if (types.has(key) && types.get(key) !== literal) ambiguous = true;
      types.set(key, literal);
      if (siteBase) {
        if (!sorts.has(key)) sorts.set(key, new Set());
        sorts.get(key).add(sort);
        addIdentity(key, term, sort);
      }
    }
    edges.add(edgeKey(from, kind, to));
    const key = canonicalEdgeKey(from, kind, to);
    if (!canonical.has(key)) canonical.set(key, {
      from, kind, to, key, atom: sourceAtom, fromNode: graphNode(from, fromSort), toNode: graphNode(to, toSort),
    });
  }
  if (siteBase && Object.hasOwn(base, "objects")) {
    for (const object of readSourceArray(base.objects, "site base objects")) {
      const source = readSourceRecord(object, "site base object");
      if ((source.sort !== "entity" && source.sort !== "predicate") || !Object.hasOwn(source, "term"))
        throw new TypeError("site base object requires an entity or predicate sort and a term");
      addIdentity(opaqueTermKey(source.term), source.term, source.sort);
    }
  }
  const original = [...canonical.keys()].sort().map(key => canonical.get(key));
  let topology, structure;
  const readTopology = () => topology ??= graphOf(original);
  const readStructureAddress = () => structure ??= structureAddressOf(original);

  const conflictsWithSource = (key, term) => types.has(key) && types.get(key) !== isLiteralTerm(term);
  const identityAt = (key) => {
    const declarations = identities.get(key);
    return declarations?.size === 1 ? declarations.values().next().value : null;
  };

  function identityRoute(root, target) {
    const possible = new Set();
    for (const key of [termKey(root), opaqueTermKey(root)]) {
      const identity = identityAt(key);
      if (identity === null || !key.isWellFormed()) continue;
      const { sort, literal } = identity;
      if (literal === isLiteralTerm(root) && literal === isLiteralTerm(target) &&
          key === generatorTermKey(target, sort) && key === generatorTermKey(root, sort)) possible.add(key);
    }
    if (possible.size !== 1) return null;
    const key = possible.keys().next().value;
    return Object.freeze({ root, ...(key !== termKey(root) ? { rootKey: key } : {}), steps: Object.freeze([]) });
  }

  function locations(term) {
    const key = termKey(term);
    if (!siteBase) return [{ key }];
    const opaque = opaqueTermKey(term);
    const candidates = [];
    if (sorts.get(key)?.has("cell")) candidates.push({ key, sort: "cell" });
    for (const sort of sorts.get(opaque) ?? []) {
      if (sort !== "cell") candidates.push({ key: opaque, sort });
    }
    return candidates.length > 0 ? candidates : [{ key }];
  }

  function route(root, target) {
    if (ambiguous) return null;
    if (siteBase) {
      const identity = identityRoute(root, target);
      if (identity !== null) return identity;
    }
    const starts = locations(root).filter(({ key }) => key.isWellFormed() && !conflictsWithSource(key, root));
    const ends = locations(target).filter(({ key }) => key.isWellFormed() && !conflictsWithSource(key, target));
    let best;
    for (const end of ends) {
      const to = graphNode(end.key, end.sort);
      let distance;
      for (const start of starts) {
        const from = graphNode(start.key, start.sort);
        if (start.key === end.key && isLiteralTerm(root) !== isLiteralTerm(target)) continue;
        if (siteBase && from === to) continue;
        if (from !== to) distance ??= distances(readTopology().reverse, to);
        const path = from === to ? [] : shortestEdges(readTopology(), from, distance);
        if (path === null) continue;
        const key = JSON.stringify(path.map(edge => edge.key));
        if (!best || path.length < best.path.length || (path.length === best.path.length && key < best.key))
          best = { key, path, rootKey: start.key };
      }
    }
    if (!best) return null;
    const { path, rootKey } = best;
    return Object.freeze({
      root,
      ...(siteBase && rootKey !== termKey(root) ? { rootKey } : {}),
      steps: Object.freeze(path.map(({ kind, to, atom: { object } }) => Object.freeze({
        kind, node: object, ...(siteBase && to !== termKey(object) ? { nodeKey: to } : {}),
      }))),
    });
  }

  function walkPath(path) {
    const parsed = parsePath(path);
    if (!parsed) return refused("malformed or noncanonical proof path");
    if (ambiguous) return refused("ambiguous structured/literal term identity");
    if (siteBase && parsed.steps.length === 0)
      return identityAt(parsed.rootKey) === null ? refused("native site identity requires one declared endpoint sort") : accepted;
    let current = parsed.rootKey;
    let priorSort;
    for (const { kind, nodeKey } of parsed.steps) {
      if (!edges.has(edgeKey(current, kind, nodeKey))) {
        return refused(`no ${kind} edge from ${current} to ${nodeKey}`);
      }
      if (siteBase) {
        const [fromSort, toSort] = generatorSorts(kind);
        if (priorSort !== undefined && fromSort !== priorSort)
          return refused("native site generator sorts do not compose");
        priorSort = toSort;
      }
      current = nodeKey;
    }
    return accepted;
  }

  function addressOfPath(path) {
    if (!walkPath(path).ok) return null;
    const parsed = parsePath(path);
    const identity = siteBase && parsed.steps.length === 0 ? identityAt(parsed.rootKey) : null;
    return semanticId({ kind: "semiotic-content.proof-path", version: 1, structure: readStructureAddress(), path,
      ...(identity !== null ? { identity } : {}),
    });
  }

  function proveRoute(root, target) {
    const found = route(root, target);
    if (!found) return noProof;
    const path = render(found), address = addressOfPath(path);
    if (address === null) return noProof;
    return Object.freeze({
      ok: true, route: found, generators: Object.freeze(found.steps.map(step => step.kind)), path, address,
    });
  }

  function readClosure() {
    if (ambiguous) return Object.freeze([]);
    const index = readTopology(), paths = [];
    for (const { id } of index.graph.nodes()) {
      const distance = distances(index.reverse, id);
      for (const from of distance.keys()) {
        const path = shortestEdges(index, from, distance, true);
        if (path) paths.push({ path, key: JSON.stringify(path.map(edge => edge.key)) });
      }
    }
    paths.sort((left, right) => left.path.length - right.path.length ||
      (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
    return Object.freeze(paths.map(({ path }) => path.length === 1 ? path[0].atom
      : atom(path[0].atom.subject, Object.freeze(path.map(edge => edge.kind)), path.at(-1).atom.object)));
  }

  return {
    routeOf: route, walk: walkPath, proofAddress: addressOfPath, prove: proveRoute,
    closure: readClosure, structureAddress: readStructureAddress,
  };
}

/**
 * Receive generator atoms or a native site base for route discovery and address replay.
 * The reader owns its source snapshot. Route discovery still performs a search
 * per target, while replay uses the admitted hops without searching the graph.
 */
export function createProofPathIndex(input) {
  const base = isSiteBase(input) ? readSourceRecord(input, "proof path structure") : undefined;
  const source = base ? atomsOfSiteBase(base) : exactCarrier([...input]);
  const index = indexProofEdges(source, base);
  return Object.freeze({
    ...index,
    routeOf: (root, target) => index.routeOf(exactCarrier(root), exactCarrier(target)),
    prove: (root, target) => index.prove(exactCarrier(root), exactCarrier(target)),
  });
}

const readProofEdges = atoms => indexProofEdges(Array.isArray(atoms) ? atoms : [...atoms]);
const routeOf = (atoms, root, target) => readProofEdges(atoms).routeOf(root, target);
const structureAddress = atoms => readProofEdges(atoms).structureAddress();
const closure = atoms => readProofEdges(atoms).closure();
const proves = (atoms, root, target) => routeOf(atoms, root, target) !== null;
const walk = (atoms, path) => readProofEdges(atoms).walk(path);
const proofAddress = (atoms, path) => readProofEdges(atoms).proofAddress(path);
const prove = (atoms, root, target) => readProofEdges(atoms).prove(root, target);

const pathOf = (structure, root, target) => (isSiteBase(structure)
  ? createProofPathIndex(structure).prove(root, target)
  : prove(atomsOfStructure(structure), root, target)).path;
const pathOfStructure = pathOf;

const split = text => String(text).split("/").filter(Boolean);
const segments = parts => (Array.isArray(parts) ? parts : [parts]).map(part => sanitizeSegment(String(part)));

function typedPath(root, parts, type) {
  const extension = String(type ?? "").trim().replace(/^\.+/u, "");
  if (!parts.length || !extension) throw new TypeError("typed path requires a term and an extension");
  const path = [root, ...parts, `${parts.at(-1)}.${extension}`].filter(Boolean).join("/");
  const absolute = path.startsWith("/");
  const normalized = [];
  for (const part of split(path)) {
    if (part === ".") continue;
    if (part !== "..") normalized.push(part);
    else if (normalized.length && normalized.at(-1) !== "..") normalized.pop();
    else if (!absolute) normalized.push(part);
  }
  return (absolute ? "/" : "") + normalized.join("/") || ".";
}

const proofPathAddress = (root, term, type) => typedPath(root, segments(Array.isArray(term) ? term : split(term).map(part => part.trim()).filter(Boolean)), type);
const logPath = (root, term) => proofPathAddress(root, term, "jsonl");
const addressNested = (root, parts, type) => typedPath(root, segments(parts), type);
const termOfNested = (root, path) => split(path.startsWith(root) ? path.slice(root.length) : path).slice(0, -1).map(desanitizeSegment);
const termOf = (root, path) => termOfNested(root, path).join("/");
const composeTerm = (namespace, parts = []) => segments([namespace, ...(Array.isArray(parts) ? parts : [parts])]).join("/");
function decomposeTerm(term) {
  const [namespace = "", ...parts] = split(term).map(desanitizeSegment);
  return Object.freeze({ namespace, parts: Object.freeze(parts) });
}
const namespaceOf = term => decomposeTerm(term).namespace;
const withinNamespace = (term, namespace) => split(term)[0] === sanitizeSegment(String(namespace));

export {
  EDGE_TYPES as MORPHISM_KEYS, proofPathAddress, addressNested, atomsOfStructure, cellOf, closure,
  composeTerm, decomposeTerm, desanitizeSegment, isLiteralTerm, logPath, namespaceOf, parsePath,
  pathOf, pathOfStructure, proofAddress, prove, proves, render, routeOf, sanitizeSegment, segment,
  structureAddress, structureOf, targetKeyOf, termKey, termOf, termOfNested, walk, withinNamespace,
};
