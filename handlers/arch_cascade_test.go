package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"code-common/backend/testdb"
	"code-shield/cron_jobs"
	"code-shield/models"

	"github.com/gin-gonic/gin"
	"gorm.io/datatypes"
)

func TestArchCascadeFilterAndScheduleDisambiguation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := testdb.SetupIsolatedDB(t, "shield_arch_cascade",
		&models.Department{},
		&models.User{},
		&models.ArchitectureElement{},
		&models.Repository{},
		&models.TaskType{},
		&models.TaskReport{},
		&models.ScheduleConfig{},
		&models.TaskExecutionLog{},
		&models.TaskTriggerLog{},
	)
	if db == nil {
		return
	}
	oldDB := models.DB
	models.DB = db
	defer func() { models.DB = oldDB }()

	dept := models.Department{Name: "架构联动测试部"}
	if err := db.Create(&dept).Error; err != nil {
		t.Fatal(err)
	}
	user := models.User{Username: "cascade_user", Email: "cascade@test.com", Name: "Cascade User"}
	if err := db.Create(&user).Error; err != nil {
		t.Fatal(err)
	}

	// 构建两个产品及各自下属的同名子系统 "gateway"
	prodA := models.ArchitectureElement{
		Identifier: "PRODUCT_A",
		NameCn:     "产品 A",
		NameEn:     "Product A",
		Type:       "product",
	}
	prodB := models.ArchitectureElement{
		Identifier: "PRODUCT_B",
		NameCn:     "产品 B",
		NameEn:     "Product B",
		Type:       "product",
	}
	if err := db.Create(&prodA).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&prodB).Error; err != nil {
		t.Fatal(err)
	}

	subA := models.ArchitectureElement{
		Identifier: "gateway",
		NameCn:     "网关服务",
		NameEn:     "Gateway",
		Type:       "subsystem",
		ParentID:   &prodA.ID,
	}
	subB := models.ArchitectureElement{
		Identifier: "gateway",
		NameCn:     "网关服务",
		NameEn:     "Gateway",
		Type:       "subsystem",
		ParentID:   &prodB.ID,
	}
	if err := db.Create(&subA).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&subB).Error; err != nil {
		t.Fatal(err)
	}

	// 同名 service_group="gateway"，通过 SubsystemID 区分归属产品 A 与产品 B
	repoA := models.Repository{
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
		Name:         "repo-a-gateway",
		URL:          "http://example.com/a/gateway.git",
		SubsystemID:  &subA.ID,
		ServiceGroup: "gateway",
		IsActive:     true,
	}
	repoB := models.Repository{
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
		Name:         "repo-b-gateway",
		URL:          "http://example.com/b/gateway.git",
		SubsystemID:  &subB.ID,
		ServiceGroup: "gateway",
		IsActive:     true,
	}
	repoLegacy := models.Repository{
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
		Name:         "repo-legacy-group",
		URL:          "http://example.com/legacy/group.git",
		ServiceGroup: "legacy-group",
		IsActive:     true,
	}
	for _, r := range []*models.Repository{&repoA, &repoB, &repoLegacy} {
		if err := db.Create(r).Error; err != nil {
			t.Fatal(err)
		}
	}

	tt := models.TaskType{
		Name:        "arch_cascade_scan",
		DisplayName: "架构级联扫描",
		EngineMode:  "single",
	}
	if err := db.Create(&tt).Error; err != nil {
		t.Fatal(err)
	}

	repA := models.TaskReport{RepoID: repoA.ID, TaskTypeID: tt.ID, Status: models.StatusSuccess, CreatedAt: time.Now()}
	repB := models.TaskReport{RepoID: repoB.ID, TaskTypeID: tt.ID, Status: models.StatusSuccess, CreatedAt: time.Now()}
	if err := db.Create(&repA).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&repB).Error; err != nil {
		t.Fatal(err)
	}

	router := gin.New()
	router.GET("/api/arch-options", GetArchOptions)
	router.GET("/api/repos", GetRepos)
	router.GET("/api/tasks", GetTasks)
	router.GET("/api/tasks/overview", GetTaskOverview)
	router.POST("/api/tasks/trigger-missing", TriggerMissingTasks)

	// 1. 验证 GET /api/arch-options
	wOpt := httptest.NewRecorder()
	router.ServeHTTP(wOpt, httptest.NewRequest(http.MethodGet, "/api/arch-options", nil))
	if wOpt.Code != http.StatusOK {
		t.Fatalf("arch-options 状态码异常: %d, body=%s", wOpt.Code, wOpt.Body.String())
	}
	var optResp struct {
		Products   []ArchProductOption   `json:"products"`
		Subsystems []ArchSubsystemOption `json:"subsystems"`
	}
	if err := json.Unmarshal(wOpt.Body.Bytes(), &optResp); err != nil {
		t.Fatal(err)
	}
	if len(optResp.Products) != 2 || len(optResp.Subsystems) != 2 {
		t.Fatalf("期望 2 产品与 2 子系统，实际 products=%d subsystems=%d", len(optResp.Products), len(optResp.Subsystems))
	}

	// 2. 验证 GET /api/repos?product_id=prodA 与 ?subsystem_id=subB 严格隔离同名子系统
	wReposA := httptest.NewRecorder()
	router.ServeHTTP(wReposA, httptest.NewRequest(http.MethodGet, "/api/repos?product_id="+strconv.FormatUint(uint64(prodA.ID), 10), nil))
	if wReposA.Code != http.StatusOK {
		t.Fatalf("repos by product 状态码异常: %d", wReposA.Code)
	}
	var repoListResp struct {
		Items []models.Repository `json:"items"`
		Total int64               `json:"total"`
	}
	if err := json.Unmarshal(wReposA.Body.Bytes(), &repoListResp); err != nil {
		t.Fatal(err)
	}
	if repoListResp.Total != 1 || repoListResp.Items[0].ID != repoA.ID {
		t.Fatalf("按 product_id=%d 筛选应仅返回 repoA(%d)，实际 total=%d items=%+v", prodA.ID, repoA.ID, repoListResp.Total, repoListResp.Items)
	}

	wReposSubB := httptest.NewRecorder()
	router.ServeHTTP(wReposSubB, httptest.NewRequest(http.MethodGet, "/api/repos?subsystem_id="+strconv.FormatUint(uint64(subB.ID), 10), nil))
	if wReposSubB.Code != http.StatusOK {
		t.Fatalf("repos by subsystem 状态码异常: %d", wReposSubB.Code)
	}
	if err := json.Unmarshal(wReposSubB.Body.Bytes(), &repoListResp); err != nil {
		t.Fatal(err)
	}
	if repoListResp.Total != 1 || repoListResp.Items[0].ID != repoB.ID {
		t.Fatalf("按 subsystem_id=%d 筛选应仅返回 repoB(%d)，实际 total=%d", subB.ID, repoB.ID, repoListResp.Total)
	}

	// 3. 验证 GET /api/tasks & /api/tasks/overview 两级筛选
	wTasksA := httptest.NewRecorder()
	router.ServeHTTP(wTasksA, httptest.NewRequest(http.MethodGet, "/api/tasks?product_id="+strconv.FormatUint(uint64(prodA.ID), 10), nil))
	if wTasksA.Code != http.StatusOK {
		t.Fatalf("tasks by product 状态码异常: %d", wTasksA.Code)
	}
	var taskListResp struct {
		Items []models.TaskReport `json:"items"`
		Total int64               `json:"total"`
	}
	if err := json.Unmarshal(wTasksA.Body.Bytes(), &taskListResp); err != nil {
		t.Fatal(err)
	}
	if taskListResp.Total != 1 || taskListResp.Items[0].RepoID != repoA.ID {
		t.Fatalf("按 product_id 过滤任务应仅命中 repoA，实际 total=%d", taskListResp.Total)
	}

	wOverviewB := httptest.NewRecorder()
	router.ServeHTTP(wOverviewB, httptest.NewRequest(http.MethodGet, "/api/tasks/overview?subsystem_id="+strconv.FormatUint(uint64(subB.ID), 10), nil))
	if wOverviewB.Code != http.StatusOK {
		t.Fatalf("overview by subsystem 状态码异常: %d", wOverviewB.Code)
	}
	var overviewResp struct {
		Total int64 `json:"total"`
	}
	if err := json.Unmarshal(wOverviewB.Body.Bytes(), &overviewResp); err != nil {
		t.Fatal(err)
	}
	if overviewResp.Total != 1 {
		t.Fatalf("按 subsystem_id 过滤任务总览应仅返回 1 仓，实际 %d", overviewResp.Total)
	}

	// 4. 验证 POST /api/tasks/trigger-missing 按 subsystem_id 精确补扫（仅命中 repoB）
	gapBody, _ := json.Marshal(map[string]interface{}{
		"task_type_id": tt.ID,
		"days":         0,
		"product_id":   prodB.ID,
		"subsystem_id": subB.ID,
	})
	wGap := httptest.NewRecorder()
	reqGap := httptest.NewRequest(http.MethodPost, "/api/tasks/trigger-missing", bytes.NewReader(gapBody))
	reqGap.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wGap, reqGap)
	if wGap.Code != http.StatusOK {
		t.Fatalf("trigger-missing 状态码异常: %d, body=%s", wGap.Code, wGap.Body.String())
	}
	var trigLog models.TaskTriggerLog
	if err := db.Order("id desc").First(&trigLog).Error; err != nil {
		t.Fatal(err)
	}
	if trigLog.TotalRepos != 1 {
		t.Fatalf("按产品 B + 子系统 B 全量触发应仅覆盖 1 个仓库，实际 TotalRepos=%d", trigLog.TotalRepos)
	}

	// 5. 验证 cron_jobs 定时策略：既支持 numeric subsystem_id，也兼容 legacy 字符串
	valsNum, _ := json.Marshal([]uint{subA.ID})
	schedNum := models.ScheduleConfig{
		Name:         "sched-subA-numeric",
		CronExpr:     "0 2 * * *",
		TaskTypeID:   tt.ID,
		TargetMode:   "service_group",
		TargetValues: datatypes.JSON(valsNum),
		IsActive:     true,
	}
	if err := db.Create(&schedNum).Error; err != nil {
		t.Fatal(err)
	}
	if err := cron_jobs.ExecuteScheduleContextWithOperator(schedNum.ID, "manual", nil, "tester", "127.0.0.1"); err != nil {
		t.Fatalf("执行 numeric 策略失败: %v", err)
	}
	var logNum models.TaskTriggerLog
	if err := db.Where("schedule_id = ?", schedNum.ID).Order("id desc").First(&logNum).Error; err != nil {
		t.Fatal(err)
	}
	if logNum.TotalRepos != 1 {
		t.Fatalf("numeric TargetValues=[%d] 应仅命中 1 个仓库，实际 %d", subA.ID, logNum.TotalRepos)
	}

	valsLegacy, _ := json.Marshal([]string{"legacy-group"})
	schedLegacy := models.ScheduleConfig{
		Name:         "sched-legacy-string",
		CronExpr:     "0 2 * * *",
		TaskTypeID:   tt.ID,
		TargetMode:   "service_group",
		TargetValues: datatypes.JSON(valsLegacy),
		IsActive:     true,
	}
	if err := db.Create(&schedLegacy).Error; err != nil {
		t.Fatal(err)
	}
	if err := cron_jobs.ExecuteScheduleContextWithOperator(schedLegacy.ID, "manual", nil, "tester", "127.0.0.1"); err != nil {
		t.Fatalf("执行 legacy string 策略失败: %v", err)
	}
	var logLegacy models.TaskTriggerLog
	if err := db.Where("schedule_id = ?", schedLegacy.ID).Order("id desc").First(&logLegacy).Error; err != nil {
		t.Fatal(err)
	}
	if logLegacy.TotalRepos != 1 {
		t.Fatalf("legacy string TargetValues=[\"legacy-group\"] 应命中 1 个仓库，实际 %d", logLegacy.TotalRepos)
	}
}
