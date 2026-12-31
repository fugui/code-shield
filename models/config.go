package models

import (
	"code-common/backend/configutil"
	commonModels "code-common/backend/models"
	"errors"
	"fmt"
	"hash/fnv"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"gopkg.in/yaml.v3"
)

type FieldMappingConfig = commonModels.FieldMappingConfig
type OAuth2Config = commonModels.OAuth2Config
type DatabaseConfig = commonModels.DatabaseConfig

// ==============================================================================
// 1. 大模型算力供给层结构体 (LLM Compute Resources)
// ==============================================================================

// ResourceEndpointConfig 原生算力端点配置
type ResourceEndpointConfig struct {
	Name       string `yaml:"name" json:"name"`
	BaseURL    string `yaml:"base_url" json:"base_url"`
	APIKey     string `yaml:"api_key" json:"api_key"`
	Model      string `yaml:"model" json:"model"`
	Concurrent int    `yaml:"concurrent" json:"concurrent"`
}

// ComputeResourceConfig 算力节点实体定义
type ComputeResourceConfig struct {
	ID                      string                   `yaml:"id" json:"id"`
	Driver                  string                   `yaml:"driver" json:"driver"` // agy / opencode / claude / codex / native
	ResponseFormatJSON      bool                     `yaml:"response_format_json" json:"response_format_json"`
	EnableThinking          bool                     `yaml:"enable_thinking" json:"enable_thinking"`
	MaxTokens               int                      `yaml:"max_tokens" json:"max_tokens"`
	MaxRetries              int                      `yaml:"max_retries" json:"max_retries"`
	RetryBackoffMs          int                      `yaml:"retry_backoff_ms" json:"retry_backoff_ms"`
	AttemptTimeoutSeconds   int                      `yaml:"attempt_timeout_seconds" json:"attempt_timeout_seconds"`
	FirstByteTimeoutSeconds int                      `yaml:"first_byte_timeout_seconds" json:"first_byte_timeout_seconds"`
	IdleTimeoutSeconds      int                      `yaml:"idle_timeout_seconds" json:"idle_timeout_seconds"`
	MaxOutputBytes          int                      `yaml:"max_output_bytes" json:"max_output_bytes"`
	Model                   string                   `yaml:"model,omitempty" json:"model,omitempty"`
	Concurrent              int                      `yaml:"concurrent,omitempty" json:"concurrent,omitempty"`
	Endpoints               []ResourceEndpointConfig `yaml:"endpoints" json:"endpoints"`
}

// LLMConfig 大模型算力供给层配置
type LLMConfig struct {
	DefaultResource string                  `yaml:"default_resource" json:"default_resource"`
	DebugLogs       bool                    `yaml:"debug_logs" json:"debug_logs"`
	Resources       []ComputeResourceConfig `yaml:"resources" json:"resources"`
}

// ==============================================================================
// 2. 智能扫描引擎与任务调度结构体 (Scanner & Debate Pipeline Engine)
// ==============================================================================

// WorkHoursConfig 工作时间限流时段配置
type WorkHoursConfig struct {
	Enabled   bool    `yaml:"enabled" json:"enabled"`
	Workdays  []int   `yaml:"workdays" json:"workdays"`     // 1=周一, ..., 5=周五, 6=周六, 7=周日
	StartTime string  `yaml:"start_time" json:"start_time"` // "09:00"
	EndTime   string  `yaml:"end_time" json:"end_time"`     // "22:00"
	Scale     float64 `yaml:"scale" json:"scale"`           // 0.10 代表 10%
}

// AdaptiveThrottlingConfig 自适应探针流控配置
type AdaptiveThrottlingConfig struct {
	Enabled                  bool     `yaml:"enabled" json:"enabled"`
	ProbeURL                 string   `yaml:"probe_url" json:"probe_url"`
	IntervalSeconds          int      `yaml:"interval_seconds" json:"interval_seconds"`                     // 默认 5 秒
	TimeoutMs                int      `yaml:"timeout_ms" json:"timeout_ms"`                                 // 默认 1500 毫秒
	ActiveLowThreshold       int      `yaml:"active_low_threshold" json:"active_low_threshold"`             // 默认 15
	ActiveHighThreshold      int      `yaml:"active_high_threshold" json:"active_high_threshold"`           // 默认 20
	WaitingCriticalThreshold int      `yaml:"waiting_critical_threshold" json:"waiting_critical_threshold"` // 默认 3
	MinScale                 *float64 `yaml:"min_scale,omitempty" json:"min_scale,omitempty"`               // 默认 0.20，支持配置 0.00 在拥塞时完全暂停
	MaxScale                 float64  `yaml:"max_scale" json:"max_scale"`                                   // 默认 2.50
}

// Float64Ptr 辅助函数：将 float64 转换为指针
func Float64Ptr(v float64) *float64 {
	return &v
}

// BoolPtr 辅助函数：将 bool 转换为指针
func BoolPtr(v bool) *bool {
	return &v
}

func (c AdaptiveThrottlingConfig) GetIntervalSeconds() int {
	if c.IntervalSeconds > 0 {
		return c.IntervalSeconds
	}
	return 5
}

func (c AdaptiveThrottlingConfig) GetTimeoutMs() int {
	if c.TimeoutMs > 0 {
		return c.TimeoutMs
	}
	return 1500
}

func (c AdaptiveThrottlingConfig) GetActiveLowThreshold() int {
	if c.ActiveLowThreshold > 0 {
		return c.ActiveLowThreshold
	}
	return 15
}

func (c AdaptiveThrottlingConfig) GetActiveHighThreshold() int {
	if c.ActiveHighThreshold > 0 {
		return c.ActiveHighThreshold
	}
	return 20
}

func (c AdaptiveThrottlingConfig) GetWaitingCriticalThreshold() int {
	if c.WaitingCriticalThreshold > 0 {
		return c.WaitingCriticalThreshold
	}
	return 3
}

func (c AdaptiveThrottlingConfig) GetMinScale() float64 {
	if c.MinScale != nil && *c.MinScale >= 0 {
		return *c.MinScale
	}
	return 0.20
}

func (c AdaptiveThrottlingConfig) GetMaxScale() float64 {
	if c.MaxScale > 0 {
		return c.MaxScale
	}
	return 2.50
}

// ThrottlingConfig 全局流控策略
type ThrottlingConfig struct {
	WorkHours WorkHoursConfig          `yaml:"work_hours" json:"work_hours"`
	Adaptive  AdaptiveThrottlingConfig `yaml:"adaptive" json:"adaptive"`
}

// TierBindingConfig 阶梯绑定配置 (支持单一资源或多资源池化绑定)
type TierBindingConfig struct {
	Resource                string              `yaml:"resource" json:"resource"`
	Resources               []string            `yaml:"resources" json:"resources"`
	TimeoutSeconds          int                 `yaml:"timeout_seconds" json:"timeout_seconds"`
	AttemptTimeoutSeconds   int                 `yaml:"attempt_timeout_seconds" json:"attempt_timeout_seconds"`
	FirstByteTimeoutSeconds int                 `yaml:"first_byte_timeout_seconds" json:"first_byte_timeout_seconds"`
	IdleTimeoutSeconds      int                 `yaml:"idle_timeout_seconds" json:"idle_timeout_seconds"`
	MaxOutputBytes          int                 `yaml:"max_output_bytes" json:"max_output_bytes"`
	TimeoutRecovery         string              `yaml:"timeout_recovery" json:"timeout_recovery"`
	MaxSplitDepth           int                 `yaml:"max_split_depth" json:"max_split_depth"`
	Recovery                *TierRecoveryConfig `yaml:"recovery" json:"recovery,omitempty"`
}

// TierRecoveryConfig defines stage-level recovery budgets and error routing.
type TierRecoveryConfig struct {
	MaxTotalAttempts       int      `yaml:"max_total_attempts" json:"max_total_attempts"`
	MaxAttemptsPerResource int      `yaml:"max_attempts_per_resource" json:"max_attempts_per_resource"`
	MaxCandidateFailovers  int      `yaml:"max_candidate_failovers" json:"max_candidate_failovers"`
	RetryBackoffMs         int      `yaml:"retry_backoff_ms" json:"retry_backoff_ms"`
	MaxBackoffSeconds      int      `yaml:"max_backoff_seconds" json:"max_backoff_seconds"`
	SplitOn                []string `yaml:"split_on" json:"split_on"`
	RetryOn                []string `yaml:"retry_on" json:"retry_on"`
	CandidateFailoverOn    []string `yaml:"candidate_failover_on" json:"candidate_failover_on"`
	ContractRepairOn       []string `yaml:"contract_repair_on" json:"contract_repair_on"`
}

// GetResources 获取该阶段绑定的所有候选算力节点列表（兼容旧版单选与新版多选）
func (tb *TierBindingConfig) GetResources() []string {
	if len(tb.Resources) > 0 {
		return tb.Resources
	}
	if tb.Resource != "" {
		return []string{tb.Resource}
	}
	return nil
}

func (tb *TierBindingConfig) HasConfig() bool {
	return tb.Resource != "" || len(tb.Resources) > 0
}

// DebateTiersConfig 辩论阶梯流水线配置 (4 层组织映射 4 大角色，向前/后平滑兼容)
type DebateTiersConfig struct {
	Tier1Hunter     TierBindingConfig `yaml:"tier1_hunter" json:"tier1_hunter"`                             // Hunter 初筛角色
	Tier2Challenger TierBindingConfig `yaml:"tier2_challenger,omitempty" json:"tier2_challenger,omitempty"` // Challenger 辩护对抗角色
	Tier3Judge      TierBindingConfig `yaml:"tier3_judge,omitempty" json:"tier3_judge,omitempty"`           // Judge 终审法官角色
	Tier4Synthesis  TierBindingConfig `yaml:"tier4_synthesis,omitempty" json:"tier4_synthesis,omitempty"`   // Synthesis 全仓汇总角色
}

// DebateConfig 辩论流水线流控与阶梯配置
type DebateConfig struct {
	Enabled                    bool              `yaml:"enabled" json:"enabled"`
	FastPassEnabled            bool              `yaml:"fast_pass_enabled" json:"fast_pass_enabled"`
	MaxCandidatesPerChunk      int               `yaml:"max_candidates_per_chunk" json:"max_candidates_per_chunk"`
	StageTimeoutSeconds        int               `yaml:"stage_timeout_seconds" json:"stage_timeout_seconds"`
	LogRetentionDays           int               `yaml:"log_retention_days" json:"log_retention_days"`
	BackpressureThreshold      int               `yaml:"backpressure_threshold" json:"backpressure_threshold"`
	BackpressureTimeoutSeconds int               `yaml:"backpressure_timeout_seconds" json:"backpressure_timeout_seconds"`
	Tiers                      DebateTiersConfig `yaml:"tiers" json:"tiers"`
}

// ToolsConfig 微任务工具路由
type ToolsConfig struct {
	DefaultResource            string            `yaml:"default_resource" json:"default_resource"`
	FindingMatchTimeoutSeconds int               `yaml:"finding_match_timeout_seconds" json:"finding_match_timeout_seconds"`
	Overrides                  map[string]string `yaml:"overrides" json:"overrides"`
}

// AnalysisRetryConfig controls business-level retries around one generic
// analysis chunk/whole-repo invocation. Error classes match
// invoker.ErrorClass values, but models intentionally depends only on strings.
type AnalysisRetryConfig struct {
	MaxRetries        int      `yaml:"max_retries" json:"max_retries"`
	RetryBackoffMs    int      `yaml:"retry_backoff_ms" json:"retry_backoff_ms"`
	RetryableErrors   []string `yaml:"retryable_errors" json:"retryable_errors"`
	MaxBackoffSeconds int      `yaml:"max_backoff_seconds" json:"max_backoff_seconds"`
}

// ScannerConfig 智能扫描引擎与任务调度配置
type ScannerConfig struct {
	OutputFormat     string              `yaml:"output_format" json:"output_format"`
	WorkerCount      int                 `yaml:"worker_count" json:"worker_count"`
	ChunkConcurrency int                 `yaml:"chunk_concurrency" json:"chunk_concurrency"`
	MaxQueueSize     int                 `yaml:"max_queue_size" json:"max_queue_size"`
	MockOnMissingCLI *bool               `yaml:"mock_on_missing_cli" json:"mock_on_missing_cli"`
	Analysis         AnalysisRetryConfig `yaml:"analysis" json:"analysis"`
	Artifact         ArtifactGuardConfig `yaml:"artifact" json:"artifact"`
	Resume           ResumeConfig        `yaml:"resume" json:"resume"`
	Throttling       ThrottlingConfig    `yaml:"throttling" json:"throttling"`
	OpenCode         OpenCodeConfig      `yaml:"opencode" json:"opencode"`
	Debate           DebateConfig        `yaml:"debate" json:"debate"`
	Tools            ToolsConfig         `yaml:"tools" json:"tools"`
	Determinism      DeterminismConfig   `yaml:"determinism" json:"determinism"`
}

// ResumeConfig controls scan resumption policy.
type ResumeConfig struct{}

// ArtifactGuardConfig controls deterministic normalization and bounded recovery
// for AI scanner artifacts.
type ArtifactGuardConfig struct {
	NormalizationEnabled         *bool   `yaml:"normalization_enabled" json:"normalization_enabled"`
	MaxSchemaRepairAttempts      int     `yaml:"max_schema_repair_attempts" json:"max_schema_repair_attempts"`
	SchemaRepairTimeoutSeconds   int     `yaml:"schema_repair_timeout_seconds" json:"schema_repair_timeout_seconds"`
	SchemaRepairResource         string  `yaml:"schema_repair_resource" json:"schema_repair_resource"`
	AllowCandidateSalvage        *bool   `yaml:"allow_candidate_salvage" json:"allow_candidate_salvage"`
	MaxQuarantinedCandidateRatio float64 `yaml:"max_quarantined_candidate_ratio" json:"max_quarantined_candidate_ratio"`
	CategoryRepairEnabled        *bool   `yaml:"category_repair_enabled" json:"category_repair_enabled"`
	CategoryRepairResource       string  `yaml:"category_repair_resource" json:"category_repair_resource"`
	CategoryRepairTimeoutSeconds int     `yaml:"category_repair_timeout_seconds" json:"category_repair_timeout_seconds"`
	CategoryRepairMaxCandidates  int     `yaml:"category_repair_max_candidates" json:"category_repair_max_candidates"`
}

func (c Config) ArtifactGuardEnabled() bool {
	return c.Scanner.Artifact.NormalizationEnabled == nil || *c.Scanner.Artifact.NormalizationEnabled
}

func (c Config) MaxSchemaRepairAttempts() int {
	if value := c.Scanner.Artifact.MaxSchemaRepairAttempts; value > 0 {
		return value
	}
	return 2
}

func (c Config) SchemaRepairTimeoutSeconds() int {
	if value := c.Scanner.Artifact.SchemaRepairTimeoutSeconds; value > 0 {
		return value
	}
	return 600
}

func (c Config) SchemaRepairResource() string {
	if value := strings.TrimSpace(c.Scanner.Artifact.SchemaRepairResource); value != "" {
		return value
	}
	return "native"
}

func (c Config) FindingMatchTimeoutSeconds() int {
	if value := c.Scanner.Tools.FindingMatchTimeoutSeconds; value > 0 {
		return value
	}
	return 600
}

func isBuiltinDriver(driver string) bool {
	switch driver {
	case "agy", "opencode", "claude", "codex", "native":
		return true
	default:
		return false
	}
}

// ToolResource 根据工具名称（如 "repair_json", "finding_match", "feedback_extraction"）解析绑定的算力资源
func (c Config) ToolResource(toolName string) string {
	comp := GetComputeConfig()
	resolved := ""
	if c.Scanner.Tools.Overrides != nil {
		if res, ok := c.Scanner.Tools.Overrides[toolName]; ok && strings.TrimSpace(res) != "" {
			resolved = strings.TrimSpace(res)
		}
	}
	if resolved == "" && toolName == "repair_json" && strings.TrimSpace(c.Scanner.Artifact.SchemaRepairResource) != "" {
		resolved = strings.TrimSpace(c.Scanner.Artifact.SchemaRepairResource)
	}
	if resolved == "" && strings.TrimSpace(c.Scanner.Tools.DefaultResource) != "" {
		resolved = strings.TrimSpace(c.Scanner.Tools.DefaultResource)
	}
	if resolved == "" && strings.TrimSpace(comp.LLM.DefaultResource) != "" {
		resolved = strings.TrimSpace(comp.LLM.DefaultResource)
	}
	if resolved == "" && strings.TrimSpace(c.LLM.DefaultResource) != "" {
		resolved = strings.TrimSpace(c.LLM.DefaultResource)
	}
	if resolved == "" {
		resolved = "native"
	}

	// 跨轨静态工具引用保护：若 YAML 静态指定的节点 ID 既不是内置驱动，
	// 且在当前动态 LLM.Resources 中不存在（已被删除或重命名），
	// 则平滑回退至 DefaultResource（若仍悬空则最终兜底 "native"），避免微任务因悬空 ID 硬崩溃。
	if !isBuiltinDriver(resolved) && comp.LLM.FindResource(resolved) == nil {
		defaultRes := strings.TrimSpace(comp.LLM.DefaultResource)
		if defaultRes != "" && (isBuiltinDriver(defaultRes) || comp.LLM.FindResource(defaultRes) != nil) {
			return defaultRes
		}
		if staticDefault := strings.TrimSpace(c.LLM.DefaultResource); staticDefault != "" && (isBuiltinDriver(staticDefault) || comp.LLM.FindResource(staticDefault) != nil) {
			return staticDefault
		}
		return "native"
	}
	return resolved
}

// AssessmentJSONSchemaMode 统一约束 Specialized Assessment 输出格式，系统固化采用 auto 模式，
// 下发结构化 JSON Schema 并在模型不支持时由 NativeInvoker 自适应降级为 json_object，无需外部配置。
func (c Config) AssessmentJSONSchemaMode() string {
	return "auto"
}

func (c Config) AllowCandidateSalvage() bool {
	return c.Scanner.Artifact.AllowCandidateSalvage == nil || *c.Scanner.Artifact.AllowCandidateSalvage
}

func (c Config) MaxQuarantinedCandidateRatio() float64 {
	if value := c.Scanner.Artifact.MaxQuarantinedCandidateRatio; value > 0 {
		return value
	}
	return 0.5
}

func (c Config) CategoryRepairEnabled() bool {
	return c.Scanner.Artifact.CategoryRepairEnabled == nil || *c.Scanner.Artifact.CategoryRepairEnabled
}

func (c Config) CategoryRepairResource() string {
	if value := strings.TrimSpace(c.Scanner.Artifact.CategoryRepairResource); value != "" {
		return value
	}
	return c.SchemaRepairResource()
}

func (c Config) CategoryRepairTimeoutSeconds() int {
	if value := c.Scanner.Artifact.CategoryRepairTimeoutSeconds; value > 0 {
		return value
	}
	return 60
}

func (c Config) CategoryRepairMaxCandidates() int {
	if value := c.Scanner.Artifact.CategoryRepairMaxCandidates; value > 0 {
		return value
	}
	return 20
}

// GetChunkConcurrency 返回单个扫描任务内的语义分片并发数。
func (c Config) GetChunkConcurrency() int {
	if c.Scanner.ChunkConcurrency > 0 {
		return c.Scanner.ChunkConcurrency
	}
	return 6
}

// NormalizeDefaults 填充历史动态配置缺失的调度与阶梯超时字段。
func (s *ScannerConfig) NormalizeDefaults() {
	if s.ChunkConcurrency <= 0 {
		s.ChunkConcurrency = 6
	}
	for key, tier := range map[string]*TierBindingConfig{
		"tier1_hunter":     &s.Debate.Tiers.Tier1Hunter,
		"tier2_challenger": &s.Debate.Tiers.Tier2Challenger,
		"tier3_judge":      &s.Debate.Tiers.Tier3Judge,
		"tier4_synthesis":  &s.Debate.Tiers.Tier4Synthesis,
	} {
		if tier.TimeoutSeconds <= 0 {
			tier.TimeoutSeconds = 1800
		}
		if tier.AttemptTimeoutSeconds <= 0 {
			tier.AttemptTimeoutSeconds = 900
			if tier.AttemptTimeoutSeconds > tier.TimeoutSeconds {
				tier.AttemptTimeoutSeconds = tier.TimeoutSeconds
			}
		}
		if tier.Recovery == nil {
			tier.Recovery = &TierRecoveryConfig{
				MaxTotalAttempts:       2,
				MaxAttemptsPerResource: 2,
				MaxCandidateFailovers:  0,
			}
		}
		if key == "tier1_hunter" && tier.IdleTimeoutSeconds <= 0 {
			tier.IdleTimeoutSeconds = 600
		}
		if key == "tier2_challenger" || key == "tier4_synthesis" {
			if tier.FirstByteTimeoutSeconds <= 0 {
				tier.FirstByteTimeoutSeconds = 180
			}
			if tier.IdleTimeoutSeconds <= 0 {
				tier.IdleTimeoutSeconds = 300
			}
		}
	}
	if s.Analysis.MaxRetries <= 0 {
		s.Analysis.MaxRetries = 3
	}
	if s.Analysis.RetryBackoffMs <= 0 {
		s.Analysis.RetryBackoffMs = 2000
	}
	if s.Analysis.MaxBackoffSeconds <= 0 {
		s.Analysis.MaxBackoffSeconds = 30
	}
	if len(s.Analysis.RetryableErrors) == 0 {
		s.Analysis.RetryableErrors = []string{"rate_limited", "network_transient", "unknown"}
	}
	if s.Artifact.MaxSchemaRepairAttempts <= 0 {
		s.Artifact.MaxSchemaRepairAttempts = 2
	}
	if s.Artifact.SchemaRepairTimeoutSeconds <= 0 {
		s.Artifact.SchemaRepairTimeoutSeconds = 600
	}
	if s.Artifact.SchemaRepairResource == "" {
		s.Artifact.SchemaRepairResource = "native"
	}
	if s.Artifact.CategoryRepairResource == "" {
		s.Artifact.CategoryRepairResource = s.Artifact.SchemaRepairResource
	}
	if s.Artifact.MaxQuarantinedCandidateRatio <= 0 {
		s.Artifact.MaxQuarantinedCandidateRatio = 0.5
	}
	if s.Artifact.CategoryRepairTimeoutSeconds <= 0 {
		s.Artifact.CategoryRepairTimeoutSeconds = 60
	}
	if s.Artifact.CategoryRepairMaxCandidates <= 0 {
		s.Artifact.CategoryRepairMaxCandidates = 20
	}
}

// ValidateTierBindings 校验各阶梯绑定与流水线架构强制的引擎类型一致。
func ValidateTierBindings(llm *LLMConfig, scanner *ScannerConfig) error {
	comp := DynamicComputeConfig{
		LLM:         *llm,
		Tiers:       scanner.Debate.Tiers,
		WorkerCount: scanner.WorkerCount,
	}
	return ValidateComputeConfig(&comp, nil)
}

// ValidateComputeConfig 强约束校验算力配置有效性与流水线引擎类型一致性。
func ValidateComputeConfig(compute *DynamicComputeConfig, static *Config) error {
	if compute == nil {
		return errors.New("算力配置不能为空")
	}

	// 1. 默认资源合法性校验
	defaultRes := strings.TrimSpace(compute.LLM.DefaultResource)
	if defaultRes != "" && !isBuiltinDriver(defaultRes) && compute.LLM.FindResource(defaultRes) == nil {
		return fmt.Errorf("llm.default_resource %q 不存在于已配置的算力资源列表中", defaultRes)
	}

	// 校验 Native 节点至少包含 1 个有效 Endpoint
	for _, res := range compute.LLM.Resources {
		if res.Driver == "native" {
			if len(res.Endpoints) == 0 {
				return fmt.Errorf("native 算力节点 %q 必须至少配置 1 个有效 Endpoint", res.ID)
			}
			for _, ep := range res.Endpoints {
				if strings.TrimSpace(ep.BaseURL) == "" {
					return fmt.Errorf("native 算力节点 %q 端点 %q 的 base_url 不能为空", res.ID, ep.Name)
				}
			}
		}
	}

	// 2. 阶梯引擎类型强约束
	tiers := map[string]struct {
		Binding      *TierBindingConfig
		AllowedThick bool
		RoleTitle    string
	}{
		"tier1_hunter":     {Binding: &compute.Tiers.Tier1Hunter, AllowedThick: true, RoleTitle: "Tier 1 Hunter"},
		"tier2_challenger": {Binding: &compute.Tiers.Tier2Challenger, AllowedThick: false, RoleTitle: "Tier 2 Challenger"},
		"tier3_judge":      {Binding: &compute.Tiers.Tier3Judge, AllowedThick: true, RoleTitle: "Tier 3 Judge"},
		"tier4_synthesis":  {Binding: &compute.Tiers.Tier4Synthesis, AllowedThick: false, RoleTitle: "Tier 4 Synthesis"},
	}

	for _, tier := range tiers {
		resources := tier.Binding.GetResources()
		if len(resources) == 0 {
			continue
		}
		for _, resourceID := range resources {
			resource := compute.LLM.FindResource(resourceID)
			if resource == nil {
				if !isBuiltinDriver(resourceID) {
					return fmt.Errorf("%s 绑定的算力节点 %q 不存在", tier.RoleTitle, resourceID)
				}
				isNative := resourceID == "native"
				if isNative == tier.AllowedThick {
					expectedType := "Thick Agent"
					if !tier.AllowedThick {
						expectedType = "Native LLM"
					}
					return fmt.Errorf("%s 仅允许绑定 %s 节点，禁止绑定 %q", tier.RoleTitle, expectedType, resourceID)
				}
			} else {
				isNative := resource.Driver == "native"
				if isNative == tier.AllowedThick {
					expectedType := "Thick Agent"
					if !tier.AllowedThick {
						expectedType = "Native LLM"
					}
					return fmt.Errorf("%s 仅允许绑定 %s 节点，禁止绑定 %q", tier.RoleTitle, expectedType, resourceID)
				}
			}
		}
		if tier.Binding.AttemptTimeoutSeconds > tier.Binding.TimeoutSeconds {
			return fmt.Errorf("%s 的单次 AI 调用超时不能大于阶段总预算", tier.RoleTitle)
		}
	}

	return nil
}

// OpenCodeConfig contains driver-specific thick-agent recovery policy.
type OpenCodeConfig struct {
	Continuation OpenCodeContinuationConfig `yaml:"continuation" json:"continuation"`
}

// OpenCodeContinuationConfig controls one in-session recovery attempt.
type OpenCodeContinuationConfig struct {
	// Enabled defaults to true. A pointer is used so an explicit false can
	// disable the feature without accidentally enabling it during config load.
	Enabled    *bool `yaml:"enabled" json:"enabled"`
	MaxSeconds int   `yaml:"max_seconds" json:"max_seconds"`
}

// OpenCodeContinuationEnabled reports whether session continuation is enabled.
func (c Config) OpenCodeContinuationEnabled() bool {
	return c.Scanner.OpenCode.Continuation.Enabled == nil || *c.Scanner.OpenCode.Continuation.Enabled
}

// OpenCodeContinuationMaxSeconds returns the bounded retry budget.
func (c Config) OpenCodeContinuationMaxSeconds() int {
	if c.Scanner.OpenCode.Continuation.MaxSeconds <= 0 {
		return 600
	}
	return c.Scanner.OpenCode.Continuation.MaxSeconds
}

// GetAnalysisRetryConfig returns effective retry settings. The default base
// produces 2s/4s/8s exponential backoff and preserves three business retries.
func (c Config) GetAnalysisRetryConfig() AnalysisRetryConfig {
	config := c.Scanner.Analysis
	if config.MaxRetries <= 0 {
		config.MaxRetries = 3
	}
	if config.RetryBackoffMs <= 0 {
		config.RetryBackoffMs = 2000
	}
	if config.MaxBackoffSeconds <= 0 {
		config.MaxBackoffSeconds = 30
	}
	if len(config.RetryableErrors) == 0 {
		config.RetryableErrors = []string{"rate_limited", "network_transient", "unknown"}
	}
	return config
}

type DeterminismConfig struct {
	Enabled     bool    `yaml:"enabled" json:"enabled"`
	Temperature float64 `yaml:"temperature" json:"temperature"`
	// BindModelPerTask 保留配置结构与前端设置页契约兼容（当前通过 engine_config_hash 与单模型固定配置保证任务级一致性）
	BindModelPerTask bool   `yaml:"bind_model_per_task" json:"bind_model_per_task"`
	PreferSeed       bool   `yaml:"prefer_seed" json:"prefer_seed"`
	SeedPolicy       string `yaml:"seed_policy" json:"seed_policy"`
}

// DeterministicTemperature returns an optional request-level override.
func (c Config) DeterministicTemperature() *float64 {
	if !c.Scanner.Determinism.Enabled {
		return nil
	}
	value := c.Scanner.Determinism.Temperature
	return &value
}

// DeterministicSeed returns an optional deterministic integer seed when determinism and prefer_seed are enabled.
func (c Config) DeterministicSeed(material string) *int64 {
	if !c.Scanner.Determinism.Enabled || !c.Scanner.Determinism.PreferSeed {
		return nil
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(strings.TrimSpace(c.Scanner.Determinism.SeedPolicy) + "|" + material))
	seed := int64(h.Sum32() & 0x7fffffff)
	if seed == 0 {
		seed = 1
	}
	return &seed
}

// ==============================================================================
// 3. 企业治理与通知配置 (Governance & Notification)
// ==============================================================================

// GovernancePolicyConfig 企业治理策略定义 (升级自原 GovernanceSystemConfig)
type GovernancePolicyConfig struct {
	Identity                      IdentityConfig        `yaml:"identity" json:"identity"`
	Arbitration                   ArbitrationConfig     `yaml:"arbitration" json:"arbitration"`
	Lifecycle                     LifecyclePolicyConfig `yaml:"lifecycle" json:"lifecycle"`
	CategoryRegressionBatchSize   int                   `yaml:"category_regression_batch_size" json:"category_regression_batch_size"`
	CategoryRegressionMaxFailures int                   `yaml:"category_regression_max_failures" json:"category_regression_max_failures"`
}

// NormalizeDefaults 填充治理策略默认值
func (g *GovernancePolicyConfig) NormalizeDefaults() {
	if g.Identity.AlgorithmVersion == "" {
		g.Identity.AlgorithmVersion = "v1"
	}
	if g.Identity.MaxCandidatesPerObservation <= 0 {
		g.Identity.MaxCandidatesPerObservation = 64
	}
	if g.Identity.MaxCandidateEdgesPerReport <= 0 {
		g.Identity.MaxCandidateEdgesPerReport = 20000
	}
	if g.Identity.MaxAIAssignmentWidth <= 0 {
		g.Identity.MaxAIAssignmentWidth = 16
	}
	if g.Identity.StrongSameThreshold <= 0 {
		g.Identity.StrongSameThreshold = 0.90
	}
	if g.Identity.AssignBand <= 0 {
		g.Identity.AssignBand = 0.65
	}
	if g.Identity.RejectBelow <= 0 {
		g.Identity.RejectBelow = 0.45
	}
	if g.Identity.AutoResolveGrayZone == nil {
		enabled := true
		g.Identity.AutoResolveGrayZone = &enabled
	}
	if g.Identity.AIArbitrationConfidence <= 0 {
		g.Identity.AIArbitrationConfidence = 0.70
	}
	if g.Identity.GrayZoneFallbackMergeScore <= 0 {
		g.Identity.GrayZoneFallbackMergeScore = 0.60
	}
	if g.Arbitration.Enabled == nil {
		enabled := true
		g.Arbitration.Enabled = &enabled
	}
	if g.Arbitration.MaxCallsPerReport <= 0 {
		g.Arbitration.MaxCallsPerReport = 20
	}
	if g.Arbitration.ContextLines <= 0 {
		g.Arbitration.ContextLines = 8
	}
	if g.Arbitration.TimeoutSeconds <= 0 {
		g.Arbitration.TimeoutSeconds = 30
	}
	if len(g.Lifecycle.HighRiskSeverities) == 0 {
		g.Lifecycle.HighRiskSeverities = []string{"致命", "严重"}
	}
	if g.Lifecycle.ResolvedRounds <= 0 {
		g.Lifecycle.ResolvedRounds = 2
	}
	if g.Lifecycle.DormantThreshold <= 0 {
		g.Lifecycle.DormantThreshold = 2
	}
	if g.Lifecycle.ObsoleteAfterDormant <= 0 {
		g.Lifecycle.ObsoleteAfterDormant = 8
	}
	if g.CategoryRegressionBatchSize <= 0 {
		g.CategoryRegressionBatchSize = 50
	}
	if g.CategoryRegressionMaxFailures <= 0 {
		g.CategoryRegressionMaxFailures = 5
	}
	if g.Lifecycle.RequireCoverage == nil {
		enabled := true
		g.Lifecycle.RequireCoverage = &enabled
	}
	if g.Lifecycle.RequireChange == nil {
		enabled := true
		g.Lifecycle.RequireChange = &enabled
	}
	if g.Lifecycle.AutoResolveMissing == nil {
		enabled := true
		g.Lifecycle.AutoResolveMissing = &enabled
	}
	if g.Lifecycle.OnlyAdvanceOnDefaultBranch == nil {
		enabled := true
		g.Lifecycle.OnlyAdvanceOnDefaultBranch = &enabled
	}

	// RFC-006 阈值单调性与最低召回预算自愈守卫：
	// 1. 单个观测点候选预算低于 16 会在高密度缺陷文件发生截断，自动兜底至 64；
	// 2. AssignBand 语义为“直接关联确认最低置信度下限”，须满足 StrongSameThreshold >= AssignBand >= RejectBelow；
	//    若检测到 AssignBand < RejectBelow（如历史误填带宽偏移量 0.12），按 StrongSameThreshold - AssignBand 换算并保底 0.75。
	if g.Identity.MaxCandidatesPerObservation < 16 {
		log.Printf("[GovernanceConfig] 检测到 max_candidates_per_observation=%d 过小，自动自愈为 64", g.Identity.MaxCandidatesPerObservation)
		g.Identity.MaxCandidatesPerObservation = 64
	}
	if g.Identity.StrongSameThreshold > 1.0 {
		g.Identity.StrongSameThreshold = 1.0
	}
	if g.Identity.RejectBelow > g.Identity.StrongSameThreshold {
		log.Printf("[GovernanceConfig] 检测到 reject_below=%.2f 高于 strong_same_threshold=%.2f，自动钳位至 %.2f",
			g.Identity.RejectBelow, g.Identity.StrongSameThreshold, g.Identity.StrongSameThreshold)
		g.Identity.RejectBelow = g.Identity.StrongSameThreshold
	}
	if g.Identity.AssignBand < g.Identity.RejectBelow {
		converted := g.Identity.StrongSameThreshold - g.Identity.AssignBand
		if converted < 0.75 {
			converted = 0.75
		}
		if converted > g.Identity.StrongSameThreshold {
			converted = g.Identity.StrongSameThreshold
		}
		log.Printf("[GovernanceConfig] 检测到 assign_band=%.2f < reject_below=%.2f（疑似误填偏移量），自动修正为 %.2f",
			g.Identity.AssignBand, g.Identity.RejectBelow, converted)
		g.Identity.AssignBand = converted
	} else if g.Identity.AssignBand > g.Identity.StrongSameThreshold {
		g.Identity.AssignBand = g.Identity.StrongSameThreshold
	}
}

type IdentityConfig struct {
	AlgorithmVersion            string  `yaml:"algorithm_version" json:"algorithm_version"`
	MaxCandidatesPerObservation int     `yaml:"max_candidates_per_observation" json:"max_candidates_per_observation"`
	MaxCandidateEdgesPerReport  int     `yaml:"max_candidate_edges_per_report" json:"max_candidate_edges_per_report"`
	MaxAIAssignmentWidth        int     `yaml:"max_assignment_width" json:"max_assignment_width"`
	StrongSameThreshold         float64 `yaml:"strong_same_threshold" json:"strong_same_threshold"`
	// AssignBand 直接关联确认最低置信度下限（非偏移带宽），必须满足 StrongSameThreshold >= AssignBand >= RejectBelow。
	AssignBand                 float64 `yaml:"assign_band" json:"assign_band"`
	RejectBelow                float64 `yaml:"reject_below" json:"reject_below"`
	AutoResolveGrayZone        *bool   `yaml:"auto_resolve_gray_zone" json:"auto_resolve_gray_zone"`
	AIArbitrationConfidence    float64 `yaml:"ai_arbitration_confidence" json:"ai_arbitration_confidence"`
	GrayZoneFallbackMergeScore float64 `yaml:"gray_zone_fallback_merge_score" json:"gray_zone_fallback_merge_score"`
}

type ArbitrationConfig struct {
	Enabled           *bool `yaml:"enabled" json:"enabled"`
	MaxCallsPerReport int   `yaml:"max_calls_per_report" json:"max_calls_per_report"`
	ContextLines      int   `yaml:"context_lines" json:"context_lines"`
	TimeoutSeconds    int   `yaml:"timeout_seconds" json:"timeout_seconds"`
}

func (c Config) ArbitrationEnabled() bool {
	return c.Governance.Arbitration.Enabled == nil || *c.Governance.Arbitration.Enabled
}

func (c Config) GrayZoneAutoResolveEnabled() bool {
	return c.Governance.Identity.AutoResolveGrayZone == nil || *c.Governance.Identity.AutoResolveGrayZone
}

type LifecyclePolicyConfig struct {
	HighRiskSeverities         []string `yaml:"high_risk_severities" json:"high_risk_severities"`
	ResolvedRounds             int      `yaml:"resolved_rounds" json:"resolved_rounds"`
	DormantThreshold           int      `yaml:"dormant_rounds" json:"dormant_rounds"`
	ObsoleteAfterDormant       int      `yaml:"obsolete_after_dormant_rounds" json:"obsolete_after_dormant_rounds"`
	RequireCoverage            *bool    `yaml:"require_coverage" json:"require_coverage"`
	RequireChange              *bool    `yaml:"require_change" json:"require_change"`
	AutoResolveMissing         *bool    `yaml:"auto_resolve_missing" json:"auto_resolve_missing"`
	OnlyAdvanceOnDefaultBranch *bool    `yaml:"only_advance_on_default_branch" json:"only_advance_on_default_branch"`
}

func (c LifecyclePolicyConfig) RequireCoverageEnabled() bool {
	return c.RequireCoverage == nil || *c.RequireCoverage
}

func (c LifecyclePolicyConfig) RequireChangeEnabled() bool {
	return c.RequireChange == nil || *c.RequireChange
}

func (c LifecyclePolicyConfig) AutoResolveMissingEnabled() bool {
	return c.AutoResolveMissing == nil || *c.AutoResolveMissing
}

func (c LifecyclePolicyConfig) OnlyAdvanceOnDefaultBranchEnabled() bool {
	return c.OnlyAdvanceOnDefaultBranch == nil || *c.OnlyAdvanceOnDefaultBranch
}

// NotificationConfig 通知配置
type NotificationConfig struct {
	Webhook string `yaml:"webhook" json:"webhook"`
}

// RetentionConfig 台账快照生命周期与稀疏存储配置（08号设计 §6.1）
type RetentionConfig struct {
	// 缺陷台账历史快照保留天数（默认 30 天）
	LedgerRetentionDays int `yaml:"ledger_retention_days" json:"ledger_retention_days"`
	// 失败/跳过/异常中断任务明细保留天数（默认 7 天）
	NonSuccessRetentionDays int `yaml:"non_success_retention_days" json:"non_success_retention_days"`
	// 同一代码仓保留的最新完整扫描快照数（默认 10 轮，防止低频扫描仓基线丢失）
	MaxRetainedScansPerRepo int `yaml:"max_retained_scans_per_repo" json:"max_retained_scans_per_repo"`
	// 智能体辩论轨迹 DB 记录保留天数（默认 30 天）
	DebateLogRetentionDays int `yaml:"debate_log_retention_days" json:"debate_log_retention_days"`
	// 覆盖明细是否启用稀疏存储（默认 true，推荐开启）
	EnableSparseScope *bool `yaml:"enable_sparse_scope" json:"enable_sparse_scope"`
	// 覆盖清单全量压缩产物存储目录（已废弃：现统一收敛于各报告专属目录）
	ScopeManifestDir string `yaml:"scope_manifest_dir,omitempty" json:"scope_manifest_dir,omitempty"`
}

func (c RetentionConfig) EnableSparseScopeEnabled() bool {
	return c.EnableSparseScope == nil || *c.EnableSparseScope
}

// NormalizeRetentionDefaults 填充保留策略默认值
func (c *RetentionConfig) NormalizeRetentionDefaults() {
	if c.LedgerRetentionDays <= 0 {
		c.LedgerRetentionDays = 30
	}
	if c.NonSuccessRetentionDays <= 0 {
		c.NonSuccessRetentionDays = 7
	}
	if c.MaxRetainedScansPerRepo <= 0 {
		c.MaxRetainedScansPerRepo = 10
	}
	if c.DebateLogRetentionDays <= 0 {
		c.DebateLogRetentionDays = 30
	}
	if c.EnableSparseScope == nil {
		// 若 YAML 中未显式设置，默认开启稀疏存储
		enabled := true
		c.EnableSparseScope = &enabled
	}
}

// AIFixConfig contains the cross-system integration with Shield-Fix.
type AIFixConfig struct {
	FixURL        string `yaml:"fix_url" json:"-"`
	ContextToken  string `yaml:"context_token" json:"-"`
	ReportBaseURL string `yaml:"report_base_url" json:"-"`
}

// Validate checks only operator-facing URL configuration; the token is not
// included in validation errors.
func (c *AIFixConfig) Validate() error {
	if strings.TrimSpace(c.FixURL) == "" {
		return errors.New("fix_url is required")
	}
	parsed, err := url.Parse(c.FixURL)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.Fragment != "" {
		return errors.New("fix_url must be an absolute HTTPS URL")
	}
	if strings.Count(c.FixURL, "{defect_id}") != 1 {
		return errors.New("fix_url must contain exactly one {defect_id} placeholder")
	}
	return nil
}

// ServerConfig HTTP 服务配置
type ServerConfig struct {
	Port              string        `yaml:"port" json:"port"`
	DataDir           string        `yaml:"data_dir" json:"data_dir"`
	GinLog            bool          `yaml:"gin_log" json:"gin_log"`
	ReadTimeout       time.Duration `yaml:"read_timeout" json:"read_timeout"`
	ReadHeaderTimeout time.Duration `yaml:"read_header_timeout" json:"read_header_timeout"`
	WriteTimeout      time.Duration `yaml:"write_timeout" json:"write_timeout"`
	IdleTimeout       time.Duration `yaml:"idle_timeout" json:"idle_timeout"`
	MaxHeaderBytes    int           `yaml:"max_header_bytes" json:"max_header_bytes"`
	ExternalURL       string        `yaml:"external_url" json:"external_url"`
}

// AuthConfig 认证配置
type AuthConfig struct {
	StandaloneMode       bool         `yaml:"standalone_mode" json:"standalone_mode"`
	JWTSecret            string       `yaml:"jwt_secret" json:"jwt_secret"`
	PasswordLoginEnabled bool         `yaml:"password_login_enabled" json:"password_login_enabled"`
	OAuth2               OAuth2Config `yaml:"oauth2" json:"oauth2"`
}

// TierConfig 单个阶梯模型的资源配置
type TierConfig struct {
	Backend                 string             `yaml:"backend" json:"backend"`
	Model                   string             `yaml:"model" json:"model"`
	Temperature             float64            `yaml:"temperature" json:"temperature"`
	Concurrent              int                `yaml:"concurrent" json:"concurrent"`
	TimeoutSeconds          int                `yaml:"timeout_seconds" json:"timeout_seconds"`
	AttemptTimeoutSeconds   int                `yaml:"attempt_timeout_seconds" json:"attempt_timeout_seconds"`
	FirstByteTimeoutSeconds int                `yaml:"first_byte_timeout_seconds" json:"first_byte_timeout_seconds"`
	IdleTimeoutSeconds      int                `yaml:"idle_timeout_seconds" json:"idle_timeout_seconds"`
	MaxOutputBytes          int                `yaml:"max_output_bytes" json:"max_output_bytes"`
	TimeoutRecovery         string             `yaml:"timeout_recovery" json:"timeout_recovery"`
	MaxSplitDepth           int                `yaml:"max_split_depth" json:"max_split_depth"`
	Recovery                TierRecoveryConfig `yaml:"recovery" json:"recovery"`
	ResourceID              string             `yaml:"resource_id" json:"resource_id"`
}

// ==============================================================================
// 5. 全局配置聚合单例 (Config)
// ==============================================================================

type Config struct {
	Server  ServerConfig `yaml:"server" json:"server"`
	Storage struct {
		Root string `yaml:"root" json:"root"`
	} `yaml:"storage" json:"storage"`
	Database     DatabaseConfig         `yaml:"database" json:"database"`
	Auth         AuthConfig             `yaml:"auth" json:"auth"`
	LLM          LLMConfig              `yaml:"llm" json:"llm"`
	Scanner      ScannerConfig          `yaml:"scanner" json:"scanner"`
	Governance   GovernancePolicyConfig `yaml:"governance" json:"governance"`
	Notification NotificationConfig     `yaml:"notification" json:"notification"`
	AIFix        AIFixConfig            `yaml:"ai_fix" json:"-"`
	Retention    RetentionConfig        `yaml:"retention" json:"retention"`
}

// DynamicComputeConfig 动态算力配置实体 (独立收敛为单一权威实体，Category = "compute")
type DynamicComputeConfig struct {
	LLM         LLMConfig         `yaml:"llm" json:"llm"`                   // 算力供给节点与 Native 集群端点
	Tiers       DebateTiersConfig `yaml:"tiers" json:"tiers"`               // Tier 1~4 同类型多节点池化绑定与超时预算
	WorkerCount int               `yaml:"worker_count" json:"worker_count"` // 全局扫描任务并发工作池大小 (支持热扩缩容)
}

var computeSnapshot atomic.Pointer[DynamicComputeConfig]

func init() {
	empty := DynamicComputeConfig{}
	computeSnapshot.Store(&empty)
}

// GetComputeConfig 获取当前动态算力配置快照 (线程安全只读视图)
func GetComputeConfig() DynamicComputeConfig {
	ptr := computeSnapshot.Load()
	if ptr == nil {
		return DynamicComputeConfig{}
	}
	return *ptr
}

// mergeStaticTierPreservingDynamic 合并静态 YAML 的超时/重试策略与动态算力节点绑定及预算
func mergeStaticTierPreservingDynamic(staticTier *TierBindingConfig, dynamicTier *TierBindingConfig) {
	if staticTier == nil || dynamicTier == nil {
		return
	}
	// 动态热字段：优先使用 dynamicTier (来自 UI 或 DB 快照)
	if dynamicTier.Resource != "" {
		staticTier.Resource = dynamicTier.Resource
	}
	if len(dynamicTier.Resources) > 0 {
		staticTier.Resources = dynamicTier.Resources
	}
	if dynamicTier.TimeoutSeconds > 0 {
		staticTier.TimeoutSeconds = dynamicTier.TimeoutSeconds
	}
	if dynamicTier.AttemptTimeoutSeconds > 0 {
		staticTier.AttemptTimeoutSeconds = dynamicTier.AttemptTimeoutSeconds
	}

	// 静态冷字段：若 staticTier (来自 config.yaml) 已显式配置，保持其真值并同步至 dynamicTier
	if staticTier.IdleTimeoutSeconds > 0 {
		dynamicTier.IdleTimeoutSeconds = staticTier.IdleTimeoutSeconds
	}
	if staticTier.FirstByteTimeoutSeconds > 0 {
		dynamicTier.FirstByteTimeoutSeconds = staticTier.FirstByteTimeoutSeconds
	}
	if staticTier.MaxOutputBytes > 0 {
		dynamicTier.MaxOutputBytes = staticTier.MaxOutputBytes
	}
	if staticTier.TimeoutRecovery != "" {
		dynamicTier.TimeoutRecovery = staticTier.TimeoutRecovery
	}
	if staticTier.MaxSplitDepth > 0 {
		dynamicTier.MaxSplitDepth = staticTier.MaxSplitDepth
	}
	if staticTier.Recovery != nil {
		dynamicTier.Recovery = staticTier.Recovery
	}
	// 最终 staticTier 保持与 dynamicTier 完整一致
	*staticTier = *dynamicTier
}

// ApplyDynamicComputeConfig 原子更新运行时动态算力配置快照并同步回 AppConfig
func ApplyDynamicComputeConfig(next DynamicComputeConfig) {
	NormalizeComputeDefaults(&next)

	// 保护来自 config.yaml 的静态冷配置，防止被 DB compute 快照反向覆写
	staticDebugLogs := AppConfig.LLM.DebugLogs
	if staticDebugLogs {
		next.LLM.DebugLogs = true
	}

	mergeStaticTierPreservingDynamic(&AppConfig.Scanner.Debate.Tiers.Tier1Hunter, &next.Tiers.Tier1Hunter)
	mergeStaticTierPreservingDynamic(&AppConfig.Scanner.Debate.Tiers.Tier2Challenger, &next.Tiers.Tier2Challenger)
	mergeStaticTierPreservingDynamic(&AppConfig.Scanner.Debate.Tiers.Tier3Judge, &next.Tiers.Tier3Judge)
	mergeStaticTierPreservingDynamic(&AppConfig.Scanner.Debate.Tiers.Tier4Synthesis, &next.Tiers.Tier4Synthesis)

	AppConfig.LLM = next.LLM
	AppConfig.LLM.DebugLogs = staticDebugLogs
	AppConfig.Scanner.Debate.Tiers = next.Tiers
	AppConfig.Scanner.WorkerCount = next.WorkerCount

	snapshotCopy := next
	computeSnapshot.Store(&snapshotCopy)
}

// NormalizeComputeDefaults 填充动态算力配置缺省值
func NormalizeComputeDefaults(comp *DynamicComputeConfig) {
	if comp == nil {
		return
	}
	for key, tier := range map[string]*TierBindingConfig{
		"tier1_hunter":     &comp.Tiers.Tier1Hunter,
		"tier2_challenger": &comp.Tiers.Tier2Challenger,
		"tier3_judge":      &comp.Tiers.Tier3Judge,
		"tier4_synthesis":  &comp.Tiers.Tier4Synthesis,
	} {
		if tier.TimeoutSeconds <= 0 {
			tier.TimeoutSeconds = 1800
		}
		if tier.AttemptTimeoutSeconds <= 0 {
			tier.AttemptTimeoutSeconds = 900
			if tier.AttemptTimeoutSeconds > tier.TimeoutSeconds {
				tier.AttemptTimeoutSeconds = tier.TimeoutSeconds
			}
		}
		if tier.Recovery == nil {
			tier.Recovery = &TierRecoveryConfig{
				MaxTotalAttempts:       2,
				MaxAttemptsPerResource: 2,
				MaxCandidateFailovers:  0,
			}
		}
		if key == "tier1_hunter" && tier.IdleTimeoutSeconds <= 0 {
			tier.IdleTimeoutSeconds = 600
		}
		if key == "tier2_challenger" || key == "tier4_synthesis" {
			if tier.FirstByteTimeoutSeconds <= 0 {
				tier.FirstByteTimeoutSeconds = 180
			}
			if tier.IdleTimeoutSeconds <= 0 {
				tier.IdleTimeoutSeconds = 300
			}
		}
	}

	if comp.WorkerCount <= 0 {
		sumConcurrent := 0
		for _, r := range comp.LLM.Resources {
			sumConcurrent += r.ResourceConcurrent()
		}
		if sumConcurrent > 0 {
			calculated := (sumConcurrent + 1) / 2
			if calculated < 1 {
				calculated = 1
			}
			comp.WorkerCount = calculated
		} else {
			comp.WorkerCount = 5
		}
	}
	if strings.TrimSpace(comp.LLM.DefaultResource) == "" {
		comp.LLM.DefaultResource = "native"
	}
	for i := range comp.LLM.Resources {
		res := &comp.LLM.Resources[i]
		if (strings.EqualFold(res.Driver, "native") || strings.EqualFold(res.ID, "native")) && res.MaxOutputBytes <= 0 {
			res.MaxOutputBytes = 262144
		}
	}
}

// GetWorkerCount 返回当前生效的全局任务并发工作池大小
func GetWorkerCount() int {
	comp := GetComputeConfig()
	if comp.WorkerCount > 0 {
		return comp.WorkerCount
	}
	if AppConfig.Scanner.WorkerCount > 0 {
		return AppConfig.Scanner.WorkerCount
	}
	return 5
}

var AppConfig Config

// FindResource 根据 ID 或 Driver 查找匹配的算力资源配置 (深拷贝返回防数据竞争)
func (c *Config) FindResource(id string) *ComputeResourceConfig {
	var res *ComputeResourceConfig
	if c != nil && c != &AppConfig && len(c.LLM.Resources) > 0 {
		res = c.LLM.FindResource(id)
	} else {
		comp := GetComputeConfig()
		res = comp.LLM.FindResource(id)
		if res == nil && c != nil {
			res = c.LLM.FindResource(id)
		}
	}
	if res == nil {
		return nil
	}
	clone := *res
	if len(res.Endpoints) > 0 {
		clone.Endpoints = make([]ResourceEndpointConfig, len(res.Endpoints))
		copy(clone.Endpoints, res.Endpoints)
	}
	return &clone
}

func (c ComputeResourceConfig) ResourceModel() string {
	if c.Model != "" {
		return c.Model
	}
	if len(c.Endpoints) == 1 {
		return c.Endpoints[0].Model
	}
	return ""
}

func (c ComputeResourceConfig) ResourceConcurrent() int {
	if c.Concurrent > 0 {
		return c.Concurrent
	}
	if len(c.Endpoints) > 0 {
		concurrent := 0
		for _, endpoint := range c.Endpoints {
			concurrent += endpoint.Concurrent
		}
		if concurrent > 0 {
			return concurrent
		}
	}
	return 5
}

// FindResource 根据 ID 或 Driver 查找匹配的算力资源配置。
func (l *LLMConfig) FindResource(id string) *ComputeResourceConfig {
	for i := range l.Resources {
		if l.Resources[i].ID == id || l.Resources[i].Driver == id {
			return &l.Resources[i]
		}
	}
	return nil
}

// GetTierResources 获取指定阶段阶梯配置的候选资源列表 (深拷贝返回防数据竞争)
func (c *Config) GetTierResources(tier string) []string {
	var binding TierBindingConfig
	if c != nil && c != &AppConfig && (c.Scanner.Debate.Tiers.Tier1Hunter.HasConfig() ||
		c.Scanner.Debate.Tiers.Tier2Challenger.HasConfig() ||
		c.Scanner.Debate.Tiers.Tier3Judge.HasConfig() ||
		c.Scanner.Debate.Tiers.Tier4Synthesis.HasConfig()) {
		switch tier {
		case "tier1_hunter":
			binding = c.Scanner.Debate.Tiers.Tier1Hunter
		case "tier2_challenger":
			binding = c.Scanner.Debate.Tiers.Tier2Challenger
		case "tier3_judge":
			binding = c.Scanner.Debate.Tiers.Tier3Judge
		case "tier4_synthesis":
			binding = c.Scanner.Debate.Tiers.Tier4Synthesis
		}
	} else {
		comp := GetComputeConfig()
		switch tier {
		case "tier1_hunter":
			binding = comp.Tiers.Tier1Hunter
		case "tier2_challenger":
			binding = comp.Tiers.Tier2Challenger
		case "tier3_judge":
			binding = comp.Tiers.Tier3Judge
		case "tier4_synthesis":
			binding = comp.Tiers.Tier4Synthesis
		}
		if !binding.HasConfig() && c != nil {
			switch tier {
			case "tier1_hunter":
				binding = c.Scanner.Debate.Tiers.Tier1Hunter
			case "tier2_challenger":
				binding = c.Scanner.Debate.Tiers.Tier2Challenger
			case "tier3_judge":
				binding = c.Scanner.Debate.Tiers.Tier3Judge
			case "tier4_synthesis":
				binding = c.Scanner.Debate.Tiers.Tier4Synthesis
			}
		}
	}
	resources := binding.GetResources()
	if len(resources) == 0 {
		return nil
	}
	resCopy := make([]string, len(resources))
	copy(resCopy, resources)
	return resCopy
}

// GetTierConfig 获取指定 Tier 的配置
func (c *Config) GetTierConfig(tier string) TierConfig {
	var comp DynamicComputeConfig
	if c == &AppConfig || c == nil {
		comp = GetComputeConfig()
	} else {
		comp = DynamicComputeConfig{
			LLM:         c.LLM,
			Tiers:       c.Scanner.Debate.Tiers,
			WorkerCount: c.Scanner.WorkerCount,
		}
	}

	var binding TierBindingConfig
	switch tier {
	case "tier1_hunter":
		binding = comp.Tiers.Tier1Hunter
	case "tier2_challenger":
		binding = comp.Tiers.Tier2Challenger
	case "tier3_judge":
		binding = comp.Tiers.Tier3Judge
	case "tier4_synthesis":
		binding = comp.Tiers.Tier4Synthesis
	}
	if !binding.HasConfig() && c != nil {
		switch tier {
		case "tier1_hunter":
			binding = c.Scanner.Debate.Tiers.Tier1Hunter
		case "tier2_challenger":
			binding = c.Scanner.Debate.Tiers.Tier2Challenger
		case "tier3_judge":
			binding = c.Scanner.Debate.Tiers.Tier3Judge
		case "tier4_synthesis":
			binding = c.Scanner.Debate.Tiers.Tier4Synthesis
		}
	}

	resources := binding.GetResources()
	stageTimeout := 0
	if c != nil {
		stageTimeout = c.Scanner.Debate.StageTimeoutSeconds
	}
	if len(resources) > 0 {
		primaryResID := resources[0]
		// 在当前动态 LLM 资源中定位首选资源
		if res := c.FindResource(primaryResID); res != nil {
			recovery := binding.Recovery.normalized()
			timeout := binding.TimeoutSeconds
			if timeout <= 0 {
				if stageTimeout > 0 {
					timeout = stageTimeout
				} else {
					timeout = 600
				}
			}
			attemptTimeout := binding.AttemptTimeoutSeconds
			if attemptTimeout <= 0 {
				attemptTimeout = res.AttemptTimeoutSeconds
			}
			firstByteTimeout := binding.FirstByteTimeoutSeconds
			if firstByteTimeout <= 0 {
				firstByteTimeout = res.FirstByteTimeoutSeconds
			}
			if firstByteTimeout <= 0 {
				firstByteTimeout = 180
			}
			idleTimeout := binding.IdleTimeoutSeconds
			if idleTimeout <= 0 {
				idleTimeout = res.IdleTimeoutSeconds
			}
			if idleTimeout <= 0 {
				idleTimeout = 300
			}
			maxOutputBytes := binding.MaxOutputBytes
			if maxOutputBytes <= 0 {
				maxOutputBytes = res.MaxOutputBytes
			}
			model := res.ResourceModel()
			concurrent := res.ResourceConcurrent()
			return TierConfig{
				Backend:                 res.Driver,
				Model:                   model,
				Concurrent:              concurrent,
				TimeoutSeconds:          timeout,
				AttemptTimeoutSeconds:   attemptTimeout,
				FirstByteTimeoutSeconds: firstByteTimeout,
				IdleTimeoutSeconds:      idleTimeout,
				MaxOutputBytes:          maxOutputBytes,
				TimeoutRecovery:         binding.TimeoutRecovery,
				MaxSplitDepth:           binding.MaxSplitDepth,
				Recovery:                recovery,
				ResourceID:              primaryResID,
			}
		}
		// 若 Resource ID 为 driver 名称（如 "agy", "native", "opencode"）
		return TierConfig{
			Backend:         primaryResID,
			Concurrent:      5,
			TimeoutSeconds:  binding.TimeoutSeconds,
			TimeoutRecovery: binding.TimeoutRecovery,
			MaxSplitDepth:   binding.MaxSplitDepth,
			Recovery:        binding.Recovery.normalized(),
			ResourceID:      primaryResID,
		}
	}

	// 全局默认兜底
	concurrent := comp.WorkerCount
	if concurrent <= 0 && c != nil {
		concurrent = c.Scanner.WorkerCount
	}
	if concurrent <= 0 {
		concurrent = 5
	}
	timeout := stageTimeout
	if timeout <= 0 {
		timeout = 600
	}
	backend := comp.LLM.DefaultResource
	if backend == "" && c != nil {
		backend = c.LLM.DefaultResource
	}
	if backend == "" {
		backend = "claude"
	}
	return TierConfig{
		Backend:        backend,
		Concurrent:     concurrent,
		TimeoutSeconds: timeout,
	}
}

// normalized applies conservative recovery defaults. It never enables
// candidate failover: the zero value is intentional and means same-resource
// recovery only.
func (rc *TierRecoveryConfig) normalized() TierRecoveryConfig {
	if rc == nil {
		return TierRecoveryConfig{}
	}
	config := *rc
	if config.MaxTotalAttempts < 1 {
		config.MaxTotalAttempts = 2
	}
	if config.MaxAttemptsPerResource < 1 {
		config.MaxAttemptsPerResource = config.MaxTotalAttempts
	}
	if config.MaxAttemptsPerResource > config.MaxTotalAttempts {
		config.MaxAttemptsPerResource = config.MaxTotalAttempts
	}
	if config.MaxCandidateFailovers < 0 {
		config.MaxCandidateFailovers = 0
	}
	if len(config.ContractRepairOn) == 0 {
		config.ContractRepairOn = []string{
			"contract_mismatch",
			"json_invalid",
		}
	}
	return config
}

// GetAppBaseDir 获取应用程序基准目录（用于定位 tasks/ 等内置资产模版）
func GetAppBaseDir() string {
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		if fi, err := os.Stat(filepath.Join(exeDir, "tasks")); err == nil && fi.IsDir() {
			return exeDir
		}
	}
	if wd, err := os.Getwd(); err == nil {
		if fi, err := os.Stat(filepath.Join(wd, "tasks")); err == nil && fi.IsDir() {
			return wd
		}
		parentDir := filepath.Dir(wd)
		if fi, err := os.Stat(filepath.Join(parentDir, "tasks")); err == nil && fi.IsDir() {
			return parentDir
		}
	}
	if exe, err := os.Executable(); err == nil {
		return filepath.Dir(exe)
	}
	return "."
}

// GetDataDir 获取运行时数据根目录（用于存放 codes/ 缓存和 reports/ 分析报告）
func (c *Config) GetDataDir() string {
	if c.Server.DataDir != "" {
		return c.Server.DataDir
	}
	if c.Storage.Root != "" {
		return c.Storage.Root
	}
	return "./data"
}

// GetCodesDir 获取代码仓缓存根目录
func (c *Config) GetCodesDir() string {
	return filepath.Join(c.GetDataDir(), "codes")
}

// GetReportsDir 获取分析报告输出根目录
func (c *Config) GetReportsDir() string {
	return filepath.Join(c.GetDataDir(), "reports")
}

// GetTaskAbsPath 返回 tasks 目录下模版或脚本的绝对路径
func (c *Config) GetTaskAbsPath(path string) string {
	if path == "" {
		return ""
	}
	if filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(GetAppBaseDir(), path)
}

// GetAbsPath 综合路径解析
func (c *Config) GetAbsPath(path string) string {
	if path == "" {
		return ""
	}
	if filepath.IsAbs(path) {
		return path
	}
	cleanPath := filepath.Clean(path)
	if strings.HasPrefix(cleanPath, "tasks") || cleanPath == "tasks" {
		return c.GetTaskAbsPath(path)
	}
	return filepath.Join(c.GetDataDir(), path)
}

// ParseConfigFile 纯函数解析 YAML 配置文件，无全局状态副作用
func ParseConfigFile(filename string) (Config, error) {
	data, err := os.ReadFile(filename)
	if err != nil {
		return Config{}, err
	}
	var cfg Config
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		return Config{}, err
	}
	cfg.AIFix.ContextToken = os.ExpandEnv(cfg.AIFix.ContextToken)

	// 基础数据目录
	if cfg.Server.DataDir == "" {
		if cfg.Storage.Root != "" {
			cfg.Server.DataDir = cfg.Storage.Root
		} else {
			cfg.Server.DataDir = "./data"
		}
	}
	absDataDir, err := filepath.Abs(cfg.Server.DataDir)
	if err == nil {
		cfg.Server.DataDir = absDataDir
	}
	cfg.Storage.Root = cfg.Server.DataDir

	// 治理策略直接归一化，彻底根治顶层空字段反向抹零
	cfg.Governance.NormalizeDefaults()

	// 默认输出格式
	if cfg.Scanner.OutputFormat == "" {
		cfg.Scanner.OutputFormat = "text"
	}
	if cfg.Scanner.MockOnMissingCLI == nil {
		enabled := true
		cfg.Scanner.MockOnMissingCLI = &enabled
	}
	if cfg.Scanner.OpenCode.Continuation.MaxSeconds <= 0 {
		cfg.Scanner.OpenCode.Continuation.MaxSeconds = 300
	}
	if cfg.Scanner.Artifact.MaxSchemaRepairAttempts <= 0 {
		cfg.Scanner.Artifact.MaxSchemaRepairAttempts = 2
	}
	if cfg.Scanner.Artifact.SchemaRepairTimeoutSeconds <= 0 {
		cfg.Scanner.Artifact.SchemaRepairTimeoutSeconds = 600
	}
	if cfg.Scanner.Artifact.SchemaRepairResource == "" {
		cfg.Scanner.Artifact.SchemaRepairResource = "native"
	}
	if cfg.Scanner.Artifact.MaxQuarantinedCandidateRatio <= 0 {
		cfg.Scanner.Artifact.MaxQuarantinedCandidateRatio = 0.5
	}
	if cfg.Scanner.Analysis.MaxRetries <= 0 {
		cfg.Scanner.Analysis.MaxRetries = 3
	}
	if cfg.Scanner.Analysis.RetryBackoffMs <= 0 {
		cfg.Scanner.Analysis.RetryBackoffMs = 2000
	}
	if cfg.Scanner.Analysis.MaxBackoffSeconds <= 0 {
		cfg.Scanner.Analysis.MaxBackoffSeconds = 30
	}
	if len(cfg.Scanner.Analysis.RetryableErrors) == 0 {
		cfg.Scanner.Analysis.RetryableErrors = []string{
			"rate_limited",
			"network_transient",
			"unknown",
		}
	}
	cfg.Scanner.NormalizeDefaults()

	// 算力总并发推导 WorkerCount（仅当未显式配置 scanner.worker_count 时）
	if cfg.Scanner.WorkerCount <= 0 {
		sumConcurrent := 0
		for _, r := range cfg.LLM.Resources {
			sumConcurrent += r.ResourceConcurrent()
		}
		if sumConcurrent > 0 {
			calculated := (sumConcurrent + 1) / 2
			if calculated < 1 {
				calculated = 1
			}
			cfg.Scanner.WorkerCount = calculated
			log.Printf("[Config] scanner.worker_count not set; dynamically derived to %d from LLM resources (sum: %d)\n", calculated, sumConcurrent)
		} else {
			cfg.Scanner.WorkerCount = 5
		}
	} else {
		log.Printf("[Config] Using explicitly configured scanner.worker_count: %d\n", cfg.Scanner.WorkerCount)
	}

	if cfg.Scanner.MaxQueueSize <= 0 {
		cfg.Scanner.MaxQueueSize = 2000
	}

	// Server timeout defaults
	serverCfg := configutil.ServerConfig{
		Port:              cfg.Server.Port,
		GinLog:            cfg.Server.GinLog,
		ReadTimeout:       cfg.Server.ReadTimeout,
		ReadHeaderTimeout: cfg.Server.ReadHeaderTimeout,
		WriteTimeout:      cfg.Server.WriteTimeout,
		IdleTimeout:       cfg.Server.IdleTimeout,
		MaxHeaderBytes:    cfg.Server.MaxHeaderBytes,
		ExternalURL:       cfg.Server.ExternalURL,
	}
	configutil.ApplyServerDefaults(&serverCfg, ":8082")
	cfg.Server.Port = serverCfg.Port
	cfg.Server.ExternalURL = serverCfg.ExternalURL
	cfg.Server.ReadTimeout = serverCfg.ReadTimeout
	cfg.Server.ReadHeaderTimeout = serverCfg.ReadHeaderTimeout
	cfg.Server.WriteTimeout = serverCfg.WriteTimeout
	cfg.Server.IdleTimeout = serverCfg.IdleTimeout
	cfg.Server.MaxHeaderBytes = serverCfg.MaxHeaderBytes

	// Auth defaults
	configutil.EnsureJWTSecret(&cfg.Auth.JWTSecret, "Shield-Auth")
	if !cfg.Auth.OAuth2.Enabled && !cfg.Auth.PasswordLoginEnabled {
		cfg.Auth.PasswordLoginEnabled = true
	}
	if cfg.Auth.OAuth2.Enabled {
		if len(cfg.Auth.OAuth2.Scopes) == 0 {
			cfg.Auth.OAuth2.Scopes = []string{"openid", "profile", "email"}
		}
		if cfg.Auth.OAuth2.FieldMapping.Username == "" {
			cfg.Auth.OAuth2.FieldMapping.Username = "preferred_username"
		}
		if cfg.Auth.OAuth2.FieldMapping.Email == "" {
			cfg.Auth.OAuth2.FieldMapping.Email = "email"
		}
		if cfg.Auth.OAuth2.FieldMapping.Name == "" {
			cfg.Auth.OAuth2.FieldMapping.Name = "name"
		}
		if cfg.Auth.OAuth2.FieldMapping.EmployeeID == "" {
			cfg.Auth.OAuth2.FieldMapping.EmployeeID = "employee_id"
		}
		if cfg.Auth.OAuth2.FieldMapping.UniqueID == "" {
			cfg.Auth.OAuth2.FieldMapping.UniqueID = "unique_id"
		}
		if cfg.Auth.OAuth2.FieldMapping.EmployeeType == "" {
			cfg.Auth.OAuth2.FieldMapping.EmployeeType = "employee_type"
		}
		if cfg.Auth.OAuth2.RedirectURL == "" {
			cfg.Auth.OAuth2.RedirectURL = strings.TrimRight(cfg.Server.ExternalURL, "/") + "/api/oauth2/callback"
		}
	}

	cfg.Retention.NormalizeRetentionDefaults()

	if err := cfg.AIFix.Validate(); err != nil {
		return Config{}, fmt.Errorf("invalid ai_fix config: %w", err)
	}

	return cfg, nil
}

// LoadConfig reads configuration from specified YAML file and applies dynamic compute snapshot
func LoadConfig(filename string) error {
	cfg, err := ParseConfigFile(filename)
	if err != nil {
		return err
	}
	AppConfig = cfg
	ApplyDynamicComputeConfig(DynamicComputeConfig{
		LLM:         cfg.LLM,
		Tiers:       cfg.Scanner.Debate.Tiers,
		WorkerCount: cfg.Scanner.WorkerCount,
	})
	return nil
}

// MockOnMissingCLIEnabled 返回 CLI 未安装时是否启用模拟降级
func (c *Config) MockOnMissingCLIEnabled() bool {
	if c.Scanner.MockOnMissingCLI != nil {
		return *c.Scanner.MockOnMissingCLI
	}
	return true
}
