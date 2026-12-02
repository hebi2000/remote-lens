# Remote Lens

一个 Windows 桌面远程文件浏览器。Tauri + Rust 负责 SSH/SFTP，TypeScript 界面负责文件浏览、文本和图片预览。服务器仅需提供 SSH/SFTP，无需部署代理服务。

## 使用

1. 在 [v0.1.4 下载页](https://github.com/hebi2000/remote-lens/releases/tag/v0.1.4) 获取 Windows 安装包 `Remote-Lens-0.1.4-x64-setup.exe` 或免安装程序 `Remote-Lens-0.1.4.exe`。
2. 点击「连接服务器」，填写 IP/域名、端口、用户名和密码或私钥。
3. 首次连接时核对 SSH 主机指纹，确认后连接。
4. 目录单击选中、双击或按 Enter 进入，点击文件预览。可输入绝对路径；`Ctrl+L` 聚焦路径栏。
5. 遥感 TIFF 可选择 RGB 波段或灰度，调整拉伸和 Gamma，放大、拖动或用方向按钮移动。`Esc` 停止当前 TIFF 预览。

首次使用也可点「体验示例文件」，或「打开本地文件」验证自己的样本。示例影像都是明确标注的合成测试数据。

## 已实现

- 多个连接配置；密码、私钥及 SSH Agent 认证；SHA-256 主机密钥固定校验。
- 目录导航、前进后退、路径输入、名称过滤、隐藏文件切换、名称/大小排序、目录列表分页。
- PNG、JPEG、WebP、BMP、GIF 图片预览，缩放、原始大小和拖动；上一张/下一张。
- TIFF/GeoTIFF/BigTIFF 多波段预览，16 位/浮点数据通过解码器读取；RGB 或单波段灰度、百分位/最小最大/自定义拉伸、Gamma、NoData 透明。
- 主 IFD 链中的多页和内部 overview；显示尺寸、波段数、位深、坐标系、瓦片/条带信息。
- Python、HTML、JavaScript、JSON、JSONL/NDJSON、YAML 等源码高亮，支持文本查找、复制、编码切换和 256 KiB 分段读取。
- Markdown 支持源码、排版预览和相对路径图片。
- 打开 HTML/HTM 默认显示静态网页，可切换源码。网页中的 PNG、JPEG、WebP、GIF、BMP 按可见区域通过当前 SFTP 会话读取，支持相对路径、上一级和服务器绝对路径。点击指向图片的链接可查看原图并返回。无需另存文件或部署 HTTP 服务。
- HTML 网页预览支持内联样式和相对路径 CSS。超出 4 MiB 的 HTML 自动切换为分段源码。网页脚本、外部网络资源和 CSS 引用的图片或字体不会加载。
- 下载文件、进度与取消；复制远程路径；本地文件预览。

## 超大遥感图像的边界

本软件通过 SFTP 按字节偏移读取 TIFF 元数据及所需瓦片，不自动下载整幅 TIFF。有内部金字塔时优先选择适合的层；无金字塔的超大图先显示有限局部区域。界面明确显示当前原始像素范围。

- 源区域预算约 48 MiB（按中间数组的保守字节估算），所选瓦片预计解码量上限 96 MiB，单次预览读取预算 160 MiB。它们不是整个应用进程的总内存上限。
- 单个过大的条带或瓦片可能无法预览；请先将文件转换成 tiled GeoTIFF/COG 并创建金字塔。软件不会自动修改远程数据。
- BigTIFF 使用 JavaScript 安全整数范围内的 64 位偏移。特殊压缩/厂商私有标签需用真实样本验证。
- 首版最多扫描 64 个主 IFD；外置 `.ovr`、SubIFD 金字塔、遥感重投影、矢量叠加、波段运算暂未实现。
- 百分位拉伸基于当前窗口抽样，各窗口色阶可能不同；需要一致显示时选择自定义范围。RGB 波段编号是文件内序号，不猜测传感器光谱名称。
- 普通图片限 40 MiB / 4000 万像素；大图请使用 TIFF 专用预览。AVIF 暂不支持。
- 远程目录默认按服务器返回顺序显示，每次读取 100 项。滚动到已加载列表末尾附近会自动续读，也可点「加载更多」。浏览目录时只读取文件信息，点击图片后才读取图像内容。
- 输入名称可即时筛选已加载的项目。按 Enter 或点「搜索整个目录」会继续查找直到目录末尾。点击「名称」或「大小」也会读完整个目录再排序。扫描中可取消，已读取的项目仍可浏览。文件名要求可用 UTF-8 表示。

## 配置与凭据

连接配置与信任的主机指纹存放于 Tauri 的用户配置目录 `local.remotelens.desktop`（Windows 通常为 `%APPDATA%\local.remotelens.desktop`）。密码和私钥口令不会写入配置文件；私钥只保存路径。同一程序内已连接的服务器可点击切换并恢复上次目录；关闭连接或退出程序后需要重新认证。

若同一主机地址和端口的密钥变化，会阻止连接。先通过可信途径核实服务器身份，再修改 `known-hosts.json` 对应项。断网后从服务器列表重新连接；首版没有自动重连。

## 开发

需要 Node.js、Rust MSVC、Visual Studio C++ Build Tools、Windows SDK 和 WebView2 Runtime。

```text
npm ci
node scripts/make-fixtures.mjs
npm run desktop
```

仅查看前端与本地/示例数据：`npm run dev`。浏览器模式不能直连 SSH。

```text
npm test
npm run test:e2e
npm run build
cd src-tauri
cargo check
cargo test --release paged_loopback_sftp -- --nocapture
cd ..
npm run package
node scripts/native-smoke.cjs
```

`native-smoke.cjs` 只在本机 `127.0.0.1` 启动临时 SFTP 测试服务，通过真实桌面程序验证主机校验、登录、目录、二进制分段读取、取消、下载和远程 TIFF 渲染。测试结束关闭服务，清理测试连接配置。

## 目录

- `src/`：界面、SFTP 前端桥接、独立 TIFF 解码 Worker、显示与内存预算逻辑。
- `src-tauri/`：Rust SSH/SFTP 后端、桌面权限和打包配置。
- `tests/`：数据处理与浏览器集成测试。
- `scripts/`：可重复生成的合成影像样本、桌面集成测试。
- `release/`：交付版本。

首版为只读浏览器，不支持远程编辑、上传、删除、终端或代码执行。
