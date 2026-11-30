# 恢复页面与读取错误

| 返回 | 下一步 |
| --- | --- |
| `mode:agent` 且 `pages:[]` | 查看 `pageAvailability`。首次绑定时等待 `page_bound`，已关闭的页需要重新选择。 |
| `sync_pending` | 用原工作区和页面调用 `reattachPage` 重试同步。 |
| `workspace_not_found` | 核对 profile 和调用方，用原工作区 ID 调用 `getRecoverySummary`。读取 `closeReason`、页面处置和动作回执。历史记录没有可用绑定时，按 `nextAction:request_tab_selection` 请用户重新选页。旧记录可能返回 `unknown`。 |
| `service_shutdown` | 用户交付标签时可勾选重启恢复。服务在授权时记录浏览器生成的页面身份。正常退出或服务进程被强制终止后，原资料中的有效记录可在 24 小时内重新绑定 Chromium 恢复的同一标签。用原工作区和页面调用 `reattachPage` 取得新观察。人工接管、原标签未恢复、页面身份变化或提交仍待核实时，请按恢复摘要重新选页。 |
| `page_not_found`、`origin_denied` | 核对用户实际选中的标签和站点。恢复时按用户选择绑定，同一地址可能有多个标签。 |
| `stale_document`、`stale_control`、`stale_ref` | 对原页重新观察，核对控件再提交。 |
| `outcome_unknown`、请求超时 | 保留原 operationId，查询动作回执，核对站点结果后再决定是否重试。 |
| `RESPONSE_LOST` | 请求已发出，服务可能已执行。创建任务后用 `listWorkspaces` 核对名称和页面。有 operationId 时用 `getOperation` 核对回执。 |
| `target_obscured` | 查看回执的 obstruction 和观察中的前景弹窗，核对后再处理遮挡。 |
| `human_verification_required` | 用 `handOff` 请用户处理站点验证，用 `reattachPage` 等待交回。 |

宿主进程关闭会结束当前 Chromium 上下文。恢复标签会得到新文档，旧控件引用和一次性视觉帧随之失效。备用授权流程由用户点击「生成备用授权码」，然后调用 `adoptCurrentTab` 兑换，一次有效，期限两分钟。

## CLI 错误

连续调用使用 `session`，每行 stdout 按请求 id 返回 `{id,result}` 或 `{id,error}`。单次脚本调用可用 `--json <方法>`，统一从 stdout 读取 `{result}` 或 `{error}` 并检查退出码。兼容旧版时，单次 CLI 成功时在 stdout 返回结果，失败时以非零状态退出，并在 stderr 返回错误。下面的 Python 函数接收 Skill 启动器的绝对路径，保留错误码和原始启动错误。

```python
import json
import subprocess

def call(launcher, method, params):
    proc = subprocess.run([launcher, method], input=json.dumps(params),
                          text=True, capture_output=True)
    if proc.returncode == 0:
        return json.loads(proc.stdout)
    try:
        detail = json.loads(proc.stderr)["error"]
    except (ValueError, KeyError, TypeError):
        detail = {"code": "CLI_EXIT", "message": proc.stderr.strip()}
    raise RuntimeError(proc.returncode, detail)
```

<!-- source-sha256: 06ce7ba2e45127c0ff5d9f7cb3463b3d09a85a657c76ba95e4bb10fc5fbd3107 -->
