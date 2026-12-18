#!/usr/bin/env python3
import json
import os
import shlex
import shutil
import sys
from pathlib import Path

HOST_NAME = 'com.orca.gemini_quota'
EXTENSION_ID = 'haolddkmagodaeeibmifkpbcgjpnbimn'


def main():
    if sys.platform != 'darwin':
        raise SystemExit('This installer currently supports macOS with Google Chrome.')

    source_script = Path(__file__).resolve().with_name('native_host.py')
    host_directory = Path.home() / 'Library' / 'Application Support' / 'Orca' / 'GeminiQuotaNativeHost'
    host_directory.mkdir(parents=True, exist_ok=True)
    host_script = host_directory / 'native_host.py'
    shutil.copy2(source_script, host_script)

    launcher = host_directory / 'run-native-host'
    launcher.write_text(
        '#!/bin/sh\nexec '
        + shlex.quote(sys.executable)
        + ' '
        + shlex.quote(str(host_script))
        + ' "$@"\n',
        encoding='utf-8'
    )
    launcher.chmod(0o755)

    registration_directory = (
        Path.home() / 'Library' / 'Application Support' / 'Google' / 'Chrome' / 'NativeMessagingHosts'
    )
    registration_directory.mkdir(parents=True, exist_ok=True)
    registration_path = registration_directory / f'{HOST_NAME}.json'
    registration_path.write_text(
        json.dumps(
            {
                'name': HOST_NAME,
                'description': 'Writes Gemini quota snapshots for Orca.',
                'path': str(launcher),
                'type': 'stdio',
                'allowed_origins': [f'chrome-extension://{EXTENSION_ID}/'],
            },
            indent=2,
        )
        + '\n',
        encoding='utf-8'
    )
    os.chmod(registration_path, 0o600)
    print(f'Registered {HOST_NAME} for Google Chrome.')
    print(f'Quota file: {Path.home() / "Downloads" / "Orca" / "gemini-quota.json"}')


if __name__ == '__main__':
    main()
