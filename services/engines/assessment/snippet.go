package assessment

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"code-shield/services/coverage"
)

const (
	// minSnippetLines 定义代码片段最小上下文行数，避免单行违规缺少前后文
	minSnippetLines = 11
	// maxSnippetLines 定义回退读取源码行时的上限防护，防止异常大范围区间撑爆存储
	maxSnippetLines = 150
)

// FormatLineRange 将起止行号格式化为展示字符串（如 "10-20" 或 "15"）。
func FormatLineRange(startLine, endLine int) string {
	if startLine <= 0 {
		return ""
	}
	if endLine > startLine {
		return fmtLineRange(startLine, endLine)
	}
	return strconv.Itoa(startLine)
}

func fmtLineRange(startLine, endLine int) string {
	return strconv.Itoa(startLine) + "-" + strconv.Itoa(endLine)
}

// ExtractEvidenceLineRange 从 evidence map 中解析合法的起止行号。
// 若存在合法起始行但无结束行（或结束行小于起始行），将结束行重置为起始行，避免残留旧值。
func ExtractEvidenceLineRange(evidence map[string]any) (int, int) {
	if len(evidence) == 0 {
		return 0, 0
	}
	start := extractLineInt(evidence, "line_start", "start_line", "line", "line_number")
	if start <= 0 {
		return 0, 0
	}
	end := extractLineInt(evidence, "line_end", "end_line")
	if end < start {
		end = start
	}
	return start, end
}

// ResolveSnippetUnit 优先采用 issue/item 级 evidence 行号构造用于片段提取的 PlanUnit。
// 第二个返回值表示是否采用了 evidence 行号。
func ResolveSnippetUnit(unit coverage.PlanUnit, issueEvidence, itemEvidence map[string]any) (coverage.PlanUnit, bool) {
	snippetUnit := unit
	for _, ev := range []map[string]any{issueEvidence, itemEvidence} {
		if start, end := ExtractEvidenceLineRange(ev); start > 0 {
			snippetUnit.StartLine = start
			snippetUnit.EndLine = end
			return snippetUnit, true
		}
	}
	return snippetUnit, false
}

// IsLikelyCategoryCode 判断字符串是否像分类编码（而非代码片段文本）。
func IsLikelyCategoryCode(s string) bool {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" || strings.ContainsAny(trimmed, "\n\r;{}()") {
		return false
	}
	if len(trimmed) > 64 || strings.Contains(trimmed, " ") {
		return false
	}
	return true
}

// ResolveFindingSnippet 统一解析缺陷展示行号并提取源码片段：
// 1. 按 issueEvidence -> itemEvidence -> unit 优先级解析行区间；
// 2. 若物理源码文件可读，校验 evidence 行号是否越界（start > totalLines 则逐层回退，end > totalLines 则钳位），保证 LineNumber 与片段定位一致；
// 3. 若提供了非空 issueCode，则直接作为片段返回；否则从物理文件中提取带最小上下文的源码片段。
func ResolveFindingSnippet(ctx AssessmentContext, unit coverage.PlanUnit, issueEvidence, itemEvidence map[string]any, issueCode string) (string, string) {
	var lines []string
	if ctx.EngineContext != nil && strings.TrimSpace(ctx.EngineContext.CodesPath) != "" && strings.TrimSpace(unit.Path) != "" {
		filePath := filepath.Join(ctx.EngineContext.CodesPath, filepath.FromSlash(unit.Path))
		if content, err := os.ReadFile(filePath); err == nil {
			lines = splitFileLines(content)
		}
	}
	totalLines := len(lines)

	selectedStart, selectedEnd := 0, 0
	for _, ev := range []map[string]any{issueEvidence, itemEvidence} {
		s, e := ExtractEvidenceLineRange(ev)
		if s <= 0 {
			continue
		}
		if totalLines > 0 {
			if s > totalLines {
				continue
			}
			if e > totalLines {
				e = totalLines
			}
		}
		selectedStart, selectedEnd = s, e
		break
	}
	if selectedStart <= 0 {
		selectedStart, selectedEnd = unit.StartLine, unit.EndLine
		if totalLines > 0 && selectedStart > 0 && selectedStart <= totalLines && selectedEnd > totalLines {
			selectedEnd = totalLines
		}
	}

	lineNumber := FormatLineRange(selectedStart, selectedEnd)
	if trimmed := strings.TrimSpace(issueCode); trimmed != "" {
		return lineNumber, trimmed
	}
	if totalLines == 0 {
		return lineNumber, ""
	}
	return lineNumber, extractSnippetFromLines(lines, selectedStart, selectedEnd)
}

// ExtractIssueSnippet 提取问题的源码片段：
// 1. 优先使用大模型评测直接产出的 issueCode；
// 2. 若 issueCode 为空，回退读取代码仓文件并在 [StartLine, EndLine] 区间内切片（自动扩展最小上下文）；
// 3. 各种边界异常下保证安全返回空字符串，不产生 panic。
func ExtractIssueSnippet(ctx AssessmentContext, unit coverage.PlanUnit, issueCode string) string {
	if trimmed := strings.TrimSpace(issueCode); trimmed != "" {
		return trimmed
	}

	if ctx.EngineContext == nil || strings.TrimSpace(ctx.EngineContext.CodesPath) == "" || strings.TrimSpace(unit.Path) == "" {
		return ""
	}

	filePath := filepath.Join(ctx.EngineContext.CodesPath, filepath.FromSlash(unit.Path))
	content, err := os.ReadFile(filePath)
	if err != nil {
		return ""
	}

	lines := splitFileLines(content)
	return extractSnippetFromLines(lines, unit.StartLine, unit.EndLine)
}

func splitFileLines(content []byte) []string {
	if len(content) == 0 {
		return nil
	}
	trimmed := strings.TrimSuffix(string(content), "\n")
	return strings.Split(trimmed, "\n")
}

func extractSnippetFromLines(lines []string, start, end int) string {
	totalLines := len(lines)
	if totalLines == 0 {
		return ""
	}

	// 1. 指定了合法的起止区间 [start, end]
	if start > 0 && end >= start {
		if start > totalLines {
			return ""
		}
		if end > totalLines {
			end = totalLines
		}
		start, end = expandSnippetRange(start, end, totalLines)
		if end-start+1 > maxSnippetLines {
			end = start + maxSnippetLines - 1
		}
		return strings.TrimSpace(strings.Join(lines[start-1:end], "\n"))
	}

	// 2. 仅指定了起始行 start
	if start > 0 && start <= totalLines {
		end = start + 30
		if end > totalLines {
			end = totalLines
		}
		start, end = expandSnippetRange(start, end, totalLines)
		return strings.TrimSpace(strings.Join(lines[start-1:end], "\n"))
	}

	return ""
}

func expandSnippetRange(start, end, totalLines int) (int, int) {
	if start <= 0 || end < start || totalLines <= 0 {
		return start, end
	}
	if end > totalLines {
		end = totalLines
	}
	span := end - start + 1
	if span >= minSnippetLines || totalLines <= span {
		return start, end
	}
	deficit := minSnippetLines - span
	padBefore := deficit / 2
	padAfter := deficit - padBefore
	newStart := start - padBefore
	newEnd := end + padAfter
	if newStart < 1 {
		newEnd += 1 - newStart
		newStart = 1
	}
	if newEnd > totalLines {
		newStart -= newEnd - totalLines
		newEnd = totalLines
	}
	if newStart < 1 {
		newStart = 1
	}
	return newStart, newEnd
}

func extractLineInt(evidence map[string]any, keys ...string) int {
	for _, k := range keys {
		val, ok := evidence[k]
		if !ok || val == nil {
			continue
		}
		switch v := val.(type) {
		case float64:
			if v > 0 {
				return int(v)
			}
		case int:
			if v > 0 {
				return v
			}
		case int64:
			if v > 0 {
				return int(v)
			}
		case json.Number:
			if n, err := v.Int64(); err == nil && n > 0 {
				return int(n)
			}
		case string:
			trimmed := strings.TrimSpace(v)
			if n, err := strconv.Atoi(trimmed); err == nil && n > 0 {
				return n
			}
		}
	}
	return 0
}
