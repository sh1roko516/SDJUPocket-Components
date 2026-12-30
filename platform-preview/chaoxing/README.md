# 学习页和学习通适配器

口袋电机 Dev 42 支持分别安装这两个插件。适配器负责提供已授权的学习记录，学习页负责显示作业与考试。两者通过只读服务 `chaoxing.records.read@1` 协作。

| 插件 | 版本 | 唯一权限 | 用途 |
| --- | --- | --- | --- |
| [学习通适配器](main.ts) · `adapter.chaoxing` | 1.1.0 | `chaoxing.account.read` | 通过 `ctx.chaoxing.read` 读取宿主保管的快照。可以单独打开并预览课程、待交作业和考试 |
| [学习](page/main.ts) · `page.chaoxing` | 1.0.0 | `chaoxing.records.read` | 通过用户选择的来源查看记录，使用 `ctx.call(chaoxingRecords, …)` 读取摘要和当前页 |

账号登录、手动同步、提醒和打开学习通由宿主管理。插件不接收账号口令、Cookie 或原始网页，不使用插件存储。页面关闭后不保留浏览位置。两个插件都在构建时打入所需的 SDK 和本地代码，运行时各有独立的清单和入口。

## 安装和使用

1. 在 Dev 插件管理中安装或更新「学习通适配器」。登录学习通并授权。若之前安装了 Dev 41 的预览版，请升级到 1.1.0 后确认新权限。
2. 安装「学习」。在插件设置中为「学习记录」选择「学习通适配器」，按提示授权并打开页面。
3. 「作业」显示全部待交作业数、课程总数和上次同步时间。可选择「按紧急度」「按课程」或打开「只看紧急作业」。紧急作业的剩余时间不足 24 小时。筛选后列表标题显示符合条件的数量，顶部仍显示全部待交作业数。
4. 「考试」显示考试标题、课程、时间和状态。未提供的信息会标记为「未标注」。点击顶栏「同步」可更新记录，页面保留标签、排序和筛选，回到第一页。

**记录范围**　宿主每次读取时排除已截止的作业。同步时已提交、无法确定截止时间的作业不计入待交列表。同步后刚提交的作业需要再次同步才能更新。时间按北京时间显示，估算值标为「预计截止」。考试时间保留来源提供的文字。

**分页和计时**　宿主先筛选和排序整个列表，再按条数和字节限制分页，每页最多 20 条。点击「上一页」「下一页」可按实际页长翻阅。前台计时事件 `@tick` 更新倒计时。待交总数或筛选后的数量改变时，旧偏移可能会跳过记录，页面会回到第一页。手动同步后的 `@refresh` 也会清除旧偏移。翻页和计时只读本地快照。

**数据状态**　「暂无待交作业」表示已读到空列表。「暂时无法读取」和「来源格式已变化」表示相应分区无法提供有效数据，其他可用分区仍可查看。无缓存时可在顶栏同步。若未能读取记录，检查来源选择、登录和授权。

## 从源码打包

需要 Node.js 20+、npm、Python 3.10+ 和提供 `@sdjupocket/sdk/chaoxing` 及 Dev 42 页面节点的 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/f6724a40638faa16d3d806626b833cc57450c5b8)。将 SDK 放在本仓库的同级目录，或将 `SDJU_COMPONENT_SDK` 设为 SDK 仓库根目录。正式目录的 `sdk-revision` 仅用于声明式组件。以下命令在组件仓库根目录运行，已安装 SDK 开发依赖时跳过第一行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/chaoxing/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/chaoxing/adapter.chaoxing.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/chaoxing/page.chaoxing.sdplugin
```

构建脚本依次执行类型检查、单文件编译和离线打包。`dist/chaoxing/` 下的两个未签名安装包可分别导入，对应同名目录内有可读的 `main.js` 和 `manifest.json`。打包校验不授予访问权限。

## 校验跨插件调用

```sh
node platform-preview/chaoxing/build.mjs --with-reader
node --test platform-preview/chaoxing/test.mjs
```

`--with-reader` 额外生成 `dist/chaoxing/demo.chaoxing-reader.sdplugin`。[调用测试](reader/main.ts) 只申请 `chaoxing.records.read`。安装后，在其设置中为「学习记录」选择学习通适配器并授权，核对「学习记录调用成功」和各分区的总数。使用「学习」无需安装此包。

离线测试使用虚构数据运行三个编译产物，覆盖跨插件调用、权限、分页、长标题、倒计时边界、同步、无缓存及来源异常。测试中的 `revoked` 是模拟的失败信封。实际撤权后，宿主可能在调用开始前拒绝执行，或中止正在进行的调用。测试期间无需账号、网络或 Android 工程。
