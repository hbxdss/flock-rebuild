# 发布到 GitHub 与 Gitee

不上应用商店。两个平台都按「源码仓库 + Release/发行版附件」的方式分发，本目录已经准备好可直接 `git init` 的内容。

## 0. 先决条件

- 两个仓库已建好并已发布 v0.2.1：GitHub / Gitee 均可直接下载附件，本文件保留作复刻或迁移步骤。
- 每次发版按顺序跑：`python3 scripts/build_userscript.py` → `bash scripts/package.sh` → 更新 `CHANGELOG.md` 与 `manifest.json` 里的版本号。

## 1. 首次发布到 GitHub

```bash
cd flock-rebuild
git init
git add .
git commit -m "Flock Rebuild 0.2.1"
git branch -M main
git remote add origin git@github.com:hbxdss/flock-rebuild.git
git push -u origin main
```

仓库建好后在 GitHub 页面里：

1. **Releases → Draft a new release**，Tag 填 `v0.2.1`，标题写 `Flock Rebuild 0.2.1`。
2. 把 `dist/flock-rebuild-0.2.1.zip` 和 `dist/flock-rebuild.user.js` 拖进附件区，发布。
3. 在仓库 About 里勾上 License（MIT，已附 `LICENSE`）。

装扩展的人下载 zip 解压 → `chrome://extensions` 开开发者模式 → 加载已解压。装脚本的人直接点：

```
https://raw.githubusercontent.com/hbxdss/flock-rebuild/v0.2.1/dist/flock-rebuild.user.js
```

Tampermonkey 会识别 `.user.js` 后缀并弹安装页。用 `main` 分支的 raw 链接也行，但版本会随提交变，Release 固定 tag 更稳。

## 2. 发布到 Gitee

新建公开仓库（不要勾「使用 Readme 初始化」，否则要先 pull）：

```bash
git remote add gitee git@gitee.com:hbxdss/flock-rebuild.git
git push gitee main
git push gitee --tags
```

然后在 Gitee 仓库页 **服务 → 发行版 → 新建发行版**，Tag 选 `v0.2.1`，把同样两个文件作为附件上传。

Gitee 的 raw 链接：

```
https://gitee.com/hbxdss/flock-rebuild/raw/v0.2.1/dist/flock-rebuild.user.js
```

注意：Gitee 的 raw 对 `.user.js` 有时会以 `text/plain` 返回，Tampermonkey 可能不弹安装页；这种情况下把链接贴进 Tampermonkey 的「实用工具 → 从 URL 安装」里，或者直接复制脚本内容新建。

## 3. 两边同步

日常只需维护一个 remote，另一个用 `git push gitee main` 补推；也可以在 Gitee 里用「从 GitHub 导入仓库」建镜像，之后 Gitee 侧只上传发行版附件。

## 4. 发版清单

- [ ] `manifest.json` 版本号 +1
- [ ] `CHANGELOG.md` 写清改了什么
- [ ] `python3 scripts/build_userscript.py`
- [ ] `bash scripts/package.sh`
- [ ] `python3 qa/userscript_test.py`（确认脚本能起、能停、无报错）
- [ ] 打 tag `vX.Y.Z`，两个平台各传一次附件
