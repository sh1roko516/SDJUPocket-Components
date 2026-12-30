# 学习通适配器 1.0.0

[学习通适配器](main.ts) 是口袋电机 Dev 41 的独立页面插件，标识为 `adapter.chaoxing`。它只申请 `chaoxing.study.read`，使用宿主管理的学习通账号最近一次同步的记录。适配器不接收账号口令、Cookie 或原始网页，不使用插件存储。

## 使用

1. 从 Dev 的插件管理安装「学习通适配器」。进入插件详情，按宿主提示登录学习通并授权。
2. 打开页面核对同步时间和三个分区的状态。点击「课程」「待交作业」或「考试」预览记录。待交作业截止时间按北京时间显示，估算值标为「预计截止」。考试保留来源提供的时间和状态。
3. 内容较长时，一页可能少于 20 条。使用「下一页」「上一页」按实际页长翻阅，点「返回概览」重新读取摘要。关闭页面后不保留浏览位置。
4. 「共 0 条」表示已读到空列表。「暂时无法读取」和「来源格式已变化」表示该分区无法提供有效总数，其他可用分区仍可打开。

**同步时机**　登录并授权后，每次打开页面时宿主都会检查缓存。没有快照、上次同步距今超过 5 分钟，或设备时钟回拨到上次同步时间之前时，宿主会异步同步。可在顶栏或账号页手动刷新。适配器调用 `ctx.learning.read` 和翻页只读本地快照，不会发起同步。

**待交作业范围**　宿主按同步时的状态筛选，排除已提交、已截止和无法确定截止时间的作业。同步后刚提交或刚截止的作业可能仍在列表中，可刷新后再核对。

## 从源码打包

需要 Node.js 20+、npm、Python 3.10+ 和提供 `@sdjupocket/sdk/study` 的 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/2eba4c91041e700c4f37d3cc797f80f99476020d)。将 SDK 放在本仓库的同级目录，或将 `SDJU_COMPONENT_SDK` 设为 SDK 仓库根目录。正式目录的 `sdk-revision` 仅用于声明式组件。以下命令在组件仓库根目录运行，已安装 SDK 开发依赖时跳过第一行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/chaoxing/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/chaoxing/adapter.chaoxing.sdplugin
```

构建脚本调用预览 SDK 的类型检查、单文件编译及离线打包工具。生成的未签名包为 `dist/chaoxing/adapter.chaoxing.sdplugin`，可读入口和清单位于 `dist/chaoxing/adapter.chaoxing/`。打包成功仅证明文件与清单通过检查，能否访问学习记录还取决于宿主校验和用户授权。

## 校验跨插件调用

```sh
node platform-preview/chaoxing/build.mjs --with-reader
node --test platform-preview/chaoxing/test.mjs
```

该选项额外生成 `dist/chaoxing/demo.study-reader.sdplugin`。[调用测试](reader/main.ts) 仅申请 `study.read`，不直接读取宿主快照。安装后，在其设置里为「学习记录」选择学习通适配器，按提示授权。打开测试页面，核对「学习记录调用成功」及课程、待交作业和考试总数。无可用快照或撤销授权时，调用不能成功。该包仅用于测试跨插件调用。

离线测试直接运行两个编译产物，使用虚构数据检查分区状态、无快照、分页、长标题和服务响应。测试中的 `revoked` 是模拟的失败信封。实际撤权后，宿主可能在调用开始前拒绝执行，或中止正在进行的调用。测试期间无需账号、网络或 Android 工程。
