# AC Universal TV RC2

Apple TV 测试分支。每个代理客户端只启用一个文件。先关闭该客户端内的官方 Universal、旧 AC Universal、TV12 Clean 及其他处理相同字幕的插件。原配置可保留以便回退。iPhone 上已经通过测试的 RC1 可以继续使用。

| 客户端 | HBO 仅官方字幕 | HBO 官方优先，英文单轨尝试 Google |
| --- | --- | --- |
| Loon 插件 | AC-Universal-TV-RC2.plugin | AC-Universal-TV-RC2-Google.plugin |
| Shadowrocket 模块 | AC-Universal-TV-RC2.srmodule | AC-Universal-TV-RC2-Google.srmodule |
| Stash 覆写 | AC-Universal-TV-RC2.stoverride | AC-Universal-TV-RC2-Google.stoverride |

## 使用与隐私

HBO 选择 English CC。标准版只匹配已识别的官方英简字幕。Google 实验版在没有识别到中文轨、英文分片能定位到当前剧集时，将英文台词分组发送给 Google 的翻译接口，返回后按序号合成，英文在上、简中在下。无需在 HBO 里找新的翻译开关。没有确认另一轨是否可用、只提供繁中、简中清单超时等情况可能保留原文。

Google 版的翻译请求把台词放在 HTTPS 查询参数中，服务商及可查看完整请求的本地日志可能记录文本。脚本不向翻译服务复制 HBO 的播放地址、Cookie、鉴权请求头或签名。服务可用性没有保证。超时、返回格式不匹配、序号缺失、超过 80 句或编码后长度大于 4800 的分片将保留原文。两版的差异只涉及 HBO，其他平台沿用原有翻译和偏好设置。

整合版采用 Universal 的多平台 MITM 范围，比 HBO 独立插件覆盖更多主机。只需 HBO 官方字幕时可继续用 TV12 Clean。对 HBO 的本地缓存行为见 ../tv12-clean 和 ../tv12。标准版与 Google 版不要同时开启。Shadowrocket 如果再次显示 No Internet Connection，先关闭模块做对照，回到已验证的 Loon 播放环境。

## 版本与构建

- Loon 和 Shadowrocket 以仓库 ac 目录的 RC1 为基础。RC1 使用上游 v1.8.4，并沿用 Disney+ 的 ac.5 路径修正和 v1.7.5 相关脚本。HBO 移除 RC1 的三条 R3 规则，换成一条播放清单规则和一条 WebVTT 规则。
- Stash 使用 SHA-256 固定的上游 v1.8.4 覆写，单独替换 HBO 和 Disney+ 路径及脚本。未对其他平台的共享脚本做全局替换。
- 标准 Loon 版直接引用 TV12 Clean 原脚本。Stash 和 Shadowrocket 的兼容脚本把网络超时按秒传给客户端，JavaScript 计时器仍使用毫秒。Shadowrocket 采取上游的单位约定，实际运行情况仍需验证。
- Google 版以 TV12 Clean 为基础，单独检查主清单是否含中文，并在英文单轨处理处插入 google.js.in。Google 接口使用 DualSubs 既有的 Google 兼容路径，未调用付费 Cloud Translation API。

在仓库根目录运行以下命令，需要 Python 3、PyYAML 和 Node.js。可通过 AC_STASH 指向本地上游文件。维护时先固定新版运行脚本提交，再更新 build.py 中的 pin 并构建入口。

```sh
python3 ac/rc2-tv/build.py
node --test ac/test.mjs ac/tv*/test.mjs ac/rc2-tv/test.mjs
```

## 验收

先在 Loon 选《The Undoing》的英文字幕测试开播和跳转，再用 Google 版打开菜单中只有英文的《ROME》，最后抽查 Disney+。TV12 诊断版已有实机反馈，RC2 组合、在线整集翻译和新客户端尚待实机验证。模拟测试不运行真实代理客户端，不验证证书、网络节点或视频解码。
