package handlers

import (
	depttree "code-common/backend/depttree"
	"code-shield/models"
	"encoding/csv"
	"fmt"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
)

func GetDepartments(c *gin.Context) {
	var depts []models.Department
	if err := models.DB.Preload("Leader").Order("level asc, id asc").Find(&depts).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	type deptCountRow struct {
		DepartmentID uint  `gorm:"column:department_id"`
		Count        int64 `gorm:"column:count"`
	}

	directUsers := make(map[uint]int64)
	var userRows []deptCountRow
	if err := models.DB.Model(&models.User{}).
		Select("department_id, COUNT(*) as count").
		Where("department_id IS NOT NULL").
		Group("department_id").
		Scan(&userRows).Error; err == nil {
		for _, r := range userRows {
			directUsers[r.DepartmentID] = r.Count
		}
	}

	directRepos := make(map[uint]int64)
	var repoRows []deptCountRow
	if err := models.DB.Model(&models.Repository{}).
		Select("department_id, COUNT(*) as count").
		Where("department_id IS NOT NULL").
		Group("department_id").
		Scan(&repoRows).Error; err == nil {
		for _, r := range repoRows {
			directRepos[r.DepartmentID] = r.Count
		}
	}

	depttree.RollupCounts(depts, directUsers, directRepos)
	c.JSON(http.StatusOK, depts)
}

// ExportDepartments exports all departments as CSV
func ExportDepartments(c *gin.Context) {
	var depts []models.Department
	models.DB.Preload("Leader").Order("level asc, id asc").Find(&depts)

	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=departments.csv")

	c.Writer.Write([]byte{0xEF, 0xBB, 0xBF})

	writer := csv.NewWriter(c.Writer)
	defer writer.Flush()

	writer.Write([]string{"ID", "部门名称", "层级路径", "负责人ID", "负责人姓名", "创建时间"})
	for _, d := range depts {
		leaderIDStr := ""
		leaderName := ""
		if d.Leader != nil {
			leaderIDStr = strconv.Itoa(int(d.Leader.ID))
			leaderName = d.Leader.Name
		}
		deptPath := d.DeptPath
		if deptPath == "" {
			deptPath = d.Name
		}
		writer.Write([]string{
			fmt.Sprintf("%d", d.ID),
			d.Name,
			deptPath,
			leaderIDStr,
			leaderName,
			d.CreatedAt.Format("2006-01-02 15:04:05"),
		})
	}
}
