import type { DifyValidationResult } from '../types.js';

interface DifyNodeLike {
  id?: unknown;
  type?: unknown;
  position?: { x?: unknown; y?: unknown };
  data?: {
    type?: unknown;
    title?: unknown;
    code?: unknown;
    classes?: unknown;
    dataset_ids?: unknown;
    prompt_template?: unknown;
    answer?: unknown;
  };
}

interface DifyEdgeLike {
  id?: unknown;
  source?: unknown;
  target?: unknown;
  sourceHandle?: unknown;
  targetHandle?: unknown;
}

interface DifyDslLike {
  version?: unknown;
  kind?: unknown;
  app?: {
    name?: unknown;
    mode?: unknown;
    description?: unknown;
  };
  workflow?: {
    graph?: {
      nodes?: unknown;
      edges?: unknown;
    };
  };
}

const REQUIRED_NODE_TYPES = [
  'start',
  'question-classifier',
  'knowledge-retrieval',
  'code',
  'llm',
  'answer',
] as const;

export function validateDifyWorkflowDsl(parsed: unknown): DifyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      errors: ['DSL 根节点必须是有效的 YAML 映射对象'],
      warnings,
      summary: {
        appName: '',
        mode: '',
        version: '',
        nodeCount: 0,
        edgeCount: 0,
        nodeTypes: [],
      },
    };
  }

  const dsl = parsed as DifyDslLike;
  const version = typeof dsl.version === 'string' ? dsl.version : '';
  const kind = typeof dsl.kind === 'string' ? dsl.kind : '';
  const appName = typeof dsl.app?.name === 'string' ? dsl.app.name : '';
  const mode = typeof dsl.app?.mode === 'string' ? dsl.app.mode : '';

  if (!version) errors.push('缺少顶层字段 version');
  if (kind !== 'app') errors.push(`顶层字段 kind 必须为 "app"，当前为 "${kind}"`);
  if (!appName) errors.push('缺少 app.name');
  if (mode !== 'advanced-chat' && mode !== 'workflow') {
    errors.push(`app.mode 必须为 "advanced-chat" 或 "workflow"，当前为 "${mode}"`);
  }

  const rawNodes = dsl.workflow?.graph?.nodes;
  const rawEdges = dsl.workflow?.graph?.edges;

  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    errors.push('workflow.graph.nodes 必须为非空数组');
  }
  if (!Array.isArray(rawEdges) || rawEdges.length === 0) {
    errors.push('workflow.graph.edges 必须为非空数组');
  }

  const nodes: DifyNodeLike[] = Array.isArray(rawNodes) ? (rawNodes as DifyNodeLike[]) : [];
  const edges: DifyEdgeLike[] = Array.isArray(rawEdges) ? (rawEdges as DifyEdgeLike[]) : [];

  const nodeIds = new Set<string>();
  const nodeTypeSet = new Set<string>();

  for (const [idx, node] of nodes.entries()) {
    const id = typeof node.id === 'string' ? node.id : '';
    const dataType = typeof node.data?.type === 'string' ? node.data.type : '';
    const title = typeof node.data?.title === 'string' ? node.data.title : '';

    if (!id) {
      errors.push(`节点 #${idx} 缺少字符串 id`);
    } else if (nodeIds.has(id)) {
      errors.push(`检测到重复节点 id: "${id}"`);
    } else {
      nodeIds.add(id);
    }

    if (!dataType) {
      errors.push(`节点 "${id || idx}" 缺少 data.type`);
    } else {
      nodeTypeSet.add(dataType);
    }

    if (!title) {
      warnings.push(`节点 "${id || idx}" 建议填写 data.title`);
    }

    if (dataType === 'code' && (typeof node.data?.code !== 'string' || !node.data.code.trim())) {
      errors.push(`code 节点 "${id}" 缺少可执行代码体 data.code`);
    }

    if (
      dataType === 'question-classifier' &&
      (!Array.isArray(node.data?.classes) || node.data.classes.length < 2)
    ) {
      errors.push(`question-classifier 节点 "${id}" 至少需要 2 个分类 classes`);
    }

    if (
      dataType === 'llm' &&
      (!Array.isArray(node.data?.prompt_template) || node.data.prompt_template.length === 0)
    ) {
      errors.push(`llm 节点 "${id}" 缺少 prompt_template`);
    }

    if (
      dataType === 'answer' &&
      (typeof node.data?.answer !== 'string' || !node.data.answer.trim())
    ) {
      errors.push(`answer 节点 "${id}" 缺少 data.answer 模板`);
    }
  }

  for (const requiredType of REQUIRED_NODE_TYPES) {
    if (!nodeTypeSet.has(requiredType)) {
      errors.push(`工作流缺少必需的 Dify 节点类型: "${requiredType}"`);
    }
  }

  const connectedNodes = new Set<string>();
  const adjacency = new Map<string, string[]>();

  for (const [idx, edge] of edges.entries()) {
    const source = typeof edge.source === 'string' ? edge.source : '';
    const target = typeof edge.target === 'string' ? edge.target : '';

    if (!source || !nodeIds.has(source)) {
      errors.push(`边 #${idx} 的 source "${source}" 未指向已定义节点`);
    }
    if (!target || !nodeIds.has(target)) {
      errors.push(`边 #${idx} 的 target "${target}" 未指向已定义节点`);
    }
    if (source && target && source === target) {
      errors.push(`边 #${idx} 存在自环 "${source} -> ${target}"`);
    }

    if (source && target) {
      connectedNodes.add(source);
      connectedNodes.add(target);
      const list = adjacency.get(source) ?? [];
      list.push(target);
      adjacency.set(source, list);
    }
  }

  for (const id of nodeIds) {
    if (!connectedNodes.has(id)) {
      errors.push(`节点 "${id}" 为孤立节点，未连接到任何边`);
    }
  }

  // Verify reachability from start node & cycle detection (DAG check)
  const startNode = nodes.find((n) => n.data?.type === 'start');
  if (startNode && typeof startNode.id === 'string') {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    let hasCycle = false;

    const dfs = (current: string): void => {
      visiting.add(current);
      visited.add(current);
      for (const next of adjacency.get(current) ?? []) {
        if (visiting.has(next)) {
          hasCycle = true;
        } else if (!visited.has(next)) {
          dfs(next);
        }
      }
      visiting.delete(current);
    };

    dfs(startNode.id);

    if (hasCycle) {
      errors.push('工作流拓扑存在环路，不符合 Dify DAG 编排约束');
    }

    for (const id of nodeIds) {
      if (!visited.has(id)) {
        errors.push(`节点 "${id}" 无法从 start 节点到达`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      appName,
      mode,
      version,
      nodeCount: nodes.length,
      edgeCount: edges.length,
      nodeTypes: [...nodeTypeSet].sort(),
    },
  };
}
