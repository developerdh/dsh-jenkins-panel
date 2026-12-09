# 安全策略

## 报告漏洞

请**不要**通过公开 Issue 报告安全问题。请使用 GitHub 的
[私密漏洞报告](https://github.com/developerdh/dsh-jenkins-panel/security/advisories/new)
（Security → Advisories → Report a vulnerability），或在仓库 Owner 的 GitHub 主页找到联系方式私信。

请在报告中包含：受影响版本、复现步骤、影响面（凭据泄露 / 任意请求 / 面板越权等），以及可行的修复建议。
收到后会在 7 天内确认，修复版本发布后一并公开致谢（如你同意）。

## 支持范围

只对最新发布的次版本提供安全修复。预发布版本（`-rc.N`）按最新 rc 处理。

## 安全设计要点

- **Token 不落配置文件**：每连接的 Jenkins Token 存在 dsh 凭据服务里（credential-ref
  `JENKINS_TOKEN_<NAME>`），配置只保存 ref 名；落盘文件与日志中不出现明文 Token。
- **凭据 API 只在 host 侧**：client 半经 `/jenkins/api/*` 读写，不直接接触 token 明文。
- **产物下载走白名单媒体路由**：`/jenkins/api/file` 只允许该构建产物清单内的路径，
  防路径穿越。
- **Jenkins 侧权限以所配 Token 为准**：插件不做额外的权限提升，建议为插件单独创建
  只读或按需授权的 Jenkins 账号。

如你在自建部署中发现上述边界被绕过，请按上面的流程私密报告。
