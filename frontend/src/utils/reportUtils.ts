import { CanonicalSeverity, SeverityMeta } from '../types/report';
import { resolveRepoWebUrl } from './urlUtils';
import { AUTH_TOKEN_KEY } from '../config';

export const SEVERITY_CONFIG: Record<CanonicalSeverity, SeverityMeta> = {
  fatal: {
    key: 'fatal',
    label: '致命',
    color: '#ef4444',
    bg: 'rgba(239, 68, 68, 0.1)',
    weight: 100,
  },
  critical: {
    key: 'critical',
    label: '严重',
    color: '#f97316',
    bg: 'rgba(249, 115, 22, 0.1)',
    weight: 80,
  },
  major: {
    key: 'major',
    label: '一般',
    color: '#eab308',
    bg: 'rgba(234, 179, 8, 0.1)',
    weight: 60,
  },
  minor: {
    key: 'minor',
    label: '提示',
    color: '#3b82f6',
    bg: 'rgba(59, 130, 246, 0.1)',
    weight: 40,
  },
  suggestion: {
    key: 'suggestion',
    label: '建议',
    color: '#6b7280',
    bg: 'rgba(107, 114, 128, 0.1)',
    weight: 20,
  },
  pass: {
    key: 'pass',
    label: '合格',
    color: '#10b981',
    bg: 'rgba(16, 185, 129, 0.1)',
    weight: 0,
  },
};

export const normalizeSeverity = (raw?: string): CanonicalSeverity => {
  if (!raw) return 'minor';
  const s = raw.trim().toLowerCase();
  switch (s) {
    case 'fatal':
    case '致命':
    case '阻塞':
    case 'blocking':
    case 'p0':
      return 'fatal';
    case 'critical':
    case '严重':
    case '高风险':
    case 'high':
    case 'high_risk':
    case 'p1':
      return 'critical';
    case 'major':
    case '一般':
    case '中风险':
    case 'medium':
    case '主要':
    case 'p2':
      return 'major';
    case 'minor':
    case '提示':
    case '低风险':
    case 'low':
    case '次要':
    case 'p3':
    case 'info':
      return 'minor';
    case 'suggestion':
    case '建议':
      return 'suggestion';
    case 'pass':
    case '合格':
    case '通过':
      return 'pass';
    default:
      if (s.includes('致命') || s.includes('阻塞')) return 'fatal';
      if (s.includes('严重') || s.includes('高')) return 'critical';
      if (s.includes('一般') || s.includes('中')) return 'major';
      if (s.includes('合格') || s.includes('通过')) return 'pass';
      return 'minor';
  }
};

export function isAIFixURLValid(fixURL?: string | null): boolean {
  if (!fixURL) {
    return false;
  }
  const firstIndex = fixURL.indexOf('{defect_id}');
  if (firstIndex < 0 || firstIndex !== fixURL.lastIndexOf('{defect_id}')) {
    return false;
  }
  try {
    const parsed = new URL(fixURL);
    return parsed.protocol === 'https:' && Boolean(parsed.host);
  } catch {
    return false;
  }
}

export function buildAIFixURL(fixURL: string, defectId: number): string {
  return fixURL.replace('{defect_id}', encodeURIComponent(String(defectId)));
}

let aiFixURLRequest: Promise<string | null> | null = null;

export function getAIFixURL(): Promise<string | null> {
  if (aiFixURLRequest) {
    return aiFixURLRequest;
  }

  const headers: Record<string, string> = {};
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  aiFixURLRequest = fetch('/api/config/frontend', { headers })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error('AI fix config request failed');
      }
      const data: { ai_fix?: { fix_url?: string } } = await response.json();
      return data.ai_fix?.fix_url || null;
    })
    .catch((error: unknown) => {
      aiFixURLRequest = null;
      throw error;
    });

  return aiFixURLRequest;
}

export function resetAIFixURLCache(): void {
  aiFixURLRequest = null;
}

export const getSeverityMeta = (raw?: string): SeverityMeta => {
  const key = normalizeSeverity(raw);
  return SEVERITY_CONFIG[key] || SEVERITY_CONFIG.minor;
};

export const formatDuration = (seconds?: number): string => {
  if (seconds == null || isNaN(seconds) || seconds <= 0) return '-';
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  const s = Math.round(seconds);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

export const extractFirstLineNumber = (lineNumber?: string | number): string => {
  if (lineNumber == null) return '';
  const s = lineNumber.toString().trim();
  if (!s) return '';
  const match = s.match(/\d+/);
  return match ? match[0] : '';
};

export const getLocationText = (filePath: string, lineNumber?: string | number): string => {
  if (!filePath) return '';
  const parts = filePath.split(/[/\\]/);
  const fileName = parts[parts.length - 1] || filePath;
  const firstLine = extractFirstLineNumber(lineNumber);
  return firstLine ? `${fileName}:${firstLine}` : fileName;
};

export const getRepoSourceUrl = (
  repoUrl?: string,
  branch?: string,
  filePath?: string,
  lineNumber?: string | number
): string => {
  if (!repoUrl || !filePath) return '';
  const webUrl = resolveRepoWebUrl(repoUrl);
  if (!webUrl) return '';
  const targetBranch = branch ? branch.trim() : 'master';
  const encodedFilePath = encodeURIComponent(filePath);
  const encodedBranch = encodeURIComponent(targetBranch);

  let fileUrl = `${webUrl}/files?ref=${encodedBranch}&filePath=${encodedFilePath}&isFile=true`;
  const firstLine = extractFirstLineNumber(lineNumber);
  if (firstLine) {
    fileUrl += `#L${firstLine}`;
  }
  return fileUrl;
};

export const copyToClipboardWithFallback = async (text: string): Promise<boolean> => {
  if (!text) return false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback
    }
  }

  // 兜底方案
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    return successful;
  } catch {
    return false;
  }
};
