const NODE_WIDTH = 140;
const NODE_HEIGHT = 80;
const NODE_GAP = 190;
const EDGE_PADDING = 20;
const HANDLE_SIDES = ["top", "right", "bottom", "left"];
const OPPOSITE_SIDE = {
    top: "bottom",
    right: "left",
    bottom: "top",
    left: "right"
};

const canvas = document.getElementById("canvas");
const nodeLayer = document.getElementById("nodeLayer");
const edgeLayer = document.getElementById("edgeLayer");
const mermaidEditor = document.getElementById("mermaidEditor");
const mermaidStatus = document.getElementById("mermaidStatus");

const nodes = [];
const edges = [];

const state = {
    nodes,
    edges,
    selectedNodeId: null,
    connectionDraft: null,
    editingNodeId: null
};

const viewState = {
    scale: 1,
    minScale: 0.5,
    maxScale: 2.5,
    offsetX: 0,
    offsetY: 0,
    isPinching: false,
    pinchStartDistance: 0,
    pinchStartScale: 1,
    pinchStartCenter: { x: 0, y: 0 },
    pinchStartOffset: { x: 0, y: 0 },
    touchPanActive: false,
    touchPanStart: { x: 0, y: 0 },
    touchPanStartOffset: { x: 0, y: 0 }
};

const dragState = {
    nodeId: null,
    offsetX: 0,
    offsetY: 0,
    moved: false
};

const panState = {
    active: false,
    startX: 0,
    startY: 0,
    startOffsetX: 0,
    startOffsetY: 0,
    moved: false
};

let nodeCounter = 1;
let edgeCounter = 1;
let suppressClick = false;
let mermaidInputTimer = null;
let edgeTargetEditor = null;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getCanvasRect() {
    return canvas.getBoundingClientRect();
}

function getCanvasPixelSize() {
    const rect = getCanvasRect();
    return { width: rect.width, height: rect.height };
}

function getVisibleWorldSize() {
    const size = getCanvasPixelSize();
    return {
        width: size.width / viewState.scale,
        height: size.height / viewState.scale
    };
}

function worldFromClient(clientX, clientY) {
    const rect = getCanvasRect();
    return {
        x: (clientX - rect.left - viewState.offsetX) / viewState.scale,
        y: (clientY - rect.top - viewState.offsetY) / viewState.scale
    };
}

function pixelFromClient(clientX, clientY) {
    const rect = getCanvasRect();
    return {
        x: clientX - rect.left,
        y: clientY - rect.top
    };
}

function getNodeById(nodeId) {
    return state.nodes.find((node) => node.id === nodeId) || null;
}

function getEdgeById(edgeId) {
    return state.edges.find((edge) => edge.id === edgeId) || null;
}

function hasNodeId(nodeId) {
    return Boolean(getNodeById(nodeId));
}

function hasEdgeId(edgeId) {
    return Boolean(getEdgeById(edgeId));
}

function nextNodeId() {
    let candidate = `n${nodeCounter}`;
    while (hasNodeId(candidate)) {
        nodeCounter += 1;
        candidate = `n${nodeCounter}`;
    }
    nodeCounter += 1;
    return candidate;
}

function nextEdgeId() {
    let candidate = `e${edgeCounter}`;
    while (hasEdgeId(candidate)) {
        edgeCounter += 1;
        candidate = `e${edgeCounter}`;
    }
    edgeCounter += 1;
    return candidate;
}

function syncCountersFromState() {
    let maxNode = 0;
    let maxEdge = 0;

    state.nodes.forEach((node) => {
        const match = /^n(\d+)$/.exec(node.id);
        if (match) {
            maxNode = Math.max(maxNode, Number(match[1]));
        }
    });

    state.edges.forEach((edge) => {
        const match = /^e(\d+)$/.exec(edge.id);
        if (match) {
            maxEdge = Math.max(maxEdge, Number(match[1]));
        }
    });

    nodeCounter = Math.max(1, maxNode + 1);
    edgeCounter = Math.max(1, maxEdge + 1);
}

function escapeMermaidLabel(text) {
    return text.replaceAll('"', "'");
}

function getNodeAnchor(node, side) {
    switch (side) {
        case "top":
            return { x: node.x + node.width / 2, y: node.y };
        case "right":
            return { x: node.x + node.width, y: node.y + node.height / 2 };
        case "bottom":
            return { x: node.x + node.width / 2, y: node.y + node.height };
        case "left":
            return { x: node.x, y: node.y + node.height / 2 };
        default:
            return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    }
}

function normalizePosition(position) {
    const visible = getVisibleWorldSize();
    const maxX = Math.max(EDGE_PADDING, visible.width - NODE_WIDTH - EDGE_PADDING);
    const maxY = Math.max(EDGE_PADDING, visible.height - NODE_HEIGHT - EDGE_PADDING);
    return {
        x: clamp(position.x, EDGE_PADDING, maxX),
        y: clamp(position.y, EDGE_PADDING, maxY)
    };
}

function resolveDefaultPosition() {
    const visible = getVisibleWorldSize();
    const index = state.nodes.length;
    const offset = (index % 7) * 18;
    return {
        x: visible.width / 2 - NODE_WIDTH / 2 + offset,
        y: visible.height / 2 - NODE_HEIGHT / 2 + offset * 0.6
    };
}

function resolveAutoPosition(index) {
    const col = index % 3;
    const row = Math.floor(index / 3);
    return normalizePosition({
        x: 48 + col * 220,
        y: 42 + row * 150
    });
}

function createNode(type, position) {
    const basePosition = position || resolveDefaultPosition();
    const normalized = normalizePosition(basePosition);
    const node = {
        id: nextNodeId(),
        type,
        x: normalized.x,
        y: normalized.y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        label: `Node ${nodeCounter - 1}`
    };
    state.nodes.push(node);
    return node;
}

function selectNode(nodeId) {
    state.selectedNodeId = nodeId;
}

function createEdge(fromNodeId, toNodeId, fromSide, toSide) {
    const edge = {
        id: nextEdgeId(),
        fromNodeId,
        toNodeId,
        fromSide,
        toSide
    };
    state.edges.push(edge);
    return edge;
}

function inferConnectionSide(fromNode, toNode) {
    const centerFrom = {
        x: fromNode.x + fromNode.width / 2,
        y: fromNode.y + fromNode.height / 2
    };
    const centerTo = {
        x: toNode.x + toNode.width / 2,
        y: toNode.y + toNode.height / 2
    };
    const dx = centerTo.x - centerFrom.x;
    const dy = centerTo.y - centerFrom.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
        return dx >= 0 ? "right" : "left";
    }
    return dy >= 0 ? "bottom" : "top";
}

function startConnection(nodeId, side, pointer) {
    const sourceNode = getNodeById(nodeId);
    if (!sourceNode) {
        return;
    }
    const anchor = getNodeAnchor(sourceNode, side);
    state.connectionDraft = {
        fromNodeId: nodeId,
        fromSide: side,
        pointer: pointer || anchor
    };
}

function updateConnectionDraft(pointer) {
    if (!state.connectionDraft) {
        return;
    }
    state.connectionDraft.pointer = pointer;
}

function distancePointToNodeRect(point, node) {
    const left = node.x;
    const right = node.x + node.width;
    const top = node.y;
    const bottom = node.y + node.height;
    const dx = Math.max(left - point.x, 0, point.x - right);
    const dy = Math.max(top - point.y, 0, point.y - bottom);
    return Math.hypot(dx, dy);
}

function findNearbyNode(point, excludedNodeId) {
    let nearest = null;
    let minDistance = Number.POSITIVE_INFINITY;

    state.nodes.forEach((node) => {
        if (node.id === excludedNodeId) {
            return;
        }
        const distance = distancePointToNodeRect(point, node);
        if (distance < minDistance) {
            minDistance = distance;
            nearest = node;
        }
    });

    const snapThreshold = 26 / viewState.scale;
    if (nearest && minDistance <= snapThreshold) {
        return nearest;
    }
    return null;
}

function commitConnection() {
    const draft = state.connectionDraft;
    if (!draft) {
        return;
    }

    const sourceNode = getNodeById(draft.fromNodeId);
    if (!sourceNode) {
        state.connectionDraft = null;
        return;
    }

    const start = getNodeAnchor(sourceNode, draft.fromSide);
    const hasPointer = Boolean(draft.pointer);
    const nearbyNode = hasPointer ? findNearbyNode(draft.pointer, sourceNode.id) : null;

    if (nearbyNode) {
        const toSide = inferConnectionSide(nearbyNode, sourceNode);
        createEdge(sourceNode.id, nearbyNode.id, draft.fromSide, toSide);
        selectNode(nearbyNode.id);
        state.connectionDraft = null;
        return;
    }

    const targetPosition = hasPointer
        ? normalizePosition({
            x: draft.pointer.x - NODE_WIDTH / 2,
            y: draft.pointer.y - NODE_HEIGHT / 2
        })
        : { x: start.x - NODE_WIDTH / 2, y: start.y - NODE_HEIGHT / 2 };

    if (!hasPointer) {
        if (draft.fromSide === "right") {
            targetPosition.x += NODE_GAP;
        }
        if (draft.fromSide === "left") {
            targetPosition.x -= NODE_GAP;
        }
        if (draft.fromSide === "top") {
            targetPosition.y -= NODE_GAP;
        }
        if (draft.fromSide === "bottom") {
            targetPosition.y += NODE_GAP;
        }
    }

    const targetNode = createNode(sourceNode.type, targetPosition);
    createEdge(sourceNode.id, targetNode.id, draft.fromSide, OPPOSITE_SIDE[draft.fromSide]);
    selectNode(targetNode.id);
    state.connectionDraft = null;
}

function cancelConnection() {
    state.connectionDraft = null;
}

function removeSelectedNode() {
    if (!state.selectedNodeId) {
        return;
    }
    const nodeId = state.selectedNodeId;
    state.nodes.splice(0, state.nodes.length, ...state.nodes.filter((node) => node.id !== nodeId));
    state.edges.splice(
        0,
        state.edges.length,
        ...state.edges.filter((edge) => edge.fromNodeId !== nodeId && edge.toNodeId !== nodeId)
    );
    state.selectedNodeId = null;
    if (state.editingNodeId === nodeId) {
        state.editingNodeId = null;
    }
}

function applyParsedGraph(parsedNodes, parsedEdges) {
    state.nodes.splice(0, state.nodes.length, ...parsedNodes);
    state.edges.splice(0, state.edges.length, ...parsedEdges);
    state.selectedNodeId = null;
    state.editingNodeId = null;
    state.connectionDraft = null;
    dragState.nodeId = null;
    panState.active = false;
    syncCountersFromState();
}

function setMermaidStatus(message, isError) {
    mermaidStatus.textContent = message;
    mermaidStatus.classList.toggle("error", Boolean(isError));
}

function parseMermaid(text) {
    const lines = text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (lines.length === 0) {
        return { nodes: [], edges: [] };
    }

    let cursor = 0;
    if (lines[0].startsWith("flowchart")) {
        if (lines[0] !== "flowchart LR") {
            return { error: "先頭行は flowchart LR のみ対応です。" };
        }
        cursor = 1;
    }

    const nodeDefs = new Map();
    const nodeOrder = [];
    const rawEdges = [];

    const rectNodePattern = /^([A-Za-z_][\w-]*)\["([^"]*)"\]$/;
    const roundNodePattern = /^([A-Za-z_][\w-]*)\("([^"]*)"\)$/;
    const edgePattern = /^([A-Za-z_][\w-]*)\s*-->\s*([A-Za-z_][\w-]*)$/;

    function upsertNode(id, type, label) {
        if (!nodeDefs.has(id)) {
            nodeOrder.push(id);
        }
        nodeDefs.set(id, { id, type, label });
    }

    for (let i = cursor; i < lines.length; i += 1) {
        const line = lines[i];
        const rectMatch = rectNodePattern.exec(line);
        if (rectMatch) {
            upsertNode(rectMatch[1], "rect", rectMatch[2]);
            continue;
        }

        const roundMatch = roundNodePattern.exec(line);
        if (roundMatch) {
            upsertNode(roundMatch[1], "roundRect", roundMatch[2]);
            continue;
        }

        const edgeMatch = edgePattern.exec(line);
        if (edgeMatch) {
            rawEdges.push({ from: edgeMatch[1], to: edgeMatch[2] });
            if (!nodeDefs.has(edgeMatch[1])) {
                upsertNode(edgeMatch[1], "rect", edgeMatch[1]);
            }
            if (!nodeDefs.has(edgeMatch[2])) {
                upsertNode(edgeMatch[2], "rect", edgeMatch[2]);
            }
            continue;
        }

        return { error: `解釈できない行があります: ${line}` };
    }

    const existingPositionById = new Map(state.nodes.map((node) => [node.id, { x: node.x, y: node.y }]));

    const parsedNodes = nodeOrder.map((id, index) => {
        const def = nodeDefs.get(id);
        const position = existingPositionById.get(id) || resolveAutoPosition(index);
        return {
            id: def.id,
            type: def.type,
            x: position.x,
            y: position.y,
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
            label: def.label
        };
    });

    const nodeMap = new Map(parsedNodes.map((node) => [node.id, node]));
    const parsedEdges = rawEdges.map((edge, index) => {
        const fromNode = nodeMap.get(edge.from);
        const toNode = nodeMap.get(edge.to);
        const fromSide = inferConnectionSide(fromNode, toNode);
        return {
            id: `e${index + 1}`,
            fromNodeId: edge.from,
            toNodeId: edge.to,
            fromSide,
            toSide: OPPOSITE_SIDE[fromSide]
        };
    });

    return { nodes: parsedNodes, edges: parsedEdges };
}

function applyViewTransform() {
    const transform = `translate(${viewState.offsetX}px, ${viewState.offsetY}px) scale(${viewState.scale})`;
    nodeLayer.style.transformOrigin = "0 0";
    edgeLayer.style.transformOrigin = "0 0";
    nodeLayer.style.transform = transform;
    edgeLayer.style.transform = transform;
}

function getGraphWorldBounds() {
    const visible = getVisibleWorldSize();
    let maxX = visible.width;
    let maxY = visible.height;

    state.nodes.forEach((node) => {
        maxX = Math.max(maxX, node.x + node.width + 120);
        maxY = Math.max(maxY, node.y + node.height + 120);
    });

    return { width: maxX, height: maxY };
}

function renderNodes() {
    nodeLayer.innerHTML = "";

    state.nodes.forEach((node) => {
        const element = document.createElement("div");
        element.className = `node${node.type === "roundRect" ? " round-rect" : ""}`;
        element.dataset.nodeId = node.id;
        element.style.left = `${node.x}px`;
        element.style.top = `${node.y}px`;

        if (state.editingNodeId === node.id) {
            const input = document.createElement("input");
            input.type = "text";
            input.className = "node-label-input";
            input.dataset.nodeId = node.id;
            input.value = node.label;
            element.appendChild(input);
        } else {
            element.textContent = node.label;
        }

        if (state.selectedNodeId === node.id) {
            element.classList.add("selected");
            HANDLE_SIDES.forEach((side) => {
                const handle = document.createElement("button");
                handle.type = "button";
                handle.className = "handle";
                handle.dataset.side = side;
                handle.dataset.nodeId = node.id;
                handle.setAttribute("aria-label", `${side} handle`);
                element.appendChild(handle);
            });
        }

        nodeLayer.appendChild(element);
    });
}

function ensureArrowMarker() {
    if (edgeLayer.querySelector("defs")) {
        return;
    }

    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    const arrowPath = document.createElementNS("http://www.w3.org/2000/svg", "path");

    marker.setAttribute("id", "edge-arrow");
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "9");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("orient", "auto-start-reverse");

    arrowPath.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    arrowPath.setAttribute("fill", "#33332f");

    marker.appendChild(arrowPath);
    defs.appendChild(marker);
    edgeLayer.appendChild(defs);
}

function renderEdges() {
    const bounds = getGraphWorldBounds();
    edgeLayer.setAttribute("width", `${bounds.width}`);
    edgeLayer.setAttribute("height", `${bounds.height}`);

    const oldLines = edgeLayer.querySelectorAll("line");
    oldLines.forEach((line) => line.remove());
    ensureArrowMarker();

    state.edges.forEach((edge) => {
        const fromNode = getNodeById(edge.fromNodeId);
        const toNode = getNodeById(edge.toNodeId);
        if (!fromNode || !toNode) {
            return;
        }

        const start = getNodeAnchor(fromNode, edge.fromSide);
        const end = getNodeAnchor(toNode, edge.toSide);
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("class", "edge-line");
        line.dataset.edgeId = edge.id;
        line.setAttribute("x1", `${start.x}`);
        line.setAttribute("y1", `${start.y}`);
        line.setAttribute("x2", `${end.x}`);
        line.setAttribute("y2", `${end.y}`);
        edgeLayer.appendChild(line);
    });

    if (state.connectionDraft) {
        const fromNode = getNodeById(state.connectionDraft.fromNodeId);
        if (!fromNode) {
            return;
        }
        const start = getNodeAnchor(fromNode, state.connectionDraft.fromSide);
        const end = state.connectionDraft.pointer;
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("class", "draft-line");
        line.setAttribute("x1", `${start.x}`);
        line.setAttribute("y1", `${start.y}`);
        line.setAttribute("x2", `${end.x}`);
        line.setAttribute("y2", `${end.y}`);
        edgeLayer.appendChild(line);
    }
}

function generateMermaid() {
    const lines = ["flowchart LR"];

    state.nodes.forEach((node) => {
        const label = escapeMermaidLabel(node.label);
        if (node.type === "roundRect") {
            lines.push(`    ${node.id}("${label}")`);
            return;
        }
        lines.push(`    ${node.id}["${label}"]`);
    });

    state.edges.forEach((edge) => {
        if (!getNodeById(edge.fromNodeId) || !getNodeById(edge.toNodeId)) {
            return;
        }
        lines.push(`    ${edge.fromNodeId} --> ${edge.toNodeId}`);
    });

    return lines.join("\n");
}

function renderMermaidEditor() {
    mermaidEditor.value = generateMermaid();
    setMermaidStatus("", false);
}

function startInlineNodeEdit(nodeId) {
    state.editingNodeId = nodeId;
    renderNodes();
    const input = nodeLayer.querySelector(`.node-label-input[data-node-id="${nodeId}"]`);
    if (input instanceof HTMLInputElement) {
        input.focus();
        input.select();
    }
}

function finishInlineNodeEdit(save) {
    if (!state.editingNodeId) {
        return;
    }

    const editingNodeId = state.editingNodeId;
    const input = nodeLayer.querySelector(`.node-label-input[data-node-id="${editingNodeId}"]`);
    const node = getNodeById(editingNodeId);

    if (save && input instanceof HTMLInputElement && node) {
        const nextLabel = input.value.trim();
        if (nextLabel) {
            node.label = nextLabel;
        }
    }

    state.editingNodeId = null;
    render();
}

function distancePointToSegment(point, a, b) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const apx = point.x - a.x;
    const apy = point.y - a.y;
    const abLen2 = abx * abx + aby * aby;

    if (abLen2 === 0) {
        return Math.hypot(apx, apy);
    }

    const t = clamp((apx * abx + apy * aby) / abLen2, 0, 1);
    const cx = a.x + abx * t;
    const cy = a.y + aby * t;
    return Math.hypot(point.x - cx, point.y - cy);
}

function findNearestEdge(worldPoint) {
    let bestEdge = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    state.edges.forEach((edge) => {
        const fromNode = getNodeById(edge.fromNodeId);
        const toNode = getNodeById(edge.toNodeId);
        if (!fromNode || !toNode) {
            return;
        }
        const a = getNodeAnchor(fromNode, edge.fromSide);
        const b = getNodeAnchor(toNode, edge.toSide);
        const distance = distancePointToSegment(worldPoint, a, b);
        if (distance < bestDistance) {
            bestDistance = distance;
            bestEdge = edge;
        }
    });

    const threshold = 10 / viewState.scale;
    return bestDistance <= threshold ? bestEdge : null;
}

function closeEdgeTargetEditor() {
    if (edgeTargetEditor && edgeTargetEditor.parentNode) {
        edgeTargetEditor.parentNode.removeChild(edgeTargetEditor);
    }
    edgeTargetEditor = null;
}

function openEdgeTargetEditor(edgeId, pixelPosition) {
    closeEdgeTargetEditor();

    const edge = getEdgeById(edgeId);
    if (!edge) {
        return;
    }

    const candidates = state.nodes.filter((node) => node.id !== edge.fromNodeId);
    if (candidates.length === 0) {
        setMermaidStatus("接続先にできるノードがありません。", true);
        return;
    }

    const select = document.createElement("select");
    select.className = "edge-target-select";

    candidates.forEach((node) => {
        const option = document.createElement("option");
        option.value = node.id;
        option.textContent = `${node.id}: ${node.label}`;
        if (node.id === edge.toNodeId) {
            option.selected = true;
        }
        select.appendChild(option);
    });

    const size = getCanvasPixelSize();
    select.style.left = `${clamp(pixelPosition.x, 8, size.width - 180)}px`;
    select.style.top = `${clamp(pixelPosition.y, 8, size.height - 36)}px`;

    select.addEventListener("change", () => {
        const nextNodeId = select.value;
        const targetEdge = getEdgeById(edgeId);
        const fromNode = targetEdge ? getNodeById(targetEdge.fromNodeId) : null;
        const toNode = getNodeById(nextNodeId);

        if (!targetEdge || !fromNode || !toNode) {
            closeEdgeTargetEditor();
            return;
        }

        const fromSide = inferConnectionSide(fromNode, toNode);
        targetEdge.toNodeId = nextNodeId;
        targetEdge.fromSide = fromSide;
        targetEdge.toSide = OPPOSITE_SIDE[fromSide];
        closeEdgeTargetEditor();
        render();
    });

    select.addEventListener("blur", closeEdgeTargetEditor);

    edgeTargetEditor = select;
    canvas.appendChild(select);
    select.focus();
}

function setView(scale, offsetX, offsetY, shouldRender) {
    viewState.scale = clamp(scale, viewState.minScale, viewState.maxScale);
    viewState.offsetX = offsetX;
    viewState.offsetY = offsetY;
    if (shouldRender) {
        render();
    }
}

function zoomAtPixel(factor, pixelX, pixelY) {
    const prevScale = viewState.scale;
    const nextScale = clamp(prevScale * factor, viewState.minScale, viewState.maxScale);
    if (nextScale === prevScale) {
        return;
    }

    const worldX = (pixelX - viewState.offsetX) / prevScale;
    const worldY = (pixelY - viewState.offsetY) / prevScale;
    const nextOffsetX = pixelX - worldX * nextScale;
    const nextOffsetY = pixelY - worldY * nextScale;

    setView(nextScale, nextOffsetX, nextOffsetY, true);
}

function render() {
    applyViewTransform();
    renderNodes();
    renderEdges();
    renderMermaidEditor();
}

function onCanvasClick(event) {
    if (suppressClick) {
        suppressClick = false;
        return;
    }

    if (state.editingNodeId) {
        return;
    }

    const target = event.target;
    if (!(target instanceof HTMLElement)) {
        return;
    }

    if (target.classList.contains("handle")) {
        const side = target.dataset.side;
        const nodeId = target.dataset.nodeId;
        if (!side || !nodeId) {
            return;
        }
        startConnection(nodeId, side, worldFromClient(event.clientX, event.clientY));
        render();
        return;
    }

    const nodeElement = target.closest(".node");
    if (nodeElement instanceof HTMLElement && nodeElement.dataset.nodeId) {
        selectNode(nodeElement.dataset.nodeId);
        render();
        return;
    }

    selectNode(null);
    cancelConnection();
    closeEdgeTargetEditor();
    render();
}

function onCanvasDoubleClick(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
        return;
    }

    if (target.classList.contains("handle")) {
        return;
    }

    const nodeElement = target.closest(".node");
    if (nodeElement instanceof HTMLElement && nodeElement.dataset.nodeId) {
        const nodeId = nodeElement.dataset.nodeId;
        selectNode(nodeId);
        startInlineNodeEdit(nodeId);
        return;
    }

    const edge = findNearestEdge(worldFromClient(event.clientX, event.clientY));
    if (!edge) {
        return;
    }

    openEdgeTargetEditor(edge.id, pixelFromClient(event.clientX, event.clientY));
}

function beginPan(clientX, clientY) {
    panState.active = true;
    panState.moved = false;
    panState.startX = clientX;
    panState.startY = clientY;
    panState.startOffsetX = viewState.offsetX;
    panState.startOffsetY = viewState.offsetY;
    canvas.classList.add("panning");
}

function updatePan(clientX, clientY) {
    if (!panState.active) {
        return;
    }

    const dx = clientX - panState.startX;
    const dy = clientY - panState.startY;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        panState.moved = true;
    }
    setView(viewState.scale, panState.startOffsetX + dx, panState.startOffsetY + dy, true);
}

function endPan() {
    if (!panState.active) {
        return;
    }

    if (panState.moved) {
        suppressClick = true;
    }
    panState.active = false;
    panState.moved = false;
    canvas.classList.remove("panning");
}

function onCanvasMouseDown(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || state.editingNodeId || event.detail > 1) {
        return;
    }

    if (target.closest(".edge-target-select")) {
        return;
    }

    const handleElement = target.closest(".handle");
    if (handleElement instanceof HTMLElement) {
        const side = handleElement.dataset.side;
        const nodeId = handleElement.dataset.nodeId;
        if (!side || !nodeId) {
            return;
        }
        startConnection(nodeId, side, worldFromClient(event.clientX, event.clientY));
        suppressClick = true;
        render();
        return;
    }

    const nodeElement = target.closest(".node");
    if (nodeElement instanceof HTMLElement && nodeElement.dataset.nodeId) {
        const node = getNodeById(nodeElement.dataset.nodeId);
        if (!node) {
            return;
        }

        const pointer = worldFromClient(event.clientX, event.clientY);
        dragState.nodeId = node.id;
        dragState.offsetX = pointer.x - node.x;
        dragState.offsetY = pointer.y - node.y;
        dragState.moved = false;
        selectNode(node.id);
        return;
    }

    beginPan(event.clientX, event.clientY);
}

function onCanvasMouseMove(event) {
    if (dragState.nodeId) {
        const node = getNodeById(dragState.nodeId);
        if (!node) {
            dragState.nodeId = null;
            return;
        }

        const pointer = worldFromClient(event.clientX, event.clientY);
        const pos = normalizePosition({
            x: pointer.x - dragState.offsetX,
            y: pointer.y - dragState.offsetY
        });

        node.x = pos.x;
        node.y = pos.y;
        dragState.moved = true;
        renderNodes();
        renderEdges();
        return;
    }

    if (panState.active) {
        updatePan(event.clientX, event.clientY);
        return;
    }

    if (!state.connectionDraft) {
        return;
    }

    updateConnectionDraft(worldFromClient(event.clientX, event.clientY));
    renderEdges();
}

function onWindowMouseUp() {
    if (dragState.nodeId) {
        if (dragState.moved) {
            suppressClick = true;
            render();
        }
        dragState.nodeId = null;
        dragState.offsetX = 0;
        dragState.offsetY = 0;
        dragState.moved = false;
        return;
    }

    if (panState.active) {
        endPan();
        return;
    }

    if (!state.connectionDraft) {
        return;
    }

    commitConnection();
    render();
}

function onCanvasWheel(event) {
    event.preventDefault();
    const pixel = pixelFromClient(event.clientX, event.clientY);
    const factor = Math.exp(-event.deltaY * 0.0015);
    zoomAtPixel(factor, pixel.x, pixel.y);
}

function onNodeLayerFocusOut(event) {
    const target = event.target;
    if (target instanceof HTMLElement && target.classList.contains("node-label-input") && state.editingNodeId) {
        finishInlineNodeEdit(true);
    }
}

function onNodeLayerKeyDown(event) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.classList.contains("node-label-input")) {
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        finishInlineNodeEdit(true);
        return;
    }

    if (event.key === "Escape") {
        event.preventDefault();
        finishInlineNodeEdit(false);
    }
}

function onKeyDown(event) {
    const target = event.target;
    if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
    ) {
        return;
    }

    if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        const type = event.shiftKey ? "roundRect" : "rect";
        const node = createNode(type);
        selectNode(node.id);
        render();
        return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
        if (state.selectedNodeId) {
            event.preventDefault();
            removeSelectedNode();
            render();
        }
        return;
    }

    if (event.key === "Escape") {
        if (state.editingNodeId) {
            finishInlineNodeEdit(false);
            return;
        }
        cancelConnection();
        closeEdgeTargetEditor();
        render();
    }
}

function tryApplyMermaidEditor() {
    if (state.editingNodeId) {
        return;
    }

    const parsed = parseMermaid(mermaidEditor.value);
    if (parsed.error) {
        setMermaidStatus(parsed.error, true);
        return;
    }

    applyParsedGraph(parsed.nodes, parsed.edges);
    render();
}

function onMermaidInput() {
    if (mermaidInputTimer) {
        window.clearTimeout(mermaidInputTimer);
    }

    mermaidInputTimer = window.setTimeout(() => {
        tryApplyMermaidEditor();
    }, 250);
}

function onMermaidBlur() {
    if (mermaidInputTimer) {
        window.clearTimeout(mermaidInputTimer);
        mermaidInputTimer = null;
    }
    tryApplyMermaidEditor();
}

function getTouchDistance(touches) {
    if (touches.length < 2) {
        return 0;
    }
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
}

function getTouchCenterPixel(touches) {
    return {
        x: (touches[0].clientX + touches[1].clientX) / 2 - getCanvasRect().left,
        y: (touches[0].clientY + touches[1].clientY) / 2 - getCanvasRect().top
    };
}

function onCanvasTouchStart(event) {
    if (event.touches.length >= 2) {
        event.preventDefault();
        viewState.isPinching = true;
        viewState.touchPanActive = false;
        viewState.pinchStartDistance = getTouchDistance(event.touches);
        viewState.pinchStartScale = viewState.scale;
        viewState.pinchStartCenter = getTouchCenterPixel(event.touches);
        viewState.pinchStartOffset = { x: viewState.offsetX, y: viewState.offsetY };
        return;
    }

    if (event.touches.length === 1) {
        const touch = event.touches[0];
        viewState.touchPanActive = true;
        viewState.touchPanStart = { x: touch.clientX, y: touch.clientY };
        viewState.touchPanStartOffset = { x: viewState.offsetX, y: viewState.offsetY };
    }
}

function onCanvasTouchMove(event) {
    if (viewState.isPinching && event.touches.length >= 2) {
        event.preventDefault();
        const distance = getTouchDistance(event.touches);
        if (viewState.pinchStartDistance <= 0) {
            return;
        }

        const center = getTouchCenterPixel(event.touches);
        const ratio = distance / viewState.pinchStartDistance;
        const acceleratedRatio = Math.pow(ratio, 1.35);
        const nextScale = clamp(
            viewState.pinchStartScale * acceleratedRatio,
            viewState.minScale,
            viewState.maxScale
        );

        const worldX = (viewState.pinchStartCenter.x - viewState.pinchStartOffset.x) / viewState.pinchStartScale;
        const worldY = (viewState.pinchStartCenter.y - viewState.pinchStartOffset.y) / viewState.pinchStartScale;
        const nextOffsetX = center.x - worldX * nextScale;
        const nextOffsetY = center.y - worldY * nextScale;

        setView(nextScale, nextOffsetX, nextOffsetY, true);
        return;
    }

    if (viewState.touchPanActive && event.touches.length === 1) {
        event.preventDefault();
        const touch = event.touches[0];
        const dx = touch.clientX - viewState.touchPanStart.x;
        const dy = touch.clientY - viewState.touchPanStart.y;
        setView(
            viewState.scale,
            viewState.touchPanStartOffset.x + dx,
            viewState.touchPanStartOffset.y + dy,
            true
        );
    }
}

function onCanvasTouchEnd(event) {
    if (event.touches.length < 2) {
        viewState.isPinching = false;
    }
    if (event.touches.length === 0) {
        viewState.touchPanActive = false;
    }
}

function bindEvents() {
    canvas.addEventListener("mousedown", onCanvasMouseDown);
    canvas.addEventListener("mousemove", onCanvasMouseMove);
    canvas.addEventListener("click", onCanvasClick);
    canvas.addEventListener("dblclick", onCanvasDoubleClick);
    canvas.addEventListener("wheel", onCanvasWheel, { passive: false });

    window.addEventListener("mouseup", onWindowMouseUp);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", render);

    canvas.addEventListener("touchstart", onCanvasTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onCanvasTouchMove, { passive: false });
    canvas.addEventListener("touchend", onCanvasTouchEnd);
    canvas.addEventListener("touchcancel", onCanvasTouchEnd);

    nodeLayer.addEventListener("focusout", onNodeLayerFocusOut);
    nodeLayer.addEventListener("keydown", onNodeLayerKeyDown);

    mermaidEditor.addEventListener("input", onMermaidInput);
    mermaidEditor.addEventListener("blur", onMermaidBlur);
}

function init() {
    bindEvents();
    render();
}

init();
