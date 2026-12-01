export const GRAPH_CATALOG = Object.freeze([
  ["G01", "Project scope"], ["G02", "User stories"], ["G03", "Task stack"],
  ["G04", "Dependencies"], ["G05", "Milestones"], ["G06", "Risks"],
  ["G07", "Assumptions"], ["G08", "Decisions"], ["G09", "Critical path"],
  ["G10", "Deliverables"], ["G11", "File manifest"], ["G12", "Architecture"],
  ["G13", "Modules"], ["G14", "Interfaces"], ["G15", "Data model"],
  ["G16", "API contracts"], ["G17", "User flows"], ["G18", "Component map"],
  ["G19", "Accessibility"], ["G20", "Responsive design"], ["G21", "Security"],
  ["G22", "Privacy"], ["G23", "Error handling"], ["G24", "Validation"],
  ["G25", "Test strategy"], ["G26", "Test cases"], ["G27", "Test runs"],
  ["G28", "Build pipeline"], ["G29", "Deployment"], ["G30", "Operations"],
  ["G31", "Performance"], ["G32", "Compatibility"], ["G33", "Documentation"],
  ["G34", "Change log"], ["G35", "Evidence"], ["G36", "Research"],
  ["G37", "Acceptance criteria"], ["G38", "Open questions"], ["G39", "Feedback"],
  ["G40", "Defects"], ["G41", "Fixes"], ["G42", "Mitigations"],
  ["G43", "External dependencies"], ["G44", "Configuration"], ["G45", "Environment"],
  ["G46", "Content"], ["G47", "Assets"], ["G48", "Release checklist"],
  ["G49", "Rollback"], ["G50", "Project health"]
].map(([id, name]) => Object.freeze({ id, name })));

const GRAPH_IDS = new Set(GRAPH_CATALOG.map((graph) => graph.id));
const MAX_NODES_PER_GRAPH = 600;
const MAX_EDGES_PER_GRAPH = 2400;

export function createGraphCatalog() {
  return GRAPH_CATALOG.map(({ id, name }) => ({ id, name, n: [], e: [] }));
}

export function syncTaskGraphs(graphs, tasks, projectName) {
  const byId = new Map(graphs.map((graph) => [graph.id, graph]));
  const taskNodes = tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    phase: task.phase || "build"
  }));
  const dependencyEdges = tasks.flatMap((task) =>
    task.dependsOn.map((dependency) => [dependency, task.id, "depends-on"]));
  const acceptanceNodes = tasks.flatMap((task) =>
    task.acceptance.map((text, index) => ({
      id: `${task.id}-a${index + 1}`,
      title: text,
      taskId: task.id
    })));

  const projectNode = { id: "project", title: projectName || "Project" };
  const entries = {
    G01: [projectNode],
    G02: tasks.map((task) => ({ id: `story-${task.id}`, title: task.title })),
    G03: taskNodes,
    G04: taskNodes,
    G05: [...new Set(tasks.map((task) => task.phase || "build"))]
      .map((phase) => ({ id: `phase-${phase}`, title: phase })),
    G09: taskNodes,
    G10: taskNodes.filter((task) => task.status === "done"),
    G14: taskNodes.map((task) => ({ id: `interface-${task.id}`, title: task.title })),
    G26: acceptanceNodes,
    G37: acceptanceNodes,
    G50: [{ id: "health", title: `${tasks.filter((task) => task.status === "done").length}/${tasks.length} tasks complete` }]
  };

  Object.entries(entries).forEach(([id, nodes]) => {
    const graph = byId.get(id);
    if (graph) graph.n = nodes;
  });
  graphs.forEach((graph) => {
    if (!entries[graph.id]) graph.n = [{ ...projectNode }];
  });
  ["G04", "G09"].forEach((id) => {
    const graph = byId.get(id);
    if (graph) graph.e = dependencyEdges;
  });
  return graphs;
}

function hasCycle(nodes, edges) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const outgoing = new Map();
  edges.forEach(([from, to]) => {
    if (!outgoing.has(from)) outgoing.set(from, []);
    outgoing.get(from).push(to);
  });
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of outgoing.get(id) || []) {
      if (nodeIds.has(next) && visit(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  }
  return Array.from(nodeIds).some(visit);
}

export function validateGraphCatalog(graphs) {
  const errors = [];
  if (!Array.isArray(graphs) || graphs.length !== GRAPH_CATALOG.length) {
    return { valid: false, errors: ["The project must contain exactly 50 graph definitions."] };
  }
  const seenGraphIds = new Set();
  graphs.forEach((graph) => {
    if (!graph || !GRAPH_IDS.has(graph.id) || seenGraphIds.has(graph.id)) {
      errors.push("A graph ID is missing, duplicated, or not in the catalog.");
      return;
    }
    seenGraphIds.add(graph.id);
    if (!Array.isArray(graph.n) || graph.n.length > MAX_NODES_PER_GRAPH ||
      !Array.isArray(graph.e) || graph.e.length > MAX_EDGES_PER_GRAPH) {
      errors.push(`${graph.id} exceeds its node or edge limits.`);
      return;
    }
    const nodeIds = new Set();
    graph.n.forEach((node) => {
      if (!node || typeof node.id !== "string" || !node.id.trim() ||
        node.id.length > 180 || nodeIds.has(node.id)) {
        errors.push(`${graph.id} contains an invalid or duplicate node.`);
        return;
      }
      nodeIds.add(node.id);
    });
    graph.e.forEach((edge) => {
      if (!Array.isArray(edge) || edge.length < 2 ||
        typeof edge[0] !== "string" || typeof edge[1] !== "string" ||
        !nodeIds.has(edge[0]) || !nodeIds.has(edge[1])) {
        errors.push(`${graph.id} contains an edge that doesn't connect existing nodes.`);
      }
    });
    if ((graph.id === "G04" || graph.id === "G09") && hasCycle(graph.n, graph.e)) {
      errors.push(`${graph.id} contains a dependency cycle.`);
    }
  });
  if (seenGraphIds.size !== GRAPH_CATALOG.length) errors.push("One or more graph definitions are missing.");
  return { valid: errors.length === 0, errors };
}
