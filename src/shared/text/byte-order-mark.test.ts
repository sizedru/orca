import { describe, expect, it } from 'vitest'
import {
  decodeTextWithByteOrderMark,
  withoutByteOrderMark,
  withByteOrderMarkOf
} from './byte-order-mark'

describe('decodeTextWithByteOrderMark', () => {
  it.each([
    ['UTF-16LE', 'fffee8553dd842de'],
    ['UTF-16BE', 'feff55e8d83dde42'],
    ['UTF-8 with a BOM', 'efbbbfe597a8f09f9982'],
    ['UTF-8', 'e597a8f09f9982']
  ])('decodes %s and drops its BOM', (_encoding, hex) => {
    expect(decodeTextWithByteOrderMark(Buffer.from(hex, 'hex'))).toBe('嗨🙂')
  })

  it.each(['fffe000041000000', '0000feff00000041'])(
    'refuses UTF-32 (%s) rather than reading it as UTF-16',
    (hex) => {
      expect(decodeTextWithByteOrderMark(Buffer.from(hex, 'hex'))).toBeUndefined()
    }
  )
})

it.each(['efbbbf26', '26'])(
  'preserves the UTF-8 prefix %s when editing a BSL directive',
  (prefix) => {
    const file = `${Buffer.from(prefix, 'hex').toString('utf8')}НаСервере`
    const text = withoutByteOrderMark(file)
    expect(text).toBe('&НаСервере')
    const saved = withByteOrderMarkOf(file, text.replace('Сервере', 'Клиенте'))
    expect(Buffer.from(saved).toString('hex')).toBe(
      prefix + Buffer.from('НаКлиенте').toString('hex')
    )
  }
)
