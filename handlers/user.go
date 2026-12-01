package handlers

import (
	depttree "code-common/backend/depttree"
	"code-shield/models"
	"encoding/csv"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func GetUsers(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "25"))
	search := c.Query("search")

	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 15
	}
	if pageSize > 1000 {
		pageSize = 1000
	}

	query := models.DB.Model(&models.User{})

	if search != "" {
		likeVal := "%" + search + "%"
		query = query.Joins("LEFT JOIN departments ON users.department_id = departments.id").
			Where("users.name LIKE ? OR users.email LIKE ? OR users.employee_id LIKE ? OR departments.name LIKE ? OR departments.dept_path LIKE ?", likeVal, likeVal, likeVal, likeVal, likeVal)
	}

	deptIDStr := strings.TrimSpace(c.Query("department_id"))
	if deptIDStr != "" {
		if deptIDStr == "0" || strings.EqualFold(deptIDStr, "unassigned") {
			query = query.Where("users.department_id IS NULL")
		} else if deptID, err := strconv.Atoi(deptIDStr); err == nil && deptID > 0 {
			if subtreeIDs, err := depttree.ResolveSubtreeIDs(models.DB, uint(deptID)); err == nil && len(subtreeIDs) > 0 {
				query = query.Where("users.department_id IN ?", subtreeIDs)
			} else {
				query = query.Where("users.department_id = ?", deptID)
			}
		}
	}

	idStr := c.Query("id")
	if idStr != "" {
		if id, err := strconv.Atoi(idStr); err == nil && id > 0 {
			query = query.Where("users.id = ?", id)
		}
	}

	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to count users"})
		return
	}

	var users []models.User
	offset := (page - 1) * pageSize
	if err := query.Preload("Department").Order("users.last_login desc, users.created_at desc").Offset(offset).Limit(pageSize).Find(&users).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch users"})
		return
	}

	// 隐去密码
	for i := range users {
		users[i].Password = ""
	}

	totalPages := int((total + int64(pageSize) - 1) / int64(pageSize))

	c.JSON(http.StatusOK, gin.H{
		"items":      users,
		"total":      total,
		"page":       page,
		"pageSize":   pageSize,
		"totalPages": totalPages,
	})
}

// ExportUsers exports all users as CSV
func ExportUsers(c *gin.Context) {
	var users []models.User
	models.DB.Preload("Department").Order("name asc").Find(&users)

	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=users.csv")

	c.Writer.Write([]byte{0xEF, 0xBB, 0xBF})

	writer := csv.NewWriter(c.Writer)
	defer writer.Flush()

	writer.Write([]string{"工号", "姓名", "部门", "邮箱", "激活状态", "注册方式", "角色", "创建时间"})
	for _, u := range users {
		deptName := ""
		if u.Department != nil {
			deptName = u.Department.DeptPath
			if deptName == "" {
				deptName = u.Department.Name
			}
		}
		status := "禁用"
		if u.IsActive {
			status = "启用"
		}
		role := strings.Join(u.GetRoles(), ", ")
		if role == "" {
			role = "普通用户"
		}
		writer.Write([]string{
			u.EmployeeID,
			u.Name,
			deptName,
			u.Email,
			status,
			u.RegMethod,
			role,
			u.CreatedAt.Format("2006-01-02 15:04:05"),
		})
	}
}
