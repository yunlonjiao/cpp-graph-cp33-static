# CPP CP33 静态只读站（Cloudflare Pages）

这个目录是 Cloudflare Pages 的 **Build output directory**，纯静态，无 Functions、无服务器、无冷启动。

## 功能

- 搜索 / 标签 / 图谱 / 作者 / 简介：全部在当前浏览器中完成
- 数据范围：CP33，118,976 条（2026-12-21 08:06 官方列表再次刷新；持续新增中，发布前建议再刷新）
- 写入关闭；图谱为公开只读快照
- `static-api.js` 在加载 `app.js` / `graph.js` 前提供 `/api/*` 兼容层，复用原前端
- 数据通过 `DecompressionStream('gzip')` 流式解压；首次搜索约需下载 records/search 共约 25.7MB 压缩数据。records/search/details 按4MiB拆成 `.partNN`，浏览器取齐后拼接再解压
- 空查询首屏使用 `initial.json`（约10.6KB）与 `initial-details.json`（约3KB），不再下载大数据分片
- 空查询前100页（1,200条）预生成到 `all-page-0002.json` … `all-page-0100.json`，每页约10KB；点击“加载更多”每次只取下一页小 JSON。对应简介在 `preset-details.json`（约456KB），首次加载更多时一次取入，不再读取完整详情分片
- 空查询翻到第101页才回退到完整本地索引；有输入关键词的搜索仍使用完整索引
- 简介 `/api/details` 首次调用再懒加载约 7.7MB 压缩分片
- CSV 导出在浏览器本地生成

## Cloudflare Pages 部署

1. 把本目录放进 GitHub 仓库。
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git。
3. 选择仓库与 main 分支。
4. Framework preset: None；Build command: 留空；Build output directory: `/`（根目录）。
5. Save and Deploy，获得 `https://*.pages.dev` 免费 HTTPS 地址。
6. 无需环境变量、无需绑定 KV/R2/D1、无需自定义域名即可测试。

## 本地测试

```powershell
python -m http.server 43214 --bind 127.0.0.1 --directory deploy/cp33-static-site
```

打开 `http://127.0.0.1:43214/`。需要支持 `DecompressionStream` 的现代浏览器（Chrome 80+ 等）。

## 更新数据

重新生成 CP33 的 `records.jsonl.gz` / `search.jsonl.gz` / `details.jsonl.gz` 与 `graph.json`，records/search 用 `split_static_gz_parts_small.py` 按4MiB切成多个 `.partNN`，替换 `static-data/cp33/` 后提交到 GitHub，Pages 自动重新部署。
