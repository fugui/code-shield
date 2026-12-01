import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Pagination,
  usePagination,
  useConfirm,
  EmptyState,
  DepartmentTreeSelect,
  getDepartmentDisplayPath,
  getShortDepartmentPath,
  type Department,
} from '@code/common';


import { useToast } from '../components/Toast';
import { resolveRepoWebUrl } from '../utils/urlUtils';
import ReportViewer from '../components/report/ReportViewer';
import { TaskNavigationContext } from '../types/report';
import { apiUrl } from '../config';

const canViewReport = (status: string) => status === 'success' || status === 'degraded';

interface ArchProductOption {
  id: number;
  identifier: string;
  name_cn: string;
  name_en: string;
}

interface ArchSubsystemOption {
  id: number;
  parent_id?: number | null;
  identifier: string;
  name_cn: string;
  name_en: string;
  product_name?: string;
}

function formatOptionLabel(opt: { identifier: string; name_cn?: string; name_en?: string }): string {
  return opt.name_cn || opt.name_en || opt.identifier;
}

function ReportsOverview() {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();

  // Read filter state from URL search params, falling back to defaults
  const filterTeam = searchParams.get('team') || '';
  const filterProduct = searchParams.get('prod') || '';
  const filterSubsystem = searchParams.get('sub') || '';
  const filterServiceGroup = searchParams.get('sg') || '';
  const filterOwner = searchParams.get('owner') || '';
  const filterTaskType = searchParams.get('tt') || '';
  const filterSearch = searchParams.get('search') || '';

  const { page, pageSize } = usePagination({ defaultPageSize: 25 });

  const [items, setItems] = useState<any[]>([]);
  const [teams, setTeams] = useState<Department[]>([]);
  const [taskTypes, setTaskTypes] = useState<any[]>([]);
  const [subsystems, setSubsystems] = useState<string[]>([]);
  const [products, setProducts] = useState<ArchProductOption[]>([]);
  const [archSubsystems, setArchSubsystems] = useState<ArchSubsystemOption[]>([]);

  const [totalItems, setTotalItems] = useState<number>(0);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentReportId, setCurrentReportId] = useState<number | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    fetch(apiUrl('/api/departments'))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        const list = Array.isArray(data) ? data : (data?.items || []);
        setTeams(list);
      })
      .catch(console.error);
    fetch(apiUrl('/api/task-types?active_only=true'))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        const list = Array.isArray(data) ? data : (data?.items || []);
        setTaskTypes(list);
      })
      .catch(console.error);
    fetch(apiUrl('/api/me'))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) {
          const isShieldAdmin = Array.isArray(data.roles) && (data.roles.includes('super_admin') || data.roles.includes('shield_admin'));
          setIsAdmin(isShieldAdmin);
        }
      })
      .catch(() => {});
    fetch(apiUrl('/api/repos?pageSize=1000'))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        const list = Array.isArray(data) ? data : (data?.items || []);
        const groups = Array.from(new Set(list.map((r: any) => r.service_group).filter(Boolean))) as string[];
        groups.sort((a, b) => a.localeCompare(b));
        setSubsystems(groups);
      })
      .catch(console.error);
    fetch(apiUrl('/api/arch-options'))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) {
          setProducts(Array.isArray(data.products) ? data.products : []);
          setArchSubsystems(Array.isArray(data.subsystems) ? data.subsystems : []);
        }
      })
      .catch(console.error);
  }, []);

  const fetchOverview = useCallback(() => {
    const params = new URLSearchParams({
      page: page.toString(),
      pageSize: pageSize.toString(),
      status: 'success,degraded', // Show complete and coverage-degraded reports
    });
    if (filterTeam !== '') params.append('department_id', filterTeam);
    if (filterProduct) params.append('product_id', filterProduct);
    if (filterSubsystem) {
      params.append('subsystem_id', filterSubsystem);
    } else if (filterServiceGroup) {
      params.append('service_group', filterServiceGroup);
    }
    if (filterOwner) params.append('owner', filterOwner);
    if (filterTaskType) params.append('task_type_id', filterTaskType);
    if (filterSearch) params.append('search', filterSearch);

    fetch(apiUrl(`/api/tasks?${params.toString()}`))
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) {
          setItems(Array.isArray(data.items) ? data.items : (Array.isArray(data) ? data : []));
          setTotalItems(data.total || 0);
        } else {
          setItems([]);
          setTotalItems(0);
        }
      })
      .catch(console.error);
  }, [page, pageSize, filterTeam, filterProduct, filterSubsystem, filterServiceGroup, filterOwner, filterTaskType, filterSearch]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const handleFilterChange = (paramKey: string, value: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value) {
        next.set(paramKey, value);
      } else {
        next.delete(paramKey);
      }
      if (paramKey === 'prod') {
        next.delete('sub');
        next.delete('sg');
      } else if (paramKey === 'sub') {
        next.delete('sg');
      }
      next.delete('page'); // reset page to 1
      return next;
    }, { replace: true });
  };

  const visibleSubsystems = React.useMemo(() => {
    if (!filterProduct) return archSubsystems;
    return archSubsystems.filter(s => String(s.parent_id ?? '') === filterProduct);
  }, [archSubsystems, filterProduct]);

  const urlTaskId = searchParams.get('taskId') || searchParams.get('reportId');

  useEffect(() => {
    if (urlTaskId) {
      const parsed = parseInt(urlTaskId, 10);
      if (parsed) {
        setCurrentReportId(parsed);
        setSidebarOpen(true);
      }
    } else {
      setSidebarOpen(false);
      setCurrentReportId(undefined);
    }
  }, [urlTaskId]);

  const handleOpenReport = (reportId: number) => {
    setCurrentReportId(reportId);
    setSidebarOpen(true);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('taskId', reportId.toString());
      return next;
    });
  };

  const handleCloseReport = () => {
    setSidebarOpen(false);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('taskId');
      next.delete('reportId');
      next.delete('tab');
      next.delete('findingId');
      return next;
    }, { replace: true });
  };

  const handleNotify = async (reportId: number) => {
    try {
      const res = await fetch(apiUrl(`/api/tasks/${reportId}/notify`), { method: 'POST' });
      if (res.ok) {
        showToast('通知已成功发送！', 'success');
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(`发送通知失败: ${data.error || '未知错误'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to send notification:', err);
      showToast('网络异常，发送失败', 'error');
    }
  };

  const handleResume = async (reportId: number) => {
    try {
      const res = await fetch(apiUrl(`/api/tasks/${reportId}/resume`), { method: 'POST' });
      if (res.ok) {
        showToast('恢复任务已入队，等待排队执行', 'success');
        fetchOverview();
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(`恢复失败: ${data.error || '未知错误'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to resume task:', err);
      showToast('网络异常，恢复失败', 'error');
    }
  };

  const handleDeleteReport = async (reportId: number) => {
    const ok = await confirm({
      title: '永久删除此分析报告？',
      content: '您确定要彻底永久删除该报告及其全部物理文件与指标数据吗？此操作无法恢复！',
      type: 'danger',
      confirmText: '彻底删除',
    });
    if (!ok) return;

    try {
      const res = await fetch(apiUrl(`/api/tasks/${reportId}`), { method: 'DELETE' });
      if (res.ok) {
        showToast('报告已成功彻底删除！', 'success');
        fetchOverview();
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(`删除失败: ${data.error || '未知错误'}`, 'error');
      }
    } catch (err) {
      console.error('Failed to delete report:', err);
      showToast('网络异常，删除失败', 'error');
    }
  };


  const getOverviewText = (item: any) => {
    if (!canViewReport(item.status)) return '';

    if (item.metrics) {
      try {
        const m = typeof item.metrics === 'string' ? JSON.parse(item.metrics) : item.metrics;
        const parts: string[] = [];
        
        const blocking = (m.blocking || 0) + (m['致命'] || 0) + (m.fatal || 0);
        const critical = (m.critical || 0) + (m['严重'] || 0);
        const highRisk = (m.high_risk || 0) + (m['高'] || 0) + (m['高危'] || 0) + (m['高风险'] || 0) + (m.high || 0);
        const mediumRisk = (m.medium_risk || 0) + (m['中'] || 0) + (m['中危'] || 0) + (m['中风险'] || 0) + (m.medium || 0);
        const totalMinor = (m.minor || 0) + (m.major || 0) + (m.hint || 0) + (m['一般'] || 0);
        const lowRisk = (m.low_risk || 0) + (m['低'] || 0) + (m['低危'] || 0) + (m['低风险'] || 0) + (m.low || 0);
        const suggestion = (m.suggestion || 0) + (m['建议'] || 0) + (m['提示'] || 0);

        if (blocking > 0) parts.push(`致命:${blocking}个`);
        if (critical > 0) parts.push(`严重:${critical}个`);
        if (highRisk > 0) parts.push(`高风险:${highRisk}个`);
        if (mediumRisk > 0) parts.push(`中风险:${mediumRisk}个`);
        if (totalMinor > 0) parts.push(`一般:${totalMinor}个`);
        if (lowRisk > 0) parts.push(`低风险:${lowRisk}个`);
        if (suggestion > 0) parts.push(`建议:${suggestion}个`);

        if (parts.length > 0) {
          return parts.join('，');
        }
      } catch (e) {
        // Fallback
      }
    }

    if (item.ai_summary) return item.ai_summary;
    if (item.task_type?.governance_mode === 'entity_assessment' || item.task_type?.name === 'ut_effectiveness') {
      return '所有评估实体均符合质量标准！';
    }
    return '未发现相关类型的代码缺陷';
  };

  return (
    <div>
      {/* Search and Filters */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem', background: 'var(--card-bg)', padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-color)', alignItems: 'center' }}>
        {/* Product/System */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '150px' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>产品 / 系统</label>
          <select
            value={filterProduct}
            onChange={e => handleFilterChange('prod', e.target.value)}
            style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)', cursor: 'pointer' }}
          >
            <option value="">全部产品/系统</option>
            {products.map(prod => (
              <option key={prod.id} value={String(prod.id)}>{formatOptionLabel(prod)}</option>
            ))}
          </select>
        </div>

        {/* Subsystem */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '160px' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>子系统</label>
          {archSubsystems.length > 0 ? (
            <select
              value={filterSubsystem}
              onChange={e => handleFilterChange('sub', e.target.value)}
              style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)', cursor: 'pointer' }}
            >
              <option value="">全部子系统</option>
              {visibleSubsystems.map(sub => {
                const label = formatOptionLabel(sub);
                const display = (!filterProduct && products.length > 1 && sub.product_name)
                  ? `[${sub.product_name}] ${label}`
                  : label;
                return (
                  <option key={sub.id} value={String(sub.id)}>{display}</option>
                );
              })}
            </select>
          ) : (
            <select
              value={filterServiceGroup}
              onChange={e => handleFilterChange('sg', e.target.value)}
              style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)', cursor: 'pointer' }}
            >
              <option value="">全部子系统</option>
              {subsystems.map(sub => (
                <option key={sub} value={sub}>{sub}</option>
              ))}
            </select>
          )}
        </div>

        {/* Team */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '200px' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>归属部门</label>
          <DepartmentTreeSelect
            departments={teams}
            value={filterTeam === '' ? null : Number(filterTeam)}
            onChange={val => handleFilterChange('team', val === null ? '' : String(val))}
            includeUnassigned
            unassignedLabel="未分配部门"
            placeholder="全部部门"
          />
        </div>

        {/* Owner */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '150px' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>责任人</label>
          <input
            type="text"
            placeholder="按责任人过滤..."
            value={filterOwner}
            onChange={e => handleFilterChange('owner', e.target.value)}
            style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)' }}
          />
        </div>

        {/* Task Type */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '150px' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>任务类型</label>
          <select
            value={filterTaskType}
            onChange={e => handleFilterChange('tt', e.target.value)}
            style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)', cursor: 'pointer' }}
          >
            <option value="">全部任务类型</option>
            {taskTypes.map(t => <option key={t.id} value={t.id}>{t.display_name}</option>)}
          </select>
        </div>

        {/* Search */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: '220px', flex: '1 1 auto' }}>
          <label style={{ fontSize: '0.75rem', fontWeight: 600, color: '#64748b' }}>综合检索 (名称 / 摘要)</label>
          <input
            type="text"
            placeholder="搜索代码仓、AI摘要..."
            value={filterSearch}
            onChange={e => handleFilterChange('search', e.target.value)}
            style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)', outline: 'none', fontSize: '0.875rem', background: 'var(--bg-color)', color: 'var(--text-color)' }}
          />
        </div>

        {/* Reset Filters */}
        <div style={{ display: 'flex', alignItems: 'flex-end', height: '38px', marginTop: 'auto' }}>
          {(filterTeam || filterProduct || filterSubsystem || filterServiceGroup || filterOwner || filterTaskType || filterSearch) && (
            <button
              onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}
              className="btn btn-secondary btn-small"
              style={{ color: 'var(--color-text-muted)', gap: '0.35rem' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>
              重置筛选
            </button>
          )}
        </div>
      </div>

      {/* Reports list */}
      <div className="card" style={{ padding: 0, fontSize: '0.875rem', overflow: 'hidden' }}>
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: '80px' }}>报告 ID</th>
              <th style={{ width: '130px' }}>任务类型</th>
              <th style={{ width: '220px' }}>代码仓</th>
              <th style={{ width: '130px' }}>归属部门</th>
              <th style={{ width: '100px' }}>负责人</th>
              <th style={{ width: '160px' }}>执行时间</th>
              <th>问题统计与分析摘要</th>
              <th style={{ width: '160px' }}>风险 / 报告</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <EmptyState
                inTable
                colSpan={8}
                type="search"
                title="暂无任务报告数据"
                description="未检索到符合当前筛选条件的任务报告，请尝试调整筛选范围或触发新的扫描任务。"
              />
            ) : items.map((item, idx) => (

              <tr key={item.id || idx} className="code-interactive-row">
                <td>
                  {canViewReport(item.status) ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <span
                        onClick={() => handleOpenReport(item.id)}
                        style={{ color: 'var(--primary-color)', cursor: 'pointer', fontWeight: 600, fontFamily: 'monospace' }}
                        title="点击查看详细报告"
                      >
                        #{item.id}
                      </span>
                      {item.status === 'degraded' && (
                        <span
                          style={{
                            padding: '0.1rem 0.35rem',
                            borderRadius: '4px',
                            background: 'var(--color-warning-subtle, #fff7ed)',
                            color: 'var(--color-warning, #d97706)',
                            fontSize: '0.7rem',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                          }}
                          title="覆盖率降级：存在未完成分片或未扫描文件；报告结果可能不完整"
                        >
                          降级
                        </span>
                      )}
                      {item.coverage_not_applicable && (
                        <span
                          style={{
                            padding: '0.1rem 0.35rem',
                            borderRadius: '4px',
                            background: 'rgba(148, 163, 184, 0.15)',
                            color: '#64748b',
                            fontSize: '0.7rem',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                          }}
                          title="任务过滤器未命中计划扫描文件，覆盖率评估不适用"
                        >
                          无范围
                        </span>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>#{item.id}</span>
                  )}
                </td>
                <td>
                  {item.task_type ? (
                    <span style={{ display: 'inline-block', padding: '0.15rem 0.5rem', borderRadius: '4px', background: 'var(--color-primary-subtle)', color: 'var(--primary-color)', fontSize: '0.75rem', fontWeight: 500 }}>
                      {item.task_type.display_name}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--color-text-muted)' }}>-</span>
                  )}
                </td>
                <td style={{ fontWeight: 500, width: '220px', maxWidth: '220px' }}>
                  {item.repo ? (() => {
                    const shortName = item.repo.name?.includes(':') ? item.repo.name.split(':').pop() : item.repo.name;
                    const repoWebUrl = resolveRepoWebUrl(item.repo.http_url, item.repo.url);
                    return repoWebUrl ? (
                      <a
                        href={repoWebUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'var(--primary-color)', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '0.3rem', overflow: 'hidden', maxWidth: '100%' }}
                        title={item.repo.name + '\n' + repoWebUrl}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', unicodeBidi: 'plaintext', flex: 1 }}>{shortName}</span>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.6, flexShrink: 0 }}>
                          <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                        </svg>
                      </a>
                    ) : (
                      <span style={{ color: 'var(--primary-color)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', unicodeBidi: 'plaintext', display: 'block' }}>{shortName}</span>
                    );
                  })() : <span style={{ color: 'var(--color-text-muted)' }}>已删除仓库</span>}
                </td>
                <td>
                  {(() => {
                    const deptObj = item.repo?.department || teams.find(t => t.id === item.repo?.department_id);
                    const fullPath = getDepartmentDisplayPath(deptObj);
                    if (!fullPath) return <span style={{ color: 'var(--color-text-muted)' }}>未分配部门</span>;
                    return <span title={fullPath}>{getShortDepartmentPath(fullPath, 2)}</span>;
                  })()}
                </td>
                <td>
                  <span style={{ color: 'var(--color-text-secondary)' }}>{item.repo?.owner?.name || item.repo?.owner?.username || '-'}</span>
                </td>
                <td>
                  <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                    {item.created_at ? item.created_at.replace('T', ' ').substring(0, 19) : '-'}
                  </span>
                </td>

                <td style={{ verticalAlign: 'middle' }}>
                  {canViewReport(item.status) ? (() => {
                    const text = getOverviewText(item);
                    return (
                      <div style={{ color: 'var(--text-color)', fontSize: '0.825rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', lineHeight: '1.4' }} title={text}>
                        {text}
                      </div>
                    );
                  })() : item.status === 'failed' ? (
                    <div style={{ color: 'var(--color-danger)', fontSize: '0.825rem', fontStyle: 'italic' }}>
                      任务执行失败，AI 审计中断。
                    </div>
                  ) : (item.status === 'running' || item.status === 'cloning' || item.status === 'pre_processing' || item.status === 'analyzing' || item.status === 'post_processing' || item.status === 'merging') ? (
                    <div style={{ color: 'var(--primary-color)', fontSize: '0.825rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span className="spinner-mini" />
                      <span>正在分析代码库，AI 深入审计中...</span>
                    </div>
                  ) : item.status === 'queued' ? (
                    <div style={{ color: 'var(--color-text-muted)', fontSize: '0.825rem', fontStyle: 'italic' }}>
                      任务已入队，等待可用运行实例...
                    </div>
                  ) : (
                    <span style={{ color: 'var(--color-text-muted)', fontSize: '0.825rem' }}>-</span>
                  )}
                </td>

                <td>
                  {canViewReport(item.status) ? (
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                      <span style={{ fontWeight: 700, fontSize: '1rem', color: item.score >= 20 ? 'var(--color-danger)' : item.score >= 10 ? 'var(--color-warning)' : 'var(--color-success)' }}>
                        {item.score}
                      </span>
                      <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center' }}>
                        <button 
                          onClick={() => handleOpenReport(item.id)}
                          className="code-icon-btn"
                          style={{ border: 'none', color: 'var(--primary-color)' }}
                          title="查看详细报告"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                          </svg>
                        </button>
                        {(item.status === 'success' || item.status === 'degraded') && (
                          <button
                            onClick={() => handleNotify(item.id)}
                            className="code-icon-btn"
                            style={{ border: 'none', color: 'var(--color-success)' }}
                            title="手动发送报告通知给相关责任人"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="2" y="4" width="20" height="16" rx="2"></rect><polyline points="2,4 12,13 22,4"></polyline>
                            </svg>
                          </button>
                        )}
                        {item.total_chunks > 0 && (item.success_chunks ?? 0) !== item.total_chunks && (
                          <button
                            onClick={() => handleResume(item.id)}
                            className="code-icon-btn"
                            style={{ border: 'none', color: 'var(--color-warning)' }}
                            title="恢复：重试失败的分片并重新生成报告"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="1 4 1 10 7 10"></polyline>
                              <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>
                            </svg>
                          </button>
                        )}
                        {isAdmin && (
                          <button 
                            onClick={() => handleDeleteReport(item.id)}
                            className="code-icon-btn"
                            style={{ border: 'none', color: 'var(--color-danger)' }}
                            title="永久彻底删除此报告及物理文件"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6"></polyline>
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                              <line x1="10" y1="11" x2="10" y2="17"></line>
                              <line x1="14" y1="11" x2="14" y2="17"></line>
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                      {item.status === 'failed' && item.total_chunks > 0 && (item.success_chunks ?? 0) !== item.total_chunks ? (
                        <button
                          onClick={() => handleResume(item.id)}
                          className="btn btn-secondary btn-small"
                          style={{ border: '1px solid var(--color-warning-border)', color: 'var(--color-warning)', fontSize: '0.8rem', gap: '0.3rem' }}
                          title="恢复：重试失败的分片并重新生成报告"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="1 4 1 10 7 10"></polyline>
                            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>
                          </svg>
                          恢复
                        </button>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)', fontSize: '0.875rem' }}>-</span>
                      )}
                      {isAdmin && (
                        <button 
                          onClick={() => handleDeleteReport(item.id)}
                          className="code-icon-btn"
                          style={{ border: 'none', color: 'var(--color-danger)' }}
                          title="永久彻底删除此报告及物理文件"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalItems > 0 && (
        <Pagination totalItems={totalItems} />
      )}

      {/* Task Report Viewer (Drawer Mode) */}
      {(() => {
        const currentIdx = items.findIndex((it: any) => it.id === currentReportId);
        const prevTask = currentIdx > 0 ? items[currentIdx - 1] : null;
        const nextTask = currentIdx >= 0 && currentIdx < items.length - 1 ? items[currentIdx + 1] : null;

        const navContext: TaskNavigationContext | undefined = currentReportId ? {
          prevTaskId: prevTask ? prevTask.id : undefined,
          nextTaskId: nextTask ? nextTask.id : undefined,
          currentIndex: currentIdx,
          totalTasks: items.length,
          onNavigate: (id) => handleOpenReport(id),
        } : undefined;

        return (
          <ReportViewer
            taskId={currentReportId}
            open={sidebarOpen}
            onClose={handleCloseReport}
            mode="drawer"
            navigation={navContext}
            onResume={handleResume}
          />
        );
      })()}

      <style>{`
        .spinner-mini {
          width: 14px;
          height: 14px;
          border: 2px solid rgba(37, 99, 235, 0.15);
          border-top-color: var(--primary-color);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

export default ReportsOverview;
