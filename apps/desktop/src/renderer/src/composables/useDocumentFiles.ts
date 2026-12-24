// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { callCore, errorMessage } from '@/lib/core'
import { shallowRef } from 'vue'
import { toast } from 'vue-sonner'

/** Salvataggio di PDF e XML di un documento, con il dialogo di sistema e un toast per aprire la cartella. */
export function useDocumentFiles(documentId: () => number) {
  const saving = shallowRef<'pdf' | 'xml' | 'original' | null>(null)

  async function save(kind: 'pdf' | 'xml' | 'original') {
    if (saving.value) return
    saving.value = kind
    try {
      const file =
        kind === 'pdf'
          ? await callCore('documents.pdf', { id: documentId() }).then((p) => ({
              fileName: p.fileName,
              content: p.html,
            }))
          : kind === 'xml'
            ? await callCore('documents.xml', { id: documentId() }).then((x) => ({
                fileName: x.fileName,
                content: x.xml,
              }))
            : await callCore('documents.original', { id: documentId() }).then((o) => ({
                fileName: o.fileName,
                content: o.base64,
              }))
      const result = await window.fic.saveFile({ kind, ...file })
      if ('error' in result) toast.error(result.error)
      else if (result.path) {
        const path = result.path
        const name = path.split(/[\\/]/).pop() ?? path
        toast.success(`Salvato «${name}».`, {
          action: { label: 'Mostra nella cartella', onClick: () => window.fic.showInFolder(path) },
        })
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      saving.value = null
    }
  }

  return {
    saving,
    savePdf: () => save('pdf'),
    saveXml: () => save('xml'),
    saveOriginal: () => save('original'),
  }
}
