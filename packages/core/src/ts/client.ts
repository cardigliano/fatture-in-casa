// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import https from 'node:https'
import { rootCertificates } from 'node:tls'
import { XMLParser } from 'fast-xml-parser'
import type { TsEnvironment, TsOperation, TsStatus } from '@fic/shared'
import { SOGEI_TEST_CA_PEM } from './certificates-data'
import { SOAP_ACTIONS, soapEnvelope, type TsRequest } from './request'

export interface TsMessage {
  code: string
  description: string
  /** E: errore che scarta, W: segnalazione, S: statistica. */
  type: string
}

/** Esito di una chiamata. "failed" si può ritentare (rete, servizio non disponibile); gli altri sono definitivi. */
export interface TsOutcome {
  status: Exclude<TsStatus, 'queued'>
  protocol: string | null
  messages: TsMessage[]
  error: string | null
}

export interface TsConnection {
  endpoint: string
  environment: TsEnvironment
  username: string
  password: string
}

export interface TsClient {
  /** Non lancia mai eccezioni: restituisce sempre un esito da registrare (SPECS §18). */
  send(connection: TsConnection, request: TsRequest): Promise<TsOutcome>
}

const parser = new XMLParser({
  removeNSPrefix: true,
  parseTagValue: false,
  isArray: (name) => name === 'messaggio',
})

/** WS99 "operazione non completata": errore momentaneo del servizio, la stessa richiesta poco dopo passa. */
const TRANSIENT_CODES = new Set(['WS99'])

const failed = (error: string): TsOutcome => ({ status: 'failed', protocol: null, messages: [], error })

/** Interpreta la risposta SOAP: esitoChiamata 0 accolto, 2 accolto con segnalazioni, 1 errore bloccante. */
export function parseResponse(operation: TsOperation, httpStatus: number, body: string): TsOutcome {
  if (httpStatus === 401 || httpStatus === 403)
    return {
      status: 'rejected',
      protocol: null,
      messages: [],
      error: 'Credenziali del Sistema TS non accettate: controlla nome utente e password.',
    }
  let doc: Record<string, unknown>
  try {
    doc = parser.parse(body) as Record<string, unknown>
  } catch {
    return failed(`Risposta non leggibile dal Sistema TS (HTTP ${httpStatus}).`)
  }
  const soapBody = (doc['Envelope'] as Record<string, unknown> | undefined)?.['Body'] as
    Record<string, unknown> | undefined
  const fault = soapBody?.['Fault'] as { faultstring?: string } | undefined
  if (fault) return failed(`Errore del Sistema TS: ${String(fault.faultstring ?? 'SOAP Fault')}.`)
  const root = {
    insert: 'inserimentoDocumentoSpesaResponse',
    update: 'variazioneDocumentoSpesaResponse',
    refund: 'rimborsoDocumentoSpesaResponse',
    cancel: 'cancellazioneDocumentoSpesaResponse',
  }[operation]
  const res = soapBody?.[root] as
    | {
        esitoChiamata?: string
        protocollo?: string
        listaMessaggi?: { messaggio?: Record<string, string>[] }
      }
    | undefined
  if (!res || res.esitoChiamata === undefined)
    return failed(
      httpStatus >= 500 || httpStatus === 0
        ? `Il Sistema TS non risponde (HTTP ${httpStatus}).`
        : `Risposta inattesa dal Sistema TS (HTTP ${httpStatus}).`,
    )
  const messages: TsMessage[] = (res.listaMessaggi?.messaggio ?? [])
    .map((m) => ({
      code: String(m['codice'] ?? ''),
      description: String(m['descrizione'] ?? ''),
      type: String(m['tipo'] ?? ''),
    }))
    // "0 – Operazione eseguita correttamente" non è una segnalazione.
    .filter((m) => !(m.code === '0' && !m.type))
  const protocol = res.protocollo ? String(res.protocollo) : null
  switch (String(res.esitoChiamata)) {
    case '0':
      return { status: 'accepted', protocol, messages, error: null }
    case '2':
      return { status: 'accepted_with_warnings', protocol, messages, error: null }
    default: {
      const errors = messages.filter((m) => m.type === 'E')
      if (errors.length && errors.every((m) => TRANSIENT_CODES.has(m.code)))
        return {
          status: 'failed',
          protocol: null,
          messages,
          error: 'Il Sistema TS non ha completato l’operazione.',
        }
      return { status: 'rejected', protocol, messages, error: null }
    }
  }
}

/** Client HTTPS con autenticazione Basic (credenziali Sistema TS). */
export class HttpTsClient implements TsClient {
  constructor(private readonly timeoutMs = 30_000) {}

  send(connection: TsConnection, request: TsRequest): Promise<TsOutcome> {
    let body: string
    try {
      body = soapEnvelope(request)
    } catch (err) {
      return Promise.resolve(failed(err instanceof Error ? err.message : String(err)))
    }
    return new Promise<TsOutcome>((resolve) => {
      let url: URL
      try {
        url = new URL(connection.endpoint)
        if (url.protocol !== 'https:') throw new Error()
      } catch {
        resolve({
          status: 'rejected',
          protocol: null,
          messages: [],
          error: 'Indirizzo del servizio non valido (serve https).',
        })
        return
      }
      const req = https.request(
        url,
        {
          method: 'POST',
          timeout: this.timeoutMs,
          // L'ambiente di test ha un certificato della CA di test di Sogei: la si aggiunge solo lì.
          ...(connection.environment === 'test' ? { ca: [...rootCertificates, SOGEI_TEST_CA_PEM] } : {}),
          headers: {
            'Content-Type': 'text/xml; charset=utf-8',
            SOAPAction: `"${SOAP_ACTIONS[request.operation]}"`,
            Authorization: `Basic ${Buffer.from(`${connection.username}:${connection.password}`).toString('base64')}`,
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () =>
            resolve(
              parseResponse(request.operation, res.statusCode ?? 0, Buffer.concat(chunks).toString('utf8')),
            ),
          )
          res.on('error', (err) => resolve(failed(`Connessione interrotta: ${err.message}`)))
        },
      )
      req.on('timeout', () => req.destroy(new Error('il Sistema TS non ha risposto in tempo')))
      req.on('error', (err: NodeJS.ErrnoException) =>
        resolve(
          failed(
            err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN'
              ? 'Sistema TS non raggiungibile: controlla la connessione a Internet.'
              : `Collegamento al Sistema TS non riuscito: ${err.message}.`,
          ),
        ),
      )
      req.end(body)
    })
  }
}
