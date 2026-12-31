package assessment

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

const (
	partialRepairThresholdBytes   = 64 * 1024
	partialRepairMaxChunkBytes    = 32 * 1024
	partialRepairMaxUnitsPerChunk = 10
)

func schemaNestedProperties(root map[string]any, path ...string) map[string]any {
	current := root
	for _, segment := range path {
		if current == nil {
			return nil
		}
		if segment == "items" {
			next, ok := current["items"].(map[string]any)
			if !ok {
				return nil
			}
			current = next
			continue
		}
		props, ok := current["properties"].(map[string]any)
		if !ok {
			return nil
		}
		next, ok := props[segment].(map[string]any)
		if !ok {
			return nil
		}
		current = next
	}
	props, _ := current["properties"].(map[string]any)
	return props
}

func isGlobalRepairIssueCode(code string) bool {
	switch code {
	case "JSON_PARSE_FAILED",
		"AI_OUTPUT_MARKDOWN_INSTEAD_OF_JSON",
		"ASSESSMENT_UNIT_MISSING",
		"CONST_INVALID",
		"FORBIDDEN_FIELD",
		"PROFILE_SEMANTIC_INVALID",
		"TOP_LEVEL_MISSING",
		ErrorContractSchemaMismatch,
		"TYPED_DECODE_FAILED",
		"LLM_REPAIR_FAILED",
		"LLM_REPAIR_REJECTED",
		"LLM_REPAIR_ATTEMPTED",
		"REPAIR_PLAN_CLOSURE_FAILED",
		"REPAIR_BUSINESS_DRIFT":
		return true
	default:
		return false
	}
}

func parseAssessmentIndexFromPath(jsonPath string) (int, string, bool) {
	const prefix = "$.assessments["
	if !strings.HasPrefix(jsonPath, prefix) {
		return 0, "", false
	}
	rest := jsonPath[len(prefix):]
	closeIdx := strings.IndexByte(rest, ']')
	if closeIdx <= 0 {
		return 0, "", false
	}
	idx, err := strconv.Atoi(rest[:closeIdx])
	if err != nil || idx < 0 {
		return 0, "", false
	}
	return idx, rest[closeIdx+1:], true
}

func extractBrokenAssessmentIndices(issues []ArtifactIssue, total int) ([]int, bool) {
	if total <= 0 || len(issues) == 0 {
		return nil, false
	}
	seen := make(map[int]bool)
	for _, item := range issues {
		if isGlobalRepairIssueCode(item.Code) {
			return nil, false
		}
		idx, _, ok := parseAssessmentIndexFromPath(item.JSONPath)
		if !ok || idx >= total {
			return nil, false
		}
		seen[idx] = true
	}
	if len(seen) == 0 {
		return nil, false
	}
	indices := make([]int, 0, len(seen))
	for idx := range seen {
		indices = append(indices, idx)
	}
	sort.Ints(indices)
	return indices, true
}

func assessmentArrayFromJSON(raw []byte) (map[string]any, []any, bool) {
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, nil, false
	}
	assessments, ok := root["assessments"].([]any)
	if !ok {
		return nil, nil, false
	}
	return root, assessments, true
}

func chunkBrokenIndices(assessments []any, indices []int, maxChunkBytes int) [][]int {
	if len(indices) == 0 {
		return nil
	}
	if maxChunkBytes <= 0 {
		maxChunkBytes = partialRepairMaxChunkBytes
	}
	var chunks [][]int
	var current []int
	currentBytes := 0
	for _, idx := range indices {
		itemSize := 0
		if idx >= 0 && idx < len(assessments) {
			if encoded, err := json.Marshal(assessments[idx]); err == nil {
				itemSize = len(encoded)
			}
		}
		if len(current) > 0 && (len(current) >= partialRepairMaxUnitsPerChunk || currentBytes+itemSize > maxChunkBytes) {
			chunks = append(chunks, current)
			current = nil
			currentBytes = 0
		}
		current = append(current, idx)
		currentBytes += itemSize
	}
	if len(current) > 0 {
		chunks = append(chunks, current)
	}
	return chunks
}

func buildPartialRepairArtifact(cleanedJSON []byte, indices []int, issues []ArtifactIssue) (string, []string, []ArtifactIssue, bool) {
	root, assessments, ok := assessmentArrayFromJSON(cleanedJSON)
	if !ok || len(indices) == 0 {
		return "", nil, nil, false
	}
	indexToLocal := make(map[int]int, len(indices))
	subset := make([]any, 0, len(indices))
	for localIdx, origIdx := range indices {
		if origIdx < 0 || origIdx >= len(assessments) {
			return "", nil, nil, false
		}
		indexToLocal[origIdx] = localIdx
		subset = append(subset, assessments[origIdx])
	}

	occupiedSet := make(map[string]bool)
	for i, rawItem := range assessments {
		if _, inSubset := indexToLocal[i]; inSubset {
			continue
		}
		if itemMap, ok := rawItem.(map[string]any); ok {
			if ref, ok := itemMap["unit_ref"].(string); ok {
				if trimmed := strings.TrimSpace(ref); trimmed != "" {
					occupiedSet[trimmed] = true
				}
			}
		}
	}
	occupiedRefs := make([]string, 0, len(occupiedSet))
	for ref := range occupiedSet {
		occupiedRefs = append(occupiedRefs, ref)
	}
	sort.Strings(occupiedRefs)

	remappedIssues := make([]ArtifactIssue, 0)
	for _, item := range issues {
		origIdx, suffix, ok := parseAssessmentIndexFromPath(item.JSONPath)
		if !ok {
			continue
		}
		localIdx, included := indexToLocal[origIdx]
		if !included {
			continue
		}
		copied := item
		copied.JSONPath = fmt.Sprintf("$.assessments[%d]%s", localIdx, suffix)
		remappedIssues = append(remappedIssues, copied)
	}

	partialRoot := map[string]any{
		"schema":      root["schema"],
		"assessments": subset,
	}
	encoded, err := json.MarshalIndent(partialRoot, "", "  ")
	if err != nil {
		return "", nil, nil, false
	}
	return string(encoded), occupiedRefs, remappedIssues, true
}

func spliceRepairedAssessments(originalJSON []byte, repairedRaw string, indices []int) (string, bool) {
	origRoot, origAssessments, ok := assessmentArrayFromJSON(originalJSON)
	if !ok {
		return repairedRaw, false
	}
	extracted, err := ExtractJSONObject([]byte(repairedRaw))
	if err != nil {
		return repairedRaw, false
	}
	_, repairedAssessments, ok := assessmentArrayFromJSON(extracted)
	if !ok {
		return repairedRaw, false
	}
	if len(repairedAssessments) == len(origAssessments) {
		return string(extracted), true
	}
	if len(repairedAssessments) != len(indices) {
		return repairedRaw, false
	}
	for localIdx, origIdx := range indices {
		if origIdx < 0 || origIdx >= len(origAssessments) {
			return repairedRaw, false
		}
		origAssessments[origIdx] = repairedAssessments[localIdx]
	}
	origRoot["assessments"] = origAssessments
	merged, err := json.Marshal(origRoot)
	if err != nil {
		return repairedRaw, false
	}
	return string(merged), true
}
