# 考试与成绩 · Dev 50

在口袋电机 Dev 中安装「考试与成绩」后，打开「插件管理 → 考试与成绩 → 配置考试与成绩服务」。选择「考试与成绩服务」，在服务里配置一个教务来源。来源和服务都支持先试读再选用。试读仅返回考试总数及是否来自本地记录。

| 插件 | 提供的功能 | 使用的能力 |
| --- | --- | --- |
| [考试与成绩](page/main.ts) `page.academic` 1.0.0 | 考试安排、学期成绩、GPA 和教务明细 | 选用一个 `academic.records@1` 服务 |
| [考试与成绩服务](service/main.ts) `academic.service` 1.0.0 | 校验并提供 `academic.records@1` 记录 | 选用一个 `academic.source@1` 来源 |

[学校适配器仓库](https://github.com/sh1roko516/SDJUPocket-Adapter-SDJU)提供两个来源。使用「教务考试与成绩 · 上海电机学院」`academic.jwgl` 时，需登录校园账号，在「学校账号 → 连接考试与成绩」中连接教务网页并授权只读查询。也可使用「模拟考试与成绩」`academic.sdju` 查看虚构数据。服务和页面自身都不申请校园账号、网络或本地存储权限。

## 使用

- 在「考试安排」中查看待参加和已结束的考试。无待参加考试时优先展示已有记录。时间和地点未公布会明确标记。长篇考试须知点开可阅读全文。
- 切到「成绩」，点学期标题下的「展开」或「收起」查看课程。每次展开一个分组，超过四组可翻组。学期 GPA、计入门数、学分和课程绩点折算使用来源提供的全学期结果。未通过与未计入 GPA 分别标识。
- 考试和成绩每页最多五条，按实际返回条数翻页。切换栏目会保留各自的位置。点「查看明细」阅读全部附加字段，较多字段可继续翻页。系统返回或「收起明细」回到原列表。
- 正常打开时优先读取已授权来源的本地记录，首次无缓存时由来源查询。右上角「刷新」更新当前栏目。底部显示最近采集时间，按北京时间显示。刷新失败时若来源返回缓存，会展示旧记录、原因和重试入口。没有可读结果时可重试或切换栏目。
- 页面状态只保存分组、翻页、明细位置及采集时间等元数据。每次操作都重新经服务读取授权范围内的内容。记录采集时间变化时关闭旧明细，避免错用原行号。缓存由学校适配器按账号和栏目管理。

## 构建与验证

使用 Node.js 20.11+、npm、Python 3.10+，并将支持 Dev 50 教务契约的 SDK 放在同级目录。自定义位置可设置 `SDJU_COMPONENT_SDK` 并调整下方 npm 和 Python 命令。已安装 SDK 开发依赖时可跳过第一行。在本仓库根目录执行以下命令。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/academic/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/academic/academic.service.sdplugin
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/academic/page.academic.sdplugin
node --test platform-preview/academic/academic.test.mjs
```

[构建脚本](build.mjs)在 `dist/academic` 生成两个独立的未签名 Dev 包及可读源码，不改动正式组件目录。[测试](academic.test.mjs)直接调用两份编译产物，使用虚构教务数据。真实账号权限、教务系统返回与设备端缓存需在宿主上验证。
