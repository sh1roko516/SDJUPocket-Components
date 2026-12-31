# 口袋电机官方组件

本仓库维护[口袋电机](https://github.com/sh1roko516/SDJUPocket)官方组件的源码和发行流程。组件与社区插件共用 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK)、权限和安装格式。官方身份仅来自应用预置公钥的验签结果。

在口袋电机 **Dev 50** 中可安装[考试与成绩页面及服务](platform-preview/academic)。选择学校教务来源或模拟来源后，在同一页切换考试安排和成绩，按考试状态或学期展开，查看考试须知、座位、学期 GPA 和课程明细。刷新失败时可查看来源保留的本地记录并重试。

在口袋电机 **Dev 49** 中可安装[课表页面、课表服务及本地课程](platform-preview/schedule)。配置好课表服务后，在「插件管理 → 课表」点「添加到概览」即可查看今日课程、时间和地点。还可以在「插件管理 → 设置 → 课表 → 桌面与提醒」分别开启桌面小组件和课前提醒。选择已授权的学校来源，可切换学期、查看周课表和教学日历。也能离线合并本地课程与模拟教务课表。开启「允许本地编辑」后，可点按课程或空白位置设置隐藏、修改和新增规则。三个插件可独立构建，不涉及正式组件目录。

在口袋电机 **Dev 43** 中可安装独立页面插件[模拟选课](platform-preview/selection)，使用本机模拟账号查询课程、查看时间冲突和学分上限，并分别体验选课和退课。每次操作都由宿主单独确认。演示不连接学校，不影响实际选课。

在口袋电机 **Dev 42** 中可分别安装[学习通适配器和学习页](platform-preview/chaoxing)。登录并授权后，在「学习」的插件设置里选择适配器，即可查看待交作业、剩余时间和考试，按课程或紧急度排序，或只看不足 24 小时就要截止的作业。两个插件独立打包，不参与正式版的组件目录发行。

在口袋电机 **Dev 40** 中体验页面插件更新，可使用独立示例[复习计划](platform-preview/review)。从三项清单更新到交互看板，按课程或阶段复习，再回退查看原清单。两版均从 Dev 的插件管理导入，不参与下方正式版的组件目录发行。

## 安装和升级

从应用「更多 → 个性化 → 扩展管理 → 官方组件」进入。首次使用点击「在线获取目录」，已有索引时进入目录点击「检查更新」。选择想用的组件，预览后确认安装并按需授权。三个组件可以分别安装、授权和停用。

本分支的 `catalog-4` 是待发布快照。合入源码不会自动发布。正式发行后也可从 [Releases](https://github.com/sh1roko516/SDJUPocket-Components/releases) 下载同一发行版的 `index.json` 和所需的 `.sdplugin`，通过官方组件入口离线导入。不要混用不同发行版的索引和包。

| 组件 | 版本 | 功能 | 读取范围 |
| --- | --- | --- | --- |
| [课业速览](components/study-day) | 0.1.2 | 将下一节课与待交作业放在同一卡片。可调整顺序、隐藏标题、只显示优先项或添加备忘 | 本机已授权的课程及作业摘要。组件不能联网 |
| [一周课程](components/week-view) | 0.1.0 | 在概览卡片和独立页面按周一至周日查看本周课程，可选课前便签 | 本机缓存的本周课程名称、时间和地点。组件不能联网 |
| [考试摘要](components/exam-summary) | 0.1.0 | 在概览的「考试安排」卡片显示最近一场或三场考试，点卡片进入考试安排 | 由宿主按原卡片设置显示名称、时间、地点、座位号、类型和待参加总数。组件不能联网 |

**考试摘要**需要支持 API 7 的宿主。安装并授予 `academic.exams.summary.read` 后启用组件，打开「更多 → 工作区 → 卡片」，点「考试安排」旁的齿轮，在「展示组件」中选择「考试摘要」。沿用原卡片的位置、宽度以及显示地点、类型、座位号和最近三场考试的四个开关。默认显示一场，座位号需主动开启且教务系统已公布才会显示。暂停组件、撤权或移除后，原卡片使用内置展示。

[考试摘要的视图](components/exam-summary/views/summary.json) 将地点和座位号放在同一行，类型和待参加总数放在另一行。紧凑卡片分行显示，总数只在最后一场下方出现。组件无法获取原始教务记录。旧版倒计时权限 `academic.exams.read` 不会自动授予考试摘要权限。社区开发者可使用同一个 `examSummary` 节点调整字段顺序与分组。

**一周课程**需要支持 API 6 的宿主，只申请 `schedule.week.read`，与「下一节课」分开授权。已缓存且当天无课时显示「无课」，缺少数据时提示暂无缓存。每天最多显示 16 节，超过时标出省略数量。可在概览和独立页面分别打开「显示课前便签」，填写要带的材料。便签默认关闭，只在界面中显示，不发送通知。

在支持切换课表视图的应用中，启用并授权后，进入「更多 → 个性化 → 工作区 → 底栏 → 课表 → 默认视图」，选择「一周课程」。从底栏打开时沿用独立页面的设置，概览卡片单独配置。跳转到指定日期时，应用仍会打开内置课表。

**课业速览**沿用 API 5。「只显示优先项」默认关闭。开启后，例如选中「待交作业」时，当前卡片只请求作业摘要。支持内置版的宿主可以在「随应用提供」离线安装或恢复课业速览 0.1.1。恢复会重置授权，并保留新版目录与历史撤回记录。

## 在本地构建

需要 Python 3.10+、JDK 17+ 和 Git。将 SDK 独立克隆到本仓库的同级目录，检出 [sdk-revision](sdk-revision) 中固定的 SDK 0.9.0 提交。使用已有 SDK 工作区时，建议单独创建一个工作树以免影响自己的开发分支。

```sh
git clone https://github.com/sh1roko516/SDJUPocket-SDK.git ../SDJUPocket-SDK
git -C ../SDJUPocket-SDK switch --detach 7f91c176c1ee571899209c7839b574c4f7deb20a
python -B tools/release.py build
python -B -m unittest discover -s tools -v
```

构建只读取本地文件。工具按 [catalog.properties](catalog.properties) 检查每个组件的标识、名称、版本、API、来源、权限和 SHA-256。成功后，`dist/catalog-4/` 包含 `study-day-0.1.2.sdplugin`、`week-view-0.1.0.sdplugin` 和 `exam-summary-0.1.0.sdplugin`。SDK 路径可以通过环境变量 `SDJU_COMPONENT_SDK` 指定。测试使用临时签名身份和合成课表、考试安排，无需正式密钥或学校账号。

独立预览与复现旧版可使用以下命令。

```sh
python ../SDJUPocket-SDK/sdk/sdplugin dev components/study-day --fixture assignments-next --out-dir dist
python ../SDJUPocket-SDK/sdk/sdplugin dev components/week-view --replay week-current,week-empty,week-partial,week-overflow,offline,source-unavailable,revoked --out-dir dist
python ../SDJUPocket-SDK/sdk/sdplugin dev components/exam-summary --replay exams-next,exam-summary-three,exam-summary-compact,exam-summary-hidden,exam-summary-pending,exams-empty,exam-summary-loading,exam-summary-refreshing,offline,source-unavailable,revoked --out-dir dist
python ../SDJUPocket-SDK/sdk/sdplugin build compat/study-day-0.1.1 --out-dir dist
```

[旧版基线](compat/study-day-0.1.1) 保留了 [preview-v1](https://github.com/sh1roko516/SDJUPocket-Components/tree/preview-v1) 中 0.1.1 的原始输入，重建结果必须与已分发的 2231 字节包逐字节一致。该目录不参与新版本发行。

## 在签名前预演更新

固定 SDK 后，在组件仓库根目录运行下面任一命令。演练仅使用临时目录和本地文件，核对历史目录签名，重新构建所有包，并执行与新发行相同的版本和撤回检查。无需私钥，不写入 `dist/`，不生成可发行的签名索引。

```sh
python -B tools/release.py plan
python -B tools/release.py plan --json
```

当前从目录 2 升到目录 4，报告按组件 ID 和渠道对照版本、上下架状态、最低 API、权限增减、文件名和摘要。课业速览 0.1.1 升到 0.1.2 后未增加权限，允许保留上一版回退。一周课程要求 API 6，申请 `schedule.week.read`。考试摘要要求 API 7，单独申请 `academic.exams.summary.read`。只支持 API 6 的宿主仍可使用前两个组件。`plan` 和 `build` 会检查所有上架条目的最低 API，要求不超过本仓的目标宿主 API 7。原样复现已发行的历史包不受此项限制。同一组件各渠道的撤回和最低安全版本共同生效。

| JSON 字段 | 审阅要点 |
| --- | --- |
| `entries[].action` | `add`、`upgrade`、`keep` 表示渠道新增、版本提升、版本不变。续签或下架也可能保留原版本，请同时检查 `fromStatus`、`status`、`reason`。 |
| `entries[].rollback` | `eligible` 表示从该渠道上一版本升级时，目录仍允许退回旧包。设备还须保有这个包。`revoked`、`below-minimum` 表示旧版本已被禁用。`null` 表示没有可比较的升级。 |
| `bundled[].restriction` | 单独评估应用内置的课业速览 0.1.1。`null` 表示目录允许恢复。除版本禁用外，所在渠道下架或撤回也会关闭内置恢复入口。 |

同一组件从预览渠道推广到稳定渠道时，在 `catalog.properties` 中保留两条记录，分别填写 `channel=preview` 和 `channel=stable`。若版本和内容相同，可指向同一个文件，两个条目的 API、权限和摘要仍分别核对。

从下一次发行开始，须通过 `--previous` 指定最近正式发布的签名索引。离线工具能核对索引签名和文件名中的序号，需由维护者确认它是最新正式版本。演练拒绝重复发行同序号。仅复现旧包可使用 `build`。

## 维护与发行

1. 修改 `components/<名称>/`，每次内容变更都要提升组件版本。运行 `sdplugin build` 核对新包摘要。将版本化文件名、摘要、权限、时间戳和变更说明写入 `catalog.properties`。总序号 `sequence` 严格递增，不得重用旧标签。目录续签时也必须提高序号，未变更的组件保持原版本和摘要。更新时保留原渠道、作者和安全撤回记录。
2. 通过代码审阅并合入 `main`。工作流仅在主分支构建，保留三天的测试制品。核对最新主分支和固定的 SDK 提交，运行上面的构建与测试。不要把生成的制品、私钥或密码提交到 Git。
3. 经批准发行后，在本机离线签署目录。下面的命令以 `catalog-4` 为例。将最后一个参数换成仓库外独立目录密钥的路径，在交互终端输入密码。不要复用应用或 CI 签名材料。签名工具要求目标文件尚不存在。

```sh
java ../SDJUPocket-SDK/sdk/catalog/SignCatalog.java catalog.properties dist/catalog-4 dist/signed-4.json /path/to/publisher.catalog.p12
python -B tools/release.py verify --index dist/signed-4.json
```

首次发行 `catalog-4` 时固定使用[预览目录 2](compat/catalog-2.json)作为历史基线。它来自 `preview-v1` 的 `70f6d70`，必须通过应用预置身份和索引摘要检查。序号 3 已用于未发行的本地签名演练，不再使用。首个正式发行版上线后，用 `--previous` 指定最新正式 Release 的公开签名索引。下面以从目录 4 更新到 5 为例，在构建与验签之间按上一步签署新目录。

```sh
gh release download catalog-4 --pattern index.json --output dist/catalog-4.json
python -B tools/release.py plan --previous dist/catalog-4.json
python -B tools/release.py build --previous dist/catalog-4.json
java ../SDJUPocket-SDK/sdk/catalog/SignCatalog.java catalog.properties dist/catalog-5 dist/signed-5.json /path/to/publisher.catalog.p12
python -B tools/release.py verify --index dist/signed-5.json --previous dist/catalog-4.json
```

即使上次目录已过期，历史限制仍然有效。验证工具会拒绝改名换源、漏掉旧渠道、降低安全版本下限、遗漏撤回、篡改同版本内容、回退签发时间或降低组件版本。普通下架请显式标注 `delisted`，安全撤回使用 `revoked`，并保留已撤回版本或提高安全下限。

签后运行 `verify` 时，工具先核对官方签名、仓库元数据与历史限制，再自动调用 SDK 0.9.0 的 `sdplugin preflight`。预检使用固定的官方公钥指纹和目标宿主 API 7，在临时目录逐一读取真实安装包，验证签名、摘要、清单和兼容范围。任一步骤失败都不会写入发行目录。通过文件传入签名索引和工作流通过标准输入传入索引使用相同的检查，命令成功时仅输出目录标签。

4. 验证通过后，`dist/catalog-<序号>/` 同时包含签名索引和全部组件包。工具会先在临时目录重建。若目标目录已含签名索引，会重新验签并检查有效期，遇到冲突包、额外文件或不同索引时停止，保留原文件。要对外发行，在本仓库使用已登录且有工作流权限的 GitHub CLI 执行下列命令，以目录 4 为例。只提交公开的签名索引，工作流不接收私钥。

```sh
gh workflow run components.yml --ref main -F signed_index=@dist/catalog-4/index.json
```

工作流从 `main` 重建组件，按同仓正式 Release 的最高目录序号下载历史索引。只改文档或测试时，`build` 可用同序号的索引复现已发行的包。即使该索引已过期，工具也会核对签名、全部元数据及每个包，只输出安装包。任何发行内容变化都需要新序号。

手动发行使用 `verify`，要求序号严格递增，并核对发布身份、索引有效期和每个安装包的签名与内容。独立发布任务仅接受本次通过检查的快照，核对主分支未移动，拒绝复用或倒退目录标签，再创建名为 `catalog-<序号>` 的 Release。仓库需要允许工作流创建标签和 Release，无需添加签名 Secrets。现有目录最长有效 31 天，请在过期前按上述流程续签。更换发布身份需要单独升级验签策略。

[更新记录](CHANGELOG.md) · [MIT 许可证](LICENSE)
