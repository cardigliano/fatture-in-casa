// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import MailComposer from 'nodemailer/lib/mail-composer'
import type {
  FetchedMessage,
  MailboxCursor,
  OutgoingInvoice,
  PecAccountSettings,
  PecTransport,
} from './transport'

/**
 * Busta di posta certificata come la costruiscono i gestori: intestazioni X-Trasporto, daticert.xml e il
 * messaggio originale in postacert.eml. Serve al finto SdI e ai test.
 */
export async function pecEnvelope(opts: {
  inner: Buffer
  subject: string
  to: string
  messageId?: string
}): Promise<Buffer> {
  return new MailComposer({
    from: 'posta-certificata@pec.fatturapa.it',
    to: opts.to,
    subject: `POSTA CERTIFICATA: ${opts.subject}`,
    messageId: opts.messageId,
    headers: { 'X-Trasporto': 'posta-certificata' },
    text: 'Messaggio di posta certificata.',
    attachments: [
      {
        filename: 'daticert.xml',
        content: '<postacert tipo="posta-certificata"/>',
        contentType: 'application/xml',
      },
      { filename: 'postacert.eml', content: opts.inner, contentType: 'message/rfc822' },
      { filename: 'smime.p7s', content: Buffer.from('firma'), contentType: 'application/pkcs7-signature' },
    ],
  })
    .compile()
    .build()
}

/** Messaggio dello SdI (prima di essere imbustato dal gestore) con i file allegati. */
export async function sdiMessage(opts: {
  from: string
  to: string
  subject: string
  files: { name: string; content: Buffer | string }[]
}): Promise<Buffer> {
  return new MailComposer({
    from: opts.from,
    to: opts.to,
    subject: opts.subject,
    text: opts.subject,
    attachments: opts.files.map((f) => ({ filename: f.name, content: f.content })),
  })
    .compile()
    .build()
}

/** Ricevuta del gestore PEC (accettazione, non-accettazione, avvenuta-consegna, errore-consegna…). */
export async function providerReceipt(opts: {
  type: string
  refMessageId: string
  to: string
  subject: string
}) {
  return new MailComposer({
    from: 'posta-certificata@pec.gestore.it',
    to: opts.to,
    subject: `${opts.type.toUpperCase()}: ${opts.subject}`,
    headers: { 'X-Ricevuta': opts.type, 'X-Riferimento-Message-ID': opts.refMessageId },
    text: `Ricevuta di ${opts.type}`,
  })
    .compile()
    .build()
}

/** Ricevuta di consegna (RC) o notifica di scarto (NS) nel formato dei messaggi SdI 1.0. */
export function sdiReceiptXml(type: 'RC' | 'NS', fileName: string, sdiId: string): string {
  const ns = 'http://www.fatturapa.gov.it/sdi/messaggi/v1.0'
  const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  if (type === 'RC')
    return `<?xml version="1.0" encoding="UTF-8"?>
<types:RicevutaConsegna xmlns:types="${ns}" versione="1.0">
  <IdentificativoSdI>${sdiId}</IdentificativoSdI>
  <NomeFile>${fileName}</NomeFile>
  <DataOraRicezione>${at}</DataOraRicezione>
  <DataOraConsegna>${at}</DataOraConsegna>
  <MessageId>${sdiId}1</MessageId>
</types:RicevutaConsegna>
`
  return `<?xml version="1.0" encoding="UTF-8"?>
<types:NotificaScarto xmlns:types="${ns}" versione="1.0">
  <IdentificativoSdI>${sdiId}</IdentificativoSdI>
  <NomeFile>${fileName}</NomeFile>
  <DataOraRicezione>${at}</DataOraRicezione>
  <ListaErrori>
    <Errore>
      <Codice>00305</Codice>
      <Descrizione>1.4.1.1.2 IdCodice non valido</Descrizione>
      <Suggerimento>Verificare la partita IVA del cessionario/committente</Suggerimento>
    </Errore>
  </ListaErrori>
  <MessageId>${sdiId}1</MessageId>
</types:NotificaScarto>
`
}

/**
 * PEC e SdI finti, in memoria (FIC_FAKE_SERVICES=1 e test): ogni invio riceve la ricevuta di accettazione del
 * gestore e, dallo SdI, la ricevuta di consegna; se il cliente si chiama "… scarto …", una notifica di scarto.
 */
export class FakePecTransport implements PecTransport {
  readonly mailbox: { uid: number; source: Buffer }[] = []
  readonly sent: OutgoingInvoice[] = []
  uidValidity = 1
  private nextUid = 1
  private sdiCounter = 1000
  failNextSend: string | null = null
  /** false: nessuna risposta automatica (i test aggiungono a mano le ricevute). */
  autoRespond = true
  /** Message-ID dell'ultimo invio. */
  lastMessageId = ''

  async verify(a: PecAccountSettings): Promise<void> {
    if (a.password === 'sbagliata')
      throw new Error('SMTP: nome utente o password non accettati dal gestore PEC.')
  }

  async append(source: Buffer): Promise<void> {
    this.mailbox.push({ uid: this.nextUid++, source })
  }

  async send(a: PecAccountSettings, mail: OutgoingInvoice): Promise<{ messageId: string }> {
    if (this.failNextSend) {
      const m = this.failNextSend
      this.failNextSend = null
      throw new Error(m)
    }
    this.sent.push(mail)
    const messageId = `<invio-${this.sent.length}-${Date.now()}@fatture-in-casa.local>`
    this.lastMessageId = messageId
    if (!this.autoRespond) return { messageId }
    await this.append(
      await providerReceipt({
        type: 'accettazione',
        refMessageId: messageId,
        to: a.address,
        subject: mail.fileName,
      }),
    )
    const discard = /<Denominazione>[^<]*scarto[^<]*<\/Denominazione>/i.test(mail.xml)
    const type = discard ? 'NS' : 'RC'
    const sdiId = String(this.sdiCounter++)
    const receiptName = `${mail.fileName.replace(/\.xml$/i, '')}_${type}_001.xml`
    const inner = await sdiMessage({
      from: 'sdi07@pec.fatturapa.it',
      to: a.address,
      subject: `${discard ? 'Notifica di scarto' : 'Ricevuta di consegna'} ${sdiId}`,
      files: [{ name: receiptName, content: sdiReceiptXml(type, mail.fileName, sdiId) }],
    })
    await this.append(await pecEnvelope({ inner, subject: `Invio File ${sdiId}`, to: a.address }))
    return { messageId }
  }

  async fetchNew(_a: PecAccountSettings, cursor: MailboxCursor, limit: number) {
    const same = cursor.uidValidity === this.uidValidity && cursor.lastUid !== null
    const messages: FetchedMessage[] = this.mailbox
      .filter((m) => !same || m.uid > (cursor.lastUid as number))
      .slice(0, limit)
      .map((m) => ({ uid: m.uid, source: m.source }))
    return { uidValidity: this.uidValidity, messages }
  }
}
