#!/usr/bin/env python3
import datetime
import json
import os
import struct
import sys
import tempfile
from pathlib import Path

EXTENSION_ID = 'haolddkmagodaeeibmifkpbcgjpnbimn'
MAX_MESSAGE_BYTES = 1_048_576
OUTPUT_PATH = Path.home() / 'Downloads' / 'Orca' / 'gemini-quota.json'


def read_message():
    prefix = sys.stdin.buffer.read(4)
    if not prefix:
        return None
    if len(prefix) != 4:
        raise ValueError('Incomplete message header.')
    message_size = struct.unpack('@I', prefix)[0]
    if message_size > MAX_MESSAGE_BYTES:
        raise ValueError('Message is too large.')
    payload = sys.stdin.buffer.read(message_size)
    if len(payload) != message_size:
        raise ValueError('Incomplete message body.')
    return json.loads(payload.decode('utf-8'))


def valid_quota_period(value):
    if not isinstance(value, dict):
        return False
    remaining = value.get('remainingPercent')
    reset = value.get('resetsAt')
    return (
        isinstance(remaining, (int, float))
        and not isinstance(remaining, bool)
        and 0 <= remaining <= 100
        and isinstance(reset, str)
    )


def validate_snapshot(value):
    if not isinstance(value, dict):
        raise ValueError('Invalid quota snapshot.')
    if value.get('provider') != 'antigravity' or value.get('account') != 'gemini-models':
        raise ValueError('Unexpected quota source.')
    if not valid_quota_period(value.get('weekly')) or not valid_quota_period(value.get('fiveHour')):
        raise ValueError('Missing Gemini quota periods.')
    fetched_at = value.get('fetchedAt')
    if not isinstance(fetched_at, str):
        raise ValueError('Missing snapshot timestamp.')
    datetime.datetime.fromisoformat(fetched_at.replace('Z', '+00:00'))
    return {
        'provider': 'antigravity',
        'account': 'gemini-models',
        'fetchedAt': fetched_at,
        'stale': value.get('stale') is True,
        'weekly': value['weekly'],
        'fiveHour': value['fiveHour'],
        **({'lastError': value['lastError']} if isinstance(value.get('lastError'), str) else {}),
        **({'checkedAt': value['checkedAt']} if isinstance(value.get('checkedAt'), str) else {}),
    }


def write_snapshot(snapshot):
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(snapshot, ensure_ascii=False, allow_nan=False, indent=2) + '\n'
    file_descriptor, temporary_path = tempfile.mkstemp(
        prefix='.gemini-quota-', suffix='.tmp', dir=OUTPUT_PATH.parent
    )
    try:
        with os.fdopen(file_descriptor, 'w', encoding='utf-8') as output:
            output.write(payload)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_path, OUTPUT_PATH)
    except Exception:
        try:
            os.unlink(temporary_path)
        except OSError:
            pass
        raise


def respond(value):
    payload = json.dumps(value, separators=(',', ':')).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('@I', len(payload)))
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def main():
    expected_origin = f'chrome-extension://{EXTENSION_ID}'
    if len(sys.argv) < 2 or sys.argv[1].rstrip('/') != expected_origin:
        return 1
    try:
        message = read_message()
        if message is None:
            return 0
        snapshot = validate_snapshot(message)
        write_snapshot(snapshot)
        respond({'ok': True})
    except Exception as error:
        respond({'ok': False, 'error': str(error)[:240]})
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
