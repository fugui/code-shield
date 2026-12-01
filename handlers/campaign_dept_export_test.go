package handlers

import (
	"bytes"
	"code-common/backend/testdb"
	"code-shield/models"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
)

func setupCampaignTestDB(t *testing.T) *gorm.DB {
	gin.SetMode(gin.TestMode)
	db := testdb.SetupIsolatedDB(t, "shield_campaign_export",
		&models.Department{},
		&models.User{},
		&models.Repository{},
		&models.TaskType{},
		&models.TaskReport{},
		&models.CampaignFinding{},
		&models.Defect{},
	)
	models.DB = db
	return db
}

func TestDynamicCampaignUnclosedDefectsStats(t *testing.T) {
	db := setupCampaignTestDB(t)
	if db == nil {
		return
	}

	// 1. 创建部门、用户与代码仓
	dept := models.Department{Name: "基础架构部-" + time.Now().Format("150405.000")}
	assert.NoError(t, db.Create(&dept).Error)

	user := models.User{Name: "张三", Email: "zhangsan@example.com"}
	assert.NoError(t, db.Create(&user).Error)

	repo := models.Repository{
		Name:         "test-repo-core",
		URL:          "git@github.com:example/test-repo-core.git",
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
	}
	assert.NoError(t, db.Create(&repo).Error)

	// 2. 创建专项任务类型 (缺陷攻关模式)
	taskType := models.TaskType{
		Name:           "coredump",
		DisplayName:    "Coredump 风险分析",
		CampaignPath:   "coredump",
		IsCampaign:     true,
		GovernanceMode: models.GovernanceModeFullLedger,
	}
	assert.NoError(t, db.Create(&taskType).Error)

	// 3. 注入缺陷数据：
	//    - 1个 未关闭致命缺陷 (status: open)
	//    - 1个 未关闭严重缺陷 (status: analyzing)
	//    - 1个 已解决致命缺陷 (status: resolved)
	//    - 1个 已关闭严重缺陷 (status: closed)
	//    - 1个 已解决一般缺陷 (status: resolved)
	findings := []models.CampaignFinding{
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "src/core/ptr.c",
			LineNumber: "42",
			Title:      "空指针解引用高危",
			Severity:   "致命",
			Status:     "open",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "src/core/buf.c",
			LineNumber: "108",
			Title:      "缓冲区越界访问",
			Severity:   "严重",
			Status:     "analyzing",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "src/core/closed_ptr.c",
			LineNumber: "55",
			Title:      "已修复的历史空指针",
			Severity:   "致命",
			Status:     "resolved",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "src/core/closed_buf.c",
			LineNumber: "88",
			Title:      "已关闭的历史越界",
			Severity:   "严重",
			Status:     "closed",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "src/core/mem.c",
			LineNumber: "20",
			Title:      "已修复的一般缺陷",
			Severity:   "一般",
			Status:     "resolved",
			CreatedAt:  time.Now(),
		},
	}
	for i := range findings {
		assert.NoError(t, db.Create(&findings[i]).Error)
	}

	defects := []models.Defect{
		{TaskTypeID: taskType.ID, RepoID: repo.ID, CanonicalFingerprint: "fp1", IdentityKind: "ast", NormPath: "src/core/ptr.c", ScopeKey: "sk1", DefectClassMajor: "ptr", Severity: "致命", Status: "ACTIVE"},
		{TaskTypeID: taskType.ID, RepoID: repo.ID, CanonicalFingerprint: "fp2", IdentityKind: "ast", NormPath: "src/core/buf.c", ScopeKey: "sk2", DefectClassMajor: "buf", Severity: "严重", Status: "ACTIVE"},
		{TaskTypeID: taskType.ID, RepoID: repo.ID, CanonicalFingerprint: "fp3", IdentityKind: "ast", NormPath: "src/core/closed_ptr.c", ScopeKey: "sk3", DefectClassMajor: "ptr", Severity: "致命", Status: "RESOLVED"},
		{TaskTypeID: taskType.ID, RepoID: repo.ID, CanonicalFingerprint: "fp4", IdentityKind: "ast", NormPath: "src/core/closed_buf.c", ScopeKey: "sk4", DefectClassMajor: "buf", Severity: "严重", Status: "HUMAN_CLOSED"},
		{TaskTypeID: taskType.ID, RepoID: repo.ID, CanonicalFingerprint: "fp5", IdentityKind: "ast", NormPath: "src/core/mem.c", ScopeKey: "sk5", DefectClassMajor: "mem", Severity: "一般", Status: "RESOLVED"},
	}
	for i := range defects {
		assert.NoError(t, db.Create(&defects[i]).Error)
	}

	report := models.TaskReport{
		RepoID:     repo.ID,
		TaskTypeID: taskType.ID,
		Status:     "success",
	}
	assert.NoError(t, db.Create(&report).Error)

	// 4. 调用 FetchCampaignRepoSummaries 验证统计指标
	repoSummaries, err := FetchCampaignRepoSummaries(&taskType, "", "")
	assert.NoError(t, err)
	assert.Len(t, repoSummaries, 1)

	r := repoSummaries[0]
	assert.Equal(t, "test-repo-core", r.RepoName)
	assert.Equal(t, dept.Name, r.Department)
	assert.Equal(t, "张三", r.OwnerName)
	// 验证跟踪缺陷数、致命、严重仅统计未关闭项
	assert.Equal(t, 2, r.TotalIssues, "跟踪缺陷数 (total_issues) 应该仅为未关闭的 2 个")
	assert.Equal(t, 2, r.OpenIssues, "未关闭缺陷数 (open_issues) 应该为 2")
	assert.Equal(t, 1, r.Blocking, "未关闭致命数 (blocking) 应该为 1 (排除已 resolved 的 1 个)")
	assert.Equal(t, 1, r.Critical, "未关闭严重数 (critical) 应该为 1 (排除已 closed 的 1 个)")
	assert.Equal(t, 5, r.TotalDefects, "累计缺陷总数 (total_defects) 应该为 5")
	assert.Equal(t, 3, r.ResolvedIssues, "已解决/关闭数 (resolved_issues) 应该为 3")
	assert.Equal(t, 60.0, r.FixRate, "修复率应为 (3/5)*100 = 60.0%")
	assert.Equal(t, report.ID, r.LastTaskID, "LastTaskID 应该为最新报告的 ID")

	// 4.1 调用 FetchCampaignDeptSummaries 验证部门维度指标汇总
	deptSummaries, err := FetchCampaignDeptSummaries(&taskType)
	assert.NoError(t, err)
	assert.Len(t, deptSummaries, 1)
	d := deptSummaries[0]
	assert.Equal(t, dept.Name, d.Department)
	assert.Equal(t, 5, d.TotalIssues, "部门总审计缺陷数应该是累计缺陷数 open(2) + resolved(3) = 5")
	assert.Equal(t, 2, d.OpenIssues, "部门未整改缺陷数应该为 2")
	assert.Equal(t, 3, d.ResolvedIssues, "部门已整改缺陷数应该为 3")
	assert.Equal(t, 60.0, d.FixRate, "部门整改率应为 (3/5)*100 = 60.0%，而非 (3/2)*100 = 150.0%")

	// 5. 验证 GetDynamicCampaignRepos 与 GetDynamicCampaignDepartments HTTP 接口
	router := gin.New()
	campaignGroup := router.Group("/api/analysis/:campaign")
	campaignGroup.Use(func(c *gin.Context) {
		c.Set("taskType", &taskType)
		c.Next()
	})
	campaignGroup.GET("/repos", GetDynamicCampaignRepos)
	campaignGroup.GET("/departments", GetDynamicCampaignDepartments)

	req, _ := http.NewRequest("GET", "/api/analysis/coredump/repos", nil)
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusOK, resp.Code)
	var list []DynamicCampaignRepoSummary
	err = json.Unmarshal(resp.Body.Bytes(), &list)
	assert.NoError(t, err)
	assert.Len(t, list, 1)
	assert.Equal(t, 2, list[0].TotalIssues)
	assert.Equal(t, 1, list[0].Blocking)
	assert.Equal(t, 1, list[0].Critical)
	assert.Equal(t, report.ID, list[0].LastTaskID, "HTTP 响应中的 LastTaskID 应该匹配最新报告 ID")

	deptReq, _ := http.NewRequest("GET", "/api/analysis/coredump/departments", nil)
	deptResp := httptest.NewRecorder()
	router.ServeHTTP(deptResp, deptReq)

	assert.Equal(t, http.StatusOK, deptResp.Code)
	var deptList []DynamicCampaignDeptSummary
	err = json.Unmarshal(deptResp.Body.Bytes(), &deptList)
	assert.NoError(t, err)
	assert.Len(t, deptList, 1)
	assert.Equal(t, 5, deptList[0].TotalIssues, "API 返回的部门总审计缺陷数应为 5")
	assert.Equal(t, 2, deptList[0].OpenIssues, "API 返回的部门未整改缺陷数应为 2")
	assert.Equal(t, 3, deptList[0].ResolvedIssues, "API 返回的部门已整改缺陷数应为 3")
	assert.Equal(t, 60.0, deptList[0].FixRate, "API 返回的部门整改率应为 60.0%")
}

func TestExportDynamicCampaignDepartments(t *testing.T) {
	db := setupCampaignTestDB(t)
	if db == nil {
		return
	}

	// 1. 创建测试数据
	dept := models.Department{Name: "云原生与服务端-" + time.Now().Format("150405.000")}
	assert.NoError(t, db.Create(&dept).Error)

	user := models.User{Name: "李四", Email: "lisi@example.com"}
	assert.NoError(t, db.Create(&user).Error)

	repo := models.Repository{
		Name:         "cloud-server",
		URL:          "git@github.com:example/cloud-server.git",
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
	}
	assert.NoError(t, db.Create(&repo).Error)

	taskType := models.TaskType{
		Name:           "coredump-export",
		DisplayName:    "Coredump 风险分析",
		CampaignPath:   "coredump-export",
		IsCampaign:     true,
		GovernanceMode: models.GovernanceModeFullLedger,
	}
	assert.NoError(t, db.Create(&taskType).Error)

	finding := models.CampaignFinding{
		TaskTypeID: taskType.ID,
		RepoID:     repo.ID,
		FilePath:   "main.go",
		LineNumber: "10",
		Title:      "测试缺陷",
		Severity:   "致命",
		Status:     "open",
		CreatedAt:  time.Now(),
	}
	assert.NoError(t, db.Create(&finding).Error)

	defect := models.Defect{
		TaskTypeID:           taskType.ID,
		RepoID:               repo.ID,
		CanonicalFingerprint: "fp-export-1",
		IdentityKind:         "ast",
		NormPath:             "main.go",
		ScopeKey:             "sk-main",
		DefectClassMajor:     "ptr",
		Severity:             "致命",
		Status:               "ACTIVE",
	}
	assert.NoError(t, db.Create(&defect).Error)

	report := models.TaskReport{
		TaskTypeID: taskType.ID,
		RepoID:     repo.ID,
		Status:     "success",
		CreatedAt:  time.Now(),
	}
	assert.NoError(t, db.Create(&report).Error)

	// 2. 路由测试
	router := gin.New()
	campaignGroup := router.Group("/api/analysis/:campaign")
	campaignGroup.Use(func(c *gin.Context) {
		c.Set("taskType", &taskType)
		c.Next()
	})
	campaignGroup.GET("/departments/export", ExportDynamicCampaignDepartments)

	req, _ := http.NewRequest("GET", "/api/analysis/coredump-export/departments/export", nil)
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusOK, resp.Code)
	assert.Equal(t, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", resp.Header().Get("Content-Type"))
	assert.Contains(t, resp.Header().Get("Content-Disposition"), "attachment; filename=")

	// 3. 读取并解析导出的 Excel 内容
	excelFile, err := excelize.OpenReader(bytes.NewReader(resp.Body.Bytes()))
	assert.NoError(t, err)
	defer func() { _ = excelFile.Close() }()

	sheetList := excelFile.GetSheetList()
	assert.Contains(t, sheetList, "部门治理排行榜")
	assert.Len(t, sheetList, 1, "应该只生成单个二层可折叠的 Sheet")

	// 验证 Sheet 部门治理排行榜表头、部门行、子代码仓行
	rows, err := excelFile.GetRows("部门治理排行榜")
	assert.NoError(t, err)
	assert.GreaterOrEqual(t, len(rows), 3)

	// 表头
	assert.Equal(t, "序号/排名", rows[0][0])
	assert.Equal(t, "部门 / 代码仓", rows[0][1])
	assert.Equal(t, "负责人 / 覆盖仓", rows[0][2])
	assert.Equal(t, "审计缺陷数", rows[0][3])
	assert.Equal(t, "未关闭缺陷数", rows[0][4])
	assert.Equal(t, "致命(未关闭)", rows[0][5])
	assert.Equal(t, "严重(未关闭)", rows[0][6])

	// 一级部门行
	assert.Equal(t, "1", rows[1][0])
	assert.Equal(t, dept.Name, rows[1][1])
	assert.Equal(t, "1/1 仓", rows[1][2])
	assert.Equal(t, "1", rows[1][3]) // 部门总累计缺陷(审计缺陷数)
	assert.Equal(t, "1", rows[1][4]) // 部门未关闭缺陷数
	assert.Equal(t, "1", rows[1][5]) // 部门未关闭致命
	assert.Equal(t, "0", rows[1][6]) // 部门未关闭严重

	// 二级子代码仓行 (大纲级别 1)
	assert.Equal(t, "1.1", rows[2][0])
	assert.Contains(t, rows[2][1], "cloud-server")
	assert.Equal(t, "李四", rows[2][2])
	assert.Equal(t, "1", rows[2][3]) // 代码仓审计缺陷数
	assert.Equal(t, "1", rows[2][4]) // 代码仓未关闭缺陷数
	assert.Equal(t, "1", rows[2][5]) // 致命(未关闭)
	assert.Equal(t, "0", rows[2][6]) // 严重(未关闭)
}

func TestExportDynamicCampaignDepartments_EntityAssessment(t *testing.T) {
	db := setupCampaignTestDB(t)
	if db == nil {
		return
	}

	dept := models.Department{Name: "效能测试部-" + time.Now().Format("150405.000")}
	assert.NoError(t, db.Create(&dept).Error)

	user := models.User{Name: "王五", Email: "wangwu@example.com"}
	assert.NoError(t, db.Create(&user).Error)

	repo := models.Repository{
		Name:         "ut-service",
		URL:          "git@github.com:example/ut-service.git",
		DepartmentID: &dept.ID,
		OwnerID:      user.ID,
	}
	assert.NoError(t, db.Create(&repo).Error)

	taskType := models.TaskType{
		Name:           "ut",
		DisplayName:    "单测有效性分析",
		CampaignPath:   "ut",
		IsCampaign:     true,
		GovernanceMode: models.GovernanceModeEntityAssessment,
	}
	assert.NoError(t, db.Create(&taskType).Error)

	// 注入 4 个用例：2个合格，1个致命，1个严重
	findings := []models.CampaignFinding{
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "tests/case1_test.go",
			LineNumber: "10",
			Title:      "TestCase1",
			Severity:   "合格",
			Status:     "closed",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "tests/case2_test.go",
			LineNumber: "20",
			Title:      "TestCase2",
			Severity:   "合格",
			Status:     "closed",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "tests/case3_test.go",
			LineNumber: "30",
			Title:      "TestCase3_DeadAssertion",
			Severity:   "致命",
			Status:     "open",
			CreatedAt:  time.Now(),
		},
		{
			TaskTypeID: taskType.ID,
			RepoID:     repo.ID,
			FilePath:   "tests/case4_test.go",
			LineNumber: "40",
			Title:      "TestCase4_EmptyTest",
			Severity:   "严重",
			Status:     "open",
			CreatedAt:  time.Now(),
		},
	}
	for i := range findings {
		assert.NoError(t, db.Create(&findings[i]).Error)
	}

	router := gin.New()
	campaignGroup := router.Group("/api/analysis/:campaign")
	campaignGroup.Use(func(c *gin.Context) {
		c.Set("taskType", &taskType)
		c.Next()
	})
	campaignGroup.GET("/departments/export", ExportDynamicCampaignDepartments)

	req, _ := http.NewRequest("GET", "/api/analysis/ut/departments/export", nil)
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)

	assert.Equal(t, http.StatusOK, resp.Code)

	excelFile, err := excelize.OpenReader(bytes.NewReader(resp.Body.Bytes()))
	assert.NoError(t, err)
	defer func() { _ = excelFile.Close() }()

	sheetList := excelFile.GetSheetList()
	assert.Contains(t, sheetList, "部门评估排行榜")

	rows, err := excelFile.GetRows("部门评估排行榜")
	assert.NoError(t, err)
	assert.GreaterOrEqual(t, len(rows), 3)

	// 验证实体模式拓展后的表头 (9列)
	assert.Equal(t, "序号/排名", rows[0][0])
	assert.Equal(t, "部门 / 代码仓", rows[0][1])
	assert.Equal(t, "负责人 / 覆盖仓", rows[0][2])
	assert.Equal(t, "用例总数", rows[0][3])
	assert.Equal(t, "合格用例", rows[0][4])
	assert.Equal(t, "致命", rows[0][5])
	assert.Equal(t, "严重", rows[0][6])
	assert.Equal(t, "用例合格率", rows[0][7])
	assert.Equal(t, "最近扫描", rows[0][8])

	// 验证一级部门行数值
	assert.Equal(t, "1", rows[1][0])
	assert.Equal(t, dept.Name, rows[1][1])
	assert.Equal(t, "4", rows[1][3])     // 总用例数
	assert.Equal(t, "2", rows[1][4])     // 合格用例数
	assert.Equal(t, "1", rows[1][5])     // 致命数
	assert.Equal(t, "1", rows[1][6])     // 严重数
	assert.Equal(t, "50.0%", rows[1][7]) // 合格率

	// 验证二级代码仓行数值
	assert.Equal(t, "1.1", rows[2][0])
	assert.Contains(t, rows[2][1], "ut-service")
	assert.Equal(t, "王五", rows[2][2])
	assert.Equal(t, "4", rows[2][3])
	assert.Equal(t, "2", rows[2][4])
	assert.Equal(t, "1", rows[2][5])
	assert.Equal(t, "1", rows[2][6])
	assert.Equal(t, "50%", rows[2][7])
}
