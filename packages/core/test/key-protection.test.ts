// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from 'vitest'
import { parseKeyFile, unwrapWithPassword, WrongPasswordError, wrapWithPassword } from '../src/key-protection'

const KEY = 'c'.repeat(64)

describe('chiave del database protetta da password', () => {
  it('si apre solo con la password giusta', () => {
    const file = wrapWithPassword(KEY, 'una password lunga')
    expect(file.data).not.toContain(KEY)
    expect(unwrapWithPassword(file, 'una password lunga')).toBe(KEY)
    expect(() => unwrapWithPassword(file, 'una password lungA')).toThrow(WrongPasswordError)
  })

  it('stessa password, file diversi (sale e IV casuali)', () => {
    const a = wrapWithPassword(KEY, 'una password lunga')
    const b = wrapWithPassword(KEY, 'una password lunga')
    expect(a.data).not.toBe(b.data)
    expect(a.kdf.salt).not.toBe(b.kdf.salt)
  })

  it('password troppo corta rifiutata', () => {
    expect(() => wrapWithPassword(KEY, 'corta')).toThrow(/almeno 8/)
  })

  it('un file manomesso non si apre', () => {
    const file = wrapWithPassword(KEY, 'una password lunga')
    const data = Buffer.from(file.data, 'base64')
    data[0] = data[0]! ^ 1
    expect(() =>
      unwrapWithPassword({ ...file, data: data.toString('base64') }, 'una password lunga'),
    ).toThrow(WrongPasswordError)
  })

  it('legge il formato v1 e il v2, rifiuta il resto', () => {
    expect(parseKeyFile('{"v":1,"protected":true,"data":"x"}')).toMatchObject({ v: 1 })
    expect(parseKeyFile(JSON.stringify(wrapWithPassword(KEY, 'una password lunga')))).toMatchObject({
      protection: 'password',
    })
    expect(() => parseKeyFile('{"v":3}')).toThrow()
  })
})
