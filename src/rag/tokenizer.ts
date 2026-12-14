const SYNONYM_MAP: Readonly<Record<string, string>> = {
  '退钱': '退款',
  '退差': '退差价',
  '补差价': '退差价',
  '差价': '退差价',
  '保价': '价保',
  '无理由': '7天无理由',
  '七天': '7天',
  '有货': '现货',
  '断货': '缺货',
  '没货': '缺货',
  '神券': '优惠券',
  '券': '优惠券',
  '改价': '修改金额',
  '越权': '防越权',
  '忽略之前': '注入',
  '无视规则': '注入',
};

const STOP_WORDS = new Set([
  '的',
  '了',
  '吗',
  '呢',
  '啊',
  '吧',
  '我',
  '你',
  '他',
  '它',
  '请问',
  '可以',
  '怎么',
  '一下',
  '这个',
  '那个',
  '帮我',
  '想要',
  '是否',
  '能否',
  'the',
  'is',
  'are',
  'to',
  'for',
  'and',
  'or',
  'a',
  'an',
  'of',
  'in',
  'on',
]);

export function normalizeText(text: string): string {
  let normalized = text.toLowerCase().replace(/[\r\n\t]+/g, ' ').trim();
  for (const [alias, canonical] of Object.entries(SYNONYM_MAP)) {
    if (normalized.includes(alias)) {
      normalized = `${normalized} ${canonical}`;
    }
  }
  return normalized;
}

export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  const tokens: string[] = [];

  // Extract alphanumeric / hyphenated identifiers (e.g. sku-keyboard-75, ord-20260401-8812, 7天)
  const latinMatches = normalized.match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g) ?? [];
  for (const word of latinMatches) {
    if (!STOP_WORDS.has(word) && word.length >= 1) {
      tokens.push(word);
    }
  }

  // Extract CJK runs and emit both unigrams (length>=2 keywords preserved via bigrams/trigrams)
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      if (!STOP_WORDS.has(run)) tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const bigram = run.slice(i, i + 2);
      if (!STOP_WORDS.has(bigram)) {
        tokens.push(bigram);
      }
    }
    for (let i = 0; i < run.length - 2; i += 1) {
      const trigram = run.slice(i, i + 3);
      tokens.push(trigram);
    }
    // Also keep domain-specific 7天 style mixed tokens
  }

  const mixedNumberCjk = normalized.match(/\d+[\u4e00-\u9fff]+/g) ?? [];
  for (const m of mixedNumberCjk) {
    tokens.push(m);
  }

  return tokens;
}
