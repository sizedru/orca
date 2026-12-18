# Provider Usage Status

An Orca quota plugin for Grok, Antigravity Gemini, Claude, Codex, Mistral Vibe and OpenCode Go.

- Compact items show `<PROVIDER> <5h remaining>% <7d remaining>%`.
- Tooltips label each quota window and count down to its optional reset time.
- The worker reads Grok from `/v1/accounts/grok` and Claude/Codex from `/v1/limits` over VPN.
- Stale values are marked with `~`; an over-pace five-hour value gets `!` and a warning tone.
- Missing Claude/Codex windows are shown as `—` until the server has data.
- Server `stale: true` is marked immediately; a failed `/v1/limits` poll marks the last good values stale after seven minutes.
- Grok and Claude/Codex are polled once a minute; Claude's source refreshes every five minutes and Codex's every minute.
- Clicking a provider item or using its **Обновить лимиты** command fetches the corresponding source immediately.
- Claude, Codex, Mistral and OpenCode Go share one `/v1/limits` request every minute. Configure its base URL in Settings → Plugins → Grok Usage Status; the default is `http://10.66.20.2:7465`.
- The **Mistral Vibe** sidebar panel shows graphical progress bars for `≈5 ч · личный бюджет` and `За месяц`, using each window's remaining percentage directly. Missing windows show **Нет данных**; `stale` and `lastError` are shown in the panel and Mistral status tooltip.
- The **OpenCode Go** sidebar panel shows progress bars for 5 hours, week, and month with local reset countdowns. Its compact status item displays the remaining percentages; a missing window shows `—`, and stale data is marked with `~`.
- A second compact item shows `GEMINI <5h remaining>% <week remaining>%` from `~/Downloads/Orca/gemini-quota.json`, refreshed by the Chrome extension.
- Gemini data is reread every minute. Quota items older than seven minutes are prefixed with `~` and shown with a warning tone. Gemini's tooltip includes reset countdowns.
- **Gemini: Обновить лимиты** rereads the snapshot file immediately.

The machine running Orca must be connected to the VPN for Grok, Claude and Codex. Enabling this trusted-worker plugin requires Orca's approval because it runs code and makes HTTP requests.

For local development, load this folder as a development plugin with Orca's plugin CLI. No credentials or Grok token are sent.
