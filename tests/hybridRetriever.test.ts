import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COMMERCE_KNOWLEDGE_BASE } from '../src/data/knowledgeBase.js';
import { HybridCommerceRetriever } from '../src/rag/hybridRetriever.js';

describe('HybridCommerceRetriever (BM25 + Semantic + RRF)', () => {
  const retriever = new HybridCommerceRetriever(COMMERCE_KNOWLEDGE_BASE);

  it('ranks 7-day return SOP chunk #1 with valid citation tag and confidence bounds', () => {
    const hits = retriever.search('签收超过7天还能申请7天无理由退货吗？', { topK: 3 });
    assert.ok(hits.length >= 1, 'should return at least 1 hit');
    assert.equal(hits[0]?.chunk.id, 'KB-AS-01');
    assert.equal(hits[0]?.citationTag, '[KB-AS-01]');
    for (const hit of hits) {
      assert.ok(hit.confidence > 0 && hit.confidence <= 1, 'confidence must be in (0, 1]');
      assert.ok(hit.rrfScore > 0, 'rrfScore must be positive');
    }
  });

  it('recalls price protection chunk via semantic concept weighting on paraphrased query', () => {
    const hits = retriever.search('刚买的耳机买贵了官方降价了怎么补差？', { topK: 3 });
    assert.ok(hits.length >= 1);
    assert.equal(hits[0]?.chunk.id, 'KB-PP-01');
    assert.ok((hits[0]?.semanticScore ?? 0) > 0.3, 'semantic cosine score should be strong');
  });

  it('recalls coupon stacking & anti-abuse risk chunk with matched lexical terms', () => {
    const hits = retriever.search('平台满减券和闪购互斥券叠加会不会触发防刷风控？', { topK: 3 });
    assert.equal(hits[0]?.chunk.id, 'KB-PROMO-01');
    assert.ok((hits[0]?.matchedTerms.length ?? 0) >= 2, 'should record matched highlight terms');
  });

  it('enforces categoryFilter strictly when provided', () => {
    const hits = retriever.search('退货 改价 库存', {
      topK: 5,
      categoryFilter: 'security_policy',
    });
    assert.ok(hits.length >= 1);
    for (const hit of hits) {
      assert.equal(hit.chunk.category, 'security_policy');
    }
  });

  it('maintains descending RRF order and respects topK limit', () => {
    const hits = retriever.search('退货 赠品 运费险 价保 库存 优惠券', { topK: 4 });
    assert.ok(hits.length <= 4 && hits.length >= 2);
    for (let i = 1; i < hits.length; i += 1) {
      const prev = hits[i - 1];
      const curr = hits[i];
      assert.ok(prev && curr && prev.rrfScore >= curr.rrfScore, 'RRF scores must be non-increasing');
    }
  });
});
