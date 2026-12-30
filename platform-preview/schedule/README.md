# 周课表与显示规则 · Dev 45

用本地课程就能离线体验周课表、教学日历和课程规则。加入模拟教务课表后，还可以核对多来源合并和冲突提示。两个来源均使用虚构数据，不需要真实教务账号。

| 插件 | 提供的功能 | 需要选择的来源 |
| --- | --- | --- |
| [本地课程](local/main.ts) `schedule.local` 1.0.0 | `schedule.source@1`，每周重复的一门课 | 无 |
| [课表服务](service/main.ts) `schedule.service` 1.1.0 | `schedule.service@1` 只读周课表，`schedule.workspace@1` 课表、日历与规则 | `schedule.source@1`，按顺序选择 1 至 3 个 |
| [课表](page/main.ts) `page.schedule` 1.1.0 | 周网格、课程详情、日历和规则管理 | `schedule.workspace@1`，选 1 个 |

## 快速体验

1. 在口袋电机 Dev 的「插件管理」中安装「课表」。也可分别导入 `page.schedule.sdplugin`、`schedule.service.sdplugin` 和 `schedule.local.sdplugin`。
2. 从课表页面的详情进入「配置课表服务」，安装课表服务，再进入「配置课程来源」，安装本地课程。试读后选用，返回上一层试读课表服务。需要编辑规则时开启「允许本地编辑」，再选用该服务。之后也可在「来源」单独开关这项授权。试读只查询原始第一周，不读写缓存或规则。该页面需要能管理日历和规则的服务，旧版只读课表服务仍可供只读插件使用。
3. 打开课表。默认从 2027 年 2 月 22 日周一开始，共 18 周，每周三第 5–6 节有程序设计课。翻周查看其他周，点周数打开教学日历。日历左侧为教学周，点日期直接跳转。已读周显示应用规则后的每日课次，未读周按需读取。
4. 点课程查看教师、地点、周次和节次。点空格可在该位置添加自定义课程。星期一到星期日填 1 至 7，起止节次填 1 至 16，单节课的起止节次相同。名称必填，最多 80 个 UTF-16 码元。教师、地点可留空，各最多 48 个码元。
5. 在「教学周」输入 `本周`、`单周`、`双周`、`全学期` 或 `1,3,5-8`。保存后可从「课表规则」查看、修改、停用或删除规则。整门隐藏可直接停用或删除。点自定义课程可进入对应规则。
6. 从页面底部「刷新本周」重新读取来源。若要改动本地来源本身，在「本地课程」的插件设置里编辑课名、教师、地点、星期和节次。

## 叠加模拟教务

安装并启用「上海电机学院适配器示例」和 [SDJUPocket-Adapter-SDJU](https://github.com/sh1roko516/SDJUPocket-Adapter-SDJU) 的「模拟教务课表」`schedule.sdju`。选择模拟账号 A，授权该来源进行只读查询。在课表服务的「课程来源」中试读并追加模拟教务课表。

- 打开「合并所有来源」时，默认第一周有高等数学、大学英语、程序设计，第二周有程序设计和大学物理。关闭合并后只读取置顶来源。将模拟教务课表置顶，第 18 周显示「本周无课」。
- 将本地课程改为周一第 1–2 节。第一周对应单元格提示时间冲突，点开可以分别查看两门课。再把课名改为「高等数学」、教师改为「林老师」、地点改为「A201」，相同课次只显示一次。
- 课名、教师、地点、星期和起止节次完全相同才去重。不同来源的编号可能相同，服务为冲突编号分配新编号。各来源的学期名称、首周周一和总周数必须一致。错周、读取失败或超限时提示检查来源，避免展示不完整的课表。

## 数据与交互契约

页面由 [Dev 45 SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/349efc8711a3f3aa2b9a95c39f696461a8bc9b25/platform-preview/typescript) 的通用 `pager`、`grid`、`form` 和返回事件驱动。周网格按有课时段合并行，重叠部分单独显示。冲突、日期换算、视图切换和表单校验均由插件处理。页面不直接读取课程来源，也不持有存储权限。

[SDK 工作区契约](https://github.com/sh1roko516/SDJUPocket-SDK/blob/349efc8711a3f3aa2b9a95c39f696461a8bc9b25/platform-preview/typescript/src/workspace.ts) 按 `op` 区分 `week`、`calendar`、`rules`、`save`、`toggle` 和 `delete`。课表服务通过 `ctx.activation()` 识别真实的表单提交或按钮操作，提交前复核页面读取的版本。配置或内容已变化时，需要回到当前周重新打开。只读消费者仍可通过 `schedule.service@1` 请求 `{"week":1}`，获取应用规则后的课表。

- **周缓存**　服务使用 `local.storage` 分块保存合并后的原始课次。优先读当前来源配置对应的缓存，未命中或主动刷新时查询来源。缓存以 `ctx.sourceRevision()` 隔离来源、设置和账号变化。最多使用 9 个 2048 字节分块，容量不足时移除最早载入的整周。未缓存或已移除的周在日历中显示「未读」。
- **本地规则**　独立存储，按首周周一的日期区分学期。同一账号内切换来源仍保留规则，不覆盖原始数据。访客与各个模拟账号各自保存规则和缓存。整门修改和隐藏按原始课名匹配，单次规则还核对星期、节次、原教师和地点。隐藏优先于修改，指定周次的修改优先于整门修改。每学期最多 12 条规则，合计不超过 3900 个 UTF-8 字节。规则存储共 4 个 2048 字节分块。清除课表服务的数据会删除该插件保存的缓存与规则。
- **容量恢复**　每周至多 20 次课，单次服务回复最多 4096 个 UTF-8 字节。若调整来源后超出限制，可从错误页进入规则管理，逐步停用或删除自定义课程，也可调整课程来源后重试。

## 构建与验证

需要 Node.js 20+、npm、Python 3.10+ 和支持 Dev 45 的 SDK。默认将 SDK 与本仓库放在同一层。自定义位置时将 `SDJU_COMPONENT_SDK` 指向 SDK 根目录，并调整 npm 和 Python 命令。正式组件目录的 `sdk-revision` 仅供正式组件构建使用。

在本仓库根目录执行。已安装 SDK 开发依赖时可跳过第一行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/schedule/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.local.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.service.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/page.schedule.sdplugin
node --test platform-preview/schedule/test.mjs platform-preview/schedule/page.test.mjs platform-preview/schedule/service.test.mjs
```

[构建脚本](build.mjs) 将三个独立的未签名安装包写入 `dist/schedule/<插件 ID>.sdplugin`，同时在 `dist/schedule/<插件 ID>/` 下生成可读的 `main.js` 和 `manifest.json`。测试直接加载编译产物，覆盖选源、试读、课程合并、缓存、冲突提示、翻周、日历跳转、规则编辑及返回路径。

跨仓联调需要可信的同级目录 `../SDJUPocket-Adapter-SDJU`。先在该仓库中执行 `node platform-preview/schedule/build.mjs`，回到本仓库设置环境变量 `SDJU_SCHEDULE_ADAPTER=1` 后再运行上述测试。联调通过本机样例模拟学校查询响应，实际授权与界面交互需在 Dev 中验证。
