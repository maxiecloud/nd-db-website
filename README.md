# nd-db-website

能调数据库分析平台网站。该仓库保存数据库实体工作台前端、分析数据、生成工具和设计资产；智能体代码独立维护在 `nd-agent-website` 仓库。

## 目录结构

```text
.
├─ ui       # React/Vite 数据库分析平台前端
├─ data     # 数据库快照分析结果数据
├─ tools    # 数据生成和转换脚本
└─ assets   # 页面截图、设计预览和静态资产
```

## 本地运行

安装前端依赖：

```powershell
npm --prefix ui install
```

启动数据库分析平台：

```powershell
npm --prefix ui run dev -- --host 127.0.0.1 --port 8780
```

访问：

```text
http://127.0.0.1:8780/?source=api&view=workbench
```

开发环境下，`ui/vite.config.js` 会将 `/api` 代理到智能体 API：

```text
http://127.0.0.1:8771
```

## 验证

```powershell
npm --prefix ui test
npm --prefix ui run build
```

## 数据文件

主要工作台数据位于：

```text
data/nengtiao-workbench-data.json
```

如需重新生成数据，可使用 `tools/build_viewer_data.ps1`。
