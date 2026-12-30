# 复习计划

在口袋电机 Dev 40 的插件管理中体验同一个页面插件从清单更新到看板。两版都使用 `pocket.review`、格式 6 和 `page@1`，仅声明 `local.storage`。高等数学、大学英语和大学物理的任务随包提供，无需联网、登录或读取学校课表。

| 版本 | 使用方式 |
| --- | --- |
| [1.0.0](1.0.0/main.ts) | 每门课程一项，勾选后保存清单并更新完成数。 |
| [1.1.0](1.1.0/main.ts) | 每门课分为回顾、练习、订正三个阶段。可切换分组、筛选任务、展开[复习要点](1.1.0/tasks.ts)，并设置 30、60 或 90 分钟的本轮目标。 |

新版按完成任务的**预计用时**计算目标进度，不会启动计时器。超过目标时显示实际累计的估算分钟数，进度条最多为 100%。各组进度按完成项数计算，筛选不会改变分母。目标时长和勾选记录保存在本机，重开后恢复按课程查看全部任务。

## 从源码构建

需要 Node.js 20+、npm、Python 3.10+ 和支持 `@sdjupocket/sdk/page` 的 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/2b2a81fe127bd190eb72b4e72e7984db61bc6b3e/platform-preview/typescript)。同级目录放置 SDK，也可设置 `SDJU_COMPONENT_SDK` 指向 SDK 仓库根目录。本示例使用 SDK 提交 `2b2a81fe127bd190eb72b4e72e7984db61bc6b3e` 验证。正式组件使用的 `sdk-revision` 对应另一套工具。以下命令从组件仓库根目录运行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/review/build.mjs
node --test platform-preview/review/test.mjs
```

SDK 中已安装开发依赖时可跳过第一行。构建脚本使用 SDK 的 TypeScript 配置、源码和 esbuild，逐版检查类型、打包单文件模块并运行 `plugin.py check`。输出为 `dist/review/1.0.0/` 和 `dist/review/1.1.0/` 下的 `manifest.json`、`main.js`。单独构建时在命令末尾加上版本号，例如 `node platform-preview/review/build.mjs 1.1.0`。

测试直接运行两版编译产物，每次交互重新加载模块，检查页面补丁和存储读写。测试用两个存储区模拟版本隔离，设备上的实际更新与回退按下节检查。

## 打包与验证更新

按 SDK 的[页面插件签名说明](https://github.com/sh1roko516/SDJUPocket-SDK/tree/2b2a81fe127bd190eb72b4e72e7984db61bc6b3e/platform-preview#页面插件签名)准备签名工具和仓库外的页面签名密钥。以下示例在 PowerShell 中执行，`SDPAGE_KEY` 指向私钥文件，`SDPAGE_PASSWORD` 存放口令，`SDPAGE_SIGNER` 为事先核对的发布者公钥指纹。两个包使用同一把密钥，按版本分目录输出，避免同名文件相互覆盖。

```powershell
foreach ($version in '1.0.0', '1.1.0') {
    python -B ../SDJUPocket-SDK/platform-preview/plugin.py build "dist/review/$version" --sign-key $env:SDPAGE_KEY --password-env SDPAGE_PASSWORD --out-dir "dist/signed/$version"
    if ($LASTEXITCODE -ne 0) { throw '打包失败' }
    python -B ../SDJUPocket-SDK/platform-preview/plugin.py check "dist/signed/$version/pocket.review.sdplugin" --signer $env:SDPAGE_SIGNER
    if ($LASTEXITCODE -ne 0) { throw '验签失败' }
}
```

1. 核对签名指纹后导入 1.0.0，打开「复习计划」。勾选「高等数学 · 计算极限」，重开后「复习清单」仍显示已完成 1 / 3 项。
2. 导入 1.1.0，确认「权限和依赖无变化」后选择「更新插件 → 确认更新」。两个版本都使用 `round` 键，由宿主按包隔离。新版从 0 / 30 分钟开始。
3. 勾选「极限的常见变形」，本轮和高等数学两条进度均变为 33%。将目标改为 60 分钟，本轮变为 17%，课程仍为 33%。这两次操作只替换已有节点，沿用原生进度和选项切换动画。
4. 点「展开高等数学要点」，查看卡片展开后的提示。切到「按阶段 → 已完成」，只剩「回顾」组的一项。取消勾选后显示「还没有完成的任务」。切回「全部」后可再次勾选。筛选和展开会重建分组列表，保留已有分组和任务的标识。
5. 点「开始新一轮 → 继续本轮」可取消重置。「确认清除进度」清除当前版本的勾选，保留目标时长。
6. **回退会删除新版及其记录。** 在插件详情选择「回退到上一版 → 确认回退」。打开 1.0.0，确认高等数学仍已勾选，清单显示已完成 1 / 3 项。
