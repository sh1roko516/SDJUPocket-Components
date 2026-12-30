# 周课表与显示规则 · Dev 47

课表页由页面插件提供。使用学校课表时，先登录校园账号，给[上海电机学院适配器仓库](https://github.com/sh1roko516/SDJUPocket-Adapter-SDJU)的「教务课表 · 上海电机学院」`schedule.jwgl` 授予只读查询权限，再把它选为课表服务的课程来源。也可选用「本地课程」和「模拟教务课表」离线体验，无需真实教务账号。

| 插件 | 提供的功能 | 需要选择的来源 |
| --- | --- | --- |
| [本地课程](local/main.ts) `schedule.local` 1.2.0 | `schedule.source@1`，每周重复的一门课 | 无 |
| [课表服务](service/main.ts) `schedule.service` 1.3.0 | `schedule.service@1` 只读周课表，`schedule.workspace@1` 课表、日历与规则 | `schedule.source@1`，按顺序选择 1 至 3 个 |
| [课表](page/main.ts) `page.schedule` 1.3.0 | 周网格、课程详情、日历和规则管理 | `schedule.workspace@1`，选 1 个 |

## 快速体验

1. 在口袋电机 Dev 的「插件管理」中安装「课表」。也可分别导入 `page.schedule.sdplugin`、`schedule.service.sdplugin` 和 `schedule.local.sdplugin`。
2. 从课表页面的详情进入「配置课表服务」，安装课表服务，再进入「配置课程来源」，安装上述学校来源或本地课程。试读后选用，返回上一层试读课表服务。需要编辑规则时开启「允许本地编辑」，再选用该服务。之后也可在课表插件的来源设置中修改授权。试读只查询原始第一周，不读写缓存或规则。该页面需要能管理日历和规则的服务，旧版只读课表服务仍可供只读插件使用。
3. 打开课表时默认定位今天所在的教学周。今天在学期外时进入第 1 周。可按「上周」「下周」或左右滑动翻周。点周数打开教学日历，纵向浏览各月的每日课次，点教学周或日期可跳转。右上角选择来源提供的学期。单学期示例只显示当前项。
4. 点课程查看教师、地点、周次和节次。点空格可在该位置添加自定义课程。星期一到星期日填 1 至 7，起止节次填 1 至 16，单节课的起止节次相同。名称必填，最多 80 个 UTF-16 码元。教师、地点可留空，各最多 48 个码元。
5. 在「教学周」输入 `本周`、`单周`、`双周`、`全学期` 或 `1,3,5-8`。保存后可从右上角「规则」查看、修改、停用或删除规则。整门隐藏可直接停用或删除。点自定义课程可进入对应规则。进入「规则 → 按课程设置」可选择本学期原始课程名称，设置整门隐藏或编辑。批量改名时地点与教师留空可沿用原值。
6. 点右上角「刷新」更新课表。多学期来源会收到当前学期及刷新标志。若要改动本地来源本身，在「本地课程」的插件设置里编辑课名、教师、地点、星期和节次。

## 叠加模拟教务

本地模拟学期从 2027 年 2 月 22 日周一开始，共 18 周，默认每周三第 5 节有程序设计课。真实教务与模拟学期的日期和学期名称不同，请分别选用。

安装并启用「上海电机学院适配器示例」和 [SDJUPocket-Adapter-SDJU](https://github.com/sh1roko516/SDJUPocket-Adapter-SDJU) 的「模拟教务课表」`schedule.sdju`。选择模拟账号 A，授权该来源进行只读查询。在课表服务的「课程来源」中试读并追加模拟教务课表。

- 打开「合并所有来源」时，默认第一周有高等数学、大学英语、程序设计，第二周有程序设计和大学物理。关闭合并后只读取置顶来源。将模拟教务课表置顶，第 18 周仍可查看空白周网格、点空格新增自定义课程。
- 将本地课程改为周一第 1–2 节。第一周对应单元格显示「共2门」，点开可以分别查看两门课。再把课名改为「高等数学」、教师改为「林老师」、地点改为「A201」，相同课次只显示一次。
- 课名、教师、地点、星期、起止节次和实际时间完全相同才去重。未提供时间时按标准作息核对。不同来源的编号可能相同，服务为冲突编号分配新编号。各来源的学期名称、首周周一和总周数必须一致。错周、读取失败或超限时提示检查来源，避免展示不完整的课表。

## 数据与交互契约

页面由 [Dev 47 SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/66a00c8976b4042a6f02a7b24a320176e0d7d1df/platform-preview/typescript) 的通用 `pager`、`grid`、`menu`、`calendar`、`form`、标题栏操作与返回事件驱动。周网格默认七列五节，额外时段按需加行，重叠课程合并为同一个可点击单元格。地点在网格内只显示最后一段，课程详情保留完整地点。学校提供的实际起止时间优先。非标准时段会在网格内标出开始时间，同格多门课可点开分别查看。未提供起止时间的课程和新增自定义课程按标准节次显示。冲突、日期换算、视图切换和表单校验均由插件处理。页面不直接读取课程来源，也不持有存储权限。

[SDK 工作区契约](https://github.com/sh1roko516/SDJUPocket-SDK/blob/feat/live-schedule/platform-preview/typescript/src/workspace.ts) 按 `op` 区分 `week`、`calendar`、`catalog`、`rules`、`save`、`toggle` 和 `delete`。课表服务通过 `ctx.activation()` 识别真实的表单提交或按钮操作，提交前复核页面读取的版本。配置或内容已变化时，需要回到当前周重新打开。只读消费者仍可通过 `schedule.service@1` 请求 `{"week":1}`，获取应用规则后的课表。

- **学期选择**　课程来源可在周回复中提供 `terms` 学期列表和 `counts` 全学期每日课次。工作区使用完整 `term` 标识学期。选中其他学期后先读取新学期，成功后它会成为此来源下次打开的默认项。切换来源后重新采用来源提供的默认学期。只读服务指定学期查询不覆盖工作区已选项。单学期旧版来源继续接收 `{"week":1}` 形式的请求。
- **更新时间**　来源给出 `updatedAt` 时，课表按设备本地时间显示月日和时分。合并多个来源时取最早的采集时间。任一来源没有该信息时，不推测更新时间。
- **规则备份**　参阅[本地规则导入导出](BACKUP.md)。原始课表和缓存不进入规则备份。
- **周缓存**　服务使用 `local.storage` 分块保存合并后的原始课次。优先读当前来源配置对应的缓存，未命中或主动刷新时查询来源。缓存以 `ctx.sourceRevision()` 隔离来源、设置和账号变化。最多使用 9 个 2048 字节分块，容量不足时移除最早载入的整周。多学期来源刷新时更新整学期统计并清除该学期其他周的旧课次。没有统计时只为已读周标出课次。若只知道统计且有隐藏规则，待该周读取后再显示核实的每日课次。
- **课程目录**　支持 `catalog` 的来源可在周回复中提供本学期原始课名。多个来源取并集，加入已读周的原始名称后排序，每次显示 12 条，最多 300 条。已隐藏和已修改的课程仍可按原名设置。旧来源不提供目录、或完整目录超出回复容量时，可选范围以已缓存的原始课次为准。服务保存 `targetName` 指定的整门课程规则之前会复核目录和版本。
- **本地规则**　独立存储，按首周周一的日期区分学期。同一账号内切换来源仍保留规则，不覆盖原始数据。访客与各个账号各自保存规则和缓存。整门修改和隐藏按原始课名匹配，单次规则还核对星期、节次、原教师、地点和非标准起止时间。隐藏优先于修改，指定周次的修改优先于整门修改。每学期最多 12 条规则，合计不超过 3900 个 UTF-8 字节。规则存储共 4 个 2048 字节分块。清除课表服务的数据会删除该插件保存的缓存与规则。
- **容量恢复**　每周至多 35 次课，单次服务回复最多 12,288 个 UTF-8 字节。超过 20 门课程同一时间冲突时，点单元格后可翻页查看全部冲突。手动运行的文本预览在达到 32 行或 4096 个 UTF-8 字节前提示剩余课次。若调整来源后超出限制，可从错误页进入规则管理，逐步停用或删除自定义课程，也可调整课程来源后重试。

## 构建与验证

需要 Node.js 20.11+、npm、Python 3.10+ 和支持 Dev 47 的 SDK。默认将 SDK 与本仓库放在同一层。自定义位置时将 `SDJU_COMPONENT_SDK` 指向 SDK 根目录，并调整 npm 和 Python 命令。正式组件目录的 `sdk-revision` 仅供正式组件构建使用。

在本仓库根目录执行。已安装 SDK 开发依赖时可跳过第一行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/schedule/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.local.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.service.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/page.schedule.sdplugin
node --test platform-preview/schedule/test.mjs platform-preview/schedule/page.test.mjs platform-preview/schedule/service.test.mjs platform-preview/schedule/backup.test.mjs
```

[构建脚本](build.mjs) 将三个独立的未签名安装包写入 `dist/schedule/<插件 ID>.sdplugin`，同时在 `dist/schedule/<插件 ID>/` 下生成可读的 `main.js` 和 `manifest.json`。测试直接加载编译产物，覆盖选源、试读、课程合并、缓存、冲突提示、翻周、日历跳转、规则编辑及返回路径。

跨仓联调需要可信的同级目录 `../SDJUPocket-Adapter-SDJU`。先在该仓库中执行 `node platform-preview/schedule/build.mjs` 与 `node platform-preview/jwgl/build.mjs`，回到本仓库设置环境变量 `SDJU_SCHEDULE_ADAPTER=1` 后再运行上述测试。联调通过本机样例模拟学校查询响应，实际授权与界面交互需在 Dev 中验证。
