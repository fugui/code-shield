package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"code-shield/models"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func setupSubtreeSQLiteTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&models.Department{},
		&models.User{},
		&models.Repository{},
		&models.TaskType{},
		&models.TaskReport{},
	))
	prevDB := models.DB
	models.DB = db
	t.Cleanup(func() {
		models.DB = prevDB
	})
	return db
}

func TestDepartmentTreeQueries_SQLite(t *testing.T) {
	db := setupSubtreeSQLiteTestDB(t)

	root := models.Department{Name: "研发中心", Level: 0}
	require.NoError(t, db.Create(&root).Error)
	root.IDPath = fmt.Sprintf("/%d/", root.ID)
	root.DeptPath = "研发中心"
	require.NoError(t, db.Save(&root).Error)

	child := models.Department{Name: "基础平台部", ParentID: &root.ID, Level: 1}
	require.NoError(t, db.Create(&child).Error)
	child.IDPath = fmt.Sprintf("/%d/%d/", root.ID, child.ID)
	child.DeptPath = "研发中心/基础平台部"
	require.NoError(t, db.Save(&child).Error)

	other := models.Department{Name: "市场部", Level: 0}
	require.NoError(t, db.Create(&other).Error)
	other.IDPath = fmt.Sprintf("/%d/", other.ID)
	other.DeptPath = "市场部"
	require.NoError(t, db.Save(&other).Error)

	uRoot := models.User{Username: "u_root", Email: "u_root@example.com", Name: "根成员", DepartmentID: &root.ID, IDPath: root.IDPath, DeptPath: root.DeptPath}
	uChild := models.User{Username: "u_child", Email: "u_child@example.com", Name: "子成员", DepartmentID: &child.ID, IDPath: child.IDPath, DeptPath: child.DeptPath}
	uNoDept := models.User{Username: "u_none", Email: "u_none@example.com", Name: "未分配成员"}
	require.NoError(t, db.Create(&uRoot).Error)
	require.NoError(t, db.Create(&uChild).Error)
	require.NoError(t, db.Create(&uNoDept).Error)

	rRoot := models.Repository{Name: "root-repo", URL: "git@example.com:root.git", DepartmentID: &root.ID, OwnerID: uRoot.ID}
	rChild := models.Repository{Name: "child-repo", URL: "git@example.com:child.git", DepartmentID: &child.ID, OwnerID: uChild.ID}
	rNone := models.Repository{Name: "unassigned-repo", URL: "git@example.com:none.git", OwnerID: uRoot.ID}
	require.NoError(t, db.Create(&rRoot).Error)
	require.NoError(t, db.Create(&rChild).Error)
	require.NoError(t, db.Create(&rNone).Error)

	tt := models.TaskType{Name: "security", DisplayName: "安全审计"}
	require.NoError(t, db.Create(&tt).Error)
	require.NoError(t, db.Create(&models.TaskReport{RepoID: rChild.ID, TaskTypeID: tt.ID, Status: "success"}).Error)
	require.NoError(t, db.Create(&models.TaskReport{RepoID: rNone.ID, TaskTypeID: tt.ID, Status: "success"}).Error)

	router := gin.New()
	router.GET("/api/departments", GetDepartments)
	router.GET("/api/repos", GetRepos)
	router.GET("/api/users", GetUsers)
	router.GET("/api/tasks", GetTasks)

	// 1. GetDepartments 上卷汇总
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "/api/departments", nil))
	require.Equal(t, http.StatusOK, w.Code)
	var deptsResp []models.Department
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &deptsResp))
	deptByID := make(map[uint]models.Department)
	for _, d := range deptsResp {
		deptByID[d.ID] = d
	}
	assert.Equal(t, int64(2), deptByID[root.ID].UserCount)
	assert.Equal(t, int64(2), deptByID[root.ID].RepoCount)
	assert.Equal(t, int64(1), deptByID[child.ID].UserCount)
	assert.Equal(t, int64(1), deptByID[child.ID].RepoCount)

	// 2. GetRepos 子树过滤 + 0 未分配
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", fmt.Sprintf("/api/repos?department_id=%d", root.ID), nil))
	require.Equal(t, http.StatusOK, w.Code)
	var repoSubtree struct {
		Items []models.Repository `json:"items"`
		Total int64               `json:"total"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &repoSubtree))
	assert.Equal(t, int64(2), repoSubtree.Total)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "/api/repos?department_id=0", nil))
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &repoSubtree))
	require.Equal(t, int64(1), repoSubtree.Total)
	assert.Equal(t, "unassigned-repo", repoSubtree.Items[0].Name)

	// 3. GetUsers 子树 + 0 未分配
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", fmt.Sprintf("/api/users?department_id=%d", root.ID), nil))
	require.Equal(t, http.StatusOK, w.Code)
	var userResp struct {
		Items []models.User `json:"items"`
		Total int64         `json:"total"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &userResp))
	assert.Equal(t, int64(2), userResp.Total)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "/api/users?department_id=0", nil))
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &userResp))
	require.Equal(t, int64(1), userResp.Total)
	assert.Equal(t, "u_none", userResp.Items[0].Username)

	// 4. GetTasks 子树 + 0 未分配
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", fmt.Sprintf("/api/tasks?department_id=%d", root.ID), nil))
	require.Equal(t, http.StatusOK, w.Code)
	var taskResp struct {
		Total int64 `json:"total"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &taskResp))
	assert.Equal(t, int64(1), taskResp.Total)

	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest("GET", "/api/tasks?department_id=0", nil))
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &taskResp))
	assert.Equal(t, int64(1), taskResp.Total)
}
