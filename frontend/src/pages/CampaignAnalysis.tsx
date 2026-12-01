import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Pagination,
  usePagination,
  DepartmentTreeSelect,
  getShortDepartmentPath,
  type Department,
} from '@code/common';
import { apiUrl } from '../config';
import { useToast } from '../components/Toast';
import AuditingWorkspace from '../components/AuditingWorkspace';
import ReportViewer from '../components/report/ReportViewer';
import { resolveRepoWebUrl } from '../utils/urlUtils';

// Inline Icons as SVGs for portable premium look
const ReportIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5.5L19 7.5V19a2 2 0 0 1-2 2z" />
  </svg>
);

const ExternalLinkIcon = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
    <polyline points="15 3 21 3 21 9"></polyline>
    <line x1="10" y1="14" x2="21" y2="3"></line>
  </svg>
);
const PlayIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="5 3 19 12 5 21 5 3"></polygon>
  </svg>
);

const CheckCircleIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
    <polyline points="22 4 12 14.01 9 11.01"></polyline>
  </svg>
);

const ShieldAlertIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
    <line x1="12" y1="9" x2="12" y2="13"></line>
    <line x1="12" y1="17" x2="12.01" y2="17"></line>
  </svg>
);

const RefreshIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path>
  </svg>
);

const SearchIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8"></circle>
    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
  </svg>
);

const ChevronRightIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <polyline points="9 18 15 12 9 6"/>
  </svg>
);

const DownloadIcon = () => (
  <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
    <polyline points="7 10 12 15 17 10"></polyline>
    <line x1="12" y1="15" x2="12" y2="3"></line>
  </svg>
);

export interface CampaignRepoItem {
  repo_id: number;
  repo_name: string;
  id?: number;
  name?: string;
  repo_url?: string;
  department_id?: number | null;
  department?: string;
  dept_path?: string;
  owner_name?: string;
  total_issues: number;
  total_defects?: number;
  total_entities?: number;
  pass_count?: number;
  pass_rate?: number;
  blocking: number;
  critical: number;
  major?: number;
  hint?: number;
  suggestion?: number;
  open_issues?: number;
  resolved_issues?: number;
  fix_rate?: number;
  last_scan_time?: string;
  last_task_id?: number;
}

export interface CampaignDeptItem {
  department_id: number;
  parent_id?: number | null;
  level?: number;
  dept_path?: string;
  has_children?: boolean;
  department: string;
  total_repos: number;
  scanned_repos: number;
  total_issues: number;
  open_issues: number;
  resolved_issues: number;
  pass_count: number;
  blocking: number;
  critical: number;
  fix_rate?: number;
  pass_rate?: number;
}

export interface CampaignTrendItem {
  date: string;
  total_issues: number;
  open_issues: number;
  resolved_issues?: number;
  pass_count?: number;
  pass_rate?: number;
  fix_rate?: number;
}

interface CampaignAnalysisProps {
  campaign: string;
  title: string;
  description: string;
  taskTypeName: string;
  governanceMode?: 'full_ledger' | 'change_focus' | 'entity_assessment';
}

export default function CampaignAnalysis({ campaign, title, description, taskTypeName, governanceMode = 'full_ledger' }: CampaignAnalysisProps) {
  const { showToast } = useToast();
  const isEntityMode = governanceMode === 'entity_assessment';
  
  const [searchParams, setSearchParams] = useSearchParams();

  // Dashboard overall stats & states
  const [loading, setLoading] = useState(true);
  const [repos, setRepos] = useState<CampaignRepoItem[]>([]);
  const [depts, setDepts] = useState<CampaignDeptItem[]>([]);
  const [trends, setTrends] = useState<CampaignTrendItem[]>([]);
  
  const [activeTab, setActiveTab] = useState<'repos' | 'depts' | 'trends'>('repos');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDept, setSelectedDept] = useState<number | null>(null);
  const { page: repoPage, pageSize: repoPageSize, setPage: setRepoPage } = usePagination({
    defaultPageSize: 25,
    pageKey: 'repoPage',
    pageSizeKey: 'repoPageSize',
  });
  const [keyword, setKeyword] = useState('');
  
  // Sorting state
  const [sortField, setSortField] = useState(isEntityMode ? 'pass_rate' : 'total_issues');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  
  // Trend dimension
  const [trendScope, setTrendScope] = useState<'global' | 'repo' | 'dept'>('global');
  const [trendRepoId, setTrendRepoId] = useState('');
  const [trendDeptId, setTrendDeptId] = useState<number | null>(null);
  
  // Audit Workspace Panel
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [selectedRepoName, setSelectedRepoName] = useState('');

  // Floating Scan Report Drawer
  const [reportDrawerOpen, setReportDrawerOpen] = useState(false);
  const [reportTaskId, setReportTaskId] = useState<number | null>(null);

  useEffect(() => {
    const rTaskId = searchParams.get('reportTaskId');
    if (rTaskId) {
      const parsedId = parseInt(rTaskId, 10);
      if (!isNaN(parsedId) && parsedId > 0) {
        setReportTaskId(parsedId);
        setReportDrawerOpen(true);
      }
    } else {
      setReportDrawerOpen(false);
      setReportTaskId(null);
    }
  }, [searchParams]);

  const handleOpenReport = (taskId: number) => {
    setReportTaskId(taskId);
    setReportDrawerOpen(true);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('reportTaskId', taskId.toString());
      return next;
    }, { replace: true });
  };

  const handleCloseReport = () => {
    setReportDrawerOpen(false);
    setReportTaskId(null);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('reportTaskId');
      return next;
    }, { replace: true });
  };
  
  // Nested Department Repos
  const [expandedDepts, setExpandedDepts] = useState<Record<number, boolean>>({});
  const [deptRepos, setDeptRepos] = useState<Record<number, CampaignRepoItem[]>>({});
  const [deptReposLoading, setDeptReposLoading] = useState<Record<number, boolean>>({});
  const [exportingDepts, setExportingDepts] = useState(false);

  const exportDeptsExcel = async () => {
    if (exportingDepts) return;
    setExportingDepts(true);
    try {
      const url = apiUrl(`/api/analysis/${campaign}/departments/export`);
      const res = await fetch(url);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        showToast(`导出失败: ${errData.error || '服务器处理异常'}`, 'error');
        return;
      }

      const disposition = res.headers.get('Content-Disposition') || '';
      let filename = `专项治理_部门排行榜_${campaign}.xlsx`;
      const matchUtf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      if (matchUtf8 && matchUtf8[1]) {
        filename = decodeURIComponent(matchUtf8[1]);
      } else {
        const matchNorm = disposition.match(/filename="?([^";]+)"?/i);
        if (matchNorm && matchNorm[1]) {
          filename = matchNorm[1];
        }
      }

      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);

      showToast(`已成功导出 ${filename}`, 'success');
    } catch (err) {
      console.error('Export departments failed:', err);
      showToast('导出部门排行榜异常，请稍后重试', 'error');
    } finally {
      setExportingDepts(false);
    }
  };

  const toggleDeptExpand = (dept: CampaignDeptItem) => {
    const deptKey = dept.department_id;
    const isExpanding = !expandedDepts[deptKey];
    setExpandedDepts(prev => ({ ...prev, [deptKey]: isExpanding }));

    if (isExpanding && !deptRepos[deptKey]) {
      setDeptReposLoading(prev => ({ ...prev, [deptKey]: true }));
      fetch(apiUrl(`/api/analysis/${campaign}/repos?department_id=${deptKey}`))
        .then(res => res.json())
        .then(data => {
          const allItems: CampaignRepoItem[] = Array.isArray(data) ? data : [];
          // 存在子部门时只在本层下展示直属代码仓，子部门在树形行内独立展开
          const directItems = dept.has_children
            ? allItems.filter(r => (r.department_id ?? 0) === deptKey)
            : allItems;
          setDeptRepos(prev => ({ ...prev, [deptKey]: directItems }));
        })
        .catch(err => {
          console.error(err);
          showToast(`获取部门 ${dept.dept_path || dept.department} 的代码仓失败`, 'error');
        })
        .finally(() => {
          setDeptReposLoading(prev => ({ ...prev, [deptKey]: false }));
        });
    }
  };

  // Clear cache when campaign changes
  useEffect(() => {
    setExpandedDepts({});
    setDeptRepos({});
    setDeptReposLoading({});
    setSortField(isEntityMode ? 'pass_rate' : 'total_issues');
  }, [campaign, isEntityMode]);

  // Initialize and load core resources
  useEffect(() => {
    fetchDepartments();
  }, [campaign, taskTypeName]);

  // Sync content based on tab and filters
  useEffect(() => {
    if (activeTab === 'repos') {
      fetchReposData();
    } else if (activeTab === 'depts') {
      fetchDeptsData();
    } else if (activeTab === 'trends') {
      fetchTrendsData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch 函数为组件内普通函数，加入依赖会导致每次渲染重复拉取
  }, [activeTab, selectedDept, sortField, sortOrder, trendScope, trendRepoId, trendDeptId, campaign]);

  const fetchDepartments = () => {
    fetch(apiUrl('/api/departments'))
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : []);
        setDepartments(list);
      })
      .catch(console.error);
  };

  const fetchReposData = () => {
    setLoading(true);
    const params = new URLSearchParams({
      sort_by: sortField,
      sort_order: sortOrder,
    });
    if (keyword) params.append('keyword', keyword);
    if (selectedDept !== null) params.append('department_id', String(selectedDept));

    fetch(apiUrl(`/api/analysis/${campaign}/repos?${params.toString()}`))
      .then(res => res.json())
      .then(data => {
        const repoList = Array.isArray(data) ? data : [];
        setRepos(repoList);
        const currentRepoId = searchParams.get('repoId');
        if (currentRepoId) {
          const rId = parseInt(currentRepoId, 10);
          const matched = repoList.find((r: CampaignRepoItem) => r.repo_id === rId || r.id === rId);
          if (matched) {
            setSelectedRepoName(matched.repo_name || matched.name || '');
          }
        }
      })
      .catch(err => {
        console.error(err);
        showToast('获取代码仓统计数据失败', 'error');
      })
      .finally(() => setLoading(false));
  };

  const fetchDeptsData = () => {
    setLoading(true);
    const params = new URLSearchParams({
      sort_by: sortField === 'name' ? 'department' : sortField,
      sort_order: sortOrder,
    });
    fetch(apiUrl(`/api/analysis/${campaign}/departments?${params.toString()}`))
      .then(res => res.json())
      .then(data => {
        setDepts(Array.isArray(data) ? data : []);
      })
      .catch(err => {
        console.error(err);
        showToast('获取部门分析数据失败', 'error');
      })
      .finally(() => setLoading(false));
  };

  const fetchTrendsData = () => {
    setLoading(true);
    const params = new URLSearchParams({ days: '30' });
    if (trendScope === 'repo') {
      if (!trendRepoId) {
        setTrends([]);
        setLoading(false);
        return;
      }
      params.append('repo_id', trendRepoId);
    } else if (trendScope === 'dept') {
      if (trendDeptId === null) {
        setTrends([]);
        setLoading(false);
        return;
      }
      params.append('department_id', String(trendDeptId));
    }

    fetch(apiUrl(`/api/analysis/${campaign}/trends?${params.toString()}`))
      .then(res => res.json())
      .then(data => {
        setTrends(Array.isArray(data) ? data : []);
      })
      .catch(err => {
        console.error(err);
        showToast('获取趋势数据失败', 'error');
      })
      .finally(() => setLoading(false));
  };

  // Sync workspace state from URL search params on mount or param changes
  const urlRepoId = searchParams.get('repoId');
  useEffect(() => {
    const rIdStr = urlRepoId;
    if (rIdStr) {
      const rId = parseInt(rIdStr, 10);
      if (!isNaN(rId) && rId > 0) {
        setSelectedRepoId(rId);
        setWorkspaceOpen(true);
        const matched = repos.find(r => r.repo_id === rId || r.id === rId);
        if (matched) {
          setSelectedRepoName(matched.repo_name || matched.name || '');
        }
      }
    } else if (workspaceOpen) {
      setWorkspaceOpen(false);
      setSelectedRepoId(null);
      setSelectedRepoName('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 用户手动关闭工作区不应被 URL 参数重新打开，故不将 workspaceOpen 加入依赖
  }, [urlRepoId, repos]);

  // Open Workspace for a specific Repository
  const openWorkspace = (repoId: number, repoName: string) => {
    setSelectedRepoId(repoId);
    setSelectedRepoName(repoName);
    setWorkspaceOpen(true);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('repoId', repoId.toString());
      return next;
    }, { replace: true });
  };

  // Close Workspace and clean URL
  const handleCloseWorkspace = () => {
    setWorkspaceOpen(false);
    setSelectedRepoId(null);
    setSelectedRepoName('');
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('repoId');
      next.delete('findingId');
      return next;
    }, { replace: true });

    // Re-fetch data on close to update the KPI metrics
    if (activeTab === 'repos') fetchReposData();
    else if (activeTab === 'depts') fetchDeptsData();
    else if (activeTab === 'trends') fetchTrendsData();
  };

  // Sorting columns
  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  // Inline dynamic styles
  const styles = {
    badge: (severity: string) => {
      let bg = 'rgba(100, 116, 139, 0.1)';
      let color = '#64748b';
      switch (severity) {
        case '合格':
          bg = 'rgba(16, 185, 129, 0.12)';
          color = '#10b981';
          break;
        case '致命':
        case '阻塞':
          bg = 'rgba(239, 68, 68, 0.12)';
          color = '#ef4444';
          break;
        case '严重':
          bg = 'rgba(249, 115, 22, 0.12)';
          color = '#f97316';
          break;
        case '一般':
        case '主要':
          bg = 'rgba(234, 179, 8, 0.12)';
          color = '#eab308';
          break;
        case '提示':
        case '建议':
          bg = 'rgba(100, 116, 139, 0.12)';
          color = '#64748b';
          break;
      }
      return {
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0.25rem 0.5rem',
        borderRadius: '4px',
        fontSize: '0.75rem',
        fontWeight: 600,
        backgroundColor: bg,
        color: color,
      };
    },
    statusBadge: (status: string) => {
      let bg = 'var(--border-color)';
      let color = 'var(--text-color)';
      if (status === 'open') { bg = '#fee2e2'; color = '#991b1b'; }
      else if (status === 'analyzing') { bg = '#fef3c7'; color = '#92400e'; }
      else if (status === 'resolved') { bg = '#d1fae5'; color = '#065f46'; }
      else if (status === 'closed') { bg = '#f3f4f6'; color = '#374151'; }
      else if (status === 'invalid') { bg = '#e0f2fe'; color = '#075985'; }
      
      return {
        padding: '0.2rem 0.5rem',
        borderRadius: '4px',
        fontSize: '0.75rem',
        fontWeight: 500,
        background: bg,
        color: color,
        display: 'inline-block',
      };
    },
    tableHeader: {
      padding: '0.75rem 1rem',
      fontWeight: 600,
      textAlign: 'left' as const,
      borderBottom: '1px solid var(--border-color)',
      color: '#64748b',
      fontSize: '0.85rem',
      cursor: 'pointer',
    },
    tableCell: {
      padding: '0.875rem 1rem',
      borderBottom: '1px solid var(--border-color)',
      fontSize: '0.875rem',
    },
  };

  // Render SVG charts dynamically based on trends data
  const renderTrendChart = () => {
    if (trendScope === 'repo' && !trendRepoId) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
          请在上方下拉菜单中选择要查看的具体代码仓
        </div>
      );
    }

    if (trendScope === 'dept' && trendDeptId === null) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
          请在上方下拉菜单中选择要查看的具体部门
        </div>
      );
    }

    if (!trends || trends.length === 0) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
          暂无历史治理趋势数据，请在扫描任务完成后查看。
        </div>
      );
    }

    const width = 800;
    const height = 260;
    const paddingLeft = 50;
    const paddingRight = 30;
    const paddingTop = 20;
    const paddingBottom = 40;
    const chartWidth = width - paddingLeft - paddingRight;
    const chartHeight = height - paddingTop - paddingBottom;

    const maxIssues = Math.max(...trends.map(t => isEntityMode ? (t.pass_rate || 0) : t.open_issues), 10);
    const themeColor = '#3b82f6';

    const points = trends.map((t, i) => {
      const val = isEntityMode ? (t.pass_rate || 0) : t.open_issues;
      const x = paddingLeft + (i * chartWidth) / (trends.length - 1 || 1);
      const y = paddingTop + chartHeight - (val * chartHeight) / maxIssues;
      return `${x},${y}`;
    }).join(' ');

    return (
      <div style={{ padding: '1.5rem', background: 'var(--card-bg)', borderRadius: '8px', border: '1px solid var(--border-color)', boxShadow: 'var(--shadow-sm)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem', alignItems: 'center' }}>
          <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>
            {title} {isEntityMode ? '实体评估合格率趋势 (过去30天)' : '存量缺陷收敛趋势 (过去30天)'}
          </h4>
          <div style={{ display: 'flex', gap: '1rem', fontSize: '0.8rem' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
              <span style={{ width: '12px', height: '12px', borderRadius: '2px', background: 'rgba(59, 130, 246, 0.2)', border: '2px solid #3b82f6', display: 'inline-block' }} />
              {isEntityMode ? '用例/实体合格率 (%)' : '未整改缺陷数'}
            </span>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: '600px', height: 'auto', display: 'block' }}>
            {/* Grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((p, idx) => {
              const y = paddingTop + chartHeight * p;
              const val = Math.round(maxIssues * (1 - p));
              return (
                <g key={idx}>
                  <line x1={paddingLeft} y1={y} x2={width - paddingRight} y2={y} stroke="var(--border-color)" strokeDasharray="4 4" />
                  <text x={paddingLeft - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--color-text-muted)">
                    {isEntityMode ? `${val}%` : val}
                  </text>
                </g>
              );
            })}

            {/* Path */}
            <polyline fill="none" stroke={themeColor} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" points={points} />

            {/* Gradient Fill under line */}
            {trends.length > 1 && (
              <polygon
                fill={`url(#gradient-${campaign})`}
                opacity="0.15"
                points={`${paddingLeft},${paddingTop + chartHeight} ${points} ${width - paddingRight},${paddingTop + chartHeight}`}
              />
            )}

            <defs>
              <linearGradient id={`gradient-${campaign}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={themeColor} />
                <stop offset="100%" stopColor="transparent" />
              </linearGradient>
            </defs>

            {/* Data points */}
            {trends.map((t, i) => {
              const val = isEntityMode ? (t.pass_rate || 0) : t.open_issues;
              const x = paddingLeft + (i * chartWidth) / (trends.length - 1 || 1);
              const y = paddingTop + chartHeight - (val * chartHeight) / maxIssues;

              return (
                <g key={i}>
                  <circle cx={x} cy={y} r="4" fill="white" stroke={themeColor} strokeWidth="2">
                    <title>{`${t.date}: ${isEntityMode ? `合格率 ${t.pass_rate || 0}%` : `未整改缺陷 ${t.open_issues} (总存量 ${t.total_issues}, 已修复 ${t.total_issues - t.open_issues})`}`}</title>
                  </circle>
                  <text x={x} y={height - 10} textAnchor="middle" fontSize="10" fill="var(--color-text-secondary)" transform={`rotate(-15, ${x}, ${height - 10})`}>
                    {t.date.substring(5)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    );
  };

  // KPIs Calculations
  const totalIssuesCount = repos.reduce((acc, r) => acc + (isEntityMode ? (r.total_entities || r.total_issues) : (r.total_defects || ((r.open_issues || 0) + (r.resolved_issues || 0)) || r.total_issues)), 0);
  const totalOpenCount = repos.reduce((acc, r) => acc + (r.open_issues || 0), 0);
  const totalResolvedCount = repos.reduce((acc, r) => acc + (r.resolved_issues || 0), 0);
  const totalPassCount = repos.reduce((acc, r) => acc + (r.pass_count || 0), 0);
  const totalScannedRepos = repos.filter(r => r.last_scan_time && r.last_scan_time !== '0001-01-01T00:00:00Z').length;
  
  const overallFixRate = (totalIssuesCount > 0)
    ? (totalResolvedCount / totalIssuesCount) * 100
    : 0;

  const overallPassRate = (totalIssuesCount > 0)
    ? (totalPassCount / totalIssuesCount) * 100
    : (totalScannedRepos > 0 ? 100 : 0);

  const totalBlocking = repos.reduce((acc, r) => acc + r.blocking, 0);
  const totalCritical = repos.reduce((acc, r) => acc + r.critical, 0);

  // Repository list pagination calculations
  const startIndex = (repoPage - 1) * repoPageSize;
  const paginatedRepos = repos.slice(startIndex, startIndex + repoPageSize);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', color: 'var(--text-color)', fontFamily: 'Inter, system-ui, sans-serif' }}>
      
      {/* 1. TOP HEADER & KPI CARDS */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700 }}>{title} 专项治理</h2>
          <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.875rem', color: '#64748b', textAlign: 'left' }}>
            {description}
          </p>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: 'rgba(59, 130, 246, 0.1)', color: '#3b82f6', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <PlayIcon />
          </div>
          <div>
            <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 500 }}>{isEntityMode ? '评估实体/用例总数' : '总追踪缺陷数'}</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{totalIssuesCount}</div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>已覆盖 {totalScannedRepos} 个代码仓</div>
          </div>
        </div>

        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.1)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <CheckCircleIcon />
          </div>
          <div>
            <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 500 }}>{isEntityMode ? '用例综合合格率' : '缺陷整改率'}</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#10b981' }}>{(isEntityMode ? overallPassRate : overallFixRate).toFixed(1)}%</div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{isEntityMode ? `合格数: ${totalPassCount} 个` : '已解决与已验证占比'}</div>
          </div>
        </div>

        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <ShieldAlertIcon />
          </div>
          <div>
            <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 500 }}>{isEntityMode ? '高危/待改进用例' : '致命 / 严重缺陷'}</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#ef4444' }}>
              {totalBlocking} <span style={{ fontSize: '0.8rem', fontWeight: 500, color: '#94a3b8' }}>/</span> {totalCritical}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{isEntityMode ? '提前返回/空断言等' : '高危隐患分布'}</div>
          </div>
        </div>

        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '8px', background: 'rgba(249, 115, 22, 0.1)', color: '#f97316', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <RefreshIcon />
          </div>
          <div>
            <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 500 }}>{isEntityMode ? '达标/已闭环用例' : '待流转缺陷'}</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, color: isEntityMode ? '#10b981' : '#f97316' }}>{isEntityMode ? totalPassCount : totalOpenCount}</div>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{isEntityMode ? '状态已正常关闭' : '待研发确认与修复'}</div>
          </div>
        </div>
      </div>

      {/* 2. SUB TAB NAVIGATION & FILTERS */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem' }}>
        <div style={{ display: 'flex', gap: '1.5rem' }}>
          <button 
            onClick={() => { setActiveTab('repos'); setSortField(isEntityMode ? 'pass_rate' : 'total_issues'); setSortOrder('desc'); }}
            style={{ padding: '0.75rem 0.25rem', border: 'none', background: 'transparent', borderBottom: activeTab === 'repos' ? '2px solid var(--primary-color)' : '2px solid transparent', color: activeTab === 'repos' ? 'var(--primary-color)' : '#64748b', fontWeight: activeTab === 'repos' ? 600 : 500, cursor: 'pointer', fontSize: '0.9rem' }}
          >
            代码仓看板
          </button>
          <button 
            onClick={() => { setActiveTab('depts'); setSortField(isEntityMode ? 'pass_rate' : 'open_issues'); setSortOrder('desc'); }}
            style={{ padding: '0.75rem 0.25rem', border: 'none', background: 'transparent', borderBottom: activeTab === 'depts' ? '2px solid var(--primary-color)' : '2px solid transparent', color: activeTab === 'depts' ? 'var(--primary-color)' : '#64748b', fontWeight: activeTab === 'depts' ? 600 : 500, cursor: 'pointer', fontSize: '0.9rem' }}
          >
            部门排行榜
          </button>
          <button 
            onClick={() => { setActiveTab('trends'); }}
            style={{ padding: '0.75rem 0.25rem', border: 'none', background: 'transparent', borderBottom: activeTab === 'trends' ? '2px solid var(--primary-color)' : '2px solid transparent', color: activeTab === 'trends' ? 'var(--primary-color)' : '#64748b', fontWeight: activeTab === 'trends' ? 600 : 500, cursor: 'pointer', fontSize: '0.9rem' }}
          >
            收敛趋势分析
          </button>
        </div>

        {activeTab === 'repos' && (
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input 
                type="text" 
                placeholder="搜索代码仓名称..."
                value={keyword}
                onChange={e => setKeyword(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    setRepoPage(1);
                    fetchReposData();
                  }
                }}
                style={{ padding: '0.4rem 0.75rem 0.4rem 2rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', fontSize: '0.85rem', outline: 'none', width: '180px' }}
              />
              <span style={{ position: 'absolute', left: '8px', color: '#94a3b8', display: 'flex', alignItems: 'center' }}>
                <SearchIcon />
              </span>
            </div>
            <DepartmentTreeSelect
              departments={departments}
              value={selectedDept}
              onChange={val => {
                setSelectedDept(val);
                setRepoPage(1);
              }}
              includeUnassigned
              unassignedLabel="未分配部门"
              placeholder="全部部门"
              style={{ minWidth: 200 }}
            />
            <button
              className="btn btn-primary"
              onClick={() => {
                setRepoPage(1);
                fetchReposData();
              }}
              style={{ padding: '0.4rem 0.8rem', fontSize: '0.85rem' }}
            >
              查询
            </button>
          </div>
        )}

        {activeTab === 'depts' && (
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <button
              className="btn btn-secondary"
              onClick={exportDeptsExcel}
              disabled={exportingDepts}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.4rem 0.85rem',
                fontSize: '0.85rem',
                cursor: exportingDepts ? 'not-allowed' : 'pointer'
              }}
            >
              <DownloadIcon />
              {exportingDepts ? '正在导出...' : '导出 Excel'}
            </button>
          </div>
        )}
      </div>

      {/* 3. TAB CONTENT */}
      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '6rem' }}>
          <div style={{ textAlign: 'center', color: '#64748b' }}>
            <div style={{ animation: 'shield-spin 1s linear infinite', border: '3px solid rgba(59, 130, 246, 0.1)', borderTop: '3px solid #3b82f6', borderRadius: '50%', width: '32px', height: '32px', margin: '0 auto 1rem' }} />
            数据加载中，请稍候...
          </div>
        </div>
      ) : (
        <>
          {/* TAB 1: REPOSITORIES OVERVIEW */}
          {activeTab === 'repos' && (
            <div className="card" style={{ padding: 0, overflowX: 'auto', border: '1px solid var(--border-color)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-color)', borderBottom: '1px solid var(--border-color)' }}>
                    <th style={{ ...styles.tableHeader, cursor: 'default', width: '60px' }}>序号</th>
                    <th onClick={() => handleSort('name')} style={styles.tableHeader}>
                      代码仓 {sortField === 'name' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    <th style={styles.tableHeader}>归属部门</th>
                    <th style={styles.tableHeader}>负责人</th>
                    <th onClick={() => handleSort(isEntityMode ? 'total_entities' : 'total_issues')} style={styles.tableHeader}>
                      {isEntityMode ? '用例总数' : '未关闭缺陷数'} {(sortField === 'total_entities' || sortField === 'total_issues') && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    {isEntityMode && (
                      <th onClick={() => handleSort('pass_count')} style={styles.tableHeader}>
                        合格数 {sortField === 'pass_count' && (sortOrder === 'asc' ? '↑' : '↓')}
                      </th>
                    )}
                    <th onClick={() => handleSort('blocking')} style={styles.tableHeader}>
                      致命 {sortField === 'blocking' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    <th onClick={() => handleSort('critical')} style={styles.tableHeader}>
                      严重 {sortField === 'critical' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    <th onClick={() => handleSort(isEntityMode ? 'pass_rate' : 'fix_rate')} style={styles.tableHeader}>
                      {isEntityMode ? '合格率' : '修复进度'} {(sortField === 'pass_rate' || sortField === 'fix_rate') && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    <th onClick={() => handleSort('last_scan_time')} style={styles.tableHeader}>
                      最近扫描 {sortField === 'last_scan_time' && (sortOrder === 'asc' ? '↑' : '↓')}
                    </th>
                    <th style={{ ...styles.tableHeader, cursor: 'default' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {repos.length === 0 ? (
                    <tr>
                      <td colSpan={isEntityMode ? 11 : 10} style={{ textAlign: 'center', padding: '4rem 1rem', color: '#94a3b8' }}>
                        未找到包含扫描数据的代码仓。请先在“扫描任务”启动相关任务。
                      </td>
                    </tr>
                  ) : (
                    paginatedRepos.map((r, idx) => {
                      const rateVal = isEntityMode ? (r.pass_rate || 0) : (r.fix_rate || 0);
                      return (
                      <tr key={r.repo_id} className="code-interactive-row" style={{ borderBottom: '1px solid var(--border-color)' }}>
                        <td style={{ ...styles.tableCell, color: 'var(--color-text-muted)', fontSize: '0.8rem', fontWeight: 500, width: '60px' }}>{startIndex + idx + 1}</td>
                        <td style={{ ...styles.tableCell, fontWeight: 600 }}>
                          {(() => {
                            const repoWebUrl = resolveRepoWebUrl(r.repo_url);
                            return repoWebUrl ? (
                              <a
                                href={repoWebUrl}
                                target="_blank"
                                rel="noreferrer"
                                style={{ color: 'var(--primary-color)' }}
                              >
                                {r.repo_name}
                              </a>
                            ) : (
                              r.repo_name
                            );
                          })()}
                        </td>
                        <td style={styles.tableCell}>
                          {(() => {
                            const fullPath = r.dept_path || r.department;
                            if (!fullPath) return <span style={{ color: 'var(--color-text-muted)' }}>未分配部门</span>;
                            return <span title={fullPath}>{getShortDepartmentPath(fullPath, 2)}</span>;
                          })()}
                        </td>
                        <td style={styles.tableCell}>{r.owner_name}</td>
                        <td style={{ ...styles.tableCell, fontWeight: 500 }}>{isEntityMode ? (r.total_entities || r.total_issues) : r.total_issues}</td>
                        {isEntityMode && (
                          <td style={{ ...styles.tableCell, color: 'var(--color-success)', fontWeight: 600 }}>{r.pass_count || 0}</td>
                        )}
                        <td style={{ ...styles.tableCell, color: r.blocking > 0 ? 'var(--color-danger)' : 'inherit', fontWeight: r.blocking > 0 ? 600 : 'normal' }}>{r.blocking}</td>
                        <td style={{ ...styles.tableCell, color: r.critical > 0 ? 'var(--color-warning)' : 'inherit', fontWeight: r.critical > 0 ? 600 : 'normal' }}>{r.critical}</td>
                        <td style={styles.tableCell}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: '110px' }}>
                            <span style={{ fontSize: '0.85rem', fontWeight: 600, width: '40px' }}>{rateVal.toFixed(0)}%</span>
                            <div style={{ flex: 1, height: '6px', borderRadius: '3px', background: 'var(--color-border-subtle)', overflow: 'hidden' }}>
                              <div style={{ height: '100%', borderRadius: '3px', width: `${rateVal}%`, background: rateVal >= 85 ? 'var(--color-success)' : rateVal >= 50 ? 'var(--color-warning)' : 'var(--color-danger)' }} />
                            </div>
                          </div>
                        </td>
                        <td style={styles.tableCell}>
                          {r.last_scan_time && r.last_scan_time !== '0001-01-01T00:00:00Z' ? (
                            r.last_task_id ? (
                              <button
                                type="button"
                                onClick={() => handleOpenReport(r.last_task_id!)}
                                title={`点击查看最新扫描报告 (#${r.last_task_id})`}
                                className="code-link-btn"
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: 0,
                                  color: 'var(--primary-color)',
                                  cursor: 'pointer',
                                  fontSize: 'inherit',
                                  fontWeight: 500,
                                  textDecoration: 'underline',
                                  textUnderlineOffset: '3px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '3px',
                                }}
                              >
                                <span>{r.last_scan_time.substring(0, 10)}</span>
                                <ExternalLinkIcon size={12} />
                              </button>
                            ) : (
                              <span title={new Date(r.last_scan_time).toLocaleString()}>
                                {r.last_scan_time.substring(0, 10)}
                              </span>
                            )
                          ) : (
                            <span style={{ color: 'var(--color-text-muted)' }}>未扫描</span>
                          )}
                        </td>
                        <td style={{ ...styles.tableCell }}>
                          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                            {(() => {
                              const hasReport = !!r.last_task_id;
                              const hasNotScanned = !r.last_scan_time || r.last_scan_time === '0001-01-01T00:00:00Z';
                              return (
                                <>
                                  <button
                                    type="button"
                                    disabled={!hasReport}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (r.last_task_id) handleOpenReport(r.last_task_id);
                                    }}
                                    title={hasReport ? `查看最新扫描报告 (#${r.last_task_id})` : "暂无已完成的扫描报告"}
                                    className="code-icon-btn"
                                    style={{
                                      border: 'none',
                                      color: !hasReport ? 'var(--color-border-primary)' : 'var(--primary-color)',
                                      cursor: !hasReport ? 'not-allowed' : 'pointer',
                                      borderRadius: '50%',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      padding: '4px'
                                    }}
                                  >
                                    <ReportIcon size={18} />
                                  </button>
                                  <button 
                                    type="button"
                                    disabled={hasNotScanned}
                                    onClick={() => openWorkspace(r.repo_id, r.repo_name)}
                                    title={hasNotScanned ? "代码仓未进行首次分析，无法审计" : "问题审计"}
                                    className="code-icon-btn"
                                    style={{
                                      border: 'none',
                                      color: hasNotScanned ? 'var(--color-border-primary)' : 'var(--primary-color)',
                                      cursor: hasNotScanned ? 'not-allowed' : 'pointer',
                                      borderRadius: '50%',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      padding: '4px'
                                    }}
                                  >
                                    <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                      <polyline points="14 2 14 8 20 8"></polyline>
                                      <circle cx="10" cy="13" r="2"></circle>
                                      <line x1="21" y1="21" x2="11.5" y2="14.8"></line>
                                    </svg>
                                  </button>
                                </>
                              );
                            })()}
                          </div>
                        </td>
                      </tr>
                    );})
                  )}
                </tbody>
              </table>

              {repos.length > 0 && (
                <div style={{ padding: '0 1rem 1rem 1rem' }}>
                  <Pagination totalItems={repos.length} pageKey="repoPage" pageSizeKey="repoPageSize" defaultPageSize={25} />
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DEPARTMENTS RANKING */}
          {activeTab === 'depts' && (() => {
            const deptIdSet = new Set(depts.map(item => item.department_id));
            const childrenByParent = new Map<number, CampaignDeptItem[]>();
            const rootDepts: CampaignDeptItem[] = [];
            depts.forEach(item => {
              if (item.department_id !== 0 && item.parent_id && deptIdSet.has(item.parent_id)) {
                const arr = childrenByParent.get(item.parent_id) || [];
                arr.push(item);
                childrenByParent.set(item.parent_id, arr);
              } else {
                rootDepts.push(item);
              }
            });

            const renderDeptRow = (d: CampaignDeptItem, rankLabel: string, depth: number): React.ReactNode => {
              const rateVal = isEntityMode ? (d.pass_rate || 0) : (d.fix_rate || 0);
              const deptKey = d.department_id;
              const isExpanded = Boolean(expandedDepts[deptKey]);
              const childDepts = childrenByParent.get(deptKey) || [];
              const directRepos = deptRepos[deptKey] || [];
              const isLoadingRepos = Boolean(deptReposLoading[deptKey]);
              const shouldShowRepoPanel = isExpanded && (isLoadingRepos || directRepos.length > 0 || childDepts.length === 0);

              return (
                <React.Fragment key={deptKey}>
                  <tr
                    onClick={() => toggleDeptExpand(d)}
                    className="code-interactive-row"
                    style={{ borderBottom: '1px solid var(--border-color)', cursor: 'pointer' }}
                  >
                    <td style={{ ...styles.tableCell, fontWeight: depth === 0 ? 600 : 500, paddingLeft: `${16 + depth * 22}px` }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }} title={d.dept_path || d.department}>
                        <span style={{ display: 'inline-block', minWidth: '22px', color: 'var(--color-text-muted)', fontSize: '0.8rem', fontWeight: 700 }}>{rankLabel}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)', color: 'var(--color-text-secondary)' }}>
                          <ChevronRightIcon />
                        </span>
                        {depth > 0 && <span style={{ color: 'var(--color-text-muted)' }}>└</span>}
                        <span>{d.department}</span>
                        {d.has_children && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', fontWeight: 400 }}>
                            (含子部门)
                          </span>
                        )}
                      </span>
                    </td>
                    <td style={styles.tableCell}>{d.scanned_repos}/{d.total_repos || 0}</td>
                    <td style={styles.tableCell}>{d.total_issues}</td>
                    <td style={{ ...styles.tableCell, color: isEntityMode ? 'var(--color-success)' : (d.open_issues > 0 ? 'var(--color-danger)' : 'inherit'), fontWeight: 600 }}>
                      {isEntityMode ? (d.pass_count || 0) : d.open_issues}
                    </td>
                    <td style={{ ...styles.tableCell, color: (d.blocking || 0) > 0 ? 'var(--color-danger)' : 'inherit', fontWeight: (d.blocking || 0) > 0 ? 600 : 'normal' }}>
                      {d.blocking || 0}
                    </td>
                    <td style={{ ...styles.tableCell, color: (d.critical || 0) > 0 ? 'var(--color-warning)' : 'inherit', fontWeight: (d.critical || 0) > 0 ? 600 : 'normal' }}>
                      {d.critical || 0}
                    </td>
                    <td style={styles.tableCell}>
                      <span style={{ fontWeight: 700, color: rateVal >= 85 ? 'var(--color-success)' : rateVal >= 50 ? 'var(--color-warning)' : 'var(--color-danger)' }}>
                        {rateVal.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                  {isExpanded && childDepts.map((child, childIdx) => renderDeptRow(child, `${rankLabel}.${childIdx + 1}`, depth + 1))}
                  {shouldShowRepoPanel && (
                    <tr>
                      <td colSpan={7} style={{ padding: `0.75rem 1.5rem 0.75rem ${24 + depth * 22}px`, background: 'var(--bg-color)', borderBottom: '1px solid var(--border-color)' }}>
                        {isLoadingRepos ? (
                          <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem' }}>
                            <div style={{ animation: 'spin 1s linear infinite', border: '2px solid rgba(59, 130, 246, 0.1)', borderTop: '2px solid var(--primary-color)', borderRadius: '50%', width: '20px', height: '20px', marginRight: '0.5rem' }} />
                            <span style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)' }}>正在加载该部门的直属代码仓...</span>
                          </div>
                        ) : directRepos.length === 0 ? (
                          <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                            暂无代码仓数据
                          </div>
                        ) : (
                          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden', background: 'var(--card-bg)', boxShadow: 'var(--shadow-sm)' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                              <thead>
                                <tr style={{ background: 'var(--bg-color)', borderBottom: '1px solid var(--border-color)' }}>
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)', width: '60px' }}>序号</th>
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>代码仓</th>
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>负责人</th>
                                  {isEntityMode ? (
                                    <>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>用例总数</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>合格用例</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>致命</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>严重</th>
                                    </>
                                  ) : (
                                    <>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>审计缺陷数</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>未关闭缺陷数</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>致命</th>
                                      <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>严重</th>
                                    </>
                                  )}
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>{isEntityMode ? '合格率' : '修复进度'}</th>
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>最近扫描</th>
                                  <th style={{ ...styles.tableHeader, padding: '0.6rem 0.8rem', cursor: 'default', borderBottom: '1px solid var(--border-color)' }}>操作</th>
                                </tr>
                              </thead>
                              <tbody>
                                {directRepos.map((r: CampaignRepoItem, idx: number) => {
                                  const repoRateVal = isEntityMode ? (r.pass_rate || 0) : (r.fix_rate || 0);
                                  const auditDefects = r.total_defects || ((r.open_issues || 0) + (r.resolved_issues || 0)) || r.total_issues;
                                  return (
                                  <tr key={r.repo_id} className="code-interactive-row" style={{ borderBottom: '1px solid var(--border-color)' }}>
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: 'var(--color-text-muted)', fontSize: '0.8rem', fontWeight: 500, width: '60px' }}>{idx + 1}</td>
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', fontWeight: 600 }}>
                                      {(() => {
                                        const repoWebUrl = resolveRepoWebUrl(r.repo_url);
                                        return repoWebUrl ? (
                                          <a
                                            href={repoWebUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            style={{ color: 'var(--primary-color)' }}
                                          >
                                            {r.repo_name}
                                          </a>
                                        ) : (
                                          r.repo_name
                                        );
                                      })()}
                                    </td>
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>{r.owner_name}</td>
                                    {isEntityMode ? (
                                      <>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>{r.total_entities || r.total_issues}</td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: 'var(--color-success)', fontWeight: 600 }}>{r.pass_count || 0}</td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: (r.blocking || 0) > 0 ? 'var(--color-danger)' : 'inherit', fontWeight: (r.blocking || 0) > 0 ? 600 : 'normal' }}>{r.blocking || 0}</td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: (r.critical || 0) > 0 ? 'var(--color-warning)' : 'inherit', fontWeight: (r.critical || 0) > 0 ? 600 : 'normal' }}>{r.critical || 0}</td>
                                      </>
                                    ) : (
                                      <>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>{auditDefects}</td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: (r.open_issues ?? r.total_issues) > 0 ? 'var(--color-danger)' : 'inherit', fontWeight: (r.open_issues ?? r.total_issues) > 0 ? 600 : 'normal' }}>
                                          {r.open_issues ?? r.total_issues}
                                        </td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: r.blocking > 0 ? 'var(--color-danger)' : 'inherit', fontWeight: r.blocking > 0 ? 600 : 'normal' }}>{r.blocking}</td>
                                        <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem', color: r.critical > 0 ? 'var(--color-warning)' : 'inherit', fontWeight: r.critical > 0 ? 600 : 'normal' }}>{r.critical}</td>
                                      </>
                                    )}
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: '95px' }}>
                                        <span style={{ fontSize: '0.8rem', fontWeight: 600, width: '35px' }}>{repoRateVal.toFixed(0)}%</span>
                                        <div style={{ flex: 1, height: '4px', borderRadius: '2px', background: 'var(--color-border-subtle)', overflow: 'hidden' }}>
                                          <div style={{ height: '100%', borderRadius: '2px', width: `${repoRateVal}%`, background: repoRateVal >= 85 ? 'var(--color-success)' : repoRateVal >= 50 ? 'var(--color-warning)' : 'var(--color-danger)' }} />
                                        </div>
                                      </div>
                                    </td>
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>
                                      {r.last_scan_time && r.last_scan_time !== '0001-01-01T00:00:00Z' ? (
                                        r.last_task_id ? (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenReport(r.last_task_id!);
                                            }}
                                            title={`点击查看最新扫描报告 (#${r.last_task_id})`}
                                            className="code-link-btn"
                                            style={{
                                              background: 'none',
                                              border: 'none',
                                              padding: 0,
                                              color: 'var(--primary-color)',
                                              cursor: 'pointer',
                                              fontSize: 'inherit',
                                              fontWeight: 500,
                                              textDecoration: 'underline',
                                              textUnderlineOffset: '3px',
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '3px',
                                            }}
                                          >
                                            <span>{r.last_scan_time.substring(0, 10)}</span>
                                            <ExternalLinkIcon size={12} />
                                          </button>
                                        ) : (
                                          <span title={new Date(r.last_scan_time).toLocaleString()}>
                                            {r.last_scan_time.substring(0, 10)}
                                          </span>
                                        )
                                      ) : (
                                        <span style={{ color: 'var(--color-text-muted)' }}>未扫描</span>
                                      )}
                                    </td>
                                    <td style={{ ...styles.tableCell, padding: '0.6rem 0.8rem' }}>
                                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                                        {(() => {
                                          const hasReport = !!r.last_task_id;
                                          const hasNotScanned = !r.last_scan_time || r.last_scan_time === '0001-01-01T00:00:00Z';
                                          return (
                                            <>
                                              <button
                                                type="button"
                                                disabled={!hasReport}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  if (r.last_task_id) handleOpenReport(r.last_task_id);
                                                }}
                                                title={hasReport ? `查看最新扫描报告 (#${r.last_task_id})` : "暂无已完成的扫描报告"}
                                                className="code-icon-btn"
                                                style={{
                                                  border: 'none',
                                                  color: !hasReport ? 'var(--color-border-primary)' : 'var(--primary-color)',
                                                  cursor: !hasReport ? 'not-allowed' : 'pointer',
                                                  borderRadius: '50%',
                                                  display: 'inline-flex',
                                                  alignItems: 'center',
                                                  justifyContent: 'center',
                                                  padding: '3px'
                                                }}
                                              >
                                                <ReportIcon size={16} />
                                              </button>
                                              <button
                                                type="button"
                                                disabled={hasNotScanned}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openWorkspace(r.repo_id, r.repo_name);
                                                }}
                                                title={hasNotScanned ? "代码仓未进行首次扫描，无法审计" : "问题审计"}
                                                className="code-icon-btn"
                                                style={{
                                                  border: 'none',
                                                  color: hasNotScanned ? 'var(--color-border-primary)' : 'var(--primary-color)',
                                                  cursor: hasNotScanned ? 'not-allowed' : 'pointer',
                                                  borderRadius: '50%',
                                                  display: 'inline-flex',
                                                  alignItems: 'center',
                                                  justifyContent: 'center',
                                                  padding: '3px'
                                                }}
                                              >
                                                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                                  <polyline points="14 2 14 8 20 8"></polyline>
                                                  <circle cx="10" cy="13" r="2"></circle>
                                                  <line x1="21" y1="21" x2="11.5" y2="14.8"></line>
                                                </svg>
                                              </button>
                                            </>
                                          );
                                        })()}
                                      </div>
                                    </td>
                                  </tr>
                                );})}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            };

            return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)', padding: '0.5rem 0.75rem', borderRadius: '6px', background: 'var(--color-bg-muted)' }}>
                统计口径：父级部门指标自动聚合下级全部子部门，支持点击展开逐级下钻至子部门与直属代码仓；未设置归属部门的代码仓独立归入「未分配部门」。
              </div>
              {/* Department Ranking Table */}
              <div className="card" style={{ padding: 0, overflowX: 'auto', border: '1px solid var(--border-color)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--bg-color)', borderBottom: '1px solid var(--border-color)' }}>
                      <th onClick={() => handleSort('department')} style={styles.tableHeader}>部门 {sortField === 'department' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort('scanned_repos')} style={styles.tableHeader}>覆盖代码仓 {sortField === 'scanned_repos' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort('total_issues')} style={styles.tableHeader}>{isEntityMode ? '总评估用例数' : '总审计缺陷数'} {sortField === 'total_issues' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort(isEntityMode ? 'pass_count' : 'open_issues')} style={styles.tableHeader}>{isEntityMode ? '合格用例数' : '未整改缺陷'} {(sortField === 'pass_count' || sortField === 'open_issues') && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort('blocking')} style={styles.tableHeader}>致命 {sortField === 'blocking' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort('critical')} style={styles.tableHeader}>严重 {sortField === 'critical' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                      <th onClick={() => handleSort(isEntityMode ? 'pass_rate' : 'fix_rate')} style={styles.tableHeader}>{isEntityMode ? '用例合格率' : '缺陷整改率'} {(sortField === 'pass_rate' || sortField === 'fix_rate') && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rootDepts.map((d, index) => renderDeptRow(d, String(index + 1), 0))}
                  </tbody>
                </table>
              </div>
            </div>
            );
          })()}

          {/* TAB 3: TREND ANALYSIS */}
          {activeTab === 'trends' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Trend Configuration Panel */}
              <div style={{ background: 'var(--card-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', gap: '1.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.875rem', fontWeight: 600 }}>分析维度：</span>
                
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input type="radio" checked={trendScope === 'global'} onChange={() => setTrendScope('global')} style={{ cursor: 'pointer' }} />
                  全平台汇总
                </label>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input type="radio" checked={trendScope === 'repo'} onChange={() => setTrendScope('repo')} style={{ cursor: 'pointer' }} />
                  特定代码仓
                </label>

                {trendScope === 'repo' && (
                  <select 
                    value={trendRepoId} 
                    onChange={e => setTrendRepoId(e.target.value)}
                    style={{ padding: '0.25rem 0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--bg-color)', fontSize: '0.85rem', color: 'var(--text-color)', outline: 'none' }}
                  >
                    <option value="">选择关联代码仓...</option>
                    {repos.filter(r => r.total_issues > 0).map(r => (
                      <option key={r.repo_id} value={r.repo_id}>{r.repo_name}</option>
                    ))}
                  </select>
                )}

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.85rem', cursor: 'pointer' }}>
                  <input type="radio" checked={trendScope === 'dept'} onChange={() => setTrendScope('dept')} style={{ cursor: 'pointer' }} />
                  特定部门
                </label>

                {trendScope === 'dept' && (
                  <DepartmentTreeSelect
                    departments={departments}
                    value={trendDeptId}
                    onChange={val => setTrendDeptId(val)}
                    includeUnassigned
                    unassignedLabel="未分配部门"
                    placeholder="选择部门..."
                    style={{ minWidth: 220 }}
                  />
                )}
              </div>

              {renderTrendChart()}
            </div>
          )}
        </>
      )}

      {/* 4. FLOATING AUDITING WORKSPACE MODAL */}
      <AuditingWorkspace 
        isOpen={workspaceOpen}
        onClose={handleCloseWorkspace}
        repoId={selectedRepoId || 0}
        repoName={selectedRepoName}
        apiPrefix={`/api/analysis/${campaign}`}
        workspaceType={campaign}
        governanceMode={governanceMode}
        onWorkflowSaved={() => {
          // Re-fetch active view metrics dynamically
          if (activeTab === 'repos') fetchReposData();
          else if (activeTab === 'depts') fetchDeptsData();
          else if (activeTab === 'trends') fetchTrendsData();
        }}
      />

      {/* 5. FLOATING SCAN REPORT VIEWER DRAWER */}
      {reportTaskId && (
        <ReportViewer
          taskId={reportTaskId}
          open={reportDrawerOpen}
          onClose={handleCloseReport}
          mode="drawer"
        />
      )}
    </div>
  );
}
