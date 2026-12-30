# 课表预览 · 1.0.0

在口袋电机 Dev 44 中，可以用一门本地课程试读并浏览整学期的周课表。还可以加入模拟教务课程，切换来源顺序，观察课表服务如何合并重复记录、显示时间冲突。三个插件都能单独构建和安装，无需真实教务账号。

| 插件 | 提供的能力 | 需要选择的来源 |
| --- | --- | --- |
| [本地课程](local/main.ts) `schedule.local` | `schedule.source@1` | 无 |
| [课表服务](service/main.ts) `schedule.service` | `schedule.service@1` | `schedule.source@1`，可按顺序选择 1 至 3 个 |
| [课表预览](page/main.ts) `page.schedule` | 周课表页面 | `schedule.service@1`，选 1 个 |

## 只用本地课程

1. 在 Dev 插件管理中导入并启用 `schedule.local.sdplugin`、`schedule.service.sdplugin`、`page.schedule.sdplugin`。
2. 在「本地课程」中设置课名、地点、教师、星期和起止节次。默认课程是每周三第 5–6 节的程序设计，地点为实验楼 201，教师为王老师。手动运行可核对第一周的安排。
3. 打开「课表服务」的「课程来源」，试读「本地课程」。核对第一周的课次和首堂课，再确认选用。运行「课表服务」可查看第一周的汇总。
4. 打开「课表预览」的「课表服务」，试读并选用「课表服务」，再打开页面。顶部分别显示教学周、上课次数、冲突课次，以及本周的日期范围。点「上一周」「下一周」切换，首周和末周的对应按钮不可用。

本地模拟学期从 2027 年 2 月 22 日周一开始，共 18 周。本地课程每周重复。星期一到星期日对应 1 至 7，起止节次均为 1 至 16，单节课的起止节次相同。课程名必填，最多 80 个 UTF-16 码元。教师、地点可以留空，各最多 48 个码元。偏好由宿主保存在本机。插件不使用本地存储、事件、账号或网络。

## 加入模拟教务课程

安装并启用内置的「上海电机学院适配器示例」以及 [SDJUPocket-Adapter-SDJU](https://github.com/sh1roko516/SDJUPocket-Adapter-SDJU) 的「模拟教务课表」`schedule.sdju`，选第一个模拟账号，授权该来源查询模拟课表。在「课表服务」的「课程来源」中试读并添加「模拟教务课表」。

- 保持「合并所有来源」开启。使用默认本地课程时，第一周可看到高等数学、大学英语、程序设计，第二周可看到程序设计和大学物理。
- 把本地课程改成周一第 1–2 节。第一周高等数学和程序设计会同时标注「时间冲突」。将本地课名改成「高等数学」、教师改成「林老师」、地点改成「A201」，相同课次只显示一次。
- 关闭合并，只读取排在首位的来源。把模拟教务课表放在首位后，第 18 周显示「本周无课」。把本地课程放在首位，仍可看到该课。切换顺序后重新打开页面核对结果。

## 调用和错误处理

两种输入均通过 `trial` 试读。每次只向当前候选发一次 `{"week":1}` 请求。SDK 先校验整周数据和实际返回的周次，再由插件生成一行不超过 120 个 UTF-16 码元的摘要。试读课表服务时，该服务仍按自己的设置查询课程来源。试读本身不保存选择。

正常翻周时，页面向所选服务请求对应周次。服务打开合并后，用 `ctx.sources` 获取有序标识，再用 `ctx.callSource` 逐个读取。关闭合并时，用 `ctx.call` 读取第一个来源。所有课次按星期、起始节次和结束节次排序，同一时段沿用来源顺序。课名、教师、地点、星期、起止节次完全相同才去重。不同来源的编号可以相同，服务为冲突编号分配新的编号，保证每条记录可区分。

同一天有任意节次重叠，页面和手动运行摘要都会标明冲突。概览按涉及冲突的课次计数，一次课同时与两次课重叠也只计一次。页面的临时状态只保留当前周和总周数。此版本提供按周滚动查看的课程列表，原生网格课表留待后续版本。

合并要求各来源的学期名称、第一周起始日期和总周数一致。单周最多 20 次课，完整的服务响应最多 4096 个 UTF-8 字节。来源失效、返回错周、数据损坏或合并超限时，本次读取失败，不展示部分课表。可检查来源选择和授权，逐项试读，或减少合并的来源后重试。若授权已撤销或服务抛出异常，宿主会中止调用，可能保留上次成功加载的周次并提示失败。可从「来源」重新试读，检查配置和授权。

## 构建和离线测试

需要 Node.js 20+、npm、Python 3.10+ 和支持 Dev 44 试读、选源及 `@sdjupocket/sdk/schedule` 的 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/5d5ec279704b55b1d4cde204d07e26b8de3f71a6)。默认将 SDK 与本仓库放在同一层。自定义位置时将 `SDJU_COMPONENT_SDK` 指向 SDK 根目录，并相应调整 npm 和 Python 命令。正式组件目录的 `sdk-revision` 不用于此预览。

在本仓库根目录执行。已有 SDK 开发依赖时跳过第一行，后续步骤均可离线运行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/schedule/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.local.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/schedule.service.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/schedule/page.schedule.sdplugin
node --test platform-preview/schedule/test.mjs
```

[构建脚本](build.mjs) 把三个独立的未签名安装包写入 `dist/schedule/<插件 ID>.sdplugin`，同时在 `dist/schedule/<插件 ID>/` 写出可读的 `main.js` 和 `manifest.json`。[测试](test.mjs) 加载实际编译产物，核对调用顺序、单候选试读、课次去重、冲突标注、限额、翻周和错误恢复。

如需跨仓联调，将可信的适配器仓库放在同级目录 `../SDJUPocket-Adapter-SDJU`，先在该仓库中运行 `node platform-preview/schedule/build.mjs`。回到本仓库，将环境变量 `SDJU_SCHEDULE_ADAPTER` 设为 `1` 再运行上述测试，即可加载编译后的模拟教务课表插件，验证两周数据经过四个插件后的显示结果。此项测试用本机样例模拟宿主的学校查询响应。实际授权与页面交互需在 Dev 中验证。
