import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Pagination, Drawer } from '@code/common';
import { apiUrl } from '../config';
import { useToast } from './Toast';
import MemberSearchSelect from './MemberSearchSelect';
import { buildAIFixURL, extractFirstLineNumber, getAIFixURL, getRepoSourceUrl, isAIFixURLValid } from '../utils/reportUtils';
import { resolveRepoWebUrl } from '../utils/urlUtils';
import DebateVerdictView from './report/DebateVerdictView';
import SuggestionMarkdown from './report/SuggestionMarkdown';

export interface WorkspaceRepoDetails {
  id: number;
  name: string;
  url: string;
  http_url?: string;
  branch: string;
}

export interface Finding {
  id: number;
  task_type_id?: number;
  repo_id?: number;
  task_report_id?: number;
  repo_url?: string;
  repo_branch?: string;
  title: string;
  file_path: string;
  line_number: string | number;
  category?: string;
  severity: string;
  status: string;
  detail: string;
  hunter_claim?: string;
  challenger_arg?: string;
  judge_verdict?: string;
  trigger_line?: string;
  scope_symbol?: string;
  code_snippet?: string;
  suggestion?: string;
  assignee_id?: number | null;
  assignee?: {
    id: number;
    name: string;
    employee_id?: string;
    email?: string;
  };
  status_log?: string | any[];
  feedback?: string;
  repo?: WorkspaceRepoDetails;
  created_at?: string;
  updated_at?: string;
}

interface AuditingWorkspaceProps {
  isOpen: boolean;
  onClose: () => void;
  repoId: number;
  repoName: string;
  apiPrefix: string; // e.g., "/api/analysis/float", "/api/analysis/coredump", "/api/analysis/ut"
  workspaceType: string;
  governanceMode?: 'full_ledger' | 'change_focus' | 'entity_assessment';
  onWorkflowSaved?: () => void;
}

export default function AuditingWorkspace({
  isOpen,
  onClose,
  repoId,
  repoName,
  apiPrefix,
  workspaceType,
  governanceMode,
  onWorkflowSaved
}: AuditingWorkspaceProps) {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const getLocationText = (filePath: string, lineNumber?: string | number) => {
    if (!filePath) return '';
    const parts = filePath.split(/[/\\]/);
    const fileName = parts[parts.length - 1] || filePath;
    const firstLine = extractFirstLineNumber(lineNumber);
    return firstLine ? `${fileName}:${firstLine}` : fileName;
  };

  const handleCopyLocation = (filePath: string, lineNumber?: string | number) => {
    if (!filePath) return;
    const copyText = getLocationText(filePath, lineNumber);

    navigator.clipboard.writeText(copyText).then(() => {
      showToast(`已复制: ${copyText}`, 'success');
    }).catch(() => {
      const textArea = document.createElement('textarea');
      textArea.value = copyText;
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand('copy');
        showToast(`已复制: ${copyText}`, 'success');
      } catch {
        showToast('复制失败', 'error');
      }
      document.body.removeChild(textArea);
    });
  };

  const handleCopyShareLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('repoId', repoId.toString());
    if (editingFinding?.id) {
      url.searchParams.set('findingId', editingFinding.id.toString());
    }
    const shareUrl = url.toString();

    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast(editingFinding ? '已复制问题直达链接，可直接发送给团队成员' : '已复制工作区直达链接，可直接发送给团队成员', 'success');
    }).catch(() => {
      const textArea = document.createElement('textarea');
      textArea.value = shareUrl;
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand('copy');
        showToast(editingFinding ? '已复制问题直达链接，可直接发送给团队成员' : '已复制工作区直达链接，可直接发送给团队成员', 'success');
      } catch {
        showToast('复制链接失败', 'error');
      }
      document.body.removeChild(textArea);
    });
  };

  // Search & Filter States
  const [wsSeverity, setWsSeverity] = useState('');
  const [wsStatus, setWsStatus] = useState('');
  const [wsCategory, setWsCategory] = useState('');
  const [wsKeyword, setWsKeyword] = useState('');
  const [previousIsOpen, setPreviousIsOpen] = useState(isOpen);
  if (previousIsOpen !== isOpen) {
    setPreviousIsOpen(isOpen);
    if (isOpen) {
      setWsSeverity('');
      setWsStatus('');
      setWsCategory('');
    }
  }
  
  // Data States
  const [workspaceFindings, setWorkspaceFindings] = useState<Finding[]>([]);
  const [workspacePage, setWorkspacePage] = useState(1);
  const [workspacePageSize, setWorkspacePageSize] = useState(10);
  const [workspaceTotal, setWorkspaceTotal] = useState(0);
  const [severityStats, setSeverityStats] = useState<Record<string, number>>({});
  const [statusStats, setStatusStats] = useState<Record<string, number>>({});
  const [categoryStats, setCategoryStats] = useState<Record<string, number>>({});
  const [categoriesList, setCategoriesList] = useState<string[]>([]);
  
  // Active Selected Finding & Workflow States
  const [editingFinding, setEditingFinding] = useState<Finding | null>(null);
  const [workflowStatus, setWorkflowStatus] = useState('open');
  const [workflowAssignee, setWorkflowAssignee] = useState<number | ''>('');
  const [workflowComment, setWorkflowComment] = useState('');
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [aiFixURL, setAIFixURL] = useState<string | null>(null);
  const assigneeTouchedRef = useRef(false);
  const defaultAssigneeFindingIdRef = useRef<number | null>(null);
  const isAIFixMode = governanceMode !== 'entity_assessment' && workspaceType !== 'ut';

  // Resolved Task Report ID for synthesis JSON download
  const [, setReportId] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      fetch(apiUrl('/api/me'))
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data && data.id) {
            setCurrentUser(data);
          }
        })
        .catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    if (
      currentUser?.id &&
      editingFinding &&
      !editingFinding.assignee_id &&
      !assigneeTouchedRef.current &&
      defaultAssigneeFindingIdRef.current !== editingFinding.id
    ) {
      defaultAssigneeFindingIdRef.current = editingFinding.id;
      setWorkflowAssignee(currentUser.id);
    }
  }, [currentUser?.id, editingFinding]);

  const handleAssigneeChange = (memberId: number | '') => {
    assigneeTouchedRef.current = true;
    setWorkflowAssignee(memberId);
  };

  const selectedAssigneeHint = React.useMemo(() => {
    if (!workflowAssignee) return null;
    if (editingFinding?.assignee && editingFinding.assignee.id === Number(workflowAssignee)) {
      return editingFinding.assignee;
    }
    if (currentUser?.id && currentUser.id === Number(workflowAssignee)) {
      return currentUser;
    }
    return null;
  }, [workflowAssignee, editingFinding?.assignee, currentUser]);

  useEffect(() => {
    if (!isOpen || !isAIFixMode) {
      return;
    }

    let active = true;
    getAIFixURL()
      .then((fixURL) => {
        if (active) setAIFixURL(fixURL || '');
      })
      .catch(() => {
        if (active) setAIFixURL('');
      });

    return () => {
      active = false;
    };
  }, [isOpen, isAIFixMode]);

  useEffect(() => {
    if (isOpen && repoId) {
      const params = new URLSearchParams({
        repo_id: repoId.toString(),
        pageSize: '50'
      });

      fetch(apiUrl(`/api/tasks?${params.toString()}`))
        .then(res => res.json())
        .then(data => {
          const items = data.items || data.reports || [];
          // Find the latest successful task of this campaign type
          let targetTask = items.find((item: any) => 
            (item.task_type?.campaign_path === workspaceType || item.task_type?.name === workspaceType) && 
            (item.status === 'success' || item.status === 'skipped')
          );
          // Fallback to any task of this type
          if (!targetTask) {
            targetTask = items.find((item: any) => 
              item.task_type?.campaign_path === workspaceType || item.task_type?.name === workspaceType
            );
          }
          if (targetTask) {
            setReportId(targetTask.id || targetTask.ID);
          } else {
            setReportId(null);
          }
        })
        .catch(err => {
          console.error('Failed to fetch tasks for report ID resolution:', err);
        });
    } else {
      setReportId(null);
    }
  }, [isOpen, repoId, workspaceType]);

  const dynamicCategories = React.useMemo(() => {
    if (categoriesList.length > 0) {
      return categoriesList;
    }
    return Array.from(new Set(workspaceFindings.map(f => f.category).filter(Boolean))) as string[];
  }, [categoriesList, workspaceFindings]);

  const handleDownloadJson = async () => {
    try {
      const params = new URLSearchParams({
        repo_id: repoId.toString(),
        severity: wsSeverity,
        status: wsStatus,
        category: wsCategory,
        keyword: wsKeyword,
        format: 'json'
      });

      const res = await fetch(apiUrl(`${apiPrefix}/findings/export?${params.toString()}`));
      if (!res.ok) {
        showToast('无法获取问题记录 JSON 文件，请确认文件是否存在', 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `synthesis_${workspaceType}_${repoName}_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('下载 JSON 文件成功', 'success');
    } catch (err) {
      console.error('Failed to download synthesis JSON:', err);
      showToast('下载 JSON 文件失败', 'error');
    }
  };

  const handleDownloadExcel = async () => {
    // 构造查询过滤参数
    const params = new URLSearchParams({
      repo_id: repoId.toString(),
      severity: wsSeverity,
      status: wsStatus,
      category: wsCategory,
      keyword: wsKeyword
    });

    const downloadUrl = apiUrl(`${apiPrefix}/findings/export?${params.toString()}`);
    const filename = `synthesis_${workspaceType}_${repoName}_${new Date().toISOString().split('T')[0]}.xlsx`;

    try {
      const res = await fetch(downloadUrl);
      if (!res.ok) {
        showToast('无法获取问题记录，请确认服务是否正常', 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast('下载 Excel 成功', 'success');
    } catch (err) {
      console.error('Failed to download synthesis Excel:', err);
      showToast('下载 Excel 失败', 'error');
    }
  };

  // Fetch findings
  const fetchWorkspaceFindings = (
    rId: number,
    page: number,
    severity: string,
    status: string,
    category: string,
    keyword: string,
    pageSizeOverride?: number,
    targetFindingId?: number | null
  ) => {
    const pageSize = pageSizeOverride ?? workspacePageSize;
    const params = new URLSearchParams({
      repo_id: rId.toString(),
      page: page.toString(),
      pageSize: pageSize.toString(),
      severity,
      status,
      category,
      keyword
    });

    fetch(apiUrl(`${apiPrefix}/findings?${params.toString()}`))
      .then(res => res.json())
      .then(data => {
        if (data) {
          const list = data.findings || data.items || [];
          setWorkspaceFindings(list);
          setWorkspaceTotal(data.total !== undefined ? data.total : (data.totalPages ? data.totalPages * pageSize : list.length));
          if (data.severityStats || data.severity_stats) setSeverityStats(data.severityStats || data.severity_stats || {});
          if (data.statusStats || data.status_stats) setStatusStats(data.statusStats || data.status_stats || {});
          if (data.categoryStats || data.category_stats) setCategoryStats(data.categoryStats || data.category_stats || {});
          if (Array.isArray(data.categories) && data.categories.length > 0) {
            setCategoriesList(data.categories);
          } else if (data.categoryStats || data.category_stats) {
            setCategoriesList(Object.keys(data.categoryStats || data.category_stats));
          }

          if (targetFindingId) {
            const matched = list.find((f: Finding) => f.id === targetFindingId);
            if (matched) {
              startWorkflow(matched, false);
            } else {
              // Direct query if finding is on another page or filter
              fetch(apiUrl(`${apiPrefix}/findings/${targetFindingId}`))
                .then(res => res.ok ? res.json() : null)
                .then(item => {
                  if (item && item.id) {
                    startWorkflow(item, false);
                  }
                })
                .catch(() => {});
            }
          }
        }
      })
      .catch(err => {
        console.error('Failed to fetch workspace findings:', err);
        showToast('获取缺陷列表失败', 'error');
      });
  };

  // Trigger search when repoId or filters change
  useEffect(() => {
    if (isOpen && repoId) {
      setWorkspacePage(1);
      const urlFindingId = searchParams.get('findingId') ? parseInt(searchParams.get('findingId')!, 10) : null;
      if (!urlFindingId) {
        setEditingFinding(null);
      }
      fetchWorkspaceFindings(repoId, 1, wsSeverity, wsStatus, wsCategory, wsKeyword, undefined, urlFindingId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchWorkspaceFindings 为组件内普通函数，加入依赖会导致每次渲染重复拉取
  }, [isOpen, repoId, wsSeverity, wsStatus, wsCategory, wsKeyword]);

  // Open finding details workflow
  const startWorkflow = (finding: Finding, syncUrl = true) => {
    assigneeTouchedRef.current = false;
    setEditingFinding(finding);
    setWorkflowStatus(finding.status || 'open');
    if (finding.assignee_id) {
      defaultAssigneeFindingIdRef.current = finding.id;
      setWorkflowAssignee(finding.assignee_id);
    } else if (currentUser?.id) {
      defaultAssigneeFindingIdRef.current = finding.id;
      setWorkflowAssignee(currentUser.id);
    } else {
      defaultAssigneeFindingIdRef.current = null;
      setWorkflowAssignee('');
    }
    setWorkflowComment('');

    if (syncUrl && finding.id) {
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.set('repoId', repoId.toString());
        next.set('findingId', finding.id.toString());
        return next;
      }, { replace: true });
    }
  };

  // Submit workflow change
  const submitWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFinding || submitting) return;

    const findingId = editingFinding.id;
    if (!findingId) return;

    setSubmitting(true);
    try {
      const res = await fetch(apiUrl(`${apiPrefix}/findings/${findingId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: workflowStatus,
          assignee_id: workflowAssignee || null,
          feedback: workflowComment || undefined,
        }),
      });

      if (res.ok) {
        const updatedFinding: Finding = await res.json();
        showToast(isEntityMode ? '用例评估流转成功' : '缺陷流转状态已成功更新', 'success');
        
        // Re-fetch findings list to get updated status and comments on the left list
        fetchWorkspaceFindings(repoId, workspacePage, wsSeverity, wsStatus, wsCategory, wsKeyword);
        
        // Keep active panel open with updated finding data
        assigneeTouchedRef.current = true;
        defaultAssigneeFindingIdRef.current = updatedFinding.id;
        setEditingFinding(updatedFinding);
        setWorkflowStatus(updatedFinding.status || 'open');
        setWorkflowAssignee(updatedFinding.assignee_id || '');
        setWorkflowComment('');
        
        // Notify parent (e.g. to update dashboard metrics)
        if (onWorkflowSaved) {
          onWorkflowSaved();
        }
      } else {
        showToast('更新审计流转信息失败', 'error');
      }
    } catch (err) {
      console.error('Error submitting workflow:', err);
      showToast('网络请求错误，更新失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  // Custom UI labels and logic depending on workspace type
  const severitiesList = workspaceType === 'ut'
    ? ['合格', '建议', '一般', '严重', '致命']
    : ['建议', '一般', '严重', '致命'];

  const getStatusText = (status: string) => {
    switch (status) {
      case 'open': return '待处理';
      case 'analyzing': return '问题分析';
      case 'resolved': return '已解决';
      case 'closed': return '已关闭';
      case 'invalid': return workspaceType === 'ut' ? '无效问题' : '忽略/误报';
      default: return status;
    }
  };

  // Styles helpers
  const getBadgeStyles = (severity: string) => {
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
      fontSize: '0.7rem', 
      padding: '0.15rem 0.4rem', 
      borderRadius: '3px', 
      fontWeight: 600,
      background: bg,
      color: color
    };
  };

  const getStatusBadgeStyles = (status: string) => {
    let bg = '#f3f4f6';
    let color = '#6b7280';
    if (status === 'resolved' || status === 'closed') {
      bg = '#d1fae5';
      color = '#10b981';
    } else if (status === 'analyzing') {
      bg = '#fef3c7';
      color = '#d97706';
    } else if (status === 'open') {
      bg = '#fee2e2';
      color = '#ef4444';
    } else if (status === 'invalid') {
      bg = '#e0f2fe';
      color = '#0284c7';
    }
    return {
      fontSize: '0.7rem',
      padding: '0.15rem 0.4rem',
      borderRadius: '3px',
      fontWeight: 600,
      background: bg,
      color: color
    };
  };

  const isEntityMode = governanceMode === 'entity_assessment' || workspaceType === 'ut';
  const sourceUrl = editingFinding ? getRepoSourceUrl(
    resolveRepoWebUrl(editingFinding.repo?.http_url || editingFinding.repo_url, editingFinding.repo?.url),
    editingFinding.repo?.branch ?? editingFinding.repo_branch,
    editingFinding.file_path,
    editingFinding.line_number
  ) : '';

  const aiFixConfigValid = isAIFixURLValid(aiFixURL);
  const canUseAIFix = Boolean(
    isAIFixMode &&
    editingFinding?.id &&
    aiFixConfigValid &&
    (editingFinding.status === 'open' || editingFinding.status === 'analyzing')
  );
  const aiFixDisabledReason = !editingFinding?.id
    ? '尚未关联缺陷台账，暂不支持 AI 修复'
    : !aiFixConfigValid
      ? 'AI 修复配置无效'
      : '当前缺陷状态不可修复';

  const displayRepoName = repoName || editingFinding?.repo?.name || (repoId ? `代码仓 #${repoId}` : '');

  const workspaceTitle = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
      <span style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--primary-color)', fontWeight: 700, letterSpacing: '0.05em' }}>
        {isEntityMode ? '用例有效性评估工作区' : '专项缺陷审计工作区'}
      </span>
      <span style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-color)' }}>📁 {displayRepoName}</span>
    </div>
  );

  const workspaceExtra = (
    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
      <button
        className="btn btn-outline"
        onClick={handleCopyShareLink}
        style={{ 
          padding: '0.35rem 0.8rem', 
          fontSize: '0.85rem', 
          borderColor: '#6366f1', 
          color: '#6366f1', 
          display: 'flex', 
          alignItems: 'center', 
          gap: '0.35rem' 
        }}
        title="复制当前工作区及问题直达分享链接"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
        </svg>
        复制链接
      </button>
      <button
        className="btn btn-outline"
        onClick={handleDownloadJson}
        style={{ 
          padding: '0.35rem 0.8rem', 
          fontSize: '0.85rem', 
          borderColor: '#0284c7', 
          color: '#0284c7', 
          display: 'flex', 
          alignItems: 'center', 
          gap: '0.35rem' 
        }}
        title="下载全部问题记录 (JSON)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="9" x2="15" y2="9"/><line x1="9" y1="17" x2="15" y2="17"/>
        </svg>
        下载 JSON
      </button>
      <button
        className="btn btn-outline"
        onClick={handleDownloadExcel}
        style={{ 
          padding: '0.35rem 0.8rem', 
          fontSize: '0.85rem', 
          borderColor: '#16a34a', 
          color: '#16a34a', 
          display: 'flex', 
          alignItems: 'center', 
          gap: '0.35rem' 
        }}
        title="下载全部问题记录 (Excel)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="16" y1="13" x2="8" y2="13"></line>
          <line x1="16" y1="17" x2="8" y2="17"></line>
          <polyline points="10 9 9 9 8 9"></polyline>
        </svg>
        下载 Excel
      </button>
    </div>
  );

  return (
    <Drawer
      open={isOpen}
      onClose={onClose}
      width="85vw"
      title={workspaceTitle}
      extra={workspaceExtra}
      bodyStyle={{ padding: 0, overflow: 'hidden', height: '100%', display: 'flex', flexDirection: 'column' }}
      destroyOnClose={false}
    >
      <style>{`
        .workspace-location-link {
          display: inline-flex;
          align-items: center;
          gap: 0.35rem;
          font-size: 0.8rem;
          color: #475569;
          font-family: monospace;
          background: var(--bg-color);
          padding: 0.5rem 0.75rem;
          border-radius: 4px;
          border: 1px solid var(--border-color);
          text-decoration: none;
          transition: all 0.2s ease-in-out;
          cursor: pointer;
        }
        .workspace-location-link:hover {
          background: rgba(37, 99, 235, 0.05);
          border-color: rgba(37, 99, 235, 0.25);
          color: #2563eb;
          box-shadow: 0 2px 6px rgba(37, 99, 235, 0.06);
        }
        .workspace-copy-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          padding: 0;
          font-size: 0.8rem;
          color: #64748b;
          background: var(--bg-color);
          border-radius: 4px;
          border: 1px solid var(--border-color);
          transition: all 0.2s ease-in-out;
          cursor: pointer;
        }
        .workspace-copy-btn:hover {
          background: rgba(37, 99, 235, 0.08);
          border-color: rgba(37, 99, 235, 0.3);
          color: #2563eb;
          box-shadow: 0 2px 6px rgba(37, 99, 235, 0.08);
        }
      `}</style>

      {/* Workspace Content */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        {/* Left side list */}
        <div style={{ width: '40%', borderRight: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ padding: '1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem', background: 'rgba(0,0,0,0.01)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem' }}>
              <select 
                value={wsSeverity}
                onChange={e => setWsSeverity(e.target.value)}
                style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', fontSize: '0.8rem', outline: 'none', color: 'var(--text-color)' }}
              >
                <option value="">所有影响等级</option>
                {severitiesList.map(s => (
                  <option key={s} value={s}>{s} ({severityStats[s] || 0})</option>
                ))}
              </select>
              
              <select 
                value={wsStatus}
                onChange={e => setWsStatus(e.target.value)}
                style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', fontSize: '0.8rem', outline: 'none', color: 'var(--text-color)' }}
              >
                <option value="">所有审计状态</option>
                <option value="open">待处理 ({statusStats['open'] || 0})</option>
                <option value="analyzing">问题分析 ({statusStats['analyzing'] || 0})</option>
                <option value="resolved">已解决 ({statusStats['resolved'] || 0})</option>
                <option value="closed">已关闭 ({statusStats['closed'] || 0})</option>
                <option value="invalid">{workspaceType === 'ut' ? '无效问题' : '忽略/误报'} ({statusStats['invalid'] || 0})</option>
              </select>

              <select 
                value={wsCategory}
                onChange={e => setWsCategory(e.target.value)}
                style={{ padding: '0.35rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', fontSize: '0.8rem', outline: 'none', color: 'var(--text-color)', cursor: 'pointer' }}
              >
                <option value="">所有分类</option>
                {dynamicCategories.map(cat => (
                  <option key={cat} value={cat}>
                    {cat} {categoryStats[cat] !== undefined ? `(${categoryStats[cat]})` : ''}
                  </option>
                ))}
              </select>
            </div>
            
            <input 
              type="text" 
              placeholder={workspaceType === 'ut' || isEntityMode ? "搜索用例 ID / 名称 / 文件路径 / 问题详情..." : "搜索缺陷 ID / 文件路径 / 描述 / 标题..."}
              value={wsKeyword}
              onChange={e => setWsKeyword(e.target.value)}
              style={{ padding: '0.35rem 0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', fontSize: '0.8rem', outline: 'none', color: 'var(--text-color)' }}
            />
          </div>

          {/* Findings scroll area */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem' }}>
            {workspaceFindings.length === 0 ? (
              <div style={{ padding: '4rem 1rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>未搜索到缺陷结果</div>
            ) : (
              workspaceFindings.map(f => {
                const itemTitle = f.title || '未命名缺陷';
                const activeId = editingFinding?.id === f.id;
                const itemId = f.id;
                const assigneeName = f.assignee?.name;

                return (
                  <div 
                    key={itemId}
                    onClick={() => startWorkflow(f)}
                    style={{
                      padding: '1rem',
                      borderRadius: '6px',
                      border: activeId ? '1px solid var(--primary-color)' : '1px solid var(--border-color)',
                      background: activeId ? 'var(--color-primary-subtle)' : 'var(--card-bg)',
                      cursor: 'pointer',
                      marginBottom: '0.5rem',
                      transition: 'all 0.2s',
                      textAlign: 'left'
                    }}
                    className="code-interactive-card"
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={getBadgeStyles(f.severity)}>
                          {f.severity}
                        </span>
                        <span style={{ 
                          fontFamily: 'monospace', 
                          fontSize: '0.75rem', 
                          fontWeight: 600, 
                          color: 'var(--color-text-muted, #94a3b8)' 
                        }}>
                          #{f.id}
                        </span>
                      </div>
                      <span style={getStatusBadgeStyles(f.status)}>
                        {getStatusText(f.status)}
                      </span>
                    </div>
                    <h4 style={{ margin: '0.5rem 0 0.25rem 0', fontSize: '0.85rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-color)' }}>{itemTitle}</h4>
                    <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--color-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.file_path}:{f.line_number}</p>
                    
                    {/* Assignee label */}
                    {assigneeName && (
                      <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                        👤 处理人: <strong>{assigneeName}</strong>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Workspace Paginated Footer */}
          {workspaceTotal > 0 && (
            <div style={{ padding: '0 0.5rem 0.5rem 0.5rem', borderTop: '1px solid var(--border-color)' }}>
              <Pagination
                totalItems={workspaceTotal}
                page={workspacePage}
                pageSize={workspacePageSize}
                pageSizeOptions={[10, 20, 50]}
                onPageChange={(p) => {
                  setWorkspacePage(p);
                  fetchWorkspaceFindings(repoId, p, wsSeverity, wsStatus, wsCategory, wsKeyword);
                }}
                onPageSizeChange={(size) => {
                  setWorkspacePageSize(size);
                  setWorkspacePage(1);
                  fetchWorkspaceFindings(repoId, 1, wsSeverity, wsStatus, wsCategory, wsKeyword, size);
                }}
              />
            </div>
          )}
        </div>

        {/* Right side audit details */}
        <div style={{ width: '60%', display: 'flex', flexDirection: 'column', overflowY: 'auto', padding: '1.5rem', gap: '1.5rem' }}>
          {editingFinding ? (
            <>
              {/* Defect Context Header */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                  <span style={{ 
                    fontFamily: 'monospace', 
                    fontSize: '0.85rem', 
                    fontWeight: 700, 
                    padding: '0.15rem 0.45rem', 
                    borderRadius: '4px', 
                    background: 'var(--color-bg-muted, #f1f5f9)', 
                    color: 'var(--color-text-secondary, #475569)', 
                    border: '1px solid var(--border-color)' 
                  }}>
                    #{editingFinding.id}
                  </span>
                  <h3 style={{ 
                    margin: 0, 
                    fontSize: '1.1rem', 
                    fontWeight: 700, 
                    color: editingFinding.severity === '合格' ? '#16a34a' : '#ef4444', 
                    textAlign: 'left' 
                  }}>
                    {editingFinding.severity === '合格' ? '✅' : '❌'} {editingFinding.title || '未命名缺陷'}
                  </h3>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '0.8rem', color: '#64748b', background: 'var(--bg-color)', padding: '0.5rem 0.75rem', borderRadius: '4px', border: '1px solid var(--border-color)', display: 'inline-block' }}>
                    📁 <strong>文件:</strong> {editingFinding.file_path}:{editingFinding.line_number}
                  </div>

                  {sourceUrl && (
                    <a
                      href={sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="workspace-location-link"
                      title="在代码仓中查看源码"
                    >
                      ↗ 源码
                    </a>
                  )}

                  <button
                    type="button"
                    className="workspace-copy-btn"
                    title={`复制 ${getLocationText(editingFinding.file_path, editingFinding.line_number)} （可用于 VSCode Ctrl+P 快捷定位）`}
                    onClick={() => handleCopyLocation(editingFinding.file_path, editingFinding.line_number)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="workspace-copy-btn"
                    title="复制当前问题直达分享链接"
                    onClick={handleCopyShareLink}
                    style={{ color: '#4f46e5' }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                    </svg>
                  </button>
                  {editingFinding.category && (
                    <div style={{ fontSize: '0.8rem', color: '#64748b', background: 'var(--bg-color)', padding: '0.5rem 0.75rem', borderRadius: '4px' }}>
                      🔖 <strong>归属类别:</strong> {editingFinding.category}
                    </div>
                  )}

                  {isAIFixMode && (
                    <a
                      className="workspace-ai-fix-btn"
                      href={canUseAIFix && aiFixURL ? buildAIFixURL(aiFixURL, editingFinding.id) : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-disabled={!canUseAIFix}
                      onClick={canUseAIFix ? undefined : (event) => event.preventDefault()}
                      title={canUseAIFix ? '使用 AI 修复该缺陷；不会改变当前流转状态' : aiFixDisabledReason}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.35rem',
                        marginLeft: 'auto',
                        padding: '0.5rem 0.75rem',
                        borderRadius: '4px',
                        border: '1px solid rgba(37, 99, 235, 0.25)',
                        background: canUseAIFix ? 'rgba(37, 99, 235, 0.05)' : 'var(--bg-color)',
                        color: canUseAIFix ? '#2563eb' : '#94a3b8',
                        fontSize: '0.8rem',
                        textDecoration: 'none',
                        cursor: canUseAIFix ? 'pointer' : 'not-allowed',
                        opacity: canUseAIFix ? 1 : 0.55,
                      }}
                    >
                      🤖 AI修复
                    </a>
                  )}
                </div>
              </div>

              {/* Detail Description */}
              <div>
                <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: 600, textAlign: 'left', color: 'var(--text-color)' }}>
                  {workspaceType === 'ut' ? '评估详情描述' : '缺陷详情'}
                </h4>
                <DebateVerdictView
                  detail={editingFinding.detail}
                  title={editingFinding.title}
                  hunterClaim={editingFinding.hunter_claim}
                  challengerArg={editingFinding.challenger_arg}
                  judgeVerdict={editingFinding.judge_verdict}
                  triggerLine={editingFinding.trigger_line}
                  scopeSymbol={editingFinding.scope_symbol}
                />
              </div>

              {/* Code Snippet */}
              {editingFinding.code_snippet && (
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: 600, textAlign: 'left', color: 'var(--text-color)' }}>缺陷代码片段</h4>
                  <pre style={{ margin: 0, padding: '1rem', background: '#0f172a', color: '#e2e8f0', borderRadius: '6px', fontSize: '0.8rem', fontFamily: 'Fira Code, Consolas, Monaco, monospace', overflowX: 'auto', border: '1px solid #1e293b', lineHeight: 1.4, textAlign: 'left' }}>
                    <code>{editingFinding.code_snippet}</code>
                  </pre>
                </div>
              )}

              {/* Suggestions */}
              {editingFinding.suggestion && editingFinding.suggestion !== '无' && (
                <div>
                  <h4 style={{ margin: '0 0 0.5rem 0', fontSize: '0.9rem', fontWeight: 600, textAlign: 'left', color: 'var(--text-color)' }}>
                    {workspaceType === 'ut' ? '整改优化建议' : '修复改进建议'}
                  </h4>
                  <div style={{ margin: 0, padding: '1rem', background: 'rgba(16, 185, 129, 0.03)', border: '1px solid rgba(16, 185, 129, 0.1)', borderRadius: '6px', fontSize: '0.85rem', color: 'var(--text-color)', lineHeight: 1.5, textAlign: 'left' }}>
                    <SuggestionMarkdown content={editingFinding.suggestion} />
                  </div>
                </div>
              )}

              {/* Audit Form */}
              <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem' }}>
                <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', fontWeight: 600, textAlign: 'left', color: 'var(--text-color)' }}>缺陷流转与认领审计</h4>
                <form onSubmit={submitWorkflow} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                        <label style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', textAlign: 'left' }}>处理人/领受人</label>
                        {currentUser && (
                          workflowAssignee === currentUser.id ? (
                            <span
                              style={{
                                color: 'var(--color-success)',
                                fontSize: '0.75rem',
                                fontWeight: 500,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                              }}
                            >
                              ✓ 已指派给自己
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleAssigneeChange(currentUser.id)}
                              style={{
                                background: 'none',
                                border: 'none',
                                color: 'var(--color-primary)',
                                fontSize: '0.75rem',
                                cursor: 'pointer',
                                fontWeight: 500,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                                padding: 0,
                              }}
                            >
                              👤 指派给我
                            </button>
                          )
                        )}
                      </div>
                      <MemberSearchSelect
                        value={workflowAssignee}
                        onChange={(memberId) => handleAssigneeChange(memberId)}
                        selectedUserHint={selectedAssigneeHint}
                        placeholder="未指派（点击选择处理人）"
                        style={{ width: '100%' }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '0.8rem', color: '#64748b', marginBottom: '0.25rem', textAlign: 'left' }}>治理审计状态</label>
                      <select 
                        value={workflowStatus} 
                        onChange={e => setWorkflowStatus(e.target.value)}
                        style={{ width: '100%', padding: '0.625rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-color)', color: 'var(--text-color)', fontSize: '0.85rem', outline: 'none' }}
                      >
                        <option value="open">待处理 (Open)</option>
                        <option value="analyzing">问题分析 (Analyzing)</option>
                        <option value="resolved">已解决 (Resolved)</option>
                        <option value="closed">{workspaceType === 'ut' ? '已关闭 / 无效 (Closed)' : '已关闭 / 不修 / 误报 (Closed)'}</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: '#64748b', marginBottom: '0.25rem', textAlign: 'left' }}>审计说明与跟踪意见</label>
                    <textarea 
                      rows={3}
                      placeholder="输入您对缺陷分析的结论或验证关闭意见..."
                      value={workflowComment}
                      onChange={e => setWorkflowComment(e.target.value)}
                      style={{ width: '100%', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-color)', fontSize: '0.85rem', outline: 'none', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box' }}
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={submitting}
                    style={{ alignSelf: 'flex-end', padding: '0.5rem 1.5rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    {submitting ? '流转中...' : (isEntityMode ? '用例流转' : '缺陷流转')}
                  </button>
                </form>
              </div>

              {/* Status Change log timeline */}
              <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.5rem' }}>
                <h4 style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', fontWeight: 600, textAlign: 'left', color: 'var(--text-color)' }}>状态演进流转历史</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', textAlign: 'left' }}>
                  {editingFinding.status_log ? (() => {
                    try {
                      let logs: any[];
                      if (Array.isArray(editingFinding.status_log)) {
                        logs = editingFinding.status_log;
                      } else if (typeof editingFinding.status_log === 'string') {
                        logs = JSON.parse(editingFinding.status_log);
                      } else {
                        logs = [];
                      }
                      if (!Array.isArray(logs) || logs.length === 0) {
                        return <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>暂无流转记录</div>;
                      }
                      return logs.map((log: any, idx: number) => (
                        <div key={idx} style={{ position: 'relative', paddingLeft: '1.5rem', borderLeft: '2px solid #e2e8f0', paddingBottom: '0.5rem' }}>
                          <div style={{ position: 'absolute', left: '-6px', top: '2px', width: '10px', height: '10px', borderRadius: '50%', background: '#3b82f6' }} />
                          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-color)' }}>{getStatusText(log.status)}</div>
                          <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.1rem' }}>
                            操作人: <strong>{log.user}</strong> &bull; 时间: {log.time}
                          </div>
                          {log.comment && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-color)', background: 'rgba(0,0,0,0.02)', padding: '0.4rem 0.6rem', borderRadius: '4px', marginTop: '0.25rem' }}>
                              {log.comment}
                            </div>
                          )}
                          {log.reason && (
                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.1rem' }}>
                              原因: {log.reason}
                            </div>
                          )}
                          {log.confirm_count && log.confirm_count > 1 ? (
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary, #64748b)', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--color-bg-muted, #f8fafc)', padding: '0.35rem 0.6rem', borderRadius: '4px', border: '1px solid var(--border-color, #e2e8f0)' }}>
                              <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: '#10b981', flexShrink: 0 }} />
                              <span>持续存在：最近于 <strong>{log.last_confirmed_at || log.time}</strong> 再次扫描确认（累计确认 <strong>{log.confirm_count}</strong> 次）</span>
                            </div>
                          ) : null}
                        </div>
                      ));
                    } catch (err) {
                      return <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>日志格式异常，请联系管理员</div>;
                    }
                  })() : (
                    <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>暂无流转记录</div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '70%', color: '#94a3b8', gap: '0.5rem' }}>
              <svg width="48" height="48" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                <path d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239a9 9 0 0112.573 12.573M5.12 5.12a9 9 0 0012.57 12.57M1.5 1.5l21 21" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>请从左侧列表选择缺陷开始安全审计</span>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
