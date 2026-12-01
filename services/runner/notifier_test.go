package runner

import (
	"testing"

	"code-shield/models"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func setupNotifierSQLiteDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&models.Department{}, &models.User{}, &models.Repository{}))
	return db
}

func TestResolveNotifyRecipients_BacktracksNearestLeader(t *testing.T) {
	db := setupNotifierSQLiteDB(t)

	rootLeader := models.User{Name: "总监", Email: "director@example.com"}
	subLeader := models.User{Name: "组长", Email: "teamlead@example.com"}
	owner := models.User{Name: "开发者", Email: "dev@example.com"}
	require.NoError(t, db.Create(&rootLeader).Error)
	require.NoError(t, db.Create(&subLeader).Error)
	require.NoError(t, db.Create(&owner).Error)

	// root (有leader) -> mid (无leader) -> leaf (无leader)
	rootDept := models.Department{Name: "技术中心", LeaderID: &rootLeader.ID, Level: 0}
	require.NoError(t, db.Create(&rootDept).Error)
	rootDept.IDPath = "/1/"
	require.NoError(t, db.Save(&rootDept).Error)

	midDept := models.Department{Name: "平台部", ParentID: &rootDept.ID, Level: 1}
	require.NoError(t, db.Create(&midDept).Error)

	leafDept := models.Department{Name: "质量小组", ParentID: &midDept.ID, Level: 2}
	require.NoError(t, db.Create(&leafDept).Error)

	deptWithLeader := models.Department{Name: "安全小组", ParentID: &midDept.ID, LeaderID: &subLeader.ID, Level: 2}
	require.NoError(t, db.Create(&deptWithLeader).Error)

	repoLeaf := models.Repository{
		Name:         "leaf-repo",
		URL:          "git@example.com:leaf.git",
		OwnerID:      owner.ID,
		DepartmentID: &leafDept.ID,
	}
	require.NoError(t, db.Create(&repoLeaf).Error)

	repoDirectLeader := models.Repository{
		Name:         "direct-leader-repo",
		URL:          "git@example.com:direct.git",
		OwnerID:      owner.ID,
		DepartmentID: &deptWithLeader.ID,
	}
	require.NoError(t, db.Create(&repoDirectLeader).Error)

	// 1. 叶子部门无负责人时，沿 parent_id 向上回溯到根部门负责人
	to, cc := resolveNotifyRecipients(db, repoLeaf, models.TaskType{}, "")
	assert.Equal(t, []string{"dev@example.com"}, to)
	assert.Equal(t, []string{"director@example.com"}, cc)

	// 2. 直属部门已有负责人时，直接使用直属负责人
	to2, cc2 := resolveNotifyRecipients(db, repoDirectLeader, models.TaskType{}, "")
	assert.Equal(t, []string{"dev@example.com"}, to2)
	assert.Equal(t, []string{"teamlead@example.com"}, cc2)

	// 3. 指定单人收件人时，不发默认 CC
	to3, cc3 := resolveNotifyRecipients(db, repoLeaf, models.TaskType{}, "manual@example.com")
	assert.Equal(t, []string{"manual@example.com"}, to3)
	assert.Empty(t, cc3)
}
