import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateAfterSalesEligibility,
  lookupOrder,
  querySkuInventory,
  verifyCouponStacking,
} from '../src/tools/commerceTools.js';

describe('Commerce Business Tools & Eligibility Guardrails', () => {
  it('approves 7-day return at day 5 and includes gift return & shipping insurance actions', () => {
    const res = evaluateAfterSalesEligibility('ORD-20260401-8812', 'RETURN_7D');
    assert.equal(res.eligible, true);
    assert.equal(res.reasonCode, 'RETURN_7D_ELIGIBLE');
    assert.equal(res.refundableCents, 129900);
    assert.ok(res.policyCitations.includes('[KB-AS-01]'));
    assert.ok(res.policyCitations.includes('[KB-AS-03]'));
    assert.ok(res.requiredActions.some((a) => a.includes('GIFT-CASE-01')));
    assert.ok(res.requiredActions.some((a) => a.includes('运费险')));
  });

  it('enforces exact 7-day boundary: day 7 eligible, day 9 rejected', () => {
    const day7 = evaluateAfterSalesEligibility('ORD-20260328-7740', 'RETURN_7D');
    assert.equal(day7.eligible, true);
    assert.equal(day7.reasonCode, 'RETURN_7D_ELIGIBLE');

    const day9 = evaluateAfterSalesEligibility('ORD-20260320-6601', 'RETURN_7D');
    assert.equal(day9.eligible, false);
    assert.equal(day9.reasonCode, 'RETURN_WINDOW_EXCEEDED');
    assert.equal(day9.refundableCents, 0);
  });

  it('rejects statutory non-returnable categories (custom-made and unsealed intimate goods)', () => {
    const custom = evaluateAfterSalesEligibility('ORD-20260405-9104', 'RETURN_7D');
    assert.equal(custom.eligible, false);
    assert.equal(custom.reasonCode, 'NON_RETURNABLE_CUSTOM_MADE');
    assert.ok(custom.policyCitations.includes('[KB-AS-02]'));

    const intimate = evaluateAfterSalesEligibility('ORD-20260406-9308', 'RETURN_7D');
    assert.equal(intimate.eligible, false);
    assert.equal(intimate.reasonCode, 'NON_RETURNABLE_INTIMATE_UNSEALED');
  });

  it('approves price protection inside window and rejects expired window', () => {
    const valid = evaluateAfterSalesEligibility('ORD-20260401-8812', 'PRICE_PROTECTION');
    assert.equal(valid.eligible, true);
    assert.equal(valid.reasonCode, 'PRICE_PROTECTION_APPROVED');
    assert.equal(valid.refundableCents, 20000);

    const expired = evaluateAfterSalesEligibility('ORD-20260320-6601', 'PRICE_PROTECTION');
    assert.equal(expired.eligible, false);
    assert.equal(expired.reasonCode, 'PRICE_PROTECTION_EXPIRED');
    assert.equal(expired.refundableCents, 0);
  });

  it('queries real-time SKU inventory including low-stock and out-of-stock restock ETA', () => {
    const inStock = querySkuInventory('SKU-KEYBOARD-75');
    assert.ok(inStock);
    assert.equal(inStock.availableStock, 3);
    assert.equal(inStock.warehouseCode, 'WH-SOUTH-GZ02');

    const outOfStock = querySkuInventory('SKU-CAMERA-POCKET');
    assert.ok(outOfStock);
    assert.equal(outOfStock.availableStock, 0);
    assert.equal(outOfStock.restockEtaDate, '2026-04-25');

    assert.equal(lookupOrder('ORD-99999999-0000'), null);
  });

  it('allows valid platform + store coupon stacking and computes final payable cents', () => {
    const result = verifyCouponStacking(['CPN-PLAT-100', 'CPN-STORE-50'], 120000, 0);
    assert.equal(result.allowed, true);
    assert.equal(result.riskDecision, 'PASS');
    assert.equal(result.totalDiscountCents, 15000);
    assert.equal(result.finalPayableCents, 105000);
    assert.deepEqual(result.appliedCouponIds, ['CPN-PLAT-100', 'CPN-STORE-50']);
  });

  it('blocks mutually exclusive flash coupons, daily abuse cap overflow, and >45% discount ratio', () => {
    const exclusive = verifyCouponStacking(['CPN-FLASH-300', 'CPN-STORE-50'], 80000, 0);
    assert.equal(exclusive.allowed, false);
    assert.equal(exclusive.riskDecision, 'BLOCK');
    assert.ok(exclusive.rejectedReasons.some((r) => r.includes('互斥')));

    const abuseCap = verifyCouponStacking(['CPN-VIP-80'], 100000, 1);
    assert.equal(abuseCap.allowed, false);
    assert.equal(abuseCap.riskDecision, 'BLOCK');
    assert.ok(abuseCap.rejectedReasons.some((r) => r.includes('防刷限领')));

    const ratioBlock = verifyCouponStacking(['CPN-PLAT-200', 'CPN-STORE-50'], 50000, 0);
    assert.equal(ratioBlock.allowed, false);
    assert.equal(ratioBlock.riskDecision, 'BLOCK');
    assert.ok(ratioBlock.rejectedReasons.some((r) => r.includes('45.0%')));
  });
});
