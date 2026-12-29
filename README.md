# 口袋电机组件目录

该分支为 `preview-v1`，供支持在线目录的口袋电机开发版使用。这里只分发版本化安装包和经过签名的目录。应用与 SDK 在 [SDJUPocket](https://github.com/sh1roko516/SDJUPocket) 维护。

## 安装或更新

打开「更多 → 个性化 → 扩展管理 → 官方组件」。首次使用点击「在线获取目录」，已导入过旧索引时进入目录点击「检查更新」。核对变更并导入，再选择组件下载和预览。安装后单独授权并启用。

若无法连接 GitHub，可下载[签名索引](https://raw.githubusercontent.com/sh1roko516/SDJUPocket-Components/preview-v1/catalog/index.json)和对应的安装包，通过同一入口选择本地文件。索引序号为 2，有效期至 2027 年 1 月 29 日北京时间 20 时 44 分。过期后需获取新索引。

| 组件 | 版本 | 内容 | 数据权限 |
| --- | --- | --- | --- |
| [课业速览](https://raw.githubusercontent.com/sh1roko516/SDJUPocket-Components/preview-v1/catalog/study-day-0.1.1.sdplugin) | 0.1.1 | 下一节课和待交作业，可调整顺序、设置备忘，本版新增隐藏分区标题 | 下一节课摘要、待交作业摘要 |

- [对应源码](https://github.com/sh1roko516/SDJUPocket/tree/6fdf3cc82b2ccb2476d2d86d05b084fb8c80bdc0/sdk/components/study-day)使用声明式 API 5，与社区插件共用 SDK、权限和能力。
- 安装包的 SHA-256 为 `8b80cd4d19d10f76306c58b9033379d2cb6ab94c9865b7dc7520b3faec4123e5`。
- 只有宿主验证了预置公钥签名才会显示官方身份。名称、作者、下载域名和包 ID 都不能授予此身份。发布身份不会额外授予数据读取权限。

## 维护

在主仓完成源码评审与构建。每个版本使用不同文件名，核对包摘要、能力、最低 API、权限与变更说明。使用仓库外的独立目录密钥签发新序号，保持既有条目与撤回记录。不要在仓库中存放私钥或口令。将新版索引与对应制品一起提交，保留已发布的旧包以供有效期内的旧索引使用。

社区发布者可按[同一份目录指南](https://github.com/sh1roko516/SDJUPocket/blob/6fdf3cc82b2ccb2476d2d86d05b084fb8c80bdc0/sdk/catalog/README.md)创建自己的 HTTPS 目录，支持免签发布或自签名。
