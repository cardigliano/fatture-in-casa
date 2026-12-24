// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { formatEuro, KINDS, TS_OPERATION_LABELS, type Method } from '@fic/shared'
import { eq } from 'drizzle-orm'
import { basename } from 'node:path'
import { changedKeys, documentSubject, type ActivityInput } from './activity'
import type { AppDatabase } from './db/connection'
import { documentPayments, documents, sdiSubmissions } from './db/schema'
import { italianDate } from './dates'

/**
 * Voci del registro attività per le procedure RPC (SPECS §23). Il core chiama before() prima della procedura
 * (per leggere ciò che dopo non c'è più, o lo stato da confrontare) ed entry() dopo una riuscita.
 * Delle impostazioni si registrano i campi cambiati, mai i valori; mai password, pincode o chiavi.
 */

/** Nomi leggibili dei campi delle impostazioni. */
const FIELD_LABELS: Record<string, string> = {
  activityType: 'tipo di attività',
  taxRegime: 'regime fiscale',
  name: 'ragione sociale',
  firstName: 'nome',
  lastName: 'cognome',
  country: 'paese',
  vatNumber: 'partita IVA',
  taxCode: 'codice fiscale',
  address: 'indirizzo',
  streetNumber: 'numero civico',
  postalCode: 'CAP',
  city: 'comune',
  province: 'provincia',
  rea: 'REA',
  email: 'email',
  pec: 'PEC',
  phone: 'telefono',
  iban: 'IBAN',
  paymentBeneficiary: 'beneficiario',
  welfareFund: 'cassa previdenziale',
  withholding: 'ritenuta',
  featureOverrides: 'funzioni attive',
  username: 'nome utente',
  password: 'password',
  pincode: 'pincode',
  smtpHost: 'server SMTP',
  smtpPort: 'porta SMTP',
  smtpSecurity: 'sicurezza SMTP',
  imapHost: 'server IMAP',
  imapPort: 'porta IMAP',
  imapSecurity: 'sicurezza IMAP',
  imapFolder: 'cartella IMAP',
  environment: 'ambiente',
  endpoint: 'indirizzo del servizio',
  enabled: 'backup automatico',
  folder: 'cartella',
  keepDaily: 'backup giornalieri da tenere',
  keepMonthly: 'backup mensili da tenere',
  merchantCode: 'codice esercente',
  appId: 'identificativo app',
  apiKey: 'chiave API',
  affiliateKey: 'Affiliate Key',
  host: 'indirizzo IP del POS',
  port: 'porta del POS',
  terminalId: 'codice terminale',
}

function fields(keys: string[]): string {
  const labels = [...new Set(keys.map((k) => FIELD_LABELS[k.split('.')[0]!] ?? k))]
  return labels.length ? `Campi cambiati: ${labels.join(', ')}` : 'Nessun campo cambiato'
}

type Any = Record<string, unknown>

export interface AuditHooks {
  /** Stato prima della procedura, passato a entry(). */
  before?: (input: Any) => unknown
  entry: (input: Any, output: unknown, before: unknown) => ActivityInput | null
}

export function auditHooks(
  database: AppDatabase,
  current: {
    company: () => unknown
    pec: () => unknown
    ts: () => unknown
    email: () => unknown
    pos: () => unknown
    backup: () => unknown
  },
): Partial<Record<Method, AuditHooks>> {
  const { db } = database
  const subject = (id: number) => documentSubject(database, id)
  const doc = (action: ActivityInput['action'], details?: (input: Any, output: unknown) => string) => ({
    entry: (input: Any, output: unknown): ActivityInput => ({
      action,
      subject: subject(input['id'] as number),
      documentId: input['id'] as number,
      details: details?.(input, output) ?? '',
    }),
  })
  const bySubmission = (action: ActivityInput['action'], details?: (input: Any) => string): AuditHooks => ({
    before: (input) =>
      db
        .select({ documentId: sdiSubmissions.documentId, fileName: sdiSubmissions.fileName })
        .from(sdiSubmissions)
        .where(eq(sdiSubmissions.id, input['submissionId'] as number))
        .get(),
    entry: (input, _o, before) => {
      const s = before as { documentId: number; fileName: string } | undefined
      if (!s) return null
      return {
        action,
        subject: subject(s.documentId),
        documentId: s.documentId,
        details: [s.fileName, details?.(input)].filter(Boolean).join(' · '),
      }
    },
  })
  const settings = (
    action: ActivityInput['action'],
    read: () => unknown,
    extra?: (input: Any) => string[],
  ) => ({
    before: () => read(),
    entry: (input: Any, _o: unknown, before: unknown): ActivityInput => {
      if (before === null || before === undefined) return { action, details: 'Prima configurazione' }
      const after = read()
      const keys = changedKeys(before ?? {}, after ?? {}).filter(
        (k) => !/^(has|verified|last|updated)/.test(k),
      )
      return { action, details: fields([...keys, ...(extra?.(input) ?? [])]) }
    },
  })

  return {
    'documents.issue': doc('document.issue'),
    'documents.correct': doc('document.correct', () => 'Stesso numero e data, nuovo invio allo SdI'),
    'documents.setExchangeRate': doc('document.exchange_rate', (i) =>
      i['manual'] ? `Cambio manuale ${String(i['manual'])}` : "Cambio della Banca d'Italia",
    ),
    'documents.setSelfInvoiceNeeded': doc('document.self_invoice_needed', (i) =>
      i['needed'] ? 'Autofattura necessaria' : 'Autofattura non necessaria',
    ),
    'documents.delete': {
      // Le bozze non hanno valore fiscale: si registrano solo acquisti e documenti importati.
      before: (input) => {
        const d = db
          .select({ status: documents.status })
          .from(documents)
          .where(eq(documents.id, input['id'] as number))
          .get()
        return d?.status === 'issued' ? subject(input['id'] as number) : null
      },
      entry: (_i, _o, before) => (before ? { action: 'document.delete', subject: before as string } : null),
    },
    'payments.add': doc('payment.add', (i) => {
      const data = i['data'] as { amount: string; date: string }
      return `${formatEuro(data.amount)} del ${italianDate(data.date)}`
    }),
    'documents.deleteBulk': {
      // Come per l'eliminazione singola, le bozze non si registrano.
      entry: (_i, o) => {
        const list = (o as { deleted: { subject: string; draft: boolean }[] }).deleted
          .filter((d) => !d.draft)
          .map((d) => d.subject)
        if (!list.length) return null
        return {
          action: 'document.delete',
          subject: list.length === 1 ? list[0]! : `${list.length} documenti`,
          details:
            list.length > 20
              ? `${list.slice(0, 20).join(', ')} e altri ${list.length - 20}`
              : list.join(', '),
        }
      },
    },
    'payments.addBulk': {
      entry: (_i, o) => {
        const r = o as { recorded: { displayNumber: string; amount: string; currency: string }[] }
        if (!r.recorded.length) return null
        const list = r.recorded.map((x) => `${x.displayNumber} (${formatEuro(x.amount, x.currency)})`)
        return {
          action: 'payment.add',
          subject:
            r.recorded.length === 1
              ? `Fattura ${r.recorded[0]!.displayNumber}`
              : `${r.recorded.length} fatture`,
          details:
            list.length > 20
              ? `${list.slice(0, 20).join(', ')} e altre ${list.length - 20}`
              : list.join(', '),
        }
      },
    },
    'payments.delete': {
      before: (input) =>
        db
          .select({
            documentId: documentPayments.documentId,
            amount: documentPayments.amount,
            date: documentPayments.date,
          })
          .from(documentPayments)
          .where(eq(documentPayments.id, input['paymentId'] as number))
          .get(),
      entry: (_i, _o, before) => {
        const p = before as { documentId: number; amount: number; date: string } | undefined
        if (!p) return null
        return {
          action: 'payment.delete',
          subject: subject(p.documentId),
          documentId: p.documentId,
          details: `${formatEuro((p.amount / 100).toFixed(2))} del ${italianDate(p.date)}`,
        }
      },
    },
    'sdi.transmit': doc('sdi.transmit', (_i, o) => lastSubmission(o)),
    'sdi.prepare': doc('sdi.prepare', (_i, o) => lastSubmission(o)),
    'sdi.cancel': bySubmission('sdi.cancel'),
    'sdi.recordOutcome': bySubmission('sdi.outcome', (i) => `Esito: ${String(i['status'])}`),
    'sdi.uploadReceipt': bySubmission('sdi.receipt', (i) => basename(String(i['path']))),
    'ts.send': doc('ts.send', (i) => TS_OPERATION_LABELS[i['operation'] as keyof typeof TS_OPERATION_LABELS]),
    'ts.updateData': doc('ts.update_data'),
    'email.send': doc(
      'email.send',
      (i) => `A ${String(i['recipient'])}${i['cc'] ? `, in copia ${String(i['cc'])}` : ''}`,
    ),
    'sequences.setNext': {
      entry: (i) => ({
        action: 'numbering.set',
        subject: `${KINDS[i['kind'] as keyof typeof KINDS].plural} ${String(i['year'])}`,
        details: `Prossimo numero: ${String(i['next'])}`,
      }),
    },
    'company.save': settings('settings.company', current.company),
    'company.setNumberFormat': {
      entry: (i) => ({
        action: 'settings.number_format',
        details: `Prossimi documenti numerati come ${i['format'] === 'year_number' ? '2026-001' : '1/2026'}`,
      }),
    },
    'company.setPdfCredit': {
      entry: (i) => ({
        action: 'settings.logo',
        details: i['enabled']
          ? 'Piè di pagina dei PDF: «Generato con Fatture in Casa»'
          : 'Piè di pagina dei PDF: senza firma dell’app',
      }),
    },
    'company.setLogo': {
      entry: (i) => ({ action: 'settings.logo', details: i['dataUrl'] ? 'Logo caricato' : 'Logo tolto' }),
    },
    'sdi.setChannel': {
      entry: (i) => ({
        action: 'settings.sdi_channel',
        details: i['channel'] === 'pec' ? "Dalla PEC dell'azienda" : 'A mano sul portale',
      }),
    },
    'sdi.savePec': settings('settings.pec', current.pec, (i) => (i['password'] ? ['password'] : [])),
    'sdi.verifyPec': { entry: () => ({ action: 'settings.pec_verify', details: 'Riuscita' }) },
    'ts.saveCredentials': settings('settings.ts_credentials', current.ts, (i) => [
      ...(i['password'] ? ['password'] : []),
      ...(i['pincode'] ? ['pincode'] : []),
    ]),
    'ts.saveConnection': settings('settings.ts_connection', current.ts),
    'ts.setCertificate': {
      entry: (i) => ({
        action: 'settings.ts_certificate',
        details: i['path'] ? 'Caricato un certificato sostitutivo' : "Ripristinato quello incluso nell'app",
      }),
    },
    'email.save': settings('settings.email', current.email, (i) => (i['password'] ? ['password'] : [])),
    'email.test': { entry: () => ({ action: 'settings.email_test', details: 'Riuscita' }) },
    'email.sample': { entry: () => ({ action: 'settings.email_sample', details: 'Inviata' }) },
    'pos.saveCredentials': settings('settings.pos', current.pos, (i) => [
      ...(i['apiKey'] ? ['apiKey'] : []),
      ...(i['affiliateKey'] ? ['affiliateKey'] : []),
    ]),
    'pos.saveTerminal': settings('settings.pos', current.pos),
    'pos.remove': { entry: () => ({ action: 'settings.pos', details: 'Collegamento tolto' }) },
    'pos.pair': { entry: () => ({ action: 'settings.pos_reader', details: 'Lettore abbinato' }) },
    'pos.unpair': { entry: () => ({ action: 'settings.pos_reader', details: 'Lettore scollegato' }) },
    // Gli incassi riusciti li registra il servizio, quando arriva l'esito.
    'pos.resolve': {
      entry: (_i, o) => {
        const a = o as {
          documentId: number
          status: string
          amount: string
          transactionCode: string | null
        }
        // Confermato come pagato: l'incasso lo ha già scritto il servizio.
        if (a.status !== 'resolved') return null
        return {
          action: 'payment.pos_resolve',
          subject: subject(a.documentId),
          documentId: a.documentId,
          details: `${formatEuro(a.amount)}${a.transactionCode ? ` · ${a.transactionCode}` : ''}`,
        }
      },
    },
    'legalStorage.set': {
      entry: (i) => ({
        action: 'settings.legal_storage',
        details:
          i['method'] === 'ade'
            ? "Aderito al servizio gratuito dell'Agenzia delle Entrate"
            : i['method'] === 'other'
              ? 'Usa un altro servizio di conservazione'
              : 'Conferma ritirata',
      }),
    },
    'backup.save': settings('settings.backup', current.backup),
    'backup.run': {
      entry: (_i, o) => ({
        action: 'backup.run',
        details: `Manuale: ${String((o as Any)['lastBackupFile'] ?? '')}`,
      }),
    },
    'backup.recoveryKey': { entry: () => ({ action: 'backup.recovery_key' }) },
    'backup.export': {
      entry: (_i, o) => ({ action: 'backup.export', details: basename(String((o as Any)['path'])) }),
    },
    'backup.restore': {
      entry: (i) => ({
        action: 'backup.restore',
        details: `Dal file ${basename(String(i['path']))}: si completa al riavvio`,
      }),
    },
    'accountant.start': {
      entry: (i) => ({
        action: 'accountant.export',
        details: `Dal ${italianDate(String(i['from']))} al ${italianDate(String(i['to']))}${i['includePdf'] ? ', con i PDF' : ''}`,
      }),
    },
    'imports.invoicesStart': {
      entry: (i) => ({
        action: 'imports.invoices',
        details: `${(i['paths'] as string[]).length} file scelti`,
      }),
    },
    'imports.contactsRun': {
      entry: (i, o) => {
        if (i['dryRun']) return null
        const s = (o as { summary: { new: number; update: number } }).summary
        return {
          action: 'imports.contacts',
          subject: basename(String(i['path'])),
          details: `${s.new} nuove, ${s.update} aggiornate`,
        }
      },
    },
    'lookups.update': {
      entry: (i) => ({
        action: 'lookups.update',
        details: i['name'] === 'istat' ? 'Comuni ISTAT' : 'IndicePA',
      }),
    },
  }
}

function lastSubmission(output: unknown): string {
  const subs = (output as { submissions?: { fileName: string }[] }).submissions ?? []
  return subs.at(-1)?.fileName ?? ''
}
