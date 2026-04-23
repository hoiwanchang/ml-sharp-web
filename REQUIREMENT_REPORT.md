# Photo Splat Wall — 需求报告

> 生成时间：2026-04-23
> 项目版本：0.1.0
> 仓库：https://git.icm.sustech.edu.cn/icm-apps/ml-sharp-web.git
> 当前提交：`fd49f75` (main)

---

## 1. 项目概述

**Photo Splat Wall** 是一个基于 Apple ml-sharp 的 3D 高斯泼溅（3D Gaussian Splatting）照片画廊 Web 应用。用户上传图片后，后端使用 Apple 的 ml-sharp 模型从单张 2D 照片推理出 3D 深度信息，生成 `.ply` 格式的高斯泼溅数据，并可进一步渲染为带视差效果的 MP4 视频。前端提供瀑布流网格浏览、3D 实时交互查看器和视频播放器。

**核心技术栈：**
- **后端：** FastAPI + Python 3.13 + uv + SQLite-JSON 数据库
- **ML：** Apple ml-sharp（CUDA GPU 加速，PyTorch）
- **前端：** Vanilla JS + CSS Grid + Three.js + GaussianSplats3D
- **部署：** systemd 服务 + Docker（可选）

---

## 2. 功能需求

### 2.1 照片管理

| 功能 | 端点 | 说明 |
|------|------|------|
| 上传照片 | `POST /api/photos/upload` | 支持 JPG/PNG/WebP，最大 20MB |
| 照片列表 | `GET /api/photos` | 分页（默认 24 张/页），支持状态筛选 |
| 照片详情 | `GET /api/photos/{id}` | 返回单张照片完整信息 |
| 删除照片 | `DELETE /api/photos/{id}` | 同时删除文件系统和数据库记录 |
| 批量处理 | `POST /api/batch/process` | 并行处理所有 pending 状态的照片 |
| 墙统计 | `GET /api/stats` | 总数/完成数/失败数/存储占用 |

### 2.2 3D 处理流程

**第一阶段 — 照片处理（predict）：**
```
上传照片 → 生成缩略图 → 保存原图 → sharp predict → 生成 .ply
```
- 自动将原图缩放到最大边 4096px（`MAX_PHOTO_SIZE`）
- 生成 200x200 JPEG 缩略图
- `sharp predict` 输出 `.ply` 高斯泼溅数据
- 超时 600s（`SHARP_PREDICT_TIMEOUT`）

**第二阶段 — 视频渲染（render）：**
```
ply 文件 → sharp render → 输出 {id}.mp4（视差动画）
```
- 自动 `rotate_forward` 轨迹，60 帧
- 输出 1024px 分辨率（`RENDER_RESOLUTION`）
- 可选输出深度视频 `{id}.depth.mp4`

### 2.3 3D 查看器（前端）

- **PLY 查看器：** 使用 GaussianSplats3D 在浏览器中加载 `.ply` 文件，支持拖拽旋转、缩放
- **视频播放器：** `<video>` 元素内嵌 MP4 视差动画，支持播放/暂停/全屏
- **Fallback：** 当 GaussianSplats3D 不可用时，使用内置二进制 PLY 解析器渲染点云

### 2.4 文件下载

| 类型 | 端点 | MIME |
|------|------|------|
| PLY 文件 | `GET /api/gaussians/{filename}` | `application/octet-stream` |
| 渲染视频 | `GET /api/renders/{id}/{filename}` | `video/mp4` |
| 缩略图 | `GET /thumbnails/{name}` | `image/jpeg` |

### 2.5 认证

- 可选 Bearer Token 认证（`BEARER_KEY` 环境变量）
- 未配置时全部公开访问
- 所有 API 端点和文件下载均通过 `optional_auth` 中间件

### 2.6 健康检查

- `GET /api/health`：返回 ml-sharp 可用性、认证配置状态
- `GET /api/auth`：返回当前认证状态

---

## 3. 配置项

| 环境变量 | 默认值 | 说明 |
|----------|--------|------|
| `HOST` | `0.0.0.0` | 绑定地址 |
| `PORT` | `8080` | 监听端口 |
| `WORKERS` | `1` | uvicorn worker 数 |
| `BEARER_KEY` | _(空)_ | API 认证密钥 |
| `SHARP_CHECKPOINT` | _(空)_ | ml-sharp 检查点路径 |
| `SHARP_DEVICE` | `cuda` | 计算设备 |
| `RENDER_RESOLUTION` | `1024` | 渲染输出分辨率 |
| `RENDER_FOV` | `50.0` | 渲染 FOV |
| `RENDER_FRAMES` | `120` | 渲染帧数 |
| `RENDER_FPS` | `30` | 渲染帧率 |
| `MAX_PHOTO_SIZE` | `4096` | 原图最大边长 |
| `MAX_UPLOAD_MB` | `20` | 上传文件大小限制 (MB) |

---

## 4. 项目结构

```
photo-splat-wall/
├── server/                    # FastAPI 后端
│   ├── app.py                 # 主应用（路由、认证、DB层、API端点）— 608行
│   ├── config.py              # 配置加载（dataclass + 环境变量）— 68行
│   ├── models.py              # Pydantic 请求/响应模型 — 119行
│   ├── utils.py               # 工具函数（ID生成、认证、缩略图）— 60行
│   └── worker.py              # SharpWorker（ml-sharp CLI 封装）— 196行
├── web/                       # 前端静态文件
│   ├── index.html             # 主页面 — 147行
│   ├── css/main.css           # 样式（深色主题、瀑布流、动画）— 789行
│   ├── js/api.js              # API 客户端 — 77行
│   ├── js/renderer.js         # 3D 渲染器（GaussianSplats3D + PLY解析）— 415行
│   ├── js/app.js              # 主应用逻辑（UI、上传、轮询、模态框）— 484行
│   └── js/gaussian-splats-3d.umd.cjs  # 3D 渲染库（650KB）
├── setup-server.sh            # 一键部署脚本（237行）
├── start.sh                   # 本地启动脚本
├── pyproject.toml             # Python 项目配置（uv 兼容，Python 3.13+）
├── .env.example               # 环境变量示例
├── api-reference.md           # API 文档
├── fix-sharp-cuda.sh          # GTX 1080 Ti 兼容脚本
└── .gitignore
```

---

## 5. 代码审计报告

### 5.1 项目健康度评分：7.5 / 10

| 维度 | 评分 | 说明 |
|------|------|------|
| 架构设计 | 8/10 | 前后端分离清晰，模块化合理，FastAPI + uvicorn 选型恰当 |
| 代码质量 | 7/10 | 整体可读性好，但存在重复代码、单文件过大（app.py 608行）问题 |
| 安全性 | 6/10 | Bearer key 时序比较、路径遍历防护缺失、XSS 风险、CORS 过于宽松 |
| 健壮性 | 7/10 | 多层 fallback 策略良好，但 JSON DB 并发写有竞态风险 |
| 可维护性 | 7/10 | 注释清晰，但有未使用代码、缺少 linting/formatting |
| 文档 | 8/10 | `.env.example` 和 `api-reference.md` 清晰完整 |
| 部署 | 8/10 | setup 脚本 + systemd + Docker 覆盖完整 |

### 5.2 问题清单

#### 🔴 高优先级

| # | 问题 | 文件 | 影响 |
|---|------|------|------|
| 1 | **JSON 数据库并发写入竞态条件** | `app.py` `_load_db`/`_save_db` | 多任务并发时后写入会覆盖先写入的记录 |
| 2 | **Bearer key 时序攻击** | `utils.py` `check_auth()` 使用 `==` | 可通过响应时间差推断密钥 |
| 3 | **PLY 解析器列表属性偏移错误** | `renderer.js` `parseBinaryPly()` | 对含 `f_rest` 等列表属性的 PLY 文件解析错位 |
| 4 | **`generate_id` 碰撞风险** | `utils.py` 仅 48 bit 随机 | 高并发上传时 ID 碰撞会导致文件覆盖 |

#### 🟡 中优先级

| # | 问题 | 文件 | 影响 |
|---|------|------|------|
| 5 | **XSS：内联 onclick 中 photoId 未转义** | `app.js` 第 298 行 | 恶意 ID 可注入 JS 代码 |
| 6 | **`api.upload` 不走统一 apiFetch** | `api.js` | 认证逻辑不一致，错误处理缺失 |
| 7 | **文件路径遍历防护缺失** | `app.py` `serve_gaussian` | 恶意 `../` 文件名可读取任意文件 |
| 8 | **`asyncio.create_task` 返回值未保存** | `app.py` `_process_photo` | 可能被 GC 回收，异常静默丢失 |

#### 🟢 低优先级

| # | 问题 | 文件 | 影响 |
|---|------|------|------|
| 9 | 重复缩略图代码 | `app.py` + `utils.py` | `app.py` 内联复制 `create_thumbnail` 逻辑 |
| 10 | `requirements.txt` 与 `pyproject.toml` 重复 | 根目录 | 两个配置源维护不一致风险 |
| 11 | Dockerfile 使用 runtime 镜像但需编译 | `Dockerfile` | `pip install` 可能需要编译工具 |
| 12 | CORS 默认为 `["*"]` | `config.py` | 生产环境应限制来源 |
| 13 | `PYDANTIC_COERCE_TIMESTAMBA_PERMISSIVE` 已废弃 | `app.py` | Pydantic v2.11+ 移除，应使用 `coerce_numbers_to_str` |
| 14 | Three.js OrbitControls CDN 路径使用旧版 | `index.html` | `examples/js/` 路径在 r164 后可能弃用 |

### 5.3 代码量统计

| 文件 | 行数 | 语言 |
|------|------|------|
| `server/app.py` | 608 | Python |
| `web/js/app.js` | 484 | JavaScript |
| `web/js/renderer.js` | 415 | JavaScript |
| `server/worker.py` | 196 | Python |
| `server/models.py` | 119 | Python |
| `web/index.html` | 147 | HTML |
| `web/css/main.css` | 789 | CSS |
| `setup-server.sh` | 237 | Bash |
| `server/config.py` | 68 | Python |
| `server/utils.py` | 60 | Python |
| `web/js/api.js` | 77 | JavaScript |
| **总计（不含 UMD bundle）** | **~3,200** | |

---

## 6. Git 提交历史（最近 16 次）

```
fd49f75 chore: migrate to uv + Python 3.13, fix PLY/MP4 display
15932a0 fix: PLY viewer and MP4 display issues
aa768ae fix: render output prefers main video over depth
227f008 fix: serve render output using actual ml-sharp filename
c04c484 fix: delete_photo IsADirectoryError when cleaning up old gaussian subdirs
c767005 fix: rewrite _sharp_render to match actual ml-sharp API
e611bea fix: thumbnail generation, db variable shadowing, dir creation
6a352ce docs: add fix-sharp-cuda.sh for GTX 1080 Ti compatibility
5460951 fix: increase predict timeout to 600s + verbose error logging
83b6f2e fix: use -i flag for ml-sharp CLI args + data dir relative to project
f94f639 fix: use 'sharp' executable instead of 'python -m sharp'
3559a2c fix: add missing 'import asyncio'
f2502bf fix: use worker.sharp_available instead of config.sharp_available
7f219f2 fix: robust nvidia-smi detection for any server environment
c59b9e3 feat: add server setup script and Dockerfile with CUDA 12.4
1fc933b feat: initial commit — Photo Splat Wall
```

> **注意：** 前 10 次提交均为 "fix"，说明项目经历了大量 ml-sharp API 适配和调试。当前状态相对稳定。

---

## 7. 当前待部署变更

**有 2 个未推送到 origin 的本地提交：**
- `15932a0` — PLY 查看器和 MP4 显示修复
- `fd49f75` — uv + Python 3.13 迁移

**需要先在服务器上执行：**
```bash
ssh kane@10.25.128.34
cd /opt/photo-splat-wall
git pull origin main
sudo systemctl restart photo-splat-wall
```

---

## 8. 改进建议

### 短期（1-2 周内）

1. **安全修复**：
   - `utils.py` 中用 `secrets.compare_digest(token, config.bearer_key)` 替换 `==`
   - `app.py` 中 `serve_gaussian` 加 `path.resolve().is_relative_to(gaussian_dir)` 校验
   - `app.js` 中内联 `onclick` 改为 `addEventListener` + 数据属性

2. **并发安全**：
   - 给 `_load_db`/`_save_db` 加 `asyncio.Lock`
   - 保存 `asyncio.create_task()` 返回值防止 GC

3. **代码清理**：
   - 删除 `requirements.txt`（`pyproject.toml` 为唯一配置源）
   - 统一使用 `utils.create_thumbnail()` 替代 `app.py` 内联代码
   - 删除 `require_auth`（未使用）

4. **部署**：推送未推送的 2 个提交到服务器

### 中期（1 个月内）

5. **PLY 解析器**：修复列表属性偏移计算，完善 ASCII PLY 解析
6. **ID 生成**：`secrets.token_hex(16)` 增加熵
7. **CORS 收紧**：生产环境限制 `cors_origins` 为具体域名
8. **Pydantic 兼容性**：移除废弃的 `PYDANTIC_COERCE_TIMESTAMBA_PERMISSIVE`

### 长期（未来迭代）

9. **数据库迁移**：从 JSON 文件迁移到 SQLite + SQLAlchemy
10. **CDN 本地化**：Three.js 和 GaussianSplats3D 本地托管，添加 SRI
11. **测试覆盖**：添加 pytest 测试（特别是 DB 并发和 PLY 解析）
12. **CI/CD**：添加 GitHub Actions（lint + test + deploy）

---

## 9. 结论

Photo Splat Wall 是一个功能完整、设计合理的 3D 照片处理 Web 应用。核心功能（上传 → ml-sharp 推理 → 3D 查看 → 视频渲染 → 下载）已可正常运行。

**当前主要风险：**
- JSON 数据库的并发写入竞态（多用户同时上传时可能丢数据）
- Bearer key 比较的时序攻击（生产环境应修复）
- PLY 解析器的列表属性偏移（影响部分 PLY 文件的正确显示）

**建议优先处理上述 3 个高优先级问题，其余中低优先级问题可在后续迭代中逐步修复。**

---

*报告生成完毕。*
