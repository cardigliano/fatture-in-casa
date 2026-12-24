// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { createHash } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { PosError, type PosCheckout, type PosDriver, type PosOutcome, type PosTerminal } from './provider'

/**
 * Protocollo 17 (ECR17): comanda un POS sulla rete locale, via TCP e in chiaro. Messaggi secondo la specifica
 * pubblica di Nexi (developer.nexigroup.com, "Traditional POS"); da collaudare su terminali veri.
 *
 * Il protocollo non ha un identificativo nostro e, caduta la connessione, sa ripetere solo l'ultimo esito. Perciò:
 * - prima di pagare si prende l'impronta dell'ultimo esito, per riconoscere poi se ce n'è uno nuovo;
 * - un esito riletto dopo una caduta non si registra da solo: lo conferma l'utente;
 * - una richiesta di pagamento senza conferma di ricezione non si ripete mai.
 */

const SOH = 0x01
const STX = 0x02
const ETX = 0x03
const EOT = 0x04
const ACK = 0x06
const NAK = 0x15

/** Valore iniziale del codice di controllo: la specifica non dice se conta STX ed ETX, e i terminali variano. */
const LRC_SEED = { std: 0x7f, stx: 0x7f ^ STX, etx: 0x7f ^ ETX, stx_etx: 0x7f ^ STX ^ ETX }
export type LrcMode = keyof typeof LRC_SEED
const LRC_MODES = Object.keys(LRC_SEED) as LrcMode[]

const lrc = (data: Buffer, mode: LrcMode) => data.reduce((x, b) => x ^ b, LRC_SEED[mode])

export interface Ecr17Timings {
  connectMs: number
  ackMs: number
  /** Risposta a stato e ultimo esito. */
  answerMs: number
  /** Esito di un pagamento, con il cliente davanti al POS. */
  resultMs: number
  /** Pausa fra due riletture dell'ultimo esito dopo una caduta: il POS potrebbe essere occupato. */
  recoverEveryMs: number
}
const TIMINGS: Ecr17Timings = {
  connectMs: 5000,
  ackMs: 3000,
  answerMs: 5000,
  resultMs: 5 * 60_000,
  recoverEveryMs: 15_000,
}

const CASH_REGISTER = '00000001'
const CLOCK_TOLERANCE_MS = 15 * 60_000

type Frame =
  | { type: 'ack' | 'nak' | 'progress' | 'timeout' | 'closed' }
  | { type: 'message'; text: string; body: Buffer; lrc: number }

/** Connessione con il POS: divide il flusso di byte in messaggi. */
class Line {
  private buffer = Buffer.alloc(0)
  private readonly frames: Frame[] = []
  private waiter: ((f: Frame) => void) | null = null
  private closed = false

  private constructor(private readonly socket: Socket) {
    socket.on('data', (d) => {
      this.buffer = Buffer.concat([this.buffer, d])
      for (let f = this.extract(); f; f = this.extract()) this.push(f)
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      this.closed = true
      this.waiter?.({ type: 'closed' })
    })
  }

  static open(host: string, port: number, timeoutMs: number): Promise<Line> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host, port })
      const fail = (err: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        socket.destroy()
        reject(err)
      }
      const timer = setTimeout(
        () => fail(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
        timeoutMs,
      )
      socket.once('error', fail)
      socket.once('connect', () => {
        clearTimeout(timer)
        socket.off('error', fail)
        socket.setNoDelay(true)
        socket.setKeepAlive(true, 10_000)
        resolve(new Line(socket))
      })
    })
  }

  private extract(): Frame | null {
    while (this.buffer.length) {
      const first = this.buffer[0]!
      const take = (n: number) => {
        const f = this.buffer.subarray(0, n)
        this.buffer = this.buffer.subarray(n)
        return f
      }
      if (first === ACK || first === NAK) {
        if (this.buffer.length < 3) return null
        take(3)
        return { type: first === ACK ? 'ack' : 'nak' }
      }
      if (first === SOH) {
        const end = this.buffer.indexOf(EOT)
        if (end < 0) return null
        take(end + 1)
        return { type: 'progress' }
      }
      if (first === STX) {
        const end = this.buffer.indexOf(ETX)
        if (end < 0 || end + 1 >= this.buffer.length) return null
        const f = take(end + 2)
        const body = f.subarray(1, end)
        return { type: 'message', text: body.toString('latin1'), body, lrc: f[end + 1]! }
      }
      // Byte estraneo: si scarta e si cerca il prossimo messaggio.
      take(1)
    }
    return null
  }

  push(f: Frame): void {
    if (this.waiter) this.waiter(f)
    else this.frames.push(f)
  }

  next(ms: number): Promise<Frame> {
    const ready = this.frames.shift()
    if (ready) return Promise.resolve(ready)
    if (this.closed) return Promise.resolve({ type: 'closed' })
    return new Promise((resolve) => {
      const done = (f: Frame) => {
        clearTimeout(timer)
        this.waiter = null
        resolve(f)
      }
      const timer = setTimeout(() => done({ type: 'timeout' }), Math.max(0, ms))
      this.waiter = done
    })
  }

  message(text: string, mode: LrcMode): void {
    const body = Buffer.from(text, 'latin1')
    this.write(Buffer.concat([Buffer.from([STX]), body, Buffer.from([ETX, lrc(body, mode)])]))
  }

  control(code: typeof ACK | typeof NAK, mode: LrcMode): void {
    this.write(Buffer.from([code, ETX, lrc(Buffer.from([code]), mode)]))
  }

  private write(data: Buffer): void {
    if (!this.closed) this.socket.write(data)
  }

  /** Chiude dopo aver consegnato quanto scritto (la conferma dell'esito). */
  end(): void {
    this.socket.end()
    setTimeout(() => this.socket.destroy(), 1000).unref()
  }

  destroy(): void {
    this.socket.destroy()
  }
}

type Result =
  | { paid: false; reason: string }
  | {
      paid: true
      /** Giorno dell'anno e ora locale, dal gestore del POS: l'anno non c'è. */
      dayOfYear: number
      hour: number
      minute: number
      code: string
      id: string
      /** Centesimi; null: il POS non lo ripete. */
      amount: number | null
    }

/** Legge un esito ("E", o "V" con cambio valuta). null: non si capisce, quindi non dice nulla sul pagamento. */
export function parseResult(text: string): Result | null {
  const at = (pos: number, length: number) => text.slice(pos - 1, pos - 1 + length)
  const outcome = at(11, 2)
  if (outcome === '01') return { paid: false, reason: at(13, 24).trim() || 'Pagamento rifiutato dal POS.' }
  if (outcome === '05') return { paid: false, reason: 'Carta non presente.' }
  if (outcome === '09') return { paid: false, reason: 'Richiesta non riconosciuta dal POS.' }
  const when = /^(\d{3})(\d{2})(\d{2})$/.exec(at(41, 7))
  if (outcome !== '00' || !when) return null
  const auth = at(35, 6).trim()
  const stan = at(60, 6).trim()
  const amount = /^\d{8}$/.test(at(75, 8)) ? Number(at(75, 8)) : 0
  return {
    paid: true,
    dayOfYear: Number(when[1]),
    hour: Number(when[2]),
    minute: Number(when[3]),
    code: [auth && `aut. ${auth}`, stan && `STAN ${stan}`].filter(Boolean).join(', '),
    id: ['ecr17', at(1, 8), when[0], stan, auth].join(':'),
    amount: amount || null,
  }
}

const dayOfYear = (d: Date) =>
  Math.round(
    (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / 86_400_000,
  ) + 1

/** Momento del pagamento, se è compatibile con un tentativo avviato a startedAt; altrimenti null. */
function momentAfter(r: Extract<Result, { paid: true }>, startedAt: Date, now: Date): Date | null {
  const t = new Date(startedAt)
  t.setHours(r.hour, r.minute, 0, 0)
  if (t.getTime() < startedAt.getTime() - CLOCK_TOLERANCE_MS) t.setDate(t.getDate() + 1)
  if (t.getTime() > now.getTime() + CLOCK_TOLERANCE_MS) return null
  // Un giorno di margine: non tutti contano allo stesso modo il primo dell'anno.
  const days = Math.abs(dayOfYear(t) - r.dayOfYear)
  return days <= 1 || days >= 364 ? t : null
}

/** Il messaggio contiene il numero della carta: se ne conserva solo l'impronta. */
const fingerprint = (text: string) => createHash('sha256').update(text, 'latin1').digest('hex')

const LOST = "Il collegamento con il POS si è interrotto prima dell'esito."

interface Live {
  line: Line
  /** null: ancora in corso; 'lost': connessione caduta, si rilegge l'ultimo esito. */
  outcome: PosOutcome | 'lost' | null
}

export class Ecr17Driver implements PosDriver<PosTerminal> {
  private readonly live = new Map<string, Live>()
  private recovery: { reference: string; at: number; answer: PosOutcome | PosError } | null = null
  private readonly timings: Ecr17Timings

  constructor(timings: Partial<Ecr17Timings> = {}) {
    this.timings = { ...TIMINGS, ...timings }
  }

  private async open(t: { host: string; port: number }): Promise<Line> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await Line.open(t.host, t.port, this.timings.connectMs)
      } catch (err) {
        const refused = (err as NodeJS.ErrnoException).code === 'ECONNREFUSED'
        // Appena chiusa una connessione alcuni terminali impiegano un attimo ad accettarne un'altra.
        if (refused && attempt < 3) {
          await new Promise((ok) => setTimeout(ok, 300))
          continue
        }
        throw new PosError(
          refused
            ? 'Il POS non accetta il collegamento: controlla la porta e che il Protocollo 17 sia attivo.'
            : "Il POS non è raggiungibile: controlla che sia acceso, l'indirizzo IP e che sia sulla stessa rete del computer.",
          'rejected',
        )
      }
    }
  }

  /** Invia una richiesta e aspetta la conferma di ricezione (non è l'esito). */
  private async send(line: Line, text: string, mode: LrcMode, repeatOnSilence: boolean): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      line.message(text, mode)
      let f: Frame
      do f = await line.next(this.timings.ackMs)
      while (f.type === 'progress')
      if (f.type === 'ack') return
      if (f.type === 'message') {
        // Risposta senza conferma: la richiesta è arrivata.
        line.push(f)
        return
      }
      if (f.type === 'nak') {
        if (attempt >= 3) throw new PosError('Il POS ha rifiutato la richiesta.', 'rejected')
      } else if (f.type === 'closed' || !repeatOnSilence || attempt >= 3)
        throw new PosError('Il POS non ha confermato la richiesta.', 'unknown')
    }
  }

  /** Aspetta un messaggio con uno dei codici indicati e lo conferma. null: non è arrivato. */
  private async receive(line: Line, codes: string, mode: LrcMode, ms: number): Promise<string | null> {
    const deadline = Date.now() + ms
    for (;;) {
      const f = await line.next(deadline - Date.now())
      if (f.type === 'timeout' || f.type === 'closed') return null
      if (f.type !== 'message') continue
      if (f.lrc !== lrc(f.body, mode)) {
        line.control(NAK, mode)
        continue
      }
      line.control(ACK, mode)
      if (codes.includes(f.text[9] ?? ' ')) return f.text
    }
  }

  /** Prova il collegamento con la richiesta di stato, che non muove denaro, e riconosce il codice di controllo. */
  async verify(t: { host: string; port: number; terminalId: string }): Promise<LrcMode> {
    for (const mode of LRC_MODES) {
      const line = await this.open(t)
      try {
        line.message(`${t.terminalId}0s`, mode)
        const f = await line.next(this.timings.ackMs)
        if (f.type !== 'ack' && f.type !== 'message') continue
        if (f.type === 'message') line.push(f)
        // Un terminale che non controlla il codice accetta tutto: fa fede quello delle sue risposte.
        const answer = await line.next(this.timings.answerMs)
        if (answer.type !== 'message') return mode
        const own = LRC_MODES.find((m) => lrc(answer.body, m) === answer.lrc) ?? mode
        line.control(ACK, own)
        return own
      } finally {
        line.end()
      }
    }
    throw new PosError(
      'A questo indirizzo qualcosa risponde, ma non con il Protocollo 17: controlla la configurazione ECR del POS e il codice terminale.',
      'rejected',
    )
  }

  private async lastResult(t: PosTerminal): Promise<string | null> {
    const line = await this.open(t)
    try {
      await this.send(line, `${t.terminalId}0G${CASH_REGISTER}0000`, t.lrc, true)
      return await this.receive(line, 'EV', t.lrc, this.timings.answerMs)
    } catch (err) {
      if (err instanceof PosError) return null
      throw err
    } finally {
      line.end()
    }
  }

  async prepare(t: PosTerminal): Promise<string | null> {
    const last = await this.lastResult(t)
    return last === null ? null : fingerprint(last)
  }

  async start(
    t: PosTerminal,
    p: { reference: string; amount: number; baseline: string | null },
  ): Promise<{ checkoutId: string }> {
    if (p.amount > 99_999_999)
      throw new PosError("L'importo supera il massimo accettato dal POS.", 'rejected')
    if ([...this.live.values()].some((l) => l.outcome === null))
      throw new PosError('Il POS ha già un pagamento in corso.', 'rejected')
    this.live.clear()
    const line = await this.open(t)
    try {
      const request = [
        t.terminalId,
        '0P',
        CASH_REGISTER,
        '0', // nessun dato aggiuntivo
        '00',
        '0', // carta non ancora inserita
        '0', // tipo di carta scelto dal POS
        String(p.amount).padStart(8, '0'),
        ' '.repeat(128), // nessun testo sullo scontrino
        '00000000',
      ].join('')
      await this.send(line, request, t.lrc, false)
    } catch (err) {
      line.end()
      throw err
    }
    const live: Live = { line, outcome: null }
    this.live.set(p.reference, live)
    void this.receive(line, 'EV', t.lrc, this.timings.resultMs)
      .then((text) => {
        live.outcome = text === null ? 'lost' : this.liveOutcome(text, p.baseline)
      })
      .catch(() => {
        live.outcome = 'lost'
      })
      .finally(() => line.end())
    return { checkoutId: p.reference }
  }

  /** Esito arrivato sulla connessione del pagamento: è il nostro, salvo che sia una ripetizione del precedente. */
  private liveOutcome(text: string, baseline: string | null): PosOutcome | 'lost' {
    const r = parseResult(text)
    if (!r) return 'lost'
    if (!r.paid) return { status: 'failed', reason: r.reason }
    if (fingerprint(text) === baseline) return 'lost'
    const now = new Date()
    if (baseline === null && !momentAfter(r, now, now)) return 'lost'
    return {
      status: 'successful',
      transactionId: `${r.id}:${now.getFullYear()}`,
      transactionCode: r.code || null,
      amount: r.amount,
      currency: 'EUR',
      paidAt: now.toISOString(),
    }
  }

  async outcome(t: PosTerminal, p: PosCheckout): Promise<PosOutcome> {
    const live = this.live.get(p.reference)
    if (live && live.outcome !== 'lost') return live.outcome ?? { status: 'pending' }
    const last = this.recovery
    if (last?.reference !== p.reference || Date.now() - last.at >= this.timings.recoverEveryMs) {
      let answer: PosOutcome | PosError
      try {
        answer = await this.recover(t, p)
      } catch (err) {
        if (!(err instanceof PosError)) throw err
        answer = err
      }
      this.recovery = { reference: p.reference, at: Date.now(), answer }
    }
    const { answer } = this.recovery!
    if (answer instanceof PosError) throw answer
    return answer
  }

  private async recover(t: PosTerminal, p: PosCheckout): Promise<PosOutcome> {
    const text = await this.lastResult(t)
    // Nessuna risposta, o ancora l'esito di prima: il pagamento può essere in corso o non essere mai partito.
    if (text === null || fingerprint(text) === p.baseline) throw new PosError(LOST, 'unknown')
    const r = parseResult(text)
    if (!r) throw new PosError(LOST, 'unknown')
    if (!r.paid)
      return {
        status: 'found',
        paid: false,
        reason: r.reason,
        transactionId: null,
        transactionCode: null,
        amount: null,
        paidAt: null,
      }
    const paidAt = momentAfter(r, new Date(p.createdAt), new Date())
    if (!paidAt) throw new PosError(LOST, 'unknown')
    return {
      status: 'found',
      paid: true,
      reason: null,
      transactionId: `${r.id}:${paidAt.getFullYear()}`,
      transactionCode: r.code || null,
      amount: r.amount,
      paidAt: paidAt.toISOString(),
    }
  }

  close(): void {
    for (const l of this.live.values()) l.line.destroy()
  }
}
