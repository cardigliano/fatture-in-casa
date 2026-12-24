// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { z } from 'zod'

/**
 * Prodotti/Servizi: voci pronte da inserire nelle righe dei documenti di vendita. Il prezzo è unitario, in euro e
 * senza IVA. Nome e descrizione insieme stanno nei 1000 caratteri della descrizione di una riga.
 */
export const ProductShape = z.object({
  name: z.string().max(100, { error: 'Nome: al massimo 100 caratteri.' }),
  description: z.string().max(850, { error: 'Descrizione: al massimo 850 caratteri.' }),
  unitPrice: z.string().max(40, { error: 'Prezzo: numero troppo lungo.' }),
})
export type ProductInput = z.infer<typeof ProductShape>

export const EMPTY_PRODUCT: ProductInput = { name: '', description: '', unitPrice: '' }

/** Normalizza gli spazi, poi controlla. Il prezzo segue le regole di quello delle righe. */
export const ProductSchema = z.preprocess(
  (v) =>
    v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries({ ...EMPTY_PRODUCT, ...v }).map(([k, x]) => [
            k,
            typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : x,
          ]),
        )
      : v,
  ProductShape.superRefine((p, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if (!p.name) issue('name', 'Indica il nome.')
    if (!p.unitPrice) issue('unitPrice', 'Indica il prezzo.')
    else if (!/^-?\d+(\.\d{1,8})?$/.test(p.unitPrice))
      issue('unitPrice', 'Prezzo: valore non valido (al massimo 8 decimali).')
  }),
)

export const Product = ProductShape.extend({
  id: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Product = z.infer<typeof Product>

export const ProductListQuery = z.object({
  search: z.string().max(100).default(''),
  sort: z.enum(['name', 'unitPrice']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
})
export type ProductListQuery = z.input<typeof ProductListQuery>
export const ProductListResult = z.object({ items: z.array(Product), total: z.number().int() })
export type ProductListResult = z.infer<typeof ProductListResult>

/** Descrizione della riga di un documento: "Nome - Descrizione", o solo il nome. */
export function productLineDescription(p: Pick<ProductInput, 'name' | 'description'>): string {
  return p.description ? `${p.name} - ${p.description}` : p.name
}
