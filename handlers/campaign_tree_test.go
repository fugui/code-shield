package handlers

import (
	"testing"
	"time"

	"code-shield/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func uintPtr(v uint) *uint {
	return &v
}

func TestAggregateCampaignDeptTree_RollupAndDuplicateNames(t *testing.T) {
	now := time.Now()
	depts := []models.Department{
		{ID: 1, Name: "平台研发部", Level: 0, DeptPath: "平台研发部"},
		{ID: 2, Name: "基础架构组", ParentID: uintPtr(1), Level: 1, DeptPath: "平台研发部/基础架构组"},
		{ID: 3, Name: "产品研发部", Level: 0, DeptPath: "产品研发部"},
		{ID: 4, Name: "基础架构组", ParentID: uintPtr(3), Level: 1, DeptPath: "产品研发部/基础架构组"},
		{ID: 5, Name: "空部门分支", ParentID: uintPtr(1), Level: 1, DeptPath: "平台研发部/空部门分支"},
	}

	repos := []DynamicCampaignRepoSummary{
		{
			RepoID:         101,
			RepoName:       "platform-root-repo",
			DepartmentID:   uintPtr(1),
			Department:     "平台研发部",
			DeptPath:       "平台研发部",
			OpenIssues:     2,
			ResolvedIssues: 3,
			PassCount:      3,
			Blocking:       1,
			Critical:       0,
			LastScanTime:   now,
		},
		{
			RepoID:         102,
			RepoName:       "infra-a-repo",
			DepartmentID:   uintPtr(2),
			Department:     "基础架构组",
			DeptPath:       "平台研发部/基础架构组",
			OpenIssues:     4,
			ResolvedIssues: 6,
			PassCount:      6,
			Blocking:       2,
			Critical:       1,
			LastScanTime:   now,
		},
		{
			RepoID:         103,
			RepoName:       "infra-b-repo",
			DepartmentID:   uintPtr(4),
			Department:     "基础架构组",
			DeptPath:       "产品研发部/基础架构组",
			OpenIssues:     1,
			ResolvedIssues: 1,
			PassCount:      1,
			Blocking:       0,
			Critical:       2,
			LastScanTime:   time.Time{},
		},
		{
			RepoID:         104,
			RepoName:       "orphan-repo",
			DepartmentID:   nil,
			Department:     "未分配部门",
			DeptPath:       "未分配部门",
			OpenIssues:     3,
			ResolvedIssues: 1,
			PassCount:      1,
			Blocking:       1,
			Critical:       1,
			LastScanTime:   now,
		},
	}

	summaries := AggregateCampaignDeptTree(depts, repos)
	byID := make(map[uint]DynamicCampaignDeptSummary, len(summaries))
	for _, s := range summaries {
		byID[s.DepartmentID] = s
	}

	// 空部门分支不应出现
	_, hasEmptyBranch := byID[5]
	assert.False(t, hasEmptyBranch)

	// 父节点平台研发部应汇总自身(101) + 子部门(102)
	plat, ok := byID[1]
	require.True(t, ok)
	assert.True(t, plat.HasChildren)
	assert.Equal(t, 2, plat.TotalRepos)
	assert.Equal(t, 2, plat.ScannedRepos)
	assert.Equal(t, 15, plat.TotalIssues)
	assert.Equal(t, 6, plat.OpenIssues)
	assert.Equal(t, 9, plat.ResolvedIssues)
	assert.Equal(t, 3, plat.Blocking)
	assert.Equal(t, 1, plat.Critical)
	assert.InDelta(t, 60.0, plat.FixRate, 0.01)

	// 同名不同父级的“基础架构组”应严格隔离，不合并也不双倍计数
	infraA, ok := byID[2]
	require.True(t, ok)
	assert.False(t, infraA.HasChildren)
	assert.Equal(t, "平台研发部/基础架构组", infraA.DeptPath)
	assert.Equal(t, 1, infraA.TotalRepos)
	assert.Equal(t, 4, infraA.OpenIssues)
	assert.Equal(t, 2, infraA.Blocking)

	infraB, ok := byID[4]
	require.True(t, ok)
	assert.Equal(t, "产品研发部/基础架构组", infraB.DeptPath)
	assert.Equal(t, 1, infraB.TotalRepos)
	assert.Equal(t, 0, infraB.ScannedRepos)
	assert.Equal(t, 1, infraB.OpenIssues)
	assert.Equal(t, 2, infraB.Critical)

	// 产品研发部仅从子节点4向上汇总
	prod, ok := byID[3]
	require.True(t, ok)
	assert.True(t, prod.HasChildren)
	assert.Equal(t, 1, prod.TotalRepos)
	assert.Equal(t, 2, prod.TotalIssues)
	assert.Equal(t, 2, prod.Critical)

	// 未分配仓库应独立归入 department_id = 0
	unassigned, ok := byID[0]
	require.True(t, ok)
	assert.Equal(t, "未分配部门", unassigned.Department)
	assert.Equal(t, 1, unassigned.TotalRepos)
	assert.Equal(t, 4, unassigned.TotalIssues)
	assert.Equal(t, 3, unassigned.OpenIssues)
	assert.Equal(t, 1, unassigned.Blocking)
}
