BINARY          := code-shield-server
FRONTEND_DIR    := frontend
DIST_DIR        := $(FRONTEND_DIR)/dist
NODE_MODULES    := $(FRONTEND_DIR)/node_modules

include ../code-common/build-utils/version.mk
LDFLAGS         := $(VERSION_LDFLAGS)

COMMON_DIR      := ../code-common/frontend/src
COMMON_SRCS     := $(shell find $(COMMON_DIR) -type f 2>/dev/null)

# 自动收集前端与后端源码依赖
FRONTEND_SRCS   := $(shell find $(FRONTEND_DIR) -type f -not -path "*/node_modules/*" -not -path "*/dist/*" 2>/dev/null) $(COMMON_SRCS)
BACKEND_SRCS    := $(shell find . -type f \( -name "*.go" -o -name "go.mod" -o -name "go.sum" \) -not -path "*/$(FRONTEND_DIR)/*" -not -path "*/.git/*")

.PHONY: all build install frontend backend clean clean-bin run test test-db-gc lint lint-arch

# 默认运行目标
all: build

# 完整打包构建
build: $(BINARY)

# 依赖安装 (node_modules)
install: $(NODE_MODULES)

$(NODE_MODULES): $(FRONTEND_DIR)/package.json
	cd $(FRONTEND_DIR) && ( [ -d node_modules ] || npm install --no-package-lock )
	@touch $(NODE_MODULES)

# 编译构建前端静态资产 (dist/)
frontend: $(DIST_DIR)

$(DIST_DIR): $(NODE_MODULES) $(FRONTEND_SRCS)
	cd $(FRONTEND_DIR) && npm run build
	@touch $(DIST_DIR)

# 编译后端可执行文件
backend: $(BINARY)

$(BINARY): $(BACKEND_SRCS) $(DIST_DIR)
	go mod download
	go build -ldflags "$(LDFLAGS)" -o $(BINARY)

# 清理构建产物
clean:
	rm -rf $(DIST_DIR) $(BINARY)

# 仅清理后端二进制（保留 frontend/dist 供增量复用）
clean-bin:
	rm -f $(BINARY)

# 清理异常中断残留的孤儿测试库（code_test_*）
test-db-gc:
	@bash ../code-common/scripts/test-db-gc.sh

# 运行单元测试
test:
	go test ./...

# 快捷启动命令
run: build
	./$(BINARY)

# 执行代码风格与语法检查
lint: $(NODE_MODULES) lint-arch
	@echo "Running linter..."
	cd $(FRONTEND_DIR) && npm run lint

# 执行架构防腐静态门禁检查
lint-arch:
	@echo "Checking architecture boundaries (ArchGuard)..."
	@if grep -rn "models\.DB" services/engines/; then \
		echo "❌ [ArchGuard Failed] Execution engines must not access models.DB directly!"; \
		exit 1; \
	fi
	@if grep -rn "code-shield/services/engines\|code-shield/services/runner" services/invoker/; then \
		echo "❌ [ArchGuard Failed] Invoker driver must not depend on engines or runner!"; \
		exit 1; \
	fi
	@if grep -rn "code-shield/services\"" services/runner/; then \
		echo "❌ [ArchGuard Failed] Runner must not circularly depend on root services package!"; \
		exit 1; \
	fi
	node ../code-common/scripts/check-overlay-guard.mjs $(FRONTEND_DIR)/src
	node ../code-common/scripts/check-select-guard.mjs $(FRONTEND_DIR)/src
	@echo "✅ [ArchGuard Passed] All architectural boundaries are clean and valid."
