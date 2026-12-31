package assessment

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestLocalNormalizationCleansUnknownFieldsUppercaseOutcomeAndNulls(t *testing.T) {
	contract := contractForTest(t)
	plan := planForTest(t, "unit-1")
	raw := `{
		"schema": "` + AssessmentsArtifactSchemaV2 + `",
		"extra_top": "drop-me",
		"assessments": [{
			"unit_ref": "u001",
			"outcome": " PASS ",
			"summary": "ok",
			"extra_unit": 123,
			"issues": null,
			"evidence": null,
			"domain": null
		}]
	}`
	llmCalls := 0
	result, metrics, err := ValidateAndRepairArtifact(context.Background(), []byte(raw), contract, plan, passingValidator(t),
		ArtifactPipelineOptions{MaxLLMAttempts: 2, Repair: func(_ context.Context, _ DirectedRepairRequest) (string, int64, error) {
			llmCalls++
			return "", 0, nil
		}})
	if err != nil {
		t.Fatalf("expected local normalization to succeed, got err=%v issues=%#v", err, result.Issues)
	}
	if llmCalls != 0 || metrics.LLMRepairAttempts != 0 || metrics.LocalRepairs == 0 {
		t.Fatalf("expected local repair without LLM, llmCalls=%d metrics=%#v", llmCalls, metrics)
	}
	if result.Artifact.Assessments[0].Outcome != OutcomePass {
		t.Fatalf("expected normalized outcome pass, got %q", result.Artifact.Assessments[0].Outcome)
	}
}

func TestLocalNormalizationPreservesForbiddenFindingsField(t *testing.T) {
	contract := contractForTest(t)
	plan := planForTest(t, "unit-1")
	raw := `{"schema":"` + AssessmentsArtifactSchemaV2 + `","findings":[],"assessments":[{"unit_ref":"u001","outcome":"pass","summary":"ok"}]}`
	repaired, _ := NormalizeArtifactLocally([]byte(raw), contract, plan.PromptRefs)
	if !strings.Contains(string(repaired), `"findings"`) {
		t.Fatalf("expected forbidden findings field to be preserved for validator rejection, got %s", repaired)
	}
}

func TestPipelinePartialRepairOnlySendsBrokenUnitAndSplicesBack(t *testing.T) {
	contract := contractForTest(t)
	unitIDs := make([]string, 0, 10)
	items := make([]string, 0, 10)
	for i := 1; i <= 10; i++ {
		unitIDs = append(unitIDs, fmt.Sprintf("unit-%d", i))
		ref := fmt.Sprintf("u%03d", i)
		if i == 4 {
			ref = "wrong-ref"
		}
		items = append(items, fmt.Sprintf(`{"unit_ref":"%s","outcome":"pass","summary":"summary-%d"}`, ref, i))
	}
	plan := planForTest(t, unitIDs...)
	raw := `{"schema":"` + AssessmentsArtifactSchemaV2 + `","assessments":[` + strings.Join(items, ",") + `]}`

	var captured DirectedRepairRequest
	calls := 0
	result, metrics, err := ValidateAndRepairArtifact(context.Background(), []byte(raw), contract, plan, passingValidator(t),
		ArtifactPipelineOptions{MaxLLMAttempts: 1, Repair: func(_ context.Context, req DirectedRepairRequest) (string, int64, error) {
			calls++
			captured = req
			return `{"schema":"` + AssessmentsArtifactSchemaV2 + `","assessments":[{"unit_ref":"u004","outcome":"pass","summary":"summary-4"}]}`, 12, nil
		}})
	if err != nil {
		t.Fatalf("ValidateAndRepairArtifact() error = %v", err)
	}
	if calls != 1 || !captured.PartialRepair {
		t.Fatalf("expected 1 partial repair call, calls=%d partial=%t", calls, captured.PartialRepair)
	}
	if len(captured.OccupiedRefs) != 9 {
		t.Fatalf("expected 9 occupied refs, got %v", captured.OccupiedRefs)
	}
	var partial map[string]any
	if err := json.Unmarshal([]byte(captured.RawArtifact), &partial); err != nil {
		t.Fatalf("invalid partial JSON: %v", err)
	}
	subset, _ := partial["assessments"].([]any)
	if len(subset) != 1 {
		t.Fatalf("expected only 1 broken unit in partial repair payload, got %d", len(subset))
	}
	if len(captured.Issues) == 0 || !strings.HasPrefix(captured.Issues[0].JSONPath, "$.assessments[0]") {
		t.Fatalf("expected remapped issue JSONPath to $.assessments[0], got %#v", captured.Issues)
	}
	if metrics.RepairDrifted || metrics.FinalStatus != "success" || len(result.Artifact.Assessments) != 10 {
		t.Fatalf("unexpected result/metrics: len=%d metrics=%#v", len(result.Artifact.Assessments), metrics)
	}
}

func TestPipelineChunkedPartialRepairForLargeArtifact(t *testing.T) {
	contract := contractForTest(t)
	unitIDs := make([]string, 0, 12)
	items := make([]string, 0, 12)
	largeSummary := strings.Repeat("a", 5000)
	for i := 1; i <= 12; i++ {
		unitIDs = append(unitIDs, fmt.Sprintf("unit-%d", i))
		items = append(items, fmt.Sprintf(`{"unit_ref":"bad-%d","outcome":"pass","summary":"%s"}`, i, largeSummary))
	}
	plan := planForTest(t, unitIDs...)
	raw := `{"schema":"` + AssessmentsArtifactSchemaV2 + `","assessments":[` + strings.Join(items, ",") + `]}`
	if len(raw) <= partialRepairThresholdBytes {
		// Ensure fixture exceeds threshold
		largeSummary = strings.Repeat("a", 6500)
		items = items[:0]
		for i := 1; i <= 12; i++ {
			items = append(items, fmt.Sprintf(`{"unit_ref":"bad-%d","outcome":"pass","summary":"%s"}`, i, largeSummary))
		}
		raw = `{"schema":"` + AssessmentsArtifactSchemaV2 + `","assessments":[` + strings.Join(items, ",") + `]}`
	}

	batchCalls := 0
	nextUnit := 1
	result, metrics, err := ValidateAndRepairArtifact(context.Background(), []byte(raw), contract, plan, passingValidator(t),
		ArtifactPipelineOptions{MaxLLMAttempts: 1, Repair: func(_ context.Context, req DirectedRepairRequest) (string, int64, error) {
			batchCalls++
			if !req.PartialRepair {
				t.Fatal("expected chunked partial repair for large artifact")
			}
			var partial struct {
				Schema      string           `json:"schema"`
				Assessments []UnitAssessment `json:"assessments"`
			}
			if err := json.Unmarshal([]byte(req.RawArtifact), &partial); err != nil {
				return "", 0, err
			}
			for i := range partial.Assessments {
				partial.Assessments[i].UnitRef = fmt.Sprintf("u%03d", nextUnit)
				nextUnit++
			}
			out, _ := json.Marshal(partial)
			return string(out), 20, nil
		}})
	if err != nil {
		t.Fatalf("chunked repair failed: %v", err)
	}
	if batchCalls < 2 {
		t.Fatalf("expected at least 2 chunks for large artifact, got %d", batchCalls)
	}
	if len(result.Artifact.Assessments) != 12 || metrics.FinalStatus != "success" {
		t.Fatalf("expected 12 repaired units and success, got len=%d status=%s", len(result.Artifact.Assessments), metrics.FinalStatus)
	}
}
