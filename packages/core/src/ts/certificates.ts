// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { constants, publicEncrypt, X509Certificate } from 'node:crypto'
import type { TsCertificateInfo } from '@fic/shared'
import { BUNDLED_SANITEL_PEM } from './certificates-data'

/** Avviso nei 60 giorni prima della scadenza del certificato SanitelCF (SPECS §18). */
export const EXPIRY_WARNING_DAYS = 60
const DAY_MS = 86_400_000

/** Legge un certificato in PEM o DER. Lancia un errore leggibile se non è un certificato X.509. */
export function parseCertificate(bytes: Buffer | string): X509Certificate {
  try {
    return new X509Certificate(bytes)
  } catch {
    throw new Error('Il file non è un certificato X.509 (formato .cer o .pem).')
  }
}

/** Il nome comune (CN) di un nome distinto come "C=IT\nO=…\nCN=SanitelCF". */
const commonName = (dn: string) => /(?:^|\n)CN=([^\n]+)/.exec(dn)?.[1]?.trim() ?? ''

export function certificateInfo(
  cert: X509Certificate,
  source: 'bundled' | 'custom',
  now = new Date(),
): TsCertificateInfo {
  const validTo = new Date(cert.validTo)
  const daysLeft = Math.floor((validTo.getTime() - now.getTime()) / DAY_MS)
  return {
    source,
    subject: commonName(cert.subject) || cert.subject,
    issuer: commonName(cert.issuer) || cert.issuer,
    validFrom: new Date(cert.validFrom).toISOString(),
    validTo: validTo.toISOString(),
    state: validTo <= now ? 'expired' : daysLeft < EXPIRY_WARNING_DAYS ? 'expiring' : 'ok',
    daysLeft,
  }
}

/**
 * Controlli su un certificato sostitutivo: X.509, soggetto SanitelCF, emesso dalla CA dell'Agenzia delle Entrate,
 * valido oggi. Restituisce il PEM da salvare.
 */
export function validateReplacement(bytes: Buffer, now = new Date()): string {
  const cert = parseCertificate(bytes)
  if (commonName(cert.subject) !== 'SanitelCF')
    throw new Error(
      `Il certificato è intestato a "${commonName(cert.subject) || cert.subject}", non a SanitelCF.`,
    )
  if (!/Agenzia delle Entrate/i.test(cert.issuer))
    throw new Error("Il certificato non è stato emesso dalla CA dell'Agenzia delle Entrate.")
  if (new Date(cert.validFrom) > now) throw new Error('Il certificato non è ancora valido.')
  if (new Date(cert.validTo) <= now) throw new Error('Il certificato è scaduto.')
  if (cert.publicKey.asymmetricKeyType !== 'rsa') throw new Error('Il certificato non ha una chiave RSA.')
  return cert.toString()
}

/** Certificato in uso: quello sostituito dall'utente, altrimenti quello incluso nell'app. */
export function activeCertificate(customPem: string | null): {
  cert: X509Certificate
  source: 'bundled' | 'custom'
} {
  if (customPem) {
    try {
      return { cert: parseCertificate(customPem), source: 'custom' }
    } catch {
      // Un certificato salvato illeggibile non blocca: si torna a quello incluso.
    }
  }
  return { cert: parseCertificate(BUNDLED_SANITEL_PEM), source: 'bundled' }
}

/** Cifratura dei campi riservati: RSA PKCS#1 v1.5 con la chiave pubblica di SanitelCF, in Base64. */
export function encryptField(cert: X509Certificate, value: string): string {
  return publicEncrypt(
    { key: cert.publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(value, 'utf8'),
  ).toString('base64')
}
