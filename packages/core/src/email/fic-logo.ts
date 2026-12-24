// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Simbolo di Fatture in Casa per la riga "Inviata con Fatture in Casa" in fondo alle email. PNG 36×36 px, il doppio
 * dei 18 px mostrati, così è nitido sugli schermi ad alta densità e resta piccolo anche nei programmi di posta che
 * ignorano le dimensioni indicate. In linea come cid:fic-logo. Rigenerato da brand/simbolo.png con:
 *   sips -Z 36 brand/simbolo.png --out /tmp/fic-logo.png && base64 -i /tmp/fic-logo.png
 */
const FIC_LOGO_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAACQAAAAkCAYAAADhAJiYAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAARGVYSWZNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAADoAEAAwAAAAEAAQAAoAIABAAAAAEAAAAkoAMABAAAAAEAAAAkAAAAACoO4/wAAAR7SURBVFgJ7VdPiBtVGH/f9yab7CaWXhSsiKDWtvbUg1DwEsVLm+yklx5WXFqqSD146akgiNCCIFUPelBBWQqiWK01cVvEg8Ei4kkQVtysPQgF8WRZmu1OZt77/L7MJjOTzDSTriftWyZ5+d73ft/vfe/7M6vU3fF/9MDhw78+JM+/cXbcLkij1nmm6JR+lEfm28WD7QC4tbUTiPodAJgTHCLasNa83Fze/ZHr/vakA6VnrfXZBipQ1DWA55rNh/+6nU3ndovZawSN+d9fA6VfZRrK2qCvCqDnmOCHjfm1+8jY/bpYeU6pW/01xBlFwY0f+MelbFylpiZUra5Udt5z7V3E4jFjPMamIT6R4Tko9tjr/NHt9f4erodrQ9XMyVSE6vXVBxxwzjOZp43ZyAAluTpeg3KcbIbymDg3IdddOYBU+BixsC+bTBw/8lxcOmmeK8vcWqemqfQNxwiTCWNiEnDaurXgp8njsomE3HrnpMbC53wF91orMXOnAxQCPTFpd2baHz36me5tHjiL4JyWgCSyk7AmrEuwa44u88ZM6dFXLlwAyYCxkUro0KG1HUWH3kOcXTBmkzfdWTyMWeMM1LrEZcL7xAvo5JUru9dHdVKDulBQVY2VhSC4mdAHcBQHNctSz5HQDX9IjfLZu2GdkoNJDDpOeaEAG5+yTnN0UyohTtuCAMUHu5vhglVr/GWrYGAhrjI2R0UOAdR47554HZJCKjbGNrAglRBwnU8qi0eACOzzX7X2SrXNPbiFXARyrvJ+Bolgx22EkKmExq2RVF9AAwePHPl5xfMquSK8WLyJyoeDoIFPE5EZx48kOQmpsF8BnFNB+dSMzpdyFJSlq+6irV4Xmc2e5SYk7pYGydR25Txs/5Kk01vby2YwspKbkGSXNb0lBPiASaXWkBFsPgNqS8GLqAvHR5NkTHdLkJMQRzlZIm3f/rK595cssDQ5B3WX9x4bDeo0XZHlJCRBzb6x+kyjvrrE15Ar7dmTjrJ4HJCbRv/VJItGJM9JSILa5xgquoiOG22PZhK4/OIxFEi8sS5fGxdDjiGto7Ija0HgpVbX3ISkOnPJ7/HTYbOJGGJkqZp72I1slYOfK3pgut9x+fyegJIVlilbMjvQmmQb2DpKbkJSqTlbXlrv/nm+Wq0m6lC73cad5QdPAOr3xZP9FkPBW5sGfioXZ/fHWxDALJrA06RnVofujE1yEwrTnq63208F7XYMIZzaRv3adbke8aTo8p8paFoEKL7JFbUvE6Lc1wxrLbZaj3wbbk1+TkGIzVhccuc7bZ4lr4zYkrLVAZnIBBipQfIIGaX8W0xosXX5sS8ineQsNyHJEkDnfn5ZWwgNx4EGXT3Bc6ggZLh39clcamWTkQ25CYmykDIm3aispw2JvbxkZP/EV9g0I3lkTET+/XA46f2AvMVJnhlgpnoICa12Spy+eqA31bfGovL8GxVUuBEE3RdaX+/LjJlR4FRC4PhX/WD9NDtwTk3RqQfgFj2+Jo1oNy9fXH78j4H87vd/0gP/APB/yJDMonucAAAAAElFTkSuQmCC'

export function ficLogoAttachment(): { filename: string; content: Buffer; contentType: string; cid: string } {
  return {
    filename: 'fatture-in-casa.png',
    content: Buffer.from(FIC_LOGO_PNG, 'base64'),
    contentType: 'image/png',
    cid: 'fic-logo',
  }
}
