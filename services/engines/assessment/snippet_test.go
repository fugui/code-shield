package assessment

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"code-shield/services/coverage"
	"code-shield/services/engines"
)

func TestExtractIssueSnippet(t *testing.T) {
	tempDir := t.TempDir()
	sourceFile := filepath.Join(tempDir, "test.cc")
	lines := make([]string, 200)
	for i := 0; i < 200; i++ {
		lines[i] = fmt.Sprintf("line %03d: %c", i+1, rune('A'+(i%26)))
	}
	if err := os.WriteFile(sourceFile, []byte(strings.Join(lines, "\n")), 0644); err != nil {
		t.Fatalf("write file error: %v", err)
	}

	shortFile := filepath.Join(tempDir, "short.cc")
	shortLines := []string{"short 1", "short 2", "short 3"}
	if err := os.WriteFile(shortFile, []byte(strings.Join(shortLines, "\n")+"\n"), 0644); err != nil {
		t.Fatalf("write short file error: %v", err)
	}

	ctx := AssessmentContext{
		EngineContext: &engines.EngineContext{
			CodesPath: tempDir,
		},
	}

	// 1. 优先使用 issueCode
	t.Run("prioritize issueCode", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 1,
			EndLine:   5,
		}
		got := ExtractIssueSnippet(ctx, unit, "  int a = 1;  \n  int b = 2;  ")
		want := "int a = 1;  \n  int b = 2;"
		if got != want {
			t.Fatalf("ExtractIssueSnippet() = %q, want %q", got, want)
		}
	})

	// 2. issueCode 为空时，短区间自动扩展至 minSnippetLines 且向文件首行钳位补足
	t.Run("fallback to file range expands short span", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 2,
			EndLine:   4,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		want := strings.Join(lines[0:11], "\n")
		if got != want {
			t.Fatalf("ExtractIssueSnippet() = %q, want %q", got, want)
		}
	})

	// 3. 单行在文件中部对称扩展为 minSnippetLines
	t.Run("single line middle symmetric expansion", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 50,
			EndLine:   50,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		want := strings.Join(lines[44:55], "\n")
		if got != want {
			t.Fatalf("ExtractIssueSnippet() = %q, want %q", got, want)
		}
	})

	// 4. 单行在文件首行与末行时的边界钳位并向另一侧补足
	t.Run("single line file head and tail clamping", func(t *testing.T) {
		headGot := ExtractIssueSnippet(ctx, coverage.PlanUnit{Path: "test.cc", StartLine: 1, EndLine: 1}, "")
		headWant := strings.Join(lines[0:11], "\n")
		if headGot != headWant {
			t.Fatalf("head ExtractIssueSnippet() = %q, want %q", headGot, headWant)
		}

		tailGot := ExtractIssueSnippet(ctx, coverage.PlanUnit{Path: "test.cc", StartLine: 200, EndLine: 200}, "")
		tailWant := strings.Join(lines[189:200], "\n")
		if tailGot != tailWant {
			t.Fatalf("tail ExtractIssueSnippet() = %q, want %q", tailGot, tailWant)
		}
	})

	// 5. 极短文件扩展钳位到全文件不 panic
	t.Run("short file clamps to all lines", func(t *testing.T) {
		got := ExtractIssueSnippet(ctx, coverage.PlanUnit{Path: "short.cc", StartLine: 2, EndLine: 2}, "")
		want := strings.Join(shortLines, "\n")
		if got != want {
			t.Fatalf("short file ExtractIssueSnippet() = %q, want %q", got, want)
		}
	})

	// 6. 跨度本身 >= minSnippetLines 时不做多余扩展
	t.Run("span already satisfies minSnippetLines", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 20,
			EndLine:   39,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		want := strings.Join(lines[19:39], "\n")
		if got != want {
			t.Fatalf("ExtractIssueSnippet() = %q, want %q", got, want)
		}
	})

	// 7. 超大行数上限保护 (不超过 maxSnippetLines)
	t.Run("max lines truncation protection", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 1,
			EndLine:   180,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		gotLines := strings.Split(got, "\n")
		if len(gotLines) != maxSnippetLines {
			t.Fatalf("lines count = %d, want %d", len(gotLines), maxSnippetLines)
		}
	})

	// 8. 文件不存在时安全返回空字符串
	t.Run("file not found safe fallback", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "not_exist.cc",
			StartLine: 1,
			EndLine:   5,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		if got != "" {
			t.Fatalf("ExtractIssueSnippet() = %q, want empty", got)
		}
	})

	// 9. 行号越界时安全返回空字符串
	t.Run("line number out of bounds", func(t *testing.T) {
		unit := coverage.PlanUnit{
			Path:      "test.cc",
			StartLine: 500,
			EndLine:   600,
		}
		got := ExtractIssueSnippet(ctx, unit, "")
		if got != "" {
			t.Fatalf("ExtractIssueSnippet() = %q, want empty", got)
		}
	})
}

func TestResolveSnippetUnit(t *testing.T) {
	anchor := coverage.PlanUnit{
		ID:        "u1",
		Path:      "events.json",
		StartLine: 50,
		EndLine:   50,
	}

	t.Run("issue evidence overrides anchor above and resets end line", func(t *testing.T) {
		got, usedEvidence := ResolveSnippetUnit(
			anchor,
			map[string]any{"line_start": 40},
			map[string]any{"line_start": 70, "line_end": 75},
		)
		if !usedEvidence || got.StartLine != 40 || got.EndLine != 40 {
			t.Fatalf("ResolveSnippetUnit() = (%+v, %v), want StartLine=40 EndLine=40 usedEvidence=true", got, usedEvidence)
		}
	})

	t.Run("issue evidence overrides anchor below without trailing anchor end", func(t *testing.T) {
		multiAnchor := coverage.PlanUnit{ID: "u2", Path: "a.cpp", StartLine: 10, EndLine: 30}
		got, usedEvidence := ResolveSnippetUnit(
			multiAnchor,
			map[string]any{"line": 60},
			nil,
		)
		if !usedEvidence || got.StartLine != 60 || got.EndLine != 60 {
			t.Fatalf("ResolveSnippetUnit() = (%+v, %v), want StartLine=60 EndLine=60 usedEvidence=true", got, usedEvidence)
		}
	})

	t.Run("fallback to item evidence then anchor", func(t *testing.T) {
		got, usedEvidence := ResolveSnippetUnit(
			anchor,
			nil,
			map[string]any{"start_line": "70", "end_line": "75"},
		)
		if !usedEvidence || got.StartLine != 70 || got.EndLine != 75 {
			t.Fatalf("ResolveSnippetUnit() = (%+v, %v), want StartLine=70 EndLine=75 usedEvidence=true", got, usedEvidence)
		}

		fallback, used := ResolveSnippetUnit(anchor, nil, nil)
		if used || fallback.StartLine != 50 || fallback.EndLine != 50 {
			t.Fatalf("ResolveSnippetUnit() = (%+v, %v), want anchor unit", fallback, used)
		}
	})
}

func TestResolveFindingSnippetBoundsAndFallback(t *testing.T) {
	tempDir := t.TempDir()
	lines := make([]string, 30)
	for i := range lines {
		lines[i] = fmt.Sprintf("line %02d", i+1)
	}
	if err := os.WriteFile(filepath.Join(tempDir, "events.json"), []byte(strings.Join(lines, "\n")+"\n"), 0644); err != nil {
		t.Fatal(err)
	}
	ctx := AssessmentContext{
		EngineContext: &engines.EngineContext{CodesPath: tempDir},
	}
	anchor := coverage.PlanUnit{
		ID:        "u1",
		Path:      "events.json",
		StartLine: 10,
		EndLine:   10,
	}

	t.Run("out of bounds issue evidence falls back to valid item evidence", func(t *testing.T) {
		lineNum, snippet := ResolveFindingSnippet(
			ctx,
			anchor,
			map[string]any{"line_start": 999},
			map[string]any{"line_start": 20, "line_end": 22},
			"",
		)
		if lineNum != "20-22" {
			t.Fatalf("lineNumber = %q, want 20-22", lineNum)
		}
		if !strings.Contains(snippet, "line 20") || !strings.Contains(snippet, "line 22") {
			t.Fatalf("snippet = %q, expected item evidence lines", snippet)
		}
	})

	t.Run("all out of bounds evidence falls back to anchor unit", func(t *testing.T) {
		lineNum, snippet := ResolveFindingSnippet(
			ctx,
			anchor,
			map[string]any{"line_start": 500},
			map[string]any{"line_start": 400},
			"",
		)
		if lineNum != "10" {
			t.Fatalf("lineNumber = %q, want 10", lineNum)
		}
		if !strings.Contains(snippet, "line 10") {
			t.Fatalf("snippet = %q, expected anchor line 10", snippet)
		}
	})

	t.Run("end line exceeding totalLines is clamped consistently", func(t *testing.T) {
		lineNum, snippet := ResolveFindingSnippet(
			ctx,
			anchor,
			map[string]any{"line_start": 25, "line_end": 100},
			nil,
			"",
		)
		if lineNum != "25-30" {
			t.Fatalf("lineNumber = %q, want 25-30", lineNum)
		}
		if !strings.Contains(snippet, "line 25") || !strings.Contains(snippet, "line 30") {
			t.Fatalf("snippet = %q, expected clamped lines 25-30", snippet)
		}
	})
}
