import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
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


import ScheduleSidebar, { ScheduleFormData } from '../components/ScheduleSidebar';
import { useToast } from '../components/Toast';
import { apiUrl, appNavigatePath } from '../config';
import ReportViewer from '../components/report/ReportViewer';
import ExecutionLogs from './ExecutionLogs';
import TriggerLogs from './TriggerLogs';
import { resolveRepoWebUrl } from '../utils/urlUtils';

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

function formatArchOptionLabel(opt: { identifier: string; name_cn?: string; name_en?: string }): string {
  return opt.name_cn || opt.name_en || opt.identifier;
}

type ScanTab = 'trigger' | 'schedules' | 'logs' | 'audit';

function ScanManagement() {
  const { showToast } = useToast();
  const confirm = useConfirm();
  const { tab } = useParams<{ tab: string }>();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<ScanTab>((tab as ScanTab) || 'logs');

  useEffect(() => {
    if (tab && tab !== activeTab) {
      setActiveTab(tab as ScanTab);
    }
  }, [tab, activeTab]);

  const handleTabChange = (newTab: ScanTab) => {
    setActiveTab(newTab);
    navigate(appNavigatePath(`/admin/scan/${newTab}`));
  };

  // --- Manual Trigger State ---
  const [repos, setRepos] = useState<any[]>([]);
  const [teams, setTeams] = useState<Department[]>([]);
  const [taskTypes, setTaskTypes] = useState<any[]>([]);
  const [archProducts, setArchProducts] = useState<ArchProductOption[]>([]);
  const [archSubsystems, setArchSubsystems] = useState<ArchSubsystemOption[]>([]);
  const [selectedRepoIds, setSelectedRepoIds] = useState<number[]>([]);
  const [openBatchMenu, setOpenBatchMenu] = useState(false);
  const [filterProduct, setFilterProduct] = useState('');
  const [filterSubsystem, setFilterSubsystem] = useState('');
  const [filterTeam, setFilterTeam] = useState<number | null>(null);
  const [filterSearch, setFilterSearch] = useState('');
  const [recentLogs, setRecentLogs] = useState<any[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentReportId, setCurrentReportId] = useState<number | undefined>(undefined);
  const { page: currentPage, pageSize, setPage } = usePagination({ defaultPageSize: 25 });

  // --- Schedule State ---
  const [schedules, setSchedules] = useState<any[]>([]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<any>(null);
  const [gapTaskTypeId, setGapTaskTypeId] = useState<string>('');
  const [gapDays, setGapDays] = useState<number>(7);
  const [gapProductId, setGapProductId] = useState<string>('');
  const [gapSubsystemId, setGapSubsystemId] = useState<string>('');
  const [gapServiceGroup, setGapServiceGroup] = useState<string>('');

  const subsystems = React.useMemo(() => {
    const groups = Array.from(new Set(repos.map((r: any) => r.service_group).filter(Boolean))) as string[];
    groups.sort((a, b) => a.localeCompare(b));
    return groups;
  }, [repos]);

  const subsystemMap = React.useMemo(() => {
    const map = new Map<number, ArchSubsystemOption>();
    archSubsystems.forEach(s => map.set(s.id, s));
    return map;
  }, [archSubsystems]);

  const triggerSubsystems = React.useMemo(() => {
    if (!filterProduct) return archSubsystems;
    return archSubsystems.filter(s => String(s.parent_id ?? '') === filterProduct);
  }, [archSubsystems, filterProduct]);

  const gapSubsystems = React.useMemo(() => {
    if (!gapProductId) return archSubsystems;
    return archSubsystems.filter(s => String(s.parent_id ?? '') === gapProductId);
  }, [archSubsystems, gapProductId]);

  const fetchArchOptions = async () => {
    try {
      const res = await fetch(apiUrl('/api/arch-options'));
      if (res.ok) {
        const data = await res.json();
        setArchProducts(Array.isArray(data.products) ? data.products : []);
        setArchSubsystems(Array.isArray(data.subsystems) ? data.subsystems : []);
      }
    } catch (err) { console.error(err); }
  };

  const fetchRepos = async () => {
    try {
      const res = await fetch('/api/repos?pageSize=10000');
      if (res.ok) {
        const data = await res.json();
        setRepos(data.items || data || []);
      }
    } catch (err) { console.error(err); }
  };

  const fetchTeams = async () => {
    try {
      const res = await fetch('/api/departments');
      if (res.ok) setTeams(await res.json());
    } catch (err) { console.error(err); }
  };

  const fetchTaskTypes = async () => {
    try {
      const res = await fetch('/api/task-types?active_only=true');
      if (res.ok) setTaskTypes(await res.json());
    } catch (err) { console.error(err); }
  };

  const fetchSchedules = async () => {
    try {
      const res = await fetch('/api/schedules');
      if (res.ok) setSchedules(await res.json());
    } catch (err) { console.error(err); }
  };

  const fetchRecentLogs = async () => {
    try {
      const res = await fetch('/api/executions?pageSize=50');
      if (res.ok) {
        const data = await res.json();
        setRecentLogs(data.items || []);
      }
    } catch (err) {
      console.error('Failed to fetch recent execution logs:', err);
    }
  };

  useEffect(() => {
    fetchTeams();
    fetchTaskTypes();
    fetchArchOptions();
    if (activeTab === 'trigger') fetchRepos();
    if (activeTab === 'schedules') { fetchSchedules(); fetchRepos(); }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'trigger') {
      fetchRecentLogs();
      const interval = setInterval(fetchRecentLogs, 15000);
      return () => clearInterval(interval);
    }
  }, [activeTab]);

  const selectedTeamSubtreeIds = React.useMemo(() => {
    if (filterTeam === null || filterTeam === 0) return null;
    const allowed = new Set<number>([filterTeam]);
    const queue: number[] = [filterTeam];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const d of teams) {
        if (d.parent_id === cur && !allowed.has(d.id)) {
          allowed.add(d.id);
          queue.push(d.id);
        }
      }
    }
    return allowed;
  }, [teams, filterTeam]);

  // Filter repos
  const filteredRepos = repos.filter(r => {
    if (filterTeam !== null) {
      if (filterTeam === 0) {
        if (r.department_id) return false;
      } else if (!r.department_id || !selectedTeamSubtreeIds?.has(Number(r.department_id))) {
        return false;
      }
    }
    if (filterSubsystem) {
      if (archSubsystems.length > 0) {
        const subObj = subsystemMap.get(Number(filterSubsystem));
        const matchByID = r.subsystem_id && String(r.subsystem_id) === filterSubsystem;
        const matchByLegacySG = !r.subsystem_id && subObj && [subObj.identifier, subObj.name_cn, subObj.name_en].some(k => k && k.toLowerCase() === String(r.service_group || '').toLowerCase());
        if (!matchByID && !matchByLegacySG) return false;
      } else if (String(r.service_group || '') !== filterSubsystem) {
        return false;
      }
    } else if (filterProduct) {
      const allowedSubIds = new Set(triggerSubsystems.map(s => s.id));
      if (!r.subsystem_id || !allowedSubIds.has(Number(r.subsystem_id))) return false;
    }
    if (filterSearch && !r.name.toLowerCase().includes(filterSearch.toLowerCase())) return false;
    return true;
  });

  const totalPages = Math.ceil(filteredRepos.length / pageSize) || 1;
  const activePage = currentPage > totalPages ? totalPages : currentPage;
  const paginatedRepos = filteredRepos.slice((activePage - 1) * pageSize, activePage * pageSize);

  const handleBatchTrigger = async (taskTypeId: number) => {
    setOpenBatchMenu(false);
    const count = selectedRepoIds.length;
    if (count === 0) return;

    showToast(`正在下发 ${count} 个代码仓的任务...`, 'info');
    let successCount = 0;
    let failCount = 0;

    const promises = selectedRepoIds.map(repoId =>
      fetch('/api/tasks/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_id: repoId, task_type_id: taskTypeId })
      }).then(res => { if (res.ok) successCount++; else failCount++; })
        .catch(() => { failCount++; })
    );

    await Promise.all(promises);

    if (failCount === 0) {
      showToast(`成功下发全部 ${successCount} 个任务！`, 'success');
    } else if (successCount === 0) {
      showToast(`触发任务失败，共 ${failCount} 个失败`, 'error');
    } else {
      showToast(`部分下发成功：${successCount} 成功，${failCount} 失败`, 'info');
    }
    setSelectedRepoIds([]);
    fetchRecentLogs();
  };

  const handleClearInvalidReports = async () => {
    const ok = await confirm({
      title: '清除无效任务与报告？',
      content: '确认清除所有"排队中"和"失败"的无效任务及报告吗？进行中的任务将不受影响。',
      type: 'warning',
      confirmText: '确认清除',
    });
    if (!ok) return;

    try {
      const res = await fetch('/api/tasks/invalid-reports', { method: 'DELETE' });
      if (res.ok) {
        const data = await res.json();
        showToast(`成功清除 ${data.deleted} 条无效报告记录`, 'success');
      } else {
        const err = await res.json();
        showToast(`清除失败: ${err.error || '未知错误'}`, 'error');
      }
    } catch (err) {
      showToast('请求失败，请检查网络连接', 'error');
    }
  };


  // --- Schedule handlers ---
  const handleSaveSchedule = async (form: ScheduleFormData) => {
    try {
      const url = editingSchedule ? `/api/schedules/${editingSchedule.id}` : '/api/schedules';
      const method = editingSchedule ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (res.ok) {
        setIsSidebarOpen(false);
        setEditingSchedule(null);
        fetchSchedules();
      } else {
        const d = await res.json();
        showToast((editingSchedule ? '更新' : '新建') + '调度失败: ' + d.error, 'error');
      }
    } catch (err) { console.error(err); }
  };

  const handleDeleteSchedule = async (id: number) => {
    const ok = await confirm({
      title: '确认删除定时策略？',
      content: '删除后此定时任务将不再自动触发扫描。',
      type: 'danger',
      confirmText: '确认删除',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/schedules/${id}`, { method: 'DELETE' });
      if (res.ok) fetchSchedules();
    } catch (err) { console.error(err); }
  };


  const toggleScheduleStatus = async (sched: any) => {
    try {
      const res = await fetch(`/api/schedules/${sched.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...sched, is_active: !sched.is_active })
      });
      if (res.ok) fetchSchedules();
    } catch (err) { console.error(err); }
  };

  const handleTriggerSchedule = async (id: number) => {
    try {
      showToast('正在触发任务，请耐心等待...', 'info');
      const res = await fetch(`/api/schedules/${id}/trigger`, { method: 'POST' });
      if (res.ok) {
        showToast('任务已成功触发', 'success');
      } else {
        const d = await res.json();
        showToast('触发失败: ' + d.error, 'error');
      }
    } catch (err) { console.error(err); }
  };

  const handleTriggerGapScan = async () => {
    if (!gapTaskTypeId) return;
    try {
      showToast(gapDays === 0 ? '正在为目标代码仓触发全量扫描任务...' : '正在分析漏扫代码仓，并触发补扫任务...', 'info');
      const payload: Record<string, unknown> = {
        task_type_id: Number(gapTaskTypeId),
        days: gapDays,
      };
      if (gapProductId) payload.product_id = Number(gapProductId);
      if (gapSubsystemId) {
        payload.subsystem_id = Number(gapSubsystemId);
      } else if (gapServiceGroup) {
        payload.service_group = gapServiceGroup;
      }
      const res = await fetch(apiUrl('/api/tasks/trigger-missing'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || (gapDays === 0 ? '全量扫描任务已成功触发' : '补扫任务已成功触发'), 'success');
      } else {
        showToast((gapDays === 0 ? '触发全量扫描失败: ' : '触发补扫失败: ') + data.error, 'error');
      }
    } catch (err) {
      console.error(err);
      showToast('网络请求异常，触发扫描失败', 'error');
    }
  };

  const handleOpenReport = (reportId: number) => {
    setCurrentReportId(reportId);
    setSidebarOpen(true);
  };

  const deletePending = async (logId: number, isRunning: boolean) => {
    const message = isRunning
      ? '该任务正在分析运行中，确认要【强杀进程】并删除该执行记录吗？\n警告：此操作将立即中断分析任务且不可恢复。'
      : '确认删除该排队中的任务？此操作不可恢复。';
    if (!window.confirm(message)) return;
    try {
      const res = await fetch(`/api/executions/${logId}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        showToast(data.message || '任务已删除', 'success');
        // 乐观 UI：从本地 state 中移除，避免每次删除都触发全量重查询
        setRecentLogs(prev => prev.filter(l => l.id !== logId));
      } else {
        showToast(data.error || '删除失败', 'error');
      }
    } catch {
      showToast('网络异常，删除失败', 'error');
    }
  };

  const getRepoStatus = (repoId: number) => {
    const latestLog = recentLogs.find(log => log.repo_id === repoId);
    if (!latestLog) return { status: 'none', text: '未分析', badgeCls: 'info', isRunning: false, isPending: false, log: null };

    const isRunning = ['running', 'cloning', 'pre_processing', 'analyzing', 'synthesis', 'post_processing', 'merging'].includes(latestLog.status) || (latestLog.task_report && ['cloning', 'pre_processing', 'analyzing', 'synthesis', 'post_processing', 'merging'].includes(latestLog.task_report.status));
    const isPending = latestLog.status === 'pending' || latestLog.status === 'queued';

    let text = latestLog.status;
    let badgeCls = 'info';

    const activeStatus = (latestLog.task_report && latestLog.task_report.status && latestLog.task_report.status !== 'pending' && latestLog.task_report.status !== 'queued')
      ? latestLog.task_report.status
      : latestLog.status;

    switch (activeStatus) {
      case 'success':
        text = '完成';
        badgeCls = 'success';
        break;
      case 'failed':
        text = '失败';
        badgeCls = 'danger';
        break;
      case 'skipped':
        text = '已跳过';
        badgeCls = 'info';
        break;
      case 'pending':
      case 'queued':
        text = '排队中';
        badgeCls = 'warning';
        break;
      case 'cloning':
        text = '克隆中';
        badgeCls = 'primary';
        break;
      case 'pre_processing':
        text = '前置检查';
        badgeCls = 'primary';
        break;
      case 'analyzing':
        {
          const report = latestLog.task_report;
          const isDebate = ['debate_full', 'debate_selective'].includes(latestLog.engine_mode || '');
          if (report && report.total_chunks > 0) {
            if (report.processed_chunks >= report.total_chunks) {
              text = '全仓总结中 (AI生成)';
            } else {
              text = isDebate ? `辩论中 (${report.processed_chunks}/${report.total_chunks})` : `分析中 (${report.processed_chunks}/${report.total_chunks})`;
            }
          } else {
            text = isDebate ? '对抗辩论中' : 'AI检视中';
          }
        }
        badgeCls = 'primary';
        break;
      case 'synthesis':
        text = '全仓总结中 (AI生成)';
        badgeCls = 'primary';
        break;
      case 'post_processing':
        text = '状态同步中';
        badgeCls = 'primary';
        break;
      case 'merging':
        text = '问题归并与闭环';
        badgeCls = 'primary';
        break;
    }

    return { status: latestLog.status, text, badgeCls, isRunning, isPending, log: latestLog };
  };

  const tabStyle = (t: ScanTab) => ({
    background: 'transparent',
    border: 'none',
    padding: '0.75rem 0',
    fontWeight: 600 as const,
    fontSize: '1rem',
    cursor: 'pointer' as const,
    color: activeTab === t ? 'var(--primary-color)' : 'var(--text-color)',
    borderBottom: activeTab === t ? '2px solid var(--primary-color)' : '2px solid transparent',
    marginBottom: '-1px',
  });

  return (
    <div>
      <div style={{ display: 'flex', gap: '2rem', borderBottom: '1px solid var(--border-color)', marginBottom: '1.5rem' }}>
        <button onClick={() => handleTabChange('logs')} style={tabStyle('logs')}>执行日志</button>
        <button onClick={() => handleTabChange('trigger')} style={tabStyle('trigger')}>手动触发</button>
        <button onClick={() => handleTabChange('schedules')} style={tabStyle('schedules')}>批量触发</button>
        <button onClick={() => handleTabChange('audit')} style={tabStyle('audit')}>触发日志</button>
      </div>

      {activeTab === 'audit' && <TriggerLogs />}

      {activeTab === 'trigger' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
              <select
                value={filterProduct}
                onChange={e => {
                  setFilterProduct(e.target.value);
                  setFilterSubsystem('');
                  setPage(1);
                }}
                style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', outline: 'none' }}
              >
                <option value="">全部产品/系统</option>
                {archProducts.map(p => (
                  <option key={p.id} value={String(p.id)}>{formatArchOptionLabel(p)}</option>
                ))}
              </select>
              {archSubsystems.length > 0 ? (
                <select
                  value={filterSubsystem}
                  onChange={e => {
                    setFilterSubsystem(e.target.value);
                    setPage(1);
                  }}
                  style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', outline: 'none' }}
                >
                  <option value="">全部子系统</option>
                  {triggerSubsystems.map(s => {
                    const label = formatArchOptionLabel(s);
                    const display = (!filterProduct && archProducts.length > 1 && s.product_name)
                      ? `[${s.product_name}] ${label}`
                      : label;
                    return <option key={s.id} value={String(s.id)}>{display}</option>;
                  })}
                </select>
              ) : (
                <select
                  value={filterSubsystem}
                  onChange={e => {
                    setFilterSubsystem(e.target.value);
                    setPage(1);
                  }}
                  style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', outline: 'none' }}
                >
                  <option value="">全部子系统</option>
                  {subsystems.map(sub => <option key={sub} value={sub}>{sub}</option>)}
                </select>
              )}
              <DepartmentTreeSelect
                departments={teams}
                value={filterTeam}
                onChange={val => {
                  setFilterTeam(val);
                  setPage(1);
                }}
                includeUnassigned
                unassignedLabel="未分配部门"
                placeholder="全部部门"
                style={{ minWidth: 200 }}
              />
              <input
                type="text"
                placeholder="搜索代码仓名称..."
                value={filterSearch}
                onChange={e => {
                  setFilterSearch(e.target.value);
                  setPage(1);
                }}
                style={{ padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)', outline: 'none', minWidth: '200px' }}
              />
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', position: 'relative' }}>
              <div style={{ position: 'relative' }}>
                <button
                  className="btn"
                  disabled={selectedRepoIds.length === 0}
                  onClick={() => setOpenBatchMenu(prev => !prev)}
                  style={{
                    padding: '0.4rem 0.8rem', borderRadius: '4px',
                    background: selectedRepoIds.length === 0 ? 'var(--border-color)' : 'var(--primary-color)',
                    color: selectedRepoIds.length === 0 ? '#94a3b8' : 'white',
                    border: 'none', cursor: selectedRepoIds.length === 0 ? 'not-allowed' : 'pointer',
                    fontSize: '0.875rem', display: 'flex', alignItems: 'center', gap: '0.25rem'
                  }}
                >
                  执行 {selectedRepoIds.length > 0 && `(${selectedRepoIds.length})`} <span style={{ fontSize: '0.7rem' }}>▾</span>
                </button>
                {openBatchMenu && selectedRepoIds.length > 0 && (
                  <>
                    {/* overlay-guard-ignore: 批量操作下拉菜单透明点击关闭层 */}
                    <div onClick={() => setOpenBatchMenu(false)} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 99 }} />
                    <div style={{ position: 'absolute', right: 0, top: '100%', marginTop: '4px', background: 'var(--card-bg, #ffffff)', border: '1px solid var(--border-color)', borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', zIndex: 100, minWidth: '160px', overflow: 'hidden' }}>
                      {taskTypes.map(tt => (
                        <div
                          key={tt.id}
                          onClick={() => handleBatchTrigger(tt.id)}
                          className="code-interactive-btn-hover"
                          style={{ padding: '0.5rem 0.75rem', cursor: 'pointer', fontSize: '0.825rem', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-color)' }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--primary-color)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                          {tt.display_name}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <button
                className="btn btn-secondary btn-small"
                onClick={handleClearInvalidReports}
                style={{
                  color: 'var(--color-danger)',
                  borderColor: 'var(--color-danger-border)',
                  fontSize: '0.875rem'
                }}
              >
                清除无效报告
              </button>
            </div>
          </div>

          <div className="card" style={{ padding: 0, fontSize: '0.875rem', overflowX: 'auto' }}>
            <table className="table" style={{ minWidth: '1000px' }}>
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={filteredRepos.length > 0 && selectedRepoIds.length === filteredRepos.length}
                      ref={input => {
                        if (input) {
                          input.indeterminate = selectedRepoIds.length > 0 && selectedRepoIds.length < filteredRepos.length;
                        }
                      }}
                      onChange={e => {
                        if (e.target.checked) {
                          setSelectedRepoIds(filteredRepos.map(r => r.id));
                        } else {
                          setSelectedRepoIds([]);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    />
                  </th>
                  <th>代码仓名称</th>
                  <th>归属部门</th>
                  <th>负责人</th>
                  <th>子系统</th>
                  <th style={{ width: '120px' }}>历史报告</th>
                  <th style={{ width: '150px' }}>状态</th>
                  <th style={{ width: '180px', textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {paginatedRepos.length === 0 ? (
                  <EmptyState
                    inTable
                    colSpan={8}
                    type="data"
                    title="暂无代码仓数据"
                    description="请确认筛选条件是否过于严格，或前往主门户录入相关代码仓。"
                  />
                ) : paginatedRepos.map(r => {

                  const statusInfo = getRepoStatus(r.id);
                  const canCancel = statusInfo.isRunning || statusInfo.isPending;
                  return (
                    <tr key={r.id}>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={selectedRepoIds.includes(r.id)}
                          onChange={e => {
                            if (e.target.checked) {
                              setSelectedRepoIds(prev => [...prev, r.id]);
                            } else {
                              setSelectedRepoIds(prev => prev.filter(id => id !== r.id));
                            }
                          }}
                          style={{ cursor: 'pointer' }}
                        />
                      </td>
                      <td style={{ fontWeight: 500 }}>
                        {(() => {
                          const repoWebUrl = resolveRepoWebUrl(r.http_url, r.url);
                          return repoWebUrl ? (
                            <a
                              href={repoWebUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: 'var(--primary-color)', textDecoration: 'none' }}
                            >
                              {r.name}
                            </a>
                          ) : (
                            r.name
                          );
                        })()}
                      </td>
                      <td>
                        {(() => {
                          const deptObj = r.department || teams.find(t => t.id === r.department_id);
                          const fullPath = getDepartmentDisplayPath(deptObj);
                          if (!fullPath) return <span style={{ color: 'var(--color-text-muted)' }}>未分配部门</span>;
                          return <span title={fullPath}>{getShortDepartmentPath(fullPath, 2)}</span>;
                        })()}
                      </td>
                      <td>{r.owner?.name || r.owner_id || '-'}</td>
                      <td style={{ color: 'var(--color-text-muted)' }}>
                        {(() => {
                          const subObj = r.subsystem_id ? subsystemMap.get(Number(r.subsystem_id)) : undefined;
                          if (subObj) {
                            const label = formatArchOptionLabel(subObj);
                            return archProducts.length > 1 && subObj.product_name
                              ? `${subObj.product_name} / ${label}`
                              : label;
                          }
                          return r.service_group || '-';
                        })()}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          <span style={{ fontWeight: 600, color: r.report_count > 0 ? 'var(--primary-color)' : 'var(--color-text-muted)' }}>
                            {r.report_count || 0} 个
                          </span>
                          <button
                            onClick={() => navigate(appNavigatePath(`/reports/repo/${r.id}`), { state: { from: 'scan-management' } })}
                            className="code-icon-btn"
                            style={{ border: 'none', color: 'var(--primary-color)', padding: '2px' }}
                            title="查询历史报告列表"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="11" cy="11" r="8"></circle>
                              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                            </svg>
                          </button>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          {statusInfo.status !== 'none' ? (
                            <>
                              <span className={`badge ${statusInfo.badgeCls}`}>{statusInfo.text}</span>
                              {statusInfo.isRunning && <span className="spinner-mini" />}
                            </>
                          ) : (
                            <span style={{ color: 'var(--color-text-muted)' }}>未分析</span>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', alignItems: 'center' }}>
                          {statusInfo.status === 'success' && statusInfo.log.task_report && (
                            <button
                              onClick={() => handleOpenReport(statusInfo.log.task_report.id)}
                              className="btn btn-outline btn-small"
                              style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}
                            >
                              查看报告
                            </button>
                          )}
                          {canCancel && (
                            <button
                              onClick={() => deletePending(statusInfo.log.id, statusInfo.isRunning)}
                              className="btn btn-secondary btn-small"
                              style={{
                                color: 'var(--color-danger)',
                                borderColor: 'var(--color-danger-border)',
                                padding: '0.2rem 0.4rem',
                                fontSize: '0.75rem',
                                gap: '0.2rem'
                              }}
                              title={statusInfo.isRunning ? "强杀进程并删除该任务" : "取消排队任务"}
                            >
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                              </svg>
                              {statusInfo.isRunning ? "终止" : "取消"}
                            </button>
                          )}
                          {!canCancel && statusInfo.status !== 'success' && (
                            <span style={{ color: '#94a3b8', fontSize: '0.75rem' }}>-</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <Pagination totalItems={filteredRepos.length} />

        </div>
      )}

      {activeTab === 'schedules' && (
        <div>
          {/* 漏扫快速补扫 Block */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-color)', fontSize: '1.1rem', fontWeight: 600 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--primary-color)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle' }}>
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                <line x1="12" y1="9" x2="12" y2="13"></line>
                <line x1="12" y1="17" x2="12.01" y2="17"></line>
              </svg>
              漏扫快速补扫 (Gap Scan Backfill)
            </h3>
          </div>

          <div className="card" style={{ marginBottom: '2.5rem', background: 'linear-gradient(135deg, var(--card-bg) 0%, rgba(37, 99, 235, 0.02) 100%)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.5rem' }}>
            <p style={{ margin: '0 0 1.25rem 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
              一键对全部代码仓或过去指定时间内<strong>未进行成功扫描</strong>的代码仓发起立即扫描任务，用于全量覆盖或快速补全分析空白。
            </p>
            <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: '1', minWidth: '200px' }}>
                <label className="sidebar-label" style={{ marginBottom: '0.5rem', fontWeight: 600 }}>任务类型</label>
                <select
                  value={gapTaskTypeId}
                  onChange={e => setGapTaskTypeId(e.target.value)}
                  style={{ width: '100%', padding: '0 0.65rem', borderRadius: '6px', fontSize: '0.875rem', lineHeight: 1.4, boxSizing: 'border-box', height: '40px' }}
                >
                  <option value="">请选择任务类型...</option>
                  {taskTypes.map(tt => (
                    <option key={tt.id} value={tt.id}>{tt.display_name}</option>
                  ))}
                </select>
              </div>

              <div style={{ flex: '1', minWidth: '150px' }}>
                <label className="sidebar-label" style={{ marginBottom: '0.5rem', fontWeight: 600 }}>未扫描时间范围</label>
                <select
                  value={gapDays}
                  onChange={e => setGapDays(Number(e.target.value))}
                  style={{ width: '100%', padding: '0 0.65rem', borderRadius: '6px', fontSize: '0.875rem', lineHeight: 1.4, boxSizing: 'border-box', height: '40px' }}
                >
                  <option value={7}>过去 7 天内未扫描 (一周)</option>
                  <option value={3}>过去 3 天内未扫描</option>
                  <option value={14}>过去 14 天内未扫描 (两周)</option>
                  <option value={30}>过去 30 天内未扫描 (一月)</option>
                  <option value={0}>全量扫描 (不限时间)</option>
                </select>
              </div>

              <div style={{ flex: '1', minWidth: '150px' }}>
                <label className="sidebar-label" style={{ marginBottom: '0.5rem', fontWeight: 600 }}>产品 / 系统</label>
                <select
                  value={gapProductId}
                  onChange={e => {
                    setGapProductId(e.target.value);
                    setGapSubsystemId('');
                  }}
                  style={{ width: '100%', padding: '0 0.65rem', borderRadius: '6px', fontSize: '0.875rem', lineHeight: 1.4, boxSizing: 'border-box', height: '40px' }}
                >
                  <option value="">全部产品/系统</option>
                  {archProducts.map(prod => (
                    <option key={prod.id} value={String(prod.id)}>{formatArchOptionLabel(prod)}</option>
                  ))}
                </select>
              </div>

              <div style={{ flex: '1', minWidth: '150px' }}>
                <label className="sidebar-label" style={{ marginBottom: '0.5rem', fontWeight: 600 }}>子系统</label>
                {archSubsystems.length > 0 ? (
                  <select
                    value={gapSubsystemId}
                    onChange={e => setGapSubsystemId(e.target.value)}
                    style={{ width: '100%', padding: '0 0.65rem', borderRadius: '6px', fontSize: '0.875rem', lineHeight: 1.4, boxSizing: 'border-box', height: '40px' }}
                  >
                    <option value="">全部子系统</option>
                    {gapSubsystems.map(sub => {
                      const label = formatArchOptionLabel(sub);
                      const display = (!gapProductId && archProducts.length > 1 && sub.product_name)
                        ? `[${sub.product_name}] ${label}`
                        : label;
                      return <option key={sub.id} value={String(sub.id)}>{display}</option>;
                    })}
                  </select>
                ) : (
                  <select
                    value={gapServiceGroup}
                    onChange={e => setGapServiceGroup(e.target.value)}
                    style={{ width: '100%', padding: '0 0.65rem', borderRadius: '6px', fontSize: '0.875rem', lineHeight: 1.4, boxSizing: 'border-box', height: '40px' }}
                  >
                    <option value="">全部子系统</option>
                    {subsystems.map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                  </select>
                )}
              </div>

              <button
                className="btn"
                onClick={handleTriggerGapScan}
                disabled={!gapTaskTypeId}
                style={{
                  height: '40px',
                  padding: '0 1.5rem',
                  fontSize: '0.875rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  background: !gapTaskTypeId ? 'var(--border-color)' : 'linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-active) 100%)',
                  color: !gapTaskTypeId ? 'var(--text-secondary)' : 'var(--color-text-white)',
                  cursor: !gapTaskTypeId ? 'not-allowed' : 'pointer',
                  border: 'none',
                  borderRadius: 'var(--radius-sm, 6px)',
                  boxShadow: !gapTaskTypeId ? 'none' : 'var(--shadow-sm)',
                  transition: 'all 0.2s'
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
                {gapDays === 0 ? '立即开始全量扫描' : '立即开始补扫'}
              </button>
            </div>
          </div>

          {/* 定时自动策略 Block */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-color)', fontSize: '1.1rem', fontWeight: 600 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--primary-color)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: 'middle' }}>
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                <line x1="16" y1="2" x2="16" y2="6"></line>
                <line x1="8" y1="2" x2="8" y2="6"></line>
                <line x1="3" y1="10" x2="21" y2="10"></line>
              </svg>
              定时任务策略配置
            </h3>
            <button className="btn btn-primary" onClick={() => { setEditingSchedule(null); setIsSidebarOpen(true); }} style={{ padding: '0.4rem 1rem', fontSize: '0.875rem' }}>
              + 新增策略
            </button>
          </div>

          <div className="card" style={{ padding: 0 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: '#64748b', fontSize: '0.875rem', textAlign: 'left' }}>
                  <th style={{ padding: '1rem' }}>策略名称</th>
                  <th style={{ padding: '1rem' }}>任务类型</th>
                  <th style={{ padding: '1rem' }}>Cron 表达式</th>
                  <th style={{ padding: '1rem' }}>目标代码仓</th>
                  <th style={{ padding: '1rem' }}>状态</th>
                  <th style={{ padding: '1rem', textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {schedules.length === 0 ? (
                  <EmptyState
                    inTable
                    colSpan={6}
                    type="data"
                    title="暂无可用的定时任务策略"
                    description="配置定时任务策略后，系统将自动按时拉取最新代码并触发代码检视与分析任务。"
                    action={
                      <button className="btn btn-primary" onClick={() => { setEditingSchedule(null); setIsSidebarOpen(true); }} style={{ padding: '0.45rem 1rem', fontSize: '0.85rem' }}>
                        新建定时策略
                      </button>
                    }

                  />
                ) : (

                  schedules.map(sched => (
                    <tr key={sched.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '1rem', fontWeight: 500 }}>{sched.name}</td>
                      <td style={{ padding: '1rem' }}>
                        <span style={{ display: 'inline-block', padding: '0.15rem 0.5rem', borderRadius: '4px', background: 'rgba(37, 99, 235, 0.08)', color: 'var(--primary-color)', fontSize: '0.75rem', fontWeight: 500 }}>
                          {sched.task_type?.display_name || '-'}
                        </span>
                      </td>
                      <td style={{ padding: '1rem', fontFamily: 'monospace' }}>{sched.cron_expr}</td>
                      <td style={{ padding: '1rem' }}>
                        <span style={{ background: 'var(--bg-color)', padding: '0.25rem 0.6rem', borderRadius: '4px', fontSize: '0.75rem', border: '1px solid var(--border-color)', textTransform: 'capitalize' as const }}>
                          {sched.target_mode === 'all' ? '所有代码仓' : sched.target_mode === 'service_group' ? '按子系统' : sched.target_mode === 'team' ? '按部门' : '指定代码仓'}
                        </span>
                      </td>
                      <td style={{ padding: '1rem' }}>
                        <div
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}
                          onClick={() => toggleScheduleStatus(sched)}
                        >
                          <div style={{ width: 34, height: 20, borderRadius: 10, background: sched.is_active ? 'var(--primary-color)' : '#cbd5e1', position: 'relative', transition: '0.2s' }}>
                            <div style={{ width: 16, height: 16, borderRadius: 8, background: 'white', position: 'absolute', top: 2, left: sched.is_active ? 16 : 2, transition: '0.2s' }} />
                          </div>
                          <span style={{ fontSize: '0.875rem', color: sched.is_active ? 'var(--text-color)' : '#64748b' }}>
                            {sched.is_active ? '已启用' : '已停用'}
                          </span>
                        </div>
                      </td>
                      <td style={{ padding: '1rem', textAlign: 'right', display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => handleTriggerSchedule(sched.id)}
                          className="btn btn-secondary btn-small"
                          style={{ color: 'var(--color-success)', borderColor: 'var(--color-success-border)', fontSize: '0.75rem' }}
                        >触发</button>
                        <button
                          onClick={() => { setEditingSchedule(sched); setIsSidebarOpen(true); }}
                          className="btn btn-secondary btn-small"
                          style={{ color: 'var(--primary-color)', fontSize: '0.75rem' }}
                        >编辑</button>
                        <button
                          onClick={() => handleDeleteSchedule(sched.id)}
                          className="btn btn-text btn-small"
                          style={{ color: 'var(--color-danger)', fontSize: '0.75rem' }}
                        >删除</button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <ScheduleSidebar
            isOpen={isSidebarOpen}
            onClose={() => { setIsSidebarOpen(false); setEditingSchedule(null); }}
            onSave={handleSaveSchedule}
            editingSchedule={editingSchedule}
            teams={teams}
            repos={repos}
            products={archProducts}
            archSubsystems={archSubsystems}
          />
        </div>
      )}

      {activeTab === 'logs' && (
        <ExecutionLogs embedded={true} />
      )}

      {/* Slideout report viewer sidebar */}
      <ReportViewer
        taskId={currentReportId}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        mode="drawer"
      />

      <style>{`
        .spinner-mini {
          width: 12px;
          height: 12px;
          border: 2px solid rgba(37, 99, 235, 0.15);
          border-top-color: var(--primary-color);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
          display: inline-block;
        }
        .badge.primary {
          background: rgba(37, 99, 235, 0.12);
          color: var(--primary-color);
        }
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

export default ScanManagement;
