// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// Prova tecnica della Cloud API di SumUp, separata dall'app: abbinamento del lettore, pagamento, annullamento,
// lettore occupato e recupero dell'esito quando la risposta va persa. Nessuna dipendenza, nessun file scritto.
//
// Variabili d'ambiente (mai sulla riga di comando):
//   SUMUP_API_KEY, SUMUP_MERCHANT_CODE             dell'account sandbox
//   SUMUP_AFFILIATE_KEY, SUMUP_APP_ID              per i comandi di pagamento
// Uso: node scripts/sumup-spike.mjs <comando>
//   verifica                   controlla la chiave API e mostra il codice esercente a cui appartiene
//   abbina <codice>            abbina il lettore con il codice mostrato sullo schermo
//   lettori                    elenco dei lettori abbinati
//   stato <lettore>            stato del lettore
//   paga <lettore> [cent]      pagamento e attesa dell'esito (predefinito 1000; 4251 = fondi insufficienti)
//   esito <lettore> <checkout> rilegge l'esito di un pagamento già avviato
//   annulla <lettore>          avvia un pagamento e lo annulla dopo 5 secondi
//   occupato <lettore>         avvia due pagamenti di seguito: il secondo va rifiutato
//   recupera <lettore> [cent]  ignora la risposta e ritrova la transazione solo con il nostro identificativo
//   cerca <identificativo>     cerca una transazione con il nostro identificativo
//   scollega <lettore>         elimina l'abbinamento
// I pagamenti partono solo sui lettori virtuali; --lettore-reale li permette su un Solo vero (con un account non
// sandbox l'addebito è reale).
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

const BASE = process.env.SUMUP_API_BASE ?? 'https://api.sumup.com'
const POLL_MS = 2000
const WAIT_MS = 180_000

class ApiError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}: ${JSON.stringify(body)}`)
    this.status = status
  }
}

const log = (msg, data) =>
  console.log(
    `[${new Date().toISOString().slice(11, 23)}] ${msg}`,
    ...(data === undefined ? [] : [JSON.stringify(data, null, 2)]),
  )

function env(name) {
  const v = process.env[name]?.trim()
  if (!v) throw new Error(`Manca la variabile d'ambiente ${name}.`)
  return v
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${env('SUMUP_API_KEY')}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text.slice(0, 500)
  }
  if (!res.ok) throw new ApiError(res.status, data)
  return data
}

const merchant = (version) => `/${version}/merchants/${encodeURIComponent(env('SUMUP_MERCHANT_CODE'))}`
const readers = (id) => `${merchant('v0.1')}/readers${id ? `/${encodeURIComponent(id)}` : ''}`

/** Da chiamare prima di ogni pagamento: un lettore vero richiede il consenso esplicito. */
async function checkReader(id) {
  const reader = await api('GET', readers(id))
  const model = reader?.device?.model
  log(`Lettore ${id}: modello ${model}, ${reader?.status}`)
  if (model !== 'virtual-solo' && !process.argv.includes('--lettore-reale'))
    throw new Error('Non è un lettore virtuale: per procedere aggiungi --lettore-reale.')
}

/** Il riferimento nasce e si mostra prima della chiamata, come farà l'app salvando il tentativo. */
async function startCheckout(id, cents) {
  const reference = randomUUID()
  const affiliate = {
    app_id: env('SUMUP_APP_ID'),
    key: env('SUMUP_AFFILIATE_KEY'),
    foreign_transaction_id: reference,
  }
  log(`Pagamento di ${cents} centesimi, nostro identificativo ${reference}`)
  const res = await api('POST', `${readers(id)}/checkout`, {
    total_amount: { currency: 'EUR', minor_unit: 2, value: cents },
    description: 'Prova tecnica',
    affiliate,
  })
  return { reference, response: res?.data }
}

/** Durante l'attesa, ogni 10 secondi: cosa sta facendo il lettore. Un errore qui non interrompe l'attesa. */
async function heartbeat(id, start) {
  const seconds = Math.round((Date.now() - start) / 1000)
  try {
    const { data } = await api('GET', `${readers(id)}/status`)
    log(`In attesa da ${seconds} s: lettore ${data.status}, ${data.state}`)
  } catch (err) {
    log(`In attesa da ${seconds} s: stato del lettore non disponibile (${err.message})`)
  }
}

async function waitCheckout(id, checkoutId) {
  const start = Date.now()
  const end = start + WAIT_MS
  let nextBeat = start
  let last
  while (Date.now() < end) {
    try {
      const { data } = await api('GET', `${readers(id)}/checkout/${encodeURIComponent(checkoutId)}`)
      if (data.status !== last) log(`Esito: ${data.status}`, data)
      last = data.status
      if (last !== 'pending') return data
    } catch (err) {
      // Un errore di lettura non dice nulla sull'addebito: si continua a chiedere.
      log(`Lettura non riuscita, riprovo: ${err.message}`)
    }
    if (Date.now() >= nextBeat) {
      await heartbeat(id, start)
      nextBeat = Date.now() + 10_000
    }
    await sleep(POLL_MS)
  }
  throw new Error('Nessun esito entro 3 minuti: pagamento da verificare, non da ripetere.')
}

const findTransaction = (key, value) =>
  api('GET', `${merchant('v2.1')}/transactions?${new URLSearchParams({ [key]: value })}`)

const summary = (t) => ({
  id: t.id,
  transaction_code: t.transaction_code,
  client_transaction_id: t.client_transaction_id,
  foreign_transaction_id: t.foreign_transaction_id,
  status: t.status,
  simple_status: t.simple_status,
  amount: t.amount,
  currency: t.currency,
  timestamp: t.timestamp,
})

async function waitTransaction(reference) {
  const end = Date.now() + WAIT_MS
  let last
  while (Date.now() < end) {
    try {
      const t = await findTransaction('foreign_transaction_id', reference)
      if (t.status !== last) log('Transazione trovata', summary(t))
      last = t.status
      if (last !== 'PENDING') return t
    } catch (err) {
      if (err instanceof ApiError && err.status !== 404 && err.status < 500) throw err
      if (last !== 'assente') log(`Non ancora disponibile: ${err.message}`)
      last = 'assente'
    }
    await sleep(POLL_MS)
  }
  throw new Error("Transazione non trovata con il nostro identificativo: l'esito resta incerto.")
}

const commands = {
  async verifica() {
    // Della chiave si mostra solo il tipo, dell'account solo il codice esercente.
    const key = env('SUMUP_API_KEY')
    const type = /^sup_(sk|pk)_/.exec(key)?.[1]
    log(
      `Chiave API: ${key.length} caratteri, ${type === 'sk' ? 'segreta' : type === 'pk' ? 'PUBBLICA, serve quella segreta' : 'senza il prefisso sup_sk_ atteso'}`,
    )
    if (/[^\x21-\x7e]/.test(key)) throw new Error('La chiave contiene spazi o caratteri non validi.')
    const me = await api('GET', '/v0.1/me')
    const actual = me?.merchant_profile?.merchant_code
    const given = env('SUMUP_MERCHANT_CODE')
    log(`Chiave accettata. Codice esercente dell'account: ${actual ?? 'non indicato'}; impostato: ${given}`)
    log(actual === given ? 'RISULTATO: tutto corrisponde' : 'RISULTATO: i codici esercente non corrispondono')
  },
  async abbina(code) {
    const reader = await api('POST', readers(), { pairing_code: code, name: 'Fatture in Casa (prova)' })
    log('Lettore creato: conferma sullo schermo, poi controlla con "lettori"', reader)
  },
  async lettori() {
    log('Lettori', await api('GET', readers()))
  },
  async stato(id) {
    log('Stato', await api('GET', `${readers(id)}/status`))
  },
  async paga(id, cents) {
    await checkReader(id)
    const { reference, response } = await startCheckout(id, cents)
    log('Accettato', response)
    const result = await waitCheckout(id, response.checkout_id)
    for (const [key, value] of [
      ['client_transaction_id', response.client_transaction_id],
      ['foreign_transaction_id', reference],
    ])
      try {
        log(`Ricerca con ${key}: trovata`, summary(await findTransaction(key, value)))
      } catch (err) {
        log(`Ricerca con ${key}: ${err.message}`)
      }
    log(`RISULTATO: ${result.status}`)
  },
  async esito(id, _cents, checkoutId) {
    if (!checkoutId) throw new Error('Uso: sumup-spike.mjs esito <lettore> <checkout>')
    log('Pagamento', await api('GET', `${readers(id)}/checkout/${encodeURIComponent(checkoutId)}`))
  },
  async annulla(id) {
    await checkReader(id)
    const { response } = await startCheckout(id, 1000)
    await sleep(5000)
    try {
      await api('POST', `${readers(id)}/terminate`)
      log('Annullamento inviato: attendo comunque lo stato finale')
    } catch (err) {
      log(`Annullamento rifiutato, attendo lo stato finale: ${err.message}`)
    }
    const result = await waitCheckout(id, response.checkout_id)
    log(`RISULTATO: ${result.status}`)
  },
  async occupato(id) {
    await checkReader(id)
    const first = await startCheckout(id, 1000)
    try {
      const second = await startCheckout(id, 1000)
      log('RISULTATO: ATTENZIONE, anche il secondo pagamento è stato accettato', second)
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      log(`RISULTATO: secondo pagamento rifiutato (${err.message})`)
    }
    await waitCheckout(id, first.response.checkout_id)
  },
  async recupera(id, cents) {
    await checkReader(id)
    const { reference } = await startCheckout(id, cents)
    log('Risposta ignorata di proposito: completa il pagamento sul lettore')
    const t = await waitTransaction(reference)
    log(`RISULTATO: recuperata, ${t.status}`)
  },
  async cerca(reference) {
    log('Transazione', summary(await findTransaction('foreign_transaction_id', reference)))
  },
  async scollega(id) {
    await api('DELETE', readers(id))
    log('Abbinamento eliminato: scollega anche dal lettore')
  },
}

const [name, arg, amount] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
try {
  // La chiave API va solo a SumUp, o a un server finto su questo computer.
  if (BASE !== 'https://api.sumup.com' && !/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE))
    throw new Error('SUMUP_API_BASE può indicare solo http://127.0.0.1:<porta>.')
  if (!Object.hasOwn(commands, name ?? '') || (!['lettori', 'verifica'].includes(name) && !arg))
    throw new Error(`Uso: sumup-spike.mjs <${Object.keys(commands).join('|')}> <argomento>`)
  const cents = name === 'esito' ? 1000 : Number(amount ?? 1000)
  if (!Number.isSafeInteger(cents) || cents <= 0)
    throw new Error('Importo: centesimi interi, per esempio 1000.')
  await commands[name](arg, cents, amount)
} catch (err) {
  console.error(`Errore: ${err.message}${err.cause?.code ? ` (${err.cause.code})` : ''}`)
  process.exitCode = 1
}
