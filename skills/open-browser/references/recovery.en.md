# Recover a page or read a CLI error

| Result | Next step |
| --- | --- |
| `mode:agent` with `pages:[]` | Inspect `pageAvailability`. Wait for `page_bound` on first assignment. Select the page again if it closed. |
| `sync_pending` | Retry `reattachPage` with the original workspace and page IDs. |
| `workspace_not_found` | Check the profile and calling client, then call `getRecoverySummary` with the original workspace ID. Read `closeReason`, the page dispositions and operation receipts. If the summary says `nextAction:request_tab_selection`, ask the user to select the tab again. Older records may report `unknown`. |
| `service_shutdown` | If the user opted in when assigning the tab, the service recorded its browser-issued identity. Following a normal exit or a forced termination, a valid record in the same profile can rebind the same restored Chromium tab for 24 hours. Call `reattachPage` with the original IDs. Follow the summary if the user took over, the tab was lost, its identity changed or a submission needs verification. |
| `page_not_found`, `origin_denied` | Check the selected tab and site with the user. Several tabs may share a URL. |
| `stale_document`, `stale_control`, `stale_ref` | Observe the original page again and use the current target. |
| `outcome_unknown`, timeout | Keep the operation ID. Check its receipt and the site’s result before deciding to retry. |
| `RESPONSE_LOST` | The service may already have processed the request. After creating a workspace, verify its name and page with `listWorkspaces`. Query `getOperation` when you have an operation ID. |
| `target_obscured` | Inspect `obstruction` in the receipt and the foreground dialog in the latest observation before clearing the obstruction. |
| `human_verification_required` | Use `handOff` for the user to complete site verification, then wait with `reattachPage`. |

Closing the host ends the current Chromium context. A restored tab has a new document and needs fresh control refs and visual frames. For manual authorization, the user can click **Generate backup authorization code**. Redeem it once with `adoptCurrentTab` within two minutes.

## CLI errors

With `session`, read one `{id,result}` or `{id,error}` per line on stdout. With `--json <method>`, read `{result}` or `{error}` from stdout and check the exit status. The default single-call interface prints success to stdout and an error to stderr with a nonzero status. This wrapper accepts the absolute skill launcher path and preserves the original error code and launcher diagnostics.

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
