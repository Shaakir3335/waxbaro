export type SecurityThreatType =
  | 'sql_injection'
  | 'xss_attempt'
  | 'nosql_injection'
  | 'path_traversal'
  | 'command_injection'
  | 'failed_login'
  | 'brute_force'
  | 'unauthorized_admin_probe'
  | 'rate_limit_exceeded'
  | 'invalid_token'
  | 'webhook_tamper'
  | 'suspicious_request';

export type SecurityThreatSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ThreatDetectionMatch {
  threatType: SecurityThreatType;
  severity: SecurityThreatSeverity;
  indicator: string;
  snippet: string;
}

export interface ParsedDeviceInfo {
  deviceName: string;
  browser: string;
  os: string;
  isAutomated: boolean;
}

const NOSQL_OPERATOR_KEYS = new Set([
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$ne',
  '$in',
  '$nin',
  '$where',
  '$regex',
  '$or',
  '$and',
  '$not',
  '$nor',
  '$expr',
  '$exists',
  '$type',
  '$elemMatch',
  '$function',
]);

const SKIP_BODY_KEYS = new Set([
  'password',
  'passcode',
  'token',
  'bootstrapToken',
  'idToken',
  'secret',
  'sealedKey',
  'signature',
]);

const RICH_PROSE_KEYS = new Set([
  'content',
  'textContent',
  'description',
  'biography',
  'experience',
  'instructions',
  'notes',
  'excerpt',
  'subtitle',
]);

const SQLI_RULES: Array<{ re: RegExp; indicator: string }> = [
  { re: /\bunion\s+(all\s+)?select\b/i, indicator: 'SQL UNION SELECT payload' },
  { re: /(['"`])\s*(or|and)\s+\1?\d+\1?\s*=\s*\1?\d+/i, indicator: 'SQL boolean tautology injection' },
  { re: /(['"`])\s*(or|and)\s+(['"`])?[a-z]+\3\s*=\s*\3[a-z]+\3/i, indicator: 'SQL string tautology injection' },
  { re: /;\s*(drop|truncate|alter)\s+(table|database|schema)\b/i, indicator: 'SQL destructive DDL statement' },
  { re: /;\s*(delete\s+from|insert\s+into|update\s+\w+\s+set)\b/i, indicator: 'SQL stacked query injection' },
  { re: /\b(waitfor\s+delay|benchmark\s*\(|pg_sleep\s*\(|sleep\s*\(\s*\d+\s*\))/i, indicator: 'SQL time-based blind probe' },
  { re: /\b(xp_cmdshell|information_schema\.(tables|columns))\b/i, indicator: 'SQL schema/system execution probe' },
];

const XSS_RULES: Array<{ re: RegExp; indicator: string }> = [
  { re: /<\s*script\b[^>]*>/i, indicator: 'Script tag injection' },
  { re: /\bjavascript\s*:/i, indicator: 'JavaScript URI scheme' },
  { re: /\bon(error|load|mouseover|focus|click|input)\s*=/i, indicator: 'Inline DOM event handler XSS' },
  { re: /<\s*iframe\b[^>]*>/i, indicator: 'Injected iframe element' },
  { re: /\b(document\.cookie|window\.location\s*=|eval\s*\()/i, indicator: 'DOM script execution probe' },
];

const PATH_TRAVERSAL_RULES: Array<{ re: RegExp; indicator: string }> = [
  { re: /(\.\.[/\\]){2,}/, indicator: 'Directory traversal sequence' },
  { re: /\/etc\/(passwd|shadow|hosts)\b/i, indicator: 'System file read probe' },
  { re: /(^|\/)\.(env|git|htaccess|htpasswd|aws|ssh)(\/|$|\?)/i, indicator: 'Hidden config or secret file probe' },
  { re: /\/(wp-login\.php|wp-admin|xmlrpc\.php|phpmyadmin|adminer\.php)\b/i, indicator: 'Automated CMS/DB scanner path' },
];

const COMMAND_INJECTION_RULES: Array<{ re: RegExp; indicator: string }> = [
  { re: /(?:;|&&|\|\|)\s*(?:cat|ls|whoami|id|uname|curl|wget|bash|sh|nc|rm\s+-rf)\b/i, indicator: 'Shell command separator injection' },
  { re: /\$\(\s*(?:curl|wget|whoami|id|cat|bash|sh)\b/i, indicator: 'Subshell command substitution' },
  { re: /`(?:whoami|id|cat\s+\/|uname|curl|wget)[^`]*`/i, indicator: 'Backtick command execution probe' },
];

export function sanitizeThreatSnippet(raw: string, maxLen = 180): string {
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}

export function detectStringThreat(
  input: string,
  options?: { allowRichContent?: boolean }
): ThreatDetectionMatch | null {
  if (!input || input.length > 20_000) return null;

  for (const rule of SQLI_RULES) {
    if (rule.re.test(input)) {
      return {
        threatType: 'sql_injection',
        severity: 'critical',
        indicator: rule.indicator,
        snippet: sanitizeThreatSnippet(input),
      };
    }
  }

  for (const rule of COMMAND_INJECTION_RULES) {
    if (rule.re.test(input)) {
      return {
        threatType: 'command_injection',
        severity: 'critical',
        indicator: rule.indicator,
        snippet: sanitizeThreatSnippet(input),
      };
    }
  }

  for (const rule of PATH_TRAVERSAL_RULES) {
    if (rule.re.test(input)) {
      return {
        threatType: 'path_traversal',
        severity: 'high',
        indicator: rule.indicator,
        snippet: sanitizeThreatSnippet(input),
      };
    }
  }

  if (!options?.allowRichContent) {
    for (const rule of XSS_RULES) {
      if (rule.re.test(input)) {
        return {
          threatType: 'xss_attempt',
          severity: 'high',
          indicator: rule.indicator,
          snippet: sanitizeThreatSnippet(input),
        };
      }
    }
  } else {
    // Even inside rich prose, reject active script/event payloads
    for (const rule of XSS_RULES.slice(0, 3)) {
      if (rule.re.test(input)) {
        return {
          threatType: 'xss_attempt',
          severity: 'high',
          indicator: rule.indicator,
          snippet: sanitizeThreatSnippet(input),
        };
      }
    }
  }

  return null;
}

export function detectPayloadThreat(
  value: unknown,
  options?: { allowRichFields?: boolean; depth?: number; keyName?: string }
): ThreatDetectionMatch | null {
  const depth = options?.depth ?? 0;
  if (depth > 6 || value === null || value === undefined) return null;

  if (typeof value === 'string') {
    const isRichKey = Boolean(options?.allowRichFields && options?.keyName && RICH_PROSE_KEYS.has(options.keyName));
    return detectStringThreat(value, { allowRichContent: isRichKey });
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < Math.min(value.length, 40); i += 1) {
      const hit = detectPayloadThreat(value[i], { ...options, depth: depth + 1 });
      if (hit) return hit;
    }
    return null;
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(record)) {
      if (NOSQL_OPERATOR_KEYS.has(k) || k.startsWith('$')) {
        return {
          threatType: 'nosql_injection',
          severity: 'high',
          indicator: `NoSQL operator key "${sanitizeThreatSnippet(k, 40)}"`,
          snippet: sanitizeThreatSnippet(JSON.stringify({ [k]: v })),
        };
      }
      if (SKIP_BODY_KEYS.has(k)) continue;
      const hit = detectPayloadThreat(v, { ...options, depth: depth + 1, keyName: k });
      if (hit) return hit;
    }
  }

  return null;
}

export function parseDeviceInfo(userAgent = '', platformHint = ''): ParsedDeviceInfo {
  const ua = userAgent.trim();
  const uaLower = ua.toLowerCase();

  const automatedSignatures: Array<[RegExp, string]> = [
    [/sqlmap/i, 'sqlmap Scanner'],
    [/nikto/i, 'Nikto Scanner'],
    [/nmap/i, 'Nmap Scanner'],
    [/gobuster|ffuf|dirbuster/i, 'Directory Scanner'],
    [/curl\//i, 'curl CLI'],
    [/wget\//i, 'wget CLI'],
    [/python-requests|python-urllib|httpx|aiohttp/i, 'Python HTTP Client'],
    [/postmanruntime/i, 'Postman Client'],
    [/headlesschrome/i, 'Headless Chrome'],
  ];

  for (const [re, label] of automatedSignatures) {
    if (re.test(ua)) {
      return {
        deviceName: label,
        browser: label,
        os: 'Automated / CLI',
        isAutomated: true,
      };
    }
  }

  let os = 'Unknown OS';
  let deviceType = 'Desktop / Laptop';

  if (/iphone/i.test(ua)) {
    os = 'iOS';
    deviceType = 'Apple iPhone';
  } else if (/ipad/i.test(ua)) {
    os = 'iPadOS';
    deviceType = 'Apple iPad';
  } else if (/android/i.test(ua)) {
    os = 'Android';
    const modelMatch = ua.match(/Android[^;]*;\s*([^)]+?)\s*(?:Build|\))/i);
    const rawModel = modelMatch?.[1]?.trim();
    deviceType =
      rawModel && rawModel.length >= 2 && rawModel.length <= 42 && !/^k$/i.test(rawModel)
        ? `Android (${rawModel})`
        : /mobile/i.test(ua)
          ? 'Android Phone'
          : 'Android Tablet';
  } else if (/windows nt 10\.0|windows nt 11/i.test(ua)) {
    os = 'Windows 10/11';
    deviceType = 'Windows PC';
  } else if (/windows/i.test(ua)) {
    os = 'Windows';
    deviceType = 'Windows PC';
  } else if (/mac os x|macintosh/i.test(ua)) {
    os = 'macOS';
    deviceType = 'Apple Mac';
  } else if (/cros/i.test(ua)) {
    os = 'ChromeOS';
    deviceType = 'Chromebook';
  } else if (/linux/i.test(ua)) {
    os = 'Linux';
    deviceType = 'Linux Desktop';
  } else if (platformHint.trim()) {
    os = sanitizeThreatSnippet(platformHint, 32);
    deviceType = `${os} Device`;
  }

  let browser = 'Unknown Browser';
  if (/edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';
  else if (/chrome\/|crios\//i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) browser = 'Safari';
  else if (!ua) browser = 'No User-Agent';

  const isAutomated =
    !ua || /bot|spider|crawler|scrapy|httpclient|go-http-client|node-fetch|axios/i.test(uaLower);

  return {
    deviceName: isAutomated && deviceType === 'Desktop / Laptop' ? `Automated (${browser})` : `${deviceType} · ${browser}`,
    browser,
    os,
    isAutomated,
  };
}

export function maskIpAddress(rawIp = ''): string {
  const clean = rawIp.trim().replace(/^::ffff:/i, '');
  if (!clean || clean === '::1' || clean === '127.0.0.1' || clean === 'localhost') {
    return '127.0.0.1 (Local)';
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) {
    const parts = clean.split('.');
    return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
  }
  if (clean.includes(':')) {
    const segs = clean.split(':').filter(Boolean);
    return `${segs.slice(0, 3).join(':')}::xxxx`;
  }
  return 'Unknown Network';
}

export function sanitizeCsvCell(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}
