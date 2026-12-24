// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// POS finto che parla il Protocollo 17 (ECR17) via TCP, per provare l'app senza terminale. Scritto a parte dal
// client dell'app, seguendo la specifica pubblica di Nexi: un terminale vero può comportarsi diversamente.
//
// Uso: node scripts/ecr17-simulator.mjs [porta] [std|stx|etx|stx_etx]      (predefiniti: 8000 std)
// Ascolta solo su questo computer: nell'app indirizzo 127.0.0.1. Esito in base all'importo, dopo 3 secondi:
//   42,51             rifiutato
//   finisce in ,97    pagato, ma il collegamento cade prima dell'esito
//   finisce in ,98    il collegamento cade e il cliente non paga
//   finisce in ,99    annullato sul POS dopo 15 secondi
//   altri             pagato
import { createServer } from 'node:net'
import { pathToFileURL } from 'node:url'

const [SOH, STX, ETX, EOT, ACK, NAK] = [0x01, 0x02, 0x03, 0x04, 0x06, 0x15]
const FOLDED = { std: [], stx: [STX], etx: [ETX], stx_etx: [STX, ETX] }

const dayOfYear = (d) =>
  Math.round(
    (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / 864e5,
  ) + 1

export class Ecr17Simulator {
  /** Messaggi ricevuti. */
  received = []
  /** Pagamenti andati a buon fine, in centesimi. */
  paid = []
  /** Ultimo esito salvato: lo ripete il comando "G". */
  last = null
  stan = 0
  payAfterMs = 3000
  cancelAfterMs = 15_000
  /** null: decide l'importo. Altrimenti 'paid', 'refused', 'cut-paid', 'cut-unpaid', 'cancelled', 'hold'. */
  behaviour = null
  /** Guasti: conferma mai inviata, richieste rifiutate, primo esito con il codice di controllo errato. */
  silent = false
  refuseRequests = false
  corruptFirstResult = false
  /** Ripete l'esito precedente invece di quello nuovo. */
  replayLast = false
  sockets = new Set()

  constructor({ lrc = 'std', terminalId = '12345678', log = () => {} } = {}) {
    Object.assign(this, { mode: lrc, terminalId, log })
    this.server = createServer((s) => this.serve(s))
  }

  listen(port = 0) {
    return new Promise((ok, ko) => {
      this.server.once('error', ko)
      this.server.listen(port, '127.0.0.1', () => ok(this.server.address().port))
    })
  }

  close() {
    for (const s of this.sockets) s.destroy()
    return new Promise((ok) => this.server.close(() => ok()))
  }

  check(bytes) {
    return [...FOLDED[this.mode], ...bytes].reduce((a, b) => a ^ b, 0x7f)
  }

  serve(socket) {
    this.sockets.add(socket)
    socket.on('close', () => this.sockets.delete(socket))
    socket.on('error', () => {})
    let pending = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      while (pending.length) {
        if (pending[0] === ACK || pending[0] === NAK) {
          if (pending.length < 3) return
          if (pending[0] === NAK && socket.lastFrame) socket.write(socket.lastFrame)
          pending = pending.subarray(3)
          continue
        }
        const end = pending.indexOf(ETX)
        if (end < 0 || pending.length < end + 2) return
        const body = pending.subarray(1, end)
        const good = pending[0] === STX && pending[end + 1] === this.check(body)
        pending = pending.subarray(end + 2)
        this.request(socket, body.toString('latin1'), good)
      }
    })
  }

  control(socket, code) {
    socket.write(Buffer.from([code, ETX, this.check([code])]))
  }

  answer(socket, text, corrupt = false) {
    const body = Buffer.from(text, 'latin1')
    const frame = Buffer.from([STX, ...body, ETX, this.check(body)])
    socket.lastFrame = frame
    if (corrupt) socket.write(Buffer.from([...frame.subarray(0, -1), frame.at(-1) ^ 0x40]))
    else socket.write(frame)
  }

  request(socket, text, good) {
    const id = text.slice(0, 8)
    if (!good || this.refuseRequests || (id !== '00000000' && id !== this.terminalId))
      return this.control(socket, NAK)
    this.received.push(text)
    if (this.silent) return
    this.control(socket, ACK)
    const code = text[9]
    this.log(`richiesta ${code}`)
    if (code === 's') this.answer(socket, `${this.terminalId}0s0${'0'.repeat(20)}`)
    else if (code === 'G') this.answer(socket, this.last ?? this.refused('NESSUNA OPERAZIONE'))
    else if (code === 'P') this.pay(socket, Number(text.slice(23, 31)))
  }

  approved() {
    const d = new Date()
    const when = [dayOfYear(d), d.getHours(), d.getMinutes()].map((n, i) =>
      String(n).padStart(i ? 2 : 3, '0'),
    )
    const stan = String(++this.stan).padStart(6, '0')
    return `${this.terminalId}0E00${'541333******0011'.padStart(19, '0')}CLIA${String(10000 + this.stan)}${when.join('')}2${'88105000001'}${stan}${stan}`
  }

  refused(reason) {
    return `${this.terminalId}0E01${reason.padEnd(24)}${'0'.repeat(11)}0${' '.repeat(11)}${'0'.repeat(12)}`
  }

  pay(socket, cents) {
    const byAmount = { 97: 'cut-paid', 98: 'cut-unpaid', 99: 'cancelled' }
    const how = this.behaviour ?? (cents === 4251 ? 'refused' : (byAmount[cents % 100] ?? 'paid'))
    this.log(`pagamento di ${(cents / 100).toFixed(2)} euro: ${how}`)
    socket.write(Buffer.from([SOH, ...Buffer.from('ATTESA CARTA'.padEnd(20)), EOT]))
    if (how === 'hold') return
    setTimeout(
      () => {
        if (how === 'cut-unpaid') return socket.destroy()
        const previous = this.last
        if (how === 'refused') this.last = this.refused('FONDI INSUFFICIENTI')
        else if (how === 'cancelled') this.last = this.refused('OPERAZIONE ANNULLATA')
        else {
          this.last = this.approved()
          this.paid.push(cents)
        }
        if (how === 'cut-paid') return socket.destroy()
        this.answer(socket, this.replayLast && previous ? previous : this.last, this.corruptFirstResult)
      },
      how === 'cancelled' ? this.cancelAfterMs : this.payAfterMs,
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? 8000)
  const lrc = process.argv[3] ?? 'std'
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !FOLDED[lrc]) {
    console.error('Uso: node scripts/ecr17-simulator.mjs [porta] [std|stx|etx|stx_etx]')
    process.exit(1)
  }
  const log = (m) => console.log(`${new Date().toLocaleTimeString('it-IT')}  ${m}`)
  const simulator = new Ecr17Simulator({ lrc, log })
  try {
    await simulator.listen(port)
    log(`POS finto in ascolto su 127.0.0.1, porta ${port}. Ctrl+C per fermarlo.`)
  } catch (err) {
    console.error(`Porta ${port} non disponibile (${err.code}): indicane un'altra.`)
    process.exit(1)
  }
}
