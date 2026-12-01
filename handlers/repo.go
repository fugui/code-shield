package handlers

import (
	depttree "code-common/backend/depttree"
	"code-shield/models"
	"encoding/csv"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ArchProductOption 表示顶层产品/系统候选项 DTO
type ArchProductOption struct {
	ID         uint   `json:"id"`
	Identifier string `json:"identifier"`
	NameCn     string `json:"name_cn"`
	NameEn     string `json:"name_en"`
}

// ArchSubsystemOption 表示隶属于某产品的子系统候选项 DTO
type ArchSubsystemOption struct {
	ID          uint   `json:"id"`
	ParentID    *uint  `json:"parent_id"`
	Identifier  string `json:"identifier"`
	NameCn      string `json:"name_cn"`
	NameEn      string `json:"name_en"`
	ProductName string `json:"product_name"`
}

func archDisplayName(el models.ArchitectureElement) string {
	if s := strings.TrimSpace(el.NameCn); s != "" {
		return s
	}
	if s := strings.TrimSpace(el.NameEn); s != "" {
		return s
	}
	return strings.TrimSpace(el.Identifier)
}

func collectArchElementKeys(el models.ArchitectureElement) []string {
	seen := make(map[string]struct{}, 3)
	out := make([]string, 0, 3)
	for _, raw := range []string{el.Identifier, el.NameCn, el.NameEn} {
		k := strings.ToLower(strings.TrimSpace(raw))
		if k != "" {
			if _, ok := seen[k]; !ok {
				seen[k] = struct{}{}
				out = append(out, k)
			}
		}
	}
	return out
}

// GetArchOptions 返回共享架构元素表中的产品/系统与子系统两级联动选项
func GetArchOptions(c *gin.Context) {
	if models.DB == nil || !models.DB.Migrator().HasTable(&models.ArchitectureElement{}) {
		c.JSON(http.StatusOK, gin.H{
			"products":   []ArchProductOption{},
			"subsystems": []ArchSubsystemOption{},
		})
		return
	}

	var products []models.ArchitectureElement
	if err := models.DB.Where("type = ?", "product").Order("id ASC").Find(&products).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "查询产品列表失败: " + err.Error()})
		return
	}

	var subsystems []models.ArchitectureElement
	if err := models.DB.Where("type = ?", "subsystem").Order("parent_id ASC, name_cn ASC, identifier ASC").Find(&subsystems).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "查询子系统列表失败: " + err.Error()})
		return
	}

	prodNameMap := make(map[uint]string, len(products))
	prodOpts := make([]ArchProductOption, 0, len(products))
	for _, p := range products {
		prodNameMap[p.ID] = archDisplayName(p)
		prodOpts = append(prodOpts, ArchProductOption{
			ID:         p.ID,
			Identifier: p.Identifier,
			NameCn:     p.NameCn,
			NameEn:     p.NameEn,
		})
	}

	subOpts := make([]ArchSubsystemOption, 0, len(subsystems))
	for _, s := range subsystems {
		prodName := ""
		if s.ParentID != nil {
			prodName = prodNameMap[*s.ParentID]
		}
		subOpts = append(subOpts, ArchSubsystemOption{
			ID:          s.ID,
			ParentID:    s.ParentID,
			Identifier:  s.Identifier,
			NameCn:      s.NameCn,
			NameEn:      s.NameEn,
			ProductName: prodName,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"products":   prodOpts,
		"subsystems": subOpts,
	})
}

// applyRepoArchFilter 根据 product_id / subsystem_id / legacy service_group 统一组装仓库查询条件
func applyRepoArchFilter(db *gorm.DB, query *gorm.DB, tablePrefix string, productIDStr string, subsystemIDStr string, serviceGroup string, exactServiceGroup bool) *gorm.DB {
	subCol := tablePrefix + "subsystem_id"
	sgCol := tablePrefix + "service_group"
	hasArchTable := db != nil && db.Migrator().HasTable(&models.ArchitectureElement{})

	if subsystemIDStr != "" {
		if subID, err := strconv.ParseUint(subsystemIDStr, 10, 64); err == nil && subID > 0 {
			if hasArchTable {
				var subElem models.ArchitectureElement
				if err := db.Where("id = ? AND type = ?", uint(subID), "subsystem").First(&subElem).Error; err == nil {
					keys := collectArchElementKeys(subElem)
					if len(keys) > 0 {
						return query.Where(
							fmt.Sprintf("(%s = ? OR (%s IS NULL AND LOWER(%s) IN ?))", subCol, subCol, sgCol),
							uint(subID), keys,
						)
					}
				}
			}
			return query.Where(fmt.Sprintf("%s = ?", subCol), uint(subID))
		}
	}

	if productIDStr != "" {
		if prodID, err := strconv.ParseUint(productIDStr, 10, 64); err == nil && prodID > 0 {
			if !hasArchTable {
				return query.Where("1 = 0")
			}
			var subs []models.ArchitectureElement
			if err := db.Where("type = ? AND parent_id = ?", "subsystem", uint(prodID)).Find(&subs).Error; err != nil || len(subs) == 0 {
				return query.Where("1 = 0")
			}
			subIDs := make([]uint, 0, len(subs))
			candKeys := make([]string, 0, len(subs)*2)
			for _, s := range subs {
				subIDs = append(subIDs, s.ID)
				candKeys = append(candKeys, collectArchElementKeys(s)...)
			}
			// 检查全局所有子系统，避免把跨产品重名 service_group 的历史未绑定仓误归入当前产品
			var allSubs []models.ArchitectureElement
			globalKeyCount := make(map[string]int)
			if err := db.Where("type = ?", "subsystem").Find(&allSubs).Error; err == nil {
				for _, s := range allSubs {
					for _, k := range collectArchElementKeys(s) {
						globalKeyCount[k]++
					}
				}
			}
			uniqueKeys := make([]string, 0, len(candKeys))
			seenUnique := make(map[string]struct{})
			for _, k := range candKeys {
				if globalKeyCount[k] <= 1 {
					if _, ok := seenUnique[k]; !ok {
						seenUnique[k] = struct{}{}
						uniqueKeys = append(uniqueKeys, k)
					}
				}
			}
			if len(uniqueKeys) > 0 {
				return query.Where(
					fmt.Sprintf("(%s IN ? OR (%s IS NULL AND LOWER(%s) IN ?))", subCol, subCol, sgCol),
					subIDs, uniqueKeys,
				)
			}
			return query.Where(fmt.Sprintf("%s IN ?", subCol), subIDs)
		}
	}

	if serviceGroup != "" {
		if exactServiceGroup {
			return query.Where(fmt.Sprintf("%s = ?", sgCol), serviceGroup)
		}
		return query.Where(fmt.Sprintf("%s LIKE ?", sgCol), "%"+serviceGroup+"%")
	}
	return query
}

func GetRepos(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("pageSize", "25"))
	deptID := strings.TrimSpace(c.Query("department_id"))
	if deptID == "" {
		deptID = strings.TrimSpace(c.Query("team_id")) // fallback
	}
	productID := strings.TrimSpace(c.Query("product_id"))
	subsystemID := strings.TrimSpace(c.Query("subsystem_id"))
	serviceGroup := c.Query("service_group")
	owner := c.Query("owner")

	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 15
	}
	if pageSize > 10000 {
		pageSize = 10000
	}

	query := models.DB.Model(&models.Repository{})

	if deptID != "" {
		if deptID == "0" || strings.EqualFold(deptID, "unassigned") {
			query = query.Where("department_id IS NULL")
		} else if parsedID, err := strconv.ParseUint(deptID, 10, 64); err == nil && parsedID > 0 {
			if subtreeIDs, err := depttree.ResolveSubtreeIDs(models.DB, uint(parsedID)); err == nil && len(subtreeIDs) > 0 {
				query = query.Where("department_id IN ?", subtreeIDs)
			} else {
				query = query.Where("department_id = ?", parsedID)
			}
		}
	}
	query = applyRepoArchFilter(models.DB, query, "repositories.", productID, subsystemID, serviceGroup, false)
	if owner != "" {
		query = query.Joins("LEFT JOIN users ON repositories.owner_id = users.id").
			Where("users.name LIKE ? OR users.employee_id LIKE ? OR users.email LIKE ?", "%"+owner+"%", "%"+owner+"%", "%"+owner+"%")
	}

	var total int64
	query.Session(&gorm.Session{}).Count(&total)

	var repos []models.Repository
	offset := (page - 1) * pageSize
	query.Preload("Department").Preload("Owner").Offset(offset).Limit(pageSize).Find(&repos)

	if len(repos) > 0 {
		var repoIDs []uint
		for _, r := range repos {
			repoIDs = append(repoIDs, r.ID)
		}
		type ReportCount struct {
			RepoID uint
			Count  int64
		}
		var counts []ReportCount
		models.DB.Model(&models.TaskReport{}).
			Select("repo_id, COUNT(*) as count").
			Where("repo_id IN ?", repoIDs).
			Group("repo_id").
			Scan(&counts)

		countMap := make(map[uint]int64)
		for _, c := range counts {
			countMap[c.RepoID] = c.Count
		}

		for i := range repos {
			repos[i].ReportCount = countMap[repos[i].ID]
		}
	}

	totalPages := int((total + int64(pageSize) - 1) / int64(pageSize))

	c.JSON(http.StatusOK, gin.H{
		"items":      repos,
		"total":      total,
		"page":       page,
		"pageSize":   pageSize,
		"totalPages": totalPages,
	})
}

// ExportRepos exports all repositories as CSV
func ExportRepos(c *gin.Context) {
	var repos []models.Repository
	models.DB.Preload("Department").Preload("Owner").Find(&repos)

	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=repositories.csv")

	c.Writer.Write([]byte{0xEF, 0xBB, 0xBF})

	writer := csv.NewWriter(c.Writer)
	defer writer.Flush()

	writer.Write([]string{"ID", "代码仓名称", "Repo URL", "归属部门", "负责人ID", "负责人姓名", "分支", "服务组", "创建时间"})
	for _, r := range repos {
		deptName := ""
		if r.Department != nil {
			deptName = r.Department.DeptPath
			if deptName == "" {
				deptName = r.Department.Name
			}
		}
		ownerIDStr := ""
		ownerName := ""
		if r.Owner.ID != 0 {
			ownerName = r.Owner.Name
			ownerIDStr = r.Owner.EmployeeID
			if ownerIDStr == "" {
				ownerIDStr = r.Owner.Email
			}
		}
		writer.Write([]string{
			fmt.Sprintf("%d", r.ID),
			r.Name,
			r.URL,
			deptName,
			ownerIDStr,
			ownerName,
			r.Branch,
			r.ServiceGroup,
			r.CreatedAt.Format("2006-01-02 15:04:05"),
		})
	}
}
