import type { WaterfallSpan } from "./trace-waterfall";

export const DIAGRAM_NODE_WIDTH = 288;
export const DIAGRAM_NODE_HEIGHT = 64;
const COLUMN_GAP = 24;
const ROW_GAP = 72;

// One box in the diagram: a span, or several sibling spans that did the same call, merged into
// one with a count.
export interface DiagramNode {
  id: string;
  spanIds: string[];
  span: WaterfallSpan;
  count: number;
  errorCount: number;
  error: string | null;
  minDurationMs: number;
  maxDurationMs: number;
  avgDurationMs: number;
  x: number;
  y: number;
}

export interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  count: number;
}

interface Group {
  node: DiagramNode;
  members: WaterfallSpan[];
  children: Group[];
  width: number;
}

function callKey(span: WaterfallSpan): string {
  const { logo, prefix, name, detail } = span.identity;
  return JSON.stringify([span.service, logo, prefix, name, detail]);
}

export function buildDiagram(spans: WaterfallSpan[]): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const byParent = new Map<string | null, WaterfallSpan[]>();
  for (const span of spans) {
    const parent = span.ancestors.at(-1) ?? null;
    byParent.set(parent, [...(byParent.get(parent) ?? []), span]);
  }

  function group(members: WaterfallSpan[]): Group {
    const first = members[0] as WaterfallSpan;
    const durations = members.map((member) => member.durationMs);
    const childSpans = members.flatMap((member) => byParent.get(member.id) ?? []);
    const children = groupSiblings(childSpans);
    const node: DiagramNode = {
      id: first.id,
      spanIds: members.map((member) => member.id),
      span: first,
      count: members.length,
      errorCount: members.filter((member) => member.error).length,
      error: members.find((member) => member.error)?.error ?? null,
      minDurationMs: Math.min(...durations),
      maxDurationMs: Math.max(...durations),
      avgDurationMs: durations.reduce((sum, value) => sum + value, 0) / durations.length,
      x: 0,
      y: 0,
    };
    const childrenWidth = children.reduce((sum, child) => sum + child.width, 0) + Math.max(children.length - 1, 0) * COLUMN_GAP;
    return { node, members, children, width: Math.max(DIAGRAM_NODE_WIDTH, childrenWidth) };
  }

  function groupSiblings(siblings: WaterfallSpan[]): Group[] {
    const buckets = new Map<string, WaterfallSpan[]>();
    for (const sibling of siblings) {
      const key = callKey(sibling);
      buckets.set(key, [...(buckets.get(key) ?? []), sibling]);
    }
    return [...buckets.values()].map(group);
  }

  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  function place(current: Group, left: number, depth: number) {
    current.node.x = left + (current.width - DIAGRAM_NODE_WIDTH) / 2;
    current.node.y = depth * (DIAGRAM_NODE_HEIGHT + ROW_GAP);
    nodes.push(current.node);
    const childrenWidth = current.children.reduce((sum, child) => sum + child.width, 0) + Math.max(current.children.length - 1, 0) * COLUMN_GAP;
    let cursor = left + (current.width - childrenWidth) / 2;
    for (const child of current.children) {
      edges.push({ id: `${current.node.id}->${child.node.id}`, source: current.node.id, target: child.node.id, count: child.node.count });
      place(child, cursor, depth + 1);
      cursor += child.width + COLUMN_GAP;
    }
  }

  let left = 0;
  for (const root of groupSiblings(byParent.get(null) ?? [])) {
    place(root, left, 0);
    left += root.width + COLUMN_GAP * 2;
  }
  return { nodes, edges };
}
