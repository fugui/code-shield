package debate

import (
	"context"
	"errors"
	"strings"
	"testing"

	"code-shield/models"
	"code-shield/services/engines/assessment"
	"code-shield/services/invoker"
)

func TestBuildDirectedAssessmentRepairPromptIsStable(t *testing.T) {
	request := assessment.DirectedRepairRequest{
		RawArtifact: `{}`,
		Contract: assessment.ArtifactContract{
			SchemaID: assessment.AssessmentsArtifactSchemaV2,
			JSONSchema: map[string]any{
				"type": "object",
			},
		},
		ValidRefs: []assessment.PromptRef{{Ref: "u001", UnitID: "unit-1", DisplayName: "Unit One"}},
		AllowedEnums: map[string][]string{
			"outcome":           {"pass", "defect"},
			"issues[].category": {"内存安全"},
		},
	}
	first := buildDirectedAssessmentRepairPrompt(request)
	second := buildDirectedAssessmentRepairPrompt(request)
	if first != second {
		t.Fatal("repair prompt changed between calls")
	}
	if !strings.Contains(first, "- issues[].category: 内存安全\n- outcome: pass, defect\n") {
		t.Fatalf("allowed enums are not deterministically ordered:\n%s", first)
	}
}

func TestAssessmentJSONSchemaRequestFollowsMode(t *testing.T) {
	contract := assessment.ArtifactContract{
		SchemaID: assessment.AssessmentsArtifactSchemaV2,
		JSONSchema: map[string]any{
			"type": "object",
		},
	}
	if assessmentJSONSchemaRequest(contract, "off") != nil {
		t.Fatal("off mode should not request json_schema")
	}
	schema := assessmentJSONSchemaRequest(contract, "auto")
	if schema == nil || schema.Name != "code-shield_unit-assessments_v2" || schema.Strict {
		t.Fatalf("schema request = %#v", schema)
	}
	strict := assessmentJSONSchemaRequest(contract, "strict")
	if strict == nil || !strict.Strict {
		t.Fatalf("strict request = %#v", strict)
	}
}

func TestBuildDirectedAssessmentRepairPromptPartialMode(t *testing.T) {
	request := assessment.DirectedRepairRequest{
		RawArtifact:   `{"schema":"code-shield.unit-assessments.v2","assessments":[]}`,
		PartialRepair: true,
		OccupiedRefs:  []string{"u001", "u002"},
		Contract: assessment.ArtifactContract{
			SchemaID:   assessment.AssessmentsArtifactSchemaV2,
			JSONSchema: map[string]any{"type": "object"},
		},
	}
	prompt := buildDirectedAssessmentRepairPrompt(request)
	for _, want := range []string{"局部修复模式", "u001, u002", "禁止重复使用"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("expected partial repair prompt to contain %q:\n%s", want, prompt)
		}
	}
}

type staticErrorInvoker struct {
	name string
	err  error
}

func (s *staticErrorInvoker) Name() string               { return s.name }
func (s *staticErrorInvoker) Invoke(invoker.AIRequest) error { return s.err }

func TestRepairAssessmentArtifactMarksOutputInvalidNonRetryable(t *testing.T) {
	const testResource = "mock-output-invalid-repair"
	invoker.RegisterAIInvoker(testResource, &staticErrorInvoker{
		name: testResource,
		err:  invoker.NewClassifiedError(invoker.ErrorClassOutputInvalid, "stream output exceeded 262144 bytes"),
	})
	prev := models.AppConfig.Scanner.Artifact
	models.AppConfig.Scanner.Artifact.SchemaRepairResource = testResource
	models.AppConfig.Scanner.Artifact.SchemaRepairTimeoutSeconds = 10
	t.Cleanup(func() { models.AppConfig.Scanner.Artifact = prev })

	engine := &DebateEngine{}
	_, _, err := engine.repairAssessmentArtifact(context.Background(), assessment.DirectedRepairRequest{
		RawArtifact: `{}`,
		Contract: assessment.ArtifactContract{
			SchemaID:   assessment.AssessmentsArtifactSchemaV2,
			JSONSchema: map[string]any{"type": "object"},
		},
	})
	var nonRetryable *assessment.NonRetryableRepairError
	if !errors.As(err, &nonRetryable) {
		t.Fatalf("expected NonRetryableRepairError for ErrorClassOutputInvalid, got %T (%v)", err, err)
	}
}
