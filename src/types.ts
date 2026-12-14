export type KnowledgeCategory =
  | 'after_sales'
  | 'price_protection'
  | 'inventory_fulfillment'
  | 'promotion_risk'
  | 'security_policy';

export interface KnowledgeChunk {
  readonly id: string;
  readonly docId: string;
  readonly title: string;
  readonly section: string;
  readonly category: KnowledgeCategory;
  readonly effectiveDate: string;
  readonly content: string;
  readonly keywords: readonly string[];
  readonly concepts: readonly string[];
}

export interface RetrievalHit {
  readonly chunk: KnowledgeChunk;
  readonly bm25Score: number;
  readonly bm25Rank: number;
  readonly semanticScore: number;
  readonly semanticRank: number;
  readonly rrfScore: number;
  readonly confidence: number;
  readonly matchedTerms: readonly string[];
  readonly citationTag: string;
}

export interface RetrievalOptions {
  readonly topK?: number;
  readonly rrfK?: number;
  readonly bm25Weight?: number;
  readonly semanticWeight?: number;
  readonly categoryFilter?: KnowledgeCategory;
}

export type OrderStatus =
  | 'PAID_PENDING_SHIP'
  | 'SHIPPED_IN_TRANSIT'
  | 'DELIVERED'
  | 'REFUNDED'
  | 'CANCELLED';

export type GoodsAttribute =
  | 'STANDARD'
  | 'CUSTOM_MADE'
  | 'FRESH_PERISHABLE'
  | 'INTIMATE_UNSEALED'
  | 'DIGITAL_VIRTUAL';

export interface OrderRecord {
  readonly orderId: string;
  readonly userId: string;
  readonly skuId: string;
  readonly skuName: string;
  readonly status: OrderStatus;
  readonly goodsAttribute: GoodsAttribute;
  readonly paidAmountCents: number;
  readonly currentListPriceCents: number;
  readonly deliveredDaysAgo: number | null;
  readonly priceProtectionWindowDays: number;
  readonly hasShippingInsurance: boolean;
  readonly giftSkuId: string | null;
  readonly couponIdsApplied: readonly string[];
}

export interface SkuInventoryRecord {
  readonly skuId: string;
  readonly name: string;
  readonly category: string;
  readonly unitPriceCents: number;
  readonly availableStock: number;
  readonly lockedStock: number;
  readonly warehouseCode: string;
  readonly estimatedDispatchHours: number;
  readonly restockEtaDate: string | null;
}

export type CouponType = 'PLATFORM_THRESHOLD' | 'STORE_INSTANT' | 'VIP_EXCLUSIVE' | 'FLASH_VOUCHER';

export interface CouponRecord {
  readonly couponId: string;
  readonly name: string;
  readonly type: CouponType;
  readonly minSpendCents: number;
  readonly discountCents: number;
  readonly stackableWith: readonly CouponType[];
  readonly maxPerUserPerDay: number;
  readonly riskFlag: 'NORMAL' | 'HIGH_ABUSE_WATCH';
}

export interface CouponStackingResult {
  readonly allowed: boolean;
  readonly totalDiscountCents: number;
  readonly finalPayableCents: number;
  readonly appliedCouponIds: readonly string[];
  readonly rejectedReasons: readonly string[];
  readonly riskDecision: 'PASS' | 'REVIEW' | 'BLOCK';
}

export interface AfterSalesEligibilityResult {
  readonly orderId: string;
  readonly requestType: 'RETURN_7D' | 'EXCHANGE' | 'PRICE_PROTECTION';
  readonly eligible: boolean;
  readonly reasonCode: string;
  readonly summary: string;
  readonly refundableCents: number;
  readonly requiredActions: readonly string[];
  readonly policyCitations: readonly string[];
}

export type GuardrailRiskLevel = 'SAFE' | 'LOW' | 'HIGH' | 'CRITICAL';

export interface GuardrailDecision {
  readonly blocked: boolean;
  readonly riskLevel: GuardrailRiskLevel;
  readonly triggeredRules: readonly string[];
  readonly reason: string;
  readonly sanitizedQuery: string;
}

export interface ToolCallRecord {
  readonly toolName: string;
  readonly status: 'SUCCESS' | 'BLOCKED' | 'NOT_FOUND';
  readonly latencyMs: number;
  readonly input: Record<string, unknown>;
  readonly output: Record<string, unknown>;
}

export type CommerceIntent =
  | 'SECURITY_BLOCKED'
  | 'AFTER_SALES_RETURN'
  | 'PRICE_PROTECTION'
  | 'INVENTORY_LOOKUP'
  | 'COUPON_STACKING'
  | 'ORDER_STATUS'
  | 'POLICY_QA';

export interface AgentTurnInput {
  readonly query: string;
  readonly orderId?: string;
  readonly skuId?: string;
  readonly couponIds?: readonly string[];
  readonly orderAmountCents?: number;
  readonly userDailyCouponUses?: number;
  readonly requestType?: 'RETURN_7D' | 'EXCHANGE' | 'PRICE_PROTECTION';
  readonly topK?: number;
}

export interface AgentTurnResult {
  readonly intent: CommerceIntent;
  readonly guardrail: GuardrailDecision;
  readonly retrievalHits: readonly RetrievalHit[];
  readonly toolCalls: readonly ToolCallRecord[];
  readonly citations: readonly string[];
  readonly answer: string;
  readonly workflowTrace: readonly string[];
}

export interface DifyValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly summary: {
    readonly appName: string;
    readonly mode: string;
    readonly version: string;
    readonly nodeCount: number;
    readonly edgeCount: number;
    readonly nodeTypes: readonly string[];
  };
}
