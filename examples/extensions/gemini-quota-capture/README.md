# Orca Gemini Quota Capture

Chrome extension that writes the Gemini Models weekly and five-hour quota to `~/Downloads/Orca/gemini-quota.json` every five minutes.

## Install locally

1. Open `chrome://extensions` and enable Developer mode.
2. Remove an older unpacked copy of this extension if present, then choose **Load unpacked** and select this directory. Its fixed extension ID is required for host registration.
3. Run `python3 install-native-host.py` from this directory once. This registers a small macOS Native Messaging host for Google Chrome and writes only to `~/Downloads/Orca/gemini-quota.json`.
4. Open Antigravity's **Models & Usage** page while signed in, then refresh that page once. This lets the extension learn the request's short-lived authorization headers from Antigravity itself.
5. Open Antigravity's **Models & Usage** page while signed in, then refresh that page once. This lets the extension learn the request's short-lived authorization headers from Antigravity itself.

The extension captures only requests to Google's `GetUserQuotaSummary` RPC. Authorization headers stay in Chrome session storage and are neither sent to the native host nor written to the quota file. The host accepts only Gemini quota snapshots from this extension and writes the weekly and five-hour remaining percentages, reset timestamps, and display messages. It does not include the combined Claude/GPT quota group.

The Antigravity tab must remain open. Chrome's five-minute alarm asks that tab to refresh the quota. If authorization expires or the response is unavailable, the last snapshot is kept with `stale: true` and a `lastError`; refresh the Models & Usage page to let the extension observe fresh authorization headers. Chrome's download-location prompt setting does not affect the native host.
