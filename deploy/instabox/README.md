# Instabox 沙箱上的游戏服务托管

> 2026-11-24 建立。把 `/data/neon-heart/serve-loop.sh` 交给 systemd 用户服务托管，解决「沙箱重启后服务不会自己回来」的问题。

## 一、为什么需要它

`serve-loop.sh` 只负责「服务进程崩了自动拉起」。此前它是用 `setsid nohup` 手动启动的，
所以沙箱一旦真正重启，服务不会自动恢复。交给 systemd 之后：

- 开机自启（配合 `loginctl enable-linger x`，不需要有人登录）；
- 守护脚本本身被杀掉也会被重新拉起；
- 运行行为与之前完全一致（还是那个守护脚本在跑服务进程）。

## 二、安装

```bash
# 沙箱实例编号用 instabox ls --json 查；名字会变，编号不变
BOX=m_agqxoy6u363jxgfufg2onqxbm4
instabox push "$BOX" deploy/instabox/neon-heart.service /data/home/.config/systemd/user/neon-heart.service -p
instabox exec "$BOX" -- 'sudo loginctl enable-linger x; systemctl --user daemon-reload; systemctl --user enable --now neon-heart.service'
```

如果此前已有手动启动的 `serve-loop.sh` 在运行，切换顺序见下一节，中断只有几秒。

## 三、从手动启动切换到托管（2026-11-24 实际采用的做法）

```bash
L=$(pgrep -f "^/bin/sh /data/neon-heart/serve-loop.sh$")     # 手动启动的守护脚本
N=$(pgrep -f "^node /data/neon-heart/server/index.mjs$")     # 它拉起的服务进程
systemctl --user start neon-heart.service                     # 托管实例先启动，因端口被占它会每 2 秒重试
sleep 3
kill "$L"; kill "$N"                                          # 先杀旧守护脚本（防止它再拉起），再杀旧服务进程
# 托管实例在下一个重试周期接管
```

端口被占时服务进程的行为已实测：记录一条 `listen EADDRINUSE` 后**立即自行退出**，不会僵持。

## 四、日常操作

```bash
systemctl --user status neon-heart.service      # 状态
systemctl --user restart neon-heart.service     # 重启
journalctl --user -u neon-heart.service -n 50   # 守护脚本本身的输出
tail /tmp/neon-server-8081.log                  # 服务进程的访问日志（由 serve-loop.sh 写入）
```

重启服务仍然可以用老办法 `sudo fuser -k 8081/tcp`：服务进程被杀后守护脚本 2 秒内拉起。

## 五、实测记录（2026-11-24）

| 场景 | 结果 |
|---|---|
| 服务进程被强制杀掉 | 约 2 秒后恢复（守护脚本拉起） |
| 守护脚本本身被强制杀掉 | 约 4 秒后恢复（systemd 重新拉起整个单元） |
| 守护脚本的上级进程 | 用户级服务管理器（确认已归 systemd 托管） |
| 开机自启 | `is-enabled` 为 `enabled`，`Linger=yes` |
| 外部验收 | 版本一致、代码包哈希一致、控制台错误 0 |

**未能验证的一点**：沙箱「真正重启后自动恢复」本身没有实测——不想为了验证而重启正在服务的沙箱。
依据是标准机制：开机时用户级服务管理器启动默认目标，默认目标包含这个已启用的服务。
下次沙箱自然重启时留意一下服务是否自动回来。

## 六、回滚

```bash
systemctl --user disable --now neon-heart.service
setsid nohup /data/neon-heart/serve-loop.sh > /dev/null 2>&1 < /dev/null &
```

## 七、HSTS 回滚预案（证书异常时用，v0.9.19）

线上 `NH_FORCE_HSTS=1`（见 `deploy/instabox/neon-heart.service`），默认下发
`Strict-Transport-Security: max-age=31536000`（一年）。HSTS 是**浏览器记住**的：一年内访问该域名会被强制走 HTTPS，
用户连「继续访问」的按钮都没有。证书正常时这是好事，证书出问题时就成了放大器。

代码里留了开关（不改代码，只改环境变量再重启）：

| 目标 | 做法 | 效果 |
|---|---|---|
| 临时回滚到一天 | 单元里加 `Environment=NH_HSTS_MAX_AGE=86400` | 之后的响应只让浏览器记一天，留出处理窗口 |
| 完全停止下发 | `Environment=NH_HSTS_MAX_AGE=0` | 新响应不再带 HSTS 头 |
| 恢复一年 | 删掉这行 `Environment=NH_HSTS_MAX_AGE=…` | 回到默认 31536000 |
| 非法值（如 `abc`） | —— | 自动回退到一年，不会因为手误下发奇怪的值 |

操作步骤（沙箱上）：

```bash
mkdir -p ~/.config/systemd/user/neon-heart.service.d
cat > ~/.config/systemd/user/neon-heart.service.d/hsts-rollback.conf <<'CONF'
[Service]
Environment=NH_HSTS_MAX_AGE=86400
CONF
systemctl --user daemon-reload && systemctl --user restart neon-heart.service
curl -sI https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ | grep -i strict-transport
```

用 drop-in（`*.service.d/*.conf`）而不是改主单元，回滚时删掉这个文件 + `daemon-reload` + `restart` 即可，
主单元保持与仓库一致。

**必须知道的局限**：环境变量只影响「之后下发的响应」。已经记住一年 HSTS 的浏览器，
在这一年内无法通过服务端撤销——证书坏了只能尽快修证书，或引导用户换备用域名。
所以这个开关的真实价值是：**在问题被发现后，阻止把更长的记忆播给更多浏览器**，以及演练时可控。

验证：4 种取值（86400 / 默认 / 0 / 非法）实测通过，其中 86400 与 0 两种已固化为账号接口断言
（`server/test_api.mjs`，测试总数 112 → 116）。
