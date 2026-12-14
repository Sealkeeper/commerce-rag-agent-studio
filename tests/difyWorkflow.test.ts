import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { parse as parseYaml } from 'yaml';
import { validateDifyWorkflowDsl } from '../src/workflows/difyValidator.js';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const WORKFLOW_YAML_PATH = resolve(REPO_ROOT, 'workflows', 'commerce_support_dify.yml');
const DOCS_YAML_PATH = resolve(REPO_ROOT, 'docs', 'commerce_support_dify.yml');

describe('Dify Workflow DSL YAML Validation', () => {
  it('parses workflows/commerce_support_dify.yml cleanly and passes full DAG & node checks', () => {
    const raw = readFileSync(WORKFLOW_YAML_PATH, 'utf8');
    const parsed = parseYaml(raw);
    const result = validateDifyWorkflowDsl(parsed);

    assert.equal(result.valid, true, `Expected valid Dify DSL, got errors: ${result.errors.join('; ')}`);
    assert.equal(result.errors.length, 0);
    assert.equal(result.summary.mode, 'advanced-chat');
    assert.equal(result.summary.version, '0.1.5');
    assert.ok(result.summary.nodeCount >= 8);
    assert.ok(result.summary.edgeCount >= 8);

    for (const expectedType of [
      'start',
      'question-classifier',
      'knowledge-retrieval',
      'code',
      'if-else',
      'llm',
      'answer',
    ]) {
      assert.ok(
        result.summary.nodeTypes.includes(expectedType),
        `Missing required Dify node type: ${expectedType}`,
      );
    }
  });

  it('keeps docs/commerce_support_dify.yml byte-for-byte synchronized with workflows/commerce_support_dify.yml', () => {
    const sourceYaml = readFileSync(WORKFLOW_YAML_PATH, 'utf8');
    const docsYaml = readFileSync(DOCS_YAML_PATH, 'utf8');
    assert.equal(docsYaml, sourceYaml, 'docs copy of Dify YAML must match workflows/ source exactly');
  });

  it('rejects invalid Dify DSLs (broken edge target, missing node types, or cyclic graph)', () => {
    const brokenDsl = {
      version: '0.1.5',
      kind: 'app',
      app: { name: 'Broken Flow', mode: 'advanced-chat' },
      workflow: {
        graph: {
          nodes: [
            { id: 'n1', data: { type: 'start', title: 'Start' } },
            { id: 'n2', data: { type: 'answer', title: 'End', answer: 'hi' } },
          ],
          edges: [
            { id: 'e1', source: 'n1', target: 'n2' },
            { id: 'e2', source: 'n2', target: 'n1' },
            { id: 'e3', source: 'n2', target: 'non_existent' },
          ],
        },
      },
    };
    const result = validateDifyWorkflowDsl(brokenDsl);
    assert.equal(result.valid, false);
    assert.ok(result.errors.some((e) => e.includes('环路')));
    assert.ok(result.errors.some((e) => e.includes('non_existent')));
    assert.ok(result.errors.some((e) => e.includes('knowledge-retrieval')));
  });
});
