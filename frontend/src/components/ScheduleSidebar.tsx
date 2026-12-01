import React, { useState, useEffect } from 'react';
import { Drawer } from '@code/common';
import { apiUrl } from '../config';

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

interface ScheduleSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (form: ScheduleFormData) => void;
  editingSchedule?: any;
  teams: any[];
  repos: any[];
  products?: ArchProductOption[];
  archSubsystems?: ArchSubsystemOption[];
}

export interface ScheduleFormData {
  name: string;
  cron_expr: string;
  task_type_id: number;
  target_mode: string;
  target_values: any[];
  auto_notify: boolean;
  is_active: boolean;
  run_params: { target_scope?: string };
}

const CRON_PRESETS = [
  { label: '每天凌晨 2 点', value: '0 2 * * *' },
  { label: '每周日午夜', value: '0 0 * * 0' },
  { label: '每 30 分钟', value: '*/30 * * * *' },
  { label: '工作日每天 8 点', value: '0 8 * * 1-5' },
  { label: '每月 1 号', value: '0 0 1 * *' },
  { label: '每 6 小时', value: '0 */6 * * *' },
];

const TARGET_MODES = [
  { key: 'all', label: '所有仓库' },
  { key: 'service_group', label: '按子系统' },
  { key: 'team', label: '按部门' },
  { key: 'specific', label: '指定仓库' },
];

function parseCronToHuman(expr: string): string {
  if (!expr || !expr.trim()) return '';
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return '自定义 Cron 表达式';

  const [min, hour, dom, , dow] = parts;

  // Common patterns
  if (expr === '*/30 * * * *') return '每 30 分钟执行一次';
  if (expr === '*/15 * * * *') return '每 15 分钟执行一次';
  if (min.startsWith('*/')) return `每 ${min.slice(2)} 分钟执行一次`;
  if (hour.startsWith('*/') && min === '0') return `每 ${hour.slice(2)} 小时执行一次`;
  
  if (dom === '1' && hour !== '*' && min !== '*') {
    return `每月 1 号 ${hour.padStart(2, '0')}:${min.padStart(2, '0')} 执行`;
  }
  if (dow === '0' && hour !== '*' && min !== '*') {
    return `每周日 ${hour.padStart(2, '0')}:${min.padStart(2, '0')} 执行`;
  }
  if (dow === '1-5' && hour !== '*' && min !== '*') {
    return `工作日 ${hour.padStart(2, '0')}:${min.padStart(2, '0')} 执行`;
  }
  if (hour !== '*' && min !== '*' && dom === '*' && dow === '*') {
    return `每天 ${hour.padStart(2, '0')}:${min.padStart(2, '0')} 执行`;
  }

  return '自定义 Cron 表达式';
}

function getTargetSummary(mode: string): string {
  switch (mode) {
    case 'all': return '将对系统中所有已激活的代码仓执行任务';
    case 'service_group': return '仅对所选子系统内的代码仓执行任务';
    case 'team': return '仅对所选部门名下的代码仓执行任务';
    case 'specific': return '仅对手动选定的代码仓执行任务';
    default: return '';
  }
}

export default function ScheduleSidebar({
  isOpen,
  onClose,
  onSave,
  editingSchedule,
  teams,
  repos,
  products: propsProducts,
  archSubsystems: propsSubsystems,
}: ScheduleSidebarProps) {
  const [form, setForm] = useState<ScheduleFormData>({
    name: '', cron_expr: '0 2 * * *', task_type_id: 0, target_mode: 'all', target_values: [], auto_notify: true, is_active: true, run_params: {}
  });
  const [taskTypes, setTaskTypes] = useState<any[]>([]);
  const [localProducts, setLocalProducts] = useState<ArchProductOption[]>([]);
  const [localSubsystems, setLocalSubsystems] = useState<ArchSubsystemOption[]>([]);
  const [selectedProductFilter, setSelectedProductFilter] = useState<string>('');

  const effectiveProducts = (propsProducts && propsProducts.length > 0) ? propsProducts : localProducts;
  const effectiveSubsystems = (propsSubsystems && propsSubsystems.length > 0) ? propsSubsystems : localSubsystems;
  const legacySubsystems = Array.from(new Set((repos || []).map(r => r.service_group).filter(Boolean))) as string[];

  // Fetch task types
  useEffect(() => {
    fetch(apiUrl('/api/task-types?active_only=true'))
      .then(res => res.json())
      .then(data => {
        setTaskTypes(data || []);
        if (!form.task_type_id && data && data.length > 0) {
          setForm(prev => ({ ...prev, task_type_id: data[0].id }));
        }
      })
      .catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅初始化时拉取任务类型；form.task_type_id 由用户后续编辑，不应触发重置
  }, []);

  // 兜底拉取产品与子系统两级字典（当父组件未传入时）
  useEffect(() => {
    if (!isOpen) return;
    if (propsSubsystems && propsSubsystems.length > 0) return;
    fetch(apiUrl('/api/arch-options'))
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data) {
          setLocalProducts(Array.isArray(data.products) ? data.products : []);
          setLocalSubsystems(Array.isArray(data.subsystems) ? data.subsystems : []);
        }
      })
      .catch(console.error);
  }, [isOpen, propsSubsystems]);

  // Populate form when editing
  useEffect(() => {
    if (editingSchedule) {
      const rp = editingSchedule.run_params || {};
      setForm({
        name: editingSchedule.name || '',
        cron_expr: editingSchedule.cron_expr || '0 2 * * *',
        task_type_id: editingSchedule.task_type_id || (taskTypes.length > 0 ? taskTypes[0].id : 0),
        target_mode: editingSchedule.target_mode || 'all',
        target_values: editingSchedule.target_values || [],
        auto_notify: editingSchedule.auto_notify ?? true,
        is_active: editingSchedule.is_active ?? true,
        run_params: rp,
      });
    } else {
      setForm({ name: '', cron_expr: '0 2 * * *', task_type_id: taskTypes.length > 0 ? taskTypes[0].id : 0, target_mode: 'all', target_values: [], auto_notify: true, is_active: true, run_params: {} });
    }
  }, [editingSchedule, isOpen, taskTypes]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(form);
  };

  const isEditing = !!editingSchedule;

  const footerButtons = (
    <div style={{ display: 'flex', gap: '0.75rem' }}>
      <button type="button" className="sidebar-btn-cancel" onClick={onClose}>取消</button>
      <button type="button" className="sidebar-btn-submit" onClick={handleSubmit}>{isEditing ? '保存修改' : '创建策略'}</button>
    </div>
  );

  return (
    <Drawer
      open={isOpen}
      onClose={onClose}
      title={isEditing ? '编辑定时策略' : '新增定时策略'}
      width="800px"
      footer={footerButtons}
      bodyStyle={{ padding: 0 }}
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
        <div className="sidebar-body">
          {/* Section 1: Basic Info */}

            <div className="sidebar-section">
              <div className="sidebar-section-title">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                基本信息
              </div>
              <label className="sidebar-label">策略名称</label>
              <input
                className="sidebar-input"
                required
                value={form.name}
                onChange={e => setForm({ ...form, name: e.target.value })}
                placeholder="例如：每日核心服务全量巡检"
              />

              <label className="sidebar-label" style={{ marginTop: '1rem' }}>任务类型</label>
              <select
                className="sidebar-input"
                value={form.task_type_id}
                onChange={e => setForm({ ...form, task_type_id: Number(e.target.value) })}
                style={{ cursor: 'pointer' }}
              >
                {taskTypes.map(tt => (
                  <option key={tt.id} value={tt.id}>{tt.display_name}</option>
                ))}
              </select>
              <div style={{ marginTop: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="checkbox"
                  id="autoNotify"
                  checked={form.auto_notify}
                  onChange={e => setForm({ ...form, auto_notify: e.target.checked })}
                  style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--primary-color)' }}
                />
                <label htmlFor="autoNotify" style={{ fontSize: '0.875rem', color: 'var(--text-color)', cursor: 'pointer', fontWeight: 500 }}>
                  任务完成后自动发消息通知相关责任人
                </label>
              </div>
            </div>

            {/* Section 2: Execution Plan */}
            <div className="sidebar-section">
              <div className="sidebar-section-title">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
                </svg>
                执行计划
              </div>

              <label className="sidebar-label">快捷预设</label>
              <div className="cron-presets">
                {CRON_PRESETS.map(preset => (
                  <button
                    key={preset.value}
                    type="button"
                    className={`cron-preset-chip${form.cron_expr === preset.value ? ' active' : ''}`}
                    onClick={() => setForm({ ...form, cron_expr: preset.value })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <label className="sidebar-label">Cron 表达式</label>
              <input
                className="sidebar-input mono"
                required
                value={form.cron_expr}
                onChange={e => setForm({ ...form, cron_expr: e.target.value })}
                placeholder="分 时 日 月 周"
              />

              {form.cron_expr && (
                <div className="cron-hint">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
                  </svg>
                  {parseCronToHuman(form.cron_expr)}
                </div>
              )}
            </div>

            {/* Section 3: Target Scope */}
            <div className="sidebar-section">
              <div className="sidebar-section-title">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" />
                </svg>
                目标范围
              </div>

              <div className="target-segments">
                {TARGET_MODES.map(mode => (
                  <button
                    key={mode.key}
                    type="button"
                    className={`target-segment${form.target_mode === mode.key ? ' active' : ''}`}
                    onClick={() => setForm({ ...form, target_mode: mode.key, target_values: [] })}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="target-summary">{getTargetSummary(form.target_mode)}</div>

              {/* Sub-options based on target mode */}
              {form.target_mode === 'service_group' && (
                <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {effectiveSubsystems.length > 0 ? (
                    <>
                      {effectiveProducts.length > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', whiteSpace: 'nowrap' }}>按产品/系统筛选：</span>
                          <select
                            className="sidebar-input"
                            value={selectedProductFilter}
                            onChange={e => setSelectedProductFilter(e.target.value)}
                            style={{ maxWidth: '240px', padding: '0.35rem 0.6rem', fontSize: '0.825rem', cursor: 'pointer' }}
                          >
                            <option value="">全部产品/系统</option>
                            {effectiveProducts.map(prod => (
                              <option key={prod.id} value={String(prod.id)}>
                                {prod.name_cn || prod.name_en || prod.identifier}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                        {effectiveSubsystems
                          .filter(s => !selectedProductFilter || String(s.parent_id ?? '') === selectedProductFilter)
                          .map(sub => {
                            const selected = (form.target_values || []).some((v: unknown) => typeof v === 'number' ? v === sub.id : Number(v) === sub.id);
                            const labelText = sub.name_cn || sub.name_en || sub.identifier;
                            const displayLabel = (!selectedProductFilter && effectiveProducts.length > 1 && sub.product_name)
                              ? `[${sub.product_name}] ${labelText}`
                              : labelText;
                            return (
                              <label key={sub.id} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', cursor: 'pointer', padding: '0.3rem 0.6rem', borderRadius: '6px', background: selected ? 'var(--color-primary-subtle)' : 'transparent', border: `1px solid ${selected ? 'var(--color-primary)' : 'var(--color-border-primary)'}`, transition: 'all 0.15s' }}>
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={(e) => {
                                    const current = form.target_values || [];
                                    const newVals = e.target.checked
                                      ? [...current.filter((v: unknown) => Number(v) !== sub.id), sub.id]
                                      : current.filter((v: unknown) => Number(v) !== sub.id);
                                    setForm({ ...form, target_values: newVals });
                                  }}
                                  style={{ display: 'none' }}
                                />
                                <span style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${selected ? 'var(--color-primary)' : 'var(--color-border-primary)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: selected ? 'var(--color-primary)' : 'transparent', transition: 'all 0.15s' }}>
                                  {selected && (
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-white)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                                  )}
                                </span>
                                {displayLabel}
                              </label>
                            );
                          })}
                      </div>
                      {/* 兼容展示历史字符串型子系统值，便于编辑旧策略 */}
                      {(() => {
                        const legacyStrings = (form.target_values || []).filter((v: unknown): v is string => typeof v === 'string' && !/^\d+$/.test(v));
                        if (legacyStrings.length === 0) return null;
                        return (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                            <span>历史规则兼容项：</span>
                            {legacyStrings.map(strVal => (
                              <span key={strVal} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.15rem 0.5rem', borderRadius: '4px', border: '1px solid var(--color-border-primary)', background: 'var(--color-bg-muted)' }}>
                                {strVal}
                                <button
                                  type="button"
                                  className="btn btn-text btn-small"
                                  style={{ padding: 0, minWidth: 'auto', fontSize: '0.75rem', color: 'var(--color-danger)' }}
                                  onClick={() => setForm({ ...form, target_values: (form.target_values || []).filter((v: unknown) => v !== strVal) })}
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                      {legacySubsystems.length === 0 ? (
                        <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>暂无子系统数据</span>
                      ) : legacySubsystems.map(sub => (
                        <label key={sub} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', cursor: 'pointer', padding: '0.3rem 0.6rem', borderRadius: '6px', background: (form.target_values || []).includes(sub) ? 'rgba(37,99,235,0.08)' : 'transparent', border: `1px solid ${(form.target_values || []).includes(sub) ? 'var(--primary-color)' : 'var(--border-color)'}`, transition: 'all 0.15s' }}>
                          <input
                            type="checkbox"
                            checked={(form.target_values || []).includes(sub)}
                            onChange={(e) => {
                              const newVals = e.target.checked
                                ? [...(form.target_values || []), sub]
                                : (form.target_values || []).filter((s: string) => s !== sub);
                              setForm({ ...form, target_values: newVals });
                            }}
                            style={{ display: 'none' }}
                          />
                          <span style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${(form.target_values || []).includes(sub) ? 'var(--primary-color)' : '#cbd5e1'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: (form.target_values || []).includes(sub) ? 'var(--primary-color)' : 'transparent', transition: 'all 0.15s' }}>
                            {(form.target_values || []).includes(sub) && (
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                            )}
                          </span>
                          {sub}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {form.target_mode === 'team' && (
                <div style={{ marginTop: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                  {teams.length === 0 ? (
                    <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>暂无部门数据</span>
                  ) : teams.map(team => (
                    <label key={team.id} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem', cursor: 'pointer', padding: '0.3rem 0.6rem', borderRadius: '6px', background: (form.target_values || []).includes(team.id) ? 'rgba(37,99,235,0.08)' : 'transparent', border: `1px solid ${(form.target_values || []).includes(team.id) ? 'var(--primary-color)' : 'var(--border-color)'}`, transition: 'all 0.15s' }}>
                      <input
                        type="checkbox"
                        checked={(form.target_values || []).includes(team.id)}
                        onChange={(e) => {
                          const newVals = e.target.checked
                            ? [...(form.target_values || []), team.id]
                            : (form.target_values || []).filter((id: any) => id !== team.id);
                          setForm({ ...form, target_values: newVals });
                        }}
                        style={{ display: 'none' }}
                      />
                      <span style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${(form.target_values || []).includes(team.id) ? 'var(--primary-color)' : '#cbd5e1'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: (form.target_values || []).includes(team.id) ? 'var(--primary-color)' : 'transparent', transition: 'all 0.15s' }}>
                        {(form.target_values || []).includes(team.id) && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                        )}
                      </span>
                      {team.name}
                    </label>
                  ))}
                </div>
              )}

              {form.target_mode === 'specific' && (
                <div style={{ marginTop: '0.75rem', display: 'flex', flexWrap: 'wrap', gap: '0.5rem', maxHeight: '180px', overflowY: 'auto' }}>
                  {repos.length === 0 ? (
                    <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>暂无仓库数据</span>
                  ) : repos.map(repo => (
                    <label key={repo.id} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.825rem', cursor: 'pointer', padding: '0.3rem 0.6rem', borderRadius: '6px', background: (form.target_values || []).includes(repo.id) ? 'rgba(37,99,235,0.08)' : 'transparent', border: `1px solid ${(form.target_values || []).includes(repo.id) ? 'var(--primary-color)' : 'var(--border-color)'}`, transition: 'all 0.15s', maxWidth: '100%' }}>
                      <input
                        type="checkbox"
                        checked={(form.target_values || []).includes(repo.id)}
                        onChange={(e) => {
                          const newVals = e.target.checked
                            ? [...(form.target_values || []), repo.id]
                            : (form.target_values || []).filter((id: any) => id !== repo.id);
                          setForm({ ...form, target_values: newVals });
                        }}
                        style={{ display: 'none' }}
                      />
                      <span style={{ width: 16, height: 16, borderRadius: 4, border: `2px solid ${(form.target_values || []).includes(repo.id) ? 'var(--primary-color)' : '#cbd5e1'}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: (form.target_values || []).includes(repo.id) ? 'var(--primary-color)' : 'transparent', transition: 'all 0.15s', flexShrink: 0 }}>
                        {(form.target_values || []).includes(repo.id) && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                        )}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{repo.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Section 4: Run Parameters */}
            <div className="sidebar-section">
              <div className="sidebar-section-title">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
                </svg>
                运行参数
                <span style={{ fontSize: '0.72rem', fontWeight: 400, color: 'var(--color-text-muted)', marginLeft: '0.5rem' }}>覆盖任务类型默认值</span>
              </div>

              <div style={{ marginTop: '0.25rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <label className="sidebar-label" style={{ marginBottom: 0 }}>处理范围</label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  {[
                    { label: '跟随默认', value: undefined },
                    { label: '全部代码', value: 'all' },
                    { label: '业务代码', value: 'business' },
                    { label: '测试代码', value: 'test' },
                  ].map(opt => (
                    <button
                      key={String(opt.value)}
                      type="button"
                      className={`target-segment${form.run_params.target_scope === opt.value ? ' active' : ''}`}
                      onClick={() => setForm({ ...form, run_params: { ...form.run_params, target_scope: opt.value } })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>支持选择全部、仅业务或仅测试代码（目前仅分片引擎生效）</div>
              </div>
            </div>

        </div>
      </form>
    </Drawer>
  );
}
