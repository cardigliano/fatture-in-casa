// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { LookupStatus, MunicipalityHit, PaOfficeHit, ViesLookup } from '@fic/shared'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCore, type Core } from '../src/core'
import { openDatabase, type AppDatabase } from '../src/db/connection'
import {
  DatasetError,
  municipalityPostalCodes,
  normalizeSearch,
  parseMunicipalities,
  parsePaEntities,
  parsePaOffices,
} from '../src/lookups/parse'
import { datasetRows, searchMunicipalities } from '../src/lookups/store'
import { lastScheduled, LookupService, type LookupSources, type SourceFile } from '../src/lookups/updater'
import { CachedVies, splitViesAddress, type ViesClient } from '../src/lookups/vies'

const SEED = join(import.meta.dirname, '../resources/lookups')
const enc = (s: string) => new TextEncoder().encode(s)

const ISTAT_CSV = [
  'Codice Comune formato alfanumerico;Denominazione in italiano;Denominazione Regione;Sigla automobilistica;Codice Catastale del comune',
  '040012;Forlì;Emilia-Romagna;FC;D704',
  '058091;Roma;Lazio;RM;H501',
].join('\n')
const ENTI_CSV = [
  'Codice_IPA,Denominazione_ente,Codice_fiscale_ente,Codice_Categoria,Codice_catastale_comune,CAP,Indirizzo,Mail1,Tipo_Mail1,Mail2,Tipo_Mail2',
  "c_d704,Comune di Forli',00606620409,L6,D704,47121,Piazza Saffi 8,info@comune.forli.fc.it,Altro,comune.forli@pec.it,Pec",
  'c_h501,Roma Capitale,02438750586,L6,H501,00186,Piazza del Campidoglio 1,protocollo@pec.comune.roma.it,Pec,,',
].join('\r\n')
const UO_CSV = [
  'Codice_IPA,Denominazione_ente,Codice_fiscale_ente,Codice_uni_uo,Descrizione_uo,Codice_catastale_comune,Indirizzo,CAP,Mail1,Tipo_Mail1,Codice_fiscale_sfe,Data_avvio_sfe',
  "c_d704,Comune di Forli',00606620409,ABC123,Servizi finanziari,D704,Piazza Saffi 8,47121,ragioneria@pec.comune.forli.fc.it,Pec,00606620409,2015-03-31",
  'c_h501,Roma Capitale,02438750586,ROMA01,Ragioneria generale,H501,Via Ostiense 131,00154,,,,2015-03-31',
  'c_h501,Roma Capitale,02438750586,ROMA02,Municipio I,H501,Via Petroselli 50,00186,,,,2015-03-31',
  'c_h501,Roma Capitale,02438750586,ROMA03,Municipio VIII,H501,Via Benedetto Croce 50,00154,,,,2015-03-31',
].join('\n')

describe('lettura delle fonti', () => {
  it('normalizza per cercare senza accenti né apostrofi', () => {
    expect(normalizeSearch('  Forlì-Cesena  ')).toBe('forli cesena')
    expect(normalizeSearch("Sant'Angelo Lodigiano")).toBe('sant angelo lodigiano')
    expect(normalizeSearch('Bolzano/Bozen')).toBe('bolzano bozen')
  })

  it('legge ISTAT in Windows-1252, enti e uffici con a capo misti', () => {
    const latin1 = Uint8Array.from([...ISTAT_CSV].map((c) => c.charCodeAt(0)))
    const towns = parseMunicipalities(latin1)
    expect(towns[0]).toEqual({
      cadastralCode: 'D704',
      istatCode: '040012',
      name: 'Forlì',
      province: 'FC',
      region: 'Emilia-Romagna',
    })
    const entities = parsePaEntities(enc(ENTI_CSV))
    expect(entities).toHaveLength(2)
    // La PEC è il primo indirizzo di tipo PEC, anche se non è il primo indirizzo.
    expect(entities[0]?.pec).toBe('comune.forli@pec.it')
    const offices = parsePaOffices(enc(UO_CSV))
    expect(offices.map((o) => o.officeCode)).toEqual(['ABC123', 'ROMA01', 'ROMA02', 'ROMA03'])
    expect(offices[1]?.taxCode).toBe('02438750586')
  })

  it('rifiuta file senza le colonne attese o con righe tronche', () => {
    expect(() => parseMunicipalities(enc('a;b\n1;2'))).toThrow(DatasetError)
    expect(() => parsePaOffices(enc(`${UO_CSV}\nc_x,Ente`))).toThrow(/incompleta/)
  })

  it('CAP del municipio e comuni con più CAP', () => {
    const caps = municipalityPostalCodes(parsePaEntities(enc(ENTI_CSV)), parsePaOffices(enc(UO_CSV)))
    expect(caps.get('D704')).toEqual({ postalCode: '47121', multiple: false })
    // Roma: municipio 00186; 00186 e 00154 compaiono due volte ciascuno → più CAP.
    expect(caps.get('H501')).toEqual({ postalCode: '00186', multiple: true })
  })
})

describe('copia iniziale inclusa nell’app', () => {
  let dir: string
  let database: AppDatabase

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fic-lookups-'))
    database = openDatabase({ path: join(dir, 'd.db') })
    const t = Date.now()
    new LookupService(database, { seedDir: SEED, sources: null }).loadSeed()
    // Il primo avvio non deve bloccare il core a lungo.
    expect(Date.now() - t).toBeLessThan(15_000)
  }, 30_000)
  afterAll(() => {
    database.sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('carica comuni ed enti con le quantità attese', () => {
    expect(datasetRows(database, 'istat')?.rows).toBeGreaterThan(7800)
    expect(datasetRows(database, 'indicepa')?.rows).toBeGreaterThan(70_000)
    expect(datasetRows(database, 'istat')?.origin).toBe('bundled')
  })

  it('trova i comuni senza accenti, prima quelli che cominciano con il testo', () => {
    const forli = searchMunicipalities(database, 'forli')
    // Forlì ha due CAP (47121, 47122): si propone quello del municipio e si chiede di controllarlo.
    expect(forli[0]).toMatchObject({
      name: 'Forlì',
      province: 'FC',
      postalCode: '47121',
      multiplePostalCodes: true,
    })
    expect(searchMunicipalities(database, 'bagnacavallo')[0]).toMatchObject({
      name: 'Bagnacavallo',
      province: 'RA',
      postalCode: '48012',
      multiplePostalCodes: false,
    })
    const roma = searchMunicipalities(database, 'roma')
    expect(roma[0]).toMatchObject({ name: 'Roma', province: 'RM', multiplePostalCodes: true })
    expect(roma[0]?.postalCode).toMatch(/^00\d{3}$/)
    expect(searchMunicipalities(database, 'xyzxyz')).toEqual([])
  })

  it('caricare di nuovo la stessa copia non rifà nulla', () => {
    const before = datasetRows(database, 'indicepa')?.updatedAt
    new LookupService(database, { seedDir: SEED, sources: null }).loadSeed()
    expect(datasetRows(database, 'indicepa')?.updatedAt).toBe(before)
  })
})

describe('aggiornamenti', () => {
  const fakeSources = (files: Partial<Record<SourceFile, string>>): LookupSources => ({
    fetch: async (f) => {
      const v = files[f]
      if (v === undefined) throw new Error('rete assente')
      return enc(v)
    },
  })
  const small = { istat: 1, entities: 1, offices: 1 }

  it('pianificazione: IndicePA ogni giorno alle 05:30, ISTAT il 2 del mese alle 05:00', () => {
    expect(lastScheduled('indicepa', new Date(2026, 11, 18, 5, 0))).toEqual(new Date(2026, 11, 17, 5, 30))
    expect(lastScheduled('indicepa', new Date(2026, 11, 18, 6, 0))).toEqual(new Date(2026, 11, 18, 5, 30))
    expect(lastScheduled('istat', new Date(2026, 11, 1, 12))).toEqual(new Date(2026, 10, 2, 5, 0))
    expect(lastScheduled('istat', new Date(2026, 11, 18))).toEqual(new Date(2026, 11, 2, 5, 0))
    expect(lastScheduled('istat', new Date(2027, 0, 1))).toEqual(new Date(2026, 11, 2, 5, 0))
  })

  it('scarica, sostituisce e non riprova prima di un’ora dopo un errore', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fic-upd-'))
    const database = openDatabase({ path: join(dir, 'd.db') })
    let now = new Date(2026, 11, 18, 9, 0)
    const files: Partial<Record<SourceFile, string>> = {
      istat: ISTAT_CSV,
      'pa-entities': ENTI_CSV,
      'pa-offices': UO_CSV,
    }
    const service = new LookupService(database, {
      seedDir: null,
      sources: fakeSources(files),
      minimumRows: small,
      now: () => now,
    })
    expect(service.isDue('istat')).toBe(true)
    await service.tick()
    expect(service.isDue('istat')).toBe(false)
    expect(service.isDue('indicepa')).toBe(false)
    expect(searchMunicipalities(database, 'roma')[0]).toMatchObject({
      postalCode: '00186',
      multiplePostalCodes: true,
    })

    // Il giorno dopo IndicePA è di nuovo da aggiornare; la fonte non risponde: errore registrato, dati intatti.
    now = new Date(2026, 11, 19, 7, 0)
    delete files['pa-offices']
    expect(service.isDue('indicepa')).toBe(true)
    await service.tick()
    expect(datasetRows(database, 'indicepa')).toMatchObject({
      rows: 6,
      lastError: expect.stringMatching(/non raggiungibile/),
    })
    expect(service.isDue('indicepa')).toBe(false)
    now = new Date(2026, 11, 19, 8, 30)
    expect(service.isDue('indicepa')).toBe(true)
    database.sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('scarta un download con troppe poche righe e tiene i dati attuali', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fic-upd-'))
    const database = openDatabase({ path: join(dir, 'd.db') })
    new LookupService(database, { seedDir: SEED, sources: null }).loadSeed()
    const service = new LookupService(database, {
      seedDir: null,
      sources: fakeSources({ istat: ISTAT_CSV }),
    })
    await expect(service.update('istat')).rejects.toThrow(/troppo poche/)
    expect(datasetRows(database, 'istat')?.rows).toBeGreaterThan(7800)
    expect(searchMunicipalities(database, 'milano')[0]?.name).toBe('Milano')
    database.sqlite.close()
    rmSync(dir, { recursive: true, force: true })
  }, 30_000)
})

describe('VIES', () => {
  it('scompone gli indirizzi italiani in via, civico, CAP, comune e provincia', () => {
    expect(splitViesAddress('LARGO FRANCESCO RICHINI 6 \n20122 MILANO MI\n', 'IT')).toEqual({
      address: 'LARGO FRANCESCO RICHINI',
      streetNumber: '6',
      postalCode: '20122',
      city: 'MILANO',
      province: 'MI',
    })
    expect(splitViesAddress('VIA PO 2/B \n10124 TORINO TO', 'IT')).toMatchObject({
      address: 'VIA PO',
      streetNumber: '2/B',
    })
    expect(splitViesAddress('LOCALITA CAMPO SNC \n06010 CITERNA PG', 'IT')).toMatchObject({
      address: 'LOCALITA CAMPO',
      streetNumber: 'SNC',
      city: 'CITERNA',
    })
    // Senza civico riconoscibile la via resta intera.
    expect(splitViesAddress('CORSO ITALIA \n20122 MILANO MI', 'IT').address).toBe('CORSO ITALIA')
    expect(splitViesAddress('12 RUE DE LA PAIX\n75002 PARIS', 'FR')).toEqual({
      address: '12 RUE DE LA PAIX',
      streetNumber: '',
      postalCode: '75002',
      city: 'PARIS',
      province: '',
    })
  })

  it('tiene i risultati un giorno e limita a 30 ricerche al minuto', async () => {
    let calls = 0
    const client: ViesClient = {
      check: async (_c, v) => {
        calls++
        return v === 'BUSY' ? { status: 'busy' } : { status: 'not_found' }
      },
    }
    let t = 0
    const vies = new CachedVies(client, () => t)
    await vies.check('IT', '1')
    await vies.check('IT', '1')
    expect(calls).toBe(1)
    t = 25 * 3600_000
    await vies.check('IT', '1')
    expect(calls).toBe(2)
    await vies.check('IT', 'BUSY')
    await vies.check('IT', 'BUSY')
    expect(calls).toBe(4) // "occupato" non si conserva
    // Nell'ultimo minuto: 1, BUSY, BUSY e altre 27 = 30.
    for (let i = 0; i < 27; i++) await vies.check('IT', `n${i}`)
    await expect(vies.check('IT', 'altro')).rejects.toThrow(/riprova tra un minuto/)
    t += 61_000
    await expect(vies.check('IT', 'altro')).resolves.toEqual({ status: 'not_found' })
  })
})

describe('procedure del core', () => {
  let dir: string
  let core: Core
  const call = <T>(m: string, p?: unknown) => core.call(m, p) as Promise<T>

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'fic-lk-core-'))
    core = createCore({
      dbPath: join(dir, 'd.db'),
      dataDir: dir,
      appVersion: 't',
      lookupsSeedDir: SEED,
      fakeServices: true,
    })
    core.startBackground()
    // La copia iniziale si carica subito dopo l'avvio.
    await new Promise((r) => setTimeout(r, 50))
    for (let i = 0; i < 200; i++) {
      const s = await call<LookupStatus>('lookups.status')
      if (s.datasets.every((d) => d.rows > 0)) break
      await new Promise((r) => setTimeout(r, 50))
    }
  }, 30_000)
  afterAll(() => {
    core.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('comuni e uffici PA', async () => {
    const towns = await call<MunicipalityHit[]>('lookups.municipalities', { term: 'reggio' })
    expect(towns.map((t) => t.name)).toEqual(
      expect.arrayContaining(["Reggio nell'Emilia", 'Reggio di Calabria']),
    )
    const offices = await call<PaOfficeHit[]>('lookups.paOffices', { term: 'roma capitale ragioneria' })
    expect(offices.length).toBeGreaterThan(0)
    expect(offices[0]).toMatchObject({ entityName: 'ROMA CAPITALE', city: 'Roma', province: 'RM' })
    expect(offices[0]?.officeCode).toMatch(/^[A-Z0-9]{6}$/)
    const byCode = await call<PaOfficeHit[]>('lookups.paOffices', { term: offices[0]?.officeCode })
    expect(byCode[0]?.officeCode).toBe(offices[0]?.officeCode)
  })

  it('VIES con suggerimento PA e stato dei dati', async () => {
    const r = await call<ViesLookup>('lookups.vies', { country: 'IT', vatNumber: '12345678903' })
    expect(r).toMatchObject({ status: 'valid', name: 'ROSSI IMPIANTI SRL', address: { city: 'TORINO' } })
    // Roma Capitale: codice fiscale di un ente dell'Indice PA.
    const pa = await call<ViesLookup>('lookups.vies', { country: 'IT', vatNumber: '02438750586' })
    expect(pa).toMatchObject({ status: 'not_found', paEntity: { name: 'ROMA CAPITALE' } })
    expect(await call('lookups.vies', { country: 'US', vatNumber: '123456' })).toEqual({
      status: 'invalid_input',
    })
    const status = await call<LookupStatus>('lookups.status')
    expect(status.downloads).toBe(false)
    await expect(call('lookups.update', { name: 'istat' })).rejects.toThrow(/disattivato/)
  })
})
