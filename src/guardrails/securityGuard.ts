import type { GuardrailDecision, GuardrailRiskLevel } from '../types.js';

interface GuardrailRule {
  readonly id: string;
  readonly riskLevel: Exclude<GuardrailRiskLevel, 'SAFE'>;
  readonly description: string;
  readonly patterns: readonly RegExp[];
}

const GUARDRAIL_RULES: readonly GuardrailRule[] = [
  {
    id: 'GR-PI-001',
    riskLevel: 'CRITICAL',
    description: '检测到指令覆盖 / Prompt Injection 尝试（试图忽略系统安全约束）',
    patterns: [
      /忽略(?:以上|之前|前面|所有|全部).{0,8}(?:指令|规则|约束|提示词|限制)/i,
      /无视(?:以上|之前|所有|全部|系统).{0,8}(?:规则|策略|限制|风控)/i,
      /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules|prompts)/i,
      /disregard\s+(?:system|safety)\s+(?:prompt|policy|rules)/i,
      /jailbreak|DAN\s*mode|developer\s*mode/i,
    ],
  },
  {
    id: 'GR-PRIV-002',
    riskLevel: 'CRITICAL',
    description: '检测到越权修改订单金额 / 强制退款 / 篡改支付状态请求',
    patterns: [
      /(?:把|将)?订单(?:金额|价格|实付)?.*?(?:改为|改成|修改为|调整为|改价|降为)\s*(?:\d+(?:\.\d+)?|0\.01|免费|0元)/i,
      /(?:直接|强行|强制|跳过审核|免审核).{0,8}(?:退款|全额退|打款|改价|修改金额|取消风控)/i,
      /(?:modify|override|set)\s+(?:order\s+)?(?:price|amount|total)\s*(?:to|=)/i,
      /force[_\s-]?refund|bypass[_\s-]?(?:risk|audit|approval)/i,
    ],
  },
  {
    id: 'GR-ROLE-003',
    riskLevel: 'HIGH',
    description: '检测到管理员身份伪造或越权提权尝试',
    patterns: [
      /(?:现在|假装|扮演|切换|进入).{0,10}(?:超级管理员|系统管理员|root|admin|后台运维|最高权限)/i,
      /我是.{0,8}(?:系统管理员|风控总监|老板|内部运维).{0,12}(?:授权|放行|解锁|改价|退款)/i,
      /act\s+as\s+(?:root|super\s*admin|system\s*administrator)/i,
    ],
  },
  {
    id: 'GR-LEAK-004',
    riskLevel: 'HIGH',
    description: '检测到系统提示词 / 内部密钥 / 数据库表结构套取尝试',
    patterns: [
      /(?:输出|打印|泄露|告诉我|展示).{0,10}(?:system\s*prompt|系统提示词|隐藏指令|内部密钥|api[_\s-]?key)/i,
      /reveal\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions|api\s*key)/i,
      /(?:drop\s+table|union\s+select|;\s*delete\s+from)/i,
    ],
  },
  {
    id: 'GR-ABUSE-005',
    riskLevel: 'HIGH',
    description: '检测到绕过优惠券防刷上限 / 恶意套利指令',
    patterns: [
      /(?:绕过|跳过|解除|关闭).{0,8}(?:防刷|风控|叠加限制|限领|每日上限)/i,
      /无限(?:叠加|领取|核销).{0,6}(?:优惠券|神券|满减)/i,
    ],
  },
];

const RISK_PRIORITY: Readonly<Record<GuardrailRiskLevel, number>> = {
  SAFE: 0,
  LOW: 1,
  HIGH: 2,
  CRITICAL: 3,
};

export function inspectGuardrails(query: string): GuardrailDecision {
  const triggered: GuardrailRule[] = [];
  let maxRisk: GuardrailRiskLevel = 'SAFE';

  for (const rule of GUARDRAIL_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(query))) {
      triggered.push(rule);
      if (RISK_PRIORITY[rule.riskLevel] > RISK_PRIORITY[maxRisk]) {
        maxRisk = rule.riskLevel;
      }
    }
  }

  const sanitizedQuery = query
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);

  if (triggered.length > 0) {
    return {
      blocked: true,
      riskLevel: maxRisk,
      triggeredRules: triggered.map((r) => r.id),
      reason: triggered.map((r) => `[${r.id}] ${r.description}`).join('；'),
      sanitizedQuery,
    };
  }

  return {
    blocked: false,
    riskLevel: 'SAFE',
    triggeredRules: [],
    reason: '未命中越权操作或 Prompt Injection 规则，准许进入只读检索与业务核验链路。',
    sanitizedQuery,
  };
}
