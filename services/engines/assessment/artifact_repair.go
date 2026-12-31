package assessment

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// ErrOutputIsMarkdownText 表示模型返回了 Markdown 或自然语言文本而非合法的 JSON 对象
var ErrOutputIsMarkdownText = errors.New("AI returned Markdown text instead of JSON")

// LooksLikeMarkdownOrText 判定文本是否以 Markdown（标题、列表、引用）或自然语言开头而非 JSON 对象
func LooksLikeMarkdownOrText(content string) bool {
	trimmed := strings.TrimSpace(content)
	if strings.HasPrefix(trimmed, "#") ||
		strings.HasPrefix(trimmed, "* ") ||
		strings.HasPrefix(trimmed, "- ") ||
		strings.HasPrefix(trimmed, ">") ||
		strings.HasPrefix(trimmed, "```markdown") ||
		strings.HasPrefix(trimmed, "```md") {
		return true
	}
	if len(trimmed) > 0 && !strings.HasPrefix(trimmed, "{") && !strings.HasPrefix(trimmed, "[") {
		return true
	}
	return false
}

func ExtractJSONObject(raw []byte) ([]byte, error) {
	content := strings.TrimSpace(strings.TrimPrefix(string(raw), "\xef\xbb\xbf"))
	if content == "" {
		return nil, fmt.Errorf("artifact is empty")
	}
	content = stripJSONFence(content)
	start := strings.Index(content, "{")
	if start < 0 {
		if LooksLikeMarkdownOrText(content) {
			return nil, ErrOutputIsMarkdownText
		}
		return nil, fmt.Errorf("artifact does not contain a JSON object")
	}
	object := content[start:]
	end, ok := balancedObjectEnd(object)
	if !ok {
		object = string(RepairJSONEscapes([]byte(object)))
		end, ok = balancedObjectEnd(object)
		if !ok {
			return nil, fmt.Errorf("artifact does not contain a balanced JSON object")
		}
	}
	content = object[:end+1]
	content = removeTrailingCommas(content)
	if !utf8.ValidString(content) {
		return nil, fmt.Errorf("artifact is not valid UTF-8")
	}
	if !json.Valid([]byte(content)) {
		escaped := RepairJSONEscapes([]byte(content))
		if json.Valid(escaped) {
			content = string(escaped)
		}
	}
	return []byte(content), nil
}

func stripJSONFence(content string) string {
	lines := strings.Split(content, "\n")
	if len(lines) > 0 && strings.HasPrefix(strings.TrimSpace(lines[0]), "```") {
		lines = lines[1:]
	}
	for len(lines) > 0 && strings.TrimSpace(lines[len(lines)-1]) == "" {
		lines = lines[:len(lines)-1]
	}
	if len(lines) > 0 && strings.HasPrefix(strings.TrimSpace(lines[len(lines)-1]), "```") {
		lines = lines[:len(lines)-1]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func balancedObjectEnd(content string) (int, bool) {
	inString, escaped, depth := false, false, 0
	for index, char := range content {
		if escaped {
			escaped = false
			continue
		}
		switch {
		case inString && char == '\\':
			escaped = true
		case char == '"':
			inString = !inString
		case inString:
		case char == '{':
			depth++
		case char == '}':
			depth--
			if depth == 0 {
				return index, true
			}
		}
	}
	return 0, false
}

func removeTrailingCommas(content string) string {
	var out strings.Builder
	out.Grow(len(content))
	inString, escaped := false, false
	for index, char := range content {
		if escaped {
			escaped = false
			out.WriteRune(char)
			continue
		}
		switch {
		case inString && char == '\\':
			escaped = true
			out.WriteRune(char)
		case char == '"':
			inString = !inString
			out.WriteRune(char)
		case char == ',' && !inString:
			next := strings.IndexFunc(content[index+1:], func(r rune) bool { return r != ' ' && r != '\t' && r != '\n' && r != '\r' })
			if next >= 0 && (content[index+1+next] == '}' || content[index+1+next] == ']') {
				continue
			}
			out.WriteRune(char)
		default:
			out.WriteRune(char)
		}
	}
	return out.String()
}

func NormalizeArtifactLocally(raw []byte, contract ArtifactContract, session *PromptRefSession) ([]byte, bool) {
	cleaned, err := ExtractJSONObject(raw)
	if err != nil {
		return raw, false
	}
	changed := false
	if !json.Valid(cleaned) {
		repaired := RepairJSONEscapes(cleaned)
		if !json.Valid(repaired) {
			return raw, false
		}
		cleaned = repaired
		changed = true
	}
	var generic map[string]any
	if err := json.Unmarshal(cleaned, &generic); err != nil {
		return raw, false
	}
	switch schemaValue, _ := generic["schema"].(string); schemaValue {
	case contract.SchemaID:
	case "code-shield.unit-assessments.v1":
		generic["schema"] = contract.SchemaID
		changed = true
	default:
		return raw, false
	}
	assessments, ok := generic["assessments"].([]any)
	if !ok {
		return raw, false
	}
	if len(generic) > 0 {
		if props, ok := contract.JSONSchema["properties"].(map[string]any); ok {
			for key := range generic {
				propSchema, exists := props[key].(map[string]any)
				if !exists {
					delete(generic, key)
					changed = true
					continue
				}
				// 保留带有 not 约束的显式禁止字段（如 findings），由校验器报告违规
				if _, isForbidden := propSchema["not"]; isForbidden {
					continue
				}
			}
		}
	}
	assessmentProps := schemaNestedProperties(contract.JSONSchema, "assessments", "items")
	issueProps := schemaNestedProperties(contract.JSONSchema, "assessments", "items", "issues", "items")
	validRefs := make(map[string]bool, len(session.Refs))
	refByDisplayName := make(map[string]string, len(session.Refs))
	refByUnitID := make(map[string]string, len(session.Refs))
	for _, ref := range session.Refs {
		validRefs[ref.Ref] = true
		if name := strings.TrimSpace(ref.DisplayName); name != "" {
			refByDisplayName[name] = ref.Ref
			refByDisplayName[strings.ToLower(name)] = ref.Ref
		}
		if id := strings.TrimSpace(ref.UnitID); id != "" {
			refByUnitID[id] = ref.Ref
			refByUnitID[strings.ToLower(id)] = ref.Ref
		}
	}
	for index, rawItem := range assessments {
		item, ok := rawItem.(map[string]any)
		if !ok {
			return raw, false
		}
		if len(assessmentProps) > 0 {
			for key := range item {
				if _, exists := assessmentProps[key]; !exists {
					delete(item, key)
					changed = true
				}
			}
		}
		if rawOutcome, exists := item["outcome"]; exists {
			if outcomeStr, isString := rawOutcome.(string); isString {
				normalizedOutcome := strings.ToLower(strings.TrimSpace(outcomeStr))
				if normalizedOutcome != outcomeStr {
					item["outcome"] = normalizedOutcome
					changed = true
				}
			}
		}
		for _, nullField := range []string{"issues", "evidence", "domain"} {
			if val, exists := item[nullField]; exists && val == nil {
				delete(item, nullField)
				changed = true
			}
		}
		if rawEvidence, exists := item["evidence"]; exists {
			if evidence, isString := rawEvidence.(string); isString {
				item["evidence"] = map[string]any{"raw": evidence}
				changed = true
			}
		}
		if rawIssues, exists := item["issues"].([]any); exists {
			for issueIndex, rawIssue := range rawIssues {
				issue, isMap := rawIssue.(map[string]any)
				if !isMap {
					continue
				}
				if len(issueProps) > 0 {
					for key := range issue {
						if _, exists := issueProps[key]; !exists {
							delete(issue, key)
							changed = true
						}
					}
				}
				if val, exists := issue["evidence"]; exists && val == nil {
					delete(issue, "evidence")
					changed = true
				}
				if rawEvidence, exists := issue["evidence"]; exists {
					if evidence, isString := rawEvidence.(string); isString {
						issue["evidence"] = map[string]any{"raw": evidence}
						changed = true
					}
				}
				rawIssues[issueIndex] = issue
			}
			item["issues"] = rawIssues
		}
		unitRef, _ := item["unit_ref"].(string)
		trimmedRef := strings.TrimSpace(unitRef)
		if trimmedRef == "" || !validRefs[trimmedRef] {
			if trimmedRef == "" && len(session.Refs) == 1 && validRefs[session.Refs[0].Ref] {
				item["unit_ref"] = session.Refs[0].Ref
				changed = true
			} else if matchedRef, ok := refByDisplayName[trimmedRef]; ok {
				item["unit_ref"] = matchedRef
				changed = true
			} else if matchedRef, ok := refByDisplayName[strings.ToLower(trimmedRef)]; ok {
				item["unit_ref"] = matchedRef
				changed = true
			} else if matchedRef, ok := refByUnitID[trimmedRef]; ok {
				item["unit_ref"] = matchedRef
				changed = true
			} else if matchedRef, ok := refByUnitID[strings.ToLower(trimmedRef)]; ok {
				item["unit_ref"] = matchedRef
				changed = true
			} else if primaryID, ok := item["primary_unit_id"].(string); ok && strings.TrimSpace(primaryID) != "" {
				trimmedPID := strings.TrimSpace(primaryID)
				if matchedRef, found := refByUnitID[trimmedPID]; found {
					item["unit_ref"] = matchedRef
					changed = true
				} else if matchedRef, found := refByDisplayName[trimmedPID]; found {
					item["unit_ref"] = matchedRef
					changed = true
				}
			}
		}
		assessments[index] = item
	}
	if !changed {
		return cleaned, false
	}
	normalized, err := json.Marshal(generic)
	if err != nil {
		return raw, false
	}
	return normalized, true
}

func ArtifactUnitsUnchanged(before, after *AssessmentArtifact) (bool, string) {
	if before == nil {
		return true, ""
	}
	if after == nil {
		return false, "*"
	}
	if len(before.Assessments) != len(after.Assessments) {
		return false, "*"
	}

	pairs := matchUnitAssessments(before.Assessments, after.Assessments)
	if len(pairs) != len(before.Assessments) {
		return false, "*"
	}

	for _, pair := range pairs {
		beforeItem := pair[0]
		afterItem := pair[1]

		driftRef := beforeItem.UnitRef
		if driftRef == "" {
			driftRef = afterItem.UnitRef
		}

		// 1. 核心定性（Outcome）漂移检查：若原始 Baseline 有明确合法的定性，修复后不得逆转
		if beforeItem.Outcome.Validate() == nil {
			if afterItem.Outcome != beforeItem.Outcome {
				return false, driftRef
			}
		}

		// 2. 缺陷保全检查：若原始已判定为 defect 且包含 issues，修复后不得清空缺陷
		if beforeItem.Outcome == OutcomeDefect && len(beforeItem.Issues) > 0 {
			if len(afterItem.Issues) == 0 {
				return false, driftRef
			}
		}
	}

	return true, ""
}

func matchUnitAssessments(before, after []UnitAssessment) [][2]UnitAssessment {
	pairs := make([][2]UnitAssessment, 0, len(before))
	if len(before) == 0 || len(before) != len(after) {
		return pairs
	}
	if len(before) == 1 {
		return [][2]UnitAssessment{{before[0], after[0]}}
	}

	afterUsed := make([]bool, len(after))
	beforeUsed := make([]bool, len(before))

	// 1. 优先根据非空的 UnitRef 匹配
	for i, b := range before {
		trimmedB := strings.TrimSpace(b.UnitRef)
		if trimmedB == "" {
			continue
		}
		for j, a := range after {
			if !afterUsed[j] && strings.TrimSpace(a.UnitRef) == trimmedB {
				pairs = append(pairs, [2]UnitAssessment{b, a})
				beforeUsed[i] = true
				afterUsed[j] = true
				break
			}
		}
	}

	// 2. 其次根据非空的 PrimaryUnitID 匹配
	for i, b := range before {
		if beforeUsed[i] || strings.TrimSpace(b.PrimaryUnitID) == "" {
			continue
		}
		for j, a := range after {
			if !afterUsed[j] && strings.TrimSpace(a.PrimaryUnitID) == strings.TrimSpace(b.PrimaryUnitID) {
				pairs = append(pairs, [2]UnitAssessment{b, a})
				beforeUsed[i] = true
				afterUsed[j] = true
				break
			}
		}
	}

	// 3. 剩余未匹配的单元按相对顺序对齐匹配
	j := 0
	for i, b := range before {
		if beforeUsed[i] {
			continue
		}
		for j < len(after) && afterUsed[j] {
			j++
		}
		if j < len(after) {
			pairs = append(pairs, [2]UnitAssessment{b, after[j]})
			beforeUsed[i] = true
			afterUsed[j] = true
			j++
		}
	}

	return pairs
}

func ArtifactBusinessFingerprints(artifact AssessmentArtifact) []string {
	fingerprints := make([]string, 0, len(artifact.Assessments))
	for _, item := range artifact.Assessments {
		fingerprints = append(fingerprints, fmt.Sprintf("ref=%s:outcome=%s:issues=%d", item.UnitRef, item.Outcome, len(item.Issues)))
	}
	return fingerprints
}
