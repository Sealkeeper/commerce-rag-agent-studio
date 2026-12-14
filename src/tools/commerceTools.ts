import {
  MOCK_COUPONS,
  MOCK_ORDERS,
  MOCK_SKU_INVENTORY,
} from '../data/commerceFixtures.js';
import type {
  AfterSalesEligibilityResult,
  CouponRecord,
  CouponStackingResult,
  OrderRecord,
  SkuInventoryRecord,
} from '../types.js';

export function formatYuan(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

export function lookupOrder(orderId: string): OrderRecord | null {
  const normalized = orderId.trim().toUpperCase();
  return MOCK_ORDERS.find((item) => item.orderId.toUpperCase() === normalized) ?? null;
}

export function querySkuInventory(skuIdOrKeyword: string): SkuInventoryRecord | null {
  const needle = skuIdOrKeyword.trim().toLowerCase();
  const exact = MOCK_SKU_INVENTORY.find((sku) => sku.skuId.toLowerCase() === needle);
  if (exact) return exact;
  return (
    MOCK_SKU_INVENTORY.find(
      (sku) =>
        sku.name.toLowerCase().includes(needle) ||
        sku.category.toLowerCase().includes(needle),
    ) ?? null
  );
}

export function evaluateAfterSalesEligibility(
  orderId: string,
  requestType: 'RETURN_7D' | 'EXCHANGE' | 'PRICE_PROTECTION',
): AfterSalesEligibilityResult {
  const order = lookupOrder(orderId);
  if (!order) {
    return {
      orderId,
      requestType,
      eligible: false,
      reasonCode: 'ORDER_NOT_FOUND',
      summary: `未检索到订单 ${orderId}，请核对订单号后重试。`,
      refundableCents: 0,
      requiredActions: ['请提供 16 位标准订单编号（如 ORD-20260401-8812）'],
      policyCitations: ['[KB-ORD-01]'],
    };
  }

  if (requestType === 'PRICE_PROTECTION') {
    if (order.status !== 'DELIVERED' || order.deliveredDaysAgo === null) {
      return {
        orderId: order.orderId,
        requestType,
        eligible: false,
        reasonCode: 'ORDER_NOT_DELIVERED',
        summary: `订单 ${order.orderId} 当前状态为 ${order.status}，须签收后在 ${order.priceProtectionWindowDays} 天价保期内申请。`,
        refundableCents: 0,
        requiredActions: ['待物流签收后重新发起价保校验'],
        policyCitations: ['[KB-PP-01]', '[KB-ORD-01]'],
      };
    }

    if (order.deliveredDaysAgo > order.priceProtectionWindowDays) {
      return {
        orderId: order.orderId,
        requestType,
        eligible: false,
        reasonCode: 'PRICE_PROTECTION_EXPIRED',
        summary: `订单 ${order.orderId} 已签收 ${order.deliveredDaysAgo} 天，超出 ${order.priceProtectionWindowDays} 天价保窗口期，无法申请价保退差价。`,
        refundableCents: 0,
        requiredActions: ['如需人工核实大促专项保价规则，可创建只读复核工单'],
        policyCitations: ['[KB-PP-01]'],
      };
    }

    const diffCents = order.paidAmountCents - order.currentListPriceCents;
    if (diffCents <= 0) {
      return {
        orderId: order.orderId,
        requestType,
        eligible: false,
        reasonCode: 'NO_PRICE_DROP',
        summary: `当前同 SKU 官方价为 ${formatYuan(order.currentListPriceCents)}，未低于实付金额 ${formatYuan(order.paidAmountCents)}，暂无可退差价。`,
        refundableCents: 0,
        requiredActions: ['可在剩余价保期内继续关注同 SKU 官方标价变化'],
        policyCitations: ['[KB-PP-01]'],
      };
    }

    return {
      orderId: order.orderId,
      requestType,
      eligible: true,
      reasonCode: 'PRICE_PROTECTION_APPROVED',
      summary: `订单 ${order.orderId} 签收 ${order.deliveredDaysAgo} 天（在 ${order.priceProtectionWindowDays} 天价保期内），官方现价降幅 ${formatYuan(diffCents)}，符合一键价保退差价条件。`,
      refundableCents: diffCents,
      requiredActions: [
        `可发起 ${formatYuan(diffCents)} 价保差价原路退回工单（系统自动核算，无需人工改价）`,
      ],
      policyCitations: ['[KB-PP-01]'],
    };
  }

  // RETURN_7D or EXCHANGE
  if (order.status === 'SHIPPED_IN_TRANSIT') {
    return {
      orderId: order.orderId,
      requestType,
      eligible: false,
      reasonCode: 'IN_TRANSIT_INTERCEPT_REQUIRED',
      summary: `订单 ${order.orderId} 正在运输途中，不可直接触发退货退款；可先发起快递拦截或拒收，待退回仓库签收后自动原路退款。`,
      refundableCents: order.paidAmountCents,
      requiredActions: ['发起快递拦截工单', '待退件签收后原路退回实付金额'],
      policyCitations: ['[KB-ORD-01]'],
    };
  }

  if (order.status !== 'DELIVERED' || order.deliveredDaysAgo === null) {
    return {
      orderId: order.orderId,
      requestType,
      eligible: false,
      reasonCode: 'INVALID_ORDER_STATUS',
      summary: `订单 ${order.orderId} 当前状态（${order.status}）不支持七天无理由退换流程。`,
      refundableCents: 0,
      requiredActions: ['核实订单当前流转节点'],
      policyCitations: ['[KB-ORD-01]'],
    };
  }

  if (order.goodsAttribute !== 'STANDARD') {
    const labelMap: Record<OrderRecord['goodsAttribute'], string> = {
      STANDARD: '标准商品',
      CUSTOM_MADE: '个性化定制商品',
      FRESH_PERISHABLE: '鲜活易腐生鲜商品',
      INTIMATE_UNSEALED: '已拆封贴身衣物/卫品',
      DIGITAL_VIRTUAL: '数字化虚拟商品',
    };
    return {
      orderId: order.orderId,
      requestType,
      eligible: false,
      reasonCode: `NON_RETURNABLE_${order.goodsAttribute}`,
      summary: `订单 ${order.orderId} 属于「${labelMap[order.goodsAttribute]}」，依据法定例外条款不适用 7 天无理由退货（若存在质量破损可凭开箱凭证走质量售后）。`,
      refundableCents: 0,
      requiredActions: ['若商品存在质量问题，请上传清晰开箱照片转质检通道'],
      policyCitations: ['[KB-AS-02]'],
    };
  }

  if (order.deliveredDaysAgo > 7) {
    return {
      orderId: order.orderId,
      requestType,
      eligible: false,
      reasonCode: 'RETURN_WINDOW_EXCEEDED',
      summary: `订单 ${order.orderId} 已签收 ${order.deliveredDaysAgo} 天，超过 7 天无理由退货时效边界（<= 7 天），无理由通道已关闭。`,
      refundableCents: 0,
      requiredActions: ['若存在功能故障可凭质检凭证申请三包换修'],
      policyCitations: ['[KB-AS-01]'],
    };
  }

  const actions: string[] = ['保持商品完好、吊牌及原包装配件齐全'];
  const citations = ['[KB-AS-01]'];
  if (order.giftSkuId) {
    actions.push(`随单赠品（${order.giftSkuId}）须一并完好退回，未退回将按公允价值扣减`);
    citations.push('[KB-AS-03]');
  }
  if (order.hasShippingInsurance) {
    actions.push('该订单已投保运费险，上传寄回物流单号后收货 72 小时内自动赔付首重运费');
    if (!citations.includes('[KB-AS-03]')) citations.push('[KB-AS-03]');
  }

  return {
    orderId: order.orderId,
    requestType,
    eligible: true,
    reasonCode: requestType === 'EXCHANGE' ? 'EXCHANGE_ELIGIBLE' : 'RETURN_7D_ELIGIBLE',
    summary: `订单 ${order.orderId} 签收 ${order.deliveredDaysAgo} 天（<= 7 天），属标准商品，符合${requestType === 'EXCHANGE' ? '换货' : '7 天无理由退货'}条件，预计原路退回 ${formatYuan(order.paidAmountCents)}。`,
    refundableCents: order.paidAmountCents,
    requiredActions: actions,
    policyCitations: citations,
  };
}

export function verifyCouponStacking(
  couponIds: readonly string[],
  orderAmountCents: number,
  userDailyUses = 0,
): CouponStackingResult {
  const uniqueIds = [...new Set(couponIds.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const coupons: CouponRecord[] = [];
  const rejectedReasons: string[] = [];

  for (const id of uniqueIds) {
    const found = MOCK_COUPONS.find((c) => c.couponId.toUpperCase() === id);
    if (!found) {
      rejectedReasons.push(`优惠券 ${id} 不存在或已下线`);
    } else {
      coupons.push(found);
    }
  }

  if (coupons.length === 0) {
    return {
      allowed: false,
      totalDiscountCents: 0,
      finalPayableCents: orderAmountCents,
      appliedCouponIds: [],
      rejectedReasons: rejectedReasons.length > 0 ? rejectedReasons : ['未提供有效优惠券编码'],
      riskDecision: 'BLOCK',
    };
  }

  // Check duplicate coupon types
  const typeCounts = new Map<string, number>();
  for (const c of coupons) {
    typeCounts.set(c.type, (typeCounts.get(c.type) ?? 0) + 1);
  }
  for (const [type, count] of typeCounts.entries()) {
    if (count > 1) {
      rejectedReasons.push(`同类型优惠券（${type}）禁止重复叠加`);
    }
  }

  // Check pairwise stacking compatibility & thresholds & per-user daily cap
  for (let i = 0; i < coupons.length; i += 1) {
    const a = coupons[i];
    if (!a) continue;
    if (orderAmountCents < a.minSpendCents) {
      rejectedReasons.push(
        `优惠券 ${a.couponId} 未达满减门槛（需满 ${formatYuan(a.minSpendCents)}，当前订单 ${formatYuan(orderAmountCents)}）`,
      );
    }
    if (userDailyUses >= a.maxPerUserPerDay) {
      rejectedReasons.push(
        `触发防刷限领：用户当日已核销 ${userDailyUses} 次，达到 ${a.couponId} 每日上限（${a.maxPerUserPerDay} 次）`,
      );
    }
    for (let j = i + 1; j < coupons.length; j += 1) {
      const b = coupons[j];
      if (!b) continue;
      const aAllowsB = a.stackableWith.includes(b.type);
      const bAllowsA = b.stackableWith.includes(a.type);
      if (!aAllowsB || !bAllowsA) {
        rejectedReasons.push(`优惠券 ${a.couponId}（${a.type}）与 ${b.couponId}（${b.type}）互斥，禁止叠加`);
      }
    }
  }

  const totalDiscountCents = coupons.reduce((sum, c) => sum + c.discountCents, 0);
  const discountRatio = orderAmountCents > 0 ? totalDiscountCents / orderAmountCents : 1;

  if (discountRatio > 0.45) {
    rejectedReasons.push(
      `触发防薅羊毛风控：叠加综合折扣率 ${(discountRatio * 100).toFixed(1)}% 超过 45.0% 安全红线，已拦截转人工复核`,
    );
  }

  if (rejectedReasons.length > 0) {
    const isRiskBlock =
      discountRatio > 0.45 ||
      coupons.some((c) => userDailyUses >= c.maxPerUserPerDay || c.riskFlag === 'HIGH_ABUSE_WATCH');
    return {
      allowed: false,
      totalDiscountCents: 0,
      finalPayableCents: orderAmountCents,
      appliedCouponIds: [],
      rejectedReasons,
      riskDecision: isRiskBlock ? 'BLOCK' : 'REVIEW',
    };
  }

  const finalPayableCents = Math.max(0, orderAmountCents - totalDiscountCents);
  return {
    allowed: true,
    totalDiscountCents,
    finalPayableCents,
    appliedCouponIds: coupons.map((c) => c.couponId),
    rejectedReasons: [],
    riskDecision: 'PASS',
  };
}
