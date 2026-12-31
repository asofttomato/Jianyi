# 间译开发指南

本文面向需要修改源码、运行测试或打包扩展的开发者。使用已打包的扩展无需安装开发工具，安装步骤见 [README](README.md#下载安装)。

## 构建与加载

开发环境使用 Node.js 24 和 npm。在仓库根目录执行以下命令。

```sh
npm ci
npm run build
```

`npm ci` 根据 `package-lock.json` 安装开发依赖。`npm run build` 先用 TypeScript 检查类型，再运行 [build.cjs](build.cjs)，将 `static/` 下的资源复制到 `dist/`，并用 esbuild 将三个入口打包成 `content.js`、`panel.js` 和 `worker.js`。

1. 在桌面 Chrome 138 或更高版本中打开 `chrome://extensions/`，开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的 `dist/` 目录。
3. 修改代码后重新执行 `npm run build`，在扩展管理页重新加载间译，再刷新测试网页。若已安装其他版本，建议先停用，避免多个副本重复排版。

## 自动化验证

先完成构建。集成测试使用 Playwright 启动本机安装的 Chrome 或 Edge，分别使用 `stress-profile/`、`web-test-profile/` 和 `edge-test-profile/` 作为独立测试配置目录。默认加载 `dist/`，也可以通过环境变量 `EXT` 指定另一个已构建的扩展目录。

```sh
npm test
npm run test:web
npm run test:edge
```

| 命令 | 测试内容 |
| --- | --- |
| `npm test` | [分行测试](segment-test.cjs)覆盖逐段、逐句、智能分行和句数不一致的情况。[长页测试](long-test.cjs)使用模拟的翻译节点，检查 260 段长页的阅读位置和动态内容。 |
| `npm run test:web` | [网页翻译测试](native-test.cjs)把示例域名请求映射到 [example.html](example.html)，通过 Chrome 的实际网页翻译检查自动对照、原生译文样式、快捷键、悬浮工具栏和设置面板。需要能访问 Google 翻译服务。 |
| `npm run test:edge` | [Edge 翻译测试](edge-test.cjs)使用独立的 Edge 测试配置和 [example.html](example.html)，记录 Edge 原生翻译前、翻译后、恢复原文及再次翻译的 DOM 证据，并检查自动对照、就地还原的原文视图、动态内容和普通 DOM 更新。需要本机安装桌面版 Edge 并能访问 Microsoft 翻译服务。 |

自动化测试检查排版和交互，不评估译文准确性。无头浏览器无法覆盖所有系统的实体键盘与焦点行为。修改快捷键后，建议在普通 Chrome 窗口中补测以下操作。

- 在双语和中文视图下，分别连续长按并松开 Alt 三次，中途不点击页面。每次松开都应回到之前的视图。
- 连按两次 Alt + 4，确认双栏打开后可再次关闭。再用 Esc 关闭并立即重开，确认只出现一个窗口。
- 在长文章中间切换视图，检查阅读位置。切回中文时确认链接、换行和网页样式保留。

## 代码结构

| 模块 | 职责 |
| --- | --- |
| [content.ts](src/content.ts) | 管理站点偏好、页面会话和双栏开关。按住 Alt 约 260 毫秒后临时显示原文，在松开、失焦或页面隐藏时退出预览。 |
| [browser.ts](src/browser.ts) | 识别 Chrome 与 Edge，集中判断原生翻译状态、提取 Edge 译文块并监听恢复原文。 |
| [native.ts](src/native.ts)、[layout.ts](src/layout.ts) | 在翻译前记录可读段落、全部文本节点原值及每个 `<font>` 块对应的原文，追踪 Chrome 的 `<font>` 包装或 Edge 的 `_msttexthash` 译文块。双语视图使用 Shadow DOM；「原文」把译文就地换回原值（Edge 按文本节点、Chrome 按 `<font>` 块）并临时加 `translate=no`，切走时换回译文；仅中文时显示浏览器原有节点。 |
| [segments.ts](src/segments.ts)、[pairs.ts](src/pairs.ts) | 按语言断句并保留文本偏移。两侧句数不一致时保留整段，智能模式还会按标点拆分符合条件的长句。 |
| [panel.ts](src/panel.ts)、[toolbar.ts](src/toolbar.ts)、[reader.ts](src/reader.ts)、[appearance.ts](src/appearance.ts) | 分别管理设置面板、悬浮工具栏、双栏快照和阅读样式。 |
| [shared.ts](src/shared.ts)、[worker.ts](src/worker.ts) | 管理共享配置与站点偏好，转发扩展命令并清理旧版注册的站点脚本。 |
| [static/](static/) | 存放扩展清单、图标及设置面板资源。需要重新生成图标时可用 [icons.py](icons.py)，依赖 Python 和 Pillow。 |

## 兼容性与排查

间译依赖 Chrome 或 Edge 原生网页翻译生成的页面结构：Chrome 使用 `translated-ltr`/`translated-rtl` 和 `<font>` 包装，Edge 使用 `_msttexthash` 标记译文块。遇到对照缺失时，先确认扩展在翻译前已读到原文，再检查页面语言、翻译节点和被跳过的区域。更新浏览器后如出现兼容性问题，请同时验证真实翻译和恢复原文两个流程。仅用模拟节点测试无法发现浏览器翻译结构的变化。

## 打包

如需生成可直接解压加载或提交商店的 ZIP，请先核对 [扩展清单](static/manifest.json)、[package.json](package.json) 和 [package-lock.json](package-lock.json) 根包的版本号。随后在仓库根目录使用 Python 3 执行打包脚本。

```sh
npm run build
python store-zip.py
```

[store-zip.py](store-zip.py) 根据清单选取运行所需文件，检查压缩包完整性，并将 `manifest.json` 放在 ZIP 根目录。v1.0.0 生成的文件名为 `Jianyi-v1.0.0-Chrome.zip`。打包操作仅在本地生成文件。
