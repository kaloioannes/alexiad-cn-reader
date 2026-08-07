# 阿莱克修斯传 · The Alexiad

安娜·科穆宁娜著，E. R. A. Sewter 英译，AkiraHee / Gemini 3.1 Pro 中文译校的线上阅读版。

## 阅读

访问 **[kaloioannes.github.io/alexiad-cn-reader](https://kaloioannes.github.io/alexiad-cn-reader/)**。

阅读器直接解析仓库中的原始 EPUB，不对源书进行内容转换。它支持完整目录、可复制的随文脚注浮窗、全文搜索、阅读进度记忆、多套配色、内置与本地自定义字体、字号与行距调节、分页/滚动模式、键盘操作、移动端滑动翻页与点按唤出的浮动进度层，以及离线缓存。

## 原件完整性

- 文件：`public/book/alexiad.epub`
- 大小：4,057,189 字节
- SHA-256：`A37C45DEEB85076EF4EE2BD6A86F71F09C4C14A63B06050135C1CCA164F0DCE9`
- EPUB 归档：39 项资源，CRC 检查全部通过
- 阅读顺序：28 个 XHTML 文档
- 内容清单：35 项（28 XHTML、3 PNG、2 SVG、1 CSS、1 NCX）

运行 `npm run check:epub` 可验证仓库中的 EPUB 是否仍与发布原件逐字节一致。GitHub Pages 的每次部署也会自动执行该检查。

## 本地开发

```bash
npm install
npm run dev
```

生产构建：

```bash
npm run check:epub
npm run build
```

## 技术说明

静态站点使用 Vite 与 epub.js 构建，通过 GitHub Actions 部署到 GitHub Pages。所有阅读状态仅保存在读者自己的浏览器中，不上传任何数据。
