"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  sankey,
  sankeyLeft,
  sankeyLinkHorizontal,
  type SankeyGraph,
  type SankeyLink,
  type SankeyNode,
} from "d3-sankey";
import {
  ArrowDownToLine,
  Code2,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { noteBackTrack } from "@/lib/back-track";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";

export type FlowNode = {
  id: number;
  name: string;
  amount: number;
  categoryId?: number | null;
  color?: string | null;
  /** Expense category marked excluded; splits the out side into Included / Excluded groups. */
  excluded?: boolean;
};

type ExtraNode = {
  id: string;
  name: string;
  amount: number;
  /** `group` sits between the hub and expense leaves (Included / Excluded). */
  side: "in" | "hub" | "group" | "out";
  /** Real category id (>0) when available for deep-links. */
  categoryId?: number | null;
  /** Category color for node / link paint. */
  color?: string | null;
  /** Group nodes: every category id rolled into this node. */
  categoryIds?: number[];
};

export type SankeyNodeTarget = {
  side: "in" | "out";
  name: string;
  categoryId: number | null;
  /** Set for Included / Excluded group nodes (multi-category filter). */
  categoryIds?: number[];
};

type ExtraLink = {
  key: string;
  label: string;
  amount: number;
};

type ChartNode = SankeyNode<ExtraNode, ExtraLink>;
type ChartLink = SankeyLink<ExtraNode, ExtraLink>;

/** Space reserved outside the sankey extent for in/out labels (clamped to width). */
const LABEL_GUTTER_IDEAL = 200;
const LABEL_GUTTER_MIN = 112;
const NODE_W = 14;
/** Vertical gap between nodes: keeps two-line labels from colliding. */
const NODE_GAP = 28;
/** Minimum vertical budget per node (bar + label), before gaps. */
const MIN_NODE_SLOT = 40;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.75;
const LABEL_MAX_CHARS = 32;

function shortLabel(name: string) {
  const t = name.trim() || "(No title)";
  if (t.length <= LABEL_MAX_CHARS) return t;
  return `${t.slice(0, LABEL_MAX_CHARS - 1)}…`;
}

function cssVar(name: string, fallback: string) {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function downloadBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(href);
}

function downloadTextFile(text: string, filename: string, mime: string) {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

function formatFlowAmount(n: number) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "0.01";
  return (Math.round(v * 100) / 100).toFixed(2);
}

/** Mermaid CSV field: unquoted; strip commas/newlines that would break the row. */
function mermaidCsvField(raw: string) {
  return (
    String(raw || "")
      .trim()
      .replace(/[\r\n,]+/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 80) || "(untitled)"
  );
}

/** SankeyMATIC node name: no `[…]` or `#color` lookalikes. */
function sankeymaticNodeName(raw: string) {
  return (
    String(raw || "")
      .trim()
      .replace(/[\[\]]+/g, "")
      .replace(/#[0-9A-Fa-f]{3,8}\b/g, "")
      .replace(/[\r\n]+/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 80) || "(untitled)"
  );
}

type SankeyFlowLink = { source: string; target: string; amount: number };

type ExpenseGroup = {
  key: "included" | "excluded";
  name: string;
  amount: number;
  items: FlowNode[];
};

/** Included / Excluded buckets when any excluded expense is present; otherwise null (flat). */
function expenseGroups(expenses: FlowNode[]): ExpenseGroup[] | null {
  if (!expenses.some((e) => e.excluded)) return null;
  const build = (key: ExpenseGroup["key"], name: string, items: FlowNode[]): ExpenseGroup => ({
    key,
    name,
    amount: items.reduce((s, i) => s + i.amount, 0),
    items,
  });
  return [
    build("included", "Included", expenses.filter((e) => !e.excluded)),
    build("excluded", "Excluded", expenses.filter((e) => e.excluded)),
  ].filter((g) => g.items.length > 0);
}

/** Income → hub → [Included / Excluded →] expenses (same topology as the dashboard diagram). */
function buildSankeyFlowLinks(income: FlowNode[], expenses: FlowNode[]): SankeyFlowLink[] {
  const hub = "Cash flow";
  const links: SankeyFlowLink[] = [];
  for (const item of income) {
    links.push({ source: item.name, target: hub, amount: item.amount });
  }
  const groups = expenseGroups(expenses);
  if (!groups) {
    for (const item of expenses) {
      links.push({ source: hub, target: item.name, amount: item.amount });
    }
    return links;
  }
  for (const g of groups) {
    links.push({ source: hub, target: g.name, amount: g.amount });
    for (const item of g.items) {
      links.push({ source: g.name, target: item.name, amount: item.amount });
    }
  }
  return links;
}

/** Paste-ready Mermaid for mermaid.live (entire file contents). */
function buildMermaidSankeyText(income: FlowNode[], expenses: FlowNode[]): string {
  const rows = buildSankeyFlowLinks(income, expenses).map((l) => {
    const amt = formatFlowAmount(l.amount);
    return `${mermaidCsvField(l.source)},${mermaidCsvField(l.target)},${amt}`;
  });
  // mermaid.live accepts sankey-beta; official docs also allow `sankey`.
  return ["sankey-beta", "", ...rows, ""].join("\n");
}

/** Paste-ready SankeyMATIC for sankeymatic.com Inputs field (entire file contents). */
function buildSankeymaticText(income: FlowNode[], expenses: FlowNode[]): string {
  const rows = buildSankeyFlowLinks(income, expenses).map((l) => {
    const amt = formatFlowAmount(l.amount);
    return `${sankeymaticNodeName(l.source)} [${amt}] ${sankeymaticNodeName(l.target)}`;
  });
  return [
    "// Finn cash-flow: paste into SankeyMATIC Inputs, then Preview",
    "",
    ...rows,
    "",
  ].join("\n");
}

/** Serialize the live SVG (with resolved CSS colors + fonts) and download as PNG. */
async function downloadSvgPng(svg: SVGSVGElement, filename: string) {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const pageFont =
    getComputedStyle(document.body).fontFamily ||
    cssVar("--font-ui", "-apple-system, BlinkMacSystemFont, system-ui, sans-serif");
  // Blob SVGs don't inherit page CSS; stamp the UI font on the root.
  clone.setAttribute(
    "style",
    `font-family:${pageFont};font-feature-settings:"ss01","ss02";letter-spacing:-0.011em;-webkit-font-smoothing:antialiased`,
  );
  if (!clone.getAttribute("xmlns")) {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }

  const live = svg.querySelectorAll("*");
  const cloned = clone.querySelectorAll("*");
  live.forEach((el, i) => {
    const c = cloned[i] as SVGElement | undefined;
    if (!c || !(el instanceof SVGElement)) return;
    const cs = getComputedStyle(el);
    if (el.tagName === "text") {
      const fill = cs.fill && cs.fill !== "none" ? cs.fill : cs.color;
      if (fill) c.setAttribute("fill", fill);
      // Inline computed type so PNG matches the on-screen UI font.
      c.setAttribute("font-family", cs.fontFamily || pageFont);
      if (cs.fontSize) c.setAttribute("font-size", cs.fontSize);
      if (cs.fontWeight) c.setAttribute("font-weight", cs.fontWeight);
      if (cs.fontStyle && cs.fontStyle !== "normal") {
        c.setAttribute("font-style", cs.fontStyle);
      }
      if (cs.letterSpacing && cs.letterSpacing !== "normal") {
        c.setAttribute("letter-spacing", cs.letterSpacing);
      }
      if (cs.fontFeatureSettings && cs.fontFeatureSettings !== "normal") {
        c.style.fontFeatureSettings = cs.fontFeatureSettings;
      }
      c.removeAttribute("class");
      return;
    }
    if (cs.fill && cs.fill !== "none") c.setAttribute("fill", cs.fill);
    if (cs.stroke && cs.stroke !== "none") {
      c.setAttribute("stroke", cs.stroke);
      if (cs.strokeWidth) c.setAttribute("stroke-width", cs.strokeWidth);
      if (cs.strokeOpacity && cs.strokeOpacity !== "1") {
        c.setAttribute("stroke-opacity", cs.strokeOpacity);
      }
    }
    c.removeAttribute("class");
  });

  const bg = cssVar("--card", cssVar("--background", "#ffffff"));
  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", "0");
  bgRect.setAttribute("y", "0");
  bgRect.setAttribute("width", String(svg.width.baseVal.value || 960));
  bgRect.setAttribute("height", String(svg.height.baseVal.value || 480));
  bgRect.setAttribute("fill", bg);
  clone.insertBefore(bgRect, clone.firstChild);

  const xml = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not render diagram."));
      image.src = url;
    });
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);

    await new Promise<void>((resolve, reject) => {
      canvas.toBlob((out) => {
        if (!out) {
          reject(new Error("PNG encode failed."));
          return;
        }
        downloadBlob(out, filename);
        resolve();
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function clampZoom(z: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

function linkKey(l: ChartLink): string {
  return l.key || "";
}

function nodeSide(n: ChartNode): ExtraNode["side"] {
  return n.side || "hub";
}

function isLeafSide(side: ExtraNode["side"]) {
  return side === "in" || side === "out";
}

function asChartNode(ref: ChartLink["source"] | ChartLink["target"]): ChartNode | null {
  if (ref == null || typeof ref === "number" || typeof ref === "string") return null;
  return ref as ChartNode;
}

/** Navigable end of a link: income/expense leaf, else the group it feeds (hub → group). */
function linkLeafNode(l: ChartLink): ChartNode | null {
  const source = asChartNode(l.source);
  const target = asChartNode(l.target);
  if (source && isLeafSide(nodeSide(source))) return source;
  if (target && isLeafSide(nodeSide(target))) return target;
  if (target && nodeSide(target) === "group") return target;
  return null;
}

function isSankeyLinkTarget(target: EventTarget | null) {
  const el = target as Element | null;
  return Boolean(el?.closest?.("[data-sankey-link]"));
}

function hrefForNode(
  n: ChartNode,
  nodeHref?: (node: SankeyNodeTarget) => string | null,
): string | null {
  const side = nodeSide(n);
  if (side === "group") {
    const ids = n.categoryIds || [];
    if (!ids.length) return null;
    return nodeHref?.({ side: "out", name: n.name, categoryId: null, categoryIds: ids }) || null;
  }
  if (side !== "in" && side !== "out") return null;
  const catId = n.categoryId != null && n.categoryId > 0 ? n.categoryId : null;
  return (
    nodeHref?.({
      side,
      name: n.name,
      categoryId: catId,
    }) || null
  );
}

export function MonthFlowSankey({
  income,
  expenses,
  totals,
  nodeHref,
  className,
  variant = "inline",
  onRequestClose,
  inLabel = "In",
  outLabel = "Out",
  emptyHint = "Categorize income and expenses to see this period’s flow.",
  backTrackContext,
}: {
  income: FlowNode[];
  expenses: FlowNode[];
  /** Categorized In/Out + uncategorized (status bar; uncategorized is never a Sankey node). */
  totals?: {
    income: number;
    expense: number;
    net: number;
    uncategorized?: { net: number; in: number; out: number; count: number };
  };
  /** Build a Transactions URL for a sankey node; return null to keep it non-clickable. */
  nodeHref?: (node: SankeyNodeTarget) => string | null;
  className?: string;
  /** `lightbox` is the expanded fullscreen instance (no nested expand). */
  variant?: "inline" | "lightbox";
  onRequestClose?: () => void;
  inLabel?: string;
  outLabel?: string;
  emptyHint?: string;
  /** Back Track breadcrumb for node clicks (e.g. "Cash flow"). */
  backTrackContext?: string;
}) {
  const router = useRouter();
  const isLightbox = variant === "lightbox";
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [exporting, setExporting] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  /** Fill the diagram section width so the right side isn’t a dead gutter. */
  const [viewportW, setViewportW] = useState(0);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const apply = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) setViewportW(next);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isLightbox, lightboxOpen, income, expenses]);

  const model = useMemo(() => {
    const inNodes = income;
    const outNodes = expenses;
    const inTotal = income.reduce((s, i) => s + i.amount, 0);
    const outTotal = expenses.reduce((s, i) => s + i.amount, 0);
    const sideCount = Math.max(inNodes.length, outNodes.length, 1);
    const padY = 48;
    // Match the section width (fallback until ResizeObserver measures).
    const w = Math.max(viewportW || 960, 640);
    // Keep label columns, but never let them crush the flow columns.
    const labelGutter = Math.min(
      LABEL_GUTTER_IDEAL,
      Math.max(LABEL_GUTTER_MIN, Math.floor((w - 280) / 2)),
    );
    const contentH = Math.max(
      520,
      sideCount * MIN_NODE_SLOT + Math.max(0, sideCount - 1) * NODE_GAP,
    );
    const h = contentH + padY * 2;
    const groups = expenseGroups(outNodes);
    const outParent = (item: FlowNode) =>
      groups ? `group-${item.excluded ? "excluded" : "included"}` : "hub";

    const nodes: ExtraNode[] = [
      ...inNodes.map((item, idx) => ({
        id: `in-${item.id}-${idx}`,
        name: item.name,
        amount: item.amount,
        side: "in" as const,
        categoryId:
          item.categoryId != null && item.categoryId > 0
            ? item.categoryId
            : item.id > 0
              ? item.id
              : null,
        color: item.color || null,
      })),
      {
        id: "hub",
        name: "Flow",
        amount: Math.max(inTotal, outTotal, 1),
        side: "hub" as const,
      },
      ...(groups || []).map((g) => ({
        id: `group-${g.key}`,
        name: g.name,
        amount: g.amount,
        side: "group" as const,
        categoryIds: g.items
          .map((i) => Number(i.categoryId))
          .filter((id) => Number.isInteger(id) && id > 0),
      })),
      ...outNodes.map((item, idx) => ({
        id: `out-${item.id}-${idx}`,
        name: item.name,
        amount: item.amount,
        side: "out" as const,
        categoryId:
          item.categoryId != null && item.categoryId > 0
            ? item.categoryId
            : item.id > 0
              ? item.id
              : null,
        color: item.color || null,
      })),
    ];

    const links: (ExtraLink & { source: string; target: string; value: number })[] = [
      ...inNodes.map((item, idx) => ({
        source: `in-${item.id}-${idx}`,
        target: "hub",
        value: Math.max(item.amount, 0.01),
        key: `l-in-${item.id}-${idx}`,
        label: item.name,
        amount: item.amount,
      })),
      ...(groups || []).map((g) => ({
        source: "hub",
        target: `group-${g.key}`,
        value: Math.max(g.amount, 0.01),
        key: `l-group-${g.key}`,
        label: g.name,
        amount: g.amount,
      })),
      ...outNodes.map((item, idx) => ({
        source: outParent(item),
        target: `out-${item.id}-${idx}`,
        value: Math.max(item.amount, 0.01),
        key: `l-out-${item.id}-${idx}`,
        label: item.name,
        amount: item.amount,
      })),
    ];

    if (!links.length) {
      return {
        w,
        h,
        labelGutter,
        graph: null as SankeyGraph<ExtraNode, ExtraLink> | null,
        residual: inTotal - outTotal,
        inTotal,
        outTotal,
        linkPath: sankeyLinkHorizontal<ChartNode, ChartLink>(),
      };
    }

    const layout = sankey<ExtraNode, ExtraLink>()
      .nodeId((d) => d.id)
      .nodeWidth(NODE_W)
      .nodePadding(NODE_GAP)
      .nodeAlign(sankeyLeft)
      .extent([
        [labelGutter, padY],
        [w - labelGutter, h - padY],
      ]);

    const graph = layout({
      nodes: nodes.map((n) => ({ ...n })),
      links: links.map((l) => ({ ...l })),
    });

    return {
      w,
      h,
      labelGutter,
      graph,
      residual: inTotal - outTotal,
      inTotal,
      outTotal,
      linkPath: sankeyLinkHorizontal<ChartNode, ChartLink>(),
    };
  }, [income, expenses, viewportW]);

  // Always show at natural size; height grows with node count (no viewport clip).
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [income, expenses]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Don't start pan when clicking a navigable node or path.
    if (isSankeyLinkTarget(e.target)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && dx * dx + dy * dy < 9) return;
    drag.moved = true;
    setPan({
      x: drag.originX + dx,
      y: drag.originY + dy,
    });
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
  };

  const openHref = (href: string, e: { preventDefault(): void; stopPropagation(): void }) => {
    e.preventDefault();
    e.stopPropagation();
    if (isLightbox) onRequestClose?.();
    noteBackTrack({ context: backTrackContext });
    router.push(href);
  };

  const zoomBy = (factor: number) => {
    const el = viewportRef.current;
    if (!el) {
      setZoom((z) => clampZoom(z * factor));
      return;
    }
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setZoom((prevZ) => {
      const nextZ = clampZoom(prevZ * factor);
      const scale = nextZ / prevZ;
      setPan((prevP) => ({
        x: cx - (cx - prevP.x) * scale,
        y: cy - (cy - prevP.y) * scale,
      }));
      return nextZ;
    });
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const stampForExport = () => new Date().toISOString().slice(0, 10);

  const exportPng = async () => {
    const svg = svgRef.current;
    if (!svg || exporting) return;
    setDownloadOpen(false);
    setExporting(true);
    try {
      await downloadSvgPng(svg, `finn-cash-flow-${stampForExport()}.png`);
    } catch {
      /* ignore; browser may block download */
    } finally {
      setExporting(false);
    }
  };

  const exportMermaid = () => {
    if (exporting) return;
    setDownloadOpen(false);
    try {
      downloadTextFile(
        buildMermaidSankeyText(income, expenses),
        `finn-cash-flow-mermaid-${stampForExport()}.txt`,
        "text/plain;charset=utf-8",
      );
    } catch {
      /* ignore; browser may block download */
    }
  };

  const exportSankeymatic = () => {
    if (exporting) return;
    setDownloadOpen(false);
    try {
      downloadTextFile(
        buildSankeymaticText(income, expenses),
        `finn-cash-flow-sankeymatic-${stampForExport()}.txt`,
        "text/plain;charset=utf-8",
      );
    } catch {
      /* ignore; browser may block download */
    }
  };

  const { w, h, labelGutter, graph, residual, inTotal, outTotal, linkPath } = model;
  const footerIn = totals ? totals.income : inTotal;
  const footerOut = totals ? totals.expense : outTotal;
  const uncat = totals?.uncategorized;
  const footerResidual = totals
    ? totals.net
    : residual + (uncat ? uncat.net : 0);
  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const links = useMemo(() => (graph?.links ?? []) as ChartLink[], [graph]);
  const hovered = hover ? links.find((l) => linkKey(l) === hover) : null;
  const nodeHrefById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of nodes) {
      const href = hrefForNode(n, nodeHref);
      if (href) map.set(n.id, href);
    }
    return map;
  }, [nodes, nodeHref]);

  const chartH = Math.ceil(h * zoom);

  if (!income.length && !expenses.length) {
    return (
      <div
        className={cn(
          "flex h-56 items-center justify-center text-sm text-muted-foreground",
          className,
        )}
      >
        {emptyHint}
      </div>
    );
  }

  const toolBtn =
    "inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50";

  return (
    <div className={cn("w-full", isLightbox && "flex min-h-0 flex-1 flex-col", className)}>
      <div
        ref={viewportRef}
        className={cn(
          "relative w-full cursor-grab overflow-auto rounded-xl border border-border bg-muted/20 active:cursor-grabbing",
          // Navigable nodes/paths must show pointer over the grab cursor.
          "[&_[data-sankey-link]]:cursor-pointer",
          isLightbox && "min-h-0 flex-1",
        )}
        style={isLightbox ? undefined : { height: chartH }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div
          className="origin-top-left"
          style={{
            width: Math.ceil(w * zoom),
            height: Math.ceil(h * zoom),
          }}
        >
          <svg
            ref={svgRef}
            width={Math.ceil(w * zoom)}
            height={Math.ceil(h * zoom)}
            viewBox={`0 0 ${w} ${h}`}
            className="block select-none"
            role="group"
            aria-label="Cash flow diagram"
          >
            <g transform={`translate(${pan.x / Math.max(zoom, 0.0001)}, ${pan.y / Math.max(zoom, 0.0001)})`}>
            {links.map((l) => {
              const key = linkKey(l);
              const d = linkPath(l) || "";
              // d3-sankey sets link.width = thickness; y0/y1 are endpoint centers.
              const strokeW = Math.max(1.5, l.width ?? 1.5);
              const leaf = linkLeafNode(l);
              const href = leaf ? nodeHrefById.get(leaf.id) || null : null;
              const active = Boolean(href && (hover === key || (leaf && hoverNode === leaf.id)));
              const linkColor = leaf?.color?.trim() || null;
              return (
                <g
                  key={key}
                  data-sankey-link={href ? "1" : undefined}
                  role={href ? "link" : undefined}
                  tabIndex={href ? 0 : undefined}
                  aria-label={
                    href && leaf ? `Open ${leaf.name} in Transactions` : undefined
                  }
                  onPointerDown={(e) => {
                    if (!href) return;
                    e.stopPropagation();
                  }}
                  onPointerEnter={() => {
                    setHover(key);
                    if (leaf && href) setHoverNode(leaf.id);
                  }}
                  onPointerLeave={() => {
                    setHover((cur) => (cur === key ? null : cur));
                    if (leaf) {
                      setHoverNode((cur) => (cur === leaf.id ? null : cur));
                    }
                  }}
                  onClick={(e) => {
                    if (!href) return;
                    openHref(href, e);
                  }}
                  onKeyDown={(e) => {
                    if (!href) return;
                    if (e.key === "Enter" || e.key === " ") openHref(href, e);
                  }}
                >
                  {/* Wider invisible stroke for easier hit-testing. */}
                  {href ? (
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(strokeW + 10, 14)}
                      style={{ pointerEvents: "stroke", cursor: "pointer" }}
                    />
                  ) : null}
                  <path
                    d={d}
                    fill="none"
                    stroke={linkColor || "currentColor"}
                    strokeOpacity={
                      hover && hover !== key && hoverNode !== leaf?.id
                        ? 0.1
                        : active
                          ? linkColor
                            ? 0.85
                            : 0.42
                          : linkColor
                            ? 0.65
                            : 0.28
                    }
                    strokeWidth={strokeW}
                    className={cn(!linkColor && "text-foreground", "transition-opacity")}
                    style={{
                      pointerEvents: href ? "stroke" : "stroke",
                      cursor: href ? "pointer" : undefined,
                    }}
                  >
                    <title>
                      {l.label}: {money(l.amount)}
                      {href ? ": open in Transactions" : ""}
                    </title>
                  </path>
                </g>
              );
            })}

            {nodes.map((n) => {
              const x0 = n.x0 ?? 0;
              const x1 = n.x1 ?? NODE_W;
              const y0 = n.y0 ?? 0;
              const y1 = n.y1 ?? 0;
              const nh = Math.max(1, y1 - y0);
              const side = nodeSide(n);
              const midY = y0 + nh / 2;
              const href = nodeHrefById.get(n.id) || null;
              const active = Boolean(href && hoverNode === n.id);

              return (
                <g
                  key={n.id}
                  data-sankey-link={href ? "1" : undefined}
                  role={href ? "link" : undefined}
                  tabIndex={href ? 0 : undefined}
                  aria-label={href ? `Open ${n.name} in Transactions` : undefined}
                  style={href ? { cursor: "pointer" } : undefined}
                  onPointerDown={(e) => {
                    if (!href) return;
                    e.stopPropagation();
                  }}
                  onPointerEnter={() => {
                    if (href) setHoverNode(n.id);
                  }}
                  onPointerLeave={() => {
                    setHoverNode((cur) => (cur === n.id ? null : cur));
                  }}
                  onClick={(e) => {
                    if (!href) return;
                    openHref(href, e);
                  }}
                  onKeyDown={(e) => {
                    if (!href) return;
                    if (e.key === "Enter" || e.key === " ") openHref(href, e);
                  }}
                >
                  {/* Wide hit target covering bar + label column. */}
                  {href && side === "group" ? (
                    <rect
                      x={(x0 + x1) / 2 - 72}
                      y={y0 - 28}
                      width={144}
                      height={22}
                      fill="transparent"
                      pointerEvents="all"
                      style={{ cursor: "pointer" }}
                    />
                  ) : href ? (
                    <rect
                      x={side === "in" ? x0 - labelGutter + 8 : x0}
                      y={Math.min(y0, midY - 14) - 2}
                      width={labelGutter - 8 + (x1 - x0)}
                      height={Math.max(nh, 28) + 8}
                      fill="transparent"
                      pointerEvents="all"
                      style={{ cursor: "pointer" }}
                    />
                  ) : null}
                  <rect
                    x={x0}
                    y={y0}
                    width={Math.max(1, x1 - x0)}
                    height={nh}
                    rx={4}
                    className={
                      n.color?.trim()
                        ? undefined
                        : side === "in"
                          ? "fill-[var(--good)]"
                          : side === "out"
                            ? "fill-foreground/55"
                            : side === "group" && n.id === "group-excluded"
                              ? "fill-foreground/40"
                              : "fill-foreground/80"
                    }
                    fill={n.color?.trim() || undefined}
                    style={{
                      pointerEvents: href ? "all" : undefined,
                      cursor: href ? "pointer" : undefined,
                      opacity: active ? 1 : href ? 0.92 : 1,
                      filter: active ? "brightness(1.08)" : undefined,
                      transition: "opacity 120ms ease, filter 120ms ease",
                    }}
                  />
                  {side === "hub" ? (
                    <text
                      x={(x0 + x1) / 2}
                      y={y0 - 10}
                      textAnchor="middle"
                      className="fill-foreground"
                      style={{ fontSize: 12, fontWeight: 600 }}
                    >
                      {n.name}
                    </text>
                  ) : side === "group" ? (
                    <>
                      <title>
                        {n.name} categories: {money(n.amount)}
                        {href ? ": open in Transactions" : ""}
                      </title>
                      <text
                        x={(x0 + x1) / 2}
                        y={y0 - 10}
                        textAnchor="middle"
                        className="fill-foreground"
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          pointerEvents: href ? "all" : "none",
                          cursor: href ? "pointer" : undefined,
                          textDecoration: active ? "underline" : "none",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {n.name}{" "}
                        <tspan className="fill-muted-foreground" style={{ fontWeight: 500 }}>
                          {money(n.amount)}
                        </tspan>
                      </text>
                    </>
                  ) : (
                    <>
                      <title>
                        {n.name}: {money(n.amount)}
                        {href ? ": open in Transactions" : ""}
                      </title>
                      <text
                        x={side === "in" ? x0 - 10 : x1 + 10}
                        y={midY - 7}
                        textAnchor={side === "in" ? "end" : "start"}
                        className="fill-foreground"
                        style={{
                          fontSize: 12,
                          fontWeight: active ? 600 : 500,
                          pointerEvents: href ? "all" : "none",
                          cursor: href ? "pointer" : undefined,
                          textDecoration: active ? "underline" : "none",
                          textUnderlineOffset: 3,
                        }}
                      >
                        {shortLabel(n.name)}
                      </text>
                      <text
                        x={side === "in" ? x0 - 10 : x1 + 10}
                        y={midY + 8}
                        textAnchor={side === "in" ? "end" : "start"}
                        className="fill-muted-foreground"
                        style={{
                          fontSize: 11,
                          pointerEvents: href ? "all" : "none",
                          cursor: href ? "pointer" : undefined,
                        }}
                      >
                        {money(n.amount)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
            </g>
          </svg>
        </div>

        <div
          className="absolute top-3 right-3 z-10 inline-flex items-center gap-0.5 rounded-xl border border-border bg-card/95 p-0.5 shadow-sm backdrop-blur-sm"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={toolBtn}
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => zoomBy(1 / 1.15)}
          >
            <Minus className="size-3.5" />
          </button>
          <button
            type="button"
            className={toolBtn}
            aria-label="Reset view"
            title="Reset view"
            onClick={resetView}
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            type="button"
            className={toolBtn}
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => zoomBy(1.15)}
          >
            <Plus className="size-3.5" />
          </button>
          {isLightbox ? (
            <button
              type="button"
              className={toolBtn}
              aria-label="Exit full view"
              title="Exit full view"
              onClick={() => onRequestClose?.()}
            >
              <Minimize2 className="size-3.5" />
            </button>
          ) : (
            <button
              type="button"
              className={toolBtn}
              aria-label="Expand diagram"
              title="Expand diagram"
              onClick={() => setLightboxOpen(true)}
            >
              <Maximize2 className="size-3.5" />
            </button>
          )}
          <Popover open={downloadOpen} onOpenChange={setDownloadOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={toolBtn}
                aria-label="Download diagram"
                title="Download"
                disabled={exporting}
                aria-expanded={downloadOpen}
                aria-haspopup="menu"
              >
                <ArrowDownToLine className="size-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={6}
              className="z-[200] w-44 p-1.5"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <div role="menu" className="flex flex-col gap-0.5">
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  disabled={exporting}
                  onClick={() => void exportPng()}
                >
                  <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  PNG image
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  disabled={exporting}
                  onClick={exportMermaid}
                >
                  <Code2 className="size-3.5 shrink-0 text-muted-foreground" />
                  Mermaid (.txt)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted"
                  disabled={exporting}
                  onClick={exportSankeymatic}
                >
                  <Code2 className="size-3.5 shrink-0 text-muted-foreground" />
                  SankeyMATIC (.txt)
                </button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-muted/30 px-3 py-2.5 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <span>
            <span className="text-muted-foreground">{inLabel}</span>{" "}
            <span className="mono font-medium text-foreground">{money(footerIn)}</span>
          </span>
          <span className="text-border">·</span>
          <span>
            <span className="text-muted-foreground">{outLabel}</span>{" "}
            <span className="mono font-medium text-foreground">{money(footerOut)}</span>
          </span>
          {uncat && uncat.count > 0 ? (
            <>
              <span className="text-border">·</span>
              <span title={`${uncat.count} uncategorized · in ${money(uncat.in)} · out ${money(uncat.out)}`}>
                <span className="text-muted-foreground">Uncategorized</span>{" "}
                <span
                  className={cn(
                    "mono font-medium",
                    uncat.net > 0.005
                      ? "text-good"
                      : uncat.net < -0.005
                        ? "text-bad"
                        : "text-foreground",
                  )}
                >
                  {money(uncat.net)}
                </span>
                <span className="ml-1 text-muted-foreground">({uncat.count})</span>
              </span>
            </>
          ) : null}
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {hovered ? (
            <span className="mono text-foreground">
              {hovered.label}: {money(hovered.amount)}
            </span>
          ) : null}
          {footerResidual > 0.005 ? (
            <span className="font-medium text-good">Unspent {money(footerResidual)}</span>
          ) : footerResidual < -0.005 ? (
            <span className="font-medium text-bad">Uncovered {money(Math.abs(footerResidual))}</span>
          ) : (
            <span className="text-muted-foreground">Balanced</span>
          )}
        </div>
      </div>

      {!isLightbox ? (
        <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
          <DialogContent
            showCloseButton
            className="top-3 right-3 bottom-3 left-3 flex h-auto max-h-none w-auto max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-4 sm:max-w-none"
          >
            <DialogTitle className="sr-only">Cash flow diagram</DialogTitle>
            <MonthFlowSankey
              income={income}
              expenses={expenses}
              totals={totals}
              nodeHref={nodeHref}
              inLabel={inLabel}
              outLabel={outLabel}
              emptyHint={emptyHint}
              backTrackContext={backTrackContext}
              variant="lightbox"
              onRequestClose={() => setLightboxOpen(false)}
              className="min-h-0 flex-1"
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
