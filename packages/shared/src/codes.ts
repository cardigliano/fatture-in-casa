// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/** Tipo di attività dell'azienda (SPECS §4). */
export const ACTIVITY_TYPES = [
  'business',
  'professional',
  'doctor',
  'health_professional',
  'veterinarian',
] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  business: 'Impresa, artigiano o commerciante',
  professional: 'Libero professionista',
  doctor: 'Medico o dentista',
  health_professional: 'Professione sanitaria',
  veterinarian: 'Veterinario',
}

/**
 * Come scegliere il tipo di attività: esempi di mestieri reali (chi fa l'idraulico non pensa di essere
 * un'"impresa") e cosa cambia nell'app. Usati dalla procedura di primo avvio e da Dati azienda.
 */
export const ACTIVITY_TYPE_INFO: Record<ActivityType, { examples: string; effect: string }> = {
  business: {
    examples:
      'Idraulico, elettricista, muratore, parrucchiere, estetista, negozio, ditta o società iscritta alla Camera di Commercio',
    effect: 'Niente ritenuta d’acconto né cassa previdenziale; acquisti esteri e autofatture in evidenza.',
  },
  professional: {
    examples:
      'Avvocato, architetto, ingegnere, geometra, commercialista, consulente, designer, traduttore: lavoro intellettuale con partita IVA',
    effect:
      'Cassa previdenziale (o rivalsa INPS) e ritenuta d’acconto nelle fatture alle aziende; niente ritenuta nel forfettario.',
  },
  doctor: {
    examples: 'Medico di base o specialista, dentista, odontoiatra',
    effect: 'Fatture sanitarie ai pazienti e invio delle spese al Sistema Tessera Sanitaria.',
  },
  health_professional: {
    examples:
      'Psicologo, fisioterapista, infermiere, biologo nutrizionista, osteopata, logopedista, ostetrica',
    effect: 'Fatture sanitarie ai pazienti e invio delle spese al Sistema Tessera Sanitaria.',
  },
  veterinarian: {
    examples: 'Medico veterinario, ambulatorio o clinica veterinaria',
    effect: 'Spese veterinarie dei clienti inviate al Sistema Tessera Sanitaria.',
  },
}

/** Regimi fiscali (SPECS §28). RF03 non esiste più nelle specifiche FatturaPA. */
export const TAX_REGIMES = {
  RF01: 'Ordinario',
  RF02: 'Contribuenti minimi',
  RF04: 'Agricoltura e attività connesse e pesca',
  RF05: 'Vendita sali e tabacchi',
  RF06: 'Commercio fiammiferi',
  RF07: 'Editoria',
  RF08: 'Gestione servizi telefonia pubblica',
  RF09: 'Rivendita documenti di trasporto pubblico e di sosta',
  RF10: 'Intrattenimenti, giochi e altre attività',
  RF11: 'Agenzie viaggi e turismo',
  RF12: 'Agriturismo',
  RF13: 'Vendite a domicilio',
  RF14: "Rivendita beni usati, oggetti d'arte, d'antiquariato o da collezione",
  RF15: "Agenzie di vendite all'asta di oggetti d'arte, antiquariato o da collezione",
  RF16: 'IVA per cassa P.A.',
  RF17: 'IVA per cassa',
  RF18: 'Altro',
  RF19: 'Regime forfettario',
  RF20: 'Regime transfrontaliero di franchigia IVA',
  /** Ammesso dallo SdI per le fatture datate dall'11/01/2027 (specifiche FatturaPA 1.5). */
  RF21: 'Forfetario enti del Terzo settore (art. 86 D.Lgs. 117/2017)',
} as const
export type TaxRegime = keyof typeof TAX_REGIMES
export const TAX_REGIME_CODES = Object.keys(TAX_REGIMES) as [TaxRegime, ...TaxRegime[]]

/** Tipi documento FatturaPA (SPECS §28). Se ne emettono solo alcuni; l'elenco completo serve in lettura. */
export const DOCUMENT_TYPES = {
  TD01: 'Fattura',
  TD02: 'Acconto/anticipo su fattura',
  TD03: 'Acconto/anticipo su parcella',
  TD04: 'Nota di credito',
  TD05: 'Nota di debito',
  TD06: 'Parcella',
  TD16: 'Integrazione fattura reverse charge interno',
  TD17: "Integrazione/autofattura per acquisto servizi dall'estero",
  TD18: 'Integrazione per acquisto di beni intracomunitari',
  TD19: 'Integrazione/autofattura per acquisto di beni ex art. 17 c.2 DPR 633/72',
  TD20: 'Autofattura per regolarizzazione e integrazione delle fatture',
  TD21: 'Autofattura per splafonamento',
  TD22: 'Estrazione beni da Deposito IVA',
  TD23: "Estrazione beni da Deposito IVA con versamento dell'IVA",
  TD24: 'Fattura differita (art. 21, comma 4, lett. a)',
  TD25: 'Fattura differita (art. 21, comma 4, terzo periodo, lett. b)',
  TD26: 'Cessione di beni ammortizzabili e passaggi interni',
  TD27: 'Fattura per autoconsumo o cessioni gratuite senza rivalsa',
  TD28: 'Acquisti da San Marino con IVA (fattura cartacea)',
  TD29: 'Comunicazione per omessa o irregolare fatturazione',
} as const
export type DocumentType = keyof typeof DOCUMENT_TYPES

/** Nature IVA (SPECS §28): obbligatorie con aliquota 0, vietate con aliquota > 0. */
export const VAT_NATURES = {
  N1: 'Escluse ex art. 15',
  'N2.1': 'Non soggette, artt. 7–7-septies',
  'N2.2': 'Non soggette, altri casi',
  'N3.1': 'Non imponibili, esportazioni',
  'N3.2': 'Non imponibili, cessioni intracomunitarie',
  'N3.3': 'Non imponibili, verso San Marino',
  'N3.4': 'Non imponibili, operazioni assimilate alle esportazioni',
  'N3.5': "Non imponibili, dichiarazioni d'intento",
  'N3.6': 'Non imponibili, altre (non concorrono al plafond)',
  N4: 'Esenti',
  N5: 'Regime del margine / IVA non esposta',
  'N6.1': 'Inversione contabile: rottami e materiali di recupero',
  'N6.2': 'Inversione contabile: oro e argento',
  'N6.3': 'Inversione contabile: subappalto edile',
  'N6.4': 'Inversione contabile: fabbricati',
  'N6.5': 'Inversione contabile: telefoni cellulari',
  'N6.6': 'Inversione contabile: prodotti elettronici',
  'N6.7': 'Inversione contabile: comparto edile e settori connessi',
  'N6.8': 'Inversione contabile: settore energetico',
  'N6.9': 'Inversione contabile: altri casi',
  N7: 'IVA assolta in altro stato UE',
} as const
export type VatNature = keyof typeof VAT_NATURES
export const VAT_NATURE_CODES = Object.keys(VAT_NATURES) as [VatNature, ...VatNature[]]

/** Riferimenti normativi aggiunti al riepilogo IVA per alcune nature (SPECS §8). */
export const NATURE_LEGAL_REFERENCES: Partial<Record<VatNature, string>> = {
  'N2.2': 'art. 1, commi 54-89, L. 190/2014',
  'N3.5': 'art. 8, c. 1, lett. c, DPR 633/72',
  'N6.9': 'art. 17 DPR 633/72',
}

/** Nature che contano per la soglia del bollo (SPECS §8). */
export const STAMP_DUTY_NATURES: readonly VatNature[] = ['N1', 'N2.1', 'N2.2', 'N3.3', 'N3.5', 'N3.6', 'N4']
export const STAMP_DUTY_THRESHOLD = '77.47'
export const STAMP_DUTY_AMOUNT = '2.00'

/** Casse previdenziali gestite (SPECS §4, §28). */
export const WELFARE_FUNDS = {
  TC22: { label: 'Rivalsa INPS gestione separata', defaultRate: '4', subjectToWithholding: true },
  TC01: { label: 'Cassa Forense', defaultRate: '4', subjectToWithholding: false },
  TC04: { label: 'Inarcassa', defaultRate: '4', subjectToWithholding: false },
  TC21: { label: 'ENPAP', defaultRate: '2', subjectToWithholding: false },
} as const
export type WelfareFund = keyof typeof WELFARE_FUNDS
export const WELFARE_FUND_CODES = Object.keys(WELFARE_FUNDS) as [WelfareFund, ...WelfareFund[]]

/** Causali di pagamento della ritenuta (SPECS §8). */
export const WITHHOLDING_REASONS = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'G',
  'H',
  'I',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z',
  'L1',
  'M1',
  'M2',
  'O1',
  'V1',
  'ZO',
] as const
export type WithholdingReason = (typeof WITHHOLDING_REASONS)[number]
export const DEFAULT_WITHHOLDING_RATE = '20'

export const WITHHOLDING_TYPES = { RT01: 'Persone fisiche', RT02: 'Persone giuridiche' } as const
export type WithholdingType = keyof typeof WITHHOLDING_TYPES

/** Tipi di spesa del Sistema TS (SPECS §28). */
export const TS_EXPENSE_TYPES = {
  TK: 'Ticket',
  FC: 'Farmaco, anche omeopatico; dispositivi medici CE',
  FV: 'Farmaco per uso veterinario',
  AD: 'Acquisto o affitto di dispositivo medico CE',
  AS: 'Spese per ECG, spirometria, Holter, test e misurazioni',
  SR: 'Visita medica, prestazioni specialistiche, diagnostiche e chirurgiche',
  CT: 'Cure termali',
  PI: 'Protesica e integrativa',
  IC: 'Chirurgia e medicina estetica',
  AA: 'Altre spese',
  SV: 'Spese veterinarie',
  SP: 'Prestazioni sanitarie',
} as const

export const PAYMENT_METHODS = {
  bank_transfer: 'Bonifico',
  card: 'Carta / POS',
  cash: 'Contanti',
  check: 'Assegno',
  direct_debit: 'Addebito diretto',
  other: 'Altro',
} as const

export const CONTACT_TYPES = {
  business: 'Azienda o professionista',
  person: 'Privato',
  public_administration: 'Pubblica amministrazione',
} as const
export type ContactType = keyof typeof CONTACT_TYPES
export const CONTACT_TYPE_CODES = Object.keys(CONTACT_TYPES) as [ContactType, ...ContactType[]]

/** Stati UE (codici ISO usati da FatturaPA; la Grecia è EL nella partita IVA ma GR come nazione). */
export const EU_COUNTRIES = [
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
] as const
