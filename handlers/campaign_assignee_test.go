package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"code-common/backend/testdb"
	"code-shield/models"
	"code-shield/services/coverage"
	"code-shield/services/defectlifecycle"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOptionalAssigneeID_UnmarshalJSON(t *testing.T) {
	type payload struct {
		Status     string             `json:"status"`
		AssigneeID optionalAssigneeID `json:"assignee_id"`
	}

	t.Run("omitted field leaves Set false", func(t *testing.T) {
		var p payload
		require.NoError(t, json.Unmarshal([]byte(`{"status":"open"}`), &p))
		assert.False(t, p.AssigneeID.Set)
		assert.Nil(t, p.AssigneeID.Value)
	})

	t.Run("explicit null marks Set true with nil Value", func(t *testing.T) {
		var p payload
		require.NoError(t, json.Unmarshal([]byte(`{"status":"open","assignee_id":null}`), &p))
		assert.True(t, p.AssigneeID.Set)
		assert.Nil(t, p.AssigneeID.Value)
	})

	t.Run("zero or empty string clears assignee", func(t *testing.T) {
		var pZero payload
		require.NoError(t, json.Unmarshal([]byte(`{"assignee_id":0}`), &pZero))
		assert.True(t, pZero.AssigneeID.Set)
		assert.Nil(t, pZero.AssigneeID.Value)

		var pEmpty payload
		require.NoError(t, json.Unmarshal([]byte(`{"assignee_id":""}`), &pEmpty))
		assert.True(t, pEmpty.AssigneeID.Set)
		assert.Nil(t, pEmpty.AssigneeID.Value)
	})

	t.Run("positive number and numeric string parse assignee ID", func(t *testing.T) {
		var pNum payload
		require.NoError(t, json.Unmarshal([]byte(`{"assignee_id":42}`), &pNum))
		assert.True(t, pNum.AssigneeID.Set)
		require.NotNil(t, pNum.AssigneeID.Value)
		assert.Equal(t, uint(42), *pNum.AssigneeID.Value)

		var pStr payload
		require.NoError(t, json.Unmarshal([]byte(`{"assignee_id":"108"}`), &pStr))
		assert.True(t, pStr.AssigneeID.Set)
		require.NotNil(t, pStr.AssigneeID.Value)
		assert.Equal(t, uint(108), *pStr.AssigneeID.Value)
	})

	t.Run("invalid value returns error", func(t *testing.T) {
		var p payload
		err := json.Unmarshal([]byte(`{"assignee_id":"abc"}`), &p)
		assert.Error(t, err)
	})
}

func performCampaignFindingPatch(
	t *testing.T,
	taskType *models.TaskType,
	actorID uint,
	findingID uint,
	body string,
) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.PATCH("/findings/:id", func(c *gin.Context) {
		c.Set("taskType", taskType)
		c.Set("userID", actorID)
		UpdateDynamicCampaignFinding(c)
	})
	req := httptest.NewRequest(http.MethodPatch, fmt.Sprintf("/findings/%d", findingID), bytes.NewBufferString(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	return w
}

func TestUpdateDynamicCampaignFinding_ClearAndReassign_FullLedger(t *testing.T) {
	db := testdb.SetupIsolatedDB(t, "handlers_campaign_assignee_ledger",
		&models.TaskReport{}, &models.Repository{}, &models.TaskType{}, &models.User{},
		&models.AnalysisFinding{}, &models.ScanScopeEntry{}, &models.Defect{},
		&models.DefectAlias{}, &models.DefectObservation{}, &models.DefectEvent{},
	)
	prevDB := models.DB
	models.DB = db
	t.Cleanup(func() {
		models.DB = prevDB
	})

	userA := models.User{Username: "usera", Name: "User A", Email: "a@example.com"}
	userB := models.User{Username: "userb", Name: "User B", Email: "b@example.com"}
	require.NoError(t, db.Create(&userA).Error)
	require.NoError(t, db.Create(&userB).Error)

	repo := models.Repository{Name: "demo-repo", URL: "https://example.com/demo.git", Branch: "main"}
	require.NoError(t, db.Create(&repo).Error)

	tt := models.TaskType{
		Name:           "coredump",
		DisplayName:    "Coredump",
		IsCampaign:     true,
		GovernanceMode: models.GovernanceModeFullLedger,
	}
	require.NoError(t, db.Create(&tt).Error)

	report := models.TaskReport{RepoID: repo.ID, TaskTypeID: tt.ID, Status: models.StatusAnalyzing}
	require.NoError(t, db.Create(&report).Error)

	res, err := defectlifecycle.PersistScanFacts(defectlifecycle.ScanInput{
		DB:       db,
		Report:   report,
		Repo:     repo,
		RepoRoot: t.TempDir(),
		TaskType: tt,
		Findings: []models.AnalysisFinding{
			{FilePath: "src/main.cpp", LineNumber: "10", Title: "Null deref", Severity: "严重", Detail: "d"},
		},
		Coverage: &coverage.Coverage{
			PolicyVersion: "v1", CommitVerified: true, WorktreeClean: true, AnalysisComplete: true,
			Files: []coverage.File{{Path: "src/main.cpp", Hash: "abc", Status: coverage.StatusSuccess}},
		},
	})
	require.NoError(t, err)
	defectID := res.NewDefectIDs[0]

	// 1. 指派给 User A
	w := performCampaignFindingPatch(t, &tt, userA.ID, defectID, fmt.Sprintf(`{"status":"open","assignee_id":%d}`, userA.ID))
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var defect models.Defect
	require.NoError(t, db.First(&defect, defectID).Error)
	require.NotNil(t, defect.AssigneeID)
	assert.Equal(t, userA.ID, *defect.AssigneeID)

	// 2. 显式传入 assignee_id: null 清空处理人
	w = performCampaignFindingPatch(t, &tt, userA.ID, defectID, `{"status":"open","assignee_id":null}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NoError(t, db.First(&defect, defectID).Error)
	assert.Nil(t, defect.AssigneeID)

	// 3. 改派给 User B
	w = performCampaignFindingPatch(t, &tt, userA.ID, defectID, fmt.Sprintf(`{"status":"analyzing","assignee_id":%d}`, userB.ID))
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NoError(t, db.First(&defect, defectID).Error)
	require.NotNil(t, defect.AssigneeID)
	assert.Equal(t, userB.ID, *defect.AssigneeID)

	// 4. 省略 assignee_id 字段时保留原处理人 User B
	w = performCampaignFindingPatch(t, &tt, userA.ID, defectID, `{"status":"resolved"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NoError(t, db.First(&defect, defectID).Error)
	require.NotNil(t, defect.AssigneeID)
	assert.Equal(t, userB.ID, *defect.AssigneeID)
}

func TestUpdateDynamicCampaignFinding_ClearAndReassign_EntityAssessment(t *testing.T) {
	db := testdb.SetupIsolatedDB(t, "handlers_campaign_assignee_entity",
		&models.Repository{}, &models.TaskType{}, &models.User{}, &models.CampaignFinding{},
	)
	prevDB := models.DB
	models.DB = db
	t.Cleanup(func() {
		models.DB = prevDB
	})

	userA := models.User{Username: "ut_a", Name: "UT A", Email: "uta@example.com"}
	userB := models.User{Username: "ut_b", Name: "UT B", Email: "utb@example.com"}
	require.NoError(t, db.Create(&userA).Error)
	require.NoError(t, db.Create(&userB).Error)

	repo := models.Repository{Name: "ut-repo", URL: "https://example.com/ut.git", Branch: "main"}
	require.NoError(t, db.Create(&repo).Error)

	tt := models.TaskType{
		Name:           "ut",
		DisplayName:    "UT",
		IsCampaign:     true,
		GovernanceMode: models.GovernanceModeEntityAssessment,
	}
	require.NoError(t, db.Create(&tt).Error)

	cf := models.CampaignFinding{
		TaskTypeID: tt.ID,
		RepoID:     repo.ID,
		Title:      "Missing edge test",
		FilePath:   "test/foo_test.go",
		LineNumber: "12",
		Severity:   "建议",
		Status:     "open",
		Detail:     "detail",
		AssigneeID: &userA.ID,
	}
	require.NoError(t, db.Create(&cf).Error)

	// 1. 清空为 null
	w := performCampaignFindingPatch(t, &tt, userA.ID, cf.ID, `{"status":"open","assignee_id":null}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var reloaded models.CampaignFinding
	require.NoError(t, db.First(&reloaded, cf.ID).Error)
	assert.Nil(t, reloaded.AssigneeID)

	// 2. 切换为 User B
	w = performCampaignFindingPatch(t, &tt, userA.ID, cf.ID, fmt.Sprintf(`{"status":"open","assignee_id":%d}`, userB.ID))
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NoError(t, db.First(&reloaded, cf.ID).Error)
	require.NotNil(t, reloaded.AssigneeID)
	assert.Equal(t, userB.ID, *reloaded.AssigneeID)

	// 3. 省略 assignee_id 保持 User B 不变
	w = performCampaignFindingPatch(t, &tt, userA.ID, cf.ID, `{"status":"resolved"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NoError(t, db.First(&reloaded, cf.ID).Error)
	require.NotNil(t, reloaded.AssigneeID)
	assert.Equal(t, userB.ID, *reloaded.AssigneeID)
}
