import { describe, expect, it } from 'vitest'
import { hasByteOrderMark, withByteOrderMark, withoutByteOrderMark } from './byte-order-mark'

describe('UTF-8 byte order mark', () => {
  it('keeps an existing marker out of editor text and restores its original bytes on save', () => {
    const diskText = '\uFEFF&НаСервере'
    const editorText = withoutByteOrderMark(diskText)

    expect(hasByteOrderMark(diskText)).toBe(true)
    expect(editorText).toBe('&НаСервере')
    expect(Buffer.from(withByteOrderMark(editorText, true), 'utf8').subarray(0, 3)).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf])
    )
  })

  it('does not add a marker to a file that started without one', () => {
    expect(withByteOrderMark('&НаСервере', false)).toBe('&НаСервере')
    expect(Buffer.from(withByteOrderMark('&НаСервере', false), 'utf8').subarray(0, 1)).toEqual(
      Buffer.from('&')
    )
  })
})
