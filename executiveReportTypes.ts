export type ExecSlideKey =
  | 'cover'
  | 'summary'
  | 'productivity'
  | 'quality'
  | 'scrap'
  | 'khsx-manpower';

export type ExecDivisionKey = 'PXLR' | 'RO' | 'BG' | 'RMA';
export type ExecQualityLineKey = 'PXLR' | 'RO' | 'BG';
export type ExecTimeMode = 'DAY' | 'WEEK' | 'MONTH';

export interface ExecDivisionNorm {
  nsldTarget: number;
  attendanceTarget: number;
  errorNorm4M: number;
  materialNorm: number;
}

export type ExecNormsMap = Record<ExecDivisionKey, ExecDivisionNorm>;

export interface ExecCoverMeta {
  department: string;
  presenter: string;
  reportDate: string;
  customTitle?: string;
}

export interface ExecKpiOverride {
  khsx?: number;
  actual?: number;
  nsld?: number;
  attendance?: number;
  errorRate?: number;
  scrapCost?: number;
  rmaNote?: string;
}

export interface ExecQualityEntry {
  opsError?: number;
  materialError?: number;
  materialNorm?: number;
  totalError?: number;
}

export interface ExecScrapItem {
  id: string;
  weekKey: string; // `${year}-W${weekNum}`
  line: 'BG' | 'RO';
  materialCode: string;
  materialName: string;
  qty: number;
  unitPrice: number;
  isKeyItem?: boolean;
  evaluation?: string;
}

export interface ExecDayPlanOverride {
  planDetail?: string;
  groupTag?: string;
  lineStaff?: string;
  rmaStaff?: string;
}

export interface ExecManpowerWeekOverride {
  lineSummary?: string;
  rmaSummary?: string;
  days?: Record<string, ExecDayPlanOverride>;
}

export interface ExecReportStore {
  cover: ExecCoverMeta;
  norms: ExecNormsMap;
  kpiOverrides: Record<string, Partial<Record<ExecDivisionKey, ExecKpiOverride>>>;
  productivityManual: {
    weekly: Record<string, Partial<Record<ExecQualityLineKey, number>>>;
    monthly: Record<string, Partial<Record<ExecQualityLineKey, number>>>;
  };
  qualityDaily: Record<string, Partial<Record<ExecQualityLineKey, ExecQualityEntry>>>;
  qualityPeriodOverrides: Record<string, Partial<Record<ExecQualityLineKey, ExecQualityEntry>>>;
  scrapItems: ExecScrapItem[];
  scrapManual: {
    weekly: Record<string, Partial<Record<'RO' | 'BG', number>>>;
    monthly: Record<string, Partial<Record<'RO' | 'BG', number>>>;
  };
  manpowerWeeks: Record<string, ExecManpowerWeekOverride>;
  customWeekIds: number[];
}

export const EXEC_REPORT_STORAGE_KEY = 'sunhouse_exec_report_store_v1';

export const DEFAULT_EXEC_NORMS: ExecNormsMap = {
  PXLR: {
    nsldTarget: 120,
    attendanceTarget: 95,
    errorNorm4M: 7.38,
    materialNorm: 3.7,
  },
  RO: {
    nsldTarget: 120,
    attendanceTarget: 95,
    errorNorm4M: 5.2,
    materialNorm: 2.4,
  },
  BG: {
    nsldTarget: 100,
    attendanceTarget: 95,
    errorNorm4M: 7.74,
    materialNorm: 4.0,
  },
  RMA: {
    nsldTarget: 100,
    attendanceTarget: 95,
    errorNorm4M: 5.0,
    materialNorm: 2.5,
  },
};

export function createDefaultExecReportStore(): ExecReportStore {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return {
    cover: {
      department: 'QLSX',
      presenter: 'DCLR',
      reportDate: `${dd}/${mm}/${yyyy}`,
    },
    norms: {
      PXLR: { ...DEFAULT_EXEC_NORMS.PXLR },
      RO: { ...DEFAULT_EXEC_NORMS.RO },
      BG: { ...DEFAULT_EXEC_NORMS.BG },
      RMA: { ...DEFAULT_EXEC_NORMS.RMA },
    },
    kpiOverrides: {},
    productivityManual: { weekly: {}, monthly: {} },
    qualityDaily: {},
    qualityPeriodOverrides: {},
    scrapItems: [],
    scrapManual: { weekly: {}, monthly: {} },
    manpowerWeeks: {},
    customWeekIds: [],
  };
}

export function loadExecReportStore(): ExecReportStore {
  const fallback = createDefaultExecReportStore();
  try {
    const raw = localStorage.getItem(EXEC_REPORT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ExecReportStore>;
    return {
      cover: { ...fallback.cover, ...(parsed.cover || {}) },
      norms: {
        PXLR: { ...DEFAULT_EXEC_NORMS.PXLR, ...(parsed.norms?.PXLR || {}) },
        RO: { ...DEFAULT_EXEC_NORMS.RO, ...(parsed.norms?.RO || {}) },
        BG: { ...DEFAULT_EXEC_NORMS.BG, ...(parsed.norms?.BG || {}) },
        RMA: { ...DEFAULT_EXEC_NORMS.RMA, ...(parsed.norms?.RMA || {}) },
      },
      kpiOverrides: parsed.kpiOverrides || {},
      productivityManual: {
        weekly: parsed.productivityManual?.weekly || {},
        monthly: parsed.productivityManual?.monthly || {},
      },
      qualityDaily: parsed.qualityDaily || {},
      qualityPeriodOverrides: parsed.qualityPeriodOverrides || {},
      scrapItems: Array.isArray(parsed.scrapItems) ? parsed.scrapItems : [],
      scrapManual: {
        weekly: parsed.scrapManual?.weekly || {},
        monthly: parsed.scrapManual?.monthly || {},
      },
      manpowerWeeks: parsed.manpowerWeeks || {},
      customWeekIds: Array.isArray(parsed.customWeekIds) ? parsed.customWeekIds : [],
    };
  } catch {
    return fallback;
  }
}

export function formatShortModelLabel(name: string, code: string): string {
  const cleanName = (name || '').trim();
  const cleanCode = (code || '').trim();
  const modelMatch =
    cleanCode.match(/(SHA\d+[A-Z0-9-]*|SHB\d+[A-Z0-9-]*|MMB+\d+[A-Z0-9-]*|RMA[-_ ]?[A-Z0-9-]+|\d{4,}[A-Z0-9-]*)/i) ||
    cleanName.match(/(SHA\d+[A-Z0-9-]*|SHB\d+[A-Z0-9-]*|MMB+\d+[A-Z0-9-]*|RMA[-_ ]?[A-Z0-9-]+|\d{4,}[A-Z0-9-]*)/i);
  if (cleanName.toLowerCase().includes('ultrax')) {
    return modelMatch ? `UltraX (${modelMatch[1]})` : 'UltraX';
  }
  if (cleanName.toLowerCase().includes('chíp') || cleanName.toLowerCase().includes('chip')) {
    return modelMatch ? `Chíp Lạnh (${modelMatch[1]})` : 'Chíp Lạnh';
  }
  if (modelMatch) return modelMatch[1];
  if (cleanCode) return cleanCode.slice(0, 18);
  return cleanName.slice(0, 22) || 'Model';
}

export function formatVndCompact(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '0 VNĐ';
  return `${Math.round(val).toLocaleString('vi-VN')} VNĐ`;
}

export function formatShortMoney(val: number): string {
  if (!Number.isFinite(val) || Math.abs(val) < 1) return '0';
  if (Math.abs(val) >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (Math.abs(val) >= 1_000) {
    return `${Math.round(val / 1_000)}K`;
  }
  return String(Math.round(val));
}
