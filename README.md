# nd-db-website

能调数据库实体关系网页，基于离线数据库快照生成，用于查看库表、字段、索引、弱关系和业务实体链路。

本仓库只包含数据库实体网页内容，不包含智能体后端代码，不连接生产库。

## 目录

```text
.
├── index.html                      # 数据库实体关系网页
├── data/                           # 网页数据
│   ├── nengtiao-workbench-data.js
│   ├── nengtiao-workbench-data.json
│   └── 生成摘要.md
├── tools/
│   └── build_viewer_data.ps1       # 基于快照生成网页数据
├── assets/                         # 设计预览和截图
└── serve_static_node.js            # 本地静态服务
```

## 本地打开

直接打开 `index.html` 即可查看。也可以使用 Node.js 启动静态服务：

```powershell
node .\serve_static_node.js --port 8765
```

访问：

```text
http://127.0.0.1:8765/
```

## 重新生成数据

在本仓库目录执行：

```powershell
.\tools\build_viewer_data.ps1 `
  -SnapshotPath 'F:\中盈\能调\数据库快照工具\exported-snapshot-data\nengtiao-db-snapshot-20260611-155521.utf8' `
  -SkipDockerSamples
```

说明：

- `-SkipDockerSamples` 表示只读取快照文件，不调用 Docker。
- 默认输出到本仓库 `data/`。
- 样例数据按敏感数据管理，不要上传到公开仓库。

## Mermaid 数据流

```mermaid
flowchart TD
    A["数据库快照"] --> B["tools/build_viewer_data.ps1"]
    B --> C["data/nengtiao-workbench-data.js"]
    B --> D["data/nengtiao-workbench-data.json"]
    C --> E["index.html"]
    D --> E
    E --> F["数据库实体关系网页"]
```
