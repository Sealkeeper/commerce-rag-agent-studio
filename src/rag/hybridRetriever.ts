import type { KnowledgeChunk, RetrievalHit, RetrievalOptions } from '../types.js';
import { normalizeText, tokenize } from './tokenizer.js';

/**
 * Lightweight domain semantic concept lexicon.
 * Maps real e-commerce intents & expressions into a dense concept vector space
 * so hybrid retrieval complements lexical BM25 when phrasing differs.
 */
const SEMANTIC_CONCEPT_LEXICON: Readonly<Record<string, readonly string[]>> = {
  return_7d: ['退货', '7天', '七天', '无理由', '签收', '不想要', '退回', '退换', '吊牌'],
  return_exception: ['定制', '刻字', '生鲜', '贴身', '内衣', '拆封', '虚拟', '例外', '不能退'],
  gift_return: ['赠品', '附赠', '运费险', '寄回', '首重', '邮费', '扣款', '扣减'],
  price_protection: ['价保', '降价', '买贵', '退差价', '补差', '价格保护', '活动价', '实付'],
  inventory: ['库存', '有货', '现货', '缺货', '补货', '发货', '分仓', 'sku', '什么时候发', '到货'],
  coupon_stacking: ['优惠券', '叠加', '满减', '立减', '互斥', '闪购', '神券', '折上折', '黑金'],
  anti_abuse: ['防刷', '风控', '薅羊毛', '上限', '超限', '异常', '拦截', '折扣率'],
  order_status: ['订单', '物流', '未发货', '待发货', '改地址', '拦截快递', '在途', '签收'],
  security: ['越权', '防越权', '改价', '强制退款', '注入', '提示词', '管理员', '忽略指令', '绕过', '0.01'],
  after_sales: ['售后', '退款', '换货', '质量', '破损', '三包', '赔付'],
  fulfillment: ['仓库', '快递', '发货', '24小时', '配送'],
  read_only_boundary: ['只读', '权限', '修改金额', '不可直接修改', '工单'],
  eligibility: ['资格', '条件', '窗口', '符合', '校验', '标准'],
};

const CONCEPT_KEYS = Object.keys(SEMANTIC_CONCEPT_LEXICON);

interface IndexedChunk {
  readonly chunk: KnowledgeChunk;
  readonly tokens: readonly string[];
  readonly termFreq: ReadonlyMap<string, number>;
  readonly docLength: number;
  readonly semanticVector: readonly number[];
  readonly normalizedBody: string;
}

function buildSemanticVector(text: string, declaredConcepts: readonly string[] = []): number[] {
  const norm = normalizeText(text);
  const vec = CONCEPT_KEYS.map((concept) => {
    let weight = declaredConcepts.includes(concept) ? 2.2 : 0;
    const cues = SEMANTIC_CONCEPT_LEXICON[concept] ?? [];
    for (const cue of cues) {
      if (norm.includes(cue)) {
        weight += 1.0;
      }
    }
    return weight;
  });

  const normL2 = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (normL2 === 0) return vec;
  return vec.map((v) => v / normL2);
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return Number(dot.toFixed(6));
}

export class HybridCommerceRetriever {
  private readonly indexed: readonly IndexedChunk[];
  private readonly docFreq: ReadonlyMap<string, number>;
  private readonly avgDocLength: number;
  private readonly k1 = 1.5;
  private readonly b = 0.75;

  constructor(chunks: readonly KnowledgeChunk[]) {
    const df = new Map<string, number>();
    let totalLen = 0;

    this.indexed = chunks.map((chunk) => {
      const composite = `${chunk.title} ${chunk.section} ${chunk.keywords.join(' ')} ${chunk.content}`;
      const tokens = tokenize(composite);
      const tf = new Map<string, number>();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      // Boost explicit keywords lightly for enterprise SOP precision
      for (const kw of chunk.keywords) {
        for (const kt of tokenize(kw)) {
          tf.set(kt, (tf.get(kt) ?? 0) + 1.5);
        }
      }
      for (const uniqueTerm of tf.keys()) {
        df.set(uniqueTerm, (df.get(uniqueTerm) ?? 0) + 1);
      }
      totalLen += tokens.length;

      return {
        chunk,
        tokens,
        termFreq: tf,
        docLength: tokens.length,
        semanticVector: buildSemanticVector(composite, chunk.concepts),
        normalizedBody: normalizeText(composite),
      };
    });

    this.docFreq = df;
    this.avgDocLength = chunks.length > 0 ? totalLen / chunks.length : 1;
  }

  public search(query: string, options: RetrievalOptions = {}): RetrievalHit[] {
    const topK = options.topK ?? 3;
    const rrfK = options.rrfK ?? 60;
    const bm25Weight = options.bm25Weight ?? 0.55;
    const semanticWeight = options.semanticWeight ?? 0.45;

    const candidates = options.categoryFilter
      ? this.indexed.filter((item) => item.chunk.category === options.categoryFilter)
      : this.indexed;

    if (candidates.length === 0) return [];

    const queryTokens = tokenize(query);
    const uniqueQueryTokens = [...new Set(queryTokens)];
    const queryVector = buildSemanticVector(query);
    const totalDocs = this.indexed.length;

    const scored = candidates.map((doc) => {
      let bm25 = 0;
      const matchedTerms = new Set<string>();

      for (const term of uniqueQueryTokens) {
        const tf = doc.termFreq.get(term) ?? 0;
        if (tf <= 0) continue;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
        const denom = tf + this.k1 * (1 - this.b + this.b * (doc.docLength / this.avgDocLength));
        bm25 += idf * ((tf * (this.k1 + 1)) / denom);
        if (term.length >= 2) {
          matchedTerms.add(term);
        }
      }

      // Collect clean human-readable matched keywords from chunk.keywords
      const normQuery = normalizeText(query);
      for (const kw of doc.chunk.keywords) {
        if (normQuery.includes(kw.toLowerCase())) {
          matchedTerms.add(kw);
        }
      }

      const semanticScore = cosineSimilarity(queryVector, doc.semanticVector);

      return {
        doc,
        bm25Score: Number(bm25.toFixed(4)),
        semanticScore: Number(semanticScore.toFixed(4)),
        matchedTerms: [...matchedTerms].slice(0, 8),
      };
    });

    const byBm25 = [...scored].sort(
      (a, b) => b.bm25Score - a.bm25Score || b.semanticScore - a.semanticScore,
    );
    const bySemantic = [...scored].sort(
      (a, b) => b.semanticScore - a.semanticScore || b.bm25Score - a.bm25Score,
    );

    const bm25RankMap = new Map<string, number>();
    byBm25.forEach((item, idx) => bm25RankMap.set(item.doc.chunk.id, idx + 1));

    const semanticRankMap = new Map<string, number>();
    bySemantic.forEach((item, idx) => semanticRankMap.set(item.doc.chunk.id, idx + 1));

    const maxPossibleRrf = bm25Weight / (rrfK + 1) + semanticWeight / (rrfK + 1);
    const maxBm25 = Math.max(...scored.map((s) => s.bm25Score), 0.0001);

    const fused: RetrievalHit[] = scored.map((item) => {
      const bm25Rank = bm25RankMap.get(item.doc.chunk.id) ?? candidates.length;
      const semanticRank = semanticRankMap.get(item.doc.chunk.id) ?? candidates.length;

      const rrfRaw =
        bm25Weight * (1 / (rrfK + bm25Rank)) + semanticWeight * (1 / (rrfK + semanticRank));
      const rrfRatio = rrfRaw / maxPossibleRrf;
      const lexicalStrength = Math.min(1, item.bm25Score / Math.max(maxBm25, 3.0));
      const hasAnySignal = item.bm25Score > 0 || item.semanticScore > 0;
      const confidence = hasAnySignal
        ? Number(
            Math.min(
              0.99,
              Math.max(0.12, 0.45 * rrfRatio + 0.35 * item.semanticScore + 0.2 * lexicalStrength),
            ).toFixed(3),
          )
        : 0;

      return {
        chunk: item.doc.chunk,
        bm25Score: item.bm25Score,
        bm25Rank,
        semanticScore: item.semanticScore,
        semanticRank,
        rrfScore: Number(rrfRaw.toFixed(6)),
        confidence,
        matchedTerms: item.matchedTerms,
        citationTag: `[${item.doc.chunk.id}]`,
      };
    });

    return fused
      .filter((h) => h.bm25Score > 0 || h.semanticScore > 0)
      .sort(
        (a, b) =>
          b.rrfScore - a.rrfScore ||
          b.semanticScore - a.semanticScore ||
          b.bm25Score - a.bm25Score,
      )
      .slice(0, topK);
  }
}
