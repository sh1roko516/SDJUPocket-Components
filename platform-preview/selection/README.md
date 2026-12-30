# 模拟选课 · 1.0.0

[页面插件](main.ts) `page.selection` 在口袋电机 Dev 43 中演示选课和退课。课程、账号和结果全部由宿主在本机模拟，练习没有截止时间。无需真实教务账号，不影响学校选课。

## 试用

1. 在 Dev 插件管理中安装并启用内置的「上海电机学院适配器示例」`school.sdju`，导入 `page.selection.sdplugin`。
2. 选择模拟账号，为当前页面授权查询，点击「打开页面」。只开查询就能浏览。页面显示已选门数、已选学分和上限。可选的课程显示剩余名额，已满、时间冲突或超出学分上限的课程没有选课按钮。
3. 点击「选课 · 高等数学」。若尚未授权选课，按宿主提示开启对应权限后再点一次。核对宿主确认页中的账号、课程和操作，取消后可以「重新查询」检查记录未变。确认后页面从「选课」重新打开。
4. 在「已选」查看当前模拟账号的课程。点击「退课 · 高等数学」并单独授权、确认退课。选课和退课的授权互相独立，每次操作都要确认。

## 请求和状态

[清单](manifest.json) 使用格式 6 的 `page@1`，依赖 `school.sdju` 1.0.0。所有请求都通过 `sdju.jwgl.session@1` 发起。

| 操作 | 权限 | 参数 | 触发方式 |
| --- | --- | --- | --- |
| `demo.selection.read` | `school.query` | `{}` | 打开、切换标签、重新查询和点击课程按钮时读取最新列表 |
| `demo.selection.add` | `school.action` | `{"id":"M101"}` | 在「选课」点击指定课程的选课按钮 |
| `demo.selection.drop` | `school.action` | `{"id":"M101"}` | 在「已选」点击指定课程的退课按钮 |

页面从查询返回的 JSON 文本读取学期、学分上限和课程列表。一个画面最多容纳 12 门模拟课程。课程编号由大写英文字母开头，只含大写字母和数字，最长 24 位。按钮 ID 使用小写编号，例如 `add_m101`，提交给宿主时沿用原始编号。页面只在临时状态中保存标签序号，读取失败时清空课程并提供重试。

每次点击都使用新查到的课程状态重新判断按钮是否可用。若已不符合条件，页面直接更新列表。若仍可操作，页面调用一次 `ctx.session.propose`，随后提交完整页面。宿主负责授权、确认、执行和结果提示。只有下一次查询读到变更，页面才会更新已选记录。插件不接触登录凭据、不访问网络、不写入插件存储。

## 离线构建和测试

需要 Node.js 20+、npm、Python 3.10+，以及支持 Dev 43 `ctx.session.propose` 的 [SDJUPocket-SDK](https://github.com/sh1roko516/SDJUPocket-SDK/tree/660956a2296f6bf83aa881b60d783ab61995d278)。SDK 默认与本仓库同级。自定义路径时将 `SDJU_COMPONENT_SDK` 设为 SDK 根目录，并相应调整下方 npm 和 Python 命令。正式组件目录的 `sdk-revision` 不用于此示例。

在本仓库根目录运行，已安装 SDK 开发依赖时跳过第一行。

```sh
npm --prefix ../SDJUPocket-SDK/platform-preview/typescript ci --ignore-scripts
node platform-preview/selection/build.mjs
python -B ../SDJUPocket-SDK/platform-preview/plugin.py check dist/selection/page.selection.sdplugin
node --test platform-preview/selection/test.mjs
```

[构建脚本](build.mjs) 输出未签名安装包 `dist/selection/page.selection.sdplugin`，并将可读的 `main.js` 和 `manifest.json` 写入 `dist/selection/page.selection/`。[离线测试](test.mjs) 在 Node.js 中加载编译产物，用虚构数据核对请求顺序、提案参数和页面状态。原生授权和确认流程需在 Dev 中验证。
