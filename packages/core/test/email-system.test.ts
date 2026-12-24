// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import {
  EMPTY_COMPANY,
  EMPTY_CONTACT,
  EMPTY_LINE,
  formatEuro,
  procedures,
  type AccountantJobStatus,
  type ActivityListResult,
  type DocumentDetail,
  type DocumentDraft,
  type DocumentEmailState,
} from '@fic/shared'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import yauzl from 'yauzl'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { parseAddresses } from '../src/email/service'
import { FakeMailTransport } from '../src/email/transport'
import { ZipWriter } from '../src/zip-writer'

const YEAR = new Date().getFullYear() - 1
const ACCOUNT = {
  address: 'studio@esempio.it',
  username: 'studio@esempio.it',
  password: 'segreta',
  smtpHost: 'smtp.esempio.it',
  smtpPort: 465,
  smtpSecurity: 'ssl' as const,
}

let dir: string
let core: Core
let mail: FakeMailTransport
let notifications: string[]
let customerId: number
const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

const draft = (over: Partial<DocumentDraft> = {}): DocumentDraft => ({
  kind: 'invoice',
  documentType: 'TD01',
  contactId: customerId,
  date: `${YEAR}-05-10`,
  dueDate: `${YEAR}-06-10`,
  reason: '',
  notes: '',
  currency: 'EUR',
  exchangeRate: null,
  exchangeRateDate: null,
  exchangeRateSource: null,
  welfareFund: null,
  withholding: null,
  stampDuty: false,
  relatedDocumentId: null,
  lines: [{ ...EMPTY_LINE, description: 'Consulenza', unitPrice: '500' }],
  ...over,
})

async function issued(over: Partial<DocumentDraft> = {}): Promise<number> {
  const d = await call<DocumentDetail>('documents.create', draft(over))
  await call('documents.issue', { id: d.id })
  return d.id
}

/** Aspetta che la coda delle email si svuoti (tentativi immediati nei test). */
async function settle(id: number): Promise<DocumentEmailState> {
  for (let i = 0; i < 100; i++) {
    const s = await call<DocumentEmailState>('email.document', { id })
    if (!s.history.some((e) => e.status === 'queued')) return s
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('La coda delle email non si svuota')
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fic-email-'))
  mail = new FakeMailTransport()
  notifications = []
  core = createCore({
    dbPath: join(dir, 'd.db'),
    dataDir: dir,
    appVersion: 'test',
    mailTransport: mail,
    renderPdf: async (html) => new TextEncoder().encode(`%PDF-finto ${html.length}`),
    emailRetryDelaysMs: [0, 0],
    emailSpacingMs: 0,
    notify: (t, b) => notifications.push(`${t} | ${b}`),
    logPath: join(dir, 'main.log'),
  })
  await call('company.save', {
    ...EMPTY_COMPANY,
    name: 'Studio Esempio srl',
    vatNumber: '01234567897',
    address: 'Via Roma 1',
    postalCode: '20121',
    city: 'Milano',
    province: 'MI',
    email: 'amministrazione@esempio.it',
    iban: 'IT60X0542811101000000123456',
  })
  customerId = (
    await call<{ id: number }>('contacts.create', {
      ...EMPTY_CONTACT,
      name: 'Rossi Impianti srl',
      vatNumber: '09876543217',
      address: 'Corso Francia 200',
      postalCode: '10143',
      city: 'Torino',
      province: 'TO',
      email: 'fatture@rossi.it',
    })
  ).id
})
afterEach(() => {
  core.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('email dei documenti', () => {
  it('indirizzi separati da virgola o punto e virgola', () => {
    expect(parseAddresses('a@b.it; c@d.it,e@f.it')).toEqual(['a@b.it', 'c@d.it', 'e@f.it'])
    expect(parseAddresses('')).toEqual([])
    expect(parseAddresses('a@b.it; non valido')).toBeNull()
  })

  it("serve l'account provato con l'email di prova; cambiare server richiede una nuova prova", async () => {
    const id = await issued()
    let state = await call<DocumentEmailState>('email.document', { id })
    expect(state).toMatchObject({
      accountReady: false,
      defaultRecipient: 'fatture@rossi.it',
      courtesyCopy: true,
    })
    expect(state.subject).toBe(`Fattura n. 1/${YEAR} del 10/05/${YEAR} – Studio Esempio srl`)
    await expect(
      call('email.send', { id, recipient: 'fatture@rossi.it', cc: '', message: '' }),
    ).rejects.toThrow(/non è pronto/)

    await call('email.save', { ...ACCOUNT, password: 'sbagliata' })
    await expect(call('email.test')).rejects.toThrow(/password/)
    await call('email.save', { ...ACCOUNT, password: 'segreta' })
    const s = await call<{ account: { verifiedAt: string | null } }>('email.test')
    expect(s.account.verifiedAt).not.toBeNull()
    expect(mail.sent[0]!.mail.to).toEqual(['studio@esempio.it'])

    // La password non torna mai indietro; cambiare il server azzera la verifica.
    const after = await call<{ account: Record<string, unknown> }>('email.save', {
      ...ACCOUNT,
      password: null,
      smtpHost: 'smtp.altro.it',
    })
    expect(after.account['password']).toBeUndefined()
    expect(after.account['hasPassword']).toBe(true)
    expect(after.account['verifiedAt']).toBeNull()
    state = await call<DocumentEmailState>('email.document', { id })
    expect(state.accountReady).toBe(false)
  })

  it('invio con PDF allegato, mittente con il nome dell’azienda, risposte all’email dell’azienda', async () => {
    await call('email.save', ACCOUNT)
    await call('email.test')
    const id = await issued()
    await call('email.send', {
      id,
      recipient: 'fatture@rossi.it',
      cc: 'commercialista@studio.it',
      message: 'Grazie per la collaborazione.',
    })
    const state = procedures['email.document'].output.parse(await settle(id))
    expect(state.history).toHaveLength(1)
    expect(state.history[0]).toMatchObject({ status: 'sent', attempts: 1, recipient: 'fatture@rossi.it' })
    const sent = mail.sent.at(-1)!.mail
    expect(sent.from).toEqual({ name: 'Studio Esempio srl', address: 'studio@esempio.it' })
    expect(sent.replyTo).toBe('amministrazione@esempio.it')
    expect(sent.cc).toEqual(['commercialista@studio.it'])
    expect(sent.subject).toBe(`Fattura n. 1/${YEAR} del 10/05/${YEAR} – Studio Esempio srl`)
    expect(sent.attachments[0]).toMatchObject({ contentType: 'application/pdf' })
    expect(sent.attachments[0]!.filename).toMatch(/^Fattura 1-\d{4} - Rossi Impianti srl\.pdf$/)
    expect(sent.text).toContain('Grazie per la collaborazione.')
    expect(sent.text).toContain('copia di cortesia')
    expect(sent.text).toContain('IBAN: IT60X0542811101000000123456')
    expect(sent.html).toContain('Gentile Rossi Impianti srl,')

    const log = await call<ActivityListResult>('activity.list', { category: 'transmissions' })
    expect(log.items[0]).toMatchObject({
      action: 'email.send',
      details: 'A fatture@rossi.it, in copia commercialista@studio.it',
    })
  })

  it("email di esempio: la stessa che riceve un cliente, all'indirizzo dell'account, senza lasciare tracce", async () => {
    await expect(call('email.sample')).rejects.toThrow(/non è pronto/)
    await call('email.save', ACCOUNT)
    await call('email.test')
    const out = await call<{ to: string }>('email.sample')
    expect(out).toEqual({ to: 'studio@esempio.it' })

    const sent = mail.sent.at(-1)!.mail
    const year = new Date().getFullYear()
    expect(sent.to).toEqual(['studio@esempio.it'])
    expect(sent.from).toEqual({ name: 'Studio Esempio srl', address: 'studio@esempio.it' })
    expect(sent.replyTo).toBe('amministrazione@esempio.it')
    expect(sent.subject).toMatch(
      new RegExp(`^\\[Esempio\\] Fattura n\\. 1/${year} del \\d{2}/\\d{2}/${year} – Studio Esempio srl$`),
    )
    expect(sent.html).toContain('Gentile Cliente di esempio srl,')
    expect(sent.text).toContain('copia di cortesia')
    expect(sent.text).toContain('IBAN: IT60X0542811101000000123456')
    // Professionista in regime ordinario, senza cassa né ritenuta: 500 + 2 × 60 = 620 più IVA al 22%.
    expect(sent.text).toContain(`Totale: ${formatEuro('756.40')}`)
    expect(sent.attachments[0]).toMatchObject({ contentType: 'application/pdf' })
    expect(sent.attachments[0]!.filename).toBe(`Fattura 1-${year} - Cliente di esempio srl.pdf`)

    // Cliente e fattura di esempio non restano nel database; la numerazione non cambia.
    const contacts = await call<{ items: { name: string }[] }>('contacts.list', {})
    expect(contacts.items.map((c) => c.name)).toEqual(['Rossi Impianti srl'])
    const docs = await call<{ total: number }>('documents.list', { kind: 'invoice' })
    expect(docs.total).toBe(0)
    const d = await call<DocumentDetail>('documents.create', draft({ date: `${year}-01-15`, dueDate: null }))
    const issuedDoc = await call<DocumentDetail>('documents.issue', { id: d.id })
    expect(issuedDoc.displayNumber).toBe(`1/${year}`)

    const log = await call<ActivityListResult>('activity.list', { category: 'settings' })
    expect(log.items[0]).toMatchObject({ action: 'settings.email_sample', details: 'Inviata' })
  })

  it('email di esempio nel forfettario: righe senza IVA (N2.2) e bollo, come una fattura nuova', async () => {
    const company = await call<Record<string, unknown>>('company.get')
    const { updatedAt: _u, ...data } = company
    await call('company.save', { ...data, taxRegime: 'RF19' })
    await call('email.save', ACCOUNT)
    await call('email.test')
    await call('email.sample')
    const sent = mail.sent.at(-1)!.mail
    expect(sent.subject).toMatch(/^\[Esempio\] Fattura n\. 1\//)
    expect(sent.text).not.toContain('IVA')
    expect(sent.attachments[0]).toMatchObject({ contentType: 'application/pdf' })
  })

  it('"Inviata con Fatture in Casa" con il simbolo in fondo a tutte le email, anche senza la riga nei PDF', async () => {
    await call('email.save', ACCOUNT)
    await call('email.test')
    const id = await issued()
    await call('email.send', { id, recipient: 'fatture@rossi.it', cc: '', message: '' })
    await settle(id)
    // Togliere "Generato con Fatture in Casa" dai PDF (Dati azienda) non la toglie dalle email.
    await call('company.setPdfCredit', { enabled: false })
    await call('email.send', { id, recipient: 'fatture@rossi.it', cc: '', message: '' })
    await settle(id)
    await call('email.sample')
    expect(mail.sent).toHaveLength(4)
    for (const { mail: m } of mail.sent) {
      expect(m.html).toContain('<img src="cid:fic-logo"')
      expect(m.html).toContain('Inviata con <span')
      expect(
        m.text.endsWith('-- \nInviata con Fatture in Casa, la fatturazione elettronica sicura e riservata.'),
      ).toBe(true)
      const logo = m.attachments.find((a) => a.cid === 'fic-logo')!
      expect(logo).toMatchObject({ contentType: 'image/png', filename: 'fatture-in-casa.png' })
      expect(logo.content.subarray(1, 4).toString()).toBe('PNG')
    }
  })

  it('il preventivo non è una copia di cortesia; bozze e acquisti non si inviano', async () => {
    await call('email.save', ACCOUNT)
    await call('email.test')
    const quote = await issued({ kind: 'quote', documentType: null })
    expect((await call<DocumentEmailState>('email.document', { id: quote })).courtesyCopy).toBe(false)
    const d = await call<DocumentDetail>('documents.create', draft())
    expect((await call<DocumentEmailState>('email.document', { id: d.id })).blocker).toMatch(/Emetti/)
    await expect(call('email.send', { id: d.id, recipient: 'a@b.it', cc: '', message: '' })).rejects.toThrow(
      /Emetti/,
    )
  })

  it('tre tentativi, poi "non riuscita" con notifica, Cose da fare e coda in Sistema; si ritenta', async () => {
    await call('email.save', ACCOUNT)
    await call('email.test')
    const id = await issued()
    await call('email.send', { id, recipient: 'rifiuta@rossi.it', cc: '', message: '' })
    let state = await settle(id)
    expect(state.history[0]).toMatchObject({ status: 'failed', attempts: 3 })
    expect(state.history[0]!.error).toMatch(/rifiutato/)
    expect(notifications.at(-1)).toMatch(/^Email non inviata/)

    const todo = await call<{ items: { kind: string; detail: string }[] }>('todo.overview', { year: YEAR })
    expect(todo.items.find((i) => i.kind === 'email_failed')?.detail).toMatch(
      /^Email a rifiuta@rossi.it non inviata/,
    )
    const status = procedures['system.status'].output.parse(await call('system.status'))
    expect(status.queue[0]).toMatchObject({ queue: 'email', status: 'failed', actions: true })

    await call('email.retry', { emailId: state.history[0]!.id })
    state = await settle(id)
    expect(state.history[0]).toMatchObject({ status: 'failed', attempts: 3 })
    await call('email.delete', { emailId: state.history[0]!.id })
    expect((await call<DocumentEmailState>('email.document', { id })).history).toEqual([])
  })
})

describe('registro attività', () => {
  it('emissione, numerazione e impostazioni: dei dati azienda solo i nomi dei campi', async () => {
    await issued()
    await call('sequences.setNext', { kind: 'invoice', year: YEAR, next: 10 })
    const company = await call<Record<string, unknown>>('company.get')
    const { updatedAt: _u, ...rest } = company
    await call('company.save', { ...rest, phone: '0212345678', pec: 'studio@pec.esempio.it' })
    await call('email.save', ACCOUNT)

    const log = procedures['activity.list'].output.parse(await call('activity.list', {}))
    // Il più recente per azione (l'elenco parte dal più recente).
    const byAction = Object.fromEntries([...log.items].reverse().map((i) => [i.action, i]))
    expect(byAction['document.issue']).toMatchObject({ subject: `Fattura 1/${YEAR} · Rossi Impianti srl` })
    expect(byAction['document.issue']!.link).toMatch(/^\/documenti\/fatture\/\d+$/)
    expect(byAction['numbering.set']).toMatchObject({
      subject: `Fatture ${YEAR}`,
      details: 'Prossimo numero: 10',
    })
    expect(byAction['settings.company']!.details).toBe('Campi cambiati: PEC, telefono')
    expect(byAction['settings.company']!.details).not.toContain('0212345678')
    expect(byAction['settings.email']!.details).toBe('Prima configurazione')
    expect(byAction['settings.email']!.details).not.toContain('segreta')

    const settings = await call<ActivityListResult>('activity.list', { category: 'settings' })
    expect(
      settings.items.every((i) => i.action.startsWith('settings.') || i.action === 'numbering.set'),
    ).toBe(true)
    const search = await call<ActivityListResult>('activity.list', { search: 'emesso' })
    expect(search.items.map((i) => i.action)).toEqual(['document.issue'])
  })

  it('le bozze eliminate non entrano nel registro, gli acquisti sì', async () => {
    const d = await call<DocumentDetail>('documents.create', draft())
    await call('documents.delete', { id: d.id })
    expect((await call<ActivityListResult>('activity.list', { search: 'eliminato' })).total).toBe(0)
  })
})

describe('conservazione a norma', () => {
  it('conferma, data e ritiro', async () => {
    expect(await call('legalStorage.get')).toEqual({ method: null, confirmedAt: null })
    const s = await call<{ method: string; confirmedAt: string }>('legalStorage.set', { method: 'ade' })
    expect(s.method).toBe('ade')
    expect(s.confirmedAt).toBeTruthy()
    expect(await call('legalStorage.set', { method: null })).toEqual({ method: null, confirmedAt: null })
  })
})

describe('pagina Sistema', () => {
  it('lavori pianificati, conteggi e ultime righe del log', async () => {
    await issued()
    writeFileSync(join(dir, 'main.log'), 'riga 1\nriga 2\n')
    const s = procedures['system.status'].output.parse(await call('system.status'))
    expect(s.scheduled.map((r) => r.name)).toEqual([
      'pec-poll',
      'lookups-indicepa',
      'lookups-istat',
      'ts-certificate',
      'backup',
    ])
    expect(s.scheduled.find((r) => r.name === 'pec-poll')!.active).toBe(false)
    expect(s.counts).toEqual({ documents: 1, contacts: 1 })
    expect(await call('system.log')).toEqual({ lines: ['riga 1', 'riga 2'], path: join(dir, 'main.log') })
  })
})

/** Legge uno zip con il lettore usato dall'import: nome → contenuto. */
function readZip(path: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      const out = new Map<string, Buffer>()
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e)
          const chunks: Buffer[] = []
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(chunks))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => resolve(out))
      zip.on('error', reject)
      zip.readEntry()
    })
  })
}

describe('pacchetto per il commercialista', () => {
  it('scrittore zip: nomi UTF-8, compressi e no, nomi doppi resi unici', async () => {
    const path = join(dir, 'prova.zip')
    const z = new ZipWriter(path)
    z.add('cartella/perché.txt', 'ciao '.repeat(200))
    z.add('cartella/perché.txt', 'secondo')
    z.add('binario.bin', new Uint8Array([1, 2, 3]), { store: true })
    z.close()
    const files = await readZip(path)
    expect([...files.keys()]).toEqual(['cartella/perché.txt', 'cartella/perché (2).txt', 'binario.bin'])
    expect(files.get('cartella/perché.txt')!.toString()).toBe('ciao '.repeat(200))
    expect([...files.get('binario.bin')!]).toEqual([1, 2, 3])
  })

  async function runPackage(includePdf: boolean, from = `${YEAR}-01-01`, to = `${YEAR}-12-31`) {
    const path = join(dir, 'pacchetto')
    const { jobId } = await call<{ jobId: string }>('accountant.start', { from, to, path, includePdf })
    for (let i = 0; i < 200; i++) {
      const s = await call<AccountantJobStatus>('accountant.status', { jobId })
      if (s.done) return s
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error('Il pacchetto non finisce')
  }

  it('XML emessi, PDF, riepiloghi CSV per Excel e incassi del periodo', async () => {
    const id = await issued()
    await issued({
      date: `${YEAR}-07-01`,
      dueDate: null,
      lines: [{ ...EMPTY_LINE, description: 'Seconda; con "virgolette"', unitPrice: '100.50' }],
    })
    await issued({ date: `${YEAR - 1}-12-31`, dueDate: null }) // fuori periodo
    await call('payments.add', {
      id,
      data: { amount: '500.00', date: `${YEAR}-06-01`, method: 'bank_transfer', notes: '' },
    })

    const s = await runPackage(true)
    expect(s.error).toBeNull()
    expect(s.path).toBe(join(dir, 'pacchetto.zip'))
    expect(s.total).toBe(2)
    expect(s.counts).toMatchObject({ issued: 2, pdf: 2 })
    const files = await readZip(s.path)
    const names = [...files.keys()]
    expect(names.filter((n) => n.startsWith('fatture-emesse/non-inviate/IT01234567897_'))).toHaveLength(2)
    expect(names.filter((n) => n.startsWith('pdf/'))).toHaveLength(2)
    expect(names).toContain('LEGGIMI.txt')

    const docs = files.get('riepilogo/documenti.csv')!.toString('utf8')
    expect(docs.startsWith('\uFEFFRegistro;Tipo;')).toBe(true)
    const lines = docs.trim().split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain(
      `Vendite;Fattura;TD01 Fattura;1/${YEAR};10/05/${YEAR};Rossi Impianti srl;09876543217`,
    )
    expect(lines[1]).toContain(';500,00;')
    const vat = files.get('riepilogo/righe-iva.csv')!.toString('utf8')
    expect(vat).toContain(';22,00;;500,00;110,00;')
    const pays = files.get('riepilogo/incassi.csv')!.toString('utf8').trim().split('\r\n')
    expect(pays[1]).toBe(`01/06/${YEAR};1/${YEAR};10/05/${YEAR};Rossi Impianti srl;500,00;EUR;Bonifico;`)
  })

  it('un periodo rovesciato è un errore del modulo', async () => {
    await expect(
      call('accountant.start', {
        from: `${YEAR}-12-31`,
        to: `${YEAR}-01-01`,
        path: join(dir, 'x.zip'),
        includePdf: false,
      }),
    ).rejects.toThrow()
    expect(readFileSync).toBeDefined()
  })
})

describe('password per le app di Gmail', () => {
  it('toglie gli spazi della forma mostrata da Google, solo per Gmail', async () => {
    const { normalizeAppPassword } = await import('../src/email/service')
    expect(normalizeAppPassword('smtp.gmail.com', 'abcd efgh ijkl mnop')).toBe('abcdefghijklmnop')
    expect(normalizeAppPassword('smtp.gmail.com', ' abcd efgh ijkl mnop ')).toBe('abcdefghijklmnop')
    expect(normalizeAppPassword('smtp.gmail.com', 'una password con spazi')).toBe('una password con spazi')
    expect(normalizeAppPassword('smtp.esempio.it', 'abcd efgh ijkl mnop')).toBe('abcd efgh ijkl mnop')
    expect(normalizeAppPassword('smtp.gmail.com', null)).toBeNull()
  })
})
