# Flock Rebuild

把任意网页清空成一张白纸，然后让一群光标用十字准星拉框、逐字打字、钢笔划线、⌥ 拖拽复制的方式，把它一块一块装回原样。

这是对 [Swarm Rebuild](https://github.com/DhvanilPatel/swarm-cursors) 那个点子的**独立重写**：功能定位相同，代码、光标造型、工具栏、配色和编排节奏全部重新设计。详见 [CLEANROOM.md](CLEANROOM.md)。

## 安装

**本地加载（推荐，跑的就是当前代码）**

1. 打开 `chrome://extensions`，右上角开启「开发者模式」。
2. 点「加载已解压的扩展程序」，选中本仓库根目录（`manifest.json` 所在的那一层）。
3. 把图标固定到工具栏。

也可以直接上传 `dist/flock-rebuild-<版本>.zip` 到 Chrome Web Store 开发者后台；商店要求 `manifest.json` 位于 zip 根目录，本仓库的打包脚本已经按这个规则输出。

## 用户脚本（Tampermonkey / 油猴）

不想装扩展、或者只想在某一台机器上试，可以用同一套引擎的用户脚本：`dist/flock-rebuild.user.js`。

1. 装 [Tampermonkey](https://www.tampermonkey.net/)（Chrome / Edge / Firefox 都行）。
2. 新建脚本 → 把 `dist/flock-rebuild.user.js` 全文粘进去 → 保存；或者直接打开仓库里的这个文件，Tampermonkey 会弹安装页。
3. 打开任意网页，右下角有一个小圆钮，点它就开始；也可以按 **Alt+Shift+R**。再点一次、按 **Esc** 或工具栏的 **✕** 结束。脚本只在你手动触发时干活，平时不碰页面。

和扩展版的唯一差别：用户脚本拿不到 `captureVisibleTab`，所以**视频、跨域 canvas、iframe 只能显示占位块**；`img` 和内联 SVG 照常还原。其它（拉框、逐字打字、划线、拖拽复制、工具栏、Tour、声音）完全一致。

脚本由 `python3 scripts/build_userscript.py` 从 `src/*.js` 直接生成，改引擎后重跑一次即可，不要手改生成物。

## 手机上怎么用

手机 Chrome / Safari **装不了扩展**（移动端浏览器没有扩展接口），所以手机上走用户脚本这一条路：

- **iPhone / iPad**：App Store 装 **Userscripts**（Safari 扩展），到 设置 → Safari → 扩展 里打开它并允许访问所有网站；然后在 Safari 里打开 `dist/flock-rebuild.user.js` 的 raw 链接（GitHub 或 Gitee 都行），Userscripts 会弹安装页。
- **Android**：装 **Firefox** 后在附加组件里装 **Tampermonkey**，或者用 **Kiwi Browser** 装 Tampermonkey；之后同样打开 `.user.js` 安装。Android 上的 Kiwi 也支持直接加载扩展 zip，但稳定性不如油猴这条路。
- 手机上没有 Alt+Shift+R 这种组合键，**点右下角的小圆钮开始**，再点一次或按工具栏的 **✕ / Live** 结束。工具栏在触屏设备上常驻不自动隐藏，标签收成图标，`Go live` 缩成 `Live`。
- 手指在页面上上滑就是「滚动解锁」：覆盖层会把竖向拖拽转发给文档，往下滑得越多，加入的光标越多，下面的内容才建得出来。
- 手机上自动把图层预算降到 1200 层 / 9000 节点，慢一点的机器不会卡死。

## 分发（GitHub / Gitee）

不上应用商店，两个渠道都按「仓库 + Release 附件」的方式发：

| 渠道 | 仓库 | 0.2.1 附件 |
| --- | --- | --- |
| GitHub | https://github.com/hbxdss/flock-rebuild | [zip](https://github.com/hbxdss/flock-rebuild/releases/download/v0.2.1/flock-rebuild-0.2.1.zip) · [user.js](https://github.com/hbxdss/flock-rebuild/releases/download/v0.2.1/flock-rebuild.user.js) |
| Gitee | https://gitee.com/hbxdss/flock-rebuild | [zip](https://gitee.com/hbxdss/flock-rebuild/releases/download/v0.2.1/flock-rebuild-0.2.1.zip) · [user.js](https://gitee.com/hbxdss/flock-rebuild/releases/download/v0.2.1/flock-rebuild.user.js) |

Tampermonkey 直接装 raw 版本也行：

- GitHub：https://raw.githubusercontent.com/hbxdss/flock-rebuild/main/dist/flock-rebuild.user.js
- Gitee：https://gitee.com/hbxdss/flock-rebuild/raw/master/dist/flock-rebuild.user.js

GitHub 仓库由 Actions 从 Gitee 主仓同步（`.github/workflows/mirror.yml`），每次同步后按 `manifest.json` 的版本号重建 zip 并更新 Release；两边内容一致，以 Gitee 为准。

仓库里只放源码、demo、脚本和 `dist/` 两个产物；`qa/` 下的截图与实测中间结果在 `.gitignore` 里，不进仓库。仓库根目录就是扩展根目录，克隆下来运行 `python3 scripts/make_icons.py`（若 `icons/` 缺失）后即可「加载已解压」。

## 使用

- 点工具栏图标，或按 **Alt+Shift+R**。
- 页面淡出成空白，光标绕着站点图标聚拢，然后炸开、分头开工。
- 滚动页面，任务自上而下解锁；滚得越快，加入的光标越多。
- **Tour**：自动按光标跟得上的速度滚动，适合录屏。
- **1× / 2× / 3×**：播放速度。
- **Sound**：声音默认开；页面还没被点过时 Chrome 会锁住音频，按钮显示 **Tap for sound**，点一下页面或按钮即可。
- **Hide**（或按 **H**）：收起工具栏，方便干净录屏；鼠标移到屏幕底部或再按 H 恢复。
- 完成后光标会聚到你的鼠标周围：**Go live** 淡出回真实页面，**Replay** 重新拆装一次。
- **Esc**、**✕**，或再点一次图标，随时退出。
- **自动播放**（默认关闭）：右键图标 →「选项」，可选「仅点击 / 选定站点 / 所有站点」。选后两者时 Chrome 会要求站点授权；切回「仅点击」即释放。

自带一个可滚动的测试页：[`demo/index.html`](demo/index.html)。它不依赖扩展，直接打开就能跑（引擎是普通脚本）。用 `?auto=1&speed=2` 可自动开始。

## 工作方式

1. **快照**（`src/snapshot.js`）：遍历 DOM，测量每个元素的文档坐标，并按视觉属性归类：
   - 有底色 / 边框 / 圆角 / 阴影 → **矩形**；
   - 纯文本块 → **文字**（按 Range 取出每行行盒，克隆并冻结内联排版样式）；
   - `<hr>`、单边边框 → **线条**；
   - `img` / `svg` / `video` / `canvas` / `iframe` → **媒体**（后三者用点击瞬间的截图裁剪）；
   - 同一父级下重复的兄弟节点 → 一个 **master** 加若干 **副本**；
   - 多个元素共享的左边缘 / 基线 → **参考线**任务。
2. **清空**：在 shadow root 里铺一层覆盖全页的画布，底色取自页面本身，页面内容被盖住。
3. **重建**（`src/build.js`、`src/main.js`）：每个任务由某个空闲光标就近认领，按类型播放对应动作；子元素等父容器，副本等 master；滚动驱动解锁，光标用群体行为（分离、聚拢、避让鼠标）在页面上游走。
4. **声音**：Web Audio 实时合成，没有音频文件。按键、落笔、结构成形的音高按位置分配声道。

## 文件

| 路径 | 作用 |
| --- | --- |
| `manifest.json` | MV3；权限仅 `activeTab`、`scripting`、`storage`，站点权限可选 |
| `background.js` | 点击图标 → 截图 → 注入引擎；再次点击 → 停止 |
| `src/snapshot.js` | DOM 快照与蓝图 |
| `src/build.js` | 渲染层、光标、群体物理 |
| `src/main.js` | 任务编排、调度、工具栏、开场与收尾 |
| `src/audio.js` | 合成音效 |
| `src/content.js` | 扩展与引擎之间的桥 |
| `options.html` / `options.js` | 自动播放设置 |
| `demo/index.html` | 自带测试页 |
| `scripts/package.sh` | 打商店上传用的 zip |
| `scripts/make_icons.py` | 生成图标（Pillow 绘制，非第三方素材） |

## 实测（2026-11-30，Chromium 146，1440×900）

首屏静止后与原始页面逐像素对比（差值 >26/255 的像素占比，越低越像）：

| 页面 | 图层 | 差异像素 | 备注 |
| --- | --- | --- | --- |
| `demo/index.html` | 152/152 | **0.5%** | 表头、hero、卡片、价格表、页脚全部还原 |
| developer.mozilla.org（Canvas API） | 170/170 | **1.7%** | 正文、Baseline 横幅、右侧目录、代码示例壳都在 |
| github.com | 418（首屏 265） | **1.5%** | 视频 hero 退化为占位块 |
| tailwindcss.com | 637（首屏 312） | **3.2%** | Logo 与部分插图是占位 |

复跑方式：`python3 qa/sitecheck.py <url> --time 20 --tag 名字`，截图落在 `qa/sites/`。

## 边界

- `chrome://`、扩展商店、PDF 阅读器无法注入，图标会闪红叉。
- 这是视觉重建，不是克隆：动画定格在点击那一刻；跨域的 canvas / 视频 / iframe 在首屏外会退化成占位块。
- 自定义组件按它当前渲染出来的样子还原：开放的 shadow root 会照常遍历，关闭的 shadow root 拿不到内容；折叠的 `<details>` 只还原 `<summary>`；`sr-only` 这类被 clip 掉的隐藏文本会被跳过。
- 页面脚本不会在重建层里运行，因此悬停、下拉、轮播不会动。
- 超长页面按 2600 个图层 / 40000px 截断，蓝图里会带 `truncated` 标记。

## 许可

本项目自有代码采用 MIT（见 [LICENSE](LICENSE)）。上游仓库与其致敬的 [Swarm](https://califa.github.io/swarm-site/) 均未提供许可证，本项目未复用其任何代码或素材。
