// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import type { FieldIssue } from '@fic/shared'
import type { z } from 'zod'

export class BadRequestError extends Error {}
export class NotFoundError extends Error {}

/** Dati che non superano le regole condivise: il messaggio di ogni campo arriva fino al form. */
export class ValidationError extends Error {
  constructor(readonly issues: FieldIssue[]) {
    super(
      issues.length === 1
        ? (issues[0]?.message ?? 'Dati non validi.')
        : `Ci sono ${issues.length} campi da correggere.`,
    )
  }

  static from(error: z.ZodError): ValidationError {
    return new ValidationError(error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })))
  }
}

export const now = () => new Date().toISOString()
