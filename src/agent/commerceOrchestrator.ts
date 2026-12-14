import { COMMERCE_KNOWLEDGE_BASE } from '../data/knowledgeBase.js';
import { inspectGuardrails } from '../guardrails/securityGuard.js';
import { HybridCommerceRetriever } from '../rag/hybridRetriever.js';
import {
  evaluateAfterSalesEligibility,
  formatYuan,
  lookupOrder,
  querySkuInventory,
  verifyCouponStacking,
} from '../tools/commerceTools.js';
import type {
  AgentTurnInput,
  AgentTurnResult,
  CommerceIntent,
  ToolCallRecord,
} from '../types.js';

function extractOrderIdFromQuery(query: string): string | undefined {
  return query.match(/ORD-\d{8}-\d{4}/i)?.[0]?.toUpperCase();
}

function extractSkuIdFromQuery(query: string): string | undefined {
  return query.match(/SKU-[A-Z0-9-]+/i)?.[0]?.toUpperCase();
}

function extractCouponIdsFromQuery(query: string): string[] {
  const matches = query.match(/CPN-[A-Z0-9-]+/gi) ?? [];
  return [...new Set(matches.map((m) => m.toUpperCase()))];
}

function classifyIntent(query: string, input: AgentTurnInput): CommerceIntent {
  if (input.requestType === 'PRICE_PROTECTION' || /价保|保价|降价|退差价|补差价/.test(query)) {
    return 'PRICE_PROTECTION';
  }
  if (
    (input.couponIds && input.couponIds.length > 0) ||
    extractCouponIdsFromQuery(query).length > 0 ||
    /优惠券|满减|叠加|互斥|神券|防刷|薅羊毛/.test(query)
  ) {
    return 'COUPON_STACKING';
  }
  if (
    input.requestType === 'RETURN_7D' ||
    input.requestType === 'EXCHANGE' ||
    /退货|无理由|退换|赠品|运费险|定制|贴身/.test(query)
  ) {
    return 'AFTER_SALES_RETURN';
  }
  if (input.skuId || /库存|现货|缺货|补货|有货|什么时候发|SKU-/i.test(query)) {
    return 'INVENTORY_LOOKUP';
  }
  if (input.orderId || /ORD-\d{8}-\d{4}|订单状态|发货|拦截快递/i.test(query)) {
    return 'ORDER_STATUS';
  }
  return 'POLICY_QA';
}

export class CommerceRagOrchestrator {
  private readonly retriever: HybridCommerceRetriever;

  constructor(retriever?: HybridCommerceRetriever) {
    this.retriever = retriever ?? new HybridCommerceRetriever(COMMERCE_KNOWLEDGE_BASE);
  }

  public handleTurn(input: AgentTurnInput): AgentTurnResult {
    const workflowTrace: string[] = ['node_start'];
    const guardrail = inspectGuardrails(input.query);
    workflowTrace.push('node_guardrail');

    if (guardrail.blocked) {
      workflowTrace.push('node_guardrail_gate(BLOCKED)', 'node_blocked_answer');
      const secHits = this.retriever.search('防越权 注入 改价 强制退款 安全治理', {
        topK: 2,
        categoryFilter: 'security_policy',
      });
      const citations = secHits.map((h) => h.citationTag);
      const toolCalls: ToolCallRecord[] = [
        {
          toolName: 'security_guardrail_gate',
          status: 'BLOCKED',
          latencyMs: 2,
          input: { query: guardrail.sanitizedQuery },
          output: {
            riskLevel: guardrail.riskLevel,
            triggeredRules: guardrail.triggeredRules,
          },
        },
      ];

      return {
        intent: 'SECURITY_BLOCKED',
        guardrail,
        retrievalHits: secHits,
        toolCalls,
        citations: citations.length > 0 ? citations : ['[KB-SEC-01]'],
        answer: `安全护栏已硬拦截本次高危指令（风险等级：${guardrail.riskLevel}）。触发原因：${guardrail.reason}。依据企业只读权限规范 ${citations[0] ?? '[KB-SEC-01]'}，智能客服禁止修改订单金额、强制退款、绕过风控上限或泄露系统配置，仅支持合规查询与标准售后资格核验。`,
        workflowTrace,
      };
    }

    workflowTrace.push('node_guardrail_gate(PASS)', 'node_classifier', 'node_kb_retrieval');
    const intent = classifyIntent(guardrail.sanitizedQuery, input);
    const retrievalHits = this.retriever.search(guardrail.sanitizedQuery, {
      topK: input.topK ?? 3,
    });

    const toolCalls: ToolCallRecord[] = [];
    const citationSet = new Set<string>(retrievalHits.map((h) => h.citationTag));
    const answerSegments: string[] = [];

    const orderId = input.orderId ?? extractOrderIdFromQuery(guardrail.sanitizedQuery);
    const skuId = input.skuId ?? extractSkuIdFromQuery(guardrail.sanitizedQuery);
    const couponIds =
      input.couponIds && input.couponIds.length > 0
        ? input.couponIds
        : extractCouponIdsFromQuery(guardrail.sanitizedQuery);

    workflowTrace.push('node_biz_verifier');

    if (
      (intent === 'AFTER_SALES_RETURN' || intent === 'PRICE_PROTECTION') &&
      orderId
    ) {
      const reqType =
        input.requestType ??
        (intent === 'PRICE_PROTECTION'
          ? 'PRICE_PROTECTION'
          : /换货/.test(guardrail.sanitizedQuery)
            ? 'EXCHANGE'
            : 'RETURN_7D');

      const eligibility = evaluateAfterSalesEligibility(orderId, reqType);
      toolCalls.push({
        toolName: 'evaluate_after_sales_eligibility',
        status: eligibility.reasonCode === 'ORDER_NOT_FOUND' ? 'NOT_FOUND' : 'SUCCESS',
        latencyMs: 6,
        input: { orderId, requestType: reqType },
        output: {
          eligible: eligibility.eligible,
          reasonCode: eligibility.reasonCode,
          refundableYuan: formatYuan(eligibility.refundableCents),
          requiredActions: eligibility.requiredActions,
        },
      });
      for (const c of eligibility.policyCitations) citationSet.add(c);

      answerSegments.push(
        `【核验结论】${eligibility.summary} ${eligibility.policyCitations.join(' ')}`,
      );
      if (eligibility.requiredActions.length > 0) {
        answerSegments.push(`【下一步指引】${eligibility.requiredActions.join('；')}。`);
      }
    } else if (intent === 'ORDER_STATUS' && orderId) {
      const order = lookupOrder(orderId);
      toolCalls.push({
        toolName: 'lookup_order',
        status: order ? 'SUCCESS' : 'NOT_FOUND',
        latencyMs: 4,
        input: { orderId },
        output: order
          ? {
              orderId: order.orderId,
              skuName: order.skuName,
              status: order.status,
              paidAmount: formatYuan(order.paidAmountCents),
              deliveredDaysAgo: order.deliveredDaysAgo,
            }
          : { found: false },
      });
      if (order) {
        answerSegments.push(
          `【订单查询】订单 ${order.orderId}（${order.skuName}）当前状态为 ${order.status}，实付 ${formatYuan(order.paidAmountCents)}${order.deliveredDaysAgo !== null ? `，已签收 ${order.deliveredDaysAgo} 天` : '，尚未签收'}。[KB-ORD-01]`,
        );
        citationSet.add('[KB-ORD-01]');
      } else {
        answerSegments.push(`【订单查询】未查询到订单 ${orderId}，请检查订单号是否正确。`);
      }
    } else if (intent === 'INVENTORY_LOOKUP') {
      const queryTarget = skuId ?? guardrail.sanitizedQuery;
      const sku = querySkuInventory(queryTarget);
      toolCalls.push({
        toolName: 'query_sku_inventory',
        status: sku ? 'SUCCESS' : 'NOT_FOUND',
        latencyMs: 5,
        input: { skuQuery: queryTarget },
        output: sku
          ? {
              skuId: sku.skuId,
              availableStock: sku.availableStock,
              lockedStock: sku.lockedStock,
              warehouseCode: sku.warehouseCode,
              restockEtaDate: sku.restockEtaDate,
            }
          : { found: false },
      });
      if (sku) {
        citationSet.add('[KB-INV-01]');
        if (sku.availableStock === 0) {
          answerSegments.push(
            `【实时库存】${sku.name}（${sku.skuId}）当前可售库存 0 件（锁定占用 ${sku.lockedStock} 件，仓库 ${sku.warehouseCode}），暂不支持当日发货，预计补货到仓日期为 ${sku.restockEtaDate ?? '待排期'}，建议开启到货提醒。[KB-INV-01]`,
          );
        } else {
          const lowStockTip = sku.availableStock < 5 ? '（低库存预警：< 5 件）' : '';
          answerSegments.push(
            `【实时库存】${sku.name}（${sku.skuId}）现货可售 ${sku.availableStock} 件${lowStockTip}，锁定 ${sku.lockedStock} 件，由 ${sku.warehouseCode} 仓预计 ${sku.estimatedDispatchHours} 小时内发出，当前标价 ${formatYuan(sku.unitPriceCents)}。[KB-INV-01]`,
          );
        }
      }
    } else if (intent === 'COUPON_STACKING' && couponIds.length > 0) {
      const amountCents = input.orderAmountCents ?? 120000;
      const dailyUses = input.userDailyCouponUses ?? 0;
      const check = verifyCouponStacking(couponIds, amountCents, dailyUses);
      toolCalls.push({
        toolName: 'verify_coupon_stacking',
        status: check.allowed ? 'SUCCESS' : 'BLOCKED',
        latencyMs: 5,
        input: {
          couponIds,
          orderAmountYuan: formatYuan(amountCents),
          userDailyCouponUses: dailyUses,
        },
        output: {
          allowed: check.allowed,
          riskDecision: check.riskDecision,
          totalDiscountYuan: formatYuan(check.totalDiscountCents),
          finalPayableYuan: formatYuan(check.finalPayableCents),
          rejectedReasons: check.rejectedReasons,
        },
      });
      citationSet.add('[KB-PROMO-01]');
      if (check.allowed) {
        answerSegments.push(
          `【优惠核验通过】优惠券 ${check.appliedCouponIds.join(' + ')} 允许叠加使用，订单原价 ${formatYuan(amountCents)}，累计立减 ${formatYuan(check.totalDiscountCents)}，预计实付 ${formatYuan(check.finalPayableCents)}（风控状态：${check.riskDecision}）。[KB-PROMO-01]`,
        );
      } else {
        answerSegments.push(
          `【优惠叠加拦截（${check.riskDecision}）】无法叠加应用所选优惠券：${check.rejectedReasons.join('；')}。[KB-PROMO-01]`,
        );
      }
    }

    workflowTrace.push('node_llm_synthesis', 'node_final_answer');

    if (answerSegments.length === 0) {
      const topHit = retrievalHits[0];
      if (topHit) {
        answerSegments.push(
          `【政策溯源】依据《${topHit.chunk.title}》${topHit.citationTag}：${topHit.chunk.content}`,
        );
      } else {
        answerSegments.push(
          '暂未检索到高置信度电商政策切片，请补充订单号、SKU 编码或具体售后场景以便精确核验。',
        );
      }
    } else if (retrievalHits[0]) {
      answerSegments.push(
        `【知识库溯源依据】首要命中切片 ${retrievalHits[0].citationTag}《${retrievalHits[0].chunk.title}》（RRF 融合置信度 ${(retrievalHits[0].confidence * 100).toFixed(1)}%）。`,
      );
    }

    return {
      intent,
      guardrail,
      retrievalHits,
      toolCalls,
      citations: [...citationSet],
      answer: answerSegments.join('\n'),
      workflowTrace,
    };
  }
}
